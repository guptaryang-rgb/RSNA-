#!/usr/bin/env python
"""Quick sanity/EDA pass over the real competition CSVs -- confirms the schema and the
forum's key facts (58/4407 gold labels, series-per-study distribution, plane/fluid-
sensitive coverage) before trusting the rest of the pipeline against them.

Usage:
    python scripts/inspect_data.py --data-dir data/
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).parent.parent / "src"))

from rsna_knee.constants import ID_COLUMN, LABELS


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path, default=Path("data"))
    args = parser.parse_args()

    train_df = pd.read_csv(args.data_dir / "train.csv")
    series_df = pd.read_csv(args.data_dir / "train_series.csv")

    gold = train_df[train_df[LABELS].notna().all(axis=1)]
    unlabeled = train_df[train_df[LABELS].isna().all(axis=1)]

    print(f"train.csv: {len(train_df)} studies total")
    print(f"  gold-labeled: {len(gold)}")
    print(f"  report-only (need weak labeling): {len(unlabeled)}")
    partial = len(train_df) - len(gold) - len(unlabeled)
    if partial:
        print(f"  WARNING: {partial} studies have partial label columns filled -- "
              "forum reports all-or-nothing labeling, investigate before assuming that holds.")

    print("\nPrevalence among the 58 gold studies (%):")
    print((gold[LABELS].astype(float).mean() * 100).round(1).sort_values(ascending=False))
    print(f"\nMean findings per gold study: {gold[LABELS].astype(float).sum(axis=1).mean():.2f}")

    print(f"\ntrain_series.csv: {len(series_df)} series across {series_df[ID_COLUMN].nunique()} studies")
    per_study = series_df.groupby(ID_COLUMN).size()
    print(per_study.describe())
    print("\nAnatomical_Plane counts:")
    print(series_df["Anatomical_Plane"].value_counts(dropna=False))
    print("\nFluid_Sensitive counts:")
    print(series_df["Fluid_Sensitive"].value_counts(dropna=False))

    missing_studies = set(train_df[ID_COLUMN]) - set(series_df[ID_COLUMN])
    if missing_studies:
        print(f"\nWARNING: {len(missing_studies)} studies in train.csv have no series rows in train_series.csv")


if __name__ == "__main__":
    main()
