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
GENERAL_KEY = "general"  # ключ сферы без категории, тот же, что в дереве графа (frontend/src/lib/tree.ts)


def skill_level(percent: int) -> str:
    """Уровень по проценту: границы совпадают с кольцами на графе"""
    if percent >= 75:
        return "Сильный"
    if percent >= 50:
        return "Уверенный"
    if percent >= 25:
        return "Базовый"
    return "Новичок"


def mean_percent(values: list) -> int:
    """Среднее вниз, не больше 100"""
    return min(100, sum(values) // len(values)) if values else 0


@router.get("/skills", response_model=SkillsResponse)
def get_skills(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Дерево уровней по курсам, на которые записан пользователь: подтема -> сфера -> общий"""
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

    courses = db.query(Course).filter(Course.id.in_(course_ids)).all()
    root_of = lambda cat: cat.parent if cat is not None and cat.parent_id else cat
    # Курсы без категории идут в настоящую сферу «Общее», если она есть: ключи должны совпасть с деревом графа
    general = next((r for r in (root_of(c.category) for c in courses) if r is not None and r.label == GENERAL_SPHERE), None)
    general_sphere = (str(general.id), GENERAL_SPHERE, general.icon) if general else (GENERAL_KEY, GENERAL_SPHERE, None)

    spheres = {}  # ключ -> {название, иконка, подтемы: ключ -> [название, иконка, пройдено, всего]}
    for course in courses:
        cat = course.category
        root = root_of(cat)
        key, name, icon = (str(root.id), root.label, root.icon) if root is not None else general_sphere
        # Курс прямо на сфере лежит в подтеме с ключом сферы, как в дереве графа
        sub_key, sub_label, sub_icon = (str(cat.id), cat.label, cat.icon) if cat is not None and cat.parent_id else (key, name, icon)
        sphere = spheres.setdefault(key, {"sphere": name, "icon": icon, "subtopics": {}})
        entry = sphere["subtopics"].setdefault(sub_key, [sub_label, sub_icon, 0, 0])
        entry[2] += done_by_enrollment.get(enrollment_by_course[course.id], 0)
        entry[3] += totals.get(course.id, 0)

    skills = []
    for key, sphere in spheres.items():
        subtopics = []
        for sub_key, (label, icon, done, total) in sphere["subtopics"].items():
            percent = min(100, done * 100 // total) if total else 0
            subtopics.append({"id": sub_key, "label": label, "icon": icon, "percent": percent, "level": skill_level(percent)})
        subtopics.sort(key=lambda s: (-s["percent"], s["label"]))
        percent = mean_percent([s["percent"] for s in subtopics])
        skills.append({
            "id": key, "sphere": sphere["sphere"], "icon": sphere["icon"],
            "percent": percent, "level": skill_level(percent), "subtopics": subtopics,
        })
    skills.sort(key=lambda s: (-s["percent"], s["sphere"]))

    return {"overall_percent": mean_percent([s["percent"] for s in skills]), "skills": skills}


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
    
    # Уникальные пройденные уроки: по ним экран курса отмечает уроки после перезагрузки
    completed_ids = [
        row[0] for row in db.query(StudentProgress.lesson_id).filter(
            StudentProgress.enrollment_id == enrollment.id
        ).distinct().all()
    ]
    completed_lessons = len(completed_ids)
    
    total_lessons = db.query(Lesson).join(CourseModule).filter(
        CourseModule.course_id == course_id
    ).count()
    
    return {
        "completed_lesson_ids": completed_ids,
        "course_id": course_id,
        "progress_percent": enrollment.progress_percent,
        "completed_lessons": completed_lessons,
        "total_lessons": total_lessons,
        "last_accessed": enrollment.last_accessed_at,
        "completed_at": enrollment.completed_at
    }

