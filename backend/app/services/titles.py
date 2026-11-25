"""Чистые названия: без эмодзи и без номера «Модуль N», «Урок N», «N.» в начале."""
import re

# Символы эмодзи: те же кодпойнты, что у \p{Extended_Pictographic} в TS, кроме © ® ™
_PICT = (
    "[‼⁉ℹ↔-↙↩-↪⌚-⌛⌨⎈⏏⏩-⏳⏸-⏺"
    "Ⓜ▪-▫▶◀◻-◾☀-★☇-☒☔-⚅⚐-✅"
    "✈-✒✔✖✝✡✨✳-✴❄❇❌❎❓-❕❗"
    "❣-❧➕-➗➡➰➿⤴-⤵⬅-⬇⬛-⬜⭐⭕"
    "〰〽㊗㊙\U0001f000-\U0001f0ff\U0001f10d-\U0001f10f\U0001f12f\U0001f16c-\U0001f171"
    "\U0001f17e-\U0001f17f\U0001f18e\U0001f191-\U0001f19a\U0001f1ad-\U0001f1e5\U0001f201-\U0001f20f"
    "\U0001f21a\U0001f22f\U0001f232-\U0001f23a\U0001f23c-\U0001f23f\U0001f249-\U0001f3fa"
    "\U0001f400-\U0001f53d\U0001f546-\U0001f64f\U0001f680-\U0001f6ff\U0001f774-\U0001f77f"
    "\U0001f7d5-\U0001f7ff\U0001f80c-\U0001f80f\U0001f848-\U0001f84f\U0001f85a-\U0001f85f"
    "\U0001f888-\U0001f88f\U0001f8ae-\U0001f8ff\U0001f90c-\U0001f93a\U0001f93c-\U0001f945"
    "\U0001f947-\U0001faff\U0001fc00-\U0001fffd]"
)
# Флаги, модификаторы тона, вариационные селекторы, keycap
_MOD = "[\U0001f1e6-\U0001f1ff\U0001f3fb-\U0001f3ff︎️⃣]"
# ZWJ убираем только внутри эмодзи-последовательности, в обычном тексте он значим
_EMOJI = re.compile(f"(?:{_PICT}|{_MOD})+(?:‍(?:{_PICT}|{_MOD})+)*")
_PREFIX = re.compile(
    r"^\s*(?:\d+\s*[.)](?!\d)\s*)?(?:(?:модуль|module|урок|lesson)\s*\d+(?!\w)\s*[:.)\-—–]?\s*)?",
    re.IGNORECASE,
)


def _squash(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def _strip_emoji(s: str) -> str:
    s = s or ""

    def repl(m: re.Match) -> str:
        # эмодзи между двумя буквами/цифрами даёт пробел, иначе слова слипнутся
        before = s[m.start() - 1] if m.start() > 0 else ""
        after = s[m.end()] if m.end() < len(s) else ""
        return " " if before and after and before.isalnum() and after.isalnum() else ""

    out = _EMOJI.sub(repl, s)
    if out != s:
        # пробелы у скобок и перед знаками остаются только от вырезанного эмодзи
        out = re.sub(r"\s+([.,!?;:)\]»])", r"\1", out)
        out = re.sub(r"([(\[«])\s+", r"\1", out)
    return _squash(out)


def clean_title(s: str) -> str:
    no_emoji = _strip_emoji(s)
    cleaned = _squash(_PREFIX.sub("", no_emoji))
    # Пустой результат (название из одного номера) отдаёт исходник без эмодзи
    return cleaned or no_emoji
