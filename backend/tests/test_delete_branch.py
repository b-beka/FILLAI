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
