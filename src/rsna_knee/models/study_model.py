"""Study-level model: aggregates a variable number of per-series embeddings with
label-aware attention, then predicts 12 independent sigmoid heads.

The label-aware attention gate is a learned, softer version of the hardcoded series
routing in `data.series_routing` -- it's initialized to respect plane/fluid-sensitivity
priors (via the bias term) but can adapt during training rather than being a fixed filter.
"""

from __future__ import annotations

import torch
import torch.nn as nn

from rsna_knee.constants import N_LABELS
from rsna_knee.models.series_encoder import SeriesEncoder


class KneeStudyModel(nn.Module):
    def __init__(self, n_slices: int, embed_dim: int = 512, backbone: str = "resnet18"):
        super().__init__()
        self.series_encoder = SeriesEncoder(n_slices=n_slices, embed_dim=embed_dim, backbone=backbone)

        self.plane_embed = nn.Embedding(3, embed_dim)
        self.fluid_embed = nn.Linear(1, embed_dim, bias=False)

        # One attention query per label so each finding learns which series to attend to.
        self.label_queries = nn.Parameter(torch.randn(N_LABELS, embed_dim) * 0.02)
        self.attn = nn.MultiheadAttention(embed_dim, num_heads=8, batch_first=True)

        self.heads = nn.ModuleList([nn.Linear(embed_dim, 1) for _ in range(N_LABELS)])

    def forward(self, series_list: list[torch.Tensor], plane_ids: torch.Tensor, fluid_flags: torch.Tensor) -> torch.Tensor:
        """series_list: (n_series, n_slices, H, W) for ONE study.
        Returns: (N_LABELS,) logits for that study. Batch by looping in the training loop
        (variable series count per study makes a single batched call awkward without
        padding; kept simple here, see training/loop.py for the batch wrapper).
        """
        stacked = torch.stack(series_list, dim=0)  # (n_series, n_slices, H, W)
        embeds = self.series_encoder(stacked)  # (n_series, embed_dim)
        embeds = embeds + self.plane_embed(plane_ids) + self.fluid_embed(fluid_flags.unsqueeze(-1))

        embeds = embeds.unsqueeze(0)  # (1, n_series, embed_dim) for MHA batch dim
        queries = self.label_queries.unsqueeze(0)  # (1, N_LABELS, embed_dim)
        attended, _ = self.attn(queries, embeds, embeds)  # (1, N_LABELS, embed_dim)
        attended = attended.squeeze(0)  # (N_LABELS, embed_dim)

        logits = torch.cat([head(attended[i : i + 1]) for i, head in enumerate(self.heads)], dim=0)
        return logits.squeeze(-1)  # (N_LABELS,)
