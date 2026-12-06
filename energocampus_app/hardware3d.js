/* ==========================================================================
 * hardware3d.js — Интерактивный 3D-стенд аппаратных узлов и датчиков
 * ИИС «ЭнергоКампус» (Three.js r128 UMD, процедурные модели без внешних ассетов)
 * ========================================================================== */
(function () {
  'use strict';

  const MODELS_META = {
    esp32: {
      id: 'esp32',
      tabLabel: 'ESP32-WROOM-32',
      tabFactor: 'x7',
      badge: 'Контроллер узла аудитории · Фактор x7',
      title: 'Микроконтроллер ESP32-WROOM-32',
      desc: 'Центральный узел сбора телеметрии компьютерного класса (узлы ESP32-A-201 … ESP32-A-305). Опрашивает датчики каждые 5 с, присваивает номер пакета sequence и передаёт JSON-срез по Wi-Fi в REST API.',
      normalPill: 'ONLINE · Связь активна (is_online = true, пакеты каждые 5 с)',
      trigPill: 'S0_OFFLINE · Обрыв связи Wi-Fi (расчёт экономии заблокирован, NFR-2)',
      specs: [
        ['Фактор модели ИИС', '<code>x7</code> — статус связи и метка времени (heartbeat)'],
        ['Интерфейсы и радиоканал', 'Wi-Fi 802.11 b/g/n (2,4 ГГц), 1-Wire, I²C, ADC 12 бит, GPIO'],
        ['Идентификаторы в проекте', '<code>ESP32-A-201</code> … <code>ESP32-A-305</code> (6 классов)'],
        ['Привязка к таблицам БД', '<code>room_controllers.is_online</code>, <code>boot_id</code>, <code>sequence</code>']
      ],
      parts: ['Экран ESP32-WROOM-32', 'PCB-антенна 2,4 ГГц', 'Мост CP2102 USB-UART', '38 пинов GPIO', 'Кнопки EN / BOOT', 'Индикатор статуса связи'],
      defaultCam: { theta: 0.62, phi: 0.98, radius: 6.2 }
    },
    door_mc38: {
      id: 'door_mc38',
      tabLabel: 'Геркон двери MC-38',
      tabFactor: 'x6',
      badge: 'Магнитоконтактный датчик входа · Фактор x6',
      title: 'Датчик открытия двери MC-38 (геркон)',
      desc: 'Фиксирует состояние входной двери компьютерного класса. Состоит из герметичного магнитоуправляемого контакта на дверной коробке и постоянного неодимового магнита на полотне двери.',
      normalPill: 'Дверь закрыта · Контакт замкнут (door_open = false, зазор 4 мм)',
      trigPill: 'Дверь открыта · Размыкание геркона (door_open = true, зазор > 18 мм)',
      specs: [
        ['Фактор модели ИИС', '<code>x6</code> — состояние входной двери (<code>door_open</code>)'],
        ['Принцип и порог срабатывания', 'Сухой контакт (NC геркон), порог размыкания 15–18 мм'],
        ['Подключение к ESP32', 'Дискретный вход GPIO с подтяжкой <code>INPUT_PULLUP</code>'],
        ['Привязка к таблицам БД', '<code>telemetry_measurements.door_is_open</code> (BOOLEAN)']
      ],
      parts: ['Корпус геркона ABS', 'Ответный магнит NdFeB', 'Двухжильный шлейф', 'Дверная коробка и полотно'],
      defaultCam: { theta: 0.55, phi: 1.12, radius: 6.0 }
    },
    window_mc38: {
      id: 'window_mc38',
      tabLabel: 'Датчик окна MC-38',
      tabFactor: 'x6',
      badge: 'Контроль фрамуги и теплопотерь · Фактор x6',
      title: 'Датчик открытия окна MC-38 на створке',
      desc: 'Контролирует закрытие оконных створок аудитории. В связке с датчиком температуры выявляет нецелевое выхолаживание пустого кабинета (сценарий кабинета № 302 при T < 18 °C).',
      normalPill: 'Окно закрыто · Тепловой контур в норме (windows_open = 0)',
      trigPill: 'Окно открыто · Угроза выхолаживания класса (windows_open = 1, каб. 302)',
      specs: [
        ['Фактор модели ИИС', '<code>x6</code> — число открытых окон (<code>windows_open: 0..10</code>)'],
        ['Роль в правилах XAI', 'Детекция климатической аномалии при <code>T &lt; 18 °C</code> или пустом классе'],
        ['Тип исполнения', 'Накладной магнитоконтактный извещатель на ПВХ-профиль'],
        ['Привязка к таблицам БД', '<code>open_windows_count</code>, <code>detected_anomalies (climate)</code>']
      ],
      parts: ['Оконная ПВХ-рама', 'Откидная створка со стеклопакетом', 'Поворотная ручка', 'Пара геркон + магнит MC-38'],
      defaultCam: { theta: 0.52, phi: 1.18, radius: 6.6 }
    },
    light_module: {
      id: 'light_module',
      tabLabel: 'Реле света + BH1750',
      tabFactor: 'x2',
      badge: 'Контроль линии освещения 120 Вт · Фактор x2',
      title: 'Релейный модуль SRD-05VDC и люксметр BH1750',
      desc: 'Цифровой датчик освещённости BH1750 определяет фактический световой поток в классе, а релейный модуль с опторазвязкой позволяет коммутировать линию светильников (120 Вт) по подтверждению лаборанта.',
      normalPill: 'Освещение выключено · Нагрузка 0 Вт (light_on = false, фон 45 лк)',
      trigPill: 'Освещение включено · Нагрузка 120 Вт (light_on = true, световой поток 420 лк)',
      specs: [
        ['Фактор модели ИИС', '<code>x2</code> — статус линии света (120 Вт в расчёте XAI)'],
        ['Диапазон и интерфейс', 'BH1750: <code>1–65 535 лк</code> (шина I²C) · Реле: <code>10 А / 250 В~</code>'],
        ['Контур безопасности СППР', 'Коммутация только после подтверждения человека (шаг BP-11)'],
        ['Привязка к таблицам БД', '<code>light_is_on</code>, <code>system_settings_tariffs.light_watts</code>']
      ],
      parts: ['Реле SRD-05VDC-SL-C', 'Клеммник NO/COM/NC', 'Оптопара PC817', 'Датчик света GY-302 (BH1750)', 'Световой индикатор линии'],
      defaultCam: { theta: 0.58, phi: 1.02, radius: 6.3 }
    },
    temp_current: {
      id: 'temp_current',
      tabLabel: 'DS18B20 + Ток SCT-013',
      tabFactor: 'x1 · x5',
      badge: 'Измерение тока ПК и микроклимата · Факторы x1, x5',
      title: 'Термодатчик DS18B20 и трансформатор тока SCT-013-030',
      desc: 'Бесконтактная разъёмная клипса SCT-013-030 измеряет переменный ток вводной линии рабочих станций ПК без разрыва цепи, а цифровой зонд DS18B20 контролирует температуру воздуха в диапазоне нормы [18; 26] °C.',
      normalPill: 'Норма · T = 21,8 °C, ток линии 2,0 А (2 ПК · 0,30 кВт)',
      trigPill: 'Импульс нагрузки и перегрев · T = 27,4 °C, ток 8,2 А (12 ПК · 1,80 кВт)',
      specs: [
        ['Факторы модели ИИС', '<code>x1</code> (активные ПК / мощность) и <code>x5</code> (<code>temp_c</code>)'],
        ['Метрология датчиков', 'DS18B20: <code>[-10; +55] °C</code> (±0,5 °C) · SCT-013: <code>0–30 А → 0–1 В</code>'],
        ['Роль в регрессоре GBR', 'Признаки <code>temp_c</code>, <code>temp_deviation</code> и сверка <code>P_расч</code>'],
        ['Привязка к таблицам БД', '<code>temp_celsius</code>, <code>active_pcs_count</code>, <code>calc_power_kw</code>']
      ],
      parts: ['Разъёмный магнитопровод SCT-013-030', 'Силовой кабель линии ПК', 'Гильза DS18B20 из нерж. стали', 'Штекер 3,5 мм / шлейф 1-Wire'],
      defaultCam: { theta: 0.48, phi: 1.08, radius: 6.5 }
    }
  };

  let activeModelKey = 'esp32';
  let autoRotate = true;
  let isTriggered = false;
  let animProgress = 0; // 0..1 плавная интерполяция тестового срабатывания

  let renderer = null;
  let scene = null;
  let camera = null;
  let modelRoot = null;
  let currentRefs = {};
  let rafId = null;
  let resizeObserver = null;
  let hostEl = null;

  // Сферические координаты камеры (с плавным демпфированием)
  const camSpherical = { theta: 0.62, phi: 0.98, radius: 6.2 };
  const camTarget = { theta: 0.62, phi: 0.98, radius: 6.2 };
  let isDragging = false;
  let lastPtr = { x: 0, y: 0 };
  let pinchDist = 0;

  function isWebGLSupported() {
    if (typeof window.THREE === 'undefined') return false;
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl')));
    } catch (e) {
      return false;
    }
  }

  function makeLabelTexture(lines, opts) {
    const o = Object.assign({ w: 256, h: 128, bg: '#d8dee0', fg: '#1d2924', border: '#aeb8b4', fontSize: 22, subSize: 15 }, opts || {});
    const cv = document.createElement('canvas');
    cv.width = o.w;
    cv.height = o.h;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = o.bg;
    ctx.fillRect(0, 0, o.w, o.h);
    if (o.border) {
      ctx.strokeStyle = o.border;
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, o.w - 8, o.h - 8);
    }
    ctx.fillStyle = o.fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const midY = o.h / 2;
    if (lines.length === 1) {
      ctx.font = `700 ${o.fontSize}px Consolas, monospace`;
      ctx.fillText(lines[0], o.w / 2, midY);
    } else {
      const startY = midY - ((lines.length - 1) * (o.subSize + 6)) / 2;
      lines.forEach((ln, idx) => {
        ctx.font = idx === 0 ? `700 ${o.fontSize}px Consolas, sans-serif` : `500 ${o.subSize}px Consolas, sans-serif`;
        ctx.fillText(ln, o.w / 2, startY + idx * (o.subSize + 7));
      });
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.anisotropy = 4;
    return tex;
  }

  function makeCalloutSprite(text) {
    const cv = document.createElement('canvas');
    cv.width = 320;
    cv.height = 64;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = 'rgba(23, 62, 48, 0.88)';
    const r = 14, x = 8, y = 8, w = 304, h = 48;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#9fd1b2';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#f2f9f1';
    ctx.font = '600 20px "Golos Text", Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 160, 32);

    const tex = new THREE.CanvasTexture(cv);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(1.75, 0.35, 1);
    return sp;
  }

  function disposeGroup(grp) {
    if (!grp) return;
    grp.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (m.map) m.map.dispose();
          m.dispose();
        });
      }
    });
  }

  // =========================================================================
  // Построение 5 процедурных инженерных 3D-моделей
  // =========================================================================

  function buildESP32Model(group) {
    const refs = {};
    const pcbMat = new THREE.MeshStandardMaterial({ color: 0x192822, roughness: 0.62, metalness: 0.15 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xd9a83e, roughness: 0.28, metalness: 0.88 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xcbd3d6, roughness: 0.25, metalness: 0.82 });
    const chipMat = new THREE.MeshStandardMaterial({ color: 0x1e2224, roughness: 0.5, metalness: 0.2 });
    const plasticHdr = new THREE.MeshStandardMaterial({ color: 0x161918, roughness: 0.8 });

    // Плата текстолита
    const pcb = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.12, 4.35), pcbMat);
    group.add(pcb);

    // Зона PCB-антенны в верхней части + золотистая змейка антенны
    const antBase = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.125, 0.68), new THREE.MeshStandardMaterial({ color: 0x111a16, roughness: 0.7 }));
    antBase.position.set(0, 0.002, -1.8);
    group.add(antBase);

    for (let i = 0; i < 4; i++) {
      const seg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.02, 0.46), goldMat);
      seg.position.set(-0.52 + i * 0.28, 0.07, -1.82);
      group.add(seg);
    }
    const antTopBar = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.02, 0.06), goldMat);
    antTopBar.position.set(-0.1, 0.07, -2.02);
    group.add(antTopBar);

    // Металлический экран ESP32-WROOM-32 с гравировкой
    const shieldTex = makeLabelTexture(['ESP32-WROOM-32', 'Wi-Fi · BLE · 2.4GHz', 'SKU NODE'], {
      w: 256, h: 256, bg: '#cfd6d8', fg: '#22312b', border: '#9aa5a8', fontSize: 22, subSize: 16
    });
    const shieldMats = [
      metalMat, metalMat,
      new THREE.MeshStandardMaterial({ map: shieldTex, roughness: 0.3, metalness: 0.75 }),
      metalMat, metalMat, metalMat
    ];
    const shield = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.28, 1.75), shieldMats);
    shield.position.set(0, 0.2, -0.55);
    group.add(shield);

    // Мост USB-UART CP2102 и стабилизатор AMS1117
    const cp2102 = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.46), chipMat);
    cp2102.position.set(-0.28, 0.1, 0.82);
    group.add(cp2102);

    const ams = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.11, 0.24), chipMat);
    ams.position.set(0.42, 0.1, 0.78);
    group.add(ams);

    // Разъём USB-C / Micro-USB на нижнем торце
    const usb = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.26, 0.56), metalMat);
    usb.position.set(0, 0.16, 2.02);
    group.add(usb);
    const usbSlot = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.1, 0.12), chipMat);
    usbSlot.position.set(0, 0.16, 2.26);
    group.add(usbSlot);

    // Тактовые микрокнопки EN и BOOT по бокам от USB
    [-0.68, 0.68].forEach((bx) => {
      const btnBase = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.34), metalMat);
      btnBase.position.set(bx, 0.1, 1.68);
      group.add(btnBase);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.09, 16), chipMat);
      cap.position.set(bx, 0.16, 1.68);
      group.add(cap);
    });

    // Две гребёнки золотистых пинов (2 x 19)
    const pinGeom = new THREE.BoxGeometry(0.055, 0.72, 0.055);
    const hdrGeom = new THREE.BoxGeometry(0.18, 0.18, 3.82);
    [-1.02, 1.02].forEach((hx) => {
      const hdr = new THREE.Mesh(hdrGeom, plasticHdr);
      hdr.position.set(hx, -0.14, 0.08);
      group.add(hdr);
      for (let p = 0; p < 19; p++) {
        const pin = new THREE.Mesh(pinGeom, goldMat);
        pin.position.set(hx, -0.22, -1.72 + p * 0.2);
        group.add(pin);
      }
    });

    // Монтажные отверстия с медным ободком по углам
    const ringGeom = new THREE.RingGeometry(0.07, 0.13, 20);
    ringGeom.rotateX(-Math.PI / 2);
    [[-0.95, -2.0], [0.95, -2.0], [-0.95, 2.0], [0.95, 2.0]].forEach(([mx, mz]) => {
      const ring = new THREE.Mesh(ringGeom, goldMat);
      ring.position.set(mx, 0.065, mz);
      group.add(ring);
    });

    // Индикаторы: красный PWR и зелёный/янтарный STATUS LED
    const pwrLedMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.75 });
    const pwrLed = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.09), pwrLedMat);
    pwrLed.position.set(-0.42, 0.1, 1.32);
    group.add(pwrLed);

    const statusLedMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.2 });
    const statusLed = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 16), statusLedMat);
    statusLed.position.set(0.42, 0.12, 1.32);
    group.add(statusLed);

    const ledLight = new THREE.PointLight(0x22c55e, 0.9, 2.5);
    ledLight.position.set(0.42, 0.35, 1.32);
    group.add(ledLight);

    const sp1 = makeCalloutSprite('ESP32-WROOM-32 (Wi-Fi)');
    sp1.position.set(0, 0.85, -0.55);
    group.add(sp1);

    const sp2 = makeCalloutSprite('Индикатор связи x7');
    sp2.position.set(0.85, 0.62, 1.35);
    group.add(sp2);

    refs.statusLedMat = statusLedMat;
    refs.ledLight = ledLight;
    refs.calloutStatus = sp2;
    return refs;
  }

  function buildDoorMC38Model(group) {
    const refs = {};
    const jambMat = new THREE.MeshStandardMaterial({ color: 0xe3e8e1, roughness: 0.82 });
    const doorWoodMat = new THREE.MeshStandardMaterial({ color: 0xd5dec9, roughness: 0.68 });
    const sensorWhiteMat = new THREE.MeshStandardMaterial({ color: 0xfafcfb, roughness: 0.35, metalness: 0.05 });
    const wireRedMat = new THREE.MeshStandardMaterial({ color: 0xc2413b, roughness: 0.6 });
    const wireBlkMat = new THREE.MeshStandardMaterial({ color: 0x222926, roughness: 0.6 });

    // Фрагмент дверного косяка (неподвижная часть слева)
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(1.15, 3.6, 0.65), jambMat);
    jamb.position.set(-1.15, 0.1, 0);
    group.add(jamb);

    const headerBar = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.45, 0.65), jambMat);
    headerBar.position.set(0.15, 2.05, 0);
    group.add(headerBar);

    // Неподвижный корпус геркона MC-38 на косяке
    const mcTex = makeLabelTexture(['MC-38', 'REED NC'], { w: 192, h: 96, bg: '#f8faf8', fg: '#23654e', border: '#d5e0d6', fontSize: 24, subSize: 16 });
    const reedBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 1.25, 0.36),
      [sensorWhiteMat, sensorWhiteMat, sensorWhiteMat, sensorWhiteMat, new THREE.MeshStandardMaterial({ map: mcTex, roughness: 0.35 }), sensorWhiteMat]
    );
    reedBox.position.set(-0.82, 0.55, 0.48);
    group.add(reedBox);

    // Ушки крепления геркона + шурупы
    [1.26, -0.16].forEach((ey) => {
      const ear = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.12), sensorWhiteMat);
      ear.position.set(-0.82, ey, 0.36);
      group.add(ear);
    });

    // Двухжильный провод от геркона вверх к кабель-каналу ESP32
    const wRed = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.2, 12), wireRedMat);
    wRed.position.set(-0.88, 1.65, 0.44);
    group.add(wRed);
    const wBlk = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.2, 12), wireBlkMat);
    wBlk.position.set(-0.76, 1.65, 0.44);
    group.add(wBlk);

    // Индикатор замкнутости цепи на коробке
    const indMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 0.95 });
    const indBulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 16), indMat);
    indBulb.position.set(-1.15, 1.5, 0.38);
    group.add(indBulb);

    // Шарнирный узел полотна двери (поворачивается вокруг петли справа или отъезжает при открытии)
    const doorPivot = new THREE.Group();
    doorPivot.position.set(1.85, 0.05, 0);
    group.add(doorPivot);

    const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(2.35, 3.45, 0.48), doorWoodMat);
    doorLeaf.position.set(-1.18, 0, 0);
    doorPivot.add(doorLeaf);

    // Ответный магнит MC-38 на полотне двери
    const magTex = makeLabelTexture(['MAGNET', 'NdFeB'], { w: 192, h: 96, bg: '#f8faf8', fg: '#4b6355', border: '#d5e0d6', fontSize: 22, subSize: 16 });
    const magBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 1.25, 0.36),
      [sensorWhiteMat, sensorWhiteMat, sensorWhiteMat, sensorWhiteMat, new THREE.MeshStandardMaterial({ map: magTex, roughness: 0.35 }), sensorWhiteMat]
    );
    magBox.position.set(-2.12, 0.5, 0.42);
    doorPivot.add(magBox);

    // Линия магнитного поля между герконом и магнитом
    const fluxMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 0.8, transparent: true, opacity: 0.85 });
    const fluxBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.48, 12), fluxMat);
    fluxBeam.rotation.z = Math.PI / 2;
    fluxBeam.position.set(-0.55, 0.55, 0.48);
    group.add(fluxBeam);

    const sp1 = makeCalloutSprite('Геркон MC-38 + Магнит');
    sp1.position.set(-0.45, 1.35, 0.85);
    group.add(sp1);

    refs.doorPivot = doorPivot;
    refs.indMat = indMat;
    refs.fluxBeam = fluxBeam;
    refs.fluxMat = fluxMat;
    return refs;
  }

  function buildWindowMC38Model(group) {
    const refs = {};
    const pvcMat = new THREE.MeshStandardMaterial({ color: 0xf4f7f4, roughness: 0.42 });
    const glassMat = new THREE.MeshPhysicalMaterial
      ? new THREE.MeshPhysicalMaterial({ color: 0xbde0ec, transparent: true, opacity: 0.42, roughness: 0.1, metalness: 0.05 })
      : new THREE.MeshStandardMaterial({ color: 0xbde0ec, transparent: true, opacity: 0.42, roughness: 0.15 });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0xc2cbc6, roughness: 0.3, metalness: 0.72 });
    const sensorMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });

    // Внешняя оконная ПВХ-рама
    const frameW = 3.2, frameH = 3.5, thick = 0.28, depth = 0.42;
    const topF = new THREE.Mesh(new THREE.BoxGeometry(frameW, thick, depth), pvcMat);
    topF.position.set(0, frameH / 2 - thick / 2, 0);
    group.add(topF);
    const botF = new THREE.Mesh(new THREE.BoxGeometry(frameW, thick + 0.08, depth + 0.22), pvcMat); // подоконный выступ
    botF.position.set(0, -frameH / 2 + thick / 2, 0.08);
    group.add(botF);
    const leftF = new THREE.Mesh(new THREE.BoxGeometry(thick, frameH, depth), pvcMat);
    leftF.position.set(-frameW / 2 + thick / 2, 0, 0);
    group.add(leftF);
    const rightF = new THREE.Mesh(new THREE.BoxGeometry(thick, frameH, depth), pvcMat);
    rightF.position.set(frameW / 2 - thick / 2, 0, 0);
    group.add(rightF);

    // Неподвижный геркон MC-38 на верхнем профиле рамы
    const reedSensor = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.22, 0.26), sensorMat);
    reedSensor.position.set(0.65, frameH / 2 - 0.14, 0.3);
    group.add(reedSensor);

    // Откидная створка (вращается вокруг нижней оси)
    const sashPivot = new THREE.Group();
    sashPivot.position.set(0, -frameH / 2 + thick + 0.04, 0.08);
    group.add(sashPivot);

    const sashW = frameW - thick * 1.6, sashH = frameH - thick * 1.7, sBar = 0.22;
    const sTop = new THREE.Mesh(new THREE.BoxGeometry(sashW, sBar, 0.28), pvcMat);
    sTop.position.set(0, sashH - sBar / 2, 0);
    sashPivot.add(sTop);
    const sBot = new THREE.Mesh(new THREE.BoxGeometry(sashW, sBar, 0.28), pvcMat);
    sBot.position.set(0, sBar / 2, 0);
    sashPivot.add(sBot);
    const sL = new THREE.Mesh(new THREE.BoxGeometry(sBar, sashH, 0.28), pvcMat);
    sL.position.set(-sashW / 2 + sBar / 2, sashH / 2, 0);
    sashPivot.add(sL);
    const sR = new THREE.Mesh(new THREE.BoxGeometry(sBar, sashH, 0.28), pvcMat);
    sR.position.set(sashW / 2 - sBar / 2, sashH / 2, 0);
    sashPivot.add(sR);

    const pane = new THREE.Mesh(new THREE.BoxGeometry(sashW - sBar * 1.8, sashH - sBar * 1.8, 0.08), glassMat);
    pane.position.set(0, sashH / 2, 0);
    sashPivot.add(pane);

    // Ручка створки
    const handlePivot = new THREE.Group();
    handlePivot.position.set(sashW / 2 - sBar / 2, sashH * 0.52, 0.18);
    sashPivot.add(handlePivot);
    const hBase = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.08), handleMat);
    handlePivot.add(hBase);
    const hGrip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.55, 0.09), handleMat);
    hGrip.position.set(0, -0.22, 0.1);
    handlePivot.add(hGrip);

    // Ответный магнит MC-38 на верхнем крае створки
    const sashMag = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.2, 0.24), sensorMat);
    sashMag.position.set(0.65, sashH - 0.1, 0.22);
    sashPivot.add(sashMag);

    // Индикатор холодного потока / тревоги теплопотерь
    const draftMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.9, transparent: true, opacity: 0.0 });
    const draftBar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.5, 16), draftMat);
    draftBar.rotation.z = Math.PI / 2;
    draftBar.position.set(0, frameH / 2 + 0.28, 0.28);
    group.add(draftBar);

    const sp = makeCalloutSprite('Датчик фрамуги MC-38 (x6)');
    sp.position.set(0.65, frameH / 2 + 0.55, 0.35);
    group.add(sp);

    refs.sashPivot = sashPivot;
    refs.handlePivot = handlePivot;
    refs.draftMat = draftMat;
    return refs;
  }

  function buildLightModuleModel(group) {
    const refs = {};
    const bluePcb = new THREE.MeshStandardMaterial({ color: 0x1d5b96, roughness: 0.52, metalness: 0.15 });
    const relayBlue = new THREE.MeshStandardMaterial({ color: 0x2274bd, roughness: 0.32, metalness: 0.08 });
    const termGreen = new THREE.MeshStandardMaterial({ color: 0x27824c, roughness: 0.48 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xd4dcde, roughness: 0.25, metalness: 0.85 });
    const chipMat = new THREE.MeshStandardMaterial({ color: 0x1a1e20, roughness: 0.5 });

    // 1. Основная синяя плата релейного модуля
    const rPcb = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.12, 1.95), bluePcb);
    rPcb.position.set(-0.75, 0, 0.15);
    group.add(rPcb);

    // Куб реле SRD-05VDC-SL-C с маркировкой
    const relTex = makeLabelTexture(['SONGLE RELAY', 'SRD-05VDC-SL-C', '10A 250VAC'], {
      w: 256, h: 160, bg: '#2376c2', fg: '#ffffff', border: '#5ba4e5', fontSize: 22, subSize: 16
    });
    const relayCube = new THREE.Mesh(
      new THREE.BoxGeometry(1.38, 1.05, 1.12),
      [relayBlue, relayBlue, new THREE.MeshStandardMaterial({ map: relTex, roughness: 0.3 }), relayBlue, relayBlue, relayBlue]
    );
    relayCube.position.set(-0.62, 0.58, 0.15);
    group.add(relayCube);

    // Зелёный винтовой клеммник NO / COM / NC слева
    const term = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.72, 1.28), termGreen);
    term.position.set(-1.82, 0.42, 0.15);
    group.add(term);
    [-0.38, 0, 0.38].forEach((tz) => {
      const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 14), metalMat);
      screw.position.set(-1.82, 0.8, 0.15 + tz);
      group.add(screw);
    });

    // Оптопара PC817 и входная гребёнка VCC/GND/IN
    const opto = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.42), chipMat);
    opto.position.set(0.28, 0.14, 0.15);
    group.add(opto);

    const trigLedMat = new THREE.MeshStandardMaterial({ color: 0x64748b, emissive: 0x000000, emissiveIntensity: 0.0 });
    const trigLed = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 14), trigLedMat);
    trigLed.position.set(0.38, 0.14, -0.45);
    group.add(trigLed);

    // 2. Мини-плата цифрового датчика освещённости GY-302 / BH1750 справа
    const bhPcb = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.11, 1.15), bluePcb);
    bhPcb.position.set(1.55, 0, 0.35);
    group.add(bhPcb);

    const bhSensor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.28), chipMat);
    bhSensor.position.set(1.55, 0.1, 0.35);
    group.add(bhSensor);

    const domeMat = new THREE.MeshStandardMaterial({ color: 0xe2f4f8, transparent: true, opacity: 0.78, roughness: 0.1 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 16), domeMat);
    dome.scale.set(1, 0.55, 1);
    dome.position.set(1.55, 0.16, 0.35);
    group.add(dome);

    // 3. Макет потолочного светильника аудитории (120 Вт) над платами
    const lampFrame = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, 0.62), new THREE.MeshStandardMaterial({ color: 0xdce3dd, roughness: 0.4, metalness: 0.35 }));
    lampFrame.position.set(0.2, 1.85, -0.75);
    group.add(lampFrame);

    const lampDiffuserMat = new THREE.MeshStandardMaterial({ color: 0xeef3ee, emissive: 0xfff3c4, emissiveIntensity: 0.05, roughness: 0.25 });
    const lampDiffuser = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.09, 0.46), lampDiffuserMat);
    lampDiffuser.position.set(0.2, 1.76, -0.75);
    group.add(lampDiffuser);

    const lampGlow = new THREE.PointLight(0xffe89e, 0.0, 5.5);
    lampGlow.position.set(0.2, 1.55, -0.55);
    group.add(lampGlow);

    const sp1 = makeCalloutSprite('Реле SRD-05VDC (120 Вт)');
    sp1.position.set(-0.65, 1.38, 0.2);
    group.add(sp1);

    const sp2 = makeCalloutSprite('Люксметр BH1750 (I²C)');
    sp2.position.set(1.55, 0.68, 0.35);
    group.add(sp2);

    refs.trigLedMat = trigLedMat;
    refs.lampDiffuserMat = lampDiffuserMat;
    refs.lampGlow = lampGlow;
    return refs;
  }

  function buildTempCurrentModel(group) {
    const refs = {};
    const cableBlk = new THREE.MeshStandardMaterial({ color: 0x222725, roughness: 0.72 });
    const sctBlue = new THREE.MeshStandardMaterial({ color: 0x1d70b8, roughness: 0.36 });
    const ferriteMat = new THREE.MeshStandardMaterial({ color: 0x3b4245, roughness: 0.5, metalness: 0.45 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xd5dde0, roughness: 0.18, metalness: 0.9 });

    // 1. Вводной силовой кабель питания линии ПК (проходит сквозь трансформатор тока)
    const powerCable = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 4.7, 24), cableBlk);
    powerCable.rotation.z = Math.PI / 2;
    powerCable.position.set(0, 0.45, -0.35);
    group.add(powerCable);

    // Кольца импульсов тока вдоль кабеля
    const pulseRings = [];
    const ringMat = new THREE.MeshStandardMaterial({ color: 0x2da876, emissive: 0x23654e, emissiveIntensity: 0.75, transparent: true, opacity: 0.75 });
    for (let i = 0; i < 3; i++) {
      const torus = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.032, 12, 28), ringMat);
      torus.rotation.y = Math.PI / 2;
      torus.position.set(-1.8 + i * 1.4, 0.45, -0.35);
      group.add(torus);
      pulseRings.push(torus);
    }

    // 2. Разъёмный трансформатор тока SCT-013-030 на силовом кабеле
    const sctTex = makeLabelTexture(['SCT-013-030', '30A / 1V', 'YHDC CT'], {
      w: 256, h: 160, bg: '#1e73be', fg: '#ffffff', border: '#6fb3eb', fontSize: 23, subSize: 16
    });
    const sctBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 1.65, 1.25),
      [sctBlue, sctBlue, sctBlue, sctBlue, new THREE.MeshStandardMaterial({ map: sctTex, roughness: 0.35 }), sctBlue]
    );
    sctBody.position.set(-0.15, 0.45, -0.35);
    group.add(sctBody);

    // Верхняя защёлка ферритового сердечника SCT-013
    const jawTop = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.34, 1.05), ferriteMat);
    jawTop.position.set(-0.15, 1.32, -0.35);
    group.add(jawTop);

    // Выходной шнур SCT-013 со штекером 3.5 мм
    const sctCord = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.1, 12), cableBlk);
    sctCord.position.set(-0.15, -0.75, -0.35);
    group.add(sctCord);
    const jackPlug = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.42, 14), steelMat);
    jackPlug.position.set(-0.15, -1.35, -0.35);
    group.add(jackPlug);

    // 3. Герметичный стальной зонд температуры DS18B20 на переднем плане
    const probeGroup = new THREE.Group();
    probeGroup.position.set(0.35, -0.25, 0.95);
    group.add(probeGroup);

    const steelTube = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.75, 24), steelMat);
    steelTube.rotation.z = Math.PI / 2;
    steelTube.position.set(0.55, 0, 0);
    probeGroup.add(steelTube);

    const tipDome = new THREE.Mesh(new THREE.SphereGeometry(0.14, 20, 20), steelMat);
    tipDome.position.set(1.42, 0, 0);
    probeGroup.add(tipDome);

    // Термоусадочная муфта и 3 цветные жилы (VCC красная, DQ жёлтая, GND чёрная)
    const shrink = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.42, 18), cableBlk);
    shrink.rotation.z = Math.PI / 2;
    shrink.position.set(-0.42, 0, 0);
    probeGroup.add(shrink);

    [
      [0.08, 0xdc2626],
      [0.0, 0xeab308],
      [-0.08, 0x262626]
    ].forEach(([wz, col]) => {
      const lead = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.032, 1.25, 10),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.55 })
      );
      lead.rotation.z = Math.PI / 2;
      lead.position.set(-1.2, 0, wz);
      probeGroup.add(lead);
    });

    // Тепловое кольцо-ореол вокруг наконечника DS18B20
    const thermHaloMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x16a34a, emissiveIntensity: 0.7, transparent: true, opacity: 0.72 });
    const thermHalo = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.035, 14, 28), thermHaloMat);
    thermHalo.rotation.y = Math.PI / 2;
    thermHalo.position.set(1.2, 0, 0);
    probeGroup.add(thermHalo);

    const sp1 = makeCalloutSprite('Трансформатор SCT-013-030 (x1)');
    sp1.position.set(-0.15, 1.85, -0.35);
    group.add(sp1);

    const sp2 = makeCalloutSprite('Термозонд DS18B20 (x5)');
    sp2.position.set(0.85, 0.42, 0.95);
    group.add(sp2);

    refs.pulseRings = pulseRings;
    refs.ringMat = ringMat;
    refs.thermHalo = thermHalo;
    refs.thermHaloMat = thermHaloMat;
    return refs;
  }

  const BUILDERS = {
    esp32: buildESP32Model,
    door_mc38: buildDoorMC38Model,
    window_mc38: buildWindowMC38Model,
    light_module: buildLightModuleModel,
    temp_current: buildTempCurrentModel
  };

  // =========================================================================
  // Сцена, управление камерой, цикл анимации и обновление UI
  // =========================================================================

  function applyCameraSpherical() {
    if (!camera) return;
    const sinPhi = Math.sin(camSpherical.phi);
    camera.position.set(
      camSpherical.radius * sinPhi * Math.sin(camSpherical.theta),
      camSpherical.radius * Math.cos(camSpherical.phi),
      camSpherical.radius * sinPhi * Math.cos(camSpherical.theta)
    );
    camera.lookAt(0, 0.2, 0);
  }

  function loadModelIntoScene(key) {
    activeModelKey = MODELS_META[key] ? key : 'esp32';
    isTriggered = false;
    animProgress = 0;

    const meta = MODELS_META[activeModelKey];
    Object.assign(camTarget, meta.defaultCam);

    if (scene && modelRoot) {
      scene.remove(modelRoot);
      disposeGroup(modelRoot);
    }
    if (scene) {
      modelRoot = new THREE.Group();
      currentRefs = BUILDERS[activeModelKey](modelRoot) || {};
      scene.add(modelRoot);
    }
    syncOverlayAndSpecDOM();
  }

  function syncOverlayAndSpecDOM() {
    if (!hostEl) return;
    const meta = MODELS_META[activeModelKey];
    hostEl.querySelectorAll('[data-hw3d-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.hw3dTab === activeModelKey);
    });

    const pill = hostEl.querySelector('#hw3d-live-pill');
    const pillTxt = hostEl.querySelector('#hw3d-live-pill-text');
    if (pill && pillTxt) {
      pill.classList.toggle('triggered', isTriggered);
      pillTxt.textContent = isTriggered ? meta.trigPill : meta.normalPill;
    }

    const rotBtn = hostEl.querySelector('#hw3d-autorotate-btn');
    if (rotBtn) {
      rotBtn.classList.toggle('hw3d-btn-active', autoRotate);
      rotBtn.textContent = autoRotate ? '⟳ Автоповорот: ВКЛ' : '⟳ Автоповорот: ВЫКЛ';
    }

    const trigBtn = hostEl.querySelector('#hw3d-trigger-btn');
    if (trigBtn) {
      trigBtn.classList.toggle('primary', !isTriggered);
      trigBtn.classList.toggle('hw3d-btn-active', isTriggered);
      trigBtn.textContent = isTriggered ? '⚡ Вернуть в норму' : '⚡ Тест срабатывания';
    }

    const specBox = hostEl.querySelector('#hw3d-spec-card');
    if (specBox) {
      const roomCtx = window.__focus3dRoomId ? ` · Узел каб. № ${window.__focus3dRoomId}` : '';
      specBox.innerHTML = `
        <div class="hw3d-spec-head">
          <span>${meta.badge}${roomCtx}</span>
          <h3>${meta.title}</h3>
          <p>${meta.desc}</p>
        </div>
        <div class="hw3d-kv-list">
          ${meta.specs.map(([k, v]) => `<div class="hw3d-kv"><small>${k}</small><strong>${v}</strong></div>`).join('')}
        </div>
        <div class="hw3d-parts-tags">
          ${meta.parts.map((p) => `<span class="hw3d-part-chip">${p}</span>`).join('')}
        </div>
      `;
    }
  }

  function stepAnimations(tSec) {
    const targetP = isTriggered ? 1 : 0;
    animProgress += (targetP - animProgress) * 0.1;

    if (activeModelKey === 'esp32' && currentRefs.statusLedMat) {
      if (!isTriggered) {
        const pulse = 0.55 + 0.65 * (0.5 + 0.5 * Math.sin(tSec * 5.2));
        currentRefs.statusLedMat.color.setHex(0x22c55e);
        currentRefs.statusLedMat.emissive.setHex(0x22c55e);
        currentRefs.statusLedMat.emissiveIntensity = pulse;
        currentRefs.ledLight.color.setHex(0x22c55e);
        currentRefs.ledLight.intensity = pulse * 0.85;
      } else {
        const warnPulse = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(tSec * 2.2));
        currentRefs.statusLedMat.color.setHex(0xd97706);
        currentRefs.statusLedMat.emissive.setHex(0xb45309);
        currentRefs.statusLedMat.emissiveIntensity = warnPulse;
        currentRefs.ledLight.color.setHex(0xd97706);
        currentRefs.ledLight.intensity = warnPulse * 0.6;
      }
    } else if (activeModelKey === 'door_mc38' && currentRefs.doorPivot) {
      currentRefs.doorPivot.rotation.y = -animProgress * 0.52;
      currentRefs.doorPivot.position.x = 1.85 + animProgress * 0.25;
      const closed = animProgress < 0.35;
      currentRefs.indMat.color.setHex(closed ? 0x22c55e : 0xd97706);
      currentRefs.indMat.emissive.setHex(closed ? 0x22c55e : 0xd97706);
      currentRefs.fluxMat.opacity = Math.max(0, 0.85 * (1 - animProgress * 2.1));
    } else if (activeModelKey === 'window_mc38' && currentRefs.sashPivot) {
      currentRefs.sashPivot.rotation.x = animProgress * 0.36;
      currentRefs.handlePivot.rotation.z = animProgress * (Math.PI / 2);
      currentRefs.draftMat.opacity = animProgress * 0.82;
    } else if (activeModelKey === 'light_module' && currentRefs.lampDiffuserMat) {
      currentRefs.trigLedMat.color.setHex(isTriggered ? 0xef4444 : 0x64748b);
      currentRefs.trigLedMat.emissive.setHex(isTriggered ? 0xdc2626 : 0x000000);
      currentRefs.trigLedMat.emissiveIntensity = animProgress * 1.1;
      currentRefs.lampDiffuserMat.emissiveIntensity = 0.05 + animProgress * 1.15;
      currentRefs.lampGlow.intensity = animProgress * 1.25;
    } else if (activeModelKey === 'temp_current' && currentRefs.pulseRings) {
      const speed = isTriggered ? 3.4 : 1.1;
      currentRefs.pulseRings.forEach((torus, idx) => {
        const phase = ((tSec * speed + idx * 0.33) % 1);
        torus.position.x = -2.1 + phase * 4.2;
        const sc = 1 + 0.18 * animProgress * Math.sin(tSec * 8 + idx);
        torus.scale.set(sc, sc, 1);
      });
      currentRefs.ringMat.color.setHex(isTriggered ? 0xf59e0b : 0x2da876);
      currentRefs.ringMat.emissive.setHex(isTriggered ? 0xd97706 : 0x23654e);
      currentRefs.thermHaloMat.color.setHex(isTriggered ? 0xef4444 : 0x22c55e);
      currentRefs.thermHaloMat.emissive.setHex(isTriggered ? 0xdc2626 : 0x16a34a);
      const hScale = 1 + 0.14 * Math.sin(tSec * (isTriggered ? 7 : 3));
      currentRefs.thermHalo.scale.set(hScale, hScale, 1);
    }
  }

  function animateLoop(nowMs) {
    if (!hostEl || !hostEl.isConnected) {
      stopStand();
      return;
    }
    rafId = requestAnimationFrame(animateLoop);
    const tSec = (nowMs || 0) * 0.001;

    if (autoRotate && !isDragging) {
      camTarget.theta += 0.0045;
    }
    camSpherical.theta += (camTarget.theta - camSpherical.theta) * 0.14;
    camSpherical.phi += (camTarget.phi - camSpherical.phi) * 0.14;
    camSpherical.radius += (camTarget.radius - camSpherical.radius) * 0.16;

    applyCameraSpherical();
    stepAnimations(tSec);

    if (renderer && scene && camera) {
      renderer.render(scene, camera);
    }
  }

  function bindCanvasInteractions(canvasWrap) {
    canvasWrap.addEventListener('pointerdown', (e) => {
      isDragging = true;
      lastPtr = { x: e.clientX, y: e.clientY };
      try { canvasWrap.setPointerCapture(e.pointerId); } catch (_) {}
    });

    canvasWrap.addEventListener('pointermove', (e) => {
      if (!isDragging) return;
      const dx = e.clientX - lastPtr.x;
      const dy = e.clientY - lastPtr.y;
      lastPtr = { x: e.clientX, y: e.clientY };
      camTarget.theta -= dx * 0.0085;
      camTarget.phi = Math.max(0.22, Math.min(2.45, camTarget.phi - dy * 0.0075));
    });

    const endDrag = () => { isDragging = false; };
    canvasWrap.addEventListener('pointerup', endDrag);
    canvasWrap.addEventListener('pointercancel', endDrag);
    canvasWrap.addEventListener('lostpointercapture', endDrag);

    canvasWrap.addEventListener('wheel', (e) => {
      e.preventDefault();
      camTarget.radius = Math.max(3.3, Math.min(10.8, camTarget.radius + (e.deltaY > 0 ? 0.48 : -0.48)));
    }, { passive: false });

    canvasWrap.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchDist = Math.hypot(dx, dy);
      }
    }, { passive: true });

    canvasWrap.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && pinchDist > 0) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        camTarget.radius = Math.max(3.3, Math.min(10.8, camTarget.radius - (dist - pinchDist) * 0.02));
        pinchDist = dist;
      }
    }, { passive: true });
  }

  function stopStand() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (scene && modelRoot) {
      scene.remove(modelRoot);
      disposeGroup(modelRoot);
      modelRoot = null;
    }
    if (renderer) {
      renderer.dispose();
      renderer = null;
    }
    scene = null;
    camera = null;
  }

  function mount(selector) {
    stopStand();
    hostEl = typeof selector === 'string' ? document.querySelector(selector) : selector;
    if (!hostEl) return;

    const tabsHtml = Object.values(MODELS_META).map((m) => `
      <button type="button" class="hw3d-tab ${m.id === activeModelKey ? 'active' : ''}" data-hw3d-tab="${m.id}">
        <span>${m.tabLabel}</span><small>${m.tabFactor}</small>
      </button>
    `).join('');

    hostEl.innerHTML = `
      <div class="hw3d-top">
        <div>
          <h2>3D-стенд аппаратного узла аудитории (ESP32 и датчики)</h2>
          <p>Интерактивные процедурные модели оборудования дипломного проекта: вращайте сцену мышью или касанием, приближайте колёсиком и проверяйте реакцию датчиков в контуре ИИС.</p>
        </div>
        <span class="badge badge-green">WebGL · 5 модулей узла</span>
      </div>
      <div class="hw3d-tabs" role="tablist" aria-label="Выбор 3D-модели датчика или платы">
        ${tabsHtml}
      </div>
      <div class="hw3d-body">
        <div class="hw3d-stage-wrap">
          <div class="hw3d-overlay-top">
            <div class="hw3d-live-pill" id="hw3d-live-pill">
              <span class="hw3d-live-dot"></span>
              <span id="hw3d-live-pill-text">ONLINE</span>
            </div>
            <span class="hw3d-gesture-hint">ЛКМ / палец — вращение · Колёсико — масштаб</span>
          </div>
          <div class="hw3d-canvas-host" id="hw3d-canvas-host" aria-label="Интерактивная 3D-сцена аппаратного модуля"></div>
          <div class="hw3d-toolbar">
            <div class="hw3d-toolbar-left">
              <button type="button" class="button small primary" id="hw3d-trigger-btn">⚡ Тест срабатывания</button>
              <button type="button" class="button small ${autoRotate ? 'hw3d-btn-active' : ''}" id="hw3d-autorotate-btn">⟳ Автоповорот: ВКЛ</button>
            </div>
            <div class="hw3d-toolbar-right">
              <button type="button" class="button small" id="hw3d-reset-cam-btn">Сбросить вид</button>
            </div>
          </div>
        </div>
        <aside class="hw3d-spec-card" id="hw3d-spec-card" aria-label="Паспорт выбранного аппаратного модуля"></aside>
      </div>
    `;

    hostEl.querySelectorAll('[data-hw3d-tab]').forEach((btn) => {
      btn.onclick = () => loadModelIntoScene(btn.dataset.hw3dTab);
    });

    const trigBtn = hostEl.querySelector('#hw3d-trigger-btn');
    if (trigBtn) {
      trigBtn.onclick = () => {
        isTriggered = !isTriggered;
        syncOverlayAndSpecDOM();
      };
    }

    const rotBtn = hostEl.querySelector('#hw3d-autorotate-btn');
    if (rotBtn) {
      rotBtn.onclick = () => {
        autoRotate = !autoRotate;
        syncOverlayAndSpecDOM();
      };
    }

    const resetBtn = hostEl.querySelector('#hw3d-reset-cam-btn');
    if (resetBtn) {
      resetBtn.onclick = () => {
        const def = MODELS_META[activeModelKey].defaultCam;
        Object.assign(camTarget, def);
      };
    }

    const canvasHost = hostEl.querySelector('#hw3d-canvas-host');
    if (!isWebGLSupported() || !canvasHost) {
      if (canvasHost) {
        canvasHost.innerHTML = `
          <div class="hw3d-fallback">
            <strong>3D-ускорение WebGL недоступно в текущем окружении браузера</strong>
            <p>Паспортные характеристики, факторы модели XAI и привязка всех 5 аппаратных узлов к таблицам БД доступны в карточке справа и переключаются вкладками сверху.</p>
          </div>
        `;
      }
      syncOverlayAndSpecDOM();
      return;
    }

    try {
      const w = Math.max(280, canvasHost.clientWidth || 560);
      const h = Math.max(240, canvasHost.clientHeight || 335);

      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 60);

      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h);
      canvasHost.appendChild(renderer.domElement);

      // Мягкое студийное освещение в эко-стилистике
      const amb = new THREE.AmbientLight(0xf6faf5, 0.85);
      scene.add(amb);

      const dirKey = new THREE.DirectionalLight(0xffffff, 0.88);
      dirKey.position.set(5.5, 8.5, 6.0);
      scene.add(dirKey);

      const dirFill = new THREE.DirectionalLight(0xdaf0e2, 0.45);
      dirFill.position.set(-5.0, 3.5, -4.5);
      scene.add(dirFill);

      // Тонкая инженерная сетка-подложка на уровне стола стенда
      const grid = new THREE.GridHelper(7.5, 15, 0xc3d4c4, 0xdfe9df);
      grid.position.y = -1.65;
      scene.add(grid);

      const padDisc = new THREE.Mesh(
        new THREE.CylinderGeometry(2.65, 2.65, 0.03, 48),
        new THREE.MeshStandardMaterial({ color: 0xe6efe6, roughness: 0.9, transparent: true, opacity: 0.65 })
      );
      padDisc.position.y = -1.67;
      scene.add(padDisc);

      bindCanvasInteractions(canvasHost);
      Object.assign(camSpherical, MODELS_META[activeModelKey].defaultCam);
      loadModelIntoScene(activeModelKey);

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (!renderer || !camera || !canvasHost.isConnected) return;
          const nw = Math.max(240, canvasHost.clientWidth);
          const nh = Math.max(220, canvasHost.clientHeight);
          camera.aspect = nw / nh;
          camera.updateProjectionMatrix();
          renderer.setSize(nw, nh);
        });
        resizeObserver.observe(canvasHost);
      }

      rafId = requestAnimationFrame(animateLoop);
    } catch (err) {
      console.warn('[Hardware3DStand Fallback]:', err);
      canvasHost.innerHTML = `
        <div class="hw3d-fallback">
          <strong>Не удалось инициализировать WebGL-контекст</strong>
          <p>Выберите любую из 5 вкладок сверху для просмотра характеристик аппаратного узла и его роли в БД ИИС «ЭнергоКампус».</p>
        </div>
      `;
      syncOverlayAndSpecDOM();
    }
  }

  window.Hardware3DStand = {
    mount: mount,
    stop: stopStand,
    selectModel: function (modelKey) {
      if (MODELS_META[modelKey]) {
        activeModelKey = modelKey;
        if (hostEl && hostEl.isConnected) {
          loadModelIntoScene(modelKey);
        }
      }
    }
  };
})();
