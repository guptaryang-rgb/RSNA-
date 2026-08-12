#!/usr/bin/env python
"""Validate weak-label extraction quality against the 58 gold-labeled studies.

Usage:
    python scripts/validate_weak_labels.py --train-csv data/train.csv \
        --weak-labels data/weak_labels.csv
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).parent.parent / "src"))

from rsna_knee.constants import LABELS
from rsna_knee.labeling.validate import evaluate_against_gold


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--train-csv", type=Path, required=True)
    parser.add_argument("--weak-labels", type=Path, required=True)
    parser.add_argument("--threshold", type=float, default=0.5)
    args = parser.parse_args()

    train_df = pd.read_csv(args.train_csv)
    gold_df = train_df[train_df[LABELS].notna().all(axis=1)]
    weak_df = pd.read_csv(args.weak_labels)

    # The extractor also runs against the 58 gold studies here purely for validation, not
    # for training -- production weak-label training data should only use its output on
    # the studies that lack gold labels.
    report = evaluate_against_gold(gold_df, weak_df, threshold=args.threshold)
    pd.set_option("display.width", 120)
    print(report)


if __name__ == "__main__":
    main()
