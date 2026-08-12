"""Structured-output schema for LLM-based report label extraction."""

from rsna_knee.constants import LABELS

CALL_VALUES = ["positive", "negative", "uncertain"]


def label_extraction_json_schema() -> dict:
    """JSON schema for a single label's extraction result."""
    call_field = {
        "type": "object",
        "properties": {
            "call": {"type": "string", "enum": CALL_VALUES},
            "quote": {
                "type": "string",
                "description": (
                    "Verbatim short quote from the report justifying the call. "
                    "Empty string if call is negative."
                ),
            },
        },
        "required": ["call", "quote"],
    }
    return {
        "type": "object",
        "properties": {label: call_field for label in LABELS},
        "required": list(LABELS),
    }


def empty_result() -> dict:
    return {label: {"call": "uncertain", "quote": ""} for label in LABELS}
