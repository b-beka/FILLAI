"""Tests for progress tracking endpoints"""
import pytest
from fastapi import status


def test_complete_lesson(client, auth_headers, db, test_user, other_user):
    """Test marking a lesson as completed"""
    from app.db_models import Course, CourseModule, Lesson, Category, Enrollment
    import uuid
    
    # Create course structure
    category = Category(id=uuid.uuid4(), label="Test Category")
    db.add(category)
    db.commit()
    
    course = Course(
        id=uuid.uuid4(),
        title="Test Course",
        description="Test",
        category_id=category.id,
        created_by=other_user.id,
        is_public=True
    )
    db.add(course)
    db.commit()
    
    # Enroll user
    enrollment = Enrollment(
        id=uuid.uuid4(),
        user_id=test_user.id,
        course_id=course.id
    )
    db.add(enrollment)
    db.commit()
    
    module = CourseModule(
        id=uuid.uuid4(),
        course_id=course.id,
        title="Test Module",
        order=0
    )
    db.add(module)
    db.commit()
    
    lesson = Lesson(
        id=uuid.uuid4(),
        module_id=module.id,
        title="Test Lesson",
        content="Test content",
        order=0
    )
    db.add(lesson)
    db.commit()
    
    # Complete lesson
    response = client.post(
        f"/api/progress/lesson/{lesson.id}/complete",
        headers=auth_headers
    )
    assert response.status_code == status.HTTP_200_OK
    data = response.json()
    assert "message" in data
    assert "progress" in data


def test_get_course_progress(client, auth_headers, db, test_user, other_user):
    """Test getting course progress"""
    from app.db_models import Course, CourseModule, Lesson, Category, Enrollment
    import uuid
    
    category = Category(id=uuid.uuid4(), label="Test Category")
    db.add(category)
    db.commit()
    
    course = Course(
        id=uuid.uuid4(),
        title="Test Course",
        description="Test",
        category_id=category.id,
        created_by=other_user.id,
        is_public=True
    )
    db.add(course)
    db.commit()
    
    enrollment = Enrollment(
        id=uuid.uuid4(),
        user_id=test_user.id,
        course_id=course.id,
        progress_percent=50
    )
    db.add(enrollment)
    db.commit()
    
    response = client.get(
        f"/api/progress/course/{course.id}",
        headers=auth_headers
    )
    assert response.status_code == status.HTTP_200_OK
    data = response.json()
    assert data["course_id"] == str(course.id)
    assert "progress_percent" in data
    assert data["progress_percent"] == 50



def test_course_progress_lists_completed_lesson_ids(client, auth_headers, db, test_user, other_user):
    """Ответ содержит id пройденных уроков, дубли строк не считаются"""
    from app.db_models import Course, CourseModule, Lesson, Category, Enrollment, StudentProgress
    import uuid

    category = Category(id=uuid.uuid4(), label="Cat")
    db.add(category)
    db.commit()
    course = Course(id=uuid.uuid4(), title="C", description="d", category_id=category.id, created_by=other_user.id, is_public=True)
    db.add(course)
    db.commit()
    module = CourseModule(id=uuid.uuid4(), course_id=course.id, title="M", order=0)
    db.add(module)
    db.commit()
    lessons = [Lesson(id=uuid.uuid4(), module_id=module.id, title=f"L{i}", content="x", order=i) for i in range(3)]
    db.add_all(lessons)
    enrollment = Enrollment(id=uuid.uuid4(), user_id=test_user.id, course_id=course.id)
    db.add(enrollment)
    db.commit()

    for lesson in lessons[:2]:
        assert client.post(f"/api/progress/lesson/{lesson.id}/complete", headers=auth_headers).status_code == 200

    data = client.get(f"/api/progress/course/{course.id}", headers=auth_headers).json()
    assert data["total_lessons"] == 3
    assert data["completed_lessons"] == 2
    assert set(data["completed_lesson_ids"]) == {str(lessons[0].id), str(lessons[1].id)}
