"""Courses CRUD and enrollment routes"""
from fastapi import APIRouter, Depends, HTTPException, status, Security
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from uuid import UUID
from typing import List, Optional

from app.database import get_db
from app.db_models import Course, Enrollment, CourseModule, Lesson, Tag, Category
from app.schemas import CourseCreate, CourseUpdate, CourseResponse, CategoryResponse
from app.auth import get_current_user
from app.db_models import User
from app.services.titles import clean_title
from app.models import ModuleTest
from app.services.user_errors import CANNOT_ENROLL, LOGIN_REQUIRED, PRIVATE_COURSE
import asyncio
import logging
import os
from pydantic import ValidationError

security = HTTPBearer(auto_error=False)

router = APIRouter(prefix="/api/courses", tags=["courses"])

@router.delete("/category/{category_id}")
def delete_category_courses(
    category_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Удалить курсы текущего пользователя в категории и её подтемах; сами категории остаются"""
    # Маршрут объявлен выше /{course_id}, чтобы тот его не перехватывал
    category = db.query(Category).filter(Category.id == category_id).first()
    if not category:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found")

    # Дерево глубиной 2: сама категория и прямые дочерние
    ids = [category.id] + [
        row[0] for row in db.query(Category.id).filter(Category.parent_id == category.id).all()
    ]
    courses = (
        db.query(Course)
        .filter(Course.category_id.in_(ids), Course.created_by == current_user.id)
        .all()
    )
    try:
        for course in courses:
            # Зависимые записи (записи на курс, прогресс) уходят каскадом ORM
            db.delete(course)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {"deleted": len(courses)}


@router.delete("/{course_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_course(
    course_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Delete a course (only if creator)"""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Course not found")
    
    if course.created_by != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to delete this course")
    
    # Записи на курс и прогресс удаляет каскад ORM; массовый delete() его обходит и ломает FK в Postgres
    db.delete(course)
    db.commit()
    return None


@router.get("", response_model=List[CourseResponse])
def list_courses(db: Session = Depends(get_db)):
    """Public list of courses"""
    courses = db.query(Course).filter(Course.is_public == True).order_by(Course.created_at.desc()).all()
    return courses


@router.get("/categories", response_model=List[CategoryResponse])
def list_categories(db: Session = Depends(get_db)):
    """List all categories"""
    categories = db.query(Category).all()
    return categories


@router.get("/my", response_model=List[CourseResponse])
def my_courses(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Courses created by current teacher (includes private courses)"""
    courses = db.query(Course).filter(Course.created_by == current_user.id).order_by(Course.created_at.desc()).all()
    return courses


@router.get("/my/{course_id}", response_model=CourseResponse)
def get_my_course(
    course_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get own course by ID (works for both public and private)"""
    course = db.query(Course).filter(
        Course.id == course_id,
        Course.created_by == current_user.id
    ).first()
    if not course:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Course not found")
    return course


@router.get("/enrolled", response_model=List[CourseResponse])
def enrolled_courses(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Courses where current user is enrolled"""
    enrollments = db.query(Enrollment).filter(Enrollment.user_id == current_user.id).all()
    if not enrollments:
        return []
    course_ids = [e.course_id for e in enrollments]
    courses = db.query(Course).filter(Course.id.in_(course_ids)).all()
    return courses


async def get_optional_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Security(security),
    db: Session = Depends(get_db)
) -> Optional[User]:
    """Get current user if token is provided, otherwise None"""
    if not credentials:
        return None
    try:
        from app.auth import verify_token, TokenData
        token_data = verify_token(credentials.credentials, "access")
        user = db.query(User).filter(User.id == token_data.user_id).first()
        return user
    except:
        return None


@router.get("/{course_id}", response_model=CourseResponse)
def get_course(
    course_id: UUID, 
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """Get course by ID (public courses or own courses)"""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Course not found")
    
    # Курс вне Сообщества (is_public=False) открывается по ссылке;
    # закрытым считается только is_private: туда пускают автора и записанных
    if course.is_private:
        if current_user:
            is_owner = course.created_by == current_user.id
            is_enrolled = db.query(Enrollment).filter(
                Enrollment.course_id == course_id,
                Enrollment.user_id == current_user.id
            ).first() is not None
            
            if not (is_owner or is_enrolled):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN, 
                    detail=PRIVATE_COURSE
                )
        else:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=LOGIN_REQUIRED
            )
    
    return course


@router.post("", response_model=CourseResponse, status_code=status.HTTP_201_CREATED)
def create_course(
    payload: CourseCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Create a new course (teachers/orgs)"""
    db_course = Course(
        title=clean_title(payload.title),
        description=payload.description,
        category_id=payload.category_id,
        format=payload.format,
        level=payload.level,
        duration=payload.duration,
        intensity=payload.intensity,
        goal=payload.goal,
        is_paid=payload.is_paid,
        price=payload.price,
        is_public=payload.is_public,
        is_private=payload.is_private,
        created_by=current_user.id,
    )

    db.add(db_course)
    db.flush()  # Flush to get the course ID
    
    # Handle tags
    if payload.tags:
        for tag_name in payload.tags:
            # Find or create tag
            tag = db.query(Tag).filter(Tag.name == tag_name).first()
            if not tag:
                tag = Tag(name=tag_name)
                db.add(tag)
                db.flush()
            db_course.tags.append(tag)
    
    # Handle modules and lessons
    if payload.modules:
        for module_idx, module_data in enumerate(payload.modules):
            db_module = CourseModule(
                course_id=db_course.id,
                title=clean_title(module_data.title),
                description=module_data.description,
                order=module_data.order or module_idx,
            )
            db.add(db_module)
            db.flush()
            
            # Handle lessons
            if module_data.lessons:
                for lesson_idx, lesson_data in enumerate(module_data.lessons):
                    db_lesson = Lesson(
                        module_id=db_module.id,
                        title=clean_title(lesson_data.title),
                        content=lesson_data.content,
                        duration_minutes=lesson_data.duration_minutes,
                        order=lesson_data.order or lesson_idx,
                    )
                    db.add(db_lesson)

    db.commit()
    db.refresh(db_course)
    return db_course


@router.put("/{course_id}", response_model=CourseResponse)
def update_course(
    course_id: UUID,
    payload: CourseUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Course not found")
    if course.created_by != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not allowed")

    for field, value in payload.model_dump(exclude_unset=True).items():
        if field == "title" and value is not None:
            value = clean_title(value)
        setattr(course, field, value)

    db.commit()
    db.refresh(course)
    return course


@router.post("/{course_id}/enroll", status_code=status.HTTP_200_OK)
def enroll_course(
    course_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Enroll in a course (public courses or private courses with access)"""
    course = db.query(Course).filter(Course.id == course_id).first()
    if not course:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Course not found")
    
    # Check if course is accessible
    if course.is_private and course.created_by != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=CANNOT_ENROLL
        )

    exists = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course_id, Enrollment.user_id == current_user.id)
        .first()
    )
    if exists:
        return {"message": "Already enrolled"}

    enrollment = Enrollment(user_id=current_user.id, course_id=course_id)
    db.add(enrollment)
    db.commit()
    return {"message": "Enrolled"}



def get_test_generator():
    """Агент тестов создаётся лениво: без OPENAI_API_KEY сервер всё равно стартует"""
    from app.main import test_generator

    return test_generator


def valid_test(data) -> Optional[dict]:
    """Проверяет тест схемой TestQuestion: 1-3 вопроса, по 4 варианта. Иначе None"""
    try:
        parsed = ModuleTest(**data)
    except (ValidationError, TypeError):
        return None
    if not 1 <= len(parsed.tests) <= 3:
        return None
    if any(not q.question.strip() or len(q.options) != 4 for q in parsed.tests):
        return None
    return parsed.model_dump()


# По одной блокировке на модуль: в процессе одновременно собирается не больше одного теста модуля
_test_locks: dict = {}


def open_session() -> Session:
    """Новая короткая сессия (в тестах подменяется): на время вызова модели основная сессия не держится"""
    from app.database import SessionLocal

    return SessionLocal()


def read_stored_test(module_id: UUID) -> Optional[dict]:
    db = open_session()
    try:
        row = db.query(CourseModule.test_json).filter(CourseModule.id == module_id).first()
        return valid_test(row[0]) if row and row[0] else None
    finally:
        db.close()


def save_test(module_id: UUID, result: dict) -> dict:
    """Сохраняет тест, если его ещё нет; иначе возвращает уже сохранённый, а новый отбрасывает"""
    db = open_session()
    try:
        module = db.query(CourseModule).filter(CourseModule.id == module_id).first()
        if not module:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Модуль не найден")
        existing = valid_test(module.test_json) if module.test_json else None
        if existing:
            return existing
        module.test_json = result
        db.commit()
        return result
    finally:
        db.close()


@router.get("/modules/{module_id}/test")
async def module_test(
    module_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Тест модуля: из базы, а если его ещё нет, собирается моделью и сохраняется.
    Доступ у автора курса и записанных пользователей."""
    module = db.query(CourseModule).filter(CourseModule.id == module_id).first()
    if not module:
        db.close()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Модуль не найден")
    course = module.course
    enrolled = (
        db.query(Enrollment)
        .filter(Enrollment.course_id == course.id, Enrollment.user_id == current_user.id)
        .first()
    )
    allowed = course.created_by == current_user.id or enrolled is not None
    stored = valid_test(module.test_json) if module.test_json else None
    info = {
        "course_title": course.title,
        "module_title": module.title,
        "module_description": module.description or "",
        "lessons": [{"title": lesson.title} for lesson in module.lessons],
        "difficulty": course.level or "intermediate",
    }
    # Дальше ждём модель 30-40 секунд: отдаём соединение пулу, всё нужное уже прочитано
    db.close()

    if not allowed:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Нет доступа к тесту этого модуля")
    if stored:
        return stored

    lock = _test_locks.setdefault(module_id, asyncio.Lock())
    async with lock:
        # Пока ждали очередь, другой запрос мог уже собрать тест
        ready = read_stored_test(module_id)
        if ready:
            return ready
        if not os.getenv("OPENAI_API_KEY"):
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Генерация тестов сейчас недоступна")
        try:
            generated = await get_test_generator().generate_module_tests(**info, strict=True)
        except Exception:
            logging.getLogger(__name__).exception("Не удалось собрать тест модуля %s", module_id)
            generated = None

        result = valid_test(generated) if isinstance(generated, dict) else None
        if not result:
            # Неудачную или битую сборку не сохраняем: следующий заход попробует заново
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Не удалось собрать тест. Попробуйте ещё раз")
        return save_test(module_id, result)
