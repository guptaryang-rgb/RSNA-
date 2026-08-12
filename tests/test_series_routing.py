import pandas as pd

from rsna_knee.data.series_routing import relevance_matrix, select_series_for_study


def _series_df():
    return pd.DataFrame(
        {
            "SeriesInstanceUID": ["s1", "s2", "s3", "s4"],
            "Anatomical_Plane": ["Sagittal", "Axial", "Coronal", "Axial"],
            "Fluid_Sensitive": [1, 0, 1, 1],
        }
    )


def test_relevance_matrix_pf_oa_requires_axial():
    rel = relevance_matrix(_series_df())
    assert rel.loc["s2", "PF OA"] == True  # noqa: E712
    assert rel.loc["s1", "PF OA"] == False  # noqa: E712


def test_relevance_matrix_effusion_requires_fluid_sensitive():
    rel = relevance_matrix(_series_df())
    assert rel.loc["s1", "Effusion"] == True  # noqa: E712
    assert rel.loc["s2", "Effusion"] == False  # noqa: E712 (axial, not fluid sensitive)


def test_select_series_under_max_returns_all():
    df = _series_df()
    out = select_series_for_study(df, max_series=10)
    assert len(out) == len(df)


def test_select_series_respects_max_series():
    df = _series_df()
    out = select_series_for_study(df, max_series=2)
    assert len(out) == 2
