"""Loss functions for imbalanced multi-label training with weak-label confidence weighting.

The competition metric is macro-averaged per-class AUC, so per-class balance matters more
than overall accuracy -- a class with 90% negatives shouldn't get drowned out by plain BCE.
"""

from __future__ import annotations

import torch
import torch.nn.functional as F


def focal_bce_loss(
    logits: torch.Tensor, targets: torch.Tensor, sample_weight: torch.Tensor | None = None,
    gamma: float = 2.0, alpha: float = 0.25,
) -> torch.Tensor:
    """Per-label focal loss, then weighted by per-study sample confidence (gold vs weak).

    logits, targets: (batch, N_LABELS). targets may be soft (weak-label scores in [0,1]).
    sample_weight: (batch,) -- e.g. 1.0 for gold studies, extraction-confidence for weak.
    """
    bce = F.binary_cross_entropy_with_logits(logits, targets, reduction="none")
    p_t = torch.exp(-bce)
    focal_term = alpha * (1 - p_t) ** gamma
    loss = focal_term * bce  # (batch, N_LABELS)

    per_study = loss.mean(dim=1)  # (batch,)
    if sample_weight is not None:
        per_study = per_study * sample_weight
        return per_study.sum() / sample_weight.sum().clamp_min(1e-8)
    return per_study.mean()
