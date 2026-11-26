"""Короткое название курса: главная мысль запроса, 2-5 слов"""
import asyncio
import logging
import os
import re

from app.agents.llm import make_llm
from app.services.titles import clean_title

logger = logging.getLogger(__name__)

MAX_TITLE_LEN = 60
TITLE_TIMEOUT = 10

_PROMPT = (
    'Сформулируй короткое название учебного курса по запросу пользователя: 2-5 слов, главная мысль запроса. '
    'Если запрос на русском, название тоже на русском. Без эмодзи, без кавычек, без точки в конце. '
    'Ответь только названием.\n\nЗапрос: {request}'
)


def fallback_title(request: str) -> str:
    """Первая фраза запроса, до 60 символов, обрезка по границе слова"""
    text = clean_title(request or '')
    clause = re.split(r'[.!?;,\n]', text, maxsplit=1)[0].strip()
    if len(clause) > MAX_TITLE_LEN:
        cut = clause[:MAX_TITLE_LEN + 1]
        # режем по последнему пробелу; слово без пробелов режем жёстко
        clause = cut[:cut.rfind(' ')] if ' ' in cut.strip() else clause[:MAX_TITLE_LEN]
    return clause.strip(' ,:;-—–«»"\'').strip()


def _valid(title: str) -> bool:
    return 0 < len(title) <= MAX_TITLE_LEN


async def short_request_title(request: str, llm=None, timeout: float = TITLE_TIMEOUT) -> str:
    """Название от модели; при любой ошибке, таймауте или плохом ответе - запасной вариант"""
    try:
        if llm is None:
            llm = make_llm(os.getenv('OPENAI_MODEL', 'gpt-3.5-turbo'), 0.2)
        # Запрос режем: длинный текст не нужен, чтобы понять главную мысль
        reply = await asyncio.wait_for(llm.ainvoke(_PROMPT.format(request=(request or '')[:1000])), timeout=timeout)
        raw = str(getattr(reply, 'content', reply) or '').strip().splitlines()[0:1]
        title = clean_title(raw[0] if raw else '').strip(' "\'«»“”.').strip()
        if _valid(title):
            return title
    except Exception:
        logger.warning('Не удалось получить короткое название курса, берём из запроса', exc_info=True)
    return fallback_title(request)
