# -*- coding: utf-8 -*-
"""
Расчёт управленческого и экономического эффекта внедрения ИИС «ЭнергоКампус»
для Модуля 5 дипломного проекта (глава 4, разделы 4.2–4.4).

Все расчёты опираются на фактическую конфигурацию прототипа (backend/ai_engine.py,
backend/config.py): 6 учебных компьютерных классов корпуса А, 72 рабочих места ПК,
паспортные уставки мощности (150 Вт/ПК, 120 Вт/освещение) и условный расчётный
тариф 32,50 тенге/(кВт·ч) с анализом чувствительности в диапазоне 25,0–45,0 тенге/(кВт·ч)
(включая региональный ориентир для бюджетных организаций г. Петропавловска — 38,90 тенге/(кВт·ч)).

Скрипт также выполняет сквозной прогон прототипа EnergoCampusApplication для фиксации
реальных значений цепочки «сигнал → оценка → рекомендация → решение → журнал» (раздел 4.4)
и строит графики для раздела 4.2 (fig_4_2_scenarios_payback.png, fig_4_3_tornado_sensitivity.png)
и схему этапов внедрения для раздела 4.1 (fig_4_1_implementation_stages.drawio / .png).
"""
import json
import os
import sys
import tempfile
from dataclasses import asdict, dataclass
from typing import Dict, List

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch
import numpy as np

DOCS_DIR = os.path.dirname(os.path.abspath(__file__))
BASE_DIR = os.path.dirname(DOCS_DIR)
FIG_DIR = os.path.join(DOCS_DIR, "figures")
os.makedirs(FIG_DIR, exist_ok=True)

if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from backend.ai_engine import ROOMS_CATALOG
from backend.config import DEFAULT_SETTINGS
from backend.server import EnergoCampusApplication


@dataclass
class ScenarioParams:
    code: str
    name_ru: str
    idle_pc_share: float        # k_ПК — средняя доля невыключенных ПК в окнах простоя и избытка
    idle_light_share: float     # k_свет — средняя доля аудиторий с невыключенным освещением в окнах простоя
    idle_hours_per_day: float   # t_прост — средняя суточная длительность устраняемого простоя/перерасхода, ч/сут
    execution_rate: float       # eta_исп — коэффициент оперативной отработки рекомендаций персоналом


def compute_scenario_effect(
    sc: ScenarioParams,
    n_rooms: int = 6,
    n_pcs: int = 72,
    pc_watts: float = 150.0,
    light_watts: float = 120.0,
    tariff_kzt: float = 32.50,
    study_days: int = 250,
    capex_kzt: float = 105_000.0,
    opex_kzt: float = 9_000.0,
) -> Dict[str, float]:
    """
    Формулы расчёта (согласованы с методическими указаниями СКУ им. М. Козыбаева и протоколом IPMVP):
    (4.1) P_изб = (N_ПК * k_ПК * P_ПК + M * k_свет * P_свет) / 1000, кВт
    (4.2) ΔW_год = P_изб * t_прост * D_год * η_исп, кВт·ч/год
    (4.3) ΔC_год = ΔW_год * C_тар, тенге/год
    (4.4) Э_год = ΔC_год - C_эксп, тенге/год
    (4.5) T_ок = K_вн / Э_год (лет),  E_р = Э_год / K_вн (коэффициент расчётной эффективности)
    """
    p_pc_kw = (n_pcs * sc.idle_pc_share * pc_watts) / 1000.0
    p_light_kw = (n_rooms * sc.idle_light_share * light_watts) / 1000.0
    p_excess_kw = p_pc_kw + p_light_kw

    # Потери без ИИС (при ручном эпизодическом контроле eta_до = 0.15 — устраняется лишь 15 % холостых потерь)
    baseline_unmitigated_kwh = p_excess_kw * sc.idle_hours_per_day * study_days
    delta_w_kwh = baseline_unmitigated_kwh * sc.execution_rate
    delta_c_kzt = delta_w_kwh * tariff_kzt
    net_effect_kzt = delta_c_kzt - opex_kzt

    payback_years = (capex_kzt / net_effect_kzt) if net_effect_kzt > 0 else float("inf")
    payback_months = payback_years * 12.0
    eff_coeff = net_effect_kzt / capex_kzt if capex_kzt > 0 else 0.0

    return {
        "code": sc.code,
        "name_ru": sc.name_ru,
        "idle_pc_share": sc.idle_pc_share,
        "avg_idle_pcs": round(n_pcs * sc.idle_pc_share, 2),
        "idle_light_share": sc.idle_light_share,
        "avg_idle_lights": round(n_rooms * sc.idle_light_share, 2),
        "idle_hours_per_day": sc.idle_hours_per_day,
        "execution_rate": sc.execution_rate,
        "p_excess_kw": round(p_excess_kw, 3),
        "baseline_loss_kwh_yr": round(baseline_unmitigated_kwh, 2),
        "saving_kwh_yr": round(delta_w_kwh, 2),
        "gross_saving_kzt_yr": round(delta_c_kzt, 2),
        "opex_kzt_yr": round(opex_kzt, 2),
        "net_effect_kzt_yr": round(net_effect_kzt, 2),
        "capex_kzt": round(capex_kzt, 2),
        "payback_years": round(payback_years, 2),
        "payback_months": round(payback_months, 1),
        "efficiency_coeff": round(eff_coeff, 2),
    }


def write_drawio_fig_4_1(drawio_path: str) -> None:
    """Генерирует схему этапов внедрения ИИС «ЭнергоКампус» в формате draw.io (.drawio XML)."""
    xml = """<mxfile host="app.diagrams.net" modified="2026-11-29T20:30:00.000Z" agent="EnergoCampus-M5" version="24.0.0" type="device">
  <diagram id="fig4_1_impl" name="Этапы внедрения ИИС ЭнергоКампус">
    <mxGraphModel dx="1200" dy="760" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1169" pageHeight="700" math="0" shadow="0">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <mxCell id="st1" value="Этап 1 (Недели 1–2)&#xa;Подготовка инфраструктуры и НСИ&#xa;• Развёртывание PostgreSQL 16 и Python API&#xa;• Загрузка реестра 6 аудиторий (72 ПК) и расписания" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#d8f3dc;strokeColor=#1b4332;fontSize=12;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="30" y="40" width="330" height="95" as="geometry"/>
        </mxCell>
        <mxCell id="st2" value="Этап 2 (Недели 3–4)&#xa;Монтаж и калибровка узлов ESP32&#xa;• Датчики тока SCT-013, температуры DS18B20, герконы&#xa;• Сверка замеров мощности с эталонным ваттметром" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dbeafe;strokeColor=#1e40af;fontSize=12;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="410" y="40" width="340" height="95" as="geometry"/>
        </mxCell>
        <mxCell id="st3" value="Этап 3 (Недели 5–6)&#xa;Пилотный контур в каб. № 204 (12 ПК)&#xa;• Сбор реального ряда ≥ 14 суток (336 ч)&#xa;• Дообучение GBR через POST /api/v1/ai/adapt" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#fef3c7;strokeColor=#b45309;fontSize=12;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="800" y="40" width="330" height="95" as="geometry"/>
        </mxCell>
        <mxCell id="st4" value="Этап 4 (Недели 7–9)&#xa;Тестовая эксплуатация на 6 классах&#xa;• Инструктаж лаборантов и энергетика&#xa;• Проверка критериев приёмки (MAE, ложные тревоги ≤ 5%)" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#ede9fe;strokeColor=#5b21b6;fontSize=12;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="800" y="200" width="330" height="95" as="geometry"/>
        </mxCell>
        <mxCell id="st5" value="Этап 5 (Неделя 10)&#xa;Перевод в постоянный рабочий режим&#xa;• Утверждение регламента обхода и уставок тарифа&#xa;• Ролевая эксплуатация (laborant, energomanager, sys_admin)" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#fce7f3;strokeColor=#9d174d;fontSize=12;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="410" y="200" width="340" height="95" as="geometry"/>
        </mxCell>
        <mxCell id="st6" value="Этап 6 (Недели 11–16+)&#xa;Масштабирование на учебные корпуса вуза&#xa;• Тиражирование на 30+ классов и интеграция с АСУ расписания&#xa;• Мониторинг дрейфа модели и верификация экономии по IPMVP" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#d8f3dc;strokeColor=#1b4332;fontSize=12;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="30" y="200" width="330" height="95" as="geometry"/>
        </mxCell>
        <mxCell id="e12" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;strokeWidth=2;strokeColor=#1b4332;" edge="1" parent="1" source="st1" target="st2"><mxGeometry relative="1" as="geometry"/></mxCell>
        <mxCell id="e23" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;strokeWidth=2;strokeColor=#1e40af;" edge="1" parent="1" source="st2" target="st3"><mxGeometry relative="1" as="geometry"/></mxCell>
        <mxCell id="e34" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;strokeWidth=2;strokeColor=#b45309;" edge="1" parent="1" source="st3" target="st4"><mxGeometry relative="1" as="geometry"/></mxCell>
        <mxCell id="e45" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;strokeWidth=2;strokeColor=#5b21b6;" edge="1" parent="1" source="st4" target="st5"><mxGeometry relative="1" as="geometry"/></mxCell>
        <mxCell id="e56" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;strokeWidth=2;strokeColor=#9d174d;" edge="1" parent="1" source="st5" target="st6"><mxGeometry relative="1" as="geometry"/></mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>"""
    with open(drawio_path, "w", encoding="utf-8") as f:
        f.write(xml)


def render_png_fig_4_1(png_path: str) -> None:
    """
    Рендерит комбинированную схему этапов внедрения и диаграмму Ганта (16 недель)
    при точном физическом размере ширины 170 мм (6.69 дюйма), чтобы шрифт 10+ pt
    сохранял кегль >= 10 pt в документе без уменьшения масштаба.
    """
    plt.rcParams["font.family"] = "Times New Roman"
    fig, ax = plt.subplots(figsize=(6.69, 3.10), dpi=300)

    stages = [
        ("Этап 6. Масштабирование (30+ классов)", 10, 6, "#2d6a4f", "Тиражирование, АСУ расписания"),
        ("Этап 5. Ввод в рабочий режим", 9, 1, "#9d174d", "Регламент СППР, уставки RBAC"),
        ("Этап 4. Тестовая эксплуатация (6 классов)", 6, 3, "#5b21b6", "Аттестация, тревоги ≤ 5 %"),
        ("Этап 3. Пилот в каб. № 204 (12 ПК)", 4, 2, "#b45309", "Ряд 14 сут., /api/v1/ai/adapt"),
        ("Этап 2. Монтаж и калибровка ESP32", 2, 2, "#1e40af", "Ток, климат, герконы, ваттметр"),
        ("Этап 1. Подготовка сервера, БД и НСИ", 0, 2, "#1b4332", "PostgreSQL 16 (14 табл.), слоты"),
    ]

    y_positions = np.arange(len(stages))
    for idx, (label, start_w, dur_w, color, deliverable) in enumerate(stages):
        ax.barh(idx, dur_w, left=start_w, height=0.56, color=color, alpha=0.88, edgecolor="#111111", linewidth=0.9)
        place_right = (start_w + dur_w) <= 9.0
        text_x = (start_w + dur_w + 0.25) if place_right else (start_w - 0.25)
        ha_align = "left" if place_right else "right"
        ax.text(
            text_x,
            idx,
            deliverable,
            va="center",
            ha=ha_align,
            fontsize=10.0,
            color="#111111",
            bbox=dict(boxstyle="round,pad=0.12", facecolor="#ffffff", edgecolor="none", alpha=0.88),
        )
        if idx > 0:
            prev_start, prev_dur = stages[idx][1], stages[idx][2]
            nxt_start = stages[idx - 1][1]
            ax.annotate(
                "",
                xy=(nxt_start, idx - 1 + 0.28),
                xytext=(prev_start + prev_dur, idx - 0.28),
                arrowprops=dict(arrowstyle="-|>", color="#333333", lw=1.0, mutation_scale=9),
            )

    ax.set_yticks(y_positions)
    ax.set_yticklabels([s[0] for s in stages], fontsize=10.0)
    ax.set_xticks(np.arange(0, 17, 2))
    ax.set_xticklabels([f"{w}" for w in range(0, 17, 2)], fontsize=10.0)
    ax.set_xlim(0, 16.6)
    ax.set_ylim(-0.6, len(stages) - 0.35)
    ax.set_xlabel("Календарные недели проекта внедрения (нед. 1–16)", fontsize=10.0)
    ax.grid(True, axis="x", linestyle="--", alpha=0.4)
    fig.tight_layout(pad=0.35)
    fig.savefig(png_path, dpi=300)
    plt.close(fig)


def render_png_fig_4_2(
    png_path: str,
    scenarios: List[ScenarioParams],
    capex_kzt: float,
    opex_kzt: float,
) -> None:
    """
    Рисунок 4.2: Линии сценариев чистого годового эффекта Э_год (а) и срока окупаемости T_ок (б)
    в зависимости от тарифа C_тар (25..45 тг/(кВт·ч)) при физическом размере ширины 170 мм (6.69 дюйма)
    и шрифте >= 10 pt.
    """
    plt.rcParams["font.family"] = "Times New Roman"
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(6.69, 2.85), dpi=300)

    tariffs = np.linspace(25.0, 45.0, 41)
    styles = {
        "conservative": ("#457b9d", "-.", "Консервативный"),
        "base": ("#1b4332", "-", "Базовый"),
        "optimistic": ("#b45309", "--", "Оптимистичный"),
    }

    handles, labels_leg = [], []
    for sc in scenarios:
        color, ls, label = styles[sc.code]
        net_vals = []
        pb_vals = []
        for tr in tariffs:
            res = compute_scenario_effect(sc, tariff_kzt=float(tr), capex_kzt=capex_kzt, opex_kzt=opex_kzt)
            net_vals.append(res["net_effect_kzt_yr"] / 1000.0)
            pb_vals.append(min(res["payback_years"], 8.0))
        (ln1,) = ax1.plot(tariffs, net_vals, color=color, linestyle=ls, linewidth=1.9, label=label)
        ax2.plot(tariffs, pb_vals, color=color, linestyle=ls, linewidth=1.9, label=label)
        handles.append(ln1)
        labels_leg.append(label)

    for ax in (ax1, ax2):
        ax.axvline(32.50, color="#555555", linestyle=":", linewidth=1.1)
        ax.axvline(38.90, color="#991b1b", linestyle=":", linewidth=1.1)
        ax.tick_params(labelsize=10.0)
        ax.grid(True, linestyle="--", alpha=0.35)

    ax1.text(32.3, 184, "32,5", fontsize=10.0, color="#333333", ha="right")
    ax1.text(39.2, 184, "38,9", fontsize=10.0, color="#991b1b", ha="left")
    ax1.set_title("а) Чистый эффект, тыс. тг/год", fontsize=10.5, fontweight="bold")
    ax1.set_xlabel("Тариф, тг/(кВт·ч)", fontsize=10.0)
    ax1.set_ylabel("Эффект, тыс. тг/год", fontsize=10.0)
    ax1.set_ylim(0, 202)

    ax2.axhline(3.0, color="#555555", linestyle="--", linewidth=0.9)
    ax2.text(25.4, 3.18, "Порог 3,0 года", fontsize=10.0, color="#333333")
    ax2.text(32.3, 7.1, "32,5", fontsize=10.0, color="#333333", ha="right")
    ax2.text(39.2, 7.1, "38,9", fontsize=10.0, color="#991b1b", ha="left")
    ax2.set_title("б) Срок окупаемости, лет", fontsize=10.5, fontweight="bold")
    ax2.set_xlabel("Тариф, тг/(кВт·ч)", fontsize=10.0)
    ax2.set_ylabel("Окупаемость, лет", fontsize=10.0)
    ax2.set_ylim(0, 7.9)

    fig.legend(handles, labels_leg, loc="upper center", ncol=3, fontsize=10.0, frameon=True, bbox_to_anchor=(0.5, 1.01))
    fig.tight_layout(rect=[0, 0, 1, 0.90], pad=0.35)
    fig.savefig(png_path, dpi=300)
    plt.close(fig)


def render_png_fig_4_3(
    png_path: str,
    tornado_rows: List[Dict[str, float]],
    base_net_kzt: float,
) -> None:
    """
    Рисунок 4.3: Торнадо-диаграмма чувствительности чистого годового эффекта базового сценария
    (ширина 170 мм = 6.69 дюйма, кегль всех подписей >= 10 pt).
    """
    plt.rcParams["font.family"] = "Times New Roman"
    fig, ax = plt.subplots(figsize=(6.69, 2.85), dpi=300)

    sorted_rows = sorted(tornado_rows, key=lambda r: r["swing_kzt"])
    labels = [r["short_label"] for r in sorted_rows]
    lows_k = [r["low_net_kzt"] / 1000.0 for r in sorted_rows]
    highs_k = [r["high_net_kzt"] / 1000.0 for r in sorted_rows]
    base_k = base_net_kzt / 1000.0

    def fmt_ru(val: float) -> str:
        return f"{val:.1f}".replace(".", ",")

    y_pos = np.arange(len(sorted_rows))
    for i, (lo, hi) in enumerate(zip(lows_k, highs_k)):
        left_min = min(lo, base_k)
        left_w = abs(base_k - lo)
        right_min = min(hi, base_k)
        right_w = abs(hi - base_k)
        ax.barh(i, left_w, left=left_min, height=0.55, color="#a8dadc", edgecolor="#1d3557", linewidth=0.9, label="Мин. параметра" if i == 0 else "")
        ax.barh(i, right_w, left=right_min, height=0.55, color="#52b788", edgecolor="#1b4332", linewidth=0.9, label="Макс. параметра" if i == 0 else "")
        lo_x = min(lo, hi)
        hi_x = max(lo, hi)
        ax.text(lo_x - 1.3, i, fmt_ru(lo_x), va="center", ha="right", fontsize=10.0)
        ax.text(hi_x + 1.3, i, fmt_ru(hi_x), va="center", ha="left", fontsize=10.0)

    ax.axvline(base_k, color="#991b1b", linestyle="--", linewidth=1.2, label=f"База: {fmt_ru(base_k)} тыс. тг")
    ax.set_yticks(y_pos)
    ax.set_yticklabels(labels, fontsize=10.0)
    ax.tick_params(axis="x", labelsize=10.0)
    ax.set_xlim(22, 108)
    ax.set_xlabel("Чистый годовой эффект в базовом сценарии, тыс. тенге/год", fontsize=10.0)
    ax.grid(True, axis="x", linestyle="--", alpha=0.35)
    handles_t, labels_t = ax.get_legend_handles_labels()
    fig.legend(handles_t, labels_t, loc="upper center", ncol=3, fontsize=10.0, frameon=True, bbox_to_anchor=(0.5, 1.01))

    fig.tight_layout(rect=[0, 0, 1, 0.90], pad=0.35)
    fig.savefig(png_path, dpi=300)
    plt.close(fig)


def run_live_end_to_end_trace() -> Dict[str, object]:
    """
    Выполняет реальный сквозной прогон на экземпляре EnergoCampusApplication
    для раздела 4.4: «сигнал телеметрии → оценка ИИ → рекомендация → действие лаборанта → журнал аудита».
    """
    fd, tmp_db = tempfile.mkstemp(suffix=".sqlite3")
    os.close(fd)
    os.remove(tmp_db)
    try:
        app = EnergoCampusApplication(db_path=tmp_db)
        headers_lab = {"Authorization": "Bearer demo-role-laborant"}

        # Шаг 1: Подача сигнала телеметрии (каб. 204, пары нет, оставлены 5 ПК и освещение, T=23.4 °C)
        telemetry_in = {
            "room_id": "204",
            "online": True,
            "occupied": False,
            "computers_on": 5,
            "total_pcs": 12,
            "light_on": True,
            "windows_open": 0,
            "door_open": True,
            "temp_c": 23.4,
            "event_note": "Контрольный замер после окончания 3-й пары",
        }
        code_tel, resp_tel = app.dispatch("POST", "/api/v1/telemetry", body=telemetry_in, headers=headers_lab)
        eval_out = resp_tel["evaluation"]

        # Найдём созданную рекомендацию для каб. 204
        recs = resp_tel["state"]["recommendations"]
        rec_204 = next(r for r in recs if str(r["room_id"]) == "204" and r["status"] == "new")
        rec_id = rec_204["recommendation_id"]

        # Шаг 2: Лаборант принимает рекомендацию в работу (status -> accepted)
        _, resp_acc = app.dispatch(
            "POST",
            "/api/v1/recommendations/action",
            body={"recommendation_id": rec_id, "status": "accepted", "operator_comment": "Принято дежурным лаборантом"},
            headers=headers_lab,
        )

        # Шаг 3: Лаборант отключает 5 ПК и свет и подтверждает исполнение (status -> completed)
        code_done, resp_done = app.dispatch(
            "POST",
            "/api/v1/recommendations/action",
            body={
                "recommendation_id": rec_id,
                "status": "completed",
                "operator_comment": "5 ПК и освещение в каб. 204 отключены, дверь закрыта",
            },
            headers=headers_lab,
        )
        room_after = next(r for r in resp_done["state"]["rooms"] if str(r["id"]) == "204")
        latest_events = resp_done["state"]["events"][:3]

        return {
            "http_telemetry_code": code_tel,
            "telemetry_input": telemetry_in,
            "ai_evaluation": {
                "state_class": eval_out["state_class"],
                "current_power_kw": eval_out["current_power_kw"],
                "baseline_forecast_kw": eval_out["baseline_forecast_kw"],
                "saving_potential_kwh_1h": eval_out["saving_potential_kwh_1h"],
                "saving_kwh_4h": eval_out["saving_kwh_4h"],
                "saving_potential_kzt_4h": eval_out["saving_potential_kzt_4h"],
                "confidence_score": eval_out["confidence_score"],
                "model_version": eval_out["model_version"],
                "action": eval_out["explanation"]["action"],
                "formula_trace": eval_out["explanation"]["formula_trace"],
                "xai_factors": eval_out["anomalies"][0]["xai_factors"] if eval_out.get("anomalies") else [],
            },
            "recommendation_id": rec_id,
            "recommendation_final": resp_done["recommendation"],
            "room_204_after_completion": {
                "state_class": room_after["state_class"],
                "pcs": room_after["pcs"],
                "light": room_after["light"],
                "power_kw": room_after["power_kw"],
                "saving_kwh_1h": room_after["saving_kwh_1h"],
            },
            "audit_log_head": latest_events,
        }
    finally:
        if os.path.exists(tmp_db):
            try:
                os.remove(tmp_db)
            except OSError:
                pass


def main() -> Dict[str, object]:
    n_rooms = len(ROOMS_CATALOG)
    n_pcs = sum(int(r["total_pcs"]) for r in ROOMS_CATALOG.values())
    pc_watts = float(DEFAULT_SETTINGS["pc_watts"])
    light_watts = float(DEFAULT_SETTINGS["light_watts"])
    base_tariff = float(DEFAULT_SETTINGS["tariff_kzt_kwh"])
    regional_budget_tariff = 38.90
    study_days = 250

    # Смета единовременных вложений на оснащение 6 классов (К_вн):
    # 6 узлов ESP32 (контроллер ESP32 + датчик тока SCT-013-030 + DS18B20 + 2 геркона + корпус/БП по 14 500 тг = 87 000 тг)
    # + расходные материалы монтажа и первичной калибровки (18 000 тг) = 105 000 тг.
    # Лицензии ПО = 0 тг (открытый стек Python, PostgreSQL 16, scikit-learn + собственная разработка).
    capex_6_rooms = 105_000.0
    # Годовые эксплуатационные расходы (C_эксп): электропитание 6 контроллеров ESP32 (~42 кВт·ч/год ≈ 1 367 тг)
    # + резерв замены датчиков/герконов и регламентной поверки (7 633 тг) = 9 000 тг/год.
    opex_6_rooms = 9_000.0

    scenarios = [
        ScenarioParams("conservative", "Консервативный", idle_pc_share=0.20, idle_light_share=0.35, idle_hours_per_day=2.0, execution_rate=0.75),
        ScenarioParams("base", "Базовый", idle_pc_share=0.30, idle_light_share=0.50, idle_hours_per_day=3.0, execution_rate=0.85),
        ScenarioParams("optimistic", "Оптимистичный", idle_pc_share=0.40, idle_light_share=0.65, idle_hours_per_day=4.0, execution_rate=0.92),
    ]

    scenario_results = [
        compute_scenario_effect(
            sc,
            n_rooms=n_rooms,
            n_pcs=n_pcs,
            pc_watts=pc_watts,
            light_watts=light_watts,
            tariff_kzt=base_tariff,
            study_days=study_days,
            capex_kzt=capex_6_rooms,
            opex_kzt=opex_6_rooms,
        )
        for sc in scenarios
    ]

    # Дополнительно посчитаем базовый сценарий при региональном бюджетном тарифе 38,90 тг/(кВт·ч)
    base_sc = scenarios[1]
    base_at_regional_tariff = compute_scenario_effect(
        base_sc,
        n_rooms=n_rooms,
        n_pcs=n_pcs,
        pc_watts=pc_watts,
        light_watts=light_watts,
        tariff_kzt=regional_budget_tariff,
        study_days=study_days,
        capex_kzt=capex_6_rooms,
        opex_kzt=opex_6_rooms,
    )

    # Оценка масштабирования на 30 компьютерных классов вуза (360 ПК) при базовом сценарии
    # CAPEX на 30 классов: 30 * 14 500 = 435 000 тг + монтаж/коммутация 65 000 тг = 500 000 тг; OPEX = 45 000 тг/год
    scale_30_rooms_base = compute_scenario_effect(
        base_sc,
        n_rooms=30,
        n_pcs=360,
        pc_watts=pc_watts,
        light_watts=light_watts,
        tariff_kzt=base_tariff,
        study_days=study_days,
        capex_kzt=500_000.0,
        opex_kzt=45_000.0,
    )

    # Матрица чувствительности базового сценария по сетке (тариф x длительность простоя)
    tariff_grid = [25.0, 32.5, 38.9, 45.0]
    hours_grid = [2.0, 3.0, 4.0]
    sensitivity_matrix = []
    for h_val in hours_grid:
        row_dict = {"idle_hours_per_day": h_val, "by_tariff": {}}
        for t_val in tariff_grid:
            sc_tmp = ScenarioParams("grid", "Сетка", base_sc.idle_pc_share, base_sc.idle_light_share, h_val, base_sc.execution_rate)
            r_tmp = compute_scenario_effect(sc_tmp, tariff_kzt=t_val, capex_kzt=capex_6_rooms, opex_kzt=opex_6_rooms)
            row_dict["by_tariff"][str(t_val)] = {
                "saving_kwh_yr": r_tmp["saving_kwh_yr"],
                "net_effect_kzt_yr": r_tmp["net_effect_kzt_yr"],
                "payback_years": r_tmp["payback_years"],
            }
        sensitivity_matrix.append(row_dict)

    # Однофакторный анализ чувствительности (Торнадо) вокруг базового сценария
    base_res = scenario_results[1]
    base_net = base_res["net_effect_kzt_yr"]

    def eval_custom(k_pc=0.30, h_idle=3.0, tariff=32.50, eta=0.85, days=250, opex=9_000.0):
        sc_c = ScenarioParams("tmp", "tmp", k_pc, base_sc.idle_light_share, h_idle, eta)
        return compute_scenario_effect(sc_c, tariff_kzt=tariff, study_days=days, capex_kzt=capex_6_rooms, opex_kzt=opex)

    tornado_specs = [
        ("Длительность простоя (2,0–4,0 ч/сут)", eval_custom(h_idle=2.0), eval_custom(h_idle=4.0)),
        ("Доля холостых ПК (0,20–0,40)", eval_custom(k_pc=0.20), eval_custom(k_pc=0.40)),
        ("Тариф (25,0–42,0 тг/(кВт·ч))", eval_custom(tariff=25.0), eval_custom(tariff=42.0)),
        ("Полнота отработки (0,70–0,95)", eval_custom(eta=0.70), eval_custom(eta=0.95)),
        ("Учебные дни в году (210–280 сут)", eval_custom(days=210), eval_custom(days=280)),
        ("Годовые затраты (6–12 тыс. тг)", eval_custom(opex=12_000.0), eval_custom(opex=6_000.0)),
    ]
    tornado_rows = []
    for label, r_lo, r_hi in tornado_specs:
        lo_n = r_lo["net_effect_kzt_yr"]
        hi_n = r_hi["net_effect_kzt_yr"]
        tornado_rows.append({
            "short_label": label,
            "low_net_kzt": lo_n,
            "high_net_kzt": hi_n,
            "low_payback_yr": r_lo["payback_years"],
            "high_payback_yr": r_hi["payback_years"],
            "swing_kzt": round(abs(hi_n - lo_n), 2),
        })

    # Генерация схем и графиков главы 4
    drawio_4_1 = os.path.join(FIG_DIR, "fig_4_1_implementation_stages.drawio")
    png_4_1 = os.path.join(FIG_DIR, "fig_4_1_implementation_stages.png")
    png_4_2 = os.path.join(FIG_DIR, "fig_4_2_scenarios_payback.png")
    png_4_3 = os.path.join(FIG_DIR, "fig_4_3_tornado_sensitivity.png")

    write_drawio_fig_4_1(drawio_4_1)
    render_png_fig_4_1(png_4_1)
    render_png_fig_4_2(png_4_2, scenarios, capex_6_rooms, opex_6_rooms)
    render_png_fig_4_3(png_4_3, tornado_rows, base_net)

    # Живой сквозной пример из прототипа для раздела 4.4
    e2e_trace = run_live_end_to_end_trace()

    installed_kw = round((n_pcs * pc_watts + n_rooms * light_watts) / 1000.0, 2)

    output = {
        "object_parameters": {
            "rooms_count": n_rooms,
            "total_pcs": n_pcs,
            "pc_watts": pc_watts,
            "light_watts": light_watts,
            "installed_power_kw": installed_kw,
            "conditional_tariff_kzt_kwh": base_tariff,
            "regional_budget_tariff_kzt_kwh": regional_budget_tariff,
            "study_days_per_year": study_days,
            "capex_6_rooms_kzt": capex_6_rooms,
            "opex_6_rooms_kzt_yr": opex_6_rooms,
        },
        "scenarios_6_rooms": scenario_results,
        "base_at_regional_budget_tariff_38_90": base_at_regional_tariff,
        "scaling_30_rooms_base": scale_30_rooms_base,
        "sensitivity_matrix_hours_x_tariff": sensitivity_matrix,
        "tornado_sensitivity": sorted(tornado_rows, key=lambda x: -x["swing_kzt"]),
        "live_e2e_trace_room_204": e2e_trace,
        "generated_files": [drawio_4_1, png_4_1, png_4_2, png_4_3],
    }

    out_json = os.path.join(DOCS_DIR, "effect_calc_results.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print("=== РАСЧЁТ УПРАВЛЕНЧЕСКОГО И ЭКОНОМИЧЕСКОГО ЭФФЕКТА (docs/effect_calc.py) ===")
    print(f"Объект: {n_rooms} классов, {n_pcs} ПК, P_уст = {installed_kw} кВт, D_год = {study_days} сут")
    print(f"CAPEX (6 классов) = {capex_6_rooms:,.2f} тг | OPEX = {opex_6_rooms:,.2f} тг/год | Условный тариф = {base_tariff:.2f} тг/(кВт·ч)")
    for sr in scenario_results:
        print(
            f"  [{sr['name_ru']:15s}] P_изб={sr['p_excess_kw']:.3f} кВт | ΔW={sr['saving_kwh_yr']:7.2f} кВт·ч/год | "
            f"ΔC={sr['gross_saving_kzt_yr']:9.2f} тг | Э_год={sr['net_effect_kzt_yr']:9.2f} тг | "
            f"T_ок={sr['payback_years']:.2f} г. ({sr['payback_months']:.1f} мес.) | E_р={sr['efficiency_coeff']:.2f}"
        )
    print(
        f"  [Базовый при тарифе Севказэнергосбыт 38,90 тг] ΔC={base_at_regional_tariff['gross_saving_kzt_yr']:.2f} тг | "
        f"Э_год={base_at_regional_tariff['net_effect_kzt_yr']:.2f} тг | T_ок={base_at_regional_tariff['payback_years']:.2f} г. ({base_at_regional_tariff['payback_months']:.1f} мес.)"
    )
    print(
        f"  [Масштабирование: 30 классов, 360 ПК] ΔW={scale_30_rooms_base['saving_kwh_yr']:.2f} кВт·ч/год | "
        f"Э_год={scale_30_rooms_base['net_effect_kzt_yr']:.2f} тг | T_ок={scale_30_rooms_base['payback_years']:.2f} г."
    )
    print(f"JSON сохранён: {out_json}")
    return output


if __name__ == "__main__":
    main()
