"""LLM-based weak label extraction from report text.

This module is intentionally the only place in the codebase that reads `Report` text.
Nothing under `rsna_knee/inference` or `rsna_knee/models` may import from this package --
reports are not available at test time, so anything that touches them cannot be part of
the submitted inference path (enforced by `tests/test_no_report_leakage.py`).

The actual LLM call is behind a small `LLMClient` protocol so this can be pointed at any
provider (Anthropic, OpenAI, a local open-weight model, ...) -- the host has confirmed
sending report text to commercially hosted LLM APIs for this purpose is permitted.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from typing import Protocol

from rsna_knee.constants import LABELS
from rsna_knee.labeling.rubric import build_prompt
from rsna_knee.labeling.schema import empty_result, label_extraction_json_schema

logger = logging.getLogger(__name__)


class LLMClient(Protocol):
    """Minimal interface a provider client must satisfy."""

    def extract(self, prompt: str, json_schema: dict) -> dict:
        """Return a dict matching `label_extraction_json_schema()`."""
        ...


CALL_TO_SCORE = {"positive": 1.0, "negative": 0.0, "uncertain": 0.5}


@dataclass
class ExtractionResult:
    study_id: str
    labels: dict  # label -> soft score in [0, 1]
    calls: dict  # label -> raw call string, for auditing
    quotes: dict  # label -> justification quote


def extract_labels_for_report(
    study_id: str, report_text: str, client: LLMClient, n_samples: int = 1
) -> ExtractionResult:
    """Extract weak labels for a single report.

    If n_samples > 1, calls the LLM multiple times and uses agreement across calls as a
    self-consistency confidence signal, softening the score toward 0.5 when calls disagree
    rather than trusting a single pass.
    """
    prompt = build_prompt(report_text)
    schema = label_extraction_json_schema()

    votes = {label: [] for label in LABELS}
    quotes = {label: "" for label in LABELS}
    for _ in range(max(1, n_samples)):
        try:
            raw = client.extract(prompt, schema)
        except Exception:
            logger.exception("LLM extraction call failed for study %s", study_id)
            raw = empty_result()
        for label in LABELS:
            entry = raw.get(label, {"call": "uncertain", "quote": ""})
            votes[label].append(CALL_TO_SCORE.get(entry.get("call"), 0.5))
            if entry.get("call") == "positive" and entry.get("quote"):
                quotes[label] = entry["quote"]

    labels = {label: sum(scores) / len(scores) for label, scores in votes.items()}
    calls = {label: _score_to_call(score) for label, score in labels.items()}
    return ExtractionResult(study_id=study_id, labels=labels, calls=calls, quotes=quotes)


def _score_to_call(score: float) -> str:
    if score >= 0.75:
        return "positive"
    if score <= 0.25:
        return "negative"
    return "uncertain"


def result_to_row(result: ExtractionResult) -> dict:
    row = {"StudyInstanceUID": result.study_id}
    row.update({label: result.labels[label] for label in LABELS})
    return row


def dump_audit_row(result: ExtractionResult) -> str:
    return json.dumps(
        {
            "StudyInstanceUID": result.study_id,
            "calls": result.calls,
            "quotes": result.quotes,
        },
        ensure_ascii=False,
    )
