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

ALLOWED_ROOMS = {
    "201", "202", "204", "301", "302", "305",
    "Б-101", "Б-203", "Б-206", "Б-304",
    "В-105", "В-208", "В-310",
}

OFF_TOPIC_REFUSAL_HTML = (
    "🚫 <b>Это не входит в мои задачи.</b>\n\n"
    "Я — специализированный ИИ-модуль системы <b>«ЭнергоКампус»</b> и отвечаю только по вопросам:\n"
    "• мониторинга аудиторий, корпусов (А, Б, В) и этажей;\n"
    "• показаний датчиков (<code>ESP32</code>, <code>SCT-013</code>, <code>BH1750</code>, <code>DS18B20</code>, <code>MC-38</code>);\n"
    "• расчёта потенциала экономии электроэнергии (кВт·ч, ₸), формул XAI и модели <code>GBR v1.2</code>;\n"
    "• работы веб-прототипа, тарифов, рекомендаций и облачной БД Supabase.\n\n"
    "Сторонний программный код (Python-скрипты и т.д.) и посторонние темы я не выполняю."
)

_BANNED_OFF_TOPIC_PATTERNS = [
    re.compile(
        r"(скинь|напиши|сгенерируй|сделай|создай|дай|покажи).{0,50}"
        r"(код|скрипт|программ|python|питон|javascript|java|c\+\+|html|css|рецепт|стих|эссе|сочинен|перевод|анекдот|сказк)",
        re.IGNORECASE,
    ),
    re.compile(
        r"(как писать|написать|разработать|код для|скрипт для).{0,40}(python|питон|скрипт|код|телеграм|telegram|бот|игру|сайт с нуля|приложение с нуля)",
        re.IGNORECASE,
    ),
    re.compile(
        r"(python-скрипт|python скрипт|на python|на питоне|исходный код|пришли код)",
        re.IGNORECASE,
    ),
    re.compile(
        r"(погода в |курс доллара|биткоин|кто выиграл|футбол|рецепт|приготовить|анекдот|пошути|переведи на английский|реши интеграл|гороскоп|кто президент|столица |фильм|сериал|музык)",
        re.IGNORECASE,
    ),
]

_DOMAIN_KEYWORDS = (
    "энерг", "квт", "ватт", "вт", "тенге", "тг", "эконом", "сэконом", "сыканом", "тариф", "мощност", "нагрузк", "деньг", "денег",
    "потер", "перерасход", "холост", "кабинет", "аудитор", "корпус", "этаж", "кампус", "класс",
    "201", "202", "204", "301", "302", "305", "б-101", "б-203", "б-206", "б-304", "в-105", "в-208", "в-310",
    "пк", "компьютер", "монитор", "свет", "освещен",
    "окн", "двер", "температур", "климат", "теплопотер", "градус", "датчик", "esp32", "sct-013",
    "bh1750", "ds18b20", "mc-38", "геркон", "реле", "контроллер", "телеметр", "s0_offline",
    "s1_occupied", "s2_idle", "s3_excess", "offline", "обрыв", "связ", "nfr-2", "xai", "gbr",
    "ridge", "mae", "rmse", "r2", "прогноз", "модел", "формул", "метод", "рекомендац", "тревог",
    "обход", "лаборант", "энергетик", "админ", "supabase", "база данных", "таблиц", "3d", "3д",
    "привет", "здравствуй", "помощ", "что ты умеешь", "сымитир", "проверь", "выключ", "включ",
)

_FOLLOWUP_RE = re.compile(
    r"(какие именно|подробнее|поподробнее|а почему|почему так|как именно|расскажи больше|уточни|объясни|"
    r"перечисли|назови|дальше|ещё|еще|продолж|и что|что ещё|что еще|а если|а сколько|а где|а в |"
    r"за год|за месяц|за сутки|за неделю|покажи их|список|все ли|откуда|зачем|пример|сравни)",
    re.IGNORECASE,
)


def is_follow_up_request(user_text: str) -> bool:
    q = (user_text or "").strip().lower()
    if not q:
        return False
    if _FOLLOWUP_RE.search(q):
        return True
    words = [w for w in re.sub(r"[?!.,:;—–-]+", " ", q).split() if w]
    return 0 < len(words) <= 5


def is_off_topic_request(user_text: str, has_history: bool = False) -> bool:
    """Строгий доменный фильтр с поддержкой уточняющих вопросов в рамках активного диалога."""
    q = (user_text or "").strip().lower()
    if not q:
        return False
    if any(rx.search(q) for rx in _BANNED_OFF_TOPIC_PATTERNS):
        return True
    if any(kw in q for kw in _DOMAIN_KEYWORDS):
        return False
    if has_history and is_follow_up_request(q):
        return False
    return True


def _format_telegram_html(text: str) -> str:
    """Безопасно экранирует HTML и превращает **жирный** Markdown в <b>жирный</b>."""
    safe = html.escape(str(text or ""))
    return re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", safe)


DEFAULT_ROOM_TOTAL_PCS = {
    "201": 12,
    "202": 12,
    "204": 12,
    "301": 16,
    "302": 8,
    "305": 12,
    "Б-101": 12,
    "Б-203": 12,
    "Б-206": 8,
    "Б-304": 12,
    "В-105": 16,
    "В-208": 12,
    "В-310": 8,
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
    """Формирует полную сводку всех 3 корпусов (А, Б, В), 5 датчиков, тарифов и экономии для промпта Gemini."""
    if not state_data or not isinstance(state_data, dict):
        return "Живой срез БД временно недоступен."

    rooms = state_data.get("rooms", [])
    settings = state_data.get("settings", {})
    recs = state_data.get("recommendations", [])
    model_info = state_data.get("model_info", {})
    tariff = float(settings.get("tariffKzt", 32.5))

    total_kw = sum(float(r.get("power_kw") or 0.0) for r in rooms if r.get("online"))
    total_sav4h_kwh = sum(float(r.get("saving_kwh_4h") or 0.0) for r in rooms if r.get("online"))
    total_sav4h_kzt = sum(float(r.get("saving_kzt_4h") or 0.0) for r in rooms if r.get("online"))
    total_month_kzt = total_sav4h_kzt * 22.0
    base_year_kzt = 2295.0 * tariff

    lines = [
        f"Тариф: {tariff:.2f} ₸/(кВт·ч); ПК={settings.get('pcWatts', 150)} Вт; "
        f"Свет={settings.get('lightWatts', 120)} Вт; Норма T=[{settings.get('minTemp', 18.0)}..{settings.get('maxTemp', 26.0)}] °C.",
        f"Активная ИИ-модель: {model_info.get('version_tag', 'v1.2-gbr')} ({model_info.get('algorithm_type', 'GBR')}, MAE=0.0413 кВт, R²=0.9580 против Ridge R²=0.9300).",
        "АППАРАТНЫЕ УЗЛЫ И 5 ДАТЧИКОВ КАБИНЕТА:",
        "1) ESP32-WROOM-32 (фактор x7, Wi-Fi 2.4 ГГц) — центральный контроллер опроса каждые 5 с; при обрыве включает S0_OFFLINE (экономия 0 ₸ по NFR-2).",
        "2) SCT-013-030 (фактор x1, АЦП 0–30 А) — трансформатор тока на линии ПК.",
        "3) Реле + BH1750 (фактор x2, I²C + GPIO) — контроль освещения и люксметр.",
        "4) DS18B20 (фактор x5, 1-Wire) — цифровой датчик температуры воздуха.",
        "5) Магнитоконтактные герконы MC-38 (фактор x6, GPIO) — датчики открытия окон и входной двери.",
        f"ВСЕГО ПО КАМПУСУ (3 корпуса А/Б/В, {len(rooms)} каб.): нагрузка={total_kw:.2f} кВт, "
        f"экономия за 4ч={total_sav4h_kwh:.2f} кВт·ч ({total_sav4h_kzt:.0f} ₸), за месяц (22 уч. дня)≈{total_month_kzt:.0f} ₸.",
        f"Базовый годовой сценарий диплома (6 каб. корп. А, 72 ПК, 250 дн., 3 ч/сут): 2 295 кВт·ч/год = {base_year_kzt:.0f} ₸/год (чистый эффект {base_year_kzt - 9000:.0f} ₸/год, окупаемость 1,6 г. при тарифе 32,5 ₸).",
        "Состояние аудиторий по корпусам:",
    ]
    for b_code, b_label in (("A", "Корпус А"), ("B", "Корпус Б"), ("C", "Корпус В")):
        b_rooms = [r for r in rooms if str(r.get("building") or "A") == b_code]
        if not b_rooms:
            continue
        b_kw = sum(float(r.get("power_kw") or 0.0) for r in b_rooms if r.get("online"))
        b_kzt4 = sum(float(r.get("saving_kzt_4h") or 0.0) for r in b_rooms if r.get("online"))
        lines.append(f"=== {b_label} ({len(b_rooms)} каб., нагрузка {b_kw:.2f} кВт, экономия 4ч={b_kzt4:.0f} ₸, мес≈{b_kzt4 * 22:.0f} ₸) ===")
        for r in b_rooms:
            lines.append(
                f"- Каб. {r.get('id')} ({r.get('floor', 2)} эт., {r.get('name')}): статус={r.get('state_class')}, "
                f"связь={'ONLINE' if r.get('online') else 'OFFLINE'}, "
                f"занят={'да' if r.get('occupied') else 'нет'}, "
                f"ПК={r.get('pcs')}/{r.get('total')}, свет={'вкл' if r.get('light') else 'выкл'}, "
                f"окна={r.get('windows')}, T={r.get('temp')}°C, P={r.get('power_kw')} кВт, "
                f"экономия_4ч={r.get('saving_kwh_4h')} кВт·ч ({r.get('saving_kzt_4h')} ₸), мес≈{float(r.get('saving_kzt_4h') or 0.0) * 22:.0f} ₸."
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

    raw_room = str(src.get("room_id") or "").strip().upper()
    room_digits = re.search(r"(Б-101|Б-203|Б-206|Б-304|В-105|В-208|В-310|201|202|204|301|302|305)", raw_room)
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
        self._history: Dict[int, list[Tuple[str, str]]] = {}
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
            "В кампусе 3 корпуса и 13 аудиторий:\n"
            "• Корпус А (6 каб. в Supabase): '201' (12 ПК), '202' (12 ПК), '204' (12 ПК), '301' (16 ПК), '302' (8 ПК), '305' (12 ПК).\n"
            "• Корпус Б (4 каб.): 'Б-101' (12 ПК), 'Б-203' (12 ПК), 'Б-206' (8 ПК), 'Б-304' (12 ПК).\n"
            "• Корпус В (3 каб.): 'В-105' (16 ПК), 'В-208' (12 ПК), 'В-310' (8 ПК).\n"
            "Правила классификации намерения пользователя (поле intent):\n"
            "1) 'evaluate' — пользователь словами описывает гипотетическую или расчётную ситуацию "
            "в конкретном кабинете и спрашивает, сколько теряется энергии/денег или какой будет статус.\n"
            "2) 'telemetry_update' — пользователь явно просит сымитировать, переключить, включить, выключить, "
            "открыть/закрыть окно или обновить датчики в конкретном кабинете.\n"
            "3) 'qa' — пользователь задаёт аналитический, обзорный, уточняющий или теоретический вопрос "
            "(например: 'Какие датчики стоят?', 'Какие именно?', 'Сколько сэкономили за месяц по всем корпусам?', 'Какие кабинеты в корпусе Б?').\n\n"
            "Для 'evaluate' и 'telemetry_update' извлеки упомянутые параметры кабинета "
            "(room_id, online, occupied, computers_on, total_pcs, light_on, windows_open, door_open, temp_c); "
            "если какой-то параметр не назван в тексте пользователя, обязательно оставь для него null!\n"
            "Для 'qa' сформируй точный, живой и структурированный ответ на русском языке в поле qa_answer "
            "(учитывай историю предыдущих реплик диалога! Если спрашивают про датчики — сразу перечисли все 5 датчиков и их роли; "
            "используй точные цифры из среза БД ниже, без Markdown-таблиц).\n"
            "СТРОГОЕ ПРАВИЛО ГРАНИЦ: ты отвечаешь ИСКЛЮЧИТЕЛЬНО по теме ИИС «ЭнергоКампус» (мониторинг аудиторий, "
            "корпуса/этажи, датчики ESP32/SCT-013/BH1750/DS18B20/MC-38, формулы и расчёт экономии, тарифы, XAI, GBR, Supabase). "
            "Если пользователь просит написать сторонний программный код (например, Python-скрипт для Telegram-бота), "
            "решить постороннюю задачу или задаёт вопрос не по проекту — вежливо откажи: "
            "'Извините, это не входит в мои задачи. Я отвечаю только по системе энергомониторинга ЭнергоКампус.'\n"
            "Помни: в кабинете с обрывом связи (S0_OFFLINE, is_online=false) расчёт экономии намеренно "
            "блокируется (равен 0) по требованию NFR-2.\n\n"
            f"АКТУАЛЬНЫЙ ЖИВОЙ СРЕЗ БАЗЫ ДАННЫХ ЭС:\n{live_summary}"
        )

    def _format_input_with_history(self, user_text: str, user_id: int) -> str:
        turns = self._history.get(user_id, [])[-6:]
        if not turns:
            return user_text
        hist_lines = ["ПРЕДЫДУЩИЙ КОНТЕКСТ ДИАЛОГА (учитывай при уточняющих вопросах):"]
        for u_q, b_a in turns:
            hist_lines.append(f"Пользователь: {u_q}")
            hist_lines.append(f"Ассистент: {b_a[:320]}")
        hist_lines.append(f"\nТЕКУЩИЙ ЗАПРОС ПОЛЬЗОВАТЕЛЯ:\n{user_text}")
        return "\n".join(hist_lines)

    def _remember(self, user_id: int, user_text: str, short_reply: str) -> None:
        if user_id is None:
            return
        turns = self._history.setdefault(user_id, [])
        turns.append((user_text[:300], short_reply[:500]))
        if len(turns) > 10:
            self._history[user_id] = turns[-10:]

    async def process_user_message(self, user_text: str, user_id: int = 0) -> str:
        """
        Обрабатывает любое свободное текстовое сообщение пользователя с памятью диалога:
        1) Подгружает актуальный срез всех 3 корпусов (А, Б, В).
        2) Вызывает Gemini API (Interactions API + резерв generate_content).
        3) При intent in ('evaluate', 'telemetry_update') вызывает ЭС и выводит JSON + XAI.
        4) При intent == 'qa' возвращает аналитический ответ с учётом прошлых реплик.
        """
        has_hist = bool(self._history.get(user_id))
        if is_off_topic_request(user_text, has_history=has_hist):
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
                "Добавьте ключ Google Gemini API в <code>.env</code> "
                "(переменная <code>GEMINI_API_KEY=...</code>) для работы ИИ-модуля.\n"
                "Пока вы можете полноценно пользоваться всеми кнопками экспертной системы в меню внизу 👇"
            )

        live_summary = build_live_context_summary(state_data)
        sys_instruction = self._build_system_instruction(live_summary)
        prompt_with_history = self._format_input_with_history(user_text, user_id)

        candidate_models = [self.settings.gemini_model]
        for fallback_m in ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite"):
            if fallback_m not in candidate_models:
                candidate_models.append(fallback_m)

        router_data: Optional[Dict[str, Any]] = None
        used_model = self.settings.gemini_model
        last_gemini_exc: Optional[Exception] = None

        for m_name in candidate_models:
            try:
                interaction = await self._genai_client.aio.interactions.create(
                    model=m_name,
                    input=prompt_with_history,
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
                # Резервный вызов через стандартный models.generate_content
                models_api = getattr(getattr(self._genai_client, "aio", None), "models", None)
                if models_api is not None:
                    try:
                        from google.genai import types as genai_types
                        resp = await models_api.generate_content(
                            model=m_name,
                            contents=prompt_with_history,
                            config=genai_types.GenerateContentConfig(
                                system_instruction=sys_instruction,
                                response_mime_type="application/json",
                                response_schema=ROUTER_JSON_SCHEMA,
                                temperature=0.2,
                                max_output_tokens=700,
                            ),
                        )
                        router_data = parse_gemini_router_json(getattr(resp, "text", "") or "")
                        used_model = m_name
                        break
                    except Exception as fallback_exc:
                        last_gemini_exc = fallback_exc
                continue

        if router_data is None:
            err_short = html.escape(str(last_gemini_exc)[:220])
            return (
                "⚠️ <b>Сервис Google Gemini API временно вернул ошибку связи или лимита:</b>\n"
                f"<code>{err_short}</code>\n\n"
                "Вы можете продолжать работу с экспертной системой через кнопки меню внизу 👇"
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

            self._remember(
                user_id,
                user_text,
                f"Каб. {es_payload['room_id']}: статус {eval_res.get('state_class')}, экономия 4ч={eval_res.get('saving_potential_kzt_4h', 0)} ₸",
            )
            return format_nl_to_es_response(intent=intent, es_payload=es_payload, eval_res=eval_res)

        # Режим 2: Аналитический / справочный ответ (qa)
        qa_text = str(router_data.get("qa_answer") or "").strip()
        if not qa_text:
            qa_text = "Не удалось сформировать текстовый ответ. Попробуйте переформулировать вопрос."

        self._remember(user_id, user_text, qa_text)
        safe_qa = _format_telegram_html(qa_text)
        header = f"🤖 <b>Аналитический ответ ИИ ({html.escape(used_model)} + живые данные ЭС):</b>\n\n"
        if backend_warning:
            header += "<i>(Примечание: облачная БД временно недоступна, ответ дан без живого среза)</i>\n\n"
        return header + safe_qa
