# -*- coding: utf-8 -*-
"""
Интеллектуальный мост Google Gemini API <-> Экспертная система ИИС «ЭнергоКампус».
Реализует:
1. NL-to-ES маршрутизацию (перевод описания ситуации на естественном русском языке
   в валидный JSON-запрос к маршрутам POST /api/v1/ai/evaluate или POST /api/v1/telemetry).
2. AI Q&A (ответы на аналитические и предметные вопросы с опорой на живой срез GET /api/v1/state).
3. Надёжную обработку ошибок сети/квот Gemini API без падения Telegram-бота.
"""
import html
import json
import re
from typing import Any, Dict, Optional, Tuple

from google import genai

from .config import BotSettings, load_bot_settings
from .es_client import BackendAPIError, BackendUnavailableError, EnergoCampusESClient

ALLOWED_ROOMS = {"201", "202", "204", "301", "302", "305"}

OFF_TOPIC_REFUSAL_HTML = (
    "🚫 <b>Это не входит в мои задачи.</b>\n\n"
    "Я — специализированный ИИ-модуль системы <b>«ЭнергоКампус»</b> и отвечаю только по вопросам:\n"
    "• мониторинга аудиторий, корпусов и этажей;\n"
    "• показаний датчиков (<code>ESP32</code>, <code>SCT-013</code>, <code>BH1750</code>, <code>DS18B20</code>, <code>MC-38</code>);\n"
    "• расчёта потенциала экономии электроэнергии (кВт·ч, ₸), формул XAI и модели <code>GBR v1.2</code>;\n"
    "• работы веб-прототипа, рекомендаций и облачной БД Supabase.\n\n"
    "Сторонний программный код (Python-скрипты и т.д.) и посторонние темы я не выполняю."
)

_BANNED_OFF_TOPIC_PATTERNS = [
    re.compile(
        r"\b(скинь|напиши|сгенерируй|сделай|создай|дай|покажи)\b.{0,45}"
        r"\b(код|скрипт|программ|python|питон|javascript|java|c\+\+|html|css|рецепт|стих|эссе|сочинен|перевод|анекдот|сказк)",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(как писать|написать|разработать)\b.{0,35}\b(python|питон|скрипт|код|игру|сайт с нуля|приложение с нуля)",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(погода в |курс доллара|биткоин|кто выиграл|рецепт|приготовить|анекдот|пошути|переведи на английский|реши интеграл|гороскоп)\b",
        re.IGNORECASE,
    ),
]

_DOMAIN_KEYWORDS = (
    "энерг", "квт", "ватт", "вт", "тенге", "тг", "эконом", "тариф", "мощност", "нагрузк",
    "потер", "перерасход", "холост", "кабинет", "аудитор", "корпус", "этаж", "кампус", "класс",
    "201", "202", "204", "301", "302", "305", "пк", "компьютер", "монитор", "свет", "освещен",
    "окн", "двер", "температур", "климат", "теплопотер", "градус", "датчик", "esp32", "sct-013",
    "bh1750", "ds18b20", "mc-38", "геркон", "реле", "контроллер", "телеметр", "s0_offline",
    "s1_occupied", "s2_idle", "s3_excess", "offline", "обрыв", "связ", "nfr-2", "xai", "gbr",
    "ridge", "mae", "rmse", "r2", "прогноз", "модел", "формул", "метод", "рекомендац", "тревог",
    "обход", "лаборант", "энергетик", "админ", "supabase", "база данных", "таблиц", "3d", "3д",
    "привет", "здравствуй", "помощ", "что ты умеешь", "сымитир", "проверь", "выключ", "включ",
)


def is_off_topic_request(user_text: str) -> bool:
    """Строгий доменный фильтр: отсекает запросы на сторонний код и несвязанные темы."""
    q = (user_text or "").strip().lower()
    if not q:
        return False
    if any(rx.search(q) for rx in _BANNED_OFF_TOPIC_PATTERNS):
        return True
    return not any(kw in q for kw in _DOMAIN_KEYWORDS)
DEFAULT_ROOM_TOTAL_PCS = {
    "201": 12,
    "202": 12,
    "204": 12,
    "301": 16,
    "302": 8,
    "305": 12,
}

# Компактная плоская JSON-схема для Constrained Decoding в Gemini Interactions API
ROUTER_JSON_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "intent": {
            "type": "string",
            "enum": ["evaluate", "telemetry_update", "qa"],
            "description": (
                "evaluate — расчёт потерь/оценка описанной ситуации в кабинете без записи в БД; "
                "telemetry_update — команда сымитировать/изменить состояние датчиков в кабинете; "
                "qa — вопрос по текущему состоянию кампуса, аналитике, причинам статуса или энергосбережению."
            ),
        },
        "room_id": {
            "type": ["string", "null"],
            "description": "Номер кабинета ('201', '202', '204', '301', '302', '305') или null для общего вопроса.",
        },
        "online": {
            "type": ["boolean", "null"],
            "description": "Связь с контроллером ESP32 (true — на связи, false — обрыв связи) или null, если не упомянуто.",
        },
        "occupied": {
            "type": ["boolean", "null"],
            "description": "Идёт ли занятие/пара в кабинете (true — занят, false — пустой/пары нет) или null.",
        },
        "computers_on": {
            "type": ["integer", "null"],
            "description": "Количество включённых ПК (шт.) или null, если не упомянуто.",
        },
        "total_pcs": {
            "type": ["integer", "null"],
            "description": "Общее число ПК в кабинете или null.",
        },
        "light_on": {
            "type": ["boolean", "null"],
            "description": "Включено ли освещение (true — свет горит, false — выключен) или null.",
        },
        "windows_open": {
            "type": ["integer", "null"],
            "description": "Количество открытых окон (0..10) или null.",
        },
        "door_open": {
            "type": ["boolean", "null"],
            "description": "Открыта ли дверь (true/false) или null.",
        },
        "temp_c": {
            "type": ["number", "null"],
            "description": "Температура воздуха в градусах Цельсия (-10..55) или null.",
        },
        "qa_answer": {
            "type": ["string", "null"],
            "description": "Развёрнутый, чёткий ответ на русском языке, если intent == 'qa' (опираясь на срез БД).",
        },
    },
    "required": [
        "intent",
        "room_id",
        "online",
        "occupied",
        "computers_on",
        "total_pcs",
        "light_on",
        "windows_open",
        "door_open",
        "temp_c",
        "qa_answer",
    ],
}


def build_live_context_summary(state_data: Optional[Dict[str, Any]]) -> str:
    """Формирует компактную сводку живого состояния системы из GET /api/v1/state для промпта Gemini."""
    if not state_data or not isinstance(state_data, dict):
        return "Живой срез БД временно недоступен."

    rooms = state_data.get("rooms", [])
    settings = state_data.get("settings", {})
    recs = state_data.get("recommendations", [])
    model_info = state_data.get("model_info", {})

    lines = [
        f"Тариф: {settings.get('tariffKzt', 32.5)} тенге/(кВт·ч); ПК={settings.get('pcWatts', 150)} Вт; "
        f"Свет={settings.get('lightWatts', 120)} Вт; Норма T=[{settings.get('minTemp', 18.0)}..{settings.get('maxTemp', 26.0)}] °C.",
        f"Активная ИИ-модель: {model_info.get('version_tag', 'v1.2-gbr')} ({model_info.get('algorithm_type', 'GBR')}).",
        "Состояние 6 кабинетов корпуса А:",
    ]
    for r in rooms:
        lines.append(
            f"- Каб. {r.get('id')} ({r.get('name')}): статус={r.get('state_class')}, "
            f"связь={'ONLINE' if r.get('online') else 'OFFLINE'}, "
            f"занят={'да' if r.get('occupied') else 'нет'}, "
            f"ПК={r.get('pcs')}/{r.get('total')}, свет={'вкл' if r.get('light') else 'выкл'}, "
            f"окна={r.get('windows')}, T={r.get('temp')}°C, P={r.get('power_kw')} кВт, "
            f"f_ML={r.get('baseline_forecast_kw')} кВт, "
            f"экономия_1ч={r.get('saving_kwh_1h')} кВт·ч, за_4ч={r.get('saving_kwh_4h')} кВт·ч ({r.get('saving_kzt_4h')} тг)."
        )

    active_recs = [rec for rec in recs if rec.get("status") in ("new", "accepted")]
    if active_recs:
        lines.append("Активные рекомендации ЭС:")
        for rec in active_recs[:8]:
            lines.append(
                f"  * #{rec.get('recommendation_id')} [каб. {rec.get('room_id')}, статус={rec.get('status')}]: "
                f"{rec.get('action_text')} (эффект за 4ч: {rec.get('expected_saving_kwh')} кВт·ч / {rec.get('expected_saving_kzt')} тг)"
            )
    else:
        lines.append("Активных необработанных рекомендаций сейчас нет.")

    return "\n".join(lines)


def parse_gemini_router_json(raw_text: str) -> Dict[str, Any]:
    """
    Надёжно извлекает и парсит JSON-ответ маршрутизатора Gemini
    (поддерживает как чистый JSON, так и обёртку ```json ... ```).
    """
    if not raw_text or not str(raw_text).strip():
        raise ValueError("Пустой ответ от модели Gemini.")

    cleaned = str(raw_text).strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence_match:
        cleaned = fence_match.group(1).strip()
    elif not cleaned.startswith("{"):
        brace_start = cleaned.find("{")
        brace_end = cleaned.rfind("}")
        if brace_start != -1 and brace_end != -1 and brace_end > brace_start:
            cleaned = cleaned[brace_start : brace_end + 1]

    parsed = json.loads(cleaned)
    if not isinstance(parsed, dict):
        raise ValueError("Ответ Gemini должен быть JSON-объектом.")

    intent = str(parsed.get("intent", "qa")).strip().lower()
    if intent not in ("evaluate", "telemetry_update", "qa"):
        intent = "qa"
    parsed["intent"] = intent
    return parsed


def merge_and_validate_es_payload(
    router_data: Dict[str, Any],
    state_data: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Формирует полный и валидный JSON-пакет `es_payload` для маршрутов
    POST /api/v1/ai/evaluate и POST /api/v1/telemetry.
    Недостающие поля подтягивает из живого состояния кабинета в GET /api/v1/state,
    а значения приводит к допустимым границам VALIDATION_BOUNDS.
    """
    # Поддерживаем как плоские поля в router_data, так и вложенный словарь es_payload
    src = dict(router_data.get("es_payload") or {})
    for k in ("room_id", "online", "occupied", "computers_on", "total_pcs", "light_on", "windows_open", "door_open", "temp_c"):
        if src.get(k) is None and router_data.get(k) is not None:
            src[k] = router_data[k]

    raw_room = str(src.get("room_id") or "").strip()
    room_digits = re.search(r"(201|202|204|301|302|305)", raw_room)
    room_id = room_digits.group(1) if room_digits else (raw_room if raw_room in ALLOWED_ROOMS else "204")

    # Ищем текущее состояние выбранного кабинета в state_data
    live_room: Dict[str, Any] = {}
    if state_data and isinstance(state_data.get("rooms"), list):
        for r in state_data["rooms"]:
            if str(r.get("id")) == room_id:
                live_room = r
                break

    default_total = int(live_room.get("total", DEFAULT_ROOM_TOTAL_PCS.get(room_id, 12)))
    total_pcs = int(src["total_pcs"]) if src.get("total_pcs") is not None else default_total
    total_pcs = max(1, min(60, total_pcs))

    online = bool(src["online"]) if src.get("online") is not None else bool(live_room.get("online", True))
    occupied = bool(src["occupied"]) if src.get("occupied") is not None else bool(live_room.get("occupied", False))
    light_on = bool(src["light_on"]) if src.get("light_on") is not None else bool(live_room.get("light", False))
    door_open = bool(src["door_open"]) if src.get("door_open") is not None else bool(live_room.get("door", False))

    raw_pcs = int(src["computers_on"]) if src.get("computers_on") is not None else int(live_room.get("pcs", 0))
    computers_on = max(0, min(total_pcs, raw_pcs))

    raw_win = int(src["windows_open"]) if src.get("windows_open") is not None else int(live_room.get("windows", 0))
    windows_open = max(0, min(10, raw_win))

    raw_temp = float(src["temp_c"]) if src.get("temp_c") is not None else float(live_room.get("temp", 22.0))
    temp_c = round(max(-10.0, min(55.0, raw_temp)), 1)

    return {
        "room_id": room_id,
        "online": online,
        "occupied": occupied,
        "computers_on": computers_on,
        "total_pcs": total_pcs,
        "light_on": light_on,
        "windows_open": windows_open,
        "door_open": door_open,
        "temp_c": temp_c,
    }


STATE_LABELS_RU = {
    "S1_OCCUPIED": "🟢 S1_OCCUPIED (Занятие по расписанию — норма)",
    "S2_IDLE": "🟢 S2_IDLE (Свободен, нагрузка в норме)",
    "S3_EXCESS": "🟠 S3_EXCESS (Перерасход / нештатный режим)",
    "S0_OFFLINE": "⚪ S0_OFFLINE (Обрыв связи с контроллером ESP32)",
}


def format_nl_to_es_response(
    intent: str,
    es_payload: Dict[str, Any],
    eval_res: Dict[str, Any],
) -> str:
    """
    Формирует наглядный двухчастный HTML-ответ для Telegram:
    1) Перевод естественного языка ИИ (Gemini) -> JSON для ЭС;
    2) Результат расчёта экспертной системы (EnergoAIEngine + XAI).
    """
    json_pretty = html.escape(json.dumps(es_payload, ensure_ascii=False, indent=2))
    mode_badge = (
        "📡 <b>Записано в облачную БД Supabase и обновлено на сайте</b> (<code>telemetry_measurements</code>)"
        if intent == "telemetry_update"
        else "🧮 <b>Расчётный сценарий «Что-если»</b> (<code>EnergoAIEngine</code>, без записи в БД)"
    )

    state_cls = eval_res.get("state_class", "S2_IDLE")
    state_label = STATE_LABELS_RU.get(state_cls, state_cls)
    cur_kw = eval_res.get("current_power_kw")
    base_kw = eval_res.get("baseline_forecast_kw")
    sav_1h = eval_res.get("saving_potential_kwh_1h", 0.0)
    sav_4h = eval_res.get("saving_kwh_4h", 0.0)
    sav_kzt = eval_res.get("saving_potential_kzt_4h", 0.0)
    conf = eval_res.get("confidence_score", 0.0)
    model_ver = html.escape(str(eval_res.get("model_version", "v1.2-gbr")))

    power_line = (
        "нет данных (связь потеряна)"
        if cur_kw is None
        else f"<b>{cur_kw:.2f} кВт</b> (прогноз нормы ИИ f_ML: <b>{(base_kw or 0.0):.2f} кВт</b>)"
    )

    expl = eval_res.get("explanation") or {}
    action_text = html.escape(str(expl.get("action", "Действий не требуется")))
    formula_trace = html.escape(str(expl.get("formula_trace", "")))

    xai_lines = []
    for anom in eval_res.get("anomalies", []):
        anom_title = html.escape(str(anom.get("title", "")))
        anom_desc = html.escape(str(anom.get("explanation_text", "")))
        xai_lines.append(f"• <b>{anom_title}:</b> {anom_desc}")
        for xf in anom.get("xai_factors", []):
            f_name = html.escape(str(xf.get("factor", "")))
            f_val = html.escape(str(xf.get("value", "")))
            f_imp = xf.get("impact_kw", 0.0)
            f_pct = xf.get("share_pct", 0.0)
            xai_lines.append(f"   ↳ {f_name}: {f_val} (вклад {f_imp} кВт / {f_pct}%)")

    if not xai_lines:
        xai_lines.append("• Аномалий не обнаружено, все параметры в пределах нормы.")

    xai_block = "\n".join(xai_lines)

    parts = [
        "🧠 <b>1. Перевод запроса ИИ (Gemini) → JSON для ЭС:</b>",
        f"<pre>{json_pretty}</pre>",
        "",
        f"⚡ <b>2. Ответ ЭС (EnergoAIEngine {model_ver} + XAI):</b>",
        mode_badge,
        f"🏫 <b>Кабинет:</b> № {html.escape(str(es_payload['room_id']))}",
        f"📌 <b>Статус:</b> {state_label} (conf={conf:.2f})",
        f"🔌 <b>Мощность:</b> {power_line}",
        f"💰 <b>Потенциал экономии:</b> за 1 ч — <b>{sav_1h:.2f} кВт·ч</b> | за 4 ч — <b>{sav_4h:.2f} кВт·ч ({sav_kzt:.2f} тг)</b>",
        "",
        "🔍 <b>Декомпозиция факторов XAI:</b>",
        xai_block,
        "",
        f"🛠 <b>Рекомендация ЭС:</b> {action_text}",
    ]
    if formula_trace:
        parts.append(f"📐 <b>Трасса формулы:</b> <code>{formula_trace}</code>")

    return "\n".join(parts)


class GeminiESBridge:
    """Асинхронный маршрутизатор запросов естественного языка через Google Gemini API."""

    def __init__(
        self,
        es_client: EnergoCampusESClient,
        settings: Optional[BotSettings] = None,
    ):
        self.es_client = es_client
        self.settings = settings or load_bot_settings()
        self._genai_client: Optional[genai.Client] = None
        if self.settings.gemini_api_key:
            self._genai_client = genai.Client(
                api_key=self.settings.gemini_api_key,
                http_options={"retry_options": {"attempts": 2}},
            )

    def _build_system_instruction(self, live_summary: str) -> str:
        return (
            "Ты — интеллектуальный ассистент и NL-to-ES транслятор экспертной системы "
            "энергомониторинга учебных аудиторий вуза ИИС «ЭнергоКампус» (СКУ им. М. Козыбаева).\n"
            "В корпусе А 6 контролируемых аудиторий: '201' (12 ПК), '202' (12 ПК), '204' (12 ПК), "
            "'301' (16 ПК), '302' (8 ПК), '305' (12 ПК).\n"
            "Правила классификации намерения пользователя (поле intent):\n"
            "1) 'evaluate' — пользователь словами описывает гипотетическую или расчётную ситуацию "
            "в конкретном кабинете и спрашивает, сколько теряется энергии/денег или какой будет статус "
            "(например: 'В 204 кабинете пары нет, включено 6 ПК и свет, температура 23.5 — сколько мы теряем?').\n"
            "2) 'telemetry_update' — пользователь явно просит сымитировать, переключить, включить, выключить, "
            "открыть/закрыть окно или обновить датчики в конкретном кабинете "
            "(например: 'Сымитируй в 302 кабинете открытое окно и температуру 16 градусов').\n"
            "3) 'qa' — пользователь задаёт аналитический, обзорный или теоретический вопрос "
            "(например: 'Какие кабинеты сейчас проблемные и с чего начать обход?', "
            "'Почему в 305 кабинете экономия равна 0?', 'Как снизить холостые траты электроэнергии в вузе?').\n\n"
            "Для 'evaluate' и 'telemetry_update' извлеки упомянутые параметры кабинета "
            "(room_id, online, occupied, computers_on, total_pcs, light_on, windows_open, door_open, temp_c); "
            "если какой-то параметр не назван в тексте пользователя, обязательно оставь для него null!\n"
            "Для 'qa' сформируй точный, живой и структурированный ответ на русском языке в поле qa_answer "
            "(без использования Markdown-таблиц, используй аккуратные списки и точные цифры из среза БД ниже). "
            "СТРОГОЕ ПРАВИЛО ГРАНИЦ: ты отвечаешь ИСКЛЮЧИТЕЛЬНО по теме ИИС «ЭнергоКампус» (мониторинг аудиторий, "
            "корпуса/этажи, датчики ESP32/SCT-013/BH1750/DS18B20/MC-38, формулы и расчёт экономии, XAI, GBR, Supabase). "
            "Если пользователь просит написать сторонний программный код (например, Python-скрипт для Telegram-бота), "
            "решить постороннюю задачу или задаёт вопрос не по проекту — вежливо откажи: "
            "'Извините, это не входит в мои задачи. Я отвечаю только по системе энергомониторинга ЭнергоКампус.'\n"
            "Помни: в кабинете с обрывом связи (S0_OFFLINE, is_online=false) расчёт экономии намеренно "
            "блокируется (равен 0) по требованию NFR-2 для защиты от ложных рекомендаций.\n\n"
            f"АКТУАЛЬНЫЙ ЖИВОЙ СРЕЗ БАЗЫ ДАННЫХ ЭС:\n{live_summary}"
        )

    async def process_user_message(self, user_text: str) -> str:
        """
        Обрабатывает любое свободное текстовое сообщение пользователя:
        1) Подгружает актуальный срез БД через GET /api/v1/state.
        2) Вызывает Gemini API (Interactions API со строгой JSON-схемой).
        3) При intent in ('evaluate', 'telemetry_update') вызывает REST API ЭС и выводит JSON + расчёт XAI.
        4) При intent == 'qa' возвращает аналитический ответ по живым данным.
        """
        if is_off_topic_request(user_text):
            return OFF_TOPIC_REFUSAL_HTML

        state_data: Optional[Dict[str, Any]] = None
        backend_warning = ""
        try:
            state_data = await self.es_client.get_state()
        except BackendUnavailableError as b_err:
            backend_warning = str(b_err)

        if not self._genai_client or not self.settings.gemini_api_key:
            return (
                "⚠️ <b>Ключ GEMINI_API_KEY не задан в файле .env.</b>\n\n"
                "Добавьте бесплатный ключ из Google AI Studio в <code>.env</code> "
                "(переменная <code>GEMINI_API_KEY=...</code>) для работы ИИ-переводчика NL-to-ES и ответов на вопросы.\n"
                "Пока вы можете полноценно пользоваться всеми кнопками экспертной системы в меню внизу 👇"
            )

        live_summary = build_live_context_summary(state_data)
        sys_instruction = self._build_system_instruction(live_summary)

        # Цепочка актуальных моделей Gemini (если основная модель перегружена 503/429, мгновенно переключаемся на резервную)
        candidate_models = [self.settings.gemini_model]
        for fallback_m in ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"):
            if fallback_m not in candidate_models:
                candidate_models.append(fallback_m)

        router_data: Optional[Dict[str, Any]] = None
        used_model = self.settings.gemini_model
        last_gemini_exc: Optional[Exception] = None

        for m_name in candidate_models:
            try:
                interaction = await self._genai_client.aio.interactions.create(
                    model=m_name,
                    input=user_text,
                    system_instruction=sys_instruction,
                    response_format={
                        "type": "text",
                        "mime_type": "application/json",
                        "schema": ROUTER_JSON_SCHEMA,
                    },
                    timeout=20.0,
                )
                router_data = parse_gemini_router_json(interaction.output_text or "")
                used_model = m_name
                break
            except Exception as gemini_exc:
                last_gemini_exc = gemini_exc
                continue

        if router_data is None:
            err_short = html.escape(str(last_gemini_exc)[:220])
            return (
                "⚠️ <b>Сервис Google Gemini API временно вернул ошибку связи или лимита:</b>\n"
                f"<code>{err_short}</code>\n\n"
                "Вы можете продолжать работу с экспертной системой через кнопки меню внизу:\n"
                "• <b>📊 Обзор кампуса</b>\n"
                "• <b>🏫 Кабинеты</b>\n"
                "• <b>⚠️ Тревоги и рекомендации</b>\n"
                "• <b>🎛 Симулятор датчиков</b>"
            )

        intent = router_data.get("intent", "qa")

        if intent in ("evaluate", "telemetry_update"):
            if backend_warning:
                return f"🔌 <b>Сервер экспертной системы недоступен:</b>\n{html.escape(backend_warning)}"

            es_payload = merge_and_validate_es_payload(router_data, state_data)
            try:
                if intent == "telemetry_update":
                    es_payload_with_note = {
                        **es_payload,
                        "event_note": f"Telegram NL-to-ES: {user_text[:120]}",
                    }
                    api_resp = await self.es_client.push_telemetry(es_payload_with_note)
                    eval_res = api_resp.get("evaluation", api_resp)
                else:
                    eval_res = await self.es_client.evaluate_room(es_payload)
            except (BackendAPIError, BackendUnavailableError) as api_err:
                return f"⚠️ <b>Ошибка при обращении к REST API ЭС:</b>\n{html.escape(str(api_err))}"

            return format_nl_to_es_response(intent=intent, es_payload=es_payload, eval_res=eval_res)

        # Режим 2: Аналитический / справочный ответ (qa)
        qa_text = str(router_data.get("qa_answer") or "").strip()
        if not qa_text:
            qa_text = "Не удалось сформировать текстовый ответ. Попробуйте переформулировать вопрос."

        safe_qa = html.escape(qa_text)
        header = f"🤖 <b>Аналитический ответ ИИ ({html.escape(used_model)} + живые данные ЭС):</b>\n\n"
        if backend_warning:
            header += "<i>(Примечание: локальный сервер БД сейчас выключен, ответ дан без живого среза)</i>\n\n"
        return header + safe_qa
