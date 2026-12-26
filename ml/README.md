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
