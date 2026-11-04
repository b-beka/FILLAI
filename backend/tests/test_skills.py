"""Тесты GET /api/progress/skills: уровень навыков по сферам"""
import uuid
from datetime import datetime

import pytest

from app.auth import get_password_hash
from app.db_models import (
    Category, Course, CourseModule, Enrollment, Lesson, StudentProgress, User,
)


def make_course(db, user, category=None, lessons=0, done=0, title="Курс"):
    """Курс с записью пользователя: lessons уроков, done из них пройдено"""
    course = Course(id=uuid.uuid4(), title=title, created_by=user.id,
                    category_id=category.id if category else None)
    db.add(course)
    db.commit()
    enrollment = Enrollment(id=uuid.uuid4(), user_id=user.id, course_id=course.id)
    db.add(enrollment)
    if lessons:
        module = CourseModule(id=uuid.uuid4(), course_id=course.id, title="М", order=0)
        db.add(module)
        db.commit()
        for i in range(lessons):
            lesson = Lesson(id=uuid.uuid4(), module_id=module.id, title=f"У{i}", order=i)
            db.add(lesson)
            db.commit()
            if i < done:
                db.add(StudentProgress(enrollment_id=enrollment.id, lesson_id=lesson.id,
                                       completed_at=datetime.utcnow()))
    db.commit()
    return course


def make_category(db, label, parent=None, icon=None):
    cat = Category(id=uuid.uuid4(), label=label, parent_id=parent.id if parent else None, icon=icon)
    db.add(cat)
    db.commit()
    return cat


def test_requires_auth(client):
    assert client.get("/api/progress/skills").status_code == 401


def test_no_courses_is_empty(client, auth_headers):
    body = client.get("/api/progress/skills", headers=auth_headers).json()
    assert body == {"overall_percent": 0, "skills": []}


def test_subtopics_of_one_sphere_are_summed(client, auth_headers, db, test_user):
    sphere = make_category(db, "Программирование", icon="code")
    py = make_category(db, "Python", parent=sphere)
    js = make_category(db, "JavaScript", parent=sphere)
    make_course(db, test_user, py, lessons=4, done=4)
    make_course(db, test_user, js, lessons=4, done=0)
    body = client.get("/api/progress/skills", headers=auth_headers).json()
    assert len(body["skills"]) == 1
    skill = body["skills"][0]
    assert skill["sphere"] == "Программирование"
    assert skill["icon"] == "code"
    assert skill["courses"] == 2
    assert skill["completed_lessons"] == 4
    assert skill["total_lessons"] == 8
    assert skill["percent"] == 50
    assert body["overall_percent"] == 50


def test_root_category_is_its_own_sphere(client, auth_headers, db, test_user):
    sphere = make_category(db, "Языки")
    make_course(db, test_user, sphere, lessons=2, done=1)
    skill = client.get("/api/progress/skills", headers=auth_headers).json()["skills"][0]
    assert skill["sphere"] == "Языки"


@pytest.mark.parametrize("done,level", [
    (0, "Новичок"), (24, "Новичок"), (25, "Базовый"), (49, "Базовый"),
    (50, "Уверенный"), (79, "Уверенный"), (80, "Сильный"), (100, "Сильный"),
])
def test_level_boundaries(client, auth_headers, db, test_user, done, level):
    make_course(db, test_user, make_category(db, "Сфера"), lessons=100, done=done)
    skill = client.get("/api/progress/skills", headers=auth_headers).json()["skills"][0]
    assert skill["percent"] == done
    assert skill["level"] == level


def test_percent_rounds_down(client, auth_headers, db, test_user):
    make_course(db, test_user, make_category(db, "Сфера"), lessons=3, done=2)
    assert client.get("/api/progress/skills", headers=auth_headers).json()["skills"][0]["percent"] == 66


def test_other_users_enrollments_are_ignored(client, auth_headers, db, test_user):
    other = User(email="o@example.com", username="other", password_hash=get_password_hash("x" * 10),
                 full_name="O", role="student", email_verified=True)
    db.add(other)
    db.commit()
    make_course(db, other, make_category(db, "Чужая"), lessons=2, done=2)
    assert client.get("/api/progress/skills", headers=auth_headers).json()["skills"] == []


def test_course_without_lessons_gives_zero(client, auth_headers, db, test_user):
    make_course(db, test_user, make_category(db, "Сфера"), lessons=0)
    body = client.get("/api/progress/skills", headers=auth_headers).json()
    assert body["skills"][0]["percent"] == 0
    assert body["skills"][0]["courses"] == 1
    assert body["overall_percent"] == 0


def test_course_without_category_goes_to_general(client, auth_headers, db, test_user):
    make_course(db, test_user, None, lessons=2, done=1)
    skill = client.get("/api/progress/skills", headers=auth_headers).json()["skills"][0]
    assert skill["sphere"] == "Общее"
    assert skill["icon"] is None


def test_sorted_by_percent_then_name(client, auth_headers, db, test_user):
    make_course(db, test_user, make_category(db, "Б"), lessons=2, done=1)
    make_course(db, test_user, make_category(db, "А"), lessons=2, done=1)
    make_course(db, test_user, make_category(db, "В"), lessons=2, done=2)
    names = [s["sphere"] for s in client.get("/api/progress/skills", headers=auth_headers).json()["skills"]]
    assert names == ["В", "А", "Б"]


def test_duplicate_progress_rows_do_not_exceed_100(client, auth_headers, db, test_user):
    """Дубли StudentProgress по одному уроку считаются один раз, процент не больше 100"""
    course = make_course(db, test_user, make_category(db, "Языки"), lessons=2, done=2)
    enrollment = db.query(Enrollment).filter(Enrollment.course_id == course.id).first()
    for p in db.query(StudentProgress).filter(StudentProgress.enrollment_id == enrollment.id).all():
        db.add(StudentProgress(enrollment_id=enrollment.id, lesson_id=p.lesson_id, completed_at=datetime.utcnow()))
    db.commit()
    body = client.get("/api/progress/skills", headers=auth_headers).json()
    assert body["skills"][0]["completed_lessons"] == 2
    assert body["skills"][0]["percent"] == 100
    assert body["overall_percent"] == 100
