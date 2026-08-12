# RSNA Knee Abnormality Detection

Team pipeline for the [RSNA Knee Abnormality Detection](https://www.kaggle.com/competitions/rsna-knee-abnormality-detection)
Kaggle competition (macro-AUC over 12 findings, image+report → image-only-at-inference).

## The core constraint this repo is built around

- `train.csv` has 4,407 studies but only **58** have gold labels; the rest are unlabeled
  but every study has a free-text `Report`.
- **Reports are not available at test time.** The host confirmed the hidden test set has
  no `Report` field. So text can only be used to *derive training labels* — the submitted
  inference pipeline must run on DICOM pixel data + series metadata alone.
- Reports are multilingual (Latin/Greek/Cyrillic) — no English-only keyword matching.

This repo is therefore split into two pipelines that only share data at training time:

1. **`src/rsna_knee/labeling/`** — offline, uses `Report` text (with an LLM) to weak-label
   the 4,349 unlabeled studies against the host's clinical rubric. Runs locally/with API
   access, with internet. Never runs inside the submission notebook.
2. **`src/rsna_knee/models` + `training` + `inference`** — image-only multi-label
   classifier trained on gold + weak labels, exported as a Kaggle-notebook-compatible
   inference script that needs no internet and no report text.

See `docs/STRATEGY.md` for the full plan.

## Layout

```
configs/                 YAML configs (paths, training hyperparams, label rubric)
src/rsna_knee/
  data/                   DICOM loading, series routing, dataset/dataloader
  labeling/               LLM-based weak-labeling of report text -> label CSV
  models/                 series encoder + study-level multi-series aggregator
  training/               CV split, train loop, loss, metrics
  inference/              Kaggle-notebook inference entrypoint
scripts/                  CLI entrypoints (run_weak_labeling.py, train.py, predict.py)
notebooks/                exploration notebooks
tests/                    unit tests (label rubric parsing, series routing, CV split)
```

## Quickstart (once data is downloaded locally under `data/`)

```bash
pip install -r requirements.txt

# 1. Weak-label the 4,349 report-only studies (needs an LLM API key; offline/dev only)
python scripts/run_weak_labeling.py --train-csv data/train.csv --out data/weak_labels.csv

# 2. Merge gold (58) + weak labels, build CV folds, train
python scripts/train.py --config configs/train.yaml

# 3. Export inference-ready weights + run the no-internet inference script
python scripts/predict.py --config configs/inference.yaml --out submission.csv
```

## Fastest path to a real leaderboard number

`notebooks/kaggle_baseline_submission.py` is a Kaggle-notebook-ready plumbing check: it
predicts each label's prevalence (measured on the 58 gold studies) as a constant for
every test study, ignoring images entirely. It exists to validate the submission
mechanics (no internet, correct `submission.csv` schema, runs clean on the real hidden
test set) before the real image model is trained. Paste it into a Kaggle Notebook attached
to the competition data and submit -- see the file's docstring for exact steps.
