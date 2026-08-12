"""
RSNA Knee Abnormality Detection -- Day-1 baseline submission notebook.

PURPOSE: not to be a good model. It's to prove the submission mechanics work end-to-end
on Kaggle (no internet, <=9hr runtime, correct submission.csv format, doesn't crash on
the real hidden test set) BEFORE investing in the real image model. Predicts, for every
test study, the label prevalence measured on the 58 gold-labeled training studies --
constant per label, ignores the image entirely. This should score noticeably above 0.5
macro AUC only by luck/class-imbalance artifacts; treat it as a plumbing check, not a
real score. Once this comes back from Kaggle, we know the notebook harness itself is
solid and can drop the real KneeStudyModel in behind the same submission-writing code.

HOW TO USE ON KAGGLE:
  1. Create a new Notebook attached to the "RSNA Knee Abnormality Detection" competition
     (Add Data -> Competition data). This mounts train.csv/test.csv etc. at
     /kaggle/input/rsna-knee-abnormality-detection/ automatically -- no download needed.
  2. Copy this file's contents into the notebook's single code cell (or split into cells
     at the `# %%` markers below -- they're just visual dividers, not required).
  3. Internet must be OFF (Settings -> Internet -> Off) since this only uses the stdlib +
     pandas, which are already present, and OFF is required for actual submission runs
     anyway -- testing with it off now avoids a surprise on the real submission.
  4. Run All. It writes /kaggle/working/submission.csv.
  5. Click "Submit to Competition" to get a real Public LB score back.
"""

import os

import pandas as pd

# %% Paths -- auto-locate train.csv rather than hardcoding a mount path, since Kaggle's
# competition-data mount can be nested under /kaggle/input/competitions/<slug>/ rather
# than directly under /kaggle/input/<slug>/.
TRAIN_CSV = None
for dirpath, _, filenames in os.walk("/kaggle/input"):
    if "train.csv" in filenames:
        TRAIN_CSV = os.path.join(dirpath, "train.csv")
        break

if TRAIN_CSV is not None:
    COMP_DIR = os.path.dirname(TRAIN_CSV)
else:
    # Fallback for local dry-run against the CSVs in this repo's data/ dir.
    COMP_DIR = os.path.join(os.path.dirname(__file__), "..", "data")
    TRAIN_CSV = os.path.join(COMP_DIR, "train.csv")

print("Using competition data at:", COMP_DIR)

TEST_CSV = os.path.join(COMP_DIR, "test.csv")
SAMPLE_SUB_CSV = os.path.join(COMP_DIR, "sample_submission.csv")
OUT_PATH = "submission.csv" if not os.path.isdir("/kaggle/working") else "/kaggle/working/submission.csv"

LABELS = [
    "ACL", "MCL", "Medial Meniscus", "Lateral Meniscus", "Medial OA", "Lateral OA",
    "PF OA", "Effusion", "Synovitis", "Baker's", "Contusion", "Fracture",
]
ID_COL = "StudyInstanceUID"

# %% Compute per-label prevalence from the 58 gold-labeled studies.
train_df = pd.read_csv(TRAIN_CSV)
gold = train_df[train_df[LABELS].notna().all(axis=1)]
assert len(gold) > 0, "No gold-labeled studies found -- check TRAIN_CSV path/schema"

prevalence = gold[LABELS].astype(float).mean()
print(f"Gold-labeled studies: {len(gold)} / {len(train_df)}")
print("Per-label prevalence (used as the constant prediction for every test study):")
print(prevalence.round(4))

# %% Build submission: same prevalence-based row for every test study.
test_df = pd.read_csv(TEST_CSV)
submission = pd.DataFrame({ID_COL: test_df[ID_COL]})
for label in LABELS:
    submission[label] = float(prevalence[label])

# Column order must exactly match sample_submission.csv.
sample_sub = pd.read_csv(SAMPLE_SUB_CSV)
submission = submission[list(sample_sub.columns)]

assert list(submission.columns) == list(sample_sub.columns), "Column order mismatch vs sample_submission.csv"
assert len(submission) == len(test_df), "Row count mismatch vs test.csv"
assert submission[LABELS].isna().sum().sum() == 0, "NaNs in submission -- every cell must be a probability"

submission.to_csv(OUT_PATH, index=False)
print(f"Wrote {len(submission)} rows to {OUT_PATH}")
print(submission.head())
