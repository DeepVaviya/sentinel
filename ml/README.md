# @sentinel/ml

The Sentinel classifier: a JavaScript multiclass logistic regression over three telemetry features. It needs no Python and no GPU.

- `src/telemetry.js`: synthetic generator `sample(id)`, `predict(x, model)`, class names, features and playbook actions (unchanged since v0.1)
- `src/model-utils.js`: `modelVersion()` (content hash) and `validateModel()`
- `training/train.js`: `npm run train` (seeded and reproducible) writes `models/model.json`
- `tests/`: `npm test` (node:test)
- `notebooks/Sentinel-Training.ipynb`: the same training on a Google Colab CPU runtime

Evaluation uses synthetic data from the same generator (995/1000 holdout). It checks that the pipeline works and is **not** a claim about real-world accuracy.

Phase 5 adds [controlled catalog experiments](datasets/README.md) and offline evaluation of the existing model. The experiment commands never train or overwrite the model.

### Phase 6 Colab pilot

From the repository root run `node ml/training/prepare-colab.js <dataset-id>` with a complete ShopSphere matrix. Upload just `Sentinel-Phase6.ipynb` from that dataset directory to Colab and run all cells on CPU. It contains the measured feature rows, labels, numbered run groups, splits and baseline scores. No local servers are needed. The ZIP contains the report and a random forest ONNX candidate after parity checks. Keep the deployed model unchanged pending independent evaluation. The binary detector is exploratory and the experiment does not measure unknown fault detection.

### Phase 6C · Expanded training

The [expanded matrix](datasets/README.md#phase-6c-expanded-matrix) collects a new training and evaluation set. For this pilot, run the following in PowerShell from the repository root after collection. Substitute the printed expanded dataset ID.

```powershell
node ml/training/prepare-expanded.js <expanded-id> shopsphere-4f5dd31c-e3aa-4866-a81c-09d3e6fbac28 "$HOME\Downloads\Sentinel-Phase6-pilot.zip"
```

Upload only `ml/datasets/v1/<expanded-id>/Sentinel-Phase6C.ipynb` to a fresh Colab CPU session. Choose **Runtime → Run all**. The notebook contains numerical windows, evaluation labels, the frozen pilot archive and baseline scores. It checks the original archive and training rows by digest. The Phase 6B recordings are excluded.

Four-fold cross-validation splits whole training runs. Balanced accuracy selects among logistic regression, random forest and extra trees before testing. The final report compares the candidate with the original forest, fixed rules and frozen logistic model. A score below 0.60 flags a prediction for review. This exploratory flag stays separate from the four-class accuracy and the ONNX outputs. The Isolation Forest baseline measures known fault detection only.

After checking labels and probabilities against ONNX Runtime, Colab downloads `Sentinel-Phase6C.zip` with `candidate.onnx`, `report.json` and per-window `predictions.json`. No live model changes occur. Evaluate on new independent data before deployment.

### Phase 6D confidence and false alarms

Collect a new matrix from the repository root with `node ml/experiments/run.js --calibration --seed 60627`. Only ShopSphere MongoDB and Redis are needed. Substitute the printed dataset ID below. The builder checks the original training measurements and reviewed Phase 6C ZIP by SHA-256. The historical files are local inputs and do not ship with a clean checkout.

```powershell
node ml/training/prepare-calibration.js <fresh-id> shopsphere-bbad74d6-440a-4675-b40b-97ee8356c8ec shopsphere-4f5dd31c-e3aa-4866-a81c-09d3e6fbac28 "$HOME\Downloads\Sentinel-ML-Tests\Sentinel-Phase6C.zip"
```

Upload only `Sentinel-Phase6D.ipynb` from the fresh dataset directory to a Colab CPU session. Choose **Runtime → Run all**. The notebook embeds the previous model archive and trial measurements. It keeps earlier test runs out of training. The new matrix adds two healthy training runs at each of 2, 3, 4, 5 and 6 visits/s. The 39 test runs contain 15 healthy runs and 24 fault runs. Only CPU duty, query delay and cache expiry are injected. CPU is local to the experiment thread.

Training uses four folds grouped by run. Selection weights healthy recall and mean fault-class recall equally. Out-of-fold log loss selects a temperature. Compare raw and calibrated log loss and Brier scores on the untouched test runs before claiming improvement. The review rule flags low scores, suspected faults within the observed healthy range, and inputs beyond the training limits. It cannot establish recognition of new fault types.

`Sentinel-Phase6D.zip` contains the raw four-class model, `report.json` with separate calibration and review settings, `predictions.json` and a compact `evaluation.json` for the dashboard. Each trial counts at most one alarm. Delay ends at the first correctly identified fault window. Hourly rates extrapolated from short healthy trials are unstable. No automatic model promotion occurs.
