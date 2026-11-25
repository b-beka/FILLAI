"""Тест модуля собирается один раз и дальше отдаётся из базы"""
import uuid

import pytest

from app.db_models import Course, CourseModule, Enrollment, Lesson
from app.routers import courses as courses_router

GOOD = {
    "tests": [
        {"question": f"Вопрос {i}", "options": ["a", "b", "c", "d"], "correct": 1, "explanation": "потому что"}
        for i in range(3)
    ]
}


class FakeGenerator:
    def __init__(self, result=None, error=None):
        self.result, self.error, self.calls = result, error, 0

    async def generate_module_tests(self, **kwargs):
        self.calls += 1
        if self.error:
            raise self.error
        return self.result


@pytest.fixture
def module(db, other_user):
    course = Course(id=uuid.uuid4(), title="Курс", description="d", created_by=other_user.id, level="beginner")
    db.add(course)
    db.flush()
    mod = CourseModule(id=uuid.uuid4(), course_id=course.id, title="Модуль", description="о модуле", order=0)
    db.add(mod)
    db.flush()
    db.add(Lesson(id=uuid.uuid4(), module_id=mod.id, title="Урок", content="{}", order=0))
    db.commit()
    return mod


@pytest.fixture
def gen(monkeypatch):
    fake = FakeGenerator(result=GOOD)
    monkeypatch.setattr(courses_router, "get_test_generator", lambda: fake)
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    return fake


def enroll(db, user, module):
    db.add(Enrollment(user_id=user.id, course_id=module.course_id))
    db.commit()


def url(module):
    return f"/api/courses/modules/{module.id}/test"


def test_requires_login(client, module):
    assert client.get(url(module)).status_code == 401


def test_missing_module_is_404(client, auth_headers, gen):
    assert client.get(f"/api/courses/modules/{uuid.uuid4()}/test", headers=auth_headers).status_code == 404


def test_stranger_is_forbidden(client, auth_headers, module, gen):
    assert client.get(url(module), headers=auth_headers).status_code == 403
    assert gen.calls == 0


def test_generates_saves_and_reuses(client, db, test_user, auth_headers, module, gen):
    enroll(db, test_user, module)
    first = client.get(url(module), headers=auth_headers)
    assert first.status_code == 200
    assert len(first.json()["tests"]) == 3
    db.refresh(module)
    assert module.test_json["tests"][0]["question"] == "Вопрос 0"

    second = client.get(url(module), headers=auth_headers)
    assert second.json() == first.json()
    assert gen.calls == 1


def test_author_can_open(client, db, other_user, module, gen):
    from app.auth import create_access_token

    token = create_access_token({"sub": str(other_user.id)})
    r = client.get(url(module), headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200


def test_model_failure_is_not_saved(client, db, test_user, auth_headers, module, monkeypatch):
    enroll(db, test_user, module)
    fake = FakeGenerator(error=RuntimeError("boom"))
    monkeypatch.setattr(courses_router, "get_test_generator", lambda: fake)
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    r = client.get(url(module), headers=auth_headers)
    assert r.status_code == 502
    assert "boom" not in r.text
    db.refresh(module)
    assert module.test_json is None


@pytest.mark.parametrize(
    "bad",
    [
        {"tests": []},
        {"tests": [{"question": "q", "options": ["a", "b"], "correct": 0, "explanation": "e"}]},
        {"tests": [{"question": "q", "options": ["a", "b", "c", "d"], "correct": 7, "explanation": "e"}]},
        {"nope": 1},
    ],
)
def test_invalid_generation_is_not_saved(client, db, test_user, auth_headers, module, monkeypatch, bad):
    enroll(db, test_user, module)
    monkeypatch.setattr(courses_router, "get_test_generator", lambda: FakeGenerator(result=bad))
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    assert client.get(url(module), headers=auth_headers).status_code == 502
    db.refresh(module)
    assert module.test_json is None


def test_corrupt_stored_test_is_regenerated(client, db, test_user, auth_headers, module, gen):
    enroll(db, test_user, module)
    module.test_json = {"tests": [{"question": "q"}]}
    db.commit()
    assert client.get(url(module), headers=auth_headers).status_code == 200
    assert gen.calls == 1


def test_seed_stores_tests(db, test_user):
    import json
    from pathlib import Path

    from scripts.seed_example_course import seed

    gold = json.loads((Path(__file__).parents[1] / "app/examples/gold_course.json").read_text(encoding="utf-8"))
    course = seed(db, test_user, gold)
    for mod, src in zip(course.modules, gold["course"]["modules"]):
        assert mod.test_json == src["test"]


def test_backfill_updates_only_matching_courses(db, test_user, other_user):
    import json
    from pathlib import Path

    from scripts.backfill_module_tests import backfill
    from scripts.seed_example_course import seed

    gold = json.loads((Path(__file__).parents[1] / "app/examples/gold_course.json").read_text(encoding="utf-8"))
    course = seed(db, test_user, gold)
    for m in course.modules:
        m.test_json = None
    db.commit()

    assert backfill(db, test_user, gold) == (1, len(gold["course"]["modules"]))
    db.refresh(course)
    assert all(m.test_json for m in course.modules)
    # повторный запуск ничего не ломает
    assert backfill(db, other_user, gold) == (0, 0)
