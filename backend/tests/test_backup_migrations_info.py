"""F10: discover the Alembic head and known revisions from migration files."""

from pathlib import Path

from app.backup.migrations_info import discover_head, load_revisions

VERSIONS = Path(__file__).resolve().parents[1] / "migrations" / "versions"


def test_discovers_single_head_from_real_tree():
    head = discover_head(VERSIONS)
    assert head == "a2c4e6f8b1d3"


def test_revision_chain_is_complete_and_connected():
    revs = load_revisions(VERSIONS)
    assert len(revs) >= 17
    referenced = set().union(*revs.values()) if revs else set()
    # every parent referenced by some migration is itself a known revision (no dangling links)
    assert referenced - set(revs) == set()


def test_both_plain_and_annotated_forms_parse(tmp_path):
    (tmp_path / "a_base.py").write_text("revision = \"aaa\"\ndown_revision = None\n")
    (tmp_path / "b_next.py").write_text(
        "revision: str = 'bbb'\ndown_revision: Union[str, None] = 'aaa'\n")
    (tmp_path / "__init__.py").write_text("")
    revs = load_revisions(tmp_path)
    assert revs == {"aaa": set(), "bbb": {"aaa"}}
    assert discover_head(tmp_path) == "bbb"


def test_empty_or_missing_dir_returns_none(tmp_path):
    assert discover_head(tmp_path / "nope") is None
    assert load_revisions(tmp_path / "nope") == {}
