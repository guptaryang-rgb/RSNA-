"""Training/eval loop. Per-study forward passes (variable series count) accumulated into
a pseudo-batch for the loss/optimizer step, since KneeStudyModel.forward operates on one
study's series list at a time (see models/study_model.py docstring)."""

from __future__ import annotations

import logging

import numpy as np
import torch
from torch.utils.data import DataLoader

from rsna_knee.training.losses import focal_bce_loss
from rsna_knee.training.metrics import macro_auc

logger = logging.getLogger(__name__)


def run_epoch(
    model: torch.nn.Module,
    loader: DataLoader,
    optimizer: torch.optim.Optimizer | None,
    device: torch.device,
    train: bool,
) -> dict:
    model.train(mode=train)
    all_logits, all_labels = [], []
    total_loss, n_batches = 0.0, 0

    for batch in loader:
        batch_logits = []
        for i in range(len(batch["study_id"])):
            series = [s.to(device) for s in batch["series"][i]]
            plane_ids = batch["plane_ids"][i].to(device)
            fluid_flags = batch["fluid_flags"][i].to(device)
            logits = model(series, plane_ids, fluid_flags)
            batch_logits.append(logits)
        logits = torch.stack(batch_logits, dim=0)
        labels = batch["labels"].to(device)
        weight = batch["weight"].to(device)

        loss = focal_bce_loss(logits, labels, sample_weight=weight)

        if train:
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()

        total_loss += loss.item()
        n_batches += 1
        all_logits.append(logits.detach().cpu().numpy())
        all_labels.append(labels.detach().cpu().numpy())

    preds = 1 / (1 + np.exp(-np.concatenate(all_logits, axis=0)))
    targets = np.concatenate(all_labels, axis=0)
    metrics = macro_auc(targets, preds)
    metrics["loss"] = total_loss / max(1, n_batches)
    return metrics
