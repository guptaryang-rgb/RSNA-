"""Per-series 2.5D encoder: a slice stack (treated as channels) -> a fixed embedding."""

from __future__ import annotations

import torch
import torch.nn as nn
import torchvision


class SeriesEncoder(nn.Module):
    """Wraps a 2D CNN backbone, adapted to take a stack of slices as input channels.

    2.5D rather than full 3D: cheap, works well for MRI-slice-stack classification, and
    lets us reuse strong ImageNet-pretrained backbones (allowed as external data -- freely
    and publicly available pretrained weights).
    """

    def __init__(self, n_slices: int, embed_dim: int = 512, backbone: str = "resnet18"):
        super().__init__()
        net = getattr(torchvision.models, backbone)(weights="DEFAULT")

        # Replace first conv to accept n_slices channels instead of 3, averaging the
        # pretrained RGB filters across the new channel count to keep sensible init.
        old_conv = net.conv1
        new_conv = nn.Conv2d(
            n_slices, old_conv.out_channels, kernel_size=old_conv.kernel_size,
            stride=old_conv.stride, padding=old_conv.padding, bias=False,
        )
        with torch.no_grad():
            mean_weight = old_conv.weight.mean(dim=1, keepdim=True)
            new_conv.weight[:] = mean_weight.repeat(1, n_slices, 1, 1)
        net.conv1 = new_conv

        in_features = net.fc.in_features
        net.fc = nn.Identity()
        self.backbone = net
        self.proj = nn.Linear(in_features, embed_dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # x: (batch, n_slices, H, W)
        feats = self.backbone(x)
        return self.proj(feats)
