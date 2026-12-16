# @sentinel/ml

The Sentinel classifier: a JavaScript multiclass logistic regression over three telemetry features. It needs no Python and no GPU.

- `src/telemetry.js`: synthetic generator `sample(id)`, `predict(x, model)`, class names, features and playbook actions (unchanged since v0.1)
- `src/model-utils.js`: `modelVersion()` (content hash) and `validateModel()`
- `training/train.js`: `npm run train` (seeded and reproducible) writes `models/model.json`
- `tests/`: `npm test` (node:test)
- `notebooks/Sentinel-Training.ipynb`: the same training on a Google Colab CPU runtime

Evaluation uses synthetic data from the same generator (995/1000 holdout). It checks that the pipeline works and is **not** a claim about real-world accuracy.
