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
BTN_ROOMS = "🏫 Кабинеты"
BTN_ALERTS = "⚠️ Тревоги и рекомендации"
BTN_SIMULATOR = "🎛 Симулятор датчиков"
BTN_AI_EXAMPLES = "🤖 Примеры вопросов ИИ"

DEMO_PROMPTS: Dict[str, str] = {
    "1": "В 204 кабинете пары нет, включено 6 ПК и свет, температура 23.5 — сколько мы теряем?",
    "2": "Сымитируй в 302 кабинете открытое окно, 3 включенных ПК и температуру 16.2 градуса",
    "3": "Какие кабинеты сейчас проблемные и с какого кабинета дежурному лаборанту начать обход?",
    "4": "Почему в 305 кабинете экономия равна 0 при обрыве связи и как снизить холостые траты электроэнергии в вузе?",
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
            [KeyboardButton(text=BTN_OVERVIEW), KeyboardButton(text=BTN_ROOMS)],
            [KeyboardButton(text=BTN_ALERTS), KeyboardButton(text=BTN_SIMULATOR)],
            [KeyboardButton(text=BTN_AI_EXAMPLES)],
        ],
        resize_keyboard=True,
        input_field_placeholder="Напишите вопрос или ситуацию на русском языке...",
    )


def build_rooms_inline_keyboard(rooms: List[Dict[str, Any]]) -> InlineKeyboardMarkup:
    """Формирует сетку из 6 кнопок учебных аудиторий со значками их текущего статуса."""
    rows: List[List[InlineKeyboardButton]] = []
    current_row: List[InlineKeyboardButton] = []
    icon_map = {
        "S1_OCCUPIED": "🟢",
        "S2_IDLE": "🟢",
        "S3_EXCESS": "🟠",
        "S0_OFFLINE": "⚪",
    }
    for r in rooms:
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
                    text="1️⃣ Расчёт потерь в каб. 204 (NL → JSON → ЭС)",
                    callback_data="ai_demo:1",
                )
            ],
            [
                InlineKeyboardButton(
                    text="2️⃣ Имитация окна и ПК в каб. 302 (NL → БД)",
                    callback_data="ai_demo:2",
                )
            ],
            [
                InlineKeyboardButton(
                    text="3️⃣ План обхода проблемных аудиторий (AI Q&A)",
                    callback_data="ai_demo:3",
                )
            ],
            [
                InlineKeyboardButton(
                    text="4️⃣ Почему в 305 экономия = 0 и советы (AI Q&A)",
                    callback_data="ai_demo:4",
                )
            ],
        ]
    )


def format_campus_overview(state_data: Dict[str, Any]) -> str:
    rooms = state_data.get("rooms", [])
    settings = state_data.get("settings", {})
    recs = state_data.get("recommendations", [])
    model_info = state_data.get("model_info", {})

    total_power_kw = sum(float(r.get("power_kw", 0.0)) for r in rooms if r.get("online"))
    total_pcs_on = sum(int(r.get("pcs", 0)) for r in rooms if r.get("online"))
    total_pcs_cap = sum(int(r.get("total", 0)) for r in rooms)
    online_cnt = sum(1 for r in rooms if r.get("online"))
    sav_1h = sum(float(r.get("saving_kwh_1h", 0.0)) for r in rooms)
    sav_4h = sum(float(r.get("saving_kwh_4h", 0.0)) for r in rooms)
    sav_kzt = sum(float(r.get("saving_kzt_4h", 0.0)) for r in rooms)

    excess_rooms = [r["id"] for r in rooms if r.get("state_class") == "S3_EXCESS"]
    offline_rooms = [r["id"] for r in rooms if not r.get("online") or r.get("state_class") == "S0_OFFLINE"]
    active_recs = [rc for rc in recs if rc.get("status") in ("new", "accepted")]

    lines = [
        "📊 <b>Сводка по учебному корпусу А (ИИС «ЭнергоКампус»)</b>",
        "",
        f"🔌 <b>Суммарная мощность:</b> <code>{total_power_kw:.2f} кВт</code>",
        f"💻 <b>Активные ПК:</b> <code>{total_pcs_on} из {total_pcs_cap}</code>",
        f"📡 <b>Контроллеры ESP32 на связи:</b> <code>{online_cnt} из {len(rooms)}</code>",
        f"💵 <b>Действующий тариф:</b> <code>{settings.get('tariffKzt', 32.5):.2f} тг/(кВт·ч)</code>",
        "",
        "💰 <b>Потенциал экономии электроэнергии:</b>",
        f"• За 1 час: <b>{sav_1h:.2f} кВт·ч/ч</b>",
        f"• За 4 часа: <b>{sav_4h:.2f} кВт·ч</b> (<b>{sav_kzt:.2f} тенге</b>)",
        "",
        f"🟠 <b>Перерасход (S3_EXCESS):</b> {', '.join('каб. ' + x for x in excess_rooms) if excess_rooms else 'нет'}",
        f"⚪ <b>Нет связи (S0_OFFLINE):</b> {', '.join('каб. ' + x for x in offline_rooms) if offline_rooms else 'нет'}",
        f"⚠️ <b>Активных рекомендаций лаборанту:</b> <code>{len(active_recs)}</code>",
        f"🧠 <b>Модель ИИ:</b> <code>{html.escape(str(model_info.get('version_tag', 'v1.2-gbr')))}</code>",
    ]
    return "\n".join(lines)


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
        "lab2026": "Лаборант · Криштиано Роналдо",
        "energo2026": "Главный энергетик",
        "admin2026": "Системный администратор",
    }
    authorized_users: Dict[int, str] = {}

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
                "🔒 <b>Авторизация:</b> введите пароль доступа (требуется для всех ролей, включая лаборанта — <i>Криштиано Роналдо</i>).\n"
                "После входа откроются обзор кампуса, кабинеты, тревоги, симулятор и специализированный ИИ-модуль."
            )
            return

        role_title = authorized_users.get(uid, "Лаборант · Криштиано Роналдо")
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
        try:
            state_data = await es_client.get_state()
            await message.answer(format_campus_overview(state_data), reply_markup=build_main_reply_keyboard())
        except BackendUnavailableError as err:
            await message.answer(f"🔌 {html.escape(str(err))}")

    @router.message(F.text == BTN_ROOMS)
    async def handle_rooms_menu(message: Message) -> None:
        if not await _require_auth_message(message):
            return
        try:
            state_data = await es_client.get_state()
            rooms = state_data.get("rooms", [])
            await message.answer(
                "🏫 <b>Выберите учебную аудиторию корпуса А для просмотра датчиков и XAI:</b>",
                reply_markup=build_rooms_inline_keyboard(rooms),
            )
        except BackendUnavailableError as err:
            await message.answer(f"🔌 {html.escape(str(err))}")

    @router.callback_query(F.data == "rooms_back")
    async def cb_rooms_back(callback: CallbackQuery) -> None:
        try:
            state_data = await es_client.get_state()
            rooms = state_data.get("rooms", [])
            if callback.message:
                await callback.message.edit_text(
                    "🏫 <b>Выберите учебную аудиторию корпуса А для просмотра датчиков и XAI:</b>",
                    reply_markup=build_rooms_inline_keyboard(rooms),
                )
        except BackendUnavailableError as err:
            await callback.answer(str(err)[:180], show_alert=True)
            return
        await callback.answer()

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
        if not prompt_text or not callback.message:
            await callback.answer()
            return
        await callback.answer("Отправляю запрос в Gemini API и ЭС...")
        wait_msg = await callback.message.answer(
            f"💬 <b>Запрос:</b> <i>«{html.escape(prompt_text)}»</i>\n⏳ <i>Обработка в Gemini API + EnergoAIEngine...</i>"
        )
        reply_html = await gemini_bridge.process_user_message(prompt_text)
        await wait_msg.edit_text(f"💬 <b>Запрос:</b> <i>«{html.escape(prompt_text)}»</i>\n\n{reply_html}")

    @router.message(F.text)
    async def handle_free_text_ai(message: Message) -> None:
        if not await _require_auth_message(message):
            return
        user_text = (message.text or "").strip()
        if not user_text:
            return
        wait_msg = await message.answer("⏳ <i>Анализирую запрос через ИИ-модуль и сверяю с экспертной системой...</i>")
        reply_html = await gemini_bridge.process_user_message(user_text)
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
