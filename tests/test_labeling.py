import pandas as pd

from rsna_knee.constants import LABELS
from rsna_knee.labeling.extract import (
    ExtractionResult,
    extract_labels_for_report,
    result_to_row,
)
from rsna_knee.labeling.rubric import RUBRIC
from rsna_knee.labeling.schema import empty_result
from rsna_knee.labeling.validate import evaluate_against_gold


def test_rubric_covers_all_labels():
    assert set(RUBRIC.keys()) == set(LABELS)


class _FakeClient:
    def __init__(self, response: dict):
        self.response = response

    def extract(self, prompt: str, json_schema: dict) -> dict:
        return self.response


def test_extract_labels_all_negative():
    client = _FakeClient(empty_result())
    for label in LABELS:
        client.response[label] = {"call": "negative", "quote": ""}
    result = extract_labels_for_report("study1", "no abnormality seen", client)
    assert all(v == 0.0 for v in result.labels.values())


def test_extract_labels_self_consistency_softens_disagreement():
    responses = [
        {label: {"call": "positive", "quote": "x"} for label in LABELS},
        {label: {"call": "negative", "quote": ""} for label in LABELS},
    ]

    class _AlternatingClient:
        def __init__(self):
            self.i = 0

        def extract(self, prompt, json_schema):
            r = responses[self.i % 2]
            self.i += 1
            return r

    result = extract_labels_for_report("study1", "ambiguous text", _AlternatingClient(), n_samples=2)
    for label in LABELS:
        assert result.labels[label] == 0.5
        assert result.calls[label] == "uncertain"


def test_result_to_row_shape():
    result = ExtractionResult(
        study_id="s1",
        labels={label: 1.0 for label in LABELS},
        calls={label: "positive" for label in LABELS},
        quotes={label: "" for label in LABELS},
    )
    row = result_to_row(result)
    assert row["StudyInstanceUID"] == "s1"
    assert all(row[label] == 1.0 for label in LABELS)


def test_evaluate_against_gold_perfect_match():
    gold = pd.DataFrame({"StudyInstanceUID": ["a", "b"], **{l: [1, 0] for l in LABELS}})
    weak = pd.DataFrame({"StudyInstanceUID": ["a", "b"], **{l: [0.9, 0.1] for l in LABELS}})
    report = evaluate_against_gold(gold, weak)
    assert (report["precision"] == 1.0).all()
    assert (report["recall"] == 1.0).all()
