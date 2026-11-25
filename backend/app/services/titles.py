"""Чистые названия: без эмодзи и без номера «Модуль N», «Урок N», «N.» в начале."""
import re

# Эмодзи, вариационные селекторы, ZWJ, keycap, модификаторы тона, флаги
_EMOJI = re.compile(
    "[\U0001F300-\U0001FAFF\U00002600-\U000027BF\U00002B00-\U00002BFF\U00002190-\U000021FF"
    "\U00002300-\U000023FF\U0001F000-\U0001F2FF\U0001F1E6-\U0001F1FF\U00002934\U00002935"
    "\U00003030\U0000303D\U00003297\U00003299\U000000A9\U000000AE\U00002122\U0000203C\U00002049"
    "\U0000FE0E\U0000FE0F\U0000200D\U000020E3]"
)
_PREFIX = re.compile(
    r"^\s*(?:\d+\s*[.)](?!\d)\s*)?(?:(?:модуль|module|урок|lesson)\s*\d+\s*[:.)\-—–]?\s*)?",
    re.IGNORECASE,
)


def _squash(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def clean_title(s: str) -> str:
    no_emoji = _squash(_EMOJI.sub(" ", s or ""))
    cleaned = _squash(_PREFIX.sub("", no_emoji))
    # Пустой результат (название из одного номера) отдаёт исходник без эмодзи
    return cleaned or no_emoji
