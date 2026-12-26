# @title 1. Check the measurements and run boundaries
import base64
import hashlib
import io
import json
import math
from collections import Counter, defaultdict
from zipfile import ZIP_DEFLATED, ZipFile

rows = data["rows"]
groups = defaultdict(list)
for group, split, label, db, cpu, miss in rows:
    assert split in ("train", "test") and label in range(4)
    assert math.isfinite(db) and db >= 0 and 0 <= cpu <= 100 and 0 <= miss <= 100
    groups[group].append((split, label))
assert all(len(g) == 3 and len(set(g)) == 1 for g in groups.values())
assert set(data["testConditions"]) == {str(k) for k, g in groups.items() if g[0][0] == "test"}
for split, expected in [("train", [30, 36, 36, 24]), ("test", [12, 18, 18, 18])]:
    counts = Counter(r[2] for r in rows if r[1] == split)
    assert [counts[k] for k in range(4)] == expected
    print(split, sum(counts.values()) // 3, "runs,", sum(counts.values()), "windows")

pilot_zip = base64.b64decode(data["pilot"], validate=True)
assert hashlib.sha256(pilot_zip).hexdigest() == data["pilotHash"]
with ZipFile(io.BytesIO(pilot_zip)) as bundle:
    pilot_bytes = bundle.read("candidate.onnx")
    pilot_report = json.loads(bundle.read("report.json"))
assert all(data[key] == pilot_report[key] for key in ("features", "classes"))
print("Inputs in order:", data["features"])

# %%
# @title 2. Load CPU training and ONNX tools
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
from sklearn.ensemble import ExtraTreesClassifier, IsolationForest, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

seed = 60626
confidence_floor = 0.60  # Exploratory review rule fixed before evaluation.

def subset(part):
    selected = [r for r in rows if r[1] == part]
    return (np.array([r[3:] for r in selected], dtype=np.float32),
            np.array([r[2] for r in selected], dtype=np.int64),
            np.array([r[0] for r in selected], dtype=np.int64))

X, y, group_ids = subset("train")
run_ids, first = np.unique(group_ids, return_index=True)
folds = []
for fit, val in StratifiedKFold(4, shuffle=True, random_state=seed).split(run_ids, y[first]):
    fit_mask = np.isin(group_ids, run_ids[fit])
    val_mask = np.isin(group_ids, run_ids[val])
    assert np.all(fit_mask != val_mask)
    folds.append((fit_mask, val_mask))
assert np.all(np.sum([v for _, v in folds], axis=0) == 1)

# %%
# @title 3. Select a classifier by balanced accuracy on unseen training runs
def metrics(actual, predicted, size=4):
    matrix = [[0] * size for _ in range(size)]
    for truth, guess in zip(actual, predicted, strict=True):
        assert 0 <= int(truth) < size and 0 <= int(guess) < size
        matrix[int(truth)][int(guess)] += 1
    recall = [row[i] / sum(row) for i, row in enumerate(matrix)]
    hits = sum(row[i] for i, row in enumerate(matrix))
    return dict(correct=hits, total=len(actual), accuracy=hits / len(actual),
                balancedAccuracy=sum(recall) / size, recall=recall, matrix=matrix)

tree_args = dict(n_estimators=301, class_weight="balanced", random_state=seed, n_jobs=1)
models = {
    "Logistic": make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000, class_weight="balanced")),
    "Random forest": RandomForestClassifier(**tree_args),
    "Extra trees": ExtraTreesClassifier(**tree_args),
}
cv = {}
for name, estimator in models.items():
    pred = np.full_like(y, -1)
    for fit, val in folds:
        pred[val] = clone(estimator).fit(X[fit], y[fit]).predict(X[val])
    assert np.all(pred >= 0)
    cv[name] = metrics(y, pred)
    print(f"{name} · grouped balanced accuracy {cv[name]['balancedAccuracy']:.1%}")
winner = max(cv, key=lambda key: cv[key]["balancedAccuracy"])
candidate = clone(models[winner]).fit(X, y)
detector = IsolationForest(random_state=seed, contamination="auto").fit(X[y == 0])
print("Selected before opening the test split:", winner)

# %%
# @title 4. Compare the selected model with the original pilot on fresh test runs
def runtime(blob, features):
    session = ort.InferenceSession(blob, providers=["CPUExecutionProvider"])
    label, probabilities = session.run(None, {session.get_inputs()[0].name: features})
    return label.reshape(-1), probabilities

test_x, test_y, test_groups = subset("test")
assert not set(group_ids).intersection(test_groups)
previous, _ = runtime(pilot_bytes, test_x)
current = candidate.predict(test_x)
probability = candidate.predict_proba(test_x)
scores = {"Fixed thresholds": data["fixed"], "Frozen logistic": data["logistic"],
          "Pilot forest": metrics(test_y, previous), winner: metrics(test_y, current)}
for name, score in scores.items():
    assert score["total"] == len(test_y)
    print(f"{name}: {score['correct']}/{score['total']} · {score['accuracy']:.1%} accuracy"
          f" · {score['balancedAccuracy']:.1%} balanced")
print("Rows are true classes, columns are predictions:", data["classes"])
print(np.array(scores[winner]["matrix"]))

def by_condition(group_numbers, actual, baseline, predicted):
    summary = {}
    for g, t, b, c in zip(group_numbers, actual, baseline, predicted, strict=True):
        condition = data["testConditions"][str(g)]
        record = summary.setdefault(condition, dict(windows=0, pilotCorrect=0, candidateCorrect=0))
        record["windows"] += 1
        record["pilotCorrect"] += int(b == t)
        record["candidateCorrect"] += int(c == t)
    return summary

conditions = by_condition(test_groups, test_y, previous, current)
print("Correct windows by condition")
for condition, result in sorted(conditions.items()):
    print(f"{condition}: pilot {result['pilotCorrect']}/{result['windows']}, "
          f"candidate {result['candidateCorrect']}/{result['windows']}")

# Flag weak evidence separately. Every abstention still counts in the raw four-class metrics.
review = probability.max(axis=1) < confidence_floor
policy = dict(minimumScore=confidence_floor, unknownCount=int(review.sum()),
              coverage=float((~review).mean()), confidentErrors=int(((current != test_y) & ~review).sum()))
anomaly = metrics(test_y != 0, detector.predict(test_x) == -1, 2)
print("Low-confidence windows for manual review:", policy["unknownCount"])
print("Isolation Forest baseline (healthy vs anomalous):", anomaly["matrix"])
print("No unseen fault types were injected. Novelty detection is unverified.")

# %%
# @title 5. Verify the ONNX candidate and download the results
from google.colab import files

classifier = candidate.steps[-1][1] if hasattr(candidate, "steps") else candidate
exported = skl2onnx.to_onnx(candidate, X[:1], options={id(classifier): {"zipmap": False}},
                           target_opset=17).SerializeToString()
combined = np.vstack((X, test_x))
labels, probs = runtime(exported, combined)
np.testing.assert_array_equal(labels, candidate.predict(combined))
np.testing.assert_allclose(probs, candidate.predict_proba(combined), atol=1e-5, rtol=1e-5)
np.testing.assert_array_equal(probs[len(X):].max(axis=1) < confidence_floor, review)
report = dict(scope="Controlled ShopSphere catalog experiments, no deployment", seed=seed,
              features=data["features"], classes=data["classes"], trainRuns=len(run_ids),
              testRuns=len(np.unique(test_groups)), trainWindows=len(X), testWindows=len(test_x),
              groupedCV=cv, candidate=winner, scores=scores, byCondition=conditions, binaryAnomaly=anomaly,
              reviewPolicy=policy, onnxParityWindows=len(combined),
              pilotSHA256=hashlib.sha256(pilot_bytes).hexdigest(),
              candidateSHA256=hashlib.sha256(exported).hexdigest(),
              versions=dict(sklearn=sklearn.__version__, runtime=ort.__version__, converter=skl2onnx.__version__))
predictions = [dict(group=int(g), actual=int(t), pilot=int(p), candidate=int(c),
                    confidence=float(s), review=bool(u))
               for g, t, p, c, s, u in zip(test_groups, test_y, previous, current,
                                          probability.max(axis=1), review, strict=True)]
archive = "Sentinel-Phase6C.zip"
with ZipFile(archive, "w", ZIP_DEFLATED) as bundle:
    bundle.writestr("report.json", json.dumps(report, indent=2, allow_nan=False))
    bundle.writestr("predictions.json", json.dumps(predictions, indent=2, allow_nan=False))
    bundle.writestr("candidate.onnx", exported)
print("ONNX parity passed on", len(combined), "windows. Downloading", archive)
files.download(archive)
