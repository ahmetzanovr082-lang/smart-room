# -*- coding: utf-8 -*-
"""
Асинхронный клиент облачной БД Supabase (PostgreSQL 16) для Telegram-бота ИИС «ЭнергоКампус».
Бот читает и пишет те же таблицы (/rest/v1/*), что и веб-приложение на GitHub Pages,
поэтому локальный HTTP-сервер больше не нужен. Расчёты ИИ и XAI выполняет EnergoAIEngine.
"""
import asyncio
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import aiohttp

from .config import BotSettings, load_bot_settings

SEED_ROOMS: Dict[str, Dict[str, Any]] = {
    "201": dict(pcs=7, light=True, door=False, windows=0, temp=22.4, occupied=True, online=True),
    "202": dict(pcs=0, light=False, door=False, windows=0, temp=21.6, occupied=False, online=True),
    "204": dict(pcs=4, light=True, door=True, windows=0, temp=23.1, occupied=False, online=True),
    "301": dict(pcs=8, light=True, door=False, windows=0, temp=24.2, occupied=True, online=True),
    "302": dict(pcs=2, light=False, door=False, windows=1, temp=17.8, occupied=False, online=True),
    "305": dict(pcs=0, light=False, door=False, windows=0, temp=21.2, occupied=False, online=False),
}

BUILDINGS_META: Dict[str, str] = {
    "A": "Учебный корпус А",
    "B": "Учебный корпус Б",
    "C": "Учебный корпус В",
}

EXTRA_SEED_ROOMS: List[Dict[str, Any]] = [
    dict(id="Б-101", building="B", floor=1, name="Лаборатория САПР и 3D", total=12, pcs=8, light=True, occupied=True, windows=0, door=False, temp=22.4, online=True),
    dict(id="Б-203", building="B", floor=2, name="Класс сетей и IoT", total=12, pcs=5, light=True, occupied=False, windows=0, door=True, temp=23.0, online=True),
    dict(id="Б-206", building="B", floor=2, name="Аудитория электротехники", total=8, pcs=0, light=False, occupied=False, windows=1, door=False, temp=17.4, online=True),
    dict(id="Б-304", building="B", floor=3, name="Вычислительный центр Б", total=12, pcs=0, light=False, occupied=False, windows=0, door=False, temp=21.8, online=True),
    dict(id="В-105", building="C", floor=1, name="AI & Data Science Lab", total=16, pcs=10, light=True, occupied=True, windows=0, door=False, temp=21.9, online=True),
    dict(id="В-208", building="C", floor=2, name="Киберполигон СКУ", total=12, pcs=3, light=True, occupied=False, windows=0, door=False, temp=23.8, online=True),
    dict(id="В-310", building="C", floor=3, name="Учебный класс разработки", total=8, pcs=0, light=False, occupied=False, windows=0, door=False, temp=21.2, online=False),
]


class BackendUnavailableError(Exception):
    """Облачная БД Supabase недоступна (сеть, ключ, остановлен проект)."""


class BackendAPIError(Exception):
    """Ошибка PostgREST (4xx/5xx): нарушение ограничений, прав и т.п."""

    def __init__(self, status_code: int, message: str, field: str = ""):
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.field = field


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class EnergoCampusESClient:
    """Клиент экспертной системы поверх Supabase REST API."""

    def __init__(self, settings: Optional[BotSettings] = None, timeout_sec: float = 10.0, engine: Any = None):
        self.settings = settings or load_bot_settings()
        self.base_url = self.settings.supabase_url.rstrip("/")
        self.timeout = aiohttp.ClientTimeout(total=timeout_sec)
        self._engine = engine
        self._extra_rooms: Dict[str, Dict[str, Any]] = {r["id"]: dict(r) for r in EXTRA_SEED_ROOMS}

    # ---------- низкий уровень ----------
    def _headers(self, prefer: str = "") -> Dict[str, str]:
        h = {
            "apikey": self.settings.supabase_anon_key,
            "Content-Type": "application/json; charset=utf-8",
        }
        if prefer:
            h["Prefer"] = prefer
        return h

    async def _rest(
        self,
        method: str,
        table: str,
        params: Optional[Dict[str, Any]] = None,
        json_body: Any = None,
        prefer: str = "return=representation",
    ) -> List[Dict[str, Any]]:
        url = f"{self.base_url}/rest/v1/{table}"
        try:
            async with aiohttp.ClientSession(timeout=self.timeout) as session:
                async with session.request(
                    method, url, params=params, json=json_body, headers=self._headers(prefer if method != "GET" else "")
                ) as resp:
                    try:
                        data = await resp.json(content_type=None)
                    except Exception:
                        data = None
                    if resp.status >= 400:
                        msg = (data or {}).get("message") if isinstance(data, dict) else None
                        raise BackendAPIError(resp.status, msg or f"Ошибка Supabase HTTP {resp.status}")
                    return data if isinstance(data, list) else []
        except BackendAPIError:
            raise
        except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as exc:
            raise BackendUnavailableError(
                f"Облачная БД Supabase ({self.base_url}) не отвечает. Проверьте интернет и ключ SUPABASE_ANON_KEY. Детали: {exc}"
            ) from exc

    def _get_engine(self):
        if self._engine is None:
            from backend.ai_engine import EnergoAIEngine  # ленивая инициализация (обучение GBR ~несколько секунд)

            self._engine = EnergoAIEngine()
        return self._engine

    async def _evaluate(self, payload: Dict[str, Any], cfg: Dict[str, Any]) -> Dict[str, Any]:
        engine = await asyncio.to_thread(self._get_engine)
        return await asyncio.to_thread(engine.evaluate_room, payload, cfg)

    # ---------- чтение ----------
    async def _load_settings(self) -> Dict[str, Any]:
        rows = await self._rest("GET", "system_settings_tariffs", {"select": "*", "is_active": "eq.true", "order": "setting_id.asc", "limit": "1"})
        t = rows[0] if rows else {}
        return {
            "pc_watts": int(t.get("pc_watts", 150)),
            "light_watts": int(t.get("light_watts", 120)),
            "min_temp_c": float(t.get("min_temp_c", 18.0)),
            "max_temp_c": float(t.get("max_temp_c", 26.0)),
            "tariff_kzt_kwh": float(t.get("tariff_kzt_kwh", 32.5)),
        }

    async def get_state(self) -> Dict[str, Any]:
        cfg = await self._load_settings()
        rooms, ctrls, pcs, tel, recs, anoms, models = await asyncio.gather(
            self._rest("GET", "rooms", {"select": "*", "order": "room_id.asc"}),
            self._rest("GET", "room_controllers", {"select": "*"}),
            self._rest("GET", "workstations_devices", {"select": "room_id,device_code,is_power_on", "limit": "500"}),
            self._rest("GET", "telemetry_measurements", {"select": "*", "order": "measurement_id.desc", "limit": "60"}),
            self._rest("GET", "saving_recommendations", {"select": "*", "order": "recommendation_id.desc", "limit": "40"}),
            self._rest("GET", "detected_anomalies", {"select": "*", "order": "anomaly_id.desc", "limit": "80"}),
            self._rest("GET", "ml_models", {"select": "*", "is_active": "eq.true", "limit": "1"}),
        )
        anom_by_id = {a["anomaly_id"]: a for a in anoms}
        out_rooms: List[Dict[str, Any]] = []
        for r in rooms:
            rid = str(r["room_id"])
            ctrl = next((c for c in ctrls if str(c["room_id"]) == rid), None)
            t = next((x for x in tel if str(x["room_id"]) == rid), None) or {}
            pcs_on = sum(1 for p in pcs if str(p["room_id"]) == rid and p.get("is_power_on"))
            online = bool(ctrl["is_online"]) if ctrl else bool(t.get("controller_online", 1))
            payload = {
                "room_id": rid,
                "online": online,
                "occupied": bool(t.get("is_occupied", 0)),
                "computers_on": pcs_on,
                "total_pcs": int(r["total_pcs"]),
                "light_on": bool(t.get("light_is_on", 0)),
                "windows_open": int(t.get("open_windows_count", 0) or 0),
                "door_open": bool(t.get("door_is_open", 0)),
                "temp_c": float(t.get("temp_celsius", 21.5) or 21.5),
            }
            ev = await self._evaluate(payload, cfg)
            out_rooms.append({
                "id": rid,
                "building": str(r.get("building_code") or "A"),
                "building_name": BUILDINGS_META.get(str(r.get("building_code") or "A"), "Учебный корпус А"),
                "name": r["room_name"],
                "floor": r["floor_num"],
                "total": int(r["total_pcs"]),
                "pcs": pcs_on,
                "online": online,
                "occupied": payload["occupied"],
                "light": payload["light_on"],
                "windows": payload["windows_open"],
                "door": payload["door_open"],
                "temp": payload["temp_c"],
                "state_class": ev.get("state_class"),
                "power_kw": ev.get("current_power_kw") or 0.0,
                "baseline_forecast_kw": ev.get("baseline_forecast_kw") or 0.0,
                "saving_kwh_1h": ev.get("saving_potential_kwh_1h", 0.0),
                "saving_kwh_4h": ev.get("saving_kwh_4h", 0.0),
                "saving_kzt_4h": ev.get("saving_potential_kzt_4h", 0.0),
            })
        existing_ids = {x["id"] for x in out_rooms}
        for er in self._extra_rooms.values():
            if er["id"] in existing_ids:
                continue
            payload = {
                "room_id": er["id"],
                "online": bool(er["online"]),
                "occupied": bool(er["occupied"]),
                "computers_on": int(er["pcs"]),
                "total_pcs": int(er["total"]),
                "light_on": bool(er["light"]),
                "windows_open": int(er["windows"]),
                "door_open": bool(er["door"]),
                "temp_c": float(er["temp"]),
            }
            ev = await self._evaluate(payload, cfg)
            out_rooms.append({
                "id": er["id"],
                "building": er["building"],
                "building_name": BUILDINGS_META.get(er["building"], f"Корпус {er['building']}"),
                "name": er["name"],
                "floor": er["floor"],
                "total": int(er["total"]),
                "pcs": int(er["pcs"]),
                "online": bool(er["online"]),
                "occupied": bool(er["occupied"]),
                "light": bool(er["light"]),
                "windows": int(er["windows"]),
                "door": bool(er["door"]),
                "temp": float(er["temp"]),
                "state_class": ev.get("state_class"),
                "power_kw": ev.get("current_power_kw") or 0.0,
                "baseline_forecast_kw": ev.get("baseline_forecast_kw") or 0.0,
                "saving_kwh_1h": ev.get("saving_potential_kwh_1h", 0.0),
                "saving_kwh_4h": ev.get("saving_kwh_4h", 0.0),
                "saving_kzt_4h": ev.get("saving_potential_kzt_4h", 0.0),
            })
        out_recs = []
        for rc in recs:
            an = anom_by_id.get(rc.get("anomaly_id"), {})
            out_recs.append({
                **rc,
                "title": an.get("title", ""),
                "explanation_text": an.get("description", ""),
                "xai_factors": an.get("factors_json") or [],
            })
        m = models[0] if models else {}
        eng = self._engine
        return {
            "rooms": out_rooms,
            "settings": {
                "pcWatts": cfg["pc_watts"], "lightWatts": cfg["light_watts"],
                "minTemp": cfg["min_temp_c"], "maxTemp": cfg["max_temp_c"], "tariffKzt": cfg["tariff_kzt_kwh"],
            },
            "recommendations": out_recs,
            "model_info": {
                "version_tag": m.get("version_tag") or (eng.version_tag if eng else "v1.2-gbr"),
                "algorithm_type": m.get("algorithm_type", "Hybrid Rule-Based + GradientBoostingRegressor"),
            },
        }

    async def get_health(self) -> Dict[str, Any]:
        rows = await self._rest("GET", "ml_models", {"select": "*", "is_active": "eq.true", "limit": "1"})
        m = rows[0] if rows else {}
        return {
            "status": "ok",
            "model_version": m.get("version_tag", "v1.2-gbr"),
            "metrics": {"gbr_model": {
                "MAE_kw": m.get("mae_kw", 0.0413), "R2_score": m.get("r2_score", 0.958),
            }},
        }

    # ---------- расчёт ----------
    async def evaluate_room(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        cfg = await self._load_settings()
        return await self._evaluate(payload, cfg)

    # ---------- запись ----------
    async def _write_room(self, payload: Dict[str, Any], note: str = "") -> Dict[str, Any]:
        cfg = await self._load_settings()
        rid = str(payload["room_id"])
        ev = await self._evaluate(payload, cfg)
        if rid in self._extra_rooms:
            er = self._extra_rooms[rid]
            er["online"] = bool(payload["online"])
            er["occupied"] = bool(payload["occupied"])
            er["pcs"] = max(0, min(int(er["total"]), int(payload["computers_on"])))
            er["light"] = bool(payload["light_on"])
            er["windows"] = max(0, min(6, int(payload["windows_open"])))
            er["door"] = bool(payload["door_open"])
            er["temp"] = float(payload["temp_c"])
            return ev
        now = _now_iso()
        online = bool(payload["online"])
        n_on = int(payload["computers_on"])
        total = int(payload["total_pcs"])
        ctrls = await self._rest("GET", "room_controllers", {"select": "controller_id", "room_id": f"eq.{rid}"})
        ctrl_id = ctrls[0]["controller_id"] if ctrls else 1
        codes_on = [f"PC-{i + 1:02d}" for i in range(min(n_on, total))]
        codes_off = [f"PC-{i + 1:02d}" for i in range(min(n_on, total), total)]
        jobs = [
            self._rest("PATCH", "rooms", {"room_id": f"eq.{rid}"}, {"current_state": ev["state_class"]}),
            self._rest("PATCH", "room_controllers", {"room_id": f"eq.{rid}"}, {"is_online": online, "last_seen_at": now}),
            self._rest("POST", "telemetry_measurements", None, [{
                "room_id": rid, "controller_id": ctrl_id, "measured_at": now,
                "controller_online": int(online), "is_occupied": int(bool(payload["occupied"])),
                "active_pcs_count": n_on, "total_pcs_count": total, "light_is_on": int(bool(payload["light_on"])),
                "pc_unit_watts": cfg["pc_watts"], "light_line_watts": cfg["light_watts"],
                "tariff_kzt_kwh": cfg["tariff_kzt_kwh"], "temp_celsius": payload["temp_c"],
                "open_windows_count": int(payload["windows_open"]), "door_is_open": int(bool(payload["door_open"])),
                "calc_power_kw": float(ev.get("current_power_kw") or 0.0),
            }]),
        ]
        if codes_on:
            jobs.append(self._rest("PATCH", "workstations_devices",
                                   {"room_id": f"eq.{rid}", "device_code": f"in.({','.join(codes_on)})"},
                                   {"is_power_on": True, "updated_at": now}))
        if codes_off:
            jobs.append(self._rest("PATCH", "workstations_devices",
                                   {"room_id": f"eq.{rid}", "device_code": f"in.({','.join(codes_off)})"},
                                   {"is_power_on": False, "updated_at": now}))
        await asyncio.gather(*jobs)
        etype = "offline" if not online else ("energy" if ev["state_class"] == "S3_EXCESS" else "control")
        await self._rest("POST", "system_events_log", None, [{
            "room_id": rid, "user_id": 1, "event_type": etype,
            "event_text": note or f"Telegram-бот: обновлено состояние каб. {rid}",
        }])
        return ev

    async def push_telemetry(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        note = str(payload.get("event_note") or "")
        ev = await self._write_room(payload, note)
        return {"status": "ok", "evaluation": ev}

    async def _set_room_recs(self, rid: str, status: str, comment: str) -> Optional[Dict[str, Any]]:
        rows = await self._rest("GET", "saving_recommendations",
                                {"select": "*", "room_id": f"eq.{rid}", "order": "recommendation_id.desc", "limit": "1"})
        if not rows:
            return None
        return await self._update_rec(rows[0]["recommendation_id"], status, comment)

    async def _update_rec(self, rec_id: int, status: str, comment: str) -> Optional[Dict[str, Any]]:
        body = {
            "status": status,
            "processed_at": None if status == "new" else _now_iso(),
            "operator_comment": None if status == "new" else (comment or ""),
        }
        res = await self._rest("PATCH", "saving_recommendations", {"recommendation_id": f"eq.{int(rec_id)}"}, body)
        return res[0] if res else None

    async def recommendation_action(self, rec_id: int, action: str, comment: str = "") -> Dict[str, Any]:
        effective = comment.strip()
        if action == "rejected" and not effective:
            effective = "Отклонено дежурным оператором через Telegram-бот (идёт внеплановая работа)"
        rec = await self._update_rec(rec_id, action, effective)
        if not rec:
            raise BackendAPIError(404, f"Рекомендация #{rec_id} не найдена")
        if action == "completed":
            st = await self._current_room(str(rec["room_id"]))
            if st:
                st.update(computers_on=0, light_on=False, windows_open=0)
                await self._write_room(st, f"Рекомендация #{rec_id} выполнена через Telegram-бот: техника отключена")
        else:
            await self._rest("POST", "system_events_log", None, [{
                "room_id": rec["room_id"], "user_id": 1, "event_type": "control",
                "event_text": f"Telegram-бот: рекомендация #{rec_id} → {action}",
            }])
        return {"status": "ok", "recommendation": rec}

    async def _current_room(self, rid: str) -> Optional[Dict[str, Any]]:
        state = await self.get_state()
        r = next((x for x in state["rooms"] if x["id"] == rid), None)
        if not r:
            return None
        return {
            "room_id": rid, "online": r["online"], "occupied": r["occupied"], "computers_on": r["pcs"],
            "total_pcs": r["total"], "light_on": r["light"], "windows_open": r["windows"],
            "door_open": r["door"], "temp_c": r["temp"],
        }

    async def toggle_room_action(self, rid: str, action: str) -> Dict[str, Any]:
        """Быстрое переключение датчиков/питания любого из 13 кабинетов (корпуса А, Б, В)."""
        cur = await self._current_room(rid)
        if not cur:
            raise BackendAPIError(404, f"Кабинет {rid} не найден")
        if action == "light":
            cur["light_on"] = not cur["light_on"]
            msg = f"Освещение в каб. {rid} {'включено' if cur['light_on'] else 'выключено'}"
        elif action == "pcs_off":
            cur["computers_on"] = 0
            msg = f"Все ПК в каб. {rid} выключены"
        elif action == "pcs_add2":
            cur["computers_on"] = min(int(cur["total_pcs"]), int(cur["computers_on"]) + 2)
            msg = f"В каб. {rid} включено {cur['computers_on']} ПК"
        elif action == "window":
            cur["windows_open"] = 0 if int(cur["windows_open"]) > 0 else 1
            msg = f"Окно в каб. {rid} {'открыто' if cur['windows_open'] else 'закрыто'}"
        elif action == "online":
            cur["online"] = not cur["online"]
            msg = f"Связь ESP32 в каб. {rid}: {'ONLINE' if cur['online'] else 'OFFLINE (S0_OFFLINE)'}"
        else:
            raise BackendAPIError(400, f"Неизвестное действие: {action}")
        ev = await self._write_room(cur, f"Telegram-бот: {msg}")
        return {"status": "ok", "message": msg, "eval": ev}

    async def run_scenario(self, scenario_name: str, extra_params: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        sc = scenario_name.strip().lower()
        if sc == "seed_reset":
            self._extra_rooms = {r["id"]: dict(r) for r in EXTRA_SEED_ROOMS}
            state = await self.get_state()
            for r in state["rooms"]:
                s = SEED_ROOMS.get(r["id"])
                if not s:
                    continue
                await self._write_room({
                    "room_id": r["id"], "online": s["online"], "occupied": s["occupied"], "computers_on": s["pcs"],
                    "total_pcs": r["total"], "light_on": s["light"], "windows_open": s["windows"],
                    "door_open": s["door"], "temp_c": s["temp"],
                }, "Telegram-бот: сброс БД к исходному Seed")
            await self._set_room_recs("204", "new", "")
            await self._set_room_recs("302", "new", "")
            return {"status": "ok", "message": "БД Supabase (корпус А) и корпуса Б/В сброшены к исходному Seed (13 кабинетов)."}

        specs = {
            "pcs_204_on": ("204", dict(computers_on=12, light_on=True, occupied=False), "new", "Включены 12 ПК и свет в каб. 204"),
            "pcs_204_off": ("204", dict(computers_on=0, light_on=False), "completed", "Техника в каб. 204 отключена"),
            "window_302_open": ("302", dict(windows_open=1, temp_c=15.5), "new", "Открыто окно в каб. 302, 15.5 °C"),
            "window_302_close": ("302", dict(windows_open=0, temp_c=21.5), "completed", "Окно в каб. 302 закрыто, 21.5 °C"),
            "controller_305_offline": ("305", dict(online=False), None, "Обрыв связи с контроллером 305"),
            "controller_305_online": ("305", dict(online=True), None, "Связь с контроллером 305 восстановлена"),
        }
        if sc not in specs:
            raise BackendAPIError(400, f"Неизвестный сценарий: {scenario_name}", "scenario")
        rid, patch, rec_status, text = specs[sc]
        cur = await self._current_room(rid)
        if not cur:
            raise BackendAPIError(404, f"Кабинет {rid} не найден")
        cur.update(patch)
        ev = await self._write_room(cur, f"Telegram-бот (сценарий): {text}")
        if rec_status:
            await self._set_room_recs(rid, rec_status, "Сценарий Telegram-бота")
        return {"status": "ok", "message": text, "eval": ev}
