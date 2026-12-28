# @title 1. Verify the baseline and data partition
import base64
import hashlib
import io
import json
import math
from collections import Counter, defaultdict
from zipfile import ZipFile, ZIP_DEFLATED

rows = data["rows"]
groups = defaultdict(list)
for group, split, label, db, cpu, miss in rows:
    assert split in ("train", "test") and label in range(4)
    assert math.isfinite(db) and db >= 0 and 0 <= cpu <= 100 and 0 <= miss <= 100
    groups[group].append((split, label))
assert all(len(g) == 3 and len(set(g)) == 1 for g in groups.values())
assert {g for g in groups if groups[g][0][0] == "test"} == {r["group"] for r in data["testRuns"]}
for split, expected in [("train", [60, 36, 36, 24]), ("test", [45, 24, 24, 24])]:
    counts = Counter(r[2] for r in rows if r[1] == split)
    assert [counts[k] for k in range(4)] == expected
    print(split, sum(counts.values()) // 3, "runs,", sum(counts.values()), "windows")
baseline_zip = base64.b64decode(data["previous"], validate=True)
assert hashlib.sha256(baseline_zip).hexdigest() == data["archiveHash"]
with ZipFile(io.BytesIO(baseline_zip)) as bundle:
    previous = bundle.read("candidate.onnx")
    old = json.loads(bundle.read("report.json"))
assert hashlib.sha256(previous).hexdigest() == old["candidateSHA256"]
assert all(old[k] == data[k] for k in ("classes", "features"))

# %%
# @title 2. Load training tools in Colab
from importlib.util import find_spec
import subprocess
import sys

packages = {"sklearn": "scikit-learn", "skl2onnx": "skl2onnx", "onnxruntime": "onnxruntime"}
missing = [pkg for module, pkg in packages.items() if find_spec(module) is None]
if missing:
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", *missing], check=True)

import numpy as np
import onnxruntime as ort
import sklearn
import skl2onnx
from sklearn.base import clone
from sklearn.ensemble import ExtraTreesClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

seed = 60627
def subset(split):
    selected = [r for r in rows if r[1] == split]
    return (np.array([r[3:] for r in selected], dtype=np.float32),
            np.array([r[2] for r in selected], dtype=np.int64),
            np.array([r[0] for r in selected], dtype=np.int64))

def metrics(actual, guesses):
    matrix = [[0] * 4 for _ in range(4)]
    for t, g in zip(actual, guesses, strict=True):
        assert 0 <= t < 4 and 0 <= g < 4
        matrix[int(t)][int(g)] += 1
    recall = [row[i] / sum(row) for i, row in enumerate(matrix)]
    hits = sum(row[i] for i, row in enumerate(matrix))
    return dict(matrix=matrix, recall=recall, accuracy=hits/len(actual),
                correct=hits, total=len(actual), balancedAccuracy=sum(recall)/4,
                selectionScore=(recall[0] + sum(recall[1:])/3)/2)

# %%
# @title 3. Give healthy specificity and mean fault recall equal weight
X, y, group = subset("train")
ids, first = np.unique(group, return_index=True)
folds = []
for fit, val in StratifiedKFold(4, shuffle=True, random_state=seed).split(ids, y[first]):
    train = np.isin(group, ids[fit])
    valid = np.isin(group, ids[val])
    assert np.all(train != valid)
    folds.append((train, valid))
assert np.all(np.sum([v for _, v in folds], axis=0) == 1)
tree = dict(n_estimators=301, min_samples_leaf=3, random_state=seed, n_jobs=1)
models = {
    "Logistic": make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000)),
    "Random forest": RandomForestClassifier(**tree),
    "Extra trees": ExtraTreesClassifier(**tree),
}
cv, predictions = {}, {}
for name, model in models.items():
    out = np.zeros((len(y), 4))
    for train, valid in folds:
        out[valid] = clone(model).fit(X[train], y[train]).predict_proba(X[valid])
    np.testing.assert_allclose(out.sum(axis=1), 1.0)
    predictions[name] = out
    cv[name] = metrics(y, out.argmax(axis=1))
    print(f"{name}: score {cv[name]['selectionScore']:.1%}, healthy recall {cv[name]['recall'][0]:.1%}")
winner = max(cv, key=lambda k: cv[k]["selectionScore"])
candidate = clone(models[winner]).fit(X, y)

# %%
# @title 4. Fit a temperature on out-of-fold predictions and define review rules
def scale(p, temperature):
    logits = np.log(np.clip(np.asarray(p, dtype=np.float64), 1e-6, 1)) / temperature
    weights = np.exp(logits - logits.max(axis=1, keepdims=True))
    return weights / weights.sum(axis=1, keepdims=True)

def quality(truth, p):
    target = np.eye(4)[truth]
    return dict(logLoss=float(-np.log(np.clip(p[np.arange(len(truth)), truth], 1e-6, 1)).mean()),
                brier=float(np.square(p-target).sum(axis=1).mean()))

oof = predictions[winner]
temperature = min([1.0, 0.75, 0.9, 1.15, 1.3, 1.5, 1.75, 2.0, 2.5, 3.0],
                  key=lambda t: quality(y, scale(oof, t))["logLoss"])
healthy_max = X[y == 0].max(axis=0)
upper = X.max(axis=0) * 1.25
floor = 0.70

def review_flags(features, calibrated):
    result = []
    for x, p in zip(features, calibrated, strict=True):
        reasons = []
        if p.max() < floor:
            reasons.append("low score")
        if p.argmax() != 0 and np.all(x <= healthy_max):
            reasons.append("overlaps healthy measurements")
        if np.any(x > upper):
            reasons.append("outside training range")
        result.append(reasons)
    return result

policy = dict(temperature=temperature, probabilityClip=1e-6, minimumScore=floor,
              healthyMax=healthy_max.tolist(), upperLimit=upper.tolist(),
              rule="Review low scores, nonhealthy labels inside all healthy maxima or inputs above any upper limit.")
print("Frozen choice:", winner, "temperature", temperature)

# %%
# @title 5. Score untouched runs and compare the previous model
def runtime(blob, features):
    session = ort.InferenceSession(blob, providers=["CPUExecutionProvider"])
    labels, probs = session.run(None, {session.get_inputs()[0].name: features})
    return labels.reshape(-1), probs

test_x, truth, test_ids = subset("test")
assert not set(test_ids).intersection(group)
baseline, _ = runtime(previous, test_x)
raw = candidate.predict_proba(test_x)
cal = scale(raw, temperature)
current = raw.argmax(axis=1)
reasons = review_flags(test_x, cal)
unknown = np.array([bool(r) for r in reasons])
scores = {"Fixed thresholds": data["fixed"], "Frozen logistic": data["logistic"],
          "Phase 6C": metrics(truth, baseline), winner: metrics(truth, current)}
for name, result in scores.items():
    print(f"{name}: {result['correct']}/{result['total']} correct, healthy recall {result['recall'][0]:.1%}")
quality_check = dict(raw=quality(truth, raw), calibrated=quality(truth, cal))
print("Lower is better for both calibration metrics", quality_check)
print("Uncertain windows (included in raw accuracy):", int(unknown.sum()))

def evaluation():
    runs = []
    for meta in data["testRuns"]:
        ix = np.flatnonzero(test_ids == meta["group"])
        assert len(ix) == 3
        runs.append(dict(actual=int(truth[ix[0]]), durationMs=meta["durationMs"],
                         previous=baseline[ix].tolist(), candidate=current[ix].tolist(),
                         review=unknown[ix].tolist()))
    return dict(schema="sentinel-evaluation-v1", phase="6D", model=winner, baseline="Phase 6C", runs=runs)

dashboard = evaluation()
report = dict(scope="Controlled catalog trials only", seed=seed, features=data["features"],
              classes=data["classes"], trainRuns=len(ids), testRuns=len(dashboard["runs"]),
              trainWindows=len(X), testWindows=len(truth), groupedCV=cv, candidate=winner,
              scores=scores, reviewPolicy=policy, calibration=quality_check, reviewCount=int(unknown.sum()),
              coverage=float((~unknown).mean()), unflaggedErrors=int(((current != truth) & ~unknown).sum()),
              baselineSHA256=old["candidateSHA256"], sklearn=sklearn.__version__)
details = [dict(group=int(g), actual=int(t), previous=int(b), candidate=int(c),
                raw=float(p.max()), calibrated=float(q.max()), reviewReasons=why)
           for g, t, b, c, p, q, why in zip(test_ids, truth, baseline, current, raw, cal, reasons, strict=True)]

# %%
# @title 6. Verify ONNX outputs and download the candidate and evaluation
from google.colab import files
classifier = candidate.steps[-1][1] if hasattr(candidate, "steps") else candidate
blob = skl2onnx.to_onnx(candidate, X[:1], options={id(classifier): {"zipmap": False}},
                       target_opset=17).SerializeToString()
both = np.vstack([X, test_x])
labels, probabilities = runtime(blob, both)
np.testing.assert_array_equal(labels, candidate.predict(both))
np.testing.assert_allclose(probabilities, candidate.predict_proba(both), rtol=1e-5, atol=1e-5)
assert review_flags(test_x, scale(probabilities[len(X):], temperature)) == reasons
report.update(onnxParityWindows=len(both), candidateSHA256=hashlib.sha256(blob).hexdigest())
archive = "Sentinel-Phase6D.zip"
with ZipFile(archive, "w", ZIP_DEFLATED) as bundle:
    for filename, obj in [("report", report), ("predictions", details), ("evaluation", dashboard)]:
        bundle.writestr(filename + ".json", json.dumps(obj, indent=2, allow_nan=False))
    bundle.writestr("candidate.onnx", blob)
print("Verified", len(both), "windows. Calibration and review settings are in report.json.")
files.download(archive)
