"""Competition metric: macro-averaged AUC-ROC across the 12 labels."""

from __future__ import annotations

import numpy as np
from sklearn.metrics import roc_auc_score

from rsna_knee.constants import LABELS


def macro_auc(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    """y_true, y_pred: (n_samples, N_LABELS). Returns per-label AUC + the macro mean.

    Skips (with NaN) any label that has only one class present in y_true for this split,
    since AUC is undefined there -- caller should ensure CV folds keep both classes
    represented per label wherever possible (see training/cv_split.py).
    """
    per_label = {}
    for i, label in enumerate(LABELS):
        col_true = y_true[:, i]
        if len(np.unique(col_true)) < 2:
            per_label[label] = float("nan")
            continue
        per_label[label] = roc_auc_score(col_true, y_pred[:, i])

    valid = [v for v in per_label.values() if not np.isnan(v)]
    per_label["macro_auc"] = float(np.mean(valid)) if valid else float("nan")
    return per_label
