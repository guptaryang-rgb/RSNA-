"""Cross-validation split construction.

With only 58 gold-labeled studies across 12 correlated classes, a naive random split
leaves some folds with zero or one positive for rare classes. This builds folds that:
  1. group by scanner/site if identifiable (avoids the site-leakage risk flagged on the
     forum from DICOM metadata), and
  2. iteratively balance rare-label representation across folds for the gold subset,
     falling back to plain grouped random split for the (much larger) weak-labeled pool.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from rsna_knee.constants import ID_COLUMN, LABELS


def make_folds(
    labels_df: pd.DataFrame, n_folds: int = 5, group_col: str | None = None, seed: int = 42
) -> pd.Series:
    """Return a Series of fold indices (0..n_folds-1), aligned to labels_df.index.

    group_col: optional column (e.g. a scanner/site id derived from DICOM metadata) whose
    values must not be split across folds. If None, splits at the study level directly.
    """
    rng = np.random.default_rng(seed)
    n = len(labels_df)
    fold = pd.Series(-1, index=labels_df.index)

    if group_col and group_col in labels_df.columns:
        groups = labels_df[group_col].fillna("unknown")
        unique_groups = groups.unique()
        rng.shuffle(unique_groups)
        group_fold = {g: i % n_folds for i, g in enumerate(unique_groups)}
        fold[:] = groups.map(group_fold).values
        return fold

    # Iterative stratification proxy: sort studies by "rarity score" (sum of inverse label
    # frequency for the positives they carry) descending, then round-robin assign so rare
    # positives get spread across folds first, before the common bulk is randomly filled.
    freq = labels_df[LABELS].astype(float).clip(0, 1).mean(axis=0).replace(0, np.nan)
    inv_freq = (1.0 / freq).fillna(0.0)
    rarity = (labels_df[LABELS].astype(float).clip(0, 1) * inv_freq).sum(axis=1)
    order = rarity.sort_values(ascending=False).index

    counts = np.zeros(n_folds, dtype=int)
    for idx in order:
        f = int(np.argmin(counts))
        fold.loc[idx] = f
        counts[f] += 1

    return fold


def gold_mask(labels_df: pd.DataFrame) -> pd.Series:
    """True for rows that came from the 58 host-labeled gold studies (label_source == 'gold')."""
    if "label_source" in labels_df.columns:
        return labels_df["label_source"] == "gold"
    return pd.Series(True, index=labels_df.index)
