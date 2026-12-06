# -*- coding: utf-8 -*-
"""
Единая точка запуска целостной ИИС «ЭнергоКампус» (Веб-интерфейс + REST API + SQLite + Telegram-бот + Gemini API).
Использование:
    py run_system.py
"""
import asyncio
import sys
import threading
import time
from http.server import ThreadingHTTPServer

from backend.config import DB_PATH, HOST, PORT
from backend.server import EnergoCampusApplication, create_http_handler
from bot.config import load_bot_settings
from bot.main import run_polling_bot


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    print("=" * 72)
    print("  ИИС «ЭНЕРГОКАМПУС» — ЗАПУСК ЕДИНОГО КОНТУРА (WEB + REST API + BOT)")
    print("=" * 72)

    # 1. Инициализация ядра экспертной системы, БД (14 таблиц) и ML-модели (GBR + XAI)
    app = EnergoCampusApplication(db_path=DB_PATH)
    handler_cls = create_http_handler(app)
    httpd = ThreadingHTTPServer((HOST, PORT), handler_cls)

    server_thread = threading.Thread(target=httpd.serve_forever, name="EnergoCampusHTTP", daemon=True)
    server_thread.start()

    bot_cfg = load_bot_settings()

    print(f"  [OK] Веб-панель и REST API : http://{HOST}:{PORT}")
    print(f"  [OK] Реляционная БД SQLite : {DB_PATH}")
    print(f"  [OK] ИИ-ядро ЭС            : {app.ai_engine.version_tag} ({app.ai_engine.algorithm_type})")
    print(f"  [OK] Модель Gemini API     : {bot_cfg.gemini_model} ({'ключ задан' if bot_cfg.gemini_api_key else 'БЕЗ КЛЮЧА — задайте GEMINI_API_KEY в .env'})")
    print(f"  [OK] Токен Telegram-бота   : {'задан' if bot_cfg.telegram_bot_token else 'НЕ ЗАДАН — задайте TELEGRAM_BOT_TOKEN в .env'}")
    print("=" * 72)

    try:
        if bot_cfg.telegram_bot_token and "PASTE_YOUR" not in bot_cfg.telegram_bot_token:
            asyncio.run(run_polling_bot(bot_cfg))
        else:
            print(
                "\n[Инфо] Веб-сервер «ЭнергоКампус» уже работает и доступен в браузере!\n"
                "Чтобы одновременно активировать Telegram-бота, создайте файл .env из .env.example\n"
                "и пропишите TELEGRAM_BOT_TOKEN и GEMINI_API_KEY. Нажмите Ctrl+C для выхода."
            )
            while True:
                time.sleep(1.0)
    except KeyboardInterrupt:
        print("\n[Система] Корректное завершение работы веб-сервера и Telegram-бота...")
    finally:
        httpd.shutdown()
        httpd.server_close()


if __name__ == "__main__":
    main()
