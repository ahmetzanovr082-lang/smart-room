# -*- coding: utf-8 -*-
"""
Генератор диаграмм в формате draw.io (.drawio XML) и растровых изображений PNG (300 DPI)
для Главы 3 отчёта ИИС «ЭнергоКампус» (Модуль 4):
- Рисунок 3.1: Блок-схема алгоритма работы гибридного интеллектуального модуля (fig_3_1_ai_algorithm.drawio / .png)
- Рисунок 3.2: UML-диаграмма последовательности интеграции и API-контракта (fig_3_2_uml_sequence.drawio / .png)
"""
import os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches
from matplotlib.patches import FancyBboxPatch, Polygon

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIG_DIR = os.path.join(BASE_DIR, "docs", "figures")
os.makedirs(FIG_DIR, exist_ok=True)


def write_drawio_fig_3_1(path: str) -> None:
    xml = """<mxfile host="app.diagrams.net" modified="2026-11-16T17:00:00.000Z" agent="EnergoCampus-Generator" version="24.0.0" type="device">
  <diagram id="fig3_1_algo" name="Алгоритм ИИ-модуля evaluate_room">
    <mxGraphModel dx="1200" dy="900" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="900" pageHeight="1100" math="0" shadow="0">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <mxCell id="n1" value="Начало: приём JSON-пакета телеметрии и уставок&#xa;(room_id, x1..x7, pc_watts, light_watts, tariff_kzt_kwh)" style="rounded=1;whiteSpace=wrap;html=1;arcSize=50;fillColor=#d8f3dc;strokeColor=#1b4332;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="220" y="20" width="440" height="50" as="geometry"/>
        </mxCell>
        <mxCell id="n2" value="Валидация контракта validate_telemetry_payload()&#xa;(проверка типов, границ VALIDATION_BOUNDS, 0 ≤ computers_on ≤ total_pcs)" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#f8f9fa;strokeColor=#343a40;" vertex="1" parent="1">
          <mxGeometry x="210" y="95" width="460" height="50" as="geometry"/>
        </mxCell>
        <mxCell id="n3" value="Шлюз GW-1:&#xa;Связь с контроллером&#xa;x7 (online == True)?" style="rhombus;whiteSpace=wrap;html=1;fillColor=#fff3cd;strokeColor=#b45309;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="315" y="170" width="250" height="90" as="geometry"/>
        </mxCell>
        <mxCell id="n4" value="Режим S0_OFFLINE (требование NFR-2):&#xa;current_power_kw = NULL; E = 0,00 кВт·ч/ч;&#xa;confidence = 0,0; блокировка ложной экономии" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#f8d7da;strokeColor=#842029;" vertex="1" parent="1">
          <mxGeometry x="20" y="185" width="260" height="65" as="geometry"/>
        </mxCell>
        <mxCell id="n5" value="Расчёт фактической мощности P_расч = (n_ПК·P_ПК + I_свет·P_свет)/1000&#xa;и извлечение 9 признаков X = _extract_feature_vector(x1..x7, hour, day)" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#e9ecef;strokeColor=#1b4332;" vertex="1" parent="1">
          <mxGeometry x="200" y="290" width="480" height="55" as="geometry"/>
        </mxCell>
        <mxCell id="n6" value="Регрессионный прогноз базового профиля нагрузки:&#xa;f_ML(X) = max(0; GBR.predict(X)) при I_зан = 1, иначе 0,00 кВт" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#d8f3dc;strokeColor=#1b4332;" vertex="1" parent="1">
          <mxGeometry x="210" y="370" width="460" height="50" as="geometry"/>
        </mxCell>
        <mxCell id="n7" value="Шлюз GW-2:&#xa;confidence ≥ 0,75&#xa;и I_зан == 1?" style="rhombus;whiteSpace=wrap;html=1;fillColor=#fff3cd;strokeColor=#b45309;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="320" y="445" width="240" height="85" as="geometry"/>
        </mxCell>
        <mxCell id="n8" value="α_ML = 1: расчёт избытка&#xa;ΔP_ML = max(0; P_расч − f_ML(X))" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#e2e3e5;strokeColor=#495057;" vertex="1" parent="1">
          <mxGeometry x="600" y="460" width="250" height="55" as="geometry"/>
        </mxCell>
        <mxCell id="n9" value="α_ML = 0: чистое правило расписания&#xa;E_правило = (1 − I_зан) · P_расч" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#e2e3e5;strokeColor=#495057;" vertex="1" parent="1">
          <mxGeometry x="35" y="460" width="250" height="55" as="geometry"/>
        </mxCell>
        <mxCell id="n10" value="Гибридная оценка потенциала экономии по формуле (1.1):&#xa;E(1ч) = (1 − I_зан)·P_расч + α_ML·ΔP_ML;  ΔW(4ч) = 4·E;  ΔC(4ч) = ΔW(4ч)·C_тар" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#cfe2ff;strokeColor=#084298;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="180" y="555" width="520" height="55" as="geometry"/>
        </mxCell>
        <mxCell id="n11" value="Шлюз GW-3: детекция нештатных ситуаций (energy, climate, window)&#xa;и декомпозиция вкладов факторов XAI (impact_kw, share_pct, formula_trace)" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#fff3cd;strokeColor=#b45309;" vertex="1" parent="1">
          <mxGeometry x="190" y="635" width="500" height="55" as="geometry"/>
        </mxCell>
        <mxCell id="n12" value="Присвоение класса состояния S ∈ {S1_OCCUPIED, S2_IDLE, S3_EXCESS, S0_OFFLINE},&#xa;запись в БД (ai_evaluation_runs, detected_anomalies, saving_recommendations) и возврат JSON" style="rounded=1;whiteSpace=wrap;html=1;arcSize=40;fillColor=#d8f3dc;strokeColor=#1b4332;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="180" y="715" width="520" height="60" as="geometry"/>
        </mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>"""
    with open(path, "w", encoding="utf-8") as f:
        f.write(xml)


def write_drawio_fig_3_2(path: str) -> None:
    xml = """<mxfile host="app.diagrams.net" modified="2026-11-16T17:00:00.000Z" agent="EnergoCampus-Generator" version="24.0.0" type="device">
  <diagram id="fig3_2_seq" name="UML Sequence API Contract">
    <mxGraphModel dx="1200" dy="900" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1100" pageHeight="850" math="0" shadow="0">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <mxCell id="p1" value="Дежурный лаборант /&#xa;Веб-интерфейс (app.js)" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#d8f3dc;strokeColor=#1b4332;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="40" y="30" width="170" height="50" as="geometry"/>
        </mxCell>
        <mxCell id="p2" value="REST API Сервер&#xa;(backend/server.py)" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#cfe2ff;strokeColor=#084298;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="260" y="30" width="170" height="50" as="geometry"/>
        </mxCell>
        <mxCell id="p3" value="Валидатор и RBAC&#xa;(backend/validators.py)" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#fff3cd;strokeColor=#b45309;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="480" y="30" width="170" height="50" as="geometry"/>
        </mxCell>
        <mxCell id="p4" value="ИИ-модуль EnergoAIEngine&#xa;(backend/ai_engine.py)" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#e2d9f3;strokeColor=#432874;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="700" y="30" width="180" height="50" as="geometry"/>
        </mxCell>
        <mxCell id="p5" value="СУБД (14 таблиц 3НФ)&#xa;(backend/db_manager.py)" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#f8d7da;strokeColor=#842029;fontStyle=1;" vertex="1" parent="1">
          <mxGeometry x="920" y="30" width="170" height="50" as="geometry"/>
        </mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>"""
    with open(path, "w", encoding="utf-8") as f:
        f.write(xml)


def render_png_fig_3_1(path: str) -> None:
    plt.rcParams["font.family"] = "DejaVu Sans"
    fig, ax = plt.subplots(figsize=(11.0, 9.8), dpi=300)
    ax.set_xlim(0, 102)
    ax.set_ylim(0, 100)
    ax.axis("off")

    def draw_box(x, y, w, h, text, bg="#f8f9fa", ec="#1b4332", rounded=False, bold=False, fontsize=8.6):
        style = f"round,pad=0.35,rounding_size={2.0 if rounded else 0.5}"
        patch = FancyBboxPatch((x - w / 2, y - h / 2), w, h, boxstyle=style, facecolor=bg, edgecolor=ec, linewidth=1.3, zorder=3)
        ax.add_patch(patch)
        ax.text(x, y, text, ha="center", va="center", fontsize=fontsize, fontweight="bold" if bold else "normal", color="#111111", linespacing=1.28, zorder=4)

    def draw_diamond(x, y, w, h, text, bg="#fff3cd", ec="#b45309", fontsize=8.3):
        pts = [[x, y + h / 2], [x + w / 2, y], [x, y - h / 2], [x - w / 2, y]]
        poly = Polygon(pts, closed=True, facecolor=bg, edgecolor=ec, linewidth=1.3, zorder=3)
        ax.add_patch(poly)
        ax.text(x, y, text, ha="center", va="center", fontsize=fontsize, fontweight="bold", color="#111111", linespacing=1.2, zorder=4)

    def arrow(x1, y1, x2, y2, label="", lx_off=0, ly_off=0, color="#222222"):
        ax.annotate("", xy=(x2, y2), xytext=(x1, y1), arrowprops=dict(arrowstyle="-|>", color=color, lw=1.25, mutation_scale=12), zorder=5)
        if label:
            ax.text((x1 + x2) / 2 + lx_off, (y1 + y2) / 2 + ly_off, label, fontsize=8.1, fontweight="bold", color=color if color != "#222222" else "#1b4332", ha="center", va="center", zorder=6)

    cx = 58  # Центр основного потока

    # Nodes
    draw_box(cx, 95, 60, 6.0, "НАЧАЛО: Приём пакета телеметрии и уставок\n(room_id, факторы x1..x7, pc_watts, light_watts, tariff_kzt_kwh)", bg="#d8f3dc", ec="#1b4332", rounded=True, bold=True)
    draw_box(cx, 85.5, 58, 6.4, "Шаг 1. Валидация контракта validate_telemetry_payload()\nПроверка типов, границ VALIDATION_BOUNDS и 0 ≤ computers_on ≤ total_pcs", bg="#f1f5f9", ec="#334155")
    arrow(cx, 91.7, cx, 89.0)

    # Error 422 branch (left of Step 1: Step 1 left edge is 58 - 29 = 29; Error box right edge is 11.5 + 9.5 = 21)
    draw_box(11.5, 85.5, 19, 6.4, "Ошибка HTTP 400/422\nВозврат JSON:\n{status:'error', code}", bg="#fee2e2", ec="#991b1b", fontsize=7.9)
    arrow(28.7, 85.5, 21.4, 85.5, "Ошибка", ly_off=1.8, color="#991b1b")

    draw_diamond(cx, 74.0, 32, 10.2, "Шлюз GW-1:\nСвязь с контроллером\nx7 (online == True)?")
    arrow(cx, 82.0, cx, 79.2, "Валидно", lx_off=4.5)

    # Offline branch (left of GW-1: GW-1 left tip is 58 - 16 = 42; Offline box centered at 19, w=25 -> right edge 31.5)
    draw_box(19, 74.0, 25, 8.6, "Класс S = S0_OFFLINE (NFR-2)\nP_расч = NULL; f_ML = NULL\nE(1ч) = 0,00 кВт·ч; ΔC(4ч) = 0 тг\nБлокировка ложной экономии", bg="#fde2e4", ec="#9d0208", fontsize=7.9)
    arrow(42.0, 74.0, 31.9, 74.0, "Нет (0)", ly_off=1.8, color="#9d0208")

    draw_box(cx, 62.0, 64, 6.6, "Шаг 2. Расчёт фактической мощности P_расч = (n_ПК·P_ПК + I_свет·P_свет)/1000\nФормирование вектора 9 признаков X = [total_pcs, occ, wknd, sin_h, cos_h, T, ΔT, win, P_ном]", bg="#e9f5ec", ec="#1b4332")
    arrow(cx, 68.8, cx, 65.6, "Да (1)", lx_off=3.8)

    draw_box(cx, 51.8, 64, 6.4, "Шаг 3. Вычисление регрессионного прогноза ансамбля GradientBoostingRegressor:\nf_ML(X) = max(0; GBR.predict(X)) при I_зан = 1;  f_ML(X) = 0,00 кВт при I_зан = 0", bg="#d8f3dc", ec="#1b4332")
    arrow(cx, 58.4, cx, 55.3)

    # GW-2: center=58, w=28 -> left tip=44, right tip=72
    draw_diamond(cx, 40.0, 28, 10.2, "Шлюз GW-2:\nconfidence ≥ 0,75\nи I_зан == 1?")
    arrow(cx, 48.3, cx, 45.2)

    # Left branch of GW-2: centered at 22, w=24 -> right edge = 34
    draw_box(22, 40.0, 24, 7.4, "Свободный класс (α_ML = 0)\nДетерминированное правило:\nE_правило = (1 − I_зан) · P_расч", bg="#fef9c3", ec="#a16207", fontsize=7.9)
    arrow(44.0, 40.0, 34.4, 40.0, "Нет", ly_off=1.8, color="#a16207")

    # Right branch of GW-2: centered at 88, w=23 -> left edge = 76.5
    draw_box(88, 40.0, 23, 7.4, "Занятый класс (α_ML = 1)\nИзбыток над нормой ИИ:\nΔP_ML = max(0; P_расч − f_ML)", bg="#e0f2fe", ec="#0369a1", fontsize=7.9)
    arrow(72.0, 40.0, 76.1, 40.0, "Да", ly_off=1.8, color="#0369a1")

    draw_box(cx, 28.0, 68, 6.6, "Шаг 4. Гибридный расчёт потенциала экономии по формуле (1.1):\nE(1ч) = (1 − I_зан)·P_расч + α_ML·ΔP_ML;   ΔW(4ч) = 4·E(1ч);   ΔC(4ч) = ΔW(4ч)·C_тар", bg="#dbeafe", ec="#1e40af", bold=True)
    ax.plot([22, 22, cx], [36.0, 33.3, 33.3], color="#222222", lw=1.2)
    ax.plot([88, 88, cx], [36.0, 33.3, 33.3], color="#222222", lw=1.2)
    arrow(cx, 33.3, cx, 31.6)

    draw_box(cx, 17.5, 68, 6.8, "Шаг 5 (Шлюз GW-3 и XAI). Детекция аномалий (energy, climate, window)\nДекомпозиция вкладов факторов xai_factors (impact_kw, share_pct) и трассировка formula_trace", bg="#fef3c7", ec="#b45309")
    arrow(cx, 24.4, cx, 21.2)

    draw_box(cx, 6.5, 72, 7.0, "КОНЕЦ: Присвоение класса S ∈ {S1_OCCUPIED, S2_IDLE, S3_EXCESS, S0_OFFLINE},\nтранзакционная запись в БД (ai_evaluation_runs, detected_anomalies, saving_recommendations)\nи возврат структурированного JSON-ответа клиенту", bg="#d8f3dc", ec="#1b4332", rounded=True, bold=True)
    arrow(cx, 13.8, cx, 10.3)

    # Connect S0_OFFLINE around the outside left margin (x = 4.5) to END node (left edge = 58 - 36 = 22)
    ax.plot([6.2, 4.2, 4.2, 21.6], [74.0, 74.0, 6.5, 6.5], color="#9d0208", lw=1.25, linestyle="--", zorder=2)
    ax.annotate("", xy=(21.7, 6.5), xytext=(20.0, 6.5), arrowprops=dict(arrowstyle="-|>", color="#9d0208", lw=1.25, mutation_scale=12), zorder=5)

    fig.tight_layout()
    fig.savefig(path, dpi=300, bbox_inches="tight")
    plt.close(fig)


def render_png_fig_3_2(path: str) -> None:
    plt.rcParams["font.family"] = "DejaVu Sans"
    fig, ax = plt.subplots(figsize=(11.4, 7.8), dpi=300)
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 100)
    ax.axis("off")

    participants = [
        (11, "Веб-интерфейс\n(app.js / SPA)", "#d8f3dc", "#1b4332"),
        (31, "Сервер REST API\n(server.py)", "#dbeafe", "#1e40af"),
        (51, "Валидатор и RBAC\n(validators.py)", "#fef3c7", "#b45309"),
        (71, "ИИ-модуль\n(ai_engine.py)", "#ede9fe", "#5b21b6"),
        (90, "Реляционная БД\n(14 таблиц 3НФ)", "#fce7f3", "#9d174d"),
    ]

    for x, label, bg, ec in participants:
        # Top box
        patch = FancyBboxPatch((x - 8.5, 91), 17, 7.2, boxstyle="round,pad=0.3,rounding_size=0.8", facecolor=bg, edgecolor=ec, lw=1.4)
        ax.add_patch(patch)
        ax.text(x, 94.6, label, ha="center", va="center", fontsize=8.3, fontweight="bold", color="#111111")
        # Lifeline
        ax.plot([x, x], [6, 91], color="#64748b", linestyle="--", lw=1.0, zorder=1)
        # Bottom box
        patch_b = FancyBboxPatch((x - 8.5, 1.0), 17, 5.0, boxstyle="round,pad=0.2,rounding_size=0.6", facecolor=bg, edgecolor=ec, lw=1.1)
        ax.add_patch(patch_b)
        ax.text(x, 3.5, label.split("\n")[0], ha="center", va="center", fontsize=7.8, fontweight="bold", color="#111111")

    def msg(x1, x2, y, text, dashed=False, color="#1e293b"):
        style = "<|-" if x2 < x1 else "-|>"
        ls = "--" if dashed else "-"
        ax.annotate(
            "", xy=(x2, y), xytext=(x1, y),
            arrowprops=dict(arrowstyle="-|>", color=color, lw=1.25, linestyle=ls, mutation_scale=11),
            zorder=4,
        )
        mx = (x1 + x2) / 2
        ax.text(
            mx, y + 1.35, text, ha="center", va="bottom", fontsize=7.7, fontweight="bold" if not dashed else "normal",
            color=color, bbox=dict(boxstyle="round,pad=0.15", facecolor="#ffffff", edgecolor="none", alpha=0.88), zorder=5
        )

    # Sequence steps
    msg(11, 31, 85, "1: POST /api/v1/telemetry (или /api/v1/ai/evaluate) + JSON {room_id, x1..x7}")
    msg(31, 51, 79, "2: check_role_permission(token) + validate_telemetry_payload(body)")
    msg(51, 31, 73, "2a: [Ошибка валидации / RBAC] ValidationError (HTTP 401 / 403 / 422)", dashed=True, color="#b91c1c")
    msg(51, 31, 67, "3: Пакет валидирован (validated_payload)", dashed=True, color="#15803d")
    msg(31, 90, 61, "4: process_telemetry_and_evaluate() -> проверка дедупликации (boot_id, seq)")
    msg(90, 71, 55, "5: evaluate_room(payload, settings) -> расчёт P_расч и признаков X")
    msg(71, 71, 49, "")
    ax.text(71, 49.3, "6: Прогноз f_ML(X) = GBR.predict(X),\nформула (1.1), детекция аномалий и XAI", ha="center", va="center", fontsize=7.5, bbox=dict(boxstyle="round,pad=0.3", facecolor="#ede9fe", edgecolor="#5b21b6", lw=1.0), zorder=6)
    msg(71, 90, 42, "7: Возврат результата оценки {state_class, saving_kwh_4h, anomalies, explanation}", dashed=True, color="#5b21b6")
    msg(90, 90, 35.5, "")
    ax.text(90, 35.5, "8: Транзакция SQL (INSERT):\ntelemetry_measurements,\nai_evaluation_runs,\ndetected_anomalies,\nsaving_recommendations", ha="center", va="center", fontsize=7.2, bbox=dict(boxstyle="round,pad=0.3", facecolor="#fce7f3", edgecolor="#9d174d", lw=1.0), zorder=6)
    msg(90, 31, 27, "9: Сводный объект evaluation + актуальный срез state (6 кабинетов)", dashed=True, color="#0f5132")
    msg(31, 11, 21, "10: HTTP 200 OK JSON {status:'ok', evaluation, state}", dashed=True, color="#1e40af")
    msg(11, 31, 14.5, "11: Подтверждение лаборанта POST /api/v1/recommendations/action {status:'completed'}")
    msg(31, 90, 9.5, "12: UPDATE saving_recommendations (processed_at), workstations_devices, system_events_log")

    fig.tight_layout()
    fig.savefig(path, dpi=300, bbox_inches="tight")
    plt.close(fig)


if __name__ == "__main__":
    d1_drawio = os.path.join(FIG_DIR, "fig_3_1_ai_algorithm.drawio")
    d1_png = os.path.join(FIG_DIR, "fig_3_1_ai_algorithm.png")
    d2_drawio = os.path.join(FIG_DIR, "fig_3_2_uml_sequence.drawio")
    d2_png = os.path.join(FIG_DIR, "fig_3_2_uml_sequence.png")

    write_drawio_fig_3_1(d1_drawio)
    render_png_fig_3_1(d1_png)
    write_drawio_fig_3_2(d2_drawio)
    render_png_fig_3_2(d2_png)
    print("Generated drawio and png files:", d1_drawio, d1_png, d2_drawio, d2_png)
