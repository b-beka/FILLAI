"""Короткое название курса из запроса: модель, проверка и запасной вариант"""
import asyncio

from langchain_core.messages import AIMessage

from app.services.short_title import fallback_title, short_request_title


class FakeLLM:
    def __init__(self, answer=None, error=None, delay=0):
        self.answer, self.error, self.delay, self.calls = answer, error, delay, 0

    async def ainvoke(self, _messages):
        self.calls += 1
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.error:
            raise self.error
        return AIMessage(content=self.answer)


async def test_model_title_is_used_and_cleaned():
    llm = FakeLLM('«Основы Python 🐍».')
    title = await short_request_title('Хочу научиться программировать на питоне с нуля, чтобы работать', llm)
    assert title == 'Основы Python'
    assert llm.calls == 1


async def test_failure_falls_back_to_request():
    llm = FakeLLM(error=RuntimeError('429'))
    title = await short_request_title('Научи меня готовить борщ, пожалуйста', llm)
    assert title == 'Научи меня готовить борщ'


async def test_timeout_falls_back():
    llm = FakeLLM('Борщ', delay=1)
    title = await short_request_title('Готовить борщ', llm, timeout=0.05)
    assert title == 'Готовить борщ'


async def test_empty_or_too_long_answer_falls_back():
    assert await short_request_title('Основы Git', FakeLLM('   ')) == 'Основы Git'
    assert await short_request_title('Основы Git', FakeLLM('я' * 80)) == 'Основы Git'


def test_very_long_request_gets_sane_fallback():
    request = 'Расскажи мне подробно про историю древнего рима ' * 20
    title = fallback_title(request)
    assert 0 < len(title) <= 60
    assert not title.endswith(' ')
    # обрезка по границе слова: последнее слово целое
    assert title.split()[-1] in request.split()


def test_fallback_takes_first_clause_and_strips_dot():
    assert fallback_title('Хочу выучить Git. И ещё немного про GitHub') == 'Хочу выучить Git'
    assert fallback_title('') == ''
