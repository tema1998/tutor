import importlib.util
import json
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations


def _migration(filename: str):
    path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / filename
    spec = importlib.util.spec_from_file_location(filename, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_physics_guides_cover_topics_and_keep_editor_changes():
    first = _migration("0012_physics_theory.py")
    second = _migration("0013_physics_guide.py")
    engine = sa.create_engine("sqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE subjects (id varchar PRIMARY KEY)"))
        conn.execute(sa.text("CREATE TABLE topics (id char(32) PRIMARY KEY, subject_id varchar, title varchar, position integer)"))
        conn.execute(sa.text("INSERT INTO subjects (id) VALUES ('physics')"))
        with Operations.context(MigrationContext.configure(conn)):
            first.upgrade()
            conn.execute(sa.text("UPDATE topics SET theory = :value WHERE title = :title"),
                         {"title": "Кинематика", "value": '[{"name":"Моя формула","formula":"$x=1$","note":"Из админки"}]'})
            second.upgrade()
        topics = conn.execute(sa.text("SELECT title, theory, guide FROM topics WHERE subject_id = 'physics'")).all()
        assert len(topics) == 29
        for title, raw_theory, raw_guide in topics:
            theory, guide = json.loads(raw_theory), json.loads(raw_guide)
            assert len(theory) >= 4, title
            assert len(guide) == 3 and all(block["body"] for block in guide), title
            if title == "Кинематика":
                assert theory[0] == {"name": "Моя формула", "formula": "$x=1$", "note": "Из админки"}
    engine.dispose()
