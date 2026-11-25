"""Пользователь видит понятный русский текст, а не сырое исключение"""
import asyncio

import pytest
from openai import APITimeoutError

from app import main
from app.services import user_errors as ue
from app.services.user_errors import user_message

SECRET = 'sk-or-SECRET /srv/.env Traceback'


@pytest.mark.parametrize(
    'exc,kind,expected',
    [
        (TimeoutError(SECRET), 'course', ue.TIMEOUT),
        (RuntimeError('Request timed out ' + SECRET), 'module_test', ue.TIMEOUT),
        (RuntimeError('free-models-per-day exceeded ' + SECRET), 'course', ue.DAILY_LIMIT),
        (RuntimeError('Error code: 429 ' + SECRET), 'grading', ue.RATE_LIMIT),
        (RuntimeError('Invalid API key ' + SECRET), 'course', ue.NOT_CONFIGURED),
        (RuntimeError("The model 'x' does not exist " + SECRET), 'module_test', ue.NOT_CONFIGURED),
        (RuntimeError(SECRET), 'course', 'Не удалось собрать курс. Попробуйте ещё раз.'),
        (RuntimeError(SECRET), 'grading', 'Не удалось проверить ответ. Попробуйте ещё раз.'),
        (RuntimeError(SECRET), 'module_test', 'Не удалось собрать тест. Попробуйте ещё раз.'),
    ],
)
def test_mapping(exc, kind, expected):
    msg = user_message(exc, kind)
    assert msg == expected
    assert 'SECRET' not in msg and '.env' not in msg


def test_openai_timeout_class():
    import httpx
    exc = APITimeoutError(request=httpx.Request('POST', 'http://x'))
    assert user_message(exc, 'course') == ue.TIMEOUT


def test_messages_are_russian_and_hide_env():
    for text in (ue.NOT_CONFIGURED, ue.FREE_TIER_MESSAGE, ue.PRIVATE_COURSE, ue.LOGIN_REQUIRED, ue.CANNOT_ENROLL):
        assert '.env' not in text and 'OPENAI' not in text
        assert any('а' <= ch <= 'я' for ch in text.lower())


class _Boom:
    async def grade_exercise(self, *_a, **_k):
        raise RuntimeError(SECRET)

    async def generate_module_tests(self, *_a, **_k):
        raise RuntimeError(SECRET)


def test_grade_exercise_hides_exception(monkeypatch):
    monkeypatch.setattr(main, 'grading_agent', _Boom())
    req = main.ExerciseCheckRequest(course_title='c', lesson_title='l', exercise_title='e', user_answer='a')
    res = asyncio.run(main.grade_exercise(req))
    assert res.success is False
    assert res.error == 'Не удалось проверить ответ. Попробуйте ещё раз.'


def test_generate_module_test_hides_exception(monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'test-key')
    monkeypatch.setattr(main, 'test_generator', _Boom())
    req = main.ModuleTestRequest(course_title='c', course_difficulty='beginner', module_title='m', module_description='d', lessons=[])
    res = asyncio.run(main.generate_module_test(req))
    assert res.success is False
    assert res.error == 'Не удалось собрать тест. Попробуйте ещё раз.'


def test_generate_module_test_without_key(monkeypatch):
    monkeypatch.delenv('OPENAI_API_KEY', raising=False)
    req = main.ModuleTestRequest(course_title='c', course_difficulty='beginner', module_title='m', module_description='d', lessons=[])
    res = asyncio.run(main.generate_module_test(req))
    assert res.error == ue.NOT_CONFIGURED
