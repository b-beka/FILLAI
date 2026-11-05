"""Тесты GET /api/progress/skills: дерево уровней, подтема -> сфера -> пользователь"""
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


def test_tree_of_spheres_and_subtopics(client, auth_headers, db, test_user):
    sphere = make_category(db, "Программирование", icon="code")
    py = make_category(db, "Python", parent=sphere, icon="snake")
    js = make_category(db, "JavaScript", parent=sphere)
    make_course(db, test_user, py, lessons=4, done=4)
    make_course(db, test_user, js, lessons=4, done=0)
    body = client.get("/api/progress/skills", headers=auth_headers).json()
    assert len(body["skills"]) == 1
    skill = body["skills"][0]
    assert skill["id"] == str(sphere.id)
    assert skill["sphere"] == "Программирование"
    assert skill["icon"] == "code"
    assert skill["subtopics"] == [
        {"id": str(py.id), "label": "Python", "icon": "snake", "percent": 100, "level": "Сильный"},
        {"id": str(js.id), "label": "JavaScript", "icon": None, "percent": 0, "level": "Новичок"},
    ]


def test_subtopic_is_share_of_lessons_of_its_courses(client, auth_headers, db, test_user):
    sphere = make_category(db, "Сфера")
    sub = make_category(db, "Подтема", parent=sphere)
    make_course(db, test_user, sub, lessons=10, done=10)
    make_course(db, test_user, sub, lessons=30, done=0)
    skill = client.get("/api/progress/skills", headers=auth_headers).json()["skills"][0]
    assert skill["subtopics"][0]["percent"] == 25


def test_sphere_is_mean_of_subtopics_not_of_lessons(client, auth_headers, db, test_user):
    sphere = make_category(db, "Сфера")
    make_course(db, test_user, make_category(db, "Большая", parent=sphere), lessons=30, done=0)
    make_course(db, test_user, make_category(db, "Малая", parent=sphere), lessons=10, done=10)
    skill = client.get("/api/progress/skills", headers=auth_headers).json()["skills"][0]
    assert skill["percent"] == 50


def test_overall_is_mean_of_spheres_not_of_lessons(client, auth_headers, db, test_user):
    make_course(db, test_user, make_category(db, "А"), lessons=30, done=0)
    make_course(db, test_user, make_category(db, "Б"), lessons=10, done=10)
    assert client.get("/api/progress/skills", headers=auth_headers).json()["overall_percent"] == 50


def test_means_round_down(client, auth_headers, db, test_user):
    sphere = make_category(db, "Сфера")
    make_course(db, test_user, make_category(db, "А", parent=sphere), lessons=100, done=33)
    make_course(db, test_user, make_category(db, "Б", parent=sphere), lessons=100, done=34)
    make_course(db, test_user, make_category(db, "Другая"), lessons=100, done=34)
    body = client.get("/api/progress/skills", headers=auth_headers).json()
    assert next(s for s in body["skills"] if s["sphere"] == "Сфера")["percent"] == 33
    assert body["overall_percent"] == 33


def test_course_on_sphere_is_a_subtopic_with_the_sphere_id(client, auth_headers, db, test_user):
    """Как в дереве графа: курс прямо на сфере лежит в подтеме с ключом сферы"""
    sphere = make_category(db, "Языки", icon="languages")
    make_course(db, test_user, sphere, lessons=2, done=1)
    make_course(db, test_user, make_category(db, "Английский", parent=sphere), lessons=2, done=2)
    skill = client.get("/api/progress/skills", headers=auth_headers).json()["skills"][0]
    direct = next(s for s in skill["subtopics"] if s["id"] == str(sphere.id))
    assert direct == {"id": str(sphere.id), "label": "Языки", "icon": "languages", "percent": 50, "level": "Уверенный"}
    assert skill["percent"] == 75


def test_root_category_is_its_own_sphere(client, auth_headers, db, test_user):
    sphere = make_category(db, "Языки")
    make_course(db, test_user, sphere, lessons=2, done=1)
    skill = client.get("/api/progress/skills", headers=auth_headers).json()["skills"][0]
    assert skill["sphere"] == "Языки"


@pytest.mark.parametrize("done,level", [
    (0, "Новичок"), (24, "Новичок"), (25, "Базовый"), (49, "Базовый"),
    (50, "Уверенный"), (74, "Уверенный"), (75, "Сильный"), (100, "Сильный"),
])
def test_level_boundaries(client, auth_headers, db, test_user, done, level):
    make_course(db, test_user, make_category(db, "Сфера"), lessons=100, done=done)
    skill = client.get("/api/progress/skills", headers=auth_headers).json()["skills"][0]
    assert skill["percent"] == done
    assert skill["level"] == level
    assert skill["subtopics"][0]["level"] == level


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
    assert body["skills"][0]["subtopics"][0]["percent"] == 0
    assert body["overall_percent"] == 0


def test_course_without_category_goes_to_general(client, auth_headers, db, test_user):
    make_course(db, test_user, None, lessons=2, done=1)
    skill = client.get("/api/progress/skills", headers=auth_headers).json()["skills"][0]
    assert skill["id"] == "general"
    assert skill["sphere"] == "Общее"
    assert skill["icon"] is None
    assert [s["id"] for s in skill["subtopics"]] == ["general"]


def test_course_without_category_joins_real_general_sphere(client, auth_headers, db, test_user):
    """Как в дереве графа: настоящая сфера «Общее» принимает курсы без категории"""
    real = make_category(db, "Общее")
    make_course(db, test_user, None, lessons=2, done=2)
    make_course(db, test_user, real, lessons=2, done=0)
    skills = client.get("/api/progress/skills", headers=auth_headers).json()["skills"]
    assert [s["id"] for s in skills] == [str(real.id)]
    assert skills[0]["subtopics"][0]["percent"] == 50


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
    assert body["skills"][0]["percent"] == 100
    assert body["skills"][0]["subtopics"][0]["percent"] == 100
    assert body["overall_percent"] == 100
