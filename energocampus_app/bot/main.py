# -*- coding: utf-8 -*-
"""
Главный модуль Telegram-бота ИИС «ЭнергоКампус» (aiogram 3 + Google Gemini API).
Работает с облачной БД Supabase (PostgreSQL 16, 14 таблиц) — той же, что и веб-приложение.
"""
import asyncio
import html
import logging
import sys
from typing import Any, Dict, List, Optional

from aiogram import Bot, Dispatcher, F, Router
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.filters import Command, CommandStart
from aiogram.types import (
    CallbackQuery,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    KeyboardButton,
    Message,
    ReplyKeyboardMarkup,
)

from .config import BotSettings, load_bot_settings
from .es_client import BackendAPIError, BackendUnavailableError, EnergoCampusESClient
from .gemini_bridge import STATE_LABELS_RU, GeminiESBridge, format_nl_to_es_response

BTN_OVERVIEW = "📊 Обзор кампуса"
BTN_BUILDINGS = "🏢 Корпуса (А · Б · В)"
BTN_ROOMS = "🏫 Кабинеты"
BTN_ALERTS = "⚠️ Тревоги и рекомендации"
BTN_SIMULATOR = "🎛 Симулятор датчиков"
BTN_ABOUT = "ℹ️ О программе и тарифах"
BTN_AI_EXAMPLES = "🤖 Примеры вопросов ИИ"

BUILDING_LABELS = {
    "ALL": "Все корпуса СКУ (А, Б, В)",
    "A": "Учебный корпус А (Supabase Live)",
    "B": "Учебный корпус Б",
    "C": "Учебный корпус В",
}

DEMO_PROMPTS: Dict[str, str] = {
    "1": "Сколько мы сэкономили за месяц по всем корпусам?",
    "2": "Какие датчики у нас стоят в кабинетах и как рассчитывается экономия?",
    "3": "В 204 кабинете пары нет, включено 6 ПК и свет, температура 23.5 — сколько мы теряем?",
    "4": "Сколько кабинетов в Б корпусе и какие из них проблемные?",
}

SCENARIO_CATALOG: List[tuple[str, str]] = [
    ("pcs_204_on", "⚡ Каб. 204: Включить 12 ПК и свет (S3_EXCESS)"),
    ("pcs_204_off", "✅ Каб. 204: Выключить ПК и свет (Норма)"),
    ("window_302_open", "❄️ Каб. 302: Открыть окно, 15.5 °C (Климат)"),
    ("window_302_close", "🌡 Каб. 302: Закрыть окно, 21.5 °C (Норма)"),
    ("controller_305_offline", "📡 Каб. 305: Обрыв связи ESP32 (OFFLINE)"),
    ("controller_305_online", "📶 Каб. 305: Восстановить связь (ONLINE)"),
    ("seed_reset", "🔄 Сбросить БД к исходному Seed"),
]


def build_main_reply_keyboard() -> ReplyKeyboardMarkup:
    """Формирует постоянную Reply-клавиатуру экспертной системы внизу экрана."""
    return ReplyKeyboardMarkup(
        keyboard=[
            [KeyboardButton(text=BTN_OVERVIEW), KeyboardButton(text=BTN_BUILDINGS)],
            [KeyboardButton(text=BTN_ROOMS), KeyboardButton(text=BTN_ALERTS)],
            [KeyboardButton(text=BTN_SIMULATOR), KeyboardButton(text=BTN_ABOUT)],
            [KeyboardButton(text=BTN_AI_EXAMPLES)],
        ],
        resize_keyboard=True,
        input_field_placeholder="Спросите ИИ по корпусам, датчикам, тарифам или экономии...",
    )


def build_buildings_keyboard(active_b: str = "ALL") -> InlineKeyboardMarkup:
    def _lbl(code: str, txt: str) -> str:
        return f"✅ {txt}" if active_b == code else txt

    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(text=_lbl("A", "🏛 Корпус А (6 каб.)"), callback_data="b_set:A"),
                InlineKeyboardButton(text=_lbl("B", "🏛 Корпус Б (4 каб.)"), callback_data="b_set:B"),
            ],
            [
                InlineKeyboardButton(text=_lbl("C", "🏛 Корпус В (3 каб.)"), callback_data="b_set:C"),
                InlineKeyboardButton(text=_lbl("ALL", "🌐 Все корпуса (13)"), callback_data="b_set:ALL"),
            ],
        ]
    )


def build_rooms_inline_keyboard(
    rooms: List[Dict[str, Any]],
    active_b: str = "ALL",
    active_floor: str = "ALL",
) -> InlineKeyboardMarkup:
    """Формирует фильтры по корпусам/этажам и сетку кнопок аудиторий."""
    rows: List[List[InlineKeyboardButton]] = [
        [
            InlineKeyboardButton(text=("✅ А" if active_b == "A" else "Корп. А"), callback_data="rf:A:ALL"),
            InlineKeyboardButton(text=("✅ Б" if active_b == "B" else "Корп. Б"), callback_data="rf:B:ALL"),
            InlineKeyboardButton(text=("✅ В" if active_b == "C" else "Корп. В"), callback_data="rf:C:ALL"),
            InlineKeyboardButton(text=("✅ Все" if active_b == "ALL" else "Все"), callback_data="rf:ALL:ALL"),
        ],
        [
            InlineKeyboardButton(text=("✅ Все эт." if active_floor == "ALL" else "Все эт."), callback_data=f"rf:{active_b}:ALL"),
            InlineKeyboardButton(text=("✅ 1 эт." if active_floor == "1" else "1 эт."), callback_data=f"rf:{active_b}:1"),
            InlineKeyboardButton(text=("✅ 2 эт." if active_floor == "2" else "2 эт."), callback_data=f"rf:{active_b}:2"),
            InlineKeyboardButton(text=("✅ 3 эт." if active_floor == "3" else "3 эт."), callback_data=f"rf:{active_b}:3"),
        ],
    ]
    filtered = [
        r for r in rooms
        if (active_b == "ALL" or str(r.get("building") or "A") == active_b)
        and (active_floor == "ALL" or str(r.get("floor", "")) == active_floor)
    ]
    current_row: List[InlineKeyboardButton] = []
    icon_map = {
        "S1_OCCUPIED": "🟢",
        "S2_IDLE": "🟢",
        "S3_EXCESS": "🟠",
        "S0_OFFLINE": "⚪",
    }
    for r in filtered:
        rid = str(r.get("id", ""))
        st = str(r.get("state_class", "S2_IDLE"))
        icon = icon_map.get(st, "🔹")
        current_row.append(
            InlineKeyboardButton(
                text=f"{icon} Каб. {rid} ({r.get('pcs', 0)}/{r.get('total', 12)} ПК)",
                callback_data=f"room_view:{rid}",
            )
        )
        if len(current_row) == 2:
            rows.append(current_row)
            current_row = []
    if current_row:
        rows.append(current_row)
    return InlineKeyboardMarkup(inline_keyboard=rows)


def build_single_room_keyboard(room_id: str) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(text="💡 Свет вкл/выкл", callback_data=f"room_act:{room_id}:light"),
                InlineKeyboardButton(text="💻 Выкл все ПК", callback_data=f"room_act:{room_id}:pcs_off"),
                InlineKeyboardButton(text="➕ +2 ПК", callback_data=f"room_act:{room_id}:pcs_add2"),
            ],
            [
                InlineKeyboardButton(text="🪟 Окно откр/закр", callback_data=f"room_act:{room_id}:window"),
                InlineKeyboardButton(text="📡 Связь ON/OFF", callback_data=f"room_act:{room_id}:online"),
            ],
            [
                InlineKeyboardButton(
                    text="🔄 Переоценить через ИИ-ядро (EnergoAIEngine)",
                    callback_data=f"room_eval:{room_id}",
                )
            ],
            [
                InlineKeyboardButton(
                    text="⬅️ Ко всем кабинетам",
                    callback_data="rooms_back",
                )
            ],
        ]
    )


def build_recommendation_keyboard(rec_id: int, current_status: str) -> InlineKeyboardMarkup:
    buttons: List[List[InlineKeyboardButton]] = [
        [
            InlineKeyboardButton(
                text="✅ Выключить и подтвердить",
                callback_data=f"rec_act:{rec_id}:completed",
            )
        ]
    ]
    if current_status == "new":
        buttons.append(
            [
                InlineKeyboardButton(
                    text="🛠 Принять в работу",
                    callback_data=f"rec_act:{rec_id}:accepted",
                ),
                InlineKeyboardButton(
                    text="❌ Отклонить",
                    callback_data=f"rec_act:{rec_id}:rejected",
                ),
            ]
        )
    else:
        buttons.append(
            [
                InlineKeyboardButton(
                    text="❌ Отклонить",
                    callback_data=f"rec_act:{rec_id}:rejected",
                )
            ]
        )
    return InlineKeyboardMarkup(inline_keyboard=buttons)


def build_simulator_keyboard() -> InlineKeyboardMarkup:
    rows = [
        [InlineKeyboardButton(text=label, callback_data=f"sim:{sc_code}")]
        for sc_code, label in SCENARIO_CATALOG
    ]
    return InlineKeyboardMarkup(inline_keyboard=rows)


def build_ai_examples_keyboard() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(
                    text="1️⃣ Экономия за месяц по всем корпусам (А, Б, В)",
                    callback_data="ai_demo:1",
                )
            ],
            [
                InlineKeyboardButton(
                    text="2️⃣ Какие 5 датчиков стоят и формулы расчёта",
                    callback_data="ai_demo:2",
                )
            ],
            [
                InlineKeyboardButton(
                    text="3️⃣ Расчёт потерь в каб. 204 (NL → JSON → ЭС)",
                    callback_data="ai_demo:3",
                )
            ],
            [
                InlineKeyboardButton(
                    text="4️⃣ Кабинеты и перерасход в корпусе Б",
                    callback_data="ai_demo:4",
                )
            ],
        ]
    )


def format_campus_overview(state_data: Dict[str, Any], building_code: str = "ALL") -> str:
    all_rooms = state_data.get("rooms", [])
    rooms = all_rooms if building_code == "ALL" else [r for r in all_rooms if str(r.get("building") or "A") == building_code]
    settings = state_data.get("settings", {})
    recs = state_data.get("recommendations", [])
    model_info = state_data.get("model_info", {})
    tariff = float(settings.get("tariffKzt", 32.5))

    total_power_kw = sum(float(r.get("power_kw", 0.0)) for r in rooms if r.get("online"))
    total_pcs_on = sum(int(r.get("pcs", 0)) for r in rooms if r.get("online"))
    total_pcs_cap = sum(int(r.get("total", 0)) for r in rooms)
    online_cnt = sum(1 for r in rooms if r.get("online"))
    sav_1h = sum(float(r.get("saving_kwh_1h", 0.0)) for r in rooms)
    sav_4h = sum(float(r.get("saving_kwh_4h", 0.0)) for r in rooms)
    sav_kzt = sum(float(r.get("saving_kzt_4h", 0.0)) for r in rooms)
    sav_month_kzt = sav_kzt * 22.0

    excess_rooms = [r["id"] for r in rooms if r.get("state_class") == "S3_EXCESS"]
    offline_rooms = [r["id"] for r in rooms if not r.get("online") or r.get("state_class") == "S0_OFFLINE"]
    active_recs = [rc for rc in recs if rc.get("status") in ("new", "accepted")]
    b_title = BUILDING_LABELS.get(building_code, "Все корпуса СКУ")

    lines = [
        f"📊 <b>Сводка: {html.escape(b_title)}</b>",
        "",
        f"🔌 <b>Суммарная мощность:</b> <code>{total_power_kw:.2f} кВт</code>",
        f"💻 <b>Активные ПК:</b> <code>{total_pcs_on} из {total_pcs_cap}</code>",
        f"📡 <b>Контроллеры ESP32 на связи:</b> <code>{online_cnt} из {len(rooms)}</code>",
        f"💵 <b>Действующий тариф:</b> <code>{tariff:.2f} ₸/(кВт·ч)</code>",
        "",
        "💰 <b>Потенциал экономии электроэнергии:</b>",
        f"• За 1 час: <b>{sav_1h:.2f} кВт·ч/ч</b>",
        f"• За 4 часа: <b>{sav_4h:.2f} кВт·ч</b> (<b>{sav_kzt:.0f} ₸</b>)",
        f"• За месяц (22 уч. дня): <b>≈ {sav_month_kzt:,.0f} ₸</b>".replace(",", " "),
        "",
        f"🟠 <b>Перерасход (S3_EXCESS):</b> {', '.join('каб. ' + x for x in excess_rooms) if excess_rooms else 'нет'}",
        f"⚪ <b>Нет связи (S0_OFFLINE):</b> {', '.join('каб. ' + x for x in offline_rooms) if offline_rooms else 'нет'}",
        f"⚠️ <b>Активных рекомендаций (Supabase):</b> <code>{len(active_recs)}</code>",
        f"🧠 <b>Модель ИИ:</b> <code>{html.escape(str(model_info.get('version_tag', 'v1.2-gbr')))}</code>",
    ]
    return "\n".join(lines)


def format_buildings_summary(state_data: Dict[str, Any], active_b: str = "ALL") -> str:
    rooms = state_data.get("rooms", [])
    tariff = float((state_data.get("settings") or {}).get("tariffKzt", 32.5))
    lines = [
        "🏢 <b>Учебные корпуса кампуса СКУ им. М. Козыбаева</b>",
        f"Активный фильтр: <b>{html.escape(BUILDING_LABELS.get(active_b, 'Все корпуса'))}</b>\n",
    ]
    for code, label in (("A", "Корпус А (Supabase Live)"), ("B", "Корпус Б"), ("C", "Корпус В")):
        b_rooms = [r for r in rooms if str(r.get("building") or "A") == code]
        kw = sum(float(r.get("power_kw") or 0.0) for r in b_rooms if r.get("online"))
        pcs = sum(int(r.get("pcs") or 0) for r in b_rooms if r.get("online"))
        cap = sum(int(r.get("total") or 0) for r in b_rooms)
        kzt4 = sum(float(r.get("saving_kzt_4h") or 0.0) for r in b_rooms if r.get("online"))
        mark = "✅ " if active_b == code else "🏛 "
        lines.append(
            f"{mark}<b>{label}</b> — {len(b_rooms)} каб., {pcs}/{cap} ПК, {kw:.2f} кВт\n"
            f"   ↳ Экономия: <b>{kzt4:.0f} ₸</b> за 4 ч · <b>≈ {kzt4 * 22:,.0f} ₸/мес</b>".replace(",", " ")
        )
    tot_kzt4 = sum(float(r.get("saving_kzt_4h") or 0.0) for r in rooms if r.get("online"))
    lines.append(
        f"\n🌐 <b>ИТОГО (все 3 корпуса, {len(rooms)} каб., тариф {tariff:.2f} ₸):</b>\n"
        f"• За 4 ч: <b>{tot_kzt4:.0f} ₸</b> | За месяц (22 дня): <b>≈ {tot_kzt4 * 22:,.0f} ₸</b>".replace(",", " ")
    )
    lines.append("\nВыберите корпус ниже, чтобы отфильтровать обзор и кабинеты 👇")
    return "\n".join(lines)


def format_about_and_tariffs(state_data: Dict[str, Any]) -> str:
    s = state_data.get("settings") or {}
    tariff = float(s.get("tariffKzt", 32.5))
    pc_w = int(s.get("pcWatts", 150))
    light_w = int(s.get("lightWatts", 120))
    min_t = float(s.get("minTemp", 18.0))
    max_t = float(s.get("maxTemp", 26.0))
    capex, opex = 104000.0, 9000.0

    def _sc(name: str, kwh: float) -> str:
        gross = kwh * tariff
        net = gross - opex
        pb = f"{capex / net:.1f} г." if net > 0 else "—"
        return f"• <b>{name}:</b> {kwh:,.1f} кВт·ч → <b>{gross:,.0f} ₸/год</b> (чист. {net:,.0f} ₸, окуп. {pb})".replace(",", " ")

    return "\n".join([
        "ℹ️ <b>О программе «ЭнергоКампус» · Формулы и тарифы</b>",
        "Дипломный проект ИИС мониторинга энергопотребления (СКУ им. М. Козыбаева, 6B06106). "
        "Сайт и бот работают с единой облачной БД <b>Supabase PostgreSQL 16 (14 таблиц)</b>.\n",
        "📐 <b>Пошаговые формулы расчёта экономии:</b>",
        f"1️⃣ <code>P_факт = (N_ПК · {pc_w} Вт + L_свет · {light_w} Вт) / 1000</code> [кВт]",
        "2️⃣ <code>ΔP = max(0, P_факт − f_ML(X))</code> · Rules + GBR v1.2 (MAE=0,0413 кВт, R²=0,9580). При <code>S0_OFFLINE</code> → <code>ΔP = 0</code> (NFR-2).",
        f"3️⃣ <code>ΔW(t) = ΔP · t</code> [кВт·ч] | <code>ΔC(t) = ΔW(t) · {tariff:.2f} ₸</code>\n",
        "💵 <b>Действующие тарифы и уставки (Supabase Live):</b>",
        f"• Тариф электроэнергии: <b>{tariff:.2f} ₸/кВт·ч</b> (редактируется Энергетиком/Админом на сайте)",
        f"• 1 ПК = <b>{pc_w} Вт</b> | Линия света = <b>{light_w} Вт</b> | Норма T = <b>{min_t:.0f}–{max_t:.0f} °C</b>",
        "• Горизонты: 4 ч (простой после пар), 22 уч. дня/мес, 250 уч. дней/год\n",
        "📈 <b>3 сценария годовой экономии (6 каб., 72 ПК, бюджет 104 000 ₸):</b>",
        _sc("Консервативный (1,5 ч/сут)", 1147.5),
        _sc("Базовый (3,0 ч/сут)", 2295.0),
        _sc("Оптимистичный (4,0 ч/сут)", 3825.0),
        "\n🔌 <b>5 аппаратных датчиков кабинета:</b>",
        "• <code>ESP32-WROOM-32</code> (x7) — Wi-Fi контроллер опроса (5 с)",
        "• <code>SCT-013-030</code> (x1) — датчик тока линии ПК",
        "• <code>Реле + BH1750</code> (x2) — контроль света и освещённости",
        "• <code>DS18B20</code> (x5) — цифровой термодатчик (1-Wire)",
        "• <code>Герконы MC-38</code> (x6) — открытие окон и двери",
        "\n⚠️ <i>Данные демонстрационные (синтетическая телеметрия), решения подтверждаются человеком (шаг BP-11).</i>",
    ])


def format_room_card(room: Dict[str, Any], recs: List[Dict[str, Any]]) -> str:
    rid = str(room.get("id", ""))
    st_cls = str(room.get("state_class", "S2_IDLE"))
    st_label = STATE_LABELS_RU.get(st_cls, st_cls)
    online = bool(room.get("online", True))

    room_recs = [
        rc for rc in recs
        if str(rc.get("room_id")) == rid and rc.get("status") in ("new", "accepted")
    ]

    lines = [
        f"🏫 <b>Кабинет № {html.escape(rid)} — {html.escape(str(room.get('name', '')))}</b> ({room.get('floor', 2)} этаж)",
        f"📌 <b>Статус:</b> {st_label}",
        "",
        "🎛 <b>Показания датчиков:</b>",
        f"• Связь контроллера ESP32: <b>{'🟢 ONLINE' if online else '⚪ OFFLINE'}</b>",
        f"• Занятие по расписанию: <b>{'👨‍🏫 Идёт пара' if room.get('occupied') else '🆓 Свободен'}</b>",
        f"• Рабочие станции ПК: <b>{room.get('pcs', 0)} из {room.get('total', 12)} шт.</b>",
        f"• Освещение: <b>{'💡 Включено' if room.get('light') else '🌑 Выключено'}</b>",
        f"• Температура воздуха: <b>{float(room.get('temp', 22.0)):.1f} °C</b>",
        f"• Открытые окна / дверь: <b>окон: {room.get('windows', 0)}, дверь: {'открыта' if room.get('door') else 'закрыта'}</b>",
        "",
        "⚡ <b>Энергоаналитика ИИ:</b>",
        f"• Текущая мощность: <b>{float(room.get('power_kw', 0.0)):.2f} кВт</b>" if online else "• Текущая мощность: <b>неизвестно (NFR-2)</b>",
        f"• Прогноз базовой нормы f_ML: <b>{float(room.get('baseline_forecast_kw', 0.0)):.2f} кВт</b>",
        f"• Экономия: <b>{float(room.get('saving_kwh_1h', 0.0)):.2f} кВт·ч/ч</b> | за 4 ч: <b>{float(room.get('saving_kwh_4h', 0.0)):.2f} кВт·ч ({float(room.get('saving_kzt_4h', 0.0)):.2f} тг)</b>",
    ]

    if room_recs:
        lines.append("\n🔍 <b>Активные объяснения XAI и рекомендации:</b>")
        for rc in room_recs[:2]:
            lines.append(f"• <b>{html.escape(str(rc.get('title', '')))}:</b> {html.escape(str(rc.get('explanation_text', '')))}")
            for xf in rc.get("xai_factors", []):
                lines.append(
                    f"   ↳ {html.escape(str(xf.get('factor', '')))}: {html.escape(str(xf.get('value', '')))} "
                    f"({xf.get('impact_kw', 0.0)} кВт / {xf.get('share_pct', 0.0)}%)"
                )
            lines.append(f"  🛠 <i>{html.escape(str(rc.get('action_text', '')))}</i>")

    return "\n".join(lines)


def create_bot_router(es_client: EnergoCampusESClient, gemini_bridge: GeminiESBridge) -> Router:
    router = Router()

    WEB_APP_URL = "https://ahmetzanovr082-lang.github.io/smart-room/energocampus_app/"
    BOT_PASSWORDS = {
        "lab2026": "Лаборант",
        "energo2026": "Главный энергетик",
        "admin2026": "Системный администратор",
    }
    authorized_users: Dict[int, str] = {}
    user_building: Dict[int, str] = {}
    user_floor: Dict[int, str] = {}

    def _is_authed(user_id: Optional[int]) -> bool:
        return bool(user_id and user_id in authorized_users)

    async def _require_auth_message(message: Message) -> bool:
        uid = message.from_user.id if message.from_user else None
        if _is_authed(uid):
            return True
        txt = (message.text or "").strip()
        if txt in BOT_PASSWORDS:
            role_title = BOT_PASSWORDS[txt]
            if uid:
                authorized_users[uid] = role_title
            await message.answer(
                f"🔓 <b>Доступ разрешён!</b>\n"
                f"Активная роль: <b>{html.escape(role_title)}</b>\n"
                f"🌐 Веб-панель 3D: {WEB_APP_URL}\n\n"
                f"Выберите раздел в меню ниже или задайте вопрос по энергомониторингу 👇",
                reply_markup=build_main_reply_keyboard(),
            )
            return False
        await message.answer(
            "🔒 <b>Вход в ИИС «ЭнергоКампус» защищён паролем (включая роль лаборанта).</b>\n\n"
            "Отправьте пароль вашей роли в этот чат, чтобы открыть управление аудиториями и ИИ-модулем.\n"
            f"🌐 Перейти на веб-сайт по ссылке: {WEB_APP_URL}"
        )
        return False

    @router.message(CommandStart())
    @router.message(Command("help"))
    async def cmd_start_or_help(message: Message) -> None:
        uid = message.from_user.id if message.from_user else None
        health_line = "🔌 Облачная БД: проверка..."
        try:
            h = await es_client.get_health()
            gbr_m = (h.get("metrics") or {}).get("gbr_model") or {}
            health_line = (
                f"🟢 <b>Облачная БД Supabase подключена</b> (<code>{html.escape(es_client.base_url)}</code>)\n"
                f"🧠 Модель ИИ: <code>{html.escape(str(h.get('model_version', 'v1.2-gbr')))}</code> "
                f"(MAE={gbr_m.get('MAE_kw', 0.0413)} кВт, R²={gbr_m.get('R2_score', 0.958)})"
            )
        except BackendUnavailableError:
            health_line = f"🔴 <b>Облачная БД Supabase недоступна</b> (адрес <code>{html.escape(es_client.base_url)}</code>)"

        if not _is_authed(uid):
            await message.answer(
                "👋 <b>Добро пожаловать в Telegram-контур ИИС «ЭнергоКампус»!</b>\n\n"
                f"{health_line}\n"
                f"🌐 Веб-приложение 3D: {WEB_APP_URL}\n\n"
                "🔒 <b>Авторизация:</b> введите пароль доступа (требуется для всех ролей: Лаборант, Энергетик, Администратор).\n"
                "После входа откроются 3 корпуса (А, Б, В), 13 кабинетов, тарифы, формулы, симулятор и ИИ-модуль с памятью диалога."
            )
            return

        role_title = authorized_users.get(uid, "Лаборант")
        text = (
            "👋 <b>ИИС «ЭнергоКампус» — Telegram-контур активен!</b>\n"
            f"👤 Роль: <b>{html.escape(role_title)}</b>\n\n"
            "Бот работает в единой связке с веб-панелью, облачной БД Supabase (PostgreSQL 16, 14 таблиц) "
            "и гибридным ИИ-модулем <code>EnergoAIEngine</code> + <b>Google Gemini API</b> (со строгим доменным фильтром).\n\n"
            f"{health_line}\n"
            f"🌐 Веб-сайт: {WEB_APP_URL}\n\n"
            "Выберите раздел на клавиатуре ниже или задайте вопрос по энергомониторингу 👇"
        )
        await message.answer(text, reply_markup=build_main_reply_keyboard())

    @router.message(F.text == BTN_OVERVIEW)
    async def handle_overview(message: Message) -> None:
        if not await _require_auth_message(message):
            return
        uid = message.from_user.id if message.from_user else 0
        b_code = user_building.get(uid, "ALL")
        try:
            state_data = await es_client.get_state()
            await message.answer(
                format_campus_overview(state_data, b_code),
                reply_markup=build_buildings_keyboard(b_code),
            )
        except BackendUnavailableError as err:
            await message.answer(f"🔌 {html.escape(str(err))}")

    @router.message(F.text == BTN_BUILDINGS)
    async def handle_buildings_menu(message: Message) -> None:
        if not await _require_auth_message(message):
            return
        uid = message.from_user.id if message.from_user else 0
        b_code = user_building.get(uid, "ALL")
        try:
            state_data = await es_client.get_state()
            await message.answer(
                format_buildings_summary(state_data, b_code),
                reply_markup=build_buildings_keyboard(b_code),
            )
        except BackendUnavailableError as err:
            await message.answer(f"🔌 {html.escape(str(err))}")

    @router.callback_query(F.data.startswith("b_set:"))
    async def cb_select_building(callback: CallbackQuery) -> None:
        uid = callback.from_user.id if callback.from_user else 0
        code = (callback.data or "").split(":", 1)[1]
        user_building[uid] = code
        user_floor[uid] = "ALL"
        try:
            state_data = await es_client.get_state()
            if callback.message:
                await callback.message.edit_text(
                    format_campus_overview(state_data, code),
                    reply_markup=build_buildings_keyboard(code),
                )
        except BackendUnavailableError as err:
            await callback.answer(str(err)[:180], show_alert=True)
            return
        await callback.answer(f"Выбран: {BUILDING_LABELS.get(code, code)}")

    @router.message(F.text == BTN_ABOUT)
    async def handle_about_menu(message: Message) -> None:
        if not await _require_auth_message(message):
            return
        try:
            state_data = await es_client.get_state()
            await message.answer(format_about_and_tariffs(state_data), reply_markup=build_main_reply_keyboard())
        except BackendUnavailableError as err:
            await message.answer(f"🔌 {html.escape(str(err))}")

    @router.message(F.text == BTN_ROOMS)
    async def handle_rooms_menu(message: Message) -> None:
        if not await _require_auth_message(message):
            return
        uid = message.from_user.id if message.from_user else 0
        b_code = user_building.get(uid, "ALL")
        fl = user_floor.get(uid, "ALL")
        try:
            state_data = await es_client.get_state()
            rooms = state_data.get("rooms", [])
            fl_txt = "все этажи" if fl == "ALL" else f"{fl} этаж"
            await message.answer(
                f"🏫 <b>Кабинеты · {html.escape(BUILDING_LABELS.get(b_code, 'Все корпуса'))} ({fl_txt})</b>\n"
                "Выберите корпус/этаж или нажмите на аудиторию для управления датчиками и просмотра XAI:",
                reply_markup=build_rooms_inline_keyboard(rooms, b_code, fl),
            )
        except BackendUnavailableError as err:
            await message.answer(f"🔌 {html.escape(str(err))}")

    @router.callback_query(F.data.startswith("rf:"))
    async def cb_rooms_filter(callback: CallbackQuery) -> None:
        uid = callback.from_user.id if callback.from_user else 0
        parts = (callback.data or "").split(":")
        b_code = parts[1] if len(parts) > 1 else "ALL"
        fl = parts[2] if len(parts) > 2 else "ALL"
        user_building[uid] = b_code
        user_floor[uid] = fl
        try:
            state_data = await es_client.get_state()
            rooms = state_data.get("rooms", [])
            fl_txt = "все этажи" if fl == "ALL" else f"{fl} этаж"
            if callback.message:
                await callback.message.edit_text(
                    f"🏫 <b>Кабинеты · {html.escape(BUILDING_LABELS.get(b_code, 'Все корпуса'))} ({fl_txt})</b>\n"
                    "Выберите корпус/этаж или нажмите на аудиторию для управления датчиками и просмотра XAI:",
                    reply_markup=build_rooms_inline_keyboard(rooms, b_code, fl),
                )
        except BackendUnavailableError as err:
            await callback.answer(str(err)[:180], show_alert=True)
            return
        await callback.answer()

    @router.callback_query(F.data == "rooms_back")
    async def cb_rooms_back(callback: CallbackQuery) -> None:
        uid = callback.from_user.id if callback.from_user else 0
        b_code = user_building.get(uid, "ALL")
        fl = user_floor.get(uid, "ALL")
        try:
            state_data = await es_client.get_state()
            rooms = state_data.get("rooms", [])
            fl_txt = "все этажи" if fl == "ALL" else f"{fl} этаж"
            if callback.message:
                await callback.message.edit_text(
                    f"🏫 <b>Кабинеты · {html.escape(BUILDING_LABELS.get(b_code, 'Все корпуса'))} ({fl_txt})</b>\n"
                    "Выберите корпус/этаж или нажмите на аудиторию для управления датчиками и просмотра XAI:",
                    reply_markup=build_rooms_inline_keyboard(rooms, b_code, fl),
                )
        except BackendUnavailableError as err:
            await callback.answer(str(err)[:180], show_alert=True)
            return
        await callback.answer()

    @router.callback_query(F.data.startswith("room_act:"))
    async def cb_room_quick_action(callback: CallbackQuery) -> None:
        parts = (callback.data or "").split(":")
        if len(parts) != 3:
            await callback.answer("Некорректное действие", show_alert=True)
            return
        room_id, action = parts[1], parts[2]
        try:
            res = await es_client.toggle_room_action(room_id, action)
            state_data = await es_client.get_state()
            rooms = state_data.get("rooms", [])
            recs = state_data.get("recommendations", [])
            room = next((r for r in rooms if str(r.get("id")) == room_id), None)
            if room and callback.message:
                await callback.message.edit_text(
                    format_room_card(room, recs),
                    reply_markup=build_single_room_keyboard(room_id),
                )
            await callback.answer(res.get("message", "Обновлено!")[:180])
        except (BackendUnavailableError, BackendAPIError) as err:
            await callback.answer(str(err)[:180], show_alert=True)

    @router.callback_query(F.data.startswith("room_view:"))
    async def cb_room_view(callback: CallbackQuery) -> None:
        room_id = (callback.data or "").split(":", 1)[1]
        try:
            state_data = await es_client.get_state()
            rooms = state_data.get("rooms", [])
            recs = state_data.get("recommendations", [])
            room = next((r for r in rooms if str(r.get("id")) == room_id), None)
            if not room:
                await callback.answer(f"Кабинет {room_id} не найден.", show_alert=True)
                return
            if callback.message:
                await callback.message.edit_text(
                    format_room_card(room, recs),
                    reply_markup=build_single_room_keyboard(room_id),
                )
        except BackendUnavailableError as err:
            await callback.answer(str(err)[:180], show_alert=True)
            return
        await callback.answer()

    @router.callback_query(F.data.startswith("room_eval:"))
    async def cb_room_reevaluate(callback: CallbackQuery) -> None:
        room_id = (callback.data or "").split(":", 1)[1]
        try:
            state_data = await es_client.get_state()
            rooms = state_data.get("rooms", [])
            room = next((r for r in rooms if str(r.get("id")) == room_id), None)
            if not room:
                await callback.answer(f"Кабинет {room_id} не найден.", show_alert=True)
                return
            payload = {
                "room_id": room_id,
                "online": bool(room.get("online", True)),
                "occupied": bool(room.get("occupied", False)),
                "computers_on": int(room.get("pcs", 0)),
                "total_pcs": int(room.get("total", 12)),
                "light_on": bool(room.get("light", False)),
                "windows_open": int(room.get("windows", 0)),
                "door_open": bool(room.get("door", False)),
                "temp_c": float(room.get("temp", 22.0)),
            }
            eval_res = await es_client.evaluate_room(payload)
            formatted = format_nl_to_es_response("evaluate", payload, eval_res)
            if callback.message:
                await callback.message.edit_text(
                    formatted,
                    reply_markup=build_single_room_keyboard(room_id),
                )
        except (BackendUnavailableError, BackendAPIError) as err:
            await callback.answer(str(err)[:180], show_alert=True)
            return
        await callback.answer("Переоценка выполнена через EnergoAIEngine!")

    @router.message(F.text == BTN_ALERTS)
    async def handle_alerts_and_recommendations(message: Message) -> None:
        if not await _require_auth_message(message):
            return
        try:
            state_data = await es_client.get_state()
            recs = state_data.get("recommendations", [])
            active_recs = [r for r in recs if r.get("status") in ("new", "accepted")]
            if not active_recs:
                await message.answer(
                    "✅ <b>Активных тревог и необработанных рекомендаций сейчас нет!</b>\n"
                    "Все контролируемые аудитории работают в штатном режиме (или вы можете запустить тест через «🎛 Симулятор датчиков»)."
                )
                return

            await message.answer(f"⚠️ <b>Активные рекомендации экспертной системы ({len(active_recs)} шт.):</b>")
            for rc in active_recs[:6]:
                rec_id = int(rc["recommendation_id"])
                st = str(rc.get("status", "new"))
                st_badge = "🆕 Новая (new)" if st == "new" else "🛠 В работе (accepted)"
                card_lines = [
                    f"🔔 <b>Рекомендация #{rec_id} — Каб. {html.escape(str(rc.get('room_id')))}</b> [{st_badge}]",
                    f"📌 <b>Причина:</b> {html.escape(str(rc.get('title', '')))} — {html.escape(str(rc.get('explanation_text', '')))}",
                ]
                for xf in rc.get("xai_factors", []):
                    card_lines.append(
                        f"   ↳ {html.escape(str(xf.get('factor', '')))}: {html.escape(str(xf.get('value', '')))} "
                        f"({xf.get('impact_kw', 0.0)} кВт / {xf.get('share_pct', 0.0)}%)"
                    )
                card_lines.append(f"🛠 <b>Действие:</b> {html.escape(str(rc.get('action_text', '')))}")
                card_lines.append(
                    f"💰 <b>Ожидаемый эффект (за 4 ч):</b> {float(rc.get('expected_saving_kwh', 0.0)):.2f} кВт·ч "
                    f"({float(rc.get('expected_saving_kzt', 0.0)):.2f} тг)"
                )
                await message.answer(
                    "\n".join(card_lines),
                    reply_markup=build_recommendation_keyboard(rec_id, st),
                )
        except BackendUnavailableError as err:
            await message.answer(f"🔌 {html.escape(str(err))}")

    @router.callback_query(F.data.startswith("rec_act:"))
    async def cb_recommendation_action(callback: CallbackQuery) -> None:
        parts = (callback.data or "").split(":")
        if len(parts) != 3:
            await callback.answer("Некорректные данные кнопки.", show_alert=True)
            return
        rec_id = int(parts[1])
        target_status = parts[2]

        comment_map = {
            "completed": "Выполнено дежурным лаборантом через Telegram-бот (техника отключена)",
            "accepted": "Принято в работу через Telegram-бот",
            "rejected": "Отклонено через Telegram-бот: в аудитории проводится внеплановая консультация",
        }
        try:
            resp = await es_client.recommendation_action(
                rec_id=rec_id,
                action=target_status,
                comment=comment_map.get(target_status, ""),
            )
            upd = resp.get("recommendation", {})
            room_id = upd.get("room_id", "—")
            status_ru = {
                "completed": "✅ ВЫПОЛНЕНО (completed) — техника и свет в симуляторе выключены",
                "accepted": "🛠 ПРИНЯТО В РАБОТУ (accepted)",
                "rejected": "❌ ОТКЛОНЕНО (rejected с комментарием оператора)",
            }.get(target_status, target_status)

            new_text = (
                f"📋 <b>Рекомендация #{rec_id} (Каб. {html.escape(str(room_id))}) обновлена!</b>\n"
                f"📌 <b>Новый статус:</b> {status_ru}\n"
                f"🕒 <b>Время записи (processed_at):</b> <code>{html.escape(str(upd.get('processed_at', '')))}</code>\n"
                "🔄 <i>Изменения сохранены в таблице saving_recommendations (Supabase) и сразу отображены на сайте!</i>"
            )
            if callback.message:
                new_kb = build_recommendation_keyboard(rec_id, "accepted") if target_status == "accepted" else None
                await callback.message.edit_text(new_text, reply_markup=new_kb)
        except (BackendUnavailableError, BackendAPIError) as err:
            await callback.answer(str(err)[:180], show_alert=True)
            return
        await callback.answer("Статус синхронизирован с БД и сайтом!")

    @router.message(F.text == BTN_SIMULATOR)
    async def handle_simulator_menu(message: Message) -> None:
        if not await _require_auth_message(message):
            return
        await message.answer(
            "🎛 <b>Виртуальный симулятор датчиков «ЭнергоКампус»</b>\n\n"
            "Выберите сценарий ниже, чтобы мгновенно изменить показания контроллеров в облачной БД Supabase "
            "и увидеть синхронное обновление на сайте (GitHub Pages):",
            reply_markup=build_simulator_keyboard(),
        )

    @router.callback_query(F.data.startswith("sim:"))
    async def cb_run_scenario(callback: CallbackQuery) -> None:
        sc_name = (callback.data or "").split(":", 1)[1]
        try:
            res = await es_client.run_scenario(sc_name)
            msg_text = html.escape(str(res.get("message", f"Сценарий {sc_name} выполнен.")))
            eval_block = res.get("eval")
            extra_info = ""
            if isinstance(eval_block, dict):
                st_cls = eval_block.get("state_class", "")
                sav_4h = eval_block.get("saving_kwh_4h", 0.0)
                sav_kzt = eval_block.get("saving_potential_kzt_4h", 0.0)
                act = (eval_block.get("explanation") or {}).get("action", "")
                extra_info = (
                    f"\n• <b>Класс состояния ИИ:</b> <code>{html.escape(str(st_cls))}</code>\n"
                    f"• <b>Потенциал экономии (4 ч):</b> {sav_4h:.2f} кВт·ч ({sav_kzt:.2f} тг)\n"
                    f"• <b>Рекомендация:</b> {html.escape(str(act))}"
                )

            if callback.message:
                await callback.message.answer(
                    f"✅ <b>Сценарий выполнен:</b> {msg_text}{extra_info}\n"
                    "🌐 <i>Данные записаны в Supabase и сразу видны на сайте!</i>"
                )
        except (BackendUnavailableError, BackendAPIError) as err:
            await callback.answer(str(err)[:180], show_alert=True)
            return
        await callback.answer("Сценарий применён!")

    @router.message(F.text == BTN_AI_EXAMPLES)
    async def handle_ai_examples(message: Message) -> None:
        if not await _require_auth_message(message):
            return
        text = (
            "🤖 <b>Демонстрация Google Gemini API (NL-to-ES + AI Q&A)</b>\n\n"
            "Вы можете написать <b>любой текст своими словами</b> прямо в чат, "
            "либо нажать на один из 4 готовых демонстрационных запросов ниже:\n\n"
            f"1️⃣ <i>«{DEMO_PROMPTS['1']}»</i>\n"
            f"2️⃣ <i>«{DEMO_PROMPTS['2']}»</i>\n"
            f"3️⃣ <i>«{DEMO_PROMPTS['3']}»</i>\n"
            f"4️⃣ <i>«{DEMO_PROMPTS['4']}»</i>"
        )
        await message.answer(text, reply_markup=build_ai_examples_keyboard())

    @router.callback_query(F.data.startswith("ai_demo:"))
    async def cb_ai_demo_prompt(callback: CallbackQuery) -> None:
        key = (callback.data or "").split(":", 1)[1]
        prompt_text = DEMO_PROMPTS.get(key)
        uid = callback.from_user.id if callback.from_user else 0
        if not prompt_text or not callback.message:
            await callback.answer()
            return
        await callback.answer("Отправляю запрос в Gemini API и ЭС...")
        wait_msg = await callback.message.answer(
            f"💬 <b>Запрос:</b> <i>«{html.escape(prompt_text)}»</i>\n⏳ <i>Обработка в Gemini API + EnergoAIEngine...</i>"
        )
        reply_html = await gemini_bridge.process_user_message(prompt_text, user_id=uid)
        await wait_msg.edit_text(f"💬 <b>Запрос:</b> <i>«{html.escape(prompt_text)}»</i>\n\n{reply_html}")

    @router.message(F.text)
    async def handle_free_text_ai(message: Message) -> None:
        if not await _require_auth_message(message):
            return
        uid = message.from_user.id if message.from_user else 0
        user_text = (message.text or "").strip()
        if not user_text:
            return
        wait_msg = await message.answer("⏳ <i>Анализирую запрос через Google Gemini API с учётом контекста...</i>")
        reply_html = await gemini_bridge.process_user_message(user_text, user_id=uid)
        await wait_msg.edit_text(reply_html)

    return router


async def run_polling_bot(settings: BotSettings | None = None) -> None:
    cfg = settings or load_bot_settings()
    if not cfg.telegram_bot_token:
        print(
            "[Telegram-бот] ВНИМАНИЕ: переменная TELEGRAM_BOT_TOKEN не задана в .env!\n"
            "Укажите токен от @BotFather в файле energocampus_app/.env и перезапустите систему."
        )
        return

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        stream=sys.stdout,
    )

    es_client = EnergoCampusESClient(settings=cfg)
    gemini_bridge = GeminiESBridge(es_client=es_client, settings=cfg)

    bot = Bot(
        token=cfg.telegram_bot_token,
        default=DefaultBotProperties(parse_mode=ParseMode.HTML),
    )
    dp = Dispatcher()
    dp.include_router(create_bot_router(es_client, gemini_bridge))

    await bot.delete_webhook(drop_pending_updates=True)
    print(f"[Telegram-бот] Запущен long-polling (модель ИИ: {cfg.gemini_model}, БД: {cfg.supabase_url})")
    await dp.start_polling(bot)


def main() -> None:
    try:
        asyncio.run(run_polling_bot())
    except KeyboardInterrupt:
        print("\n[Telegram-бот] Остановлен пользователем.")


if __name__ == "__main__":
    main()
