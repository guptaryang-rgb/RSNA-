#!/usr/bin/env python
"""Run inference and produce submission.csv. This is the script to adapt into the final
Kaggle submission notebook -- no internet access, no report text dependency.

Usage:
    python scripts/predict.py --config configs/inference.yaml
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).parent.parent / "src"))

from rsna_knee.inference.predict import predict


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    args = parser.parse_args()

    cfg = yaml.safe_load(args.config.read_text())

    predict(
        test_csv=Path(cfg["data"]["test_csv"]),
        test_series_csv=Path(cfg["data"]["test_series_csv"]),
        test_series_root=Path(cfg["data"]["test_series_root"]),
        checkpoint_path=Path(cfg["model"]["checkpoint_path"]),
        out_path=Path(cfg["output"]["submission_path"]),
        n_slices=cfg["model"]["n_slices"],
        max_series=cfg["model"]["max_series"],
    )
    print(f"Wrote {cfg['output']['submission_path']}")


if __name__ == "__main__":
    main()
