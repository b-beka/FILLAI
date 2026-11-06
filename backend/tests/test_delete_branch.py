"""Тесты удаления ветви: курсы пользователя в категории и её подтемах"""
import uuid

from app.auth import get_password_hash
from app.db_models import Category, Course, Enrollment, User

URL = "/api/courses/category/"


def _cat(db, label, parent=None):
    c = Category(id=uuid.uuid4(), label=label, parent_id=parent.id if parent else None)
    db.add(c)
    db.commit()
    return c


def _course(db, user, cat, title="C"):
    c = Course(id=uuid.uuid4(), title=title, category_id=cat.id, created_by=user.id, is_public=True)
    db.add(c)
    db.commit()
    return c


def _other_user(db):
    u = User(email="o@example.com", username="otheruser",
             password_hash=get_password_hash("otherpassword123"), role="student", email_verified=True)
    db.add(u)
    db.commit()
    return u


def test_requires_auth(client, db):
    sphere = _cat(db, "Языки")
    assert client.delete(URL + str(sphere.id)).status_code == 401


def test_delete_sphere_removes_subtopic_and_direct_courses(client, db, test_user, auth_headers):
    sphere = _cat(db, "Языки")
    sub = _cat(db, "Английский", sphere)
    a = _course(db, test_user, sub, "A")
    b = _course(db, test_user, sphere, "B")
    db.add(Enrollment(user_id=test_user.id, course_id=a.id))
    db.commit()
    r = client.delete(URL + str(sphere.id), headers=auth_headers)
    assert r.status_code == 200
    assert r.json() == {"deleted": 2}
    assert db.query(Course).count() == 0
    assert db.query(Enrollment).count() == 0
    # Категории остаются
    assert db.query(Category).count() == 2


def test_foreign_courses_untouched(client, db, test_user, auth_headers):
    other = _other_user(db)
    sphere = _cat(db, "Языки")
    sub = _cat(db, "Английский", sphere)
    _course(db, test_user, sub, "mine")
    theirs = _course(db, other, sub, "theirs")
    r = client.delete(URL + str(sphere.id), headers=auth_headers)
    assert r.json() == {"deleted": 1}
    assert [c.id for c in db.query(Course).all()] == [theirs.id]


def test_subtopic_deletes_only_own(client, db, test_user, auth_headers):
    sphere = _cat(db, "Языки")
    sub1 = _cat(db, "Английский", sphere)
    sub2 = _cat(db, "Немецкий", sphere)
    _course(db, test_user, sub1)
    keep = _course(db, test_user, sub2)
    direct = _course(db, test_user, sphere)
    r = client.delete(URL + str(sub1.id), headers=auth_headers)
    assert r.json() == {"deleted": 1}
    assert {c.id for c in db.query(Course).all()} == {keep.id, direct.id}


def test_unknown_category_404(client, auth_headers):
    assert client.delete(URL + str(uuid.uuid4()), headers=auth_headers).status_code == 404


def test_route_not_shadowed_by_course_id(client, db, test_user, auth_headers):
    """/{course_id} не должен перехватывать /category/{id}: иначе был бы 422 на разборе UUID"""
    sphere = _cat(db, "Языки")
    _course(db, test_user, sphere)
    r = client.delete(URL + str(sphere.id), headers=auth_headers)
    assert r.status_code == 200
    # Обычное удаление курса работает как раньше
    c = _course(db, test_user, sphere)
    assert client.delete(f"/api/courses/{c.id}", headers=auth_headers).status_code == 204


def _enroll_with_progress(db, user, course):
    from app.db_models import CourseModule, Lesson, StudentProgress
    m = CourseModule(id=uuid.uuid4(), course_id=course.id, title="M", order=0)
    db.add(m)
    db.commit()
    l = Lesson(id=uuid.uuid4(), module_id=m.id, title="L", order=0)
    db.add(l)
    db.commit()
    e = Enrollment(user_id=user.id, course_id=course.id)
    db.add(e)
    db.commit()
    db.add(StudentProgress(enrollment_id=e.id, lesson_id=l.id))
    db.commit()


def test_delete_course_with_progress_and_foreign_enrollment(client, db, test_user, auth_headers):
    from app.db_models import StudentProgress
    other = _other_user(db)
    sphere = _cat(db, "Языки")
    c = _course(db, test_user, sphere)
    _enroll_with_progress(db, test_user, c)
    _enroll_with_progress(db, other, c)
    assert client.delete(f"/api/courses/{c.id}", headers=auth_headers).status_code == 204
    assert db.query(Course).count() == 0
    assert db.query(Enrollment).count() == 0
    assert db.query(StudentProgress).count() == 0


def test_delete_sphere_with_progress_and_foreign_enrollment(client, db, test_user, auth_headers):
    from app.db_models import StudentProgress
    other = _other_user(db)
    sphere = _cat(db, "Языки")
    sub = _cat(db, "Английский", sphere)
    c1 = _course(db, test_user, sub)
    c2 = _course(db, test_user, sphere)
    for c in (c1, c2):
        _enroll_with_progress(db, test_user, c)
        _enroll_with_progress(db, other, c)
    r = client.delete(URL + str(sphere.id), headers=auth_headers)
    assert r.status_code == 200
    assert r.json() == {"deleted": 2}
    assert db.query(Enrollment).count() == 0
    assert db.query(StudentProgress).count() == 0


def test_midway_failure_rolls_back(client, db, test_user, auth_headers, monkeypatch):
    from sqlalchemy.orm import Session
    sphere = _cat(db, "Языки")
    _course(db, test_user, sphere, "A")
    _course(db, test_user, sphere, "B")
    real = Session.delete
    calls = {"n": 0}

    def flaky(self, obj):
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("boom")
        return real(self, obj)

    monkeypatch.setattr(Session, "delete", flaky)
    from fastapi.testclient import TestClient
    from app.main import app
    with TestClient(app, raise_server_exceptions=False) as c2:
        r = c2.delete(URL + str(sphere.id), headers=auth_headers)
    assert r.status_code == 500
    monkeypatch.undo()
    db.expire_all()
    assert db.query(Course).count() == 2
