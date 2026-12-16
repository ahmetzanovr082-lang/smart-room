# -*- coding: utf-8 -*-
"""
Автоматизированные юнит- и интеграционные тесты для Telegram-бота и модуля
Google Gemini API (bot/gemini_bridge.py, bot/es_client.py, bot/config.py)
без внешних сетевых обращений к серверам Telegram и Google.
"""
import json
import os
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from backend.ai_engine import EnergoAIEngine
from backend.validators import validate_telemetry_payload
from bot.config import BotSettings, normalize_gemini_model
from bot.es_client import BackendUnavailableError, EnergoCampusESClient
from bot.gemini_bridge import (
    GeminiESBridge,
    build_live_context_summary,
    format_nl_to_es_response,
    merge_and_validate_es_payload,
    parse_gemini_router_json,
)


_ENGINE = None


def shared_engine():
    global _ENGINE
    if _ENGINE is None:
        _ENGINE = EnergoAIEngine()
    return _ENGINE


class FakeSupabase:
    """Минимальная in-memory имитация PostgREST для таблиц ИИС (без сети)."""

    ROOMS = [("201", 2, "Компьютерный класс", 12), ("202", 2, "Лаборатория информатики", 12), ("204", 2, "Компьютерный класс", 12),
             ("301", 3, "Лаборатория программирования", 16), ("302", 3, "Мультимедийный класс", 8), ("305", 3, "Компьютерный класс", 12)]
    ON = {"201": 7, "202": 0, "204": 4, "301": 8, "302": 2, "305": 0}

    def __init__(self):
        self.t = {
            "rooms": [{"room_id": r, "floor_num": f, "room_name": n, "total_pcs": c, "current_state": "S2_IDLE"} for r, f, n, c in self.ROOMS],
            "room_controllers": [{"controller_id": i + 1, "room_id": r[0], "is_online": r[0] != "305"} for i, r in enumerate(self.ROOMS)],
            "workstations_devices": [{"room_id": r, "device_code": f"PC-{k + 1:02d}", "is_power_on": k < self.ON[r]} for r, _, _, c in self.ROOMS for k in range(c)],
            "telemetry_measurements": [{"measurement_id": i + 1, "room_id": r[0], "is_occupied": 1 if r[0] in ("201", "301") else 0,
                                        "light_is_on": 1 if r[0] in ("201", "204", "301") else 0, "open_windows_count": 1 if r[0] == "302" else 0,
                                        "door_is_open": 0, "temp_celsius": 17.8 if r[0] == "302" else 22.0} for i, r in enumerate(self.ROOMS)],
            "system_settings_tariffs": [{"setting_id": 1, "pc_watts": 150, "light_watts": 120, "min_temp_c": 18.0, "max_temp_c": 26.0, "tariff_kzt_kwh": 32.5, "is_active": True}],
            "saving_recommendations": [{"recommendation_id": 1, "anomaly_id": 1, "room_id": "204", "status": "new", "processed_at": None, "operator_comment": None,
                                        "action_text": "Выключить 4 ПК", "expected_saving_kwh": 2.88, "expected_saving_kzt": 93.6}],
            "detected_anomalies": [{"anomaly_id": 1, "title": "Техника в свободном кабинете", "description": "4 ПК", "factors_json": []}],
            "ml_models": [{"model_id": 1, "version_tag": "v1.2-gbr", "algorithm_type": "GBR", "mae_kw": 0.0413, "r2_score": 0.958, "is_active": True}],
            "system_events_log": [],
        }

    @staticmethod
    def _match(row, params):
        for k, v in (params or {}).items():
            if k in ("select", "order", "limit"):
                continue
            if v.startswith("eq."):
                want = v[3:]
                got = row.get(k)
                if isinstance(got, bool):
                    want = want == "true"
                    if got != want:
                        return False
                elif str(got) != want:
                    return False
            elif v.startswith("in.("):
                if str(row.get(k)) not in v[4:-1].split(","):
                    return False
        return True

    async def rest(self, method, table, params=None, json_body=None, prefer=""):
        rows = self.t.setdefault(table, [])
        if method == "GET":
            sel = [r for r in rows if self._match(r, params)]
            order = (params or {}).get("order")
            if order:
                col, direction = order.split(".")
                sel.sort(key=lambda r: r.get(col), reverse=(direction == "desc"))
            lim = (params or {}).get("limit")
            return [dict(r) for r in (sel[: int(lim)] if lim else sel)]
        if method == "PATCH":
            out = []
            for r in rows:
                if self._match(r, params):
                    r.update(json_body)
                    out.append(dict(r))
            return out
        if method == "POST":
            for item in json_body:
                item = dict(item)
                if table == "telemetry_measurements":
                    item["measurement_id"] = max([x["measurement_id"] for x in rows] + [0]) + 1
                rows.append(item)
            return json_body
        return []


class TestTelegramBotAndGeminiBridge(unittest.IsolatedAsyncioTestCase):
    """Проверка парсинга Gemini JSON, валидации es_payload и связки с облачной БД Supabase (имитация)."""

    def setUp(self) -> None:
        self.fake = FakeSupabase()
        self.bot_settings = BotSettings(
            telegram_bot_token="123456:TEST_TOKEN",
            gemini_api_key="AIzaSy_FAKE_UNITTEST_KEY",
            gemini_model="gemini-3.8-flash",
            api_base_url="",
            role_token="demo-role-laborant",
            admin_role_token="demo-role-sysadmin",
            supabase_url="https://example.supabase.co",
            supabase_anon_key="sb_publishable_TEST",
        )
        self.es_client = EnergoCampusESClient(settings=self.bot_settings, timeout_sec=5.0, engine=shared_engine())
        self.es_client._rest = self.fake.rest

    def tearDown(self) -> None:
        pass

    def test_01_gemini_model_normalization(self) -> None:
        """Устаревшие модели gemini-2.5-* автоматически заменяются на gemini-3.5-flash-lite."""
        self.assertEqual(normalize_gemini_model("gemini-2.5-flash"), "gemini-3.5-flash-lite")
        self.assertEqual(normalize_gemini_model("gemini-2.0-flash"), "gemini-3.5-flash-lite")
        self.assertEqual(normalize_gemini_model(""), "gemini-3.5-flash-lite")
        self.assertEqual(normalize_gemini_model("gemini-3.5-flash-lite"), "gemini-3.5-flash-lite")
        self.assertEqual(normalize_gemini_model("gemini-3.8-flash"), "gemini-3.8-flash")

    def test_02_parse_gemini_router_json_clean_and_markdown_fenced(self) -> None:
        """Парсер корректно извлекает JSON как из чистого ответа, так и из блока ```json ... ```."""
        raw_clean = json.dumps(
            {
                "intent": "evaluate",
                "room_id": "204",
                "online": True,
                "occupied": False,
                "computers_on": 6,
                "total_pcs": None,
                "light_on": True,
                "windows_open": None,
                "door_open": None,
                "temp_c": 23.5,
                "qa_answer": None,
            },
            ensure_ascii=False,
        )
        parsed1 = parse_gemini_router_json(raw_clean)
        self.assertEqual(parsed1["intent"], "evaluate")
        self.assertEqual(parsed1["room_id"], "204")
        self.assertEqual(parsed1["computers_on"], 6)

        fenced = f"Вот результат разбора:\n```json\n{raw_clean}\n```"
        parsed2 = parse_gemini_router_json(fenced)
        self.assertEqual(parsed2["intent"], "evaluate")
        self.assertEqual(parsed2["temp_c"], 23.5)

    async def test_03_merge_and_validate_es_payload_against_backend_validator(self) -> None:
        """Недостающие поля подтягиваются из GET /api/v1/state, а результат проходит строгий валидатор ЭС."""
        live_state = await self.es_client.get_state()
        partial_router_output = {
            "intent": "telemetry_update",
            "room_id": "каб. 302",
            "online": None,
            "occupied": False,
            "computers_on": 99,  # Должно ограничиться ёмкостью каб. 302 (8 ПК)
            "total_pcs": None,
            "light_on": None,
            "windows_open": 1,
            "door_open": None,
            "temp_c": 16.0,
            "qa_answer": None,
        }
        es_payload = merge_and_validate_es_payload(partial_router_output, live_state)
        self.assertEqual(es_payload["room_id"], "302")
        self.assertEqual(es_payload["total_pcs"], 8)
        self.assertEqual(es_payload["computers_on"], 8)
        self.assertEqual(es_payload["windows_open"], 1)
        self.assertEqual(es_payload["temp_c"], 16.0)

        # Должен без ошибок проходить строгий серверный валидатор ЭС
        validated = validate_telemetry_payload(es_payload)
        self.assertEqual(validated["room_id"], "302")
        self.assertEqual(validated["computers_on"], 8)

    async def test_04_end_to_end_nl_to_es_and_qa_with_mocked_gemini(self) -> None:
        """Сквозная проверка: Gemini NL-to-ES -> REST API /api/v1/ai/evaluate и /api/v1/telemetry -> XAI HTML."""
        bridge = GeminiESBridge(es_client=self.es_client, settings=self.bot_settings)

        # Замокаем асинхронный вызов Gemini Interactions API для сценария evaluate (каб. 204: 6 ПК + свет = 1.02 кВт)
        fake_eval_json = json.dumps(
            {
                "intent": "evaluate",
                "room_id": "204",
                "online": True,
                "occupied": False,
                "computers_on": 6,
                "total_pcs": 12,
                "light_on": True,
                "windows_open": 0,
                "door_open": True,
                "temp_c": 23.5,
                "qa_answer": None,
            },
            ensure_ascii=False,
        )
        bridge._genai_client = SimpleNamespace(
            aio=SimpleNamespace(
                interactions=SimpleNamespace(
                    create=AsyncMock(return_value=SimpleNamespace(output_text=fake_eval_json))
                )
            )
        )

        html_reply = await bridge.process_user_message(
            "В 204 кабинете пары нет, включено 6 ПК и свет, температура 23.5 — сколько мы теряем?"
        )
        self.assertIn("Перевод запроса ИИ (Gemini) → JSON для ЭС", html_reply)
        self.assertIn("S3_EXCESS", html_reply)
        # 6 * 150 Вт + 120 Вт = 1.02 кВт; за 4 ч = 4.08 кВт·ч; 4.08 * 32.5 = 132.60 тг
        self.assertIn("1.02 кВт", html_reply)
        self.assertIn("132.60 тг", html_reply)

        # Проверим также режим QA
        fake_qa_json = json.dumps(
            {
                "intent": "qa",
                "room_id": None,
                "online": None,
                "occupied": None,
                "computers_on": None,
                "total_pcs": None,
                "light_on": None,
                "windows_open": None,
                "door_open": None,
                "temp_c": None,
                "qa_answer": "В кабинете 305 обрыв связи (S0_OFFLINE), поэтому расчёт экономии заблокирован по NFR-2.",
            },
            ensure_ascii=False,
        )
        bridge._genai_client.aio.interactions.create = AsyncMock(
            return_value=SimpleNamespace(output_text=fake_qa_json)
        )
        qa_reply = await bridge.process_user_message("Почему в 305 кабинете экономия равна 0?")
        self.assertIn("Аналитический ответ ИИ", qa_reply)
        self.assertIn("S0_OFFLINE", qa_reply)

    async def test_05_es_client_recommendations_scenarios_and_offline_handling(self) -> None:
        """Проверка управления рекомендациями, запуска сценариев симулятора и перехвата недоступности сервера."""
        # 1. Запуск сценария симулятора pcs_204_on
        sc_res = await self.es_client.run_scenario("pcs_204_on")
        self.assertEqual(sc_res["status"], "ok")
        self.assertEqual(sc_res["eval"]["state_class"], "S3_EXCESS")
        self.assertEqual(sum(1 for d in self.fake.t["workstations_devices"] if d["room_id"] == "204" and d["is_power_on"]), 12)

        # 2. Подтверждение активной рекомендации через бота
        st = await self.es_client.get_state()
        active_recs = [r for r in st["recommendations"] if r["status"] == "new"]
        self.assertGreater(len(active_recs), 0)
        rec_id = active_recs[0]["recommendation_id"]

        act_res = await self.es_client.recommendation_action(rec_id, "completed")
        self.assertEqual(act_res["recommendation"]["status"], "completed")
        self.assertIsNotNone(act_res["recommendation"]["processed_at"])

        # 3. Сброс БД через seed_reset (проверка админ-токена)
        rst_res = await self.es_client.run_scenario("seed_reset")
        self.assertEqual(rst_res["status"], "ok")

        # 4. Понятная ошибка при недоступной облачной БД
        dead_settings = BotSettings(
            telegram_bot_token="123", gemini_api_key="key", gemini_model="gemini-3.8-flash", api_base_url="",
            role_token="demo-role-laborant", admin_role_token="demo-role-sysadmin",
            supabase_url="http://127.0.0.1:59999", supabase_anon_key="x",
        )
        dead_client = EnergoCampusESClient(settings=dead_settings, timeout_sec=1.0, engine=shared_engine())
        with self.assertRaises(BackendUnavailableError):
            await dead_client.get_state()

    async def test_06_off_topic_code_request_refused(self) -> None:
        """Строгий доменный фильтр: сторонний запрос написать Python-код для Telegram-бота отклоняется без вызова Gemini."""
        bridge = GeminiESBridge(es_client=self.es_client, settings=self.bot_settings)
        bridge._genai_client.aio.interactions.create = AsyncMock(
            side_effect=AssertionError("Gemini API не должен вызываться для стороннего запроса!")
        )
        reply = await bridge.process_user_message(
            "Скинь мне код, как писать правильно Python-скрипт для телеграм-бота"
        )
        self.assertIn("не входит в мои задачи", reply)
        self.assertIn("ЭнергоКампус", reply)


if __name__ == "__main__":
    unittest.main(verbosity=2)
