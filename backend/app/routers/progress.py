"""Progress tracking routes"""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from uuid import UUID
from datetime import datetime

from app.database import get_db
from sqlalchemy import func
from app.db_models import Enrollment, StudentProgress, Lesson, Course, CourseModule, Category
from app.auth import get_current_user
from app.db_models import User
from app.schemas import ProgressResponse, SkillsResponse

router = APIRouter(prefix="/api/progress", tags=["progress"])


GENERAL_SPHERE = "Общее"


def skill_level(percent: int) -> str:
    """Уровень по проценту пройденных уроков"""
    if percent >= 80:
        return "Сильный"
    if percent >= 50:
        return "Уверенный"
    if percent >= 25:
        return "Базовый"
    return "Новичок"


@router.get("/skills", response_model=SkillsResponse)
def get_skills(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Навыки по сферам: уроки курсов, на которые записан пользователь"""
    enrollments = db.query(Enrollment).filter(Enrollment.user_id == current_user.id).all()
    if not enrollments:
        return {"overall_percent": 0, "skills": []}
    enrollment_by_course = {e.course_id: e.id for e in enrollments}
    course_ids = list(enrollment_by_course)

    # Всего уроков по курсам и пройдено по записям (уникальные уроки: дубли строк не считаем) — по одному запросу на всё
    totals = dict(
        db.query(CourseModule.course_id, func.count(Lesson.id))
        .join(Lesson, Lesson.module_id == CourseModule.id)
        .filter(CourseModule.course_id.in_(course_ids))
        .group_by(CourseModule.course_id)
        .all()
    )
    done_by_enrollment = dict(
        db.query(StudentProgress.enrollment_id, func.count(func.distinct(StudentProgress.lesson_id)))
        .filter(StudentProgress.enrollment_id.in_(list(enrollment_by_course.values())))
        .group_by(StudentProgress.enrollment_id)
        .all()
    )

    spheres = {}  # название -> [иконка, курсов, пройдено, всего]
    for course in db.query(Course).filter(Course.id.in_(course_ids)).all():
        cat = course.category
        root = (cat.parent if cat is not None and cat.parent_id else cat)
        name = root.label if root is not None else GENERAL_SPHERE
        icon = root.icon if root is not None else None
        entry = spheres.setdefault(name, [icon, 0, 0, 0])
        entry[1] += 1
        entry[2] += done_by_enrollment.get(enrollment_by_course[course.id], 0)
        entry[3] += totals.get(course.id, 0)

    skills = []
    for name, (icon, count, done, total) in spheres.items():
        percent = min(100, done * 100 // total) if total else 0
        skills.append({
            "sphere": name, "icon": icon, "courses": count,
            "completed_lessons": done, "total_lessons": total,
            "percent": percent, "level": skill_level(percent),
        })
    skills.sort(key=lambda s: (-s["percent"], s["sphere"]))

    all_done = sum(s["completed_lessons"] for s in skills)
    all_total = sum(s["total_lessons"] for s in skills)
    return {"overall_percent": min(100, all_done * 100 // all_total) if all_total else 0, "skills": skills}


@router.post("/lesson/{lesson_id}/complete", status_code=status.HTTP_200_OK)
def complete_lesson(
    lesson_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark lesson as completed"""
    lesson = db.query(Lesson).filter(Lesson.id == lesson_id).first()
    if not lesson:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found")
    
    # Find enrollment - get module first, then course
    module = db.query(CourseModule).filter(CourseModule.id == lesson.module_id).first()
    if not module:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Module not found")
    course = db.query(Course).filter(Course.id == module.course_id).first()
    if not course:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Course not found")
    enrollment = db.query(Enrollment).filter(
        Enrollment.course_id == course.id,
        Enrollment.user_id == current_user.id
    ).first()
    
    if not enrollment:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You must enroll in the course first"
        )
    
    # Check if already completed
    progress = db.query(StudentProgress).filter(
        StudentProgress.enrollment_id == enrollment.id,
        StudentProgress.lesson_id == lesson_id
    ).first()
    
    if progress:
        return {"message": "Already completed"}
    
    # Create progress record
    progress = StudentProgress(
        enrollment_id=enrollment.id,
        lesson_id=lesson_id,
        completed_at=datetime.utcnow()
    )
    db.add(progress)
    
    # Update enrollment progress
    total_lessons = db.query(Lesson).join(CourseModule).filter(
        CourseModule.course_id == course.id
    ).count()
    completed_lessons = db.query(StudentProgress).filter(
        StudentProgress.enrollment_id == enrollment.id
    ).count() + 1
    
    enrollment.progress_percent = int((completed_lessons / total_lessons) * 100) if total_lessons > 0 else 0
    enrollment.last_accessed_at = datetime.utcnow()
    
    if enrollment.progress_percent >= 100:
        enrollment.completed_at = datetime.utcnow()
    
    db.commit()
    return {"message": "Lesson completed", "progress": enrollment.progress_percent}


@router.get("/course/{course_id}", response_model=ProgressResponse)
def get_course_progress(
    course_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get progress for a course"""
    enrollment = db.query(Enrollment).filter(
        Enrollment.course_id == course_id,
        Enrollment.user_id == current_user.id
    ).first()
    
    if not enrollment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Not enrolled in this course"
        )
    
    completed_lessons = db.query(StudentProgress).filter(
        StudentProgress.enrollment_id == enrollment.id
    ).count()
    
    total_lessons = db.query(Lesson).join(CourseModule).filter(
        CourseModule.course_id == course_id
    ).count()
    
    return {
        "course_id": course_id,
        "progress_percent": enrollment.progress_percent,
        "completed_lessons": completed_lessons,
        "total_lessons": total_lessons,
        "last_accessed": enrollment.last_accessed_at,
        "completed_at": enrollment.completed_at
    }

