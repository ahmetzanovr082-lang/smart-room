/* ==========================================================================
 * hardware3d.js — Интерактивная 3D-визуализация кабинетов и датчиков
 * ИИС «ЭнергоКампус» (Three.js r128 UMD, без внешних моделей, 2 общих WebGL-контекста)
 *   1) window.Classroom3D     — живая 3D-модель аудитории (201–305) со всеми датчиками
 *   2) window.Hardware3DStand — крупный 3D-стенд 5 аппаратных модулей и датчиков
 * ========================================================================== */
(function () {
  'use strict';

  // Единоразовая проверка WebGL без утечки контекстов при переключении вкладок и ролей RBAC
  let cachedWebGLOk = null;
  function isWebGLSupported() {
    if (typeof window.THREE === 'undefined') return false;
    if (cachedWebGLOk !== null) return cachedWebGLOk;
    try {
      const c = document.createElement('canvas');
      const gl = window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl'));
      cachedWebGLOk = !!gl;
      if (gl && gl.getExtension) {
        const ext = gl.getExtension('WEBGL_lose_context');
        if (ext) ext.loseContext();
      }
    } catch (e) {
      cachedWebGLOk = false;
    }
    return cachedWebGLOk;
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

  function roundRectPath(ctx, x, y, w, h, r) {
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
        ctx.font = idx === 0 ? `700 ${o.fontSize}px "Golos Text", Consolas, sans-serif` : `600 ${o.subSize}px "Golos Text", Consolas, sans-serif`;
        ctx.fillText(ln, o.w / 2, startY + idx * (o.subSize + 8));
      });
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.anisotropy = 4;
    return tex;
  }

  function makeCalloutSprite(text, tone) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
    sp.scale.set(2.15, 0.44, 1);
    updateCalloutSprite(sp, text, tone || 'ok');
    return sp;
  }

  function updateCalloutSprite(sprite, text, tone) {
    if (!sprite || !sprite.material) return;
    const key = `${tone}::${text}`;
    if (sprite.userData && sprite.userData.cacheKey === key) return;
    sprite.userData = { cacheKey: key };

    const palette = {
      ok:      { bg: 'rgba(20, 83, 45, 0.92)',  border: '#4ade80', dot: '#22c55e', fg: '#f4fbf6' },
      danger:  { bg: 'rgba(153, 27, 27, 0.95)', border: '#fca5a5', dot: '#ef4444', fg: '#fff5f5' },
      warn:    { bg: 'rgba(161, 98, 7, 0.95)',  border: '#fcd34d', dot: '#f59e0b', fg: '#fffbeb' },
      offline: { bg: 'rgba(51, 65, 85, 0.92)',  border: '#94a3b8', dot: '#cbd5e1', fg: '#f1f5f9' }
    }[tone] || { bg: 'rgba(23, 62, 48, 0.90)', border: '#9fd1b2', dot: '#22c55e', fg: '#f2f9f1' };

    const cv = document.createElement('canvas');
    cv.width = 420;
    cv.height = 76;
    const ctx = cv.getContext('2d');
    roundRectPath(ctx, 8, 8, 404, 60, 16);
    ctx.fillStyle = palette.bg;
    ctx.fill();
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(34, 38, 8, 0, Math.PI * 2);
    ctx.fillStyle = palette.dot;
    ctx.fill();

    ctx.fillStyle = palette.fg;
    ctx.font = '700 22px "Golos Text", "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 54, 39, 344);

    const tex = new THREE.CanvasTexture(cv);
    if (sprite.material.map) sprite.material.map.dispose();
    sprite.material.map = tex;
    sprite.material.needsUpdate = true;
  }

  function bindOrbitControls(canvasWrap, camTarget, minR, maxR, onInteract) {
    let dragging = false;
    let last = { x: 0, y: 0 };
    let pinch = 0;

    canvasWrap.addEventListener('pointerdown', (e) => {
      dragging = true;
      last = { x: e.clientX, y: e.clientY };
      if (onInteract) onInteract(true);
      try { canvasWrap.setPointerCapture(e.pointerId); } catch (_) {}
    });

    canvasWrap.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      last = { x: e.clientX, y: e.clientY };
      camTarget.theta -= dx * 0.0085;
      camTarget.phi = Math.max(0.28, Math.min(1.48, camTarget.phi - dy * 0.0075));
    });

    const end = () => {
      dragging = false;
      if (onInteract) onInteract(false);
    };
    canvasWrap.addEventListener('pointerup', end);
    canvasWrap.addEventListener('pointercancel', end);
    canvasWrap.addEventListener('lostpointercapture', end);

    canvasWrap.addEventListener('wheel', (e) => {
      e.preventDefault();
      camTarget.radius = Math.max(minR, Math.min(maxR, camTarget.radius + (e.deltaY > 0 ? 0.65 : -0.65)));
    }, { passive: false });

    canvasWrap.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        pinch = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
      }
    }, { passive: true });

    canvasWrap.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && pinch > 0) {
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        camTarget.radius = Math.max(minR, Math.min(maxR, camTarget.radius - (dist - pinch) * 0.025));
        pinch = dist;
      }
    }, { passive: true });
  }

  // =========================================================================
  // ЧАСТЬ 1. ЖИВАЯ 3D-МОДЕЛЬ АУДИТОРИИ С ДАТЧИКАМИ (window.Classroom3D)
  // =========================================================================
  const Classroom3D = (function () {
    const DEFAULT_CAM = { theta: 0.50, phi: 0.96, radius: 9.8 };
    let sharedRenderer = null;
    let scene = null;
    let camera = null;
    let roomGroup = null;
    let refs = null;
    let hostEl = null;
    let rafId = null;
    let resizeObs = null;
    let currentRoomId = null;
    let currentTotalPcs = 0;
    let onTogglePcCb = null;
    const raycaster = typeof window.THREE !== 'undefined' ? new THREE.Raycaster() : null;
    const pointerNdc = typeof window.THREE !== 'undefined' ? new THREE.Vector2() : null;

    const camCur = Object.assign({}, DEFAULT_CAM);
    const camTgt = Object.assign({}, DEFAULT_CAM);
    let dragging = false;

    // Целевые и текущие значения плавной анимации двери/окна/света
    const animState = { doorOpen: 0, winOpen: 0, lightOn: 0 };
    const animTarget = { doorOpen: 0, winOpen: 0, lightOn: 0 };
    let liveRoomSnapshot = null;
    let liveSettingsSnapshot = null;

    function ensureRenderer() {
      if (!sharedRenderer) {
        sharedRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        sharedRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      }
      return sharedRenderer;
    }

    function syncSize() {
      if (!sharedRenderer || !camera || !hostEl || !hostEl.isConnected) return;
      const w = Math.max(280, hostEl.clientWidth || 580);
      const h = Math.max(230, hostEl.clientHeight || 300);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      sharedRenderer.setSize(w, h);
    }

    function makeBeacon(colorHex) {
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 1.0,
        roughness: 0.25
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 16), mat);
      const haloMat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 0.8,
        transparent: true,
        opacity: 0.35
      });
      const halo = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 16), haloMat);
      mesh.add(halo);
      return { mesh, mat, halo, haloMat };
    }

    function setBeaconTone(beacon, tone) {
      if (!beacon) return;
      const hex = tone === 'danger' ? 0xef4444 : (tone === 'warn' ? 0xf59e0b : (tone === 'offline' ? 0x94a3b8 : 0x22c55e));
      beacon.mat.color.setHex(hex);
      beacon.mat.emissive.setHex(hex);
      beacon.haloMat.color.setHex(hex);
      beacon.haloMat.emissive.setHex(hex);
      beacon.tone = tone;
    }

    function buildClassroomGeometry(room) {
      const grp = new THREE.Group();
      const total = Math.max(4, Number(room.total || 12));
      const W = 8.4, D = 7.0, H = 2.95;

      const floorMat = new THREE.MeshStandardMaterial({ color: 0x162238, roughness: 0.72, metalness: 0.18 });
      const wallMat = new THREE.MeshStandardMaterial({ color: 0x1e2d48, roughness: 0.78, metalness: 0.12 });
      const trimMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.45, metalness: 0.35 });
      const deskWood = new THREE.MeshStandardMaterial({ color: 0x2a3954, roughness: 0.62, metalness: 0.2 });
      const legMetal = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.4, metalness: 0.65 });
      const caseDark = new THREE.MeshStandardMaterial({ color: 0x0b1220, roughness: 0.48, metalness: 0.25 });
      const pvcWhite = new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.35 });

      // 1. Пол и неоновая сетка цифрового двойника
      const floor = new THREE.Mesh(new THREE.BoxGeometry(W, 0.14, D), floorMat);
      floor.position.set(0, -0.07, 0);
      grp.add(floor);

      const grid = new THREE.GridHelper(W - 0.2, 14, 0x22d3ee, 0x1e3a5f);
      grid.position.set(0, 0.005, 0);
      grid.scale.set(1, 1, D / (W - 0.2));
      grp.add(grid);

      // 2. Задняя стена (доска преподавателя + ESP32 + термодатчик DS18B20 + реле света)
      const backWall = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.16), wallMat);
      backWall.position.set(0, H / 2, -D / 2);
      grp.add(backWall);

      const backTrim = new THREE.Mesh(new THREE.BoxGeometry(W, 0.12, 0.18), trimMat);
      backTrim.position.set(0, 0.06, -D / 2 + 0.02);
      grp.add(backTrim);

      // Учебная доска с номером кабинета
      const boardFrame = new THREE.Mesh(
        new THREE.BoxGeometry(3.7, 1.38, 0.08),
        new THREE.MeshStandardMaterial({ color: 0x7b8b80, roughness: 0.5 })
      );
      boardFrame.position.set(0, 1.62, -D / 2 + 0.1);
      grp.add(boardFrame);

      const boardMat = new THREE.MeshStandardMaterial({ roughness: 0.45 });
      const boardSurface = new THREE.Mesh(new THREE.BoxGeometry(3.52, 1.22, 0.09), boardMat);
      boardSurface.position.set(0, 1.62, -D / 2 + 0.11);
      grp.add(boardSurface);

      // Стол преподавателя
      const tDesk = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.07, 0.72), deskWood);
      tDesk.position.set(-1.95, 0.74, -2.42);
      grp.add(tDesk);
      const tPanel = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.68, 0.06), deskWood);
      tPanel.position.set(-1.95, 0.37, -2.1);
      grp.add(tPanel);

      // Настенный узел контроллера ESP32-WROOM-32 справа от доски
      const espBox = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.72, 0.18), pvcWhite);
      espBox.position.set(2.55, 1.65, -D / 2 + 0.14);
      grp.add(espBox);
      const espPcb = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.52, 0.05),
        new THREE.MeshStandardMaterial({ color: 0x173e30, roughness: 0.5 })
      );
      espPcb.position.set(2.55, 1.65, -D / 2 + 0.22);
      grp.add(espPcb);
      const espBeacon = makeBeacon(0x22c55e);
      espBeacon.mesh.position.set(2.55, 2.12, -D / 2 + 0.22);
      grp.add(espBeacon.mesh);
      const espLabel = makeCalloutSprite('ESP32: На связи', 'ok');
      espLabel.position.set(2.45, 2.52, -D / 2 + 0.25);
      grp.add(espLabel);

      // Термодатчик DS18B20 слева от доски
      const tempBox = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.48, 0.14), pvcWhite);
      tempBox.position.set(-2.65, 1.65, -D / 2 + 0.13);
      grp.add(tempBox);
      const tempProbe = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.04, 0.36, 12),
        new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.85, roughness: 0.2 })
      );
      tempProbe.position.set(-2.65, 1.32, -D / 2 + 0.14);
      grp.add(tempProbe);
      const tempBeacon = makeBeacon(0x22c55e);
      tempBeacon.mesh.position.set(-2.65, 2.04, -D / 2 + 0.2);
      grp.add(tempBeacon.mesh);
      const tempLabel = makeCalloutSprite('Климат: 22 °C', 'ok');
      tempLabel.position.set(-2.55, 2.55, -D / 2 + 0.25);
      grp.add(tempLabel);

      // 3. Левая стена с окнами и откидной створкой + геркон окна MC-38
      // Строим левую стену из сегментов вокруг оконного проёма, чтобы окно было прозрачным
      const lwBack = new THREE.Mesh(new THREE.BoxGeometry(0.16, H, 1.9), wallMat);
      lwBack.position.set(-W / 2, H / 2, -2.55);
      grp.add(lwBack);
      const lwFront = new THREE.Mesh(new THREE.BoxGeometry(0.16, H, 2.3), wallMat);
      lwFront.position.set(-W / 2, H / 2, 2.35);
      grp.add(lwFront);
      const lwBot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.92, 2.8), wallMat);
      lwBot.position.set(-W / 2, 0.46, -0.2);
      grp.add(lwBot);
      const lwTop = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.58, 2.8), wallMat);
      lwTop.position.set(-W / 2, H - 0.29, -0.2);
      grp.add(lwTop);

      // Подоконник и оконная рама
      const sill = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.08, 2.9), pvcWhite);
      sill.position.set(-W / 2 + 0.08, 0.92, -0.2);
      grp.add(sill);

      // Откидная створка окна (вращается вокруг нижней кромки внутрь кабинета по оси Z)
      const windowPivot = new THREE.Group();
      windowPivot.position.set(-W / 2 + 0.06, 0.96, -0.2);
      grp.add(windowPivot);

      const glassMat = new THREE.MeshStandardMaterial({
        color: 0xa5d8ef,
        transparent: true,
        opacity: 0.45,
        roughness: 0.12
      });
      const winGlass = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.38, 2.55), glassMat);
      winGlass.position.set(0, 0.71, 0);
      windowPivot.add(winGlass);

      const winTopBar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 2.68), pvcWhite);
      winTopBar.position.set(0, 1.38, 0);
      windowPivot.add(winTopBar);
      const winBotBar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 2.68), pvcWhite);
      winBotBar.position.set(0, 0.05, 0);
      windowPivot.add(winBotBar);
      [-1.29, 1.29].forEach((wz) => {
        const sideBar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.42, 0.1), pvcWhite);
        sideBar.position.set(0, 0.71, wz);
        windowPivot.add(sideBar);
      });

      // Датчик окна MC-38 над рамой
      const winSensorBox = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.42), pvcWhite);
      winSensorBox.position.set(-W / 2 + 0.14, 2.44, -0.2);
      grp.add(winSensorBox);
      const winBeacon = makeBeacon(0x22c55e);
      winBeacon.mesh.position.set(-W / 2 + 0.22, 2.48, -0.2);
      grp.add(winBeacon.mesh);
      const winLabel = makeCalloutSprite('Окно: Закрыто', 'ok');
      winLabel.position.set(-W / 2 + 0.65, 2.86, -0.2);
      grp.add(winLabel);

      // Полоса сквозняка при открытом окне
      const draftMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.8,
        transparent: true,
        opacity: 0.0
      });
      const draftWave = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.06, 2.1), draftMat);
      draftWave.position.set(-W / 2 + 0.48, 2.25, -0.2);
      grp.add(draftWave);

      // 4. Входная дверь на правой стороне (невысокий портал в разрезе + поворотное полотно + геркон двери MC-38)
      const doorFramePost1 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.25, 0.22), trimMat);
      doorFramePost1.position.set(W / 2 - 0.08, 1.125, 1.25);
      grp.add(doorFramePost1);
      const doorFramePost2 = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.25, 0.22), trimMat);
      doorFramePost2.position.set(W / 2 - 0.08, 1.125, 2.45);
      grp.add(doorFramePost2);
      const doorFrameTop = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 1.42), trimMat);
      doorFrameTop.position.set(W / 2 - 0.08, 2.28, 1.85);
      grp.add(doorFrameTop);

      const doorPivot = new THREE.Group();
      doorPivot.position.set(W / 2 - 0.08, 0.02, 1.32);
      grp.add(doorPivot);
      const doorLeaf = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 2.16, 1.04),
        new THREE.MeshStandardMaterial({ color: 0xcfdac4, roughness: 0.65 })
      );
      doorLeaf.position.set(0, 1.08, 0.52);
      doorPivot.add(doorLeaf);
      const doorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.14), legMetal);
      doorHandle.position.set(-0.06, 1.02, 0.9);
      doorPivot.add(doorHandle);

      const doorBeacon = makeBeacon(0x22c55e);
      doorBeacon.mesh.position.set(W / 2 - 0.14, 2.38, 1.85);
      grp.add(doorBeacon.mesh);
      const doorLabel = makeCalloutSprite('Дверь: Закрыта', 'ok');
      doorLabel.position.set(W / 2 - 0.55, 2.74, 1.85);
      grp.add(doorLabel);

      // 5. Потолочные LED-светильники (4 панели) + датчик освещённости BH1750 / реле света
      const lampDiffuserMat = new THREE.MeshStandardMaterial({
        color: 0xf4f7f2,
        emissive: 0xffe89c,
        emissiveIntensity: 0.05,
        roughness: 0.25
      });
      const lampHousingMat = new THREE.MeshStandardMaterial({ color: 0xd7e0d7, roughness: 0.45, metalness: 0.3 });
      [[-1.85, -1.05], [1.85, -1.05], [-1.85, 1.35], [1.85, 1.35]].forEach(([lx, lz]) => {
        const housing = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.08, 0.42), lampHousingMat);
        housing.position.set(lx, 2.75, lz);
        grp.add(housing);
        const diff = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.05, 0.32), lampDiffuserMat);
        diff.position.set(lx, 2.71, lz);
        grp.add(diff);
      });

      const roomCeilingLight = new THREE.PointLight(0xfff1c2, 0.0, 14);
      roomCeilingLight.position.set(0, 2.55, 0.2);
      grp.add(roomCeilingLight);

      const lightBeacon = makeBeacon(0x22c55e);
      lightBeacon.mesh.position.set(0, 2.78, -0.95);
      grp.add(lightBeacon.mesh);
      const lightLabel = makeCalloutSprite('Свет: Выкл', 'ok');
      lightLabel.position.set(0.25, 3.18, -0.75);
      grp.add(lightLabel);

      // 6. Парты и компьютеры (8, 12 или 16 рабочих мест по 4 в ряд)
      const cols = 4;
      const numRows = Math.ceil(total / cols);
      const zStart = numRows >= 4 ? -1.42 : (numRows === 3 ? -1.05 : -0.55);
      const zStep = numRows >= 4 ? 1.24 : 1.48;
      const xPositions = [-2.55, -0.88, 0.88, 2.55];

      const pcMaterials = [];
      const pcHitTargets = [];
      for (let i = 0; i < total; i++) {
        const rIdx = Math.floor(i / cols);
        const cIdx = i % cols;
        const px = xPositions[cIdx];
        const pz = zStart + rIdx * zStep;

        const ws = new THREE.Group();
        ws.position.set(px, 0, pz);
        grp.add(ws);

        // Столешница и опоры
        const top = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.06, 0.66), deskWood);
        top.position.set(0, 0.72, 0);
        top.userData.pcIndex = i;
        ws.add(top);
        [-0.58, 0.58].forEach((lx) => {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.72, 0.58), legMetal);
          leg.position.set(lx, 0.36, 0);
          ws.add(leg);
        });

        // Стул
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.44), caseDark);
        seat.position.set(0, 0.44, 0.42);
        ws.add(seat);
        const backRest = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.38, 0.05), caseDark);
        backRest.position.set(0, 0.65, 0.62);
        ws.add(backRest);

        // Монитор + экран (индивидуальный светящийся и кликабельный объект для каждого ПК!)
        const stand = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.08), caseDark);
        stand.position.set(-0.08, 0.84, -0.12);
        ws.add(stand);

        const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.42, 0.045), caseDark);
        bezel.position.set(-0.08, 1.04, -0.12);
        bezel.userData.pcIndex = i;
        ws.add(bezel);

        const screenMat = new THREE.MeshStandardMaterial({
          color: 0x0f172a,
          emissive: 0x000000,
          emissiveIntensity: 0.0,
          roughness: 0.24
        });
        const screenFront = new THREE.Mesh(new THREE.BoxGeometry(0.60, 0.36, 0.055), screenMat);
        screenFront.position.set(-0.08, 1.04, -0.12);
        screenFront.userData.pcIndex = i;
        ws.add(screenFront);

        // Системный блок с индикатором питания
        const tower = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.4, 0.42), caseDark);
        tower.position.set(0.42, 0.95, -0.04);
        tower.userData.pcIndex = i;
        ws.add(tower);

        const ledMat = new THREE.MeshStandardMaterial({
          color: 0x475569,
          emissive: 0x000000,
          emissiveIntensity: 0.0
        });
        const pwrDot = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 10), ledMat);
        pwrDot.position.set(0.42, 1.06, 0.18);
        ws.add(pwrDot);

        pcHitTargets.push(screenFront, bezel, tower, top);
        pcMaterials.push({ screenMat, ledMat });
      }

      // Датчик тока линии ПК SCT-013-030 в центре зала
      const pcsBeacon = makeBeacon(0x22c55e);
      pcsBeacon.mesh.position.set(0, 1.28, zStart + (numRows - 1) * zStep * 0.5 + 0.3);
      grp.add(pcsBeacon.mesh);
      const pcsLabel = makeCalloutSprite('ПК: 0 вкл', 'ok');
      pcsLabel.position.set(0, 1.68, zStart + (numRows - 1) * zStep * 0.5 + 0.3);
      grp.add(pcsLabel);

      return {
        grp,
        boardMat,
        espBeacon,
        espLabel,
        tempBeacon,
        tempLabel,
        windowPivot,
        winBeacon,
        winLabel,
        draftMat,
        doorPivot,
        doorBeacon,
        doorLabel,
        lampDiffuserMat,
        roomCeilingLight,
        lightBeacon,
        lightLabel,
        pcsBeacon,
        pcsLabel,
        pcMaterials,
        pcHitTargets
      };
    }

    function applyRoomStateTo3D(room, settings) {
      if (!refs || !room) return;
      const s = settings || { pcWatts: 150, lightWatts: 120, minTemp: 18, maxTemp: 26 };
      const online = Boolean(room.online);
      const occupied = Boolean(room.occupied);
      const activePcs = Array.isArray(room.computers) ? room.computers.filter(Boolean).length : 0;
      const total = Number(room.total || 12);
      const pcKw = ((activePcs * Number(s.pcWatts || 150)) / 1000).toFixed(2).replace('.', ',');
      const lightKw = ((room.light ? Number(s.lightWatts || 120) : 0) / 1000).toFixed(2).replace('.', ',');

      // Плавные цели анимации
      animTarget.doorOpen = (online && room.door) ? 1 : 0;
      animTarget.winOpen = (online && Number(room.windows) > 0) ? 1 : 0;
      animTarget.lightOn = (online && room.light) ? 1 : 0;

      // Текстура доски аудитории
      const boardKey = `${room.id}:${online}:${occupied}:${activePcs}:${room.light}`;
      if (refs.boardMat.userData.key !== boardKey) {
        refs.boardMat.userData.key = boardKey;
        const sub = !online
          ? 'НЕТ СВЯЗИ С ESP32 (S0_OFFLINE)'
          : (occupied ? 'ИДЁТ УЧЕБНОЕ ЗАНЯТИЕ' : (activePcs > 0 || room.light ? 'СВОБОДЕН · ЕСТЬ НАРУШЕНИЯ' : 'СВОБОДЕН · ВСЁ В НОРМЕ'));
        const bg = !online ? '#334155' : (occupied ? '#184a37' : (activePcs > 0 || room.light ? '#6b3410' : '#1f3d2f'));
        if (refs.boardMat.map) refs.boardMat.map.dispose();
        refs.boardMat.map = makeLabelTexture([`КАБИНЕТ № ${room.id}`, sub], {
          w: 512, h: 192, bg, fg: '#f1f8f3', border: '#8ab399', fontSize: 36, subSize: 22
        });
        refs.boardMat.needsUpdate = true;
      }

      // Состояние каждого монитора ПК
      refs.pcMaterials.forEach((pm, idx) => {
        const isOn = online && Boolean(room.computers && room.computers[idx]);
        if (!online) {
          pm.screenMat.color.setHex(0x334155);
          pm.screenMat.emissive.setHex(0x000000);
          pm.screenMat.emissiveIntensity = 0;
          pm.ledMat.color.setHex(0x64748b);
          pm.ledMat.emissiveIntensity = 0;
        } else if (!isOn) {
          pm.screenMat.color.setHex(0x1b2420);
          pm.screenMat.emissive.setHex(0x000000);
          pm.screenMat.emissiveIntensity = 0;
          pm.ledMat.color.setHex(0x475569);
          pm.ledMat.emissiveIntensity = 0;
        } else if (occupied) {
          pm.screenMat.color.setHex(0x22d3ee);
          pm.screenMat.emissive.setHex(0x06b6d4);
          pm.screenMat.emissiveIntensity = 1.0;
          pm.ledMat.color.setHex(0x34d399);
          pm.ledMat.emissive.setHex(0x34d399);
          pm.ledMat.emissiveIntensity = 1.25;
        } else {
          // Забытый ПК в пустом кабинете — яркая кораллово-оранжевая подсветка нарушения!
          pm.screenMat.color.setHex(0xfb7185);
          pm.screenMat.emissive.setHex(0xf43f5e);
          pm.screenMat.emissiveIntensity = 1.15;
          pm.ledMat.color.setHex(0xf43f5e);
          pm.ledMat.emissive.setHex(0xf43f5e);
          pm.ledMat.emissiveIntensity = 1.3;
        }
      });

      // 1) Датчик связи ESP32 (x7)
      if (!online) {
        setBeaconTone(refs.espBeacon, 'offline');
        updateCalloutSprite(refs.espLabel, 'ESP32: Нет связи', 'offline');
      } else {
        setBeaconTone(refs.espBeacon, 'ok');
        updateCalloutSprite(refs.espLabel, 'ESP32: На связи', 'ok');
      }

      // 2) Датчик света BH1750 + Реле (x2)
      if (!online) {
        setBeaconTone(refs.lightBeacon, 'offline');
        updateCalloutSprite(refs.lightLabel, 'Свет: Нет данных', 'offline');
      } else if (room.light && !occupied) {
        setBeaconTone(refs.lightBeacon, 'danger');
        updateCalloutSprite(refs.lightLabel, `Свет забыт (${lightKw} кВт)`, 'danger');
      } else {
        setBeaconTone(refs.lightBeacon, 'ok');
        updateCalloutSprite(refs.lightLabel, room.light ? `Свет: Вкл (${lightKw} кВт)` : 'Свет: Выкл (0,00 кВт)', 'ok');
      }

      // 3) Линия ПК SCT-013 (x1)
      if (!online) {
        setBeaconTone(refs.pcsBeacon, 'offline');
        updateCalloutSprite(refs.pcsLabel, 'ПК: Нет данных', 'offline');
      } else if (activePcs > 0 && !occupied) {
        setBeaconTone(refs.pcsBeacon, 'danger');
        updateCalloutSprite(refs.pcsLabel, `Забыто ${activePcs} ПК (${pcKw} кВт)`, 'danger');
      } else {
        setBeaconTone(refs.pcsBeacon, 'ok');
        updateCalloutSprite(refs.pcsLabel, activePcs > 0 ? `ПК: ${activePcs}/${total} (${pcKw} кВт)` : `ПК: 0/${total} (0,00 кВт)`, 'ok');
      }

      // 4) Датчик окна MC-38 (x6)
      const tempBad = online && (Number(room.temp) < Number(s.minTemp) || Number(room.temp) > Number(s.maxTemp));
      const winViolation = online && Number(room.windows) > 0 && (!occupied || tempBad);
      if (!online) {
        setBeaconTone(refs.winBeacon, 'offline');
        updateCalloutSprite(refs.winLabel, 'Окно: Нет данных', 'offline');
      } else if (winViolation) {
        setBeaconTone(refs.winBeacon, 'danger');
        updateCalloutSprite(refs.winLabel, 'Окно открыто!', 'danger');
      } else {
        setBeaconTone(refs.winBeacon, 'ok');
        updateCalloutSprite(refs.winLabel, Number(room.windows) > 0 ? 'Окно: Проветривание' : 'Окно: Закрыто', 'ok');
      }

      // 5) Геркон двери MC-38 (x6)
      if (!online) {
        setBeaconTone(refs.doorBeacon, 'offline');
        updateCalloutSprite(refs.doorLabel, 'Дверь: Нет данных', 'offline');
      } else if (room.door && !occupied) {
        setBeaconTone(refs.doorBeacon, 'warn');
        updateCalloutSprite(refs.doorLabel, 'Дверь не закрыта', 'warn');
      } else {
        setBeaconTone(refs.doorBeacon, 'ok');
        updateCalloutSprite(refs.doorLabel, room.door ? 'Дверь: Открыта' : 'Дверь: Закрыта', 'ok');
      }

      // 6) Термодатчик DS18B20 (x5)
      const tStr = Number(room.temp || 22).toFixed(1).replace('.', ',');
      if (!online) {
        setBeaconTone(refs.tempBeacon, 'offline');
        updateCalloutSprite(refs.tempLabel, 'Климат: —', 'offline');
      } else if (tempBad) {
        setBeaconTone(refs.tempBeacon, 'danger');
        updateCalloutSprite(refs.tempLabel, `Климат: ${tStr} °C!`, 'danger');
      } else {
        setBeaconTone(refs.tempBeacon, 'ok');
        updateCalloutSprite(refs.tempLabel, `Климат: ${tStr} °C`, 'ok');
      }
    }

    function tick(nowMs) {
      if (!hostEl || !hostEl.isConnected) {
        stop();
        return;
      }
      rafId = requestAnimationFrame(tick);
      const t = (nowMs || 0) * 0.001;

      camCur.theta += (camTgt.theta - camCur.theta) * 0.15;
      camCur.phi += (camTgt.phi - camCur.phi) * 0.15;
      camCur.radius += (camTgt.radius - camCur.radius) * 0.16;

      if (camera) {
        const sp = Math.sin(camCur.phi);
        camera.position.set(
          camCur.radius * sp * Math.sin(camCur.theta),
          camCur.radius * Math.cos(camCur.phi),
          camCur.radius * sp * Math.cos(camCur.theta)
        );
        camera.lookAt(0, 0.95, 0);
      }

      if (refs) {
        animState.doorOpen += (animTarget.doorOpen - animState.doorOpen) * 0.14;
        animState.winOpen += (animTarget.winOpen - animState.winOpen) * 0.14;
        animState.lightOn += (animTarget.lightOn - animState.lightOn) * 0.16;

        refs.doorPivot.rotation.y = -animState.doorOpen * 0.72;
        refs.windowPivot.rotation.z = -animState.winOpen * 0.34;
        refs.draftMat.opacity = (refs.winBeacon.tone === 'danger' ? 0.55 : 0.18) * animState.winOpen;

        refs.lampDiffuserMat.emissiveIntensity = 0.03 + animState.lightOn * 1.15;
        refs.roomCeilingLight.intensity = animState.lightOn * 1.15;

        // Пульсация ореолов датчиков с нарушениями
        const pulse = 1 + 0.28 * Math.sin(t * 5.5);
        [refs.espBeacon, refs.lightBeacon, refs.pcsBeacon, refs.winBeacon, refs.doorBeacon, refs.tempBeacon].forEach((b) => {
          if (!b) return;
          const sc = (b.tone === 'danger' || b.tone === 'warn') ? pulse : 1.0;
          b.halo.scale.set(sc, sc, sc);
        });
      }

      if (sharedRenderer && scene && camera) {
        sharedRenderer.render(scene, camera);
      }
    }

    function stop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (resizeObs) {
        resizeObs.disconnect();
        resizeObs = null;
      }
      if (scene && roomGroup) {
        scene.remove(roomGroup);
        disposeGroup(roomGroup);
        roomGroup = null;
        refs = null;
      }
      if (sharedRenderer && sharedRenderer.domElement && sharedRenderer.domElement.parentNode) {
        sharedRenderer.domElement.parentNode.removeChild(sharedRenderer.domElement);
      }
      scene = null;
      camera = null;
      hostEl = null;
      currentRoomId = null;
    }

    function mount(selector, room, settings, onTogglePc) {
      const target = typeof selector === 'string' ? document.querySelector(selector) : selector;
      if (!target || !room) return;
      if (typeof onTogglePc === 'function') onTogglePcCb = onTogglePc;

      // Если этот же кабинет уже смонтирован в этом контейнере — просто плавно обновляем состояние!
      if (hostEl === target && hostEl.isConnected && scene && refs && currentRoomId === String(room.id) && currentTotalPcs === Number(room.total)) {
        update(room, settings);
        syncSize();
        return;
      }

      stop();
      hostEl = target;
      currentRoomId = String(room.id);
      currentTotalPcs = Number(room.total || 12);
      liveRoomSnapshot = room;
      liveSettingsSnapshot = settings;

      if (!isWebGLSupported()) {
        hostEl.innerHTML = `<div class="hw3d-fallback"><strong>3D-режим WebGL недоступен в браузере</strong><p>Все показания датчиков и управление кабинетом № ${room.id} доступны на панели ниже.</p></div>`;
        return;
      }

      try {
        hostEl.innerHTML = '';
        const rend = ensureRenderer();
        const w = Math.max(280, hostEl.clientWidth || 580);
        const h = Math.max(230, hostEl.clientHeight || 300);

        scene = new THREE.Scene();
        camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 80);

        rend.setSize(w, h);
        hostEl.appendChild(rend.domElement);

        const amb = new THREE.AmbientLight(0xf4f8f2, 0.78);
        scene.add(amb);
        const sun = new THREE.DirectionalLight(0xffffff, 0.76);
        sun.position.set(7.5, 11.0, 8.5);
        scene.add(sun);
        const fill = new THREE.DirectionalLight(0xdbeee0, 0.35);
        fill.position.set(-6.0, 4.5, -5.0);
        scene.add(fill);

        Object.assign(camCur, DEFAULT_CAM);
        Object.assign(camTgt, DEFAULT_CAM);

        refs = buildClassroomGeometry(room);
        roomGroup = refs.grp;
        scene.add(roomGroup);

        animState.doorOpen = (room.online && room.door) ? 1 : 0;
        animState.winOpen = (room.online && Number(room.windows) > 0) ? 1 : 0;
        animState.lightOn = (room.online && room.light) ? 1 : 0;
        applyRoomStateTo3D(room, settings);

        if (!hostEl.dataset.orbitBound) {
          hostEl.dataset.orbitBound = '1';
          bindOrbitControls(hostEl, camTgt, 6.5, 17.5, (d) => { dragging = d; });

          // Прямой клик мышкой по любому 3D-компьютеру включает/выключает его!
          let downPos = null;
          hostEl.addEventListener('pointerdown', (e) => {
            downPos = { x: e.clientX, y: e.clientY };
          });
          hostEl.addEventListener('pointerup', (e) => {
            if (!downPos || !raycaster || !pointerNdc || !camera || !refs || !refs.pcHitTargets) return;
            const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
            downPos = null;
            if (moved > 6) return; // это было вращение камеры, а не клик по ПК
            const rect = hostEl.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
            raycaster.setFromCamera(pointerNdc, camera);
            const hits = raycaster.intersectObjects(refs.pcHitTargets, false);
            if (hits.length && hits[0].object && hits[0].object.userData.pcIndex !== undefined) {
              const pcIdx = Number(hits[0].object.userData.pcIndex);
              if (typeof onTogglePcCb === 'function') onTogglePcCb(pcIdx);
            }
          });
        }

        if (typeof ResizeObserver !== 'undefined') {
          resizeObs = new ResizeObserver(() => syncSize());
          resizeObs.observe(hostEl);
        }
        requestAnimationFrame(() => syncSize());
        setTimeout(syncSize, 80);

        rafId = requestAnimationFrame(tick);
      } catch (err) {
        console.warn('[Classroom3D Error]:', err);
        hostEl.innerHTML = `<div class="hw3d-fallback"><strong>Не удалось инициализировать 3D-сцену</strong><p>Используйте кнопки быстрого управления датчиками ниже.</p></div>`;
      }
    }

    function update(room, settings) {
      liveRoomSnapshot = room;
      liveSettingsSnapshot = settings;
      if (!refs || !room) return;
      if (String(room.id) !== currentRoomId || Number(room.total || 12) !== currentTotalPcs) {
        if (hostEl) mount(hostEl, room, settings);
        return;
      }
      applyRoomStateTo3D(room, settings);
    }

    function resetView() {
      Object.assign(camTgt, DEFAULT_CAM);
    }

    return { mount, update, stop, resetView };
  })();

  // =========================================================================
  // ЧАСТЬ 2. КРУПНЫЙ 3D-СТЕНД 5 АППАРАТНЫХ ДАТЧИКОВ (window.Hardware3DStand)
  // =========================================================================
  const MODELS_META = {
    esp32: {
      id: 'esp32',
      tabLabel: 'ESP32-WROOM-32',
      tabFactor: 'Связь x7',
      badge: 'Главный контроллер кабинета · Фактор x7',
      title: 'Микроконтроллер ESP32-WROOM-32',
      desc: 'Установлен на стене каждой аудитории (узлы ESP32-A-201 … 305). Собирает сигналы всех датчиков каждые 5 секунд и отправляет данные по Wi-Fi в облачную базу Supabase.',
      normalPill: 'В норме · Связь Wi-Fi активна (пакеты каждые 5 с)',
      trigPill: 'Обрыв связи · S0_OFFLINE (экономия 0 ₸ по правилу NFR-2)',
      specs: [
        ['Что контролирует', 'Связь с кабинетом и сбор данных со всех датчиков'],
        ['Интерфейсы', 'Wi-Fi 2,4 ГГц, 1-Wire, I²C, АЦП 12 бит, GPIO'],
        ['Таблица в Supabase', '<code>room_controllers.is_online</code>']
      ],
      parts: ['Модуль Wi-Fi ESP32', 'Антенна 2,4 ГГц', 'USB-UART CP2102', '38 контактов GPIO', 'Индикатор связи'],
      defaultCam: { theta: 0.62, phi: 0.98, radius: 6.2 }
    },
    light_module: {
      id: 'light_module',
      tabLabel: 'Свет (Реле + BH1750)',
      tabFactor: 'Свет x2',
      badge: 'Контроль освещения 120 Вт · Фактор x2',
      title: 'Датчик света BH1750 и реле SRD-05VDC',
      desc: 'Люксметр определяет, горит ли свет в аудитории (линия 120 Вт), а релейный модуль позволяет отключить забытое освещение после подтверждения дежурным.',
      normalPill: 'В норме · Освещение выключено (0,00 кВт)',
      trigPill: 'Свет включён · Нагрузка линии 0,12 кВт (120 Вт)',
      specs: [
        ['Что контролирует', 'Включённый свет в пустом кабинете (0,12 кВт)'],
        ['Диапазон датчика', 'BH1750: <code>1–65 535 лк</code> · Реле: <code>10 А / 250 В</code>'],
        ['Таблица в Supabase', '<code>telemetry_measurements.light_is_on</code>']
      ],
      parts: ['Реле SRD-05VDC', 'Клеммник 220 В', 'Оптопара защиты', 'Люксметр BH1750'],
      defaultCam: { theta: 0.58, phi: 1.02, radius: 6.3 }
    },
    temp_current: {
      id: 'temp_current',
      tabLabel: 'Ток ПК + Температура',
      tabFactor: 'ПК x1 · Климат x5',
      badge: 'Мощность компьютеров и климат · Факторы x1, x5',
      title: 'Токовые клещи SCT-013 и термодатчик DS18B20',
      desc: 'Трансформатор тока SCT-013-030 бесконтактно измеряет нагрузку включённых компьютеров (по 150 Вт), а стальной зонд DS18B20 следит за температурой воздуха (норма 18–26 °C).',
      normalPill: 'В норме · T = 22,0 °C, нагрузка в штатном режиме',
      trigPill: 'Нарушение · Перегрузка линии ПК (1,80 кВт) и перегрев 27,4 °C',
      specs: [
        ['Что контролирует', 'Забытые ПК (по 0,15 кВт) и температуру 18–26 °C'],
        ['Точность измерений', 'DS18B20: <code>±0,5 °C</code> · SCT-013: <code>0–30 А</code>'],
        ['Таблица в Supabase', '<code>active_pcs_count</code>, <code>temp_celsius</code>']
      ],
      parts: ['Трансформатор тока SCT-013', 'Кабель питания ПК', 'Термозонд DS18B20'],
      defaultCam: { theta: 0.48, phi: 1.08, radius: 6.5 }
    },
    window_mc38: {
      id: 'window_mc38',
      tabLabel: 'Датчик окна MC-38',
      tabFactor: 'Окно x6',
      badge: 'Контроль открытых окон · Фактор x6',
      title: 'Магнитный датчик окна MC-38',
      desc: 'Фиксирует открытую створку окна. Если кабинет пуст или температура падает ниже 18 °C, система сразу помечает датчик красным и предупреждает о выхолаживании.',
      normalPill: 'В норме · Окно плотно закрыто',
      trigPill: 'Нарушение · Окно открыто (угроза выхолаживания)',
      specs: [
        ['Что контролирует', 'Открытые окна в свободной аудитории'],
        ['Принцип работы', 'Магнитный геркон (срабатывает при зазоре > 15 мм)'],
        ['Таблица в Supabase', '<code>telemetry_measurements.open_windows_count</code>']
      ],
      parts: ['Оконная ПВХ-рама', 'Откидная створка', 'Пара геркон + магнит MC-38'],
      defaultCam: { theta: 0.52, phi: 1.18, radius: 6.6 }
    },
    door_mc38: {
      id: 'door_mc38',
      tabLabel: 'Геркон двери MC-38',
      tabFactor: 'Дверь x6',
      badge: 'Контроль входной двери · Фактор x6',
      title: 'Датчик открытия двери MC-38',
      desc: 'Установлен на дверной коробке аудитории. Показывает, закрыт ли компьютерный класс после окончания занятия.',
      normalPill: 'В норме · Входная дверь закрыта (контакт замкнут)',
      trigPill: 'Внимание · Дверь открыта (размыкание геркона)',
      specs: [
        ['Что контролирует', 'Положение входной двери аудитории'],
        ['Подключение', 'Цифровой вход GPIO контроллера ESP32'],
        ['Таблица в Supabase', '<code>telemetry_measurements.door_is_open</code>']
      ],
      parts: ['Геркон на косяке', 'Неодимовый магнит на двери', 'Шлейф к ESP32'],
      defaultCam: { theta: 0.55, phi: 1.12, radius: 6.0 }
    }
  };

  function buildESP32Model(group) {
    const refs = {};
    const pcbMat = new THREE.MeshStandardMaterial({ color: 0x192822, roughness: 0.62, metalness: 0.15 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xd9a83e, roughness: 0.28, metalness: 0.88 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xcbd3d6, roughness: 0.25, metalness: 0.82 });
    const chipMat = new THREE.MeshStandardMaterial({ color: 0x1e2224, roughness: 0.5, metalness: 0.2 });
    const plasticHdr = new THREE.MeshStandardMaterial({ color: 0x161918, roughness: 0.8 });

    group.add(new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.12, 4.35), pcbMat));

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

    const shieldTex = makeLabelTexture(['ESP32-WROOM-32', 'Wi-Fi · BLE · 2.4GHz', 'SKU NODE'], {
      w: 256, h: 256, bg: '#cfd6d8', fg: '#22312b', border: '#9aa5a8', fontSize: 22, subSize: 16
    });
    const shield = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.28, 1.75), [
      metalMat, metalMat,
      new THREE.MeshStandardMaterial({ map: shieldTex, roughness: 0.3, metalness: 0.75 }),
      metalMat, metalMat, metalMat
    ]);
    shield.position.set(0, 0.2, -0.55);
    group.add(shield);

    const cp2102 = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.46), chipMat);
    cp2102.position.set(-0.28, 0.1, 0.82);
    group.add(cp2102);

    const usb = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.26, 0.56), metalMat);
    usb.position.set(0, 0.16, 2.02);
    group.add(usb);

    [-0.68, 0.68].forEach((bx) => {
      const btnBase = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.34), metalMat);
      btnBase.position.set(bx, 0.1, 1.68);
      group.add(btnBase);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.09, 16), chipMat);
      cap.position.set(bx, 0.16, 1.68);
      group.add(cap);
    });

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

    const pwrLed = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.08, 0.09),
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.75 })
    );
    pwrLed.position.set(-0.42, 0.1, 1.32);
    group.add(pwrLed);

    const statusLedMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.2 });
    const statusLed = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 16), statusLedMat);
    statusLed.position.set(0.42, 0.12, 1.32);
    group.add(statusLed);

    const ledLight = new THREE.PointLight(0x22c55e, 0.9, 2.5);
    ledLight.position.set(0.42, 0.35, 1.32);
    group.add(ledLight);

    const sp1 = makeCalloutSprite('ESP32-WROOM-32 (Wi-Fi)', 'ok');
    sp1.position.set(0, 0.88, -0.55);
    group.add(sp1);

    refs.statusLedMat = statusLedMat;
    refs.ledLight = ledLight;
    refs.sp1 = sp1;
    return refs;
  }

  function buildDoorMC38Model(group) {
    const refs = {};
    const jambMat = new THREE.MeshStandardMaterial({ color: 0xe3e8e1, roughness: 0.82 });
    const doorWoodMat = new THREE.MeshStandardMaterial({ color: 0xd5dec9, roughness: 0.68 });
    const sensorWhiteMat = new THREE.MeshStandardMaterial({ color: 0xfafcfb, roughness: 0.35, metalness: 0.05 });

    const jamb = new THREE.Mesh(new THREE.BoxGeometry(1.15, 3.6, 0.65), jambMat);
    jamb.position.set(-1.15, 0.1, 0);
    group.add(jamb);

    const headerBar = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.45, 0.65), jambMat);
    headerBar.position.set(0.15, 2.05, 0);
    group.add(headerBar);

    const mcTex = makeLabelTexture(['MC-38', 'REED NC'], { w: 192, h: 96, bg: '#f8faf8', fg: '#23654e', border: '#d5e0d6', fontSize: 24, subSize: 16 });
    const reedBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 1.25, 0.36),
      [sensorWhiteMat, sensorWhiteMat, sensorWhiteMat, sensorWhiteMat, new THREE.MeshStandardMaterial({ map: mcTex, roughness: 0.35 }), sensorWhiteMat]
    );
    reedBox.position.set(-0.82, 0.55, 0.48);
    group.add(reedBox);

    const indMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 0.95 });
    const indBulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 16), indMat);
    indBulb.position.set(-1.15, 1.5, 0.38);
    group.add(indBulb);

    const doorPivot = new THREE.Group();
    doorPivot.position.set(1.85, 0.05, 0);
    group.add(doorPivot);

    const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(2.35, 3.45, 0.48), doorWoodMat);
    doorLeaf.position.set(-1.18, 0, 0);
    doorPivot.add(doorLeaf);

    const magTex = makeLabelTexture(['MAGNET', 'NdFeB'], { w: 192, h: 96, bg: '#f8faf8', fg: '#4b6355', border: '#d5e0d6', fontSize: 22, subSize: 16 });
    const magBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 1.25, 0.36),
      [sensorWhiteMat, sensorWhiteMat, sensorWhiteMat, sensorWhiteMat, new THREE.MeshStandardMaterial({ map: magTex, roughness: 0.35 }), sensorWhiteMat]
    );
    magBox.position.set(-2.12, 0.5, 0.42);
    doorPivot.add(magBox);

    const fluxMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 0.8, transparent: true, opacity: 0.85 });
    const fluxBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.48, 12), fluxMat);
    fluxBeam.rotation.z = Math.PI / 2;
    fluxBeam.position.set(-0.55, 0.55, 0.48);
    group.add(fluxBeam);

    const sp1 = makeCalloutSprite('Дверь закрыта (Норма)', 'ok');
    sp1.position.set(-0.35, 1.45, 0.85);
    group.add(sp1);

    refs.doorPivot = doorPivot;
    refs.indMat = indMat;
    refs.fluxMat = fluxMat;
    refs.sp1 = sp1;
    return refs;
  }

  function buildWindowMC38Model(group) {
    const refs = {};
    const pvcMat = new THREE.MeshStandardMaterial({ color: 0xf4f7f4, roughness: 0.42 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0xbde0ec, transparent: true, opacity: 0.42, roughness: 0.15 });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0xc2cbc6, roughness: 0.3, metalness: 0.72 });
    const sensorMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });

    const frameW = 3.2, frameH = 3.5, thick = 0.28, depth = 0.42;
    const topF = new THREE.Mesh(new THREE.BoxGeometry(frameW, thick, depth), pvcMat);
    topF.position.set(0, frameH / 2 - thick / 2, 0);
    group.add(topF);
    const botF = new THREE.Mesh(new THREE.BoxGeometry(frameW, thick + 0.08, depth + 0.22), pvcMat);
    botF.position.set(0, -frameH / 2 + thick / 2, 0.08);
    group.add(botF);
    const leftF = new THREE.Mesh(new THREE.BoxGeometry(thick, frameH, depth), pvcMat);
    leftF.position.set(-frameW / 2 + thick / 2, 0, 0);
    group.add(leftF);
    const rightF = new THREE.Mesh(new THREE.BoxGeometry(thick, frameH, depth), pvcMat);
    rightF.position.set(frameW / 2 - thick / 2, 0, 0);
    group.add(rightF);

    const reedSensor = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.22, 0.26), sensorMat);
    reedSensor.position.set(0.65, frameH / 2 - 0.14, 0.3);
    group.add(reedSensor);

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

    const handlePivot = new THREE.Group();
    handlePivot.position.set(sashW / 2 - sBar / 2, sashH * 0.52, 0.18);
    sashPivot.add(handlePivot);
    handlePivot.add(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.08), handleMat));
    const hGrip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.55, 0.09), handleMat);
    hGrip.position.set(0, -0.22, 0.1);
    handlePivot.add(hGrip);

    const sashMag = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.2, 0.24), sensorMat);
    sashMag.position.set(0.65, sashH - 0.1, 0.22);
    sashPivot.add(sashMag);

    const draftMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.9, transparent: true, opacity: 0.0 });
    const draftBar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.5, 16), draftMat);
    draftBar.rotation.z = Math.PI / 2;
    draftBar.position.set(0, frameH / 2 + 0.28, 0.28);
    group.add(draftBar);

    const sp = makeCalloutSprite('Окно закрыто (Норма)', 'ok');
    sp.position.set(0.35, frameH / 2 + 0.58, 0.35);
    group.add(sp);

    refs.sashPivot = sashPivot;
    refs.handlePivot = handlePivot;
    refs.draftMat = draftMat;
    refs.sp1 = sp;
    return refs;
  }

  function buildLightModuleModel(group) {
    const refs = {};
    const bluePcb = new THREE.MeshStandardMaterial({ color: 0x1d5b96, roughness: 0.52, metalness: 0.15 });
    const relayBlue = new THREE.MeshStandardMaterial({ color: 0x2274bd, roughness: 0.32, metalness: 0.08 });
    const termGreen = new THREE.MeshStandardMaterial({ color: 0x27824c, roughness: 0.48 });
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xd4dcde, roughness: 0.25, metalness: 0.85 });
    const chipMat = new THREE.MeshStandardMaterial({ color: 0x1a1e20, roughness: 0.5 });

    const rPcb = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.12, 1.95), bluePcb);
    rPcb.position.set(-0.75, 0, 0.15);
    group.add(rPcb);

    const relTex = makeLabelTexture(['SONGLE RELAY', 'SRD-05VDC-SL-C', '10A 250VAC'], {
      w: 256, h: 160, bg: '#2376c2', fg: '#ffffff', border: '#5ba4e5', fontSize: 22, subSize: 16
    });
    const relayCube = new THREE.Mesh(
      new THREE.BoxGeometry(1.38, 1.05, 1.12),
      [relayBlue, relayBlue, new THREE.MeshStandardMaterial({ map: relTex, roughness: 0.3 }), relayBlue, relayBlue, relayBlue]
    );
    relayCube.position.set(-0.62, 0.58, 0.15);
    group.add(relayCube);

    const term = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.72, 1.28), termGreen);
    term.position.set(-1.82, 0.42, 0.15);
    group.add(term);
    [-0.38, 0, 0.38].forEach((tz) => {
      const screw = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 14), metalMat);
      screw.position.set(-1.82, 0.8, 0.15 + tz);
      group.add(screw);
    });

    const trigLedMat = new THREE.MeshStandardMaterial({ color: 0x64748b, emissive: 0x000000, emissiveIntensity: 0.0 });
    const trigLed = new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 14), trigLedMat);
    trigLed.position.set(0.38, 0.14, -0.45);
    group.add(trigLed);

    const bhPcb = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.11, 1.15), bluePcb);
    bhPcb.position.set(1.55, 0, 0.35);
    group.add(bhPcb);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 16, 16),
      new THREE.MeshStandardMaterial({ color: 0xe2f4f8, transparent: true, opacity: 0.82, roughness: 0.1 })
    );
    dome.scale.set(1, 0.55, 1);
    dome.position.set(1.55, 0.16, 0.35);
    group.add(dome);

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

    const sp1 = makeCalloutSprite('Свет выключен (0,00 кВт)', 'ok');
    sp1.position.set(0.2, 2.35, -0.75);
    group.add(sp1);

    refs.trigLedMat = trigLedMat;
    refs.lampDiffuserMat = lampDiffuserMat;
    refs.lampGlow = lampGlow;
    refs.sp1 = sp1;
    return refs;
  }

  function buildTempCurrentModel(group) {
    const refs = {};
    const cableBlk = new THREE.MeshStandardMaterial({ color: 0x222725, roughness: 0.72 });
    const sctBlue = new THREE.MeshStandardMaterial({ color: 0x1d70b8, roughness: 0.36 });
    const ferriteMat = new THREE.MeshStandardMaterial({ color: 0x3b4245, roughness: 0.5, metalness: 0.45 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xd5dde0, roughness: 0.18, metalness: 0.9 });

    const powerCable = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 4.7, 24), cableBlk);
    powerCable.rotation.z = Math.PI / 2;
    powerCable.position.set(0, 0.45, -0.35);
    group.add(powerCable);

    const pulseRings = [];
    const ringMat = new THREE.MeshStandardMaterial({ color: 0x2da876, emissive: 0x23654e, emissiveIntensity: 0.75, transparent: true, opacity: 0.75 });
    for (let i = 0; i < 3; i++) {
      const torus = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.032, 12, 28), ringMat);
      torus.rotation.y = Math.PI / 2;
      torus.position.set(-1.8 + i * 1.4, 0.45, -0.35);
      group.add(torus);
      pulseRings.push(torus);
    }

    const sctTex = makeLabelTexture(['SCT-013-030', '30A / 1V', 'YHDC CT'], {
      w: 256, h: 160, bg: '#1e73be', fg: '#ffffff', border: '#6fb3eb', fontSize: 23, subSize: 16
    });
    const sctBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 1.65, 1.25),
      [sctBlue, sctBlue, sctBlue, sctBlue, new THREE.MeshStandardMaterial({ map: sctTex, roughness: 0.35 }), sctBlue]
    );
    sctBody.position.set(-0.15, 0.45, -0.35);
    group.add(sctBody);

    const jawTop = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.34, 1.05), ferriteMat);
    jawTop.position.set(-0.15, 1.32, -0.35);
    group.add(jawTop);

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

    const thermHaloMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x16a34a, emissiveIntensity: 0.7, transparent: true, opacity: 0.72 });
    const thermHalo = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.035, 14, 28), thermHaloMat);
    thermHalo.rotation.y = Math.PI / 2;
    thermHalo.position.set(1.2, 0, 0);
    probeGroup.add(thermHalo);

    const sp1 = makeCalloutSprite('Ток ПК и температура в норме', 'ok');
    sp1.position.set(0.1, 1.95, 0.1);
    group.add(sp1);

    refs.pulseRings = pulseRings;
    refs.ringMat = ringMat;
    refs.thermHalo = thermHalo;
    refs.thermHaloMat = thermHaloMat;
    refs.sp1 = sp1;
    return refs;
  }

  const BUILDERS = {
    esp32: buildESP32Model,
    light_module: buildLightModuleModel,
    temp_current: buildTempCurrentModel,
    window_mc38: buildWindowMC38Model,
    door_mc38: buildDoorMC38Model
  };

  let activeModelKey = 'esp32';
  let autoRotate = true;
  let isTriggered = false;
  let animProgress = 0;

  let standRenderer = null;
  let standScene = null;
  let standCamera = null;
  let modelRoot = null;
  let currentRefs = {};
  let standRafId = null;
  let standResizeObs = null;
  let standHostEl = null;
  let standDragging = false;

  const standCamCur = { theta: 0.62, phi: 0.98, radius: 6.2 };
  const standCamTgt = { theta: 0.62, phi: 0.98, radius: 6.2 };

  function ensureStandRenderer() {
    if (!standRenderer) {
      standRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      standRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    }
    return standRenderer;
  }

  function syncStandSize() {
    if (!standHostEl || !standHostEl.isConnected || !standRenderer || !standCamera) return;
    const canvasHost = standHostEl.querySelector('#hw3d-canvas-host');
    if (!canvasHost) return;
    const nw = Math.max(260, canvasHost.clientWidth || 540);
    const nh = Math.max(230, canvasHost.clientHeight || 335);
    standCamera.aspect = nw / nh;
    standCamera.updateProjectionMatrix();
    standRenderer.setSize(nw, nh);
  }

  function loadModelIntoScene(key) {
    activeModelKey = MODELS_META[key] ? key : 'esp32';
    isTriggered = false;
    animProgress = 0;
    Object.assign(standCamTgt, MODELS_META[activeModelKey].defaultCam);

    if (standScene && modelRoot) {
      standScene.remove(modelRoot);
      disposeGroup(modelRoot);
    }
    if (standScene) {
      modelRoot = new THREE.Group();
      currentRefs = BUILDERS[activeModelKey](modelRoot) || {};
      standScene.add(modelRoot);
    }
    syncOverlayAndSpecDOM();
  }

  function syncOverlayAndSpecDOM() {
    if (!standHostEl) return;
    const meta = MODELS_META[activeModelKey];
    standHostEl.querySelectorAll('[data-hw3d-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.hw3dTab === activeModelKey);
    });

    const pill = standHostEl.querySelector('#hw3d-live-pill');
    const pillTxt = standHostEl.querySelector('#hw3d-live-pill-text');
    if (pill && pillTxt) {
      pill.classList.toggle('triggered', isTriggered);
      pillTxt.textContent = isTriggered ? meta.trigPill : meta.normalPill;
    }

    const rotBtn = standHostEl.querySelector('#hw3d-autorotate-btn');
    if (rotBtn) {
      rotBtn.classList.toggle('hw3d-btn-active', autoRotate);
      rotBtn.textContent = autoRotate ? '⟳ Автоповорот: ВКЛ' : '⟳ Автоповорот: ВЫКЛ';
    }

    const trigBtn = standHostEl.querySelector('#hw3d-trigger-btn');
    if (trigBtn) {
      trigBtn.classList.toggle('primary', !isTriggered);
      trigBtn.classList.toggle('hw3d-btn-active', isTriggered);
      trigBtn.textContent = isTriggered ? '✓ Вернуть датчик в норму' : '⚡ Проверить срабатывание';
    }

    if (currentRefs && currentRefs.sp1) {
      updateCalloutSprite(
        currentRefs.sp1,
        isTriggered ? meta.trigPill.split('·')[0].trim() : meta.normalPill.split('·')[0].trim(),
        isTriggered ? 'danger' : 'ok'
      );
    }

    const specBox = standHostEl.querySelector('#hw3d-spec-card');
    if (specBox) {
      const roomCtx = window.__focus3dRoomId ? ` · Кабинет № ${window.__focus3dRoomId}` : '';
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

  function stepStandAnimations(tSec) {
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
        currentRefs.statusLedMat.color.setHex(0xef4444);
        currentRefs.statusLedMat.emissive.setHex(0xdc2626);
        currentRefs.statusLedMat.emissiveIntensity = warnPulse;
        currentRefs.ledLight.color.setHex(0xef4444);
        currentRefs.ledLight.intensity = warnPulse * 0.6;
      }
    } else if (activeModelKey === 'door_mc38' && currentRefs.doorPivot) {
      currentRefs.doorPivot.rotation.y = -animProgress * 0.52;
      currentRefs.doorPivot.position.x = 1.85 + animProgress * 0.25;
      const closed = animProgress < 0.35;
      currentRefs.indMat.color.setHex(closed ? 0x22c55e : 0xef4444);
      currentRefs.indMat.emissive.setHex(closed ? 0x22c55e : 0xef4444);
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
      currentRefs.ringMat.color.setHex(isTriggered ? 0xef4444 : 0x2da876);
      currentRefs.ringMat.emissive.setHex(isTriggered ? 0xdc2626 : 0x23654e);
      currentRefs.thermHaloMat.color.setHex(isTriggered ? 0xef4444 : 0x22c55e);
      currentRefs.thermHaloMat.emissive.setHex(isTriggered ? 0xdc2626 : 0x16a34a);
      const hScale = 1 + 0.14 * Math.sin(tSec * (isTriggered ? 7 : 3));
      currentRefs.thermHalo.scale.set(hScale, hScale, 1);
    }
  }

  function animateStandLoop(nowMs) {
    if (!standHostEl || !standHostEl.isConnected) {
      stopStand();
      return;
    }
    standRafId = requestAnimationFrame(animateStandLoop);
    const tSec = (nowMs || 0) * 0.001;

    if (autoRotate && !standDragging) {
      standCamTgt.theta += 0.0045;
    }
    standCamCur.theta += (standCamTgt.theta - standCamCur.theta) * 0.14;
    standCamCur.phi += (standCamTgt.phi - standCamCur.phi) * 0.14;
    standCamCur.radius += (standCamTgt.radius - standCamCur.radius) * 0.16;

    if (standCamera) {
      const sp = Math.sin(standCamCur.phi);
      standCamera.position.set(
        standCamCur.radius * sp * Math.sin(standCamCur.theta),
        standCamCur.radius * Math.cos(standCamCur.phi),
        standCamCur.radius * sp * Math.cos(standCamCur.theta)
      );
      standCamera.lookAt(0, 0.2, 0);
    }

    stepStandAnimations(tSec);

    if (standRenderer && standScene && standCamera) {
      standRenderer.render(standScene, standCamera);
    }
  }

  function stopStand() {
    if (standRafId) {
      cancelAnimationFrame(standRafId);
      standRafId = null;
    }
    if (standResizeObs) {
      standResizeObs.disconnect();
      standResizeObs = null;
    }
    if (standScene && modelRoot) {
      standScene.remove(modelRoot);
      disposeGroup(modelRoot);
      modelRoot = null;
      currentRefs = {};
    }
    if (standRenderer && standRenderer.domElement && standRenderer.domElement.parentNode) {
      standRenderer.domElement.parentNode.removeChild(standRenderer.domElement);
    }
    standScene = null;
    standCamera = null;
    standHostEl = null;
  }

  function mountStand(selector) {
    const target = typeof selector === 'string' ? document.querySelector(selector) : selector;
    if (!target) return;

    stopStand();
    standHostEl = target;

    const tabsHtml = Object.values(MODELS_META).map((m) => `
      <button type="button" class="hw3d-tab ${m.id === activeModelKey ? 'active' : ''}" data-hw3d-tab="${m.id}">
        <span>${m.tabLabel}</span><small>${m.tabFactor}</small>
      </button>
    `).join('');

    standHostEl.innerHTML = `
      <div class="hw3d-top">
        <div>
          <h2>3D-стенд датчиков и контроллера крупным планом</h2>
          <p>Выберите любой датчик сверху, вращайте его мышкой или пальцем и нажмите «Проверить срабатывание», чтобы увидеть работу узла в действии.</p>
        </div>
        <span class="badge badge-green">5 датчиков в 3D</span>
      </div>
      <div class="hw3d-tabs" role="tablist" aria-label="Выбор 3D-модели датчика или платы">
        ${tabsHtml}
      </div>
      <div class="hw3d-body">
        <div class="hw3d-stage-wrap">
          <div class="hw3d-overlay-top">
            <div class="hw3d-live-pill" id="hw3d-live-pill">
              <span class="hw3d-live-dot"></span>
              <span id="hw3d-live-pill-text">В норме</span>
            </div>
            <span class="hw3d-gesture-hint">Мышь / палец — вращение · Колёсико — зум</span>
          </div>
          <div class="hw3d-canvas-host" id="hw3d-canvas-host" aria-label="Интерактивная 3D-сцена аппаратного модуля"></div>
          <div class="hw3d-toolbar">
            <div class="hw3d-toolbar-left">
              <button type="button" class="button primary" id="hw3d-trigger-btn">⚡ Проверить срабатывание</button>
              <button type="button" class="button ${autoRotate ? 'hw3d-btn-active' : ''}" id="hw3d-autorotate-btn">⟳ Автоповорот: ВКЛ</button>
            </div>
            <div class="hw3d-toolbar-right">
              <button type="button" class="button" id="hw3d-reset-cam-btn">Сбросить вид</button>
            </div>
          </div>
        </div>
        <aside class="hw3d-spec-card" id="hw3d-spec-card" aria-label="Паспорт выбранного аппаратного модуля"></aside>
      </div>
    `;

    standHostEl.querySelectorAll('[data-hw3d-tab]').forEach((btn) => {
      btn.onclick = () => loadModelIntoScene(btn.dataset.hw3dTab);
    });

    const trigBtn = standHostEl.querySelector('#hw3d-trigger-btn');
    if (trigBtn) {
      trigBtn.onclick = () => {
        isTriggered = !isTriggered;
        syncOverlayAndSpecDOM();
      };
    }

    const rotBtn = standHostEl.querySelector('#hw3d-autorotate-btn');
    if (rotBtn) {
      rotBtn.onclick = () => {
        autoRotate = !autoRotate;
        syncOverlayAndSpecDOM();
      };
    }

    const resetBtn = standHostEl.querySelector('#hw3d-reset-cam-btn');
    if (resetBtn) {
      resetBtn.onclick = () => {
        Object.assign(standCamTgt, MODELS_META[activeModelKey].defaultCam);
      };
    }

    const canvasHost = standHostEl.querySelector('#hw3d-canvas-host');
    if (!isWebGLSupported() || !canvasHost) {
      if (canvasHost) {
        canvasHost.innerHTML = `
          <div class="hw3d-fallback">
            <strong>3D-ускорение WebGL недоступно в текущем окружении браузера</strong>
            <p>Описание работы и характеристики всех 5 датчиков доступны в карточке справа и переключаются кнопками сверху.</p>
          </div>
        `;
      }
      syncOverlayAndSpecDOM();
      return;
    }

    try {
      const rend = ensureStandRenderer();
      const w = Math.max(260, canvasHost.clientWidth || 540);
      const h = Math.max(230, canvasHost.clientHeight || 335);

      standScene = new THREE.Scene();
      standCamera = new THREE.PerspectiveCamera(40, w / h, 0.1, 60);

      rend.setSize(w, h);
      canvasHost.appendChild(rend.domElement);

      standScene.add(new THREE.AmbientLight(0xf6faf5, 0.85));
      const dirKey = new THREE.DirectionalLight(0xffffff, 0.88);
      dirKey.position.set(5.5, 8.5, 6.0);
      standScene.add(dirKey);
      const dirFill = new THREE.DirectionalLight(0xdaf0e2, 0.45);
      dirFill.position.set(-5.0, 3.5, -4.5);
      standScene.add(dirFill);

      const grid = new THREE.GridHelper(7.5, 15, 0xc3d4c4, 0xdfe9df);
      grid.position.y = -1.65;
      standScene.add(grid);

      const padDisc = new THREE.Mesh(
        new THREE.CylinderGeometry(2.65, 2.65, 0.03, 48),
        new THREE.MeshStandardMaterial({ color: 0xe6efe6, roughness: 0.9, transparent: true, opacity: 0.65 })
      );
      padDisc.position.y = -1.67;
      standScene.add(padDisc);

      bindOrbitControls(canvasHost, standCamTgt, 3.3, 10.8, (d) => { standDragging = d; });
      Object.assign(standCamCur, MODELS_META[activeModelKey].defaultCam);
      loadModelIntoScene(activeModelKey);

      if (typeof ResizeObserver !== 'undefined') {
        standResizeObs = new ResizeObserver(() => syncStandSize());
        standResizeObs.observe(canvasHost);
      }
      requestAnimationFrame(() => syncStandSize());
      setTimeout(syncStandSize, 80);

      standRafId = requestAnimationFrame(animateStandLoop);
    } catch (err) {
      console.warn('[Hardware3DStand Fallback]:', err);
      canvasHost.innerHTML = `
        <div class="hw3d-fallback">
          <strong>Не удалось инициализировать WebGL-контекст</strong>
          <p>Выберите любую из 5 вкладок сверху для просмотра характеристик датчика.</p>
        </div>
      `;
      syncOverlayAndSpecDOM();
    }
  }

  window.Classroom3D = Classroom3D;
  window.Hardware3DStand = {
    mount: mountStand,
    stop: stopStand,
    resize: syncStandSize,
    selectModel: function (modelKey) {
      if (MODELS_META[modelKey]) {
        activeModelKey = modelKey;
        if (standHostEl && standHostEl.isConnected) {
          loadModelIntoScene(modelKey);
        }
      }
    }
  };
})();
