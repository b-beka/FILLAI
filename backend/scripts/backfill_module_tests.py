"""Разовая досыпка готовых тестов в уже добавленный эталонный курс.

Запуск из папки backend:
    python -m scripts.backfill_module_tests --username Bekzhan
"""
import argparse
import json

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.db_models import Course, User
from app.models import ModuleTest
from app.services.titles import clean_title
from scripts.seed_example_course import GOLD_PATH


def backfill(db: Session, user: User, gold: dict) -> tuple[int, int]:
    """Кладёт тесты из JSON в модули курсов пользователя с тем же названием.
    Возвращает (курсов, модулей обновлено)."""
    course_src = gold["course"]
    # Названия сравниваем очищенными с обеих сторон: в базе они уже без эмодзи и номеров
    by_title = {clean_title(m["title"]): m["test"] for m in course_src["modules"]}
    wanted = clean_title(course_src["title"])
    courses = [c for c in db.query(Course).filter(Course.created_by == user.id).all() if clean_title(c.title) == wanted]
    modules = 0
    for course in courses:
        for module in course.modules:
            test = by_title.get(clean_title(module.title))
            if test:
                module.test_json = ModuleTest(**test).model_dump()
                modules += 1
    db.commit()
    return len(courses), modules


def main() -> None:
    parser = argparse.ArgumentParser(description="Добавить готовые тесты в эталонный курс")
    parser.add_argument("--username", required=True)
    args = parser.parse_args()

    gold = json.loads(GOLD_PATH.read_text(encoding="utf-8"))
    db = SessionLocal()
    try:
        user = db.query(User).filter(func.lower(User.username) == args.username.lower()).first()
        if not user:
            raise SystemExit("Пользователь не найден")
        courses, modules = backfill(db, user, gold)
        print(f"Курсов: {courses}, модулей обновлено: {modules}")
    finally:
        db.close()


if __name__ == "__main__":
    main()
