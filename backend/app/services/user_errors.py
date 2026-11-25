"""Понятные русские сообщения об ошибках для пользователя.

Сырой текст исключения (ключи, пути, имена моделей, трассировки) наружу не уходит:
он остаётся только в логах сервера.
"""
from openai import APITimeoutError

# Что именно не удалось сделать: подставляется в общее сообщение
_ACTION = {
    'course': 'собрать курс',
    'structure': 'собрать структуру курса',
    'module_test': 'собрать тест',
    'grading': 'проверить ответ',
    'assistant': 'ответить',
    'questions': 'подготовить вопросы',
}

NOT_CONFIGURED = 'Сборка курсов сейчас недоступна. Мы уже знаем об этом: попробуйте позже.'
TIMEOUT = 'Модель не ответила вовремя. Попробуйте ещё раз через минуту.'
DAILY_LIMIT = 'Дневной лимит бесплатной модели исчерпан, попробуйте завтра.'
RATE_LIMIT = 'Достигнут лимит запросов к ИИ-провайдеру. Подождите несколько минут и попробуйте снова.'
FREE_TIER_MESSAGE = 'Бесплатные курсы закончились. Перейдите на Premium, чтобы собирать дальше.'
PRIVATE_COURSE = 'Этот курс закрыт автором. Запишитесь на него или попросите доступ.'
LOGIN_REQUIRED = 'Войдите в аккаунт, чтобы открыть закрытый курс.'
CANNOT_ENROLL = 'На закрытый курс записаться нельзя.'


def generic(kind: str) -> str:
    return f'Не удалось {_ACTION.get(kind, "выполнить запрос")}. Попробуйте ещё раз.'


def user_message(exc: BaseException, kind: str) -> str:
    """Сообщение для человека по исключению. Ничего из текста исключения не возвращает."""
    text = str(exc).lower()
    if isinstance(exc, (TimeoutError, APITimeoutError)) or 'timed out' in text:
        return TIMEOUT
    if 'per-day' in text or 'per_day' in text:
        # у бесплатных моделей OpenRouter суточный лимит: ждать минуты бесполезно
        return DAILY_LIMIT
    if '429' in text or 'rate limit' in text:
        return RATE_LIMIT
    if 'api key' in text or 'authentication' in text or ('model' in text and ('not found' in text or 'does not exist' in text)):
        return NOT_CONFIGURED
    return generic(kind)

BAD_VERIFY_TOKEN = 'Ссылка подтверждения недействительна или устарела. Запросите новое письмо.'
BAD_RESET_TOKEN = 'Ссылка для сброса пароля недействительна или устарела. Запросите новую.'
EMAIL_SEND_FAILED = 'Не удалось отправить письмо. Попробуйте ещё раз через минуту.'
PAYMENT_FAILED = 'Не удалось начать оплату. Попробуйте ещё раз позже.'
PAYMENT_WEBHOOK_FAILED = 'Не удалось обработать платёж.'
