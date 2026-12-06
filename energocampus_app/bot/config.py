# -*- coding: utf-8 -*-
"""
Конфигурация Telegram-бота и модуля Google Gemini API для ИИС «ЭнергоКампус».
Загружает переменные из корневого файла .env проекта.
"""
import os
from dataclasses import dataclass
from dotenv import load_dotenv

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV_PATH = os.path.join(BASE_DIR, ".env")
load_dotenv(ENV_PATH)

DEFAULT_SUPABASE_URL = "https://cvkslffnkjrejxtawxpt.supabase.co"
DEFAULT_SUPABASE_ANON_KEY = "sb_publishable_GHEvdVo5dC-D_0kmlGKXaA_ujgWWNaK"
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
LEGACY_GEMINI_PREFIXES = ("gemini-2.5", "gemini-2.0", "gemini-1.5")


def normalize_gemini_model(raw_model: str) -> str:
    """
    Нормализует имя модели Gemini.
    Устаревшие модели (gemini-2.5-*, gemini-2.0-*, gemini-1.5-*) автоматически
    переводятся на актуальную быструю модель gemini-3.5-flash-lite.
    """
    cleaned = (raw_model or "").strip()
    if not cleaned:
        return DEFAULT_GEMINI_MODEL
    if cleaned.lower().startswith(LEGACY_GEMINI_PREFIXES):
        return DEFAULT_GEMINI_MODEL
    return cleaned


@dataclass(frozen=True)
class BotSettings:
    telegram_bot_token: str
    gemini_api_key: str
    gemini_model: str
    api_base_url: str
    role_token: str
    admin_role_token: str
    supabase_url: str = DEFAULT_SUPABASE_URL
    supabase_anon_key: str = DEFAULT_SUPABASE_ANON_KEY


def load_bot_settings() -> BotSettings:
    raw_model = os.environ.get("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)
    api_url = os.environ.get("ENERGOCAMPUS_API_URL", "").strip()
    if not api_url:
        host = os.environ.get("ENERGOCAMPUS_HOST", "127.0.0.1").strip()
        port = os.environ.get("ENERGOCAMPUS_PORT", "8000").strip()
        api_url = f"http://{host}:{port}"

    return BotSettings(
        telegram_bot_token=os.environ.get("TELEGRAM_BOT_TOKEN", "").strip(),
        gemini_api_key=os.environ.get("GEMINI_API_KEY", "").strip(),
        gemini_model=normalize_gemini_model(raw_model),
        api_base_url=api_url.rstrip("/"),
        role_token=os.environ.get("ENERGOCAMPUS_ROLE_TOKEN", "demo-role-laborant").strip(),
        admin_role_token=os.environ.get("ENERGOCAMPUS_TOKEN_ADMIN", "demo-role-sysadmin").strip(),
        supabase_url=os.environ.get("SUPABASE_URL", DEFAULT_SUPABASE_URL).strip().rstrip("/"),
        supabase_anon_key=os.environ.get("SUPABASE_ANON_KEY", DEFAULT_SUPABASE_ANON_KEY).strip(),
    )
