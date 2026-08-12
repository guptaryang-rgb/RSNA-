#!/usr/bin/env python
"""Train the image-only study-level model on gold + weak labels with grouped CV.

Usage:
    python scripts/train.py --config configs/train.yaml
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import pandas as pd
import torch
import yaml
from torch.utils.data import DataLoader

sys.path.insert(0, str(Path(__file__).parent.parent / "src"))

from rsna_knee.constants import ID_COLUMN, LABELS
from rsna_knee.data.dataset import KneeStudyDataset, collate_studies
from rsna_knee.models.study_model import KneeStudyModel
from rsna_knee.training.cv_split import make_folds
from rsna_knee.training.loop import run_epoch


def build_label_pool(cfg: dict) -> pd.DataFrame:
    train_df = pd.read_csv(cfg["data"]["train_csv"])
    gold_df = train_df[train_df[LABELS].notna().all(axis=1)].copy()
    gold_df["label_source"] = "gold"
    gold_df["weight"] = cfg["data"]["gold_weight"]

    weak_path = Path(cfg["data"]["weak_labels_csv"])
    if weak_path.exists():
        weak_df = pd.read_csv(weak_path)
        weak_df["label_source"] = "weak"
        # Confidence-derived weight: distance from 0.5 doubled, so a confident
        # positive/negative weighs close to weak_weight_scale and an uncertain
        # (~0.5) call weighs close to zero.
        confidence = (weak_df[LABELS].astype(float) - 0.5).abs().mean(axis=1) * 2
        weak_df["weight"] = confidence * cfg["data"]["weak_weight_scale"]
        pool = pd.concat([gold_df, weak_df], ignore_index=True)
    else:
        print(f"WARNING: {weak_path} not found, training on gold-only ({len(gold_df)} studies). "
              "Run scripts/run_weak_labeling.py first for the full training signal.")
        pool = gold_df

    return pool.drop_duplicates(subset=[ID_COLUMN], keep="first").reset_index(drop=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--fold", type=int, default=0, help="which fold to hold out for eval")
    args = parser.parse_args()

    cfg = yaml.safe_load(args.config.read_text())
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    pool = build_label_pool(cfg)
    folds = make_folds(
        pool, n_folds=cfg["training"]["n_folds"],
        group_col=cfg["training"]["group_col"], seed=cfg["training"]["seed"],
    )

    train_df = pool[folds != args.fold].reset_index(drop=True)
    val_df = pool[folds == args.fold].reset_index(drop=True)
    print(f"Fold {args.fold}: {len(train_df)} train studies, {len(val_df)} val studies")

    series_df = pd.read_csv(cfg["data"]["train_series_csv"])
    series_root = Path(cfg["data"]["train_series_root"])

    train_ds = KneeStudyDataset(train_df, series_df, series_root, max_series=cfg["model"]["max_series"], train=True)
    val_ds = KneeStudyDataset(val_df, series_df, series_root, max_series=cfg["model"]["max_series"], train=False)

    train_loader = DataLoader(train_ds, batch_size=cfg["training"]["batch_size"], shuffle=True, collate_fn=collate_studies)
    val_loader = DataLoader(val_ds, batch_size=cfg["training"]["batch_size"], shuffle=False, collate_fn=collate_studies)

    model = KneeStudyModel(
        n_slices=cfg["model"]["n_slices"], embed_dim=cfg["model"]["embed_dim"], backbone=cfg["model"]["backbone"],
    ).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=cfg["training"]["lr"], weight_decay=cfg["training"]["weight_decay"])

    ckpt_dir = Path(cfg["output"]["checkpoint_dir"])
    ckpt_dir.mkdir(parents=True, exist_ok=True)
    best_auc = -1.0

    for epoch in range(cfg["training"]["epochs"]):
        train_metrics = run_epoch(model, train_loader, optimizer, device, train=True)
        val_metrics = run_epoch(model, val_loader, None, device, train=False)
        print(
            f"epoch {epoch}: train_loss={train_metrics['loss']:.4f} "
            f"val_loss={val_metrics['loss']:.4f} val_macro_auc={val_metrics['macro_auc']:.4f}"
        )
        if val_metrics["macro_auc"] > best_auc:
            best_auc = val_metrics["macro_auc"]
            torch.save({"model_state_dict": model.state_dict(), "val_metrics": val_metrics},
                       ckpt_dir / f"best_fold{args.fold}.pt")

    print(f"Best val macro AUC (fold {args.fold}): {best_auc:.4f}")


if __name__ == "__main__":
    main()
