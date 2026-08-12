"""Guard rail for the single most important architectural constraint in this repo:
reports are not available at test time, so the inference path must never import the
report-reading labeling package."""

import ast
from pathlib import Path

SRC = Path(__file__).parent.parent / "src" / "rsna_knee"


def _imported_modules(py_file: Path) -> set[str]:
    tree = ast.parse(py_file.read_text(), filename=str(py_file))
    modules = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            modules.add(node.module)
    return modules


def test_inference_does_not_import_labeling():
    for py_file in (SRC / "inference").rglob("*.py"):
        modules = _imported_modules(py_file)
        offending = {m for m in modules if m.startswith("rsna_knee.labeling")}
        assert not offending, f"{py_file} imports report-reading code: {offending}"


def test_models_does_not_import_labeling():
    for py_file in (SRC / "models").rglob("*.py"):
        modules = _imported_modules(py_file)
        offending = {m for m in modules if m.startswith("rsna_knee.labeling")}
        assert not offending, f"{py_file} imports report-reading code: {offending}"
