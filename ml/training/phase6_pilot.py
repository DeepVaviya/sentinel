"""Sentinel Phase 6 pilot. The notebook builder provides the validated data cell."""
from collections import Counter

rows = data["rows"]
groups = {"train": set(), "test": set()}
for group, split, label, *values in rows:
    groups[split].add(group)
    assert len(values) == 3 and label in range(4)
assert groups["train"].isdisjoint(groups["test"])
assert set(Counter(row[0] for row in rows).values()) == {3}
for split in groups:
    counts = Counter(row[2] for row in rows if row[1] == split)
    assert set(counts) == set(range(4))
    print(split, len(groups[split]), "runs,", sum(counts.values()), "windows", dict(counts))
print("Features", data["features"])

# %%
from importlib.util import find_spec
import subprocess
import sys

packages = {"sklearn": "scikit-learn", "skl2onnx": "skl2onnx", "onnxruntime": "onnxruntime"}
missing = [pkg for module, pkg in packages.items() if find_spec(module) is None]
if missing:
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", *missing], check=True)

import numpy as np
import sklearn
from sklearn.ensemble import IsolationForest, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, balanced_accuracy_score, confusion_matrix
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

def subset(split):
    selected = [r for r in rows if r[1] == split]
    return (np.asarray([r[3:] for r in selected], dtype=np.float32),
            np.asarray([r[2] for r in selected], dtype=np.int64))

X_train, y_train = subset("train")
X_test, y_test = subset("test")
seed = 42
forest = RandomForestClassifier(n_estimators=200, min_samples_leaf=2,
                                class_weight="balanced", random_state=seed, n_jobs=1)
logistic = make_pipeline(StandardScaler(), LogisticRegression(class_weight="balanced", max_iter=1000))
for model in (forest, logistic):
    model.fit(X_train, y_train)
healthy = X_train[y_train == 0]
detector = IsolationForest(random_state=seed, contamination="auto").fit(healthy)
print("Pilot models fitted. Healthy reference windows:", len(healthy))

# %%
def score(truth, prediction, labels):
    return dict(accuracy=float(accuracy_score(truth, prediction)),
                balancedAccuracy=float(balanced_accuracy_score(truth, prediction)),
                matrix=confusion_matrix(truth, prediction, labels=labels).tolist())

scores = {"Fixed thresholds": data["fixed"], "Frozen logistic": data["logistic"],
          "Fitted logistic": score(y_test, logistic.predict(X_test), range(4)),
          "Random forest": score(y_test, forest.predict(X_test), range(4))}
print("Held-out windows. Matrices show true rows and predicted columns in this order:")
print(data["classes"])
for name, result in scores.items():
    print(f"{name}: {result['accuracy']:.1%} accuracy, {result['balancedAccuracy']:.1%} balanced")
    print(np.asarray(result["matrix"]))
binary = score((y_test != 0).astype(int), (detector.predict(X_test) == -1).astype(int), [0, 1])
print("Exploratory isolation forest, healthy vs anomalous only:", binary)
print("Too few healthy runs to calibrate false alarms or unknown faults.")

# %%
from zipfile import ZipFile, ZIP_DEFLATED
import onnxruntime as ort
from skl2onnx import to_onnx
from google.colab import files

candidate = to_onnx(forest, X_train[:1], options={id(forest): {"zipmap": False}},
                    target_opset=17).SerializeToString()
session = ort.InferenceSession(candidate, providers=["CPUExecutionProvider"])
inputs = np.vstack([X_train, X_test])
outputs = session.run(None, {session.get_inputs()[0].name: inputs})
np.testing.assert_array_equal(outputs[0].reshape(-1), forest.predict(inputs))
np.testing.assert_allclose(outputs[1], forest.predict_proba(inputs), atol=1e-5, rtol=1e-5)
report = dict(scope="Controlled catalog pilot only", seed=seed, sklearn=sklearn.__version__,
              trainRuns=len(groups["train"]), testRuns=len(groups["test"]),
              trainWindows=len(y_train), testWindows=len(y_test), features=data["features"],
              classes=data["classes"], scores=scores, binaryAnomaly=binary,
              candidate="Random forest", onnxParityWindows=len(inputs))
archive = "Sentinel-Phase6-pilot.zip"
with ZipFile(archive, "w", ZIP_DEFLATED) as bundle:
    bundle.writestr("report.json", json.dumps(report, indent=2, allow_nan=False))
    bundle.writestr("candidate.onnx", candidate)
print("ONNX predictions verified. Downloading", archive)
files.download(archive)
