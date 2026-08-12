"""Validate weak-label extraction quality against the 58 gold-labeled studies.

Run this before trusting weak labels on the other 4,349 studies. Per-label precision /
recall / F1 against gold tells you which rubric entries need tightening.
"""

from __future__ import annotations

import pandas as pd

from rsna_knee.constants import ID_COLUMN, LABELS


def evaluate_against_gold(gold_df: pd.DataFrame, weak_df: pd.DataFrame, threshold: float = 0.5) -> pd.DataFrame:
    """gold_df/weak_df must both be indexed by StudyInstanceUID with the 12 label columns.

    gold_df labels are assumed hard 0/1 (as in train.csv for the 58 labeled studies).
    weak_df labels are soft scores in [0, 1]; thresholded at `threshold` for comparison.
    """
    merged = gold_df[[ID_COLUMN] + LABELS].merge(
        weak_df[[ID_COLUMN] + LABELS], on=ID_COLUMN, suffixes=("_gold", "_weak")
    )
    if merged.empty:
        raise ValueError("No overlapping StudyInstanceUID between gold and weak label sets")

    rows = []
    for label in LABELS:
        gold = merged[f"{label}_gold"].astype(float)
        pred = (merged[f"{label}_weak"].astype(float) >= threshold).astype(float)

        tp = ((gold == 1) & (pred == 1)).sum()
        fp = ((gold == 0) & (pred == 1)).sum()
        fn = ((gold == 1) & (pred == 0)).sum()
        tn = ((gold == 0) & (pred == 0)).sum()

        precision = tp / (tp + fp) if (tp + fp) else float("nan")
        recall = tp / (tp + fn) if (tp + fn) else float("nan")
        f1 = (
            2 * precision * recall / (precision + recall)
            if precision and recall and (precision + recall)
            else float("nan")
        )
        rows.append(
            {
                "label": label,
                "n_gold_positive": int(gold.sum()),
                "tp": int(tp),
                "fp": int(fp),
                "fn": int(fn),
                "tn": int(tn),
                "precision": precision,
                "recall": recall,
                "f1": f1,
            }
        )
    return pd.DataFrame(rows).set_index("label")
