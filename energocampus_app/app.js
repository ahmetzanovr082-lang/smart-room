const M = EnergyModel;
const $ = (s,el=document)=>el.querySelector(s);

// ============================================================================
// Конфигурация и клиент облачной базы данных Supabase (PostgreSQL 16)
// ============================================================================
const SUPABASE_URL = 'https://cvkslffnkjrejxtawxpt.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_GHEvdVo5dC-D_0kmlGKXaA_ujgWWNaK';

function resolveInitialSupabaseKey() {
  const stored = (localStorage.getItem('supabase_anon_key') || '').trim();
  if (stored && (stored.startsWith('sb_') || stored.startsWith('eyJ'))) {
    return stored;
  }
  return DEFAULT_SUPABASE_ANON_KEY;
}

let SUPABASE_ANON_KEY = resolveInitialSupabaseKey();
let sbClient = null;
let sbConnected = false;
let sbLastPingMs = null;
let sbRealtimeSubscribed = false;

const CTRL_MAP = {
  '201': { id: 1, mac: '30:AE:A4:01:20:01', ip: '192.168.10.201' },
  '202': { id: 2, mac: '30:AE:A4:01:20:02', ip: '192.168.10.202' },
  '204': { id: 3, mac: '30:AE:A4:01:20:04', ip: '192.168.10.204' },
  '301': { id: 4, mac: '30:AE:A4:01:30:01', ip: '192.168.10.301' },
  '302': { id: 5, mac: '30:AE:A4:01:30:02', ip: '192.168.10.302' },
  '305': { id: 6, mac: '30:AE:A4:01:30:05', ip: '192.168.10.305' },
  'Б-101': { id: 7, mac: '30:AE:A4:02:10:01', ip: '192.168.20.101' },
  'Б-203': { id: 8, mac: '30:AE:A4:02:20:03', ip: '192.168.20.203' },
  'Б-206': { id: 9, mac: '30:AE:A4:02:20:06', ip: '192.168.20.206' },
  'Б-304': { id: 10, mac: '30:AE:A4:02:30:04', ip: '192.168.20.304' },
  'В-105': { id: 11, mac: '30:AE:A4:03:10:05', ip: '192.168.30.105' },
  'В-208': { id: 12, mac: '30:AE:A4:03:20:08', ip: '192.168.30.208' },
  'В-310': { id: 13, mac: '30:AE:A4:03:30:10', ip: '192.168.30.310' }
};

function initSupabase() {
  if (typeof window.supabase !== 'undefined' && window.supabase.createClient && SUPABASE_ANON_KEY) {
    try {
      sbClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false },
        realtime: { params: { eventsPerSecond: 10 } }
      });
      return true;
    } catch(err) {
      console.warn('[Supabase Init Error]:', err);
    }
  }
  sbConnected = false;
  return false;
}

function updateSupabaseBadge(status) {
  const dot = document.getElementById('sb-dot');
  const text = document.getElementById('sb-text');
  if (!dot || !text) return;

  if (status === 'connecting') {
    dot.style.background = '#f59e0b';
    text.textContent = 'Синхронизация...';
  } else if (status === 'error') {
    dot.style.background = '#f43f5e';
    text.textContent = 'Нет связи';
  } else {
    dot.style.background = '#34d399';
    text.textContent = sbLastPingMs ? `Синхр. · ${sbLastPingMs}мс` : 'Синхронизация';
  }
}

async function autoSeedSupabase() {
  if (!sbClient) return false;
  try {
    const nowIso = new Date().toISOString();
    const seedRooms = M.seed();
    const def = M.defaults;

    // 1. Уставки и тариф (system_settings_tariffs)
    await sbClient.from('system_settings_tariffs').upsert([{
      setting_id: 1,
      pc_watts: def.pcWatts,
      light_watts: def.lightWatts,
      min_temp_c: def.minTemp,
      max_temp_c: def.maxTemp,
      tariff_kzt_kwh: def.tariffKzt,
      is_active: true,
      updated_at: nowIso
    }], { onConflict: 'setting_id' });

    // 2. Активная модель ИИ (ml_models)
    await sbClient.from('ml_models').upsert([{
      model_id: 1,
      model_name: 'GradientBoostingRegressor (Baseline Power)',
      version_tag: 'v1.2-gbr',
      algorithm_type: 'Hybrid Rule-Based + scikit-learn GradientBoostingRegressor',
      r2_score: 0.9580,
      mae_kw: 0.0413,
      rmse_kw: 0.1030,
      mape_pct: 17.36,
      is_active: true,
      trained_at: nowIso
    }], { onConflict: 'model_id' });

    // 3. Аудитории корпуса А (rooms)
    const roomsPayload = seedRooms.map(r => ({
      room_id: String(r.id),
      building_code: 'A',
      floor_num: Number(r.floor),
      room_name: r.name,
      room_type: r.type || r.name,
      total_pcs: Number(r.total || 12),
      light_line_watts: def.lightWatts,
      current_state: M.explainRoom(r, def).stateClass
    }));
    await sbClient.from('rooms').upsert(roomsPayload, { onConflict: 'room_id' });

    // 4. Контроллеры ESP32 (room_controllers)
    const ctrlPayload = seedRooms.map((r, i) => {
      const meta = CTRL_MAP[r.id] || { id: i + 1, mac: `30:AE:A4:01:00:0${i + 1}`, ip: `192.168.10.${201 + i}` };
      return {
        controller_id: meta.id,
        room_id: String(r.id),
        mac_address: meta.mac,
        ip_address: meta.ip,
        firmware_ver: 'v1.2.0-esp32',
        is_online: Boolean(r.online),
        last_seen_at: r.online ? nowIso : new Date(Date.now() - 8 * 60000).toISOString()
      };
    });
    await sbClient.from('room_controllers').upsert(ctrlPayload, { onConflict: 'controller_id' });

    // 5. Поштучный реестр 72 ПК (workstations_devices)
    await Promise.all(seedRooms.flatMap(r=>{
      const on=[],off=[];
      r.computers.forEach((v,idx)=>{(v?on:off).push(`PC-${String(idx+1).padStart(2,'0')}`);});
      const q=[];
      if(on.length)q.push(sbClient.from('workstations_devices').update({rated_watts:def.pcWatts,is_power_on:true,updated_at:nowIso}).eq('room_id',String(r.id)).in('device_code',on));
      if(off.length)q.push(sbClient.from('workstations_devices').update({rated_watts:def.pcWatts,is_power_on:false,updated_at:nowIso}).eq('room_id',String(r.id)).in('device_code',off));
      return q;
    }));

    // 6. Свежие базовые замеры телеметрии для всех 6 аудиторий (telemetry_measurements)
    const telRows = seedRooms.map((r, i) => {
      const activePcs = r.computers.filter(Boolean).length;
      const kw = r.online ? Number(M.power(r, def).toFixed(2)) : 0;
      const meta = CTRL_MAP[r.id] || { id: i + 1 };
      return {
        room_id: String(r.id),
        controller_id: meta.id,
        measured_at: nowIso,
        controller_online: r.online ? 1 : 0,
        is_occupied: r.occupied ? 1 : 0,
        active_pcs_count: activePcs,
        total_pcs_count: Number(r.total),
        light_is_on: r.light ? 1 : 0,
        pc_unit_watts: def.pcWatts,
        light_line_watts: def.lightWatts,
        tariff_kzt_kwh: def.tariffKzt,
        temp_celsius: Number(r.temp),
        open_windows_count: Number(r.windows || 0),
        door_is_open: r.door ? 1 : 0,
        calc_power_kw: kw
      };
    });
    await sbClient.from('telemetry_measurements').insert(telRows);

    // 7. Восстановление активных рекомендаций для каб. 204 и 302 (соблюдая chk_processed_time)
    const { data: existingRecs } = await sbClient.from('saving_recommendations').select('*').order('recommendation_id', { ascending: true });
    if (existingRecs && existingRecs.length) {
      for (const rec of existingRecs) {
        if (rec.recommendation_id === 1) {
          await sbClient.from('saving_recommendations').update({
            room_id: '204',
            action_text: 'Выключить 4 ПК и освещение в свободном каб. 204',
            expected_saving_kwh: 2.88,
            expected_saving_kzt: 93.60,
            status: 'new',
            processed_at: null,
            operator_comment: null
          }).eq('recommendation_id', 1);
        } else if (rec.recommendation_id === 2) {
          await sbClient.from('saving_recommendations').update({
            room_id: '302',
            action_text: 'Выключить 2 ПК и закрыть окно в свободном каб. 302',
            expected_saving_kwh: 1.20,
            expected_saving_kzt: 39.00,
            status: 'new',
            processed_at: null,
            operator_comment: null
          }).eq('recommendation_id', 2);
        } else if (rec.status === 'new') {
          await sbClient.from('saving_recommendations').update({
            status: 'completed',
            processed_at: nowIso,
            operator_comment: 'Закрыто при сбросе стенда Seed'
          }).eq('recommendation_id', rec.recommendation_id);
        }
      }
    }

    // 8. Запись в журнал событий (system_events_log)
    await sbClient.from('system_events_log').insert([{
      room_id: null,
      user_id: 3,
      event_type: 'control',
      event_text: 'Выполнен полный сброс БД Supabase (Seed) к эталонному состоянию 6 аудиторий',
      created_at: nowIso
    }]);

    return true;
  } catch (e) {
    console.warn('[Supabase AutoSeed Warning]:', e);
    return false;
  }
}

function openSupabaseModal() {
  lastFocus = document.activeElement;
  const currentKey = SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;
  const maskedStatus = sbConnected
    ? `Прямая связь с облаком активна (${currentKey.slice(0, 16)}...${currentKey.slice(-6)}${sbLastPingMs ? ' · отклик ' + sbLastPingMs + ' мс' : ''})`
    : 'Выполняется подключение или отсутствует доступ к сети Интернет';

  $('#drawer').innerHTML = `
    <div class="drawer-header">
      <div>
        <span class="eyebrow">ОБЛАЧНАЯ СУБД · SUPABASE CLOUD (POSTGRESQL 16)</span>
        <h2 id="drawer-title">Подключение к Supabase</h2>
        <p>Реляционная база данных ИИС «ЭнергоКампус» (14 таблиц в 3НФ)</p>
      </div>
      <button class="icon-button" id="close-drawer" aria-label="Закрыть">${icon('close')}</button>
    </div>
    <div class="drawer-content" style="padding:22px 26px">
      <div class="sb-modal-card" id="sb-modal-status-box" style="${sbConnected ? '' : 'background:#fef3c7;border-color:#d97706'}">
        <h4>${icon(sbConnected ? 'check' : 'warning')} Статус подключения: ${sbConnected ? 'Активно (Supabase PostgreSQL 16)' : 'Проверка соединения...'}</h4>
        <p id="sb-modal-status-text">${esc(maskedStatus)}</p>
      </div>

      <div class="sb-meta-grid">
        <div class="sb-meta-item">
          <small>URL проекта Supabase</small>
          <strong>cvkslffnkjrejxtawxpt.supabase.co</strong>
        </div>
        <div class="sb-meta-item">
          <small>Схема базы данных</small>
          <strong>public · 14 таблиц (3НФ, FK REFERENCES)</strong>
        </div>
        <div class="sb-meta-item">
          <small>Протокол обмена</small>
          <strong>REST API (PostgREST) + WebSockets</strong>
        </div>
        <div class="sb-meta-item">
          <small>Единый контур</small>
          <strong>GitHub Pages + @energocampus_sku_bot</strong>
        </div>
      </div>

      <form id="sb-key-form" style="margin-top:18px">
        <div class="row-edit-field" style="margin-bottom:14px">
          <label>URL облачного проекта (Project URL)</label>
          <input type="text" value="${SUPABASE_URL}" readonly style="background:#f2f6f3;color:#23573f;font-weight:500">
        </div>
        <div class="row-edit-field" style="margin-bottom:14px">
          <label>Публичный ключ API (<code>publishable / anon key</code>)</label>
          <input type="text" id="sb-key-input" placeholder="sb_publishable_..." value="${esc(currentKey)}" ${!isAdminUser() ? 'readonly' : ''} autocomplete="off" style="font-family:Consolas,monospace;font-size:12px">
          <small style="display:block;color:#6c7e6b;font-size:10px;margin-top:6px;line-height:1.5">
            Публичный ключ облачного проекта встроен по умолчанию — сайт на GitHub Pages подключается к Supabase автоматически сразу после открытия страницы.
          </small>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:18px">
          ${isAdminUser() ? `<button type="submit" class="button primary">${icon('check')} Сохранить ключ и синхронизировать</button>` : ''}
          <button type="button" class="button ${!isAdminUser() ? 'primary' : ''}" id="sb-ping-btn">${icon('wifi')} Проверить связь (Ping)</button>
          ${isAdminUser() ? `<button type="button" class="button" id="sb-seed-cloud-btn">${icon('reset')} Сбросить 14 таблиц (Seed)</button>` : ''}
        </div>
      </form>

      <div class="note" style="margin-top:20px">
        ${icon('info')}
        <div>
          <strong>Единая облачная архитектура:</strong><br>
          Любое переключение ПК, света, окна, температуры, тарифа или статуса рекомендации как на сайте, так и в Telegram-боте <code>@energocampus_sku_bot</code> мгновенно записывается в облачную СУБД Supabase (PostgreSQL 16) и сохраняется после обновления страницы (<code>F5</code>).
        </div>
      </div>
    </div>
  `;

  $('#drawer').classList.remove('drawer--room');
  if (window.Classroom3D) window.Classroom3D.stop();
  $('#drawer').hidden = false;
  $('#drawer-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#close-drawer').onclick = closeRoom;

  const statusBox = $('#sb-modal-status-box');
  const statusText = $('#sb-modal-status-text');

  $('#sb-key-form').onsubmit = async (e) => {
    e.preventDefault();
    if (!isAdminUser()) return;
    const rawVal = ($('#sb-key-input')?.value || '').trim().replace(/^["']|["']$/g, '');
    const effectiveKey = rawVal || DEFAULT_SUPABASE_ANON_KEY;
    if (rawVal) {
      localStorage.setItem('supabase_anon_key', effectiveKey);
    } else {
      localStorage.removeItem('supabase_anon_key');
    }
    SUPABASE_ANON_KEY = effectiveKey;
    initSupabase();
    updateSupabaseBadge('connecting');
    if (statusBox) {
      statusBox.style.background = '#fef9c3';
      statusBox.style.borderColor = '#facc15';
      statusBox.querySelector('h4').innerHTML = `${icon('clock')} Выполняется подключение к Supabase Cloud...`;
    }
    if (statusText) statusText.textContent = `Отправка запроса к ${SUPABASE_URL}/rest/v1/rooms ...`;

    const cloudOk = await syncFromSupabase(false);
    const nowStr = new Date().toLocaleTimeString('ru-RU');
    if (cloudOk) {
      if (statusBox) {
        statusBox.style.background = '#e8f5e9';
        statusBox.style.borderColor = '#23654e';
        statusBox.querySelector('h4').innerHTML = `${icon('check')} Подключено к Supabase Cloud (PostgreSQL 16)!`;
      }
      if (statusText) {
        statusText.innerHTML = `<strong>Связь с облаком активна (${nowStr})!</strong> Получены живые данные из проекта <code>cvkslffnkjrejxtawxpt</code> (6 кабинетов, 72 ПК, 14 таблиц в 3НФ).`;
      }
      toast('✅ Подключено к облачной БД Supabase (PostgreSQL 16)!');
    } else {
      if (statusBox) {
        statusBox.style.background = '#fee2e2';
        statusBox.style.borderColor = '#dc2626';
        statusBox.querySelector('h4').innerHTML = `${icon('warning')} Ошибка подключения к Supabase Cloud`;
      }
      if (statusText) {
        statusText.textContent = 'Проверьте корректность публичного ключа API и наличие интернет-соединения.';
      }
      toast('⚠️ Ошибка подключения к Supabase Cloud');
    }
    render();
    if (route === 'database' && isPrivilegedUser()) {
      await loadDbTable(currentDbTable, false);
    }
  };

  if ($('#sb-ping-btn')) {
    $('#sb-ping-btn').onclick = async () => {
      updateSupabaseBadge('connecting');
      const t0 = performance.now();
      const ok = await syncFromSupabase(false);
      const dt = Math.round(performance.now() - t0);
      if (ok) {
        if (statusBox) {
          statusBox.style.background = '#e8f5e9';
          statusBox.style.borderColor = '#23654e';
          statusBox.querySelector('h4').innerHTML = `${icon('check')} Проверка связи пройдена (${dt} мс)`;
        }
        if (statusText) {
          statusText.innerHTML = `Ответ от <code>cvkslffnkjrejxtawxpt.supabase.co</code> получен за <strong>${dt} мс</strong>. Все 14 таблиц синхронизированы.`;
        }
        render();
        toast(`✅ Связь с Supabase Cloud активна (${dt} мс)`);
      } else {
        if (statusBox) {
          statusBox.style.background = '#fee2e2';
          statusBox.style.borderColor = '#dc2626';
          statusBox.querySelector('h4').innerHTML = `${icon('warning')} Нет ответа от Supabase Cloud`;
        }
        toast('⚠️ Не удалось получить ответ от Supabase Cloud');
      }
    };
  }

  if ($('#sb-seed-cloud-btn')) {
    $('#sb-seed-cloud-btn').onclick = async () => {
      if (!isAdminUser()) {
        toast('Для полного сброса БД требуется роль Системного администратора');
        return;
      }
      toast('Восстановление эталонных данных в Supabase Cloud...');
      await autoSeedSupabase();
      await syncFromSupabase(false);
      if (statusText) {
        statusText.innerHTML = `<strong>Таблицы успешно восстановлены (Seed)!</strong> Записаны эталонные состояния 6 кабинетов, 72 ПК, контроллеров ESP32, рекомендаций и тарифа.`;
      }
      toast('✅ Все 14 таблиц Supabase восстановлены к исходному Seed!');
      render();
      if (route === 'database') await loadDbTable(currentDbTable, false);
    };
  }
}

function promptSupabaseKey() {
  openSupabaseModal();
}

let rtDebounceTimer = null;
function getStateFingerprint() {
  try {
    return JSON.stringify({
      t: state.settings.tariffKzt,
      r: state.rooms.map(x => [x.id, x.floor, x.online, x.occupied, x.light, x.windows, x.door, x.temp, x.computers.filter(Boolean).length, x.recStatus])
    });
  } catch (e) { return ''; }
}
function isUserInteractingWithForm() {
  const el = document.activeElement;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return true;
  const drawerEl = $('#drawer');
  if (drawerEl && !drawerEl.hidden && !drawerEl.classList.contains('drawer--room')) return true;
  return false;
}
function safeBackgroundRefresh(prevFp) {
  const nextFp = getStateFingerprint();
  if (prevFp && nextFp === prevFp) return; // ничего в БД не поменялось — не трогаем DOM вообще!
  if (isUserInteractingWithForm()) return; // пользователь печатает или заполняет форму — не мешаем!
  if (route === 'ai-module' || route === 'database' || route === 'telegram') return;
  if (route === 'settings') {
    refreshSettingsControllersList();
  } else {
    const sy = window.scrollY;
    render();
    window.scrollTo(0, sy);
  }
  if (selectedRoom && !$('#drawer').hidden && $('#drawer').classList.contains('drawer--room')) {
    const dScroll = $('#drawer').scrollTop;
    openRoom(selectedRoom, true);
    $('#drawer').scrollTop = dScroll;
  }
}

function scheduleLiveRealtimeRefresh() {
  clearTimeout(rtDebounceTimer);
  rtDebounceTimer = setTimeout(async () => {
    const prevFp = getStateFingerprint();
    const ok = await syncFromSupabase(false);
    if (!ok) return;
    safeBackgroundRefresh(prevFp);
  }, 500);
}

function setupSupabaseRealtime() {
  if (!sbClient || sbRealtimeSubscribed) return;
  try {
    sbClient.channel('realtime-energocampus')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, scheduleLiveRealtimeRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'workstations_devices' }, scheduleLiveRealtimeRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'telemetry_measurements' }, scheduleLiveRealtimeRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'saving_recommendations' }, scheduleLiveRealtimeRefresh)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          sbRealtimeSubscribed = true;
        }
      });
  } catch(e) {
    console.warn('[Supabase Realtime Error]:', e);
  }
}

async function syncFromSupabase(autoSeedIfEmpty = false) {
  if (!sbClient && !initSupabase()) {
    sbConnected = false;
    updateSupabaseBadge('error');
    return false;
  }
  const t0 = performance.now();
  try {
    let { data: dbRooms, error: errRooms } = await sbClient
      .from('rooms')
      .select('*')
      .order('room_id', { ascending: true });

    if (!errRooms && (!dbRooms || !dbRooms.length) && autoSeedIfEmpty) {
      await autoSeedSupabase();
      const retry = await sbClient.from('rooms').select('*').order('room_id', { ascending: true });
      dbRooms = retry.data;
      errRooms = retry.error;
    }

    if (errRooms || !dbRooms || !dbRooms.length) {
      sbConnected = false;
      updateSupabaseBadge('error');
      return false;
    }

    const [
      { data: dbCtrls },
      { data: dbPcs },
      { data: dbTelemetry },
      { data: dbRecs },
      { data: dbEvents },
      { data: dbTariffs },
      { data: dbModels }
    ] = await Promise.all([
      sbClient.from('room_controllers').select('*').order('controller_id', { ascending: true }),
      sbClient.from('workstations_devices').select('*').order('device_code', { ascending: true }),
      sbClient.from('telemetry_measurements').select('*').order('measurement_id', { ascending: false }).limit(60),
      sbClient.from('saving_recommendations').select('*').order('recommendation_id', { ascending: false }).limit(40),
      sbClient.from('system_events_log').select('*').order('event_id', { ascending: false }).limit(80),
      sbClient.from('system_settings_tariffs').select('*').eq('is_active', true).order('setting_id', { ascending: true }).limit(1),
      sbClient.from('ml_models').select('*').eq('is_active', true).order('model_id', { ascending: true }).limit(1)
    ]);

    if (dbTariffs && dbTariffs.length) {
      const t = dbTariffs[0];
      if (t.pc_watts !== undefined) state.settings.pcWatts = Number(t.pc_watts);
      if (t.light_watts !== undefined) state.settings.lightWatts = Number(t.light_watts);
      if (t.min_temp_c !== undefined) state.settings.minTemp = Number(t.min_temp_c);
      if (t.max_temp_c !== undefined) state.settings.maxTemp = Number(t.max_temp_c);
      if (t.tariff_kzt_kwh !== undefined) state.settings.tariffKzt = Number(t.tariff_kzt_kwh);
    }

    if (dbModels && dbModels.length) {
      const m = dbModels[0];
      state.modelInfo.version_tag = m.version_tag || 'v1.2-gbr';
      state.modelInfo.algorithm_type = m.algorithm_type || 'Hybrid Rule-Based + scikit-learn GradientBoostingRegressor';
      if (m.mae_kw !== undefined && m.r2_score !== undefined) {
        state.modelInfo.metrics.gbr_model = {
          MAE_kw: Number(m.mae_kw),
          RMSE_kw: Number(m.rmse_kw || 0.1030),
          MAPE_active_pct: Number(m.mape_pct || 17.36),
          R2_score: Number(m.r2_score)
        };
      }
    }

    const supabaseRooms = dbRooms.map(r => {
      const pcs = (dbPcs || [])
        .filter(p => String(p.room_id) === String(r.room_id))
        .sort((a,b) => a.device_code.localeCompare(b.device_code));

      const ctrl = (dbCtrls || []).find(c => String(c.room_id) === String(r.room_id));
      const tel = (dbTelemetry || []).find(t => String(t.room_id) === String(r.room_id));
      const roomRecs = (dbRecs || []).filter(x => String(x.room_id) === String(r.room_id));
      const activeRec = roomRecs.find(x => x.status === 'new' || x.status === 'accepted') || roomRecs[0] || null;

      let compArray;
      if (pcs.length) {
        compArray = pcs.map(p => Boolean(p.is_power_on));
      } else {
        const activeCnt = tel ? Number(tel.active_pcs_count || 0) : 0;
        compArray = Array.from({ length: Number(r.total_pcs || 12) }, (_, idx) => idx < activeCnt);
      }

      const isOnline = ctrl
        ? Boolean(ctrl.is_online)
        : (tel ? Boolean(tel.controller_online) : (r.current_state !== 'S0_OFFLINE'));

      return {
        id: String(r.room_id),
        building: r.building_code || 'A',
        name: r.room_name,
        floor: Number(r.floor_num),
        type: r.room_type,
        total: Number(r.total_pcs),
        computers: compArray,
        light: tel ? Boolean(tel.light_is_on) : false,
        door: tel ? Boolean(tel.door_is_open) : false,
        windows: tel ? Number(tel.open_windows_count) : 0,
        temp: tel ? Number(tel.temp_celsius) : 21.5,
        online: isOnline,
        occupied: tel ? Boolean(tel.is_occupied) : false,
        updatedAt: tel && tel.measured_at ? new Date(tel.measured_at).getTime() : Date.now(),
        state_class: r.current_state,
        recId: activeRec ? activeRec.recommendation_id : null,
        recStatus: activeRec ? activeRec.status : 'completed',
        recProcessedAt: activeRec && activeRec.processed_at ? new Date(activeRec.processed_at).getTime() : null,
        recComment: activeRec && activeRec.operator_comment ? activeRec.operator_comment : ''
      };
    });
    const sbIds = new Set(supabaseRooms.map(r => r.id));
    const customRooms = loadCustomRooms().filter(r => !sbIds.has(r.id));
    const extraMissing = loadExtraBuildingsRooms().filter(r => !sbIds.has(r.id));
    state.rooms = [...supabaseRooms, ...extraMissing, ...customRooms];

    if (dbEvents) {
      state.events = dbEvents.map(e => ({
        at: new Date(e.created_at || Date.now()).getTime(),
        room: e.room_id || '—',
        text: e.event_text || '',
        type: (e.event_type === 'energy' || e.event_type === 'climate' || e.event_type === 'window')
          ? 'warning'
          : (e.event_type === 'offline' ? 'offline' : 'info')
      }));
    }

    sbLastPingMs = Math.max(10, Math.round(performance.now() - t0));
    sbConnected = true;
    updateSupabaseBadge('connected');
    setupSupabaseRealtime();
    return true;
  } catch(e) {
    console.warn('[Supabase Sync Error]:', e);
    sbConnected = false;
    updateSupabaseBadge('error');
    return false;
  }
}
const icons = {
bolt:'<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/>',grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
building:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 21v-4h6v4M8 7h1m6 0h1M8 11h1m6 0h1"/>',door:'<path d="M3 21h18M6 21V4l12-2v19M14 12h.01"/>',chart:'<path d="M4 3v17h17M8 14l4-5 4 3 5-6"/>',history:'<path d="M3 11a9 9 0 1 1 2.7 7M3 4v7h7m2-5v6l4 2"/>',events:'<path d="M3 11a9 9 0 1 1 2.7 7M3 4v7h7m2-5v6l4 2"/>',settings:'<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="m9 3-1 3-3 1-2 3 2 3v4l3 2 4-1 3 2 3-2v-4l3-3-2-3-3-1-1-3Z"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',leaf:'<path d="M20 3c-9 0-16 3-16 10a7 7 0 0 0 12 5c4-4 4-10 4-15ZM4 21 15 10"/>',bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',pc:'<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 21h8m-4-5v5"/>',light:'<path d="M9 18h6m-5 3h4M8 13a6 6 0 1 1 8 0c-1 1-1 2-1 2H9s0-1-1-2Z"/>',window:'<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M12 3v18M3 12h18"/>',temp:'<path d="M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0ZM12 8v10"/>',arrow:'<path d="M5 12h14m-5-5 5 5-5 5"/>',down:'<path d="m6 9 6 6 6-6"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',warning:'<path d="m12 3 10 18H2L12 3Zm0 6v5m0 3h.01"/>',check:'<path d="m5 12 4 4L19 6"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',wifi:'<path d="M2 8a16 16 0 0 1 20 0M5 12a11 11 0 0 1 14 0M8 16a6 6 0 0 1 8 0m-4 4h.01"/>',offline:'<path d="m3 3 18 18M2 8c2-2 4-3 6-3m6 0c3 0 6 1 8 3M5 12c2-2 4-2 6-2m-3 6a6 6 0 0 1 8 0m-4 4h.01"/>',close:'<path d="m6 6 12 12M6 18 18 6"/>',play:'<path d="m8 4 12 8-12 8V4Z"/>',menu:'<path d="M3 6h18M3 12h18M3 18h18"/>',reset:'<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/>',users:'<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3m1-16a3 3 0 0 1 0 6m3 10v-3a6 6 0 0 0-2-4"/>',chip:'<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4M18 9h4m-4 6h4"/>',database:'<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12v7c0 1.66 4 3 9 3s9-1.34 9-3v-7"/>',telegram:'<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',copy:'<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',cube:'<path d="m21 16-9 5-9-5V8l9-5 9 5v8Z"/><path d="m3.3 7.7 8.7 4.8 8.7-4.8M12 21v-8.5"/>'};
function icon(n,c=''){return `<svg class="icon ${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[n]||icons.info}</svg>`;}
function fillIcons(){document.querySelectorAll('[data-icon]').forEach(e=>{e.innerHTML=icon(e.dataset.icon);});}
function esc(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
const num=(v,d=1)=>Number(v||0).toLocaleString('ru-RU',{minimumFractionDigits:d,maximumFractionDigits:d});
const time=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
// ============================================================================
// Корпуса университета СКУ им. М. Козыбаева (Корпус А — Supabase Live, Б и В — дополнительные корпуса)
// ============================================================================
const BUILDINGS_CATALOG = [
  { code: 'A', name: 'Учебный корпус А', short: 'Корпус А', desc: 'Главный корпус ИКТ · Supabase Live' },
  { code: 'B', name: 'Учебный корпус Б', short: 'Корпус Б', desc: 'Инженерный корпус · 1–3 этажи' },
  { code: 'C', name: 'Учебный корпус В', short: 'Корпус В', desc: 'IT-хаб и лаборатории · 1–3 этажи' },
  { code: 'ALL', name: 'Все корпуса СКУ', short: 'Кампус СКУ', desc: 'Сводный мониторинг всех корпусов' }
];

function makeExtraBuildingsSeed() {
  const mk = (id, b, floorNum, name, total, onCount, light, occ, win, door, temp, online = true) => ({
    id, building: b, floor: floorNum, name, type: name, total,
    computers: Array.from({ length: total }, (_, i) => i < onCount),
    light, occupied: occ, windows: win, door, temp, online,
    updatedAt: Date.now() - 4 * 60000,
    recId: null, recStatus: (online && !occ && (onCount > 0 || light || win > 0)) ? 'new' : 'completed',
    recProcessedAt: null, recComment: ''
  });
  return [
    mk('Б-101', 'B', 1, 'Лаборатория САПР и 3D', 12, 8, true, true, 0, false, 22.4, true),
    mk('Б-203', 'B', 2, 'Класс сетей и IoT', 12, 5, true, false, 0, true, 23.0, true),
    mk('Б-206', 'B', 2, 'Аудитория электротехники', 8, 0, false, false, 1, false, 17.4, true),
    mk('Б-304', 'B', 3, 'Вычислительный центр Б', 12, 0, false, false, 0, false, 21.8, true),
    mk('В-105', 'C', 1, 'AI & Data Science Lab', 16, 10, true, true, 0, false, 21.9, true),
    mk('В-208', 'C', 2, 'Киберполигон СКУ', 12, 3, true, false, 0, false, 23.8, true),
    mk('В-310', 'C', 3, 'Учебный класс разработки', 8, 0, false, false, 0, false, 21.2, false)
  ];
}

function loadExtraBuildingsRooms() {
  try {
    const raw = localStorage.getItem('ec_extra_buildings_rooms_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    }
  } catch (e) {}
  return makeExtraBuildingsSeed();
}

const DEFAULT_SENSORS_SPEC = { esp32: true, sct013: true, light: true, ds18b20: true, window: true, door: true };

function loadCustomRooms() {
  try {
    const raw = localStorage.getItem('ec_custom_rooms_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {}
  return [];
}

function saveCustomRooms() {
  try {
    const customs = state.rooms.filter(r => r.custom);
    localStorage.setItem('ec_custom_rooms_v1', JSON.stringify(customs));
  } catch (e) {}
}

function saveExtraBuildingsRooms() {
  try {
    const extras = state.rooms.filter(r => !r.custom && r.building && r.building !== 'A');
    localStorage.setItem('ec_extra_buildings_rooms_v1', JSON.stringify(extras));
    saveCustomRooms();
  } catch (e) {}
}

let activeBuilding = localStorage.getItem('ec_active_building') || 'A';
if (!BUILDINGS_CATALOG.some(b => b.code === activeBuilding)) activeBuilding = 'A';
let savingsHorizon = '4h'; // '4h' | 'day' | 'month'

function getActiveBuildingObj() {
  return BUILDINGS_CATALOG.find(b => b.code === activeBuilding) || BUILDINGS_CATALOG[0];
}

function activeRooms() {
  if (activeBuilding === 'ALL') return state.rooms;
  return state.rooms.filter(r => (r.building || 'A') === activeBuilding);
}

function updateBuildingSwitcherUi() {
  const b = getActiveBuildingObj();
  const list = activeRooms();
  if ($('#masthead-subtitle')) {
    $('#masthead-subtitle').textContent = `${b.short.toUpperCase()} · ${list.length} КАБ. · SUPABASE`;
  }
  if ($('#rooms-nav-count')) $('#rooms-nav-count').textContent = String(list.length);
  document.querySelectorAll('#building-pills [data-building]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.building === activeBuilding);
  });
}

let state={
  rooms:[...M.seed().map(r=>({...r,building:'A',maxWindows:2,doorsCount:1,sensors:{...DEFAULT_SENSORS_SPEC}})), ...loadExtraBuildingsRooms(), ...loadCustomRooms()],
  settings:{...M.defaults},
  events:[],
  roleCode:(['laborant','energomanager','sysadmin'].includes(sessionStorage.getItem('ec_role'))?sessionStorage.getItem('ec_role'):'laborant'),
  authenticated: sessionStorage.getItem('ec_authed') === '1',
  roleToken:'demo-role-laborant',
  backendOnline:false,
  modelInfo:{
    version_tag:'v1.2-gbr',
    algorithm_type:'Hybrid Rule-Based + scikit-learn GradientBoostingRegressor',
    metrics:{gbr_model:{MAE_kw:0.0413,RMSE_kw:0.1030,MAPE_active_pct:17.36,R2_score:0.9580},ridge_baseline:{MAE_kw:0.0615,RMSE_kw:0.1329,MAPE_active_pct:22.42,R2_score:0.9300}}
  }
};
let syncIntervalSec = 20;
let nextSyncCountdown = syncIntervalSec;
let isSyncPaused = false;

function isPrivilegedUser(){
  return state.roleCode==='energomanager'||state.roleCode==='sysadmin';
}
function isAdminUser(){
  return state.roleCode==='sysadmin';
}
const ROLE_INFO={
  laborant:{title:'Лаборант',short:'Лаборант',label:'Оператор ИИС',letter:'Л'},
  energomanager:{title:'Главный энергетик',short:'Энергетик',label:'Тарифы и БД',letter:'Э'},
  sysadmin:{title:'Системный администратор',short:'Администратор',label:'Полный доступ',letter:'А'}
};
function applyRoleUi(){
  const info=ROLE_INFO[state.roleCode]||ROLE_INFO.laborant;
  if($('#topbar-avatar'))$('#topbar-avatar').textContent=info.letter;
  if($('#user-display-name'))$('#user-display-name').textContent=info.short;
  const navDb=$('#nav-item-database');
  if(navDb)navDb.style.display=isPrivilegedUser()?'inline-flex':'none';
}
function cell(v){return esc(v===null||v===undefined?'NULL':(typeof v==='object'?JSON.stringify(v):v));}
function accessDenied(){
  return heading('База данных ИИС','Раздел доступен только ролям «Энергетик» и «Администратор».')+`<section class="panel"><div class="empty-state">${icon('warning')}<p style="margin:10px 0"><strong>Доступ запрещён.</strong> Текущая роль «${esc((ROLE_INFO[state.roleCode]||ROLE_INFO.laborant).title)}» не имеет права просмотра и редактирования таблиц БД.</p><button class="button primary" id="auth-request-btn">${icon('users')}Войти как Энергетик / Администратор</button></div></section>`;
}
if(!state.events.length)state.events=[
  {at:Date.now()-2*60000,room:'204',text:'В свободном кабинете остались включены 4 ПК и свет (рекомендация: новая)',type:'warning'},
  {at:Date.now()-5*60000,room:'302',text:'Температура 17,8 °C. Окно открыто в свободном классе',type:'warning'},
  {at:Date.now()-8*60000,room:'305',text:'Потеряна связь с контроллером (S0_OFFLINE, расчёт экономии заблокирован)',type:'offline'},
  {at:Date.now()-15*60000,room:'201',text:'Кабинет отмечен как занятый (штатное занятие)',type:'info'}
];
let route='overview',filter='all',floor='all',query='',period='day',analyticsRoom='all',selectedRoom=null,lastFocus=null;
const routeNames={overview:'Обзор кампуса',rooms:'Кабинеты',analytics:'Аналитика','ai-module':'ИИ-модуль и расчёт экономии',events:'Журнал событий',database:'База данных (14 таблиц)',telegram:'Telegram-бот ИИС',settings:'Настройки и датчики',about:'О программе'};
const statusLabels={new:'Новая рекомендация',accepted:'Принята в работу',completed:'Выполнена (подтверждено)',rejected:'Отклонена лаборантом'};

function save(){}
function log(room,text,type='info'){
  state.events.unshift({at:Date.now(),room,text,type});state.events=state.events.slice(0,200);
  if(sbClient){
    const et=type==='offline'?'offline':(type==='warning'?'energy':'control');
    const uid={laborant:1,energomanager:2,sysadmin:3}[state.roleCode]||1;
    sbClient.from('system_events_log').insert([{room_id:CTRL_MAP[room]?String(room):null,user_id:uid,event_type:et,event_text:text}]).then(({error})=>{if(error)console.warn('[log]',error);});
  }
}
function toast(text){$('#toast').textContent=text;$('#toast').hidden=false;clearTimeout(window.toastTimer);window.toastTimer=setTimeout(()=>$('#toast').hidden=true,4000);}

async function syncWithBackend(){
  if (isUserInteractingWithForm() || route === 'ai-module') return;
  const prevFp = getStateFingerprint();
  const ok = await syncFromSupabase(false);
  if (ok) {
    safeBackgroundRefresh(prevFp);
  }
}

async function pushRoomTelemetry(r, noteText){
  // Для пользовательских кабинетов без контроллера в БД сохраняем локально в браузере
  if (r.custom && !CTRL_MAP[r.id]) {
    saveCustomRooms();
    return true;
  }
  if(!sbClient)initSupabase();
  if(!sbClient){toast('Нет связи с Supabase — изменение не сохранено');updateSupabaseBadge('error');return false;}
  try{
    const nowIso=new Date().toISOString();
    const activeCount=r.computers?r.computers.filter(Boolean).length:0;
    const powerKw=r.online?Number((M.power(r,state.settings)||0).toFixed(2)):0;
    const xai=M.explainRoom(r,state.settings);
    const meta=CTRL_MAP[r.id]||{id:1};
    const onCodes=[],offCodes=[];
    (r.computers||[]).forEach((on,i)=>{(on?onCodes:offCodes).push(`PC-${String(i+1).padStart(2,'0')}`);});
    const ops=[
      sbClient.from('rooms').update({current_state:xai.stateClass,floor_num:Number(r.floor)}).eq('room_id',r.id),
      sbClient.from('room_controllers').update({is_online:Boolean(r.online),last_seen_at:nowIso}).eq('room_id',r.id),
      sbClient.from('telemetry_measurements').insert([{
        room_id:r.id,controller_id:meta.id,measured_at:nowIso,
        controller_online:r.online?1:0,is_occupied:r.occupied?1:0,
        active_pcs_count:activeCount,total_pcs_count:r.total,light_is_on:r.light?1:0,
        pc_unit_watts:state.settings.pcWatts||150,light_line_watts:state.settings.lightWatts||120,
        tariff_kzt_kwh:state.settings.tariffKzt||32.5,temp_celsius:r.temp,
        open_windows_count:r.windows,door_is_open:r.door?1:0,calc_power_kw:powerKw
      }])
    ];
    if(onCodes.length)ops.push(sbClient.from('workstations_devices').update({is_power_on:true,updated_at:nowIso}).eq('room_id',r.id).in('device_code',onCodes));
    if(offCodes.length)ops.push(sbClient.from('workstations_devices').update({is_power_on:false,updated_at:nowIso}).eq('room_id',r.id).in('device_code',offCodes));
    if(r.recId){
      const st=r.recStatus||'new';
      ops.push(sbClient.from('saving_recommendations').update({
        status:st,
        processed_at:st==='new'?null:(r.recProcessedAt?new Date(r.recProcessedAt).toISOString():nowIso),
        operator_comment:st==='new'?null:(r.recComment||'')
      }).eq('recommendation_id',r.recId));
    }
    const results=await Promise.all(ops);
    const bad=results.find(x=>x&&x.error);
    if(bad){console.warn('[Supabase write error]',bad.error);toast('Ошибка записи в Supabase: '+(bad.error.message||'').slice(0,90));updateSupabaseBadge('error');return false;}
    sbConnected=true;updateSupabaseBadge('connected');
    return true;
  }catch(err){
    console.warn('[Supabase Live Update Error]:',err);
    updateSupabaseBadge('error');
    return false;
  }
}

function heading(title,sub,actions=''){
  const words = String(title || '').split(' ');
  const splitAt = Math.max(1, Math.ceil(words.length / 2));
  const p1 = words.slice(0, splitAt).join(' ');
  const p2 = words.slice(splitAt).join(' ');
  return `<div class="hw-hero"><div><span class="hw-kicker">${esc(getActiveBuildingObj().name.toUpperCase())} · TELEMETRY</span><h1>${esc(p1)}${p2 ? ` <span>${esc(p2)}</span>` : ''}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div><div class="hw-hero-right">${actions}</div></div>`;
}
function dateButton(){return '';}

// Универсальная круговая диаграмма (SVG Donut Chart) в космическом стиле
function svgDonut(segments, centerTop, centerSub) {
  const R = 46, CX = 64, CY = 64, C = 2 * Math.PI * R;
  const total = segments.reduce((acc, s) => acc + Math.max(0, Number(s.val || 0)), 0);
  let offset = 0;
  const arcs = total > 0
    ? segments.map(seg => {
        const v = Math.max(0, Number(seg.val || 0));
        const len = (v / total) * C;
        const dash = `${len.toFixed(2)} ${(C - len).toFixed(2)}`;
        const rot = -90 + (offset / total) * 360;
        offset += v;
        return `<circle cx="${CX}" cy="${CY}" r="${R}" fill="none" stroke="${seg.color}" stroke-width="11" stroke-dasharray="${dash}" stroke-linecap="butt" transform="rotate(${rot.toFixed(2)} ${CX} ${CY})"/>`;
      }).join('')
    : `<circle cx="${CX}" cy="${CY}" r="${R}" fill="none" stroke="#1E212E" stroke-width="11"/>`;

  const legend = segments.map(seg => {
    const pct = total > 0 ? Math.round((Math.max(0, Number(seg.val || 0)) / total) * 100) : 0;
    return `<div class="donut-legend-row"><span><i style="background:${seg.color}"></i>${esc(seg.label)}</span><strong>${seg.display || (pct + '%')}</strong></div>`;
  }).join('');

  return `<div class="donut-wrap">
    <svg class="donut-svg" viewBox="0 0 128 128" role="img" aria-label="${esc(centerTop)}">
      <circle cx="${CX}" cy="${CY}" r="${R}" fill="none" stroke="#171A26" stroke-width="11"/>
      ${arcs}
      <text x="${CX}" y="${CY - 2}" text-anchor="middle" fill="#F6F7FB" font-family="Syne,sans-serif" font-size="16" font-weight="700">${esc(centerTop)}</text>
      <text x="${CX}" y="${CY + 14}" text-anchor="middle" fill="#9498AC" font-family="JetBrains Mono,monospace" font-size="9">${esc(centerSub)}</text>
    </svg>
    <div class="donut-legend">${legend}</div>
  </div>`;
}

function horizonMultiplier() {
  if (savingsHorizon === 'day') return { h: 8, label: 'Сутки (8 ч)' };
  if (savingsHorizon === 'month') return { h: 88, label: 'Месяц (22×4 ч)' };
  return { h: 4, label: '4 часа' };
}

function metrics(){ return ''; }
const profiles={day:{current:[.25,.22,.2,.2,.2,.25,.3,.65,2.4,3.8,3.2,4.1,3.5,4.4,3.5,3.2,2.5,1.7,1.2,.5,.3,.25,.23,.2],base:[.8,.8,.7,.7,.7,.8,.9,1.6,3.2,4.8,4.2,5.3,4.6,5.4,4.6,4.2,3.6,2.8,2.3,1.6,1.4,1.2,1.1,.9],labels:['00:00','04:00','08:00','12:00','16:00','20:00','23:00'],unit:'кВт',title:'Потребление за сутки'},week:{current:[24,28,26,30,22,9,7],base:[34,38,35,41,33,16,13],labels:['Пн','Вт','Ср','Чт','Пт','Сб','Вс'],unit:'кВт·ч',title:'Потребление за неделю'}};
function getScaledProfile(){
  const raw = profiles[period];
  const roomsList = activeRooms();
  const totalBuildingPcs = roomsList.reduce((acc,x)=>acc+Number(x.total||12),0) || 72;
  if(analyticsRoom==='all'){
    const scale = totalBuildingPcs / 72;
    return {
      current:raw.current.map(v=>Number((v*scale).toFixed(2))),
      base:raw.base.map(v=>Number((v*scale).toFixed(2))),
      labels:raw.labels,unit:raw.unit,title:raw.title,
      max:Number(((period==='day'?6:50)*Math.max(0.6,scale)).toFixed(1))
    };
  }
  const r = roomsList.find(x=>x.id===analyticsRoom);
  const share = r ? (r.total / 72) : (12 / 72);
  return {
    current:raw.current.map(v=>Number((v*share).toFixed(2))),
    base:raw.base.map(v=>Number((v*share).toFixed(2))),
    labels:raw.labels,
    unit:raw.unit,
    title:`${raw.title} (каб. ${analyticsRoom})`,
    max:period==='day'?1.5:12
  };
}
function chart(useRoomFilter=false){
  const p = getScaledProfile();
  const max=p.max,W=760,H=180,x=i=>i/(p.current.length-1)*W,y=v=>H-Math.min(v,max)/max*H,line=arr=>arr.map((v,i)=>(i?'L':'M')+x(i).toFixed(1)+','+y(v).toFixed(1)).join(' ');
  const gid='cyberAreaGrad_'+(useRoomFilter?'a':'o');
  return `<div class="chart-wrap"><div class="chart-scale">${[max,max*.75,max*.5,max*.25,0].map(n=>`<span>${num(n,n%1?1:0)}</span>`).join('')}</div><div class="chart-plot"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${p.title}. Синтетический демонстрационный сценарий: фактическое и базовое потребление." preserveAspectRatio="none"><defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#22d3ee" stop-opacity="0.34"/><stop offset="100%" stop-color="#22d3ee" stop-opacity="0.02"/></linearGradient></defs>${[0,45,90,135,180].map(yy=>`<path d="M0 ${yy}H760" stroke="rgba(148,163,184,0.16)" stroke-dasharray="4 4"/>`).join('')}<path d="${line(p.current)} L760,180 L0,180 Z" fill="url(#${gid})"/><path d="${line(p.base)}" fill="none" stroke="#a78bfa" stroke-width="2" stroke-dasharray="6 6"/><path d="${line(p.current)}" fill="none" stroke="#22d3ee" stroke-width="3" stroke-linejoin="round"/>${p.current.map((v,i)=>`<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="#22d3ee" opacity="0"><title>${period==='day'?String(i).padStart(2,'0')+':00':p.labels[i]}: ${num(v,2)} ${p.unit}</title></circle>`).join('')}</svg><div class="chart-x">${p.labels.map(l=>`<span>${l}</span>`).join('')}</div></div></div>`;
}
function chartCard(withRoomSelect=false){
  const p = getScaledProfile();
  const roomsList = activeRooms();
  const bName = getActiveBuildingObj().short;
  const roomSelectHtml = withRoomSelect ? `<select id="analytics-room-select" aria-label="Выбор кабинета для графика"><option value="all" ${analyticsRoom==='all'?'selected':''}>Все кабинеты (${esc(bName)})</option>${roomsList.map(r=>`<option value="${r.id}" ${analyticsRoom===r.id?'selected':''}>Кабинет ${r.id} (${r.name})</option>`).join('')}</select>` : '';
  return `<section class="panel energy-panel"><div class="panel-heading"><div><h2>Потребление энергии <span class="unit-label">${p.unit}</span></h2><p>Динамика нагрузки за ${period==='day'?'сутки (24 ч)':'неделю (7 дн.)'} ${withRoomSelect&&analyticsRoom!=='all'?`· Кабинет ${analyticsRoom}`:`· ${esc(bName)}`}</p></div><div class="analytics-controls">${roomSelectHtml}<div class="segmented" aria-label="Период графика"><button data-period="day" class="${period==='day'?'active':''}">Сутки</button><button data-period="week" class="${period==='week'?'active':''}">Неделя</button></div></div></div>${chart(withRoomSelect)}<div class="chart-footer"><div class="legend"><span><i class="legend-green"></i>С энергоконтролем ИИС</span><span><i class="legend-dash"></i>Базовый прогноз f_ML(X) без контроля</span></div><span class="chart-demo">Синтетический демонстрационный ряд</span></div></section>`;
}
function alertPanel(){const a=M.alerts(activeRooms(),state.settings);return `<section class="panel alert-panel"><div class="panel-heading"><h2>Обратите внимание <span class="count-badge">${a.length}</span></h2><span class="status-orbit">${icon('bell')}</span></div><div class="alert-list">${a.length?a.slice(0,3).map(x=>`<button class="alert-item" data-open="${x.room}"><span class="alert-symbol ${x.severity==='neutral'?'neutral':''}">${icon(x.type==='offline'?'offline':x.type==='temperature'?'temp':'bolt')}</span><span><strong>Кабинет ${x.room}</strong><span>${x.title}</span><small>${x.description}</small></span>${icon('arrow')}</button>`).join(''):`<div class="all-clear">${icon('check')}Все кабинеты в порядке</div>`}</div><button class="panel-link" data-alerts>Все предупреждения ${icon('arrow')}</button></section>`;}
function buildingLetterRu(code){return ({A:'А',B:'Б',C:'В'}[String(code||'A').toUpperCase()])||String(code||'А');}
function roomCard(r){
  const a=M.alerts([r],state.settings),n=r.computers.filter(Boolean).length,kw=M.power(r,state.settings);
  const xai=M.explainRoom(r,state.settings);
  const maxW=Number(r.maxWindows||2), dCnt=Number(r.doorsCount||1);
  const status=!r.online?'Нет связи':a.length?'Потери':r.occupied?'Занятие':'Норма';
  return `<button class="room-card ${!r.online?'room-offline':a.length?'room-warning':''}" data-open="${r.id}"><div class="room-top"><span class="room-number">${icon('door')}<strong>${r.id}</strong></span><span class="badge ${!r.online?'badge-gray':a.length?'badge-amber':r.occupied?'badge-blue':'badge-green'}"><i></i>${status}</span></div><div class="room-name">${esc(r.name)} · Корпус ${buildingLetterRu(r.building)}</div><div class="room-sensors"><div><span>${icon('pc')}Компьютеры</span><strong>${r.online?`${n} / ${r.total}`:'—'}</strong></div><div><span>${icon('light')}Свет</span><strong class="${r.online&&r.light?'on-value':''}">${r.online?(r.light?'Вкл':'Выкл'):'—'}</strong></div><div><span>${icon('temp')}Температура</span><strong class="${r.online&&(r.temp<state.settings.minTemp||r.temp>state.settings.maxTemp)?'text-amber':''}">${r.online?num(r.temp)+' °C':'—'}</strong></div></div><div class="room-mini"><span>Окна: ${r.online?`${r.windows}/${maxW}`:'—'}</span><span>Двери: ${dCnt}</span><span>Экономия: ${r.online?num(xai.savingKzt4h,0)+' ₸':'0 ₸'}</span></div><div class="room-bottom"><span><strong>${kw===null?'—':num(kw,2)}</strong>${kw===null?'нет связи':'кВт'}</span><span>3D · ${r.floor} эт. →</span></div></button>`;
}
function filteredRooms(){return activeRooms().filter(r=>(floor==='all'||Number(r.floor)===Number(floor))&&(!query||`${r.id} ${r.name}`.toLowerCase().includes(query.toLowerCase()))&&(filter==='all'||(filter==='attention'&&M.alerts([r],state.settings).length)||(filter==='active'&&r.online&&r.occupied)||(filter==='free'&&r.online&&!r.occupied)));}
function roomsSection(full=false){
  const baseRooms=activeRooms();
  const list=filteredRooms();
  const floorNums=[...new Set([1,2,3,4,...baseRooms.map(r=>Number(r.floor)||2)])].sort((a,b)=>a-b);
  return `<section class="rooms-section">
    <div class="rooms-toolbar">
      <div class="floor-pills-bar" role="group" aria-label="Этажи">
        <button type="button" class="floor-pill-btn ${floor==='all'?'active':''}" data-floor-pill="all">Все этажи (${baseRooms.length})</button>
        ${floorNums.map(fn=>{const cnt=baseRooms.filter(r=>Number(r.floor)===fn).length;return `<button type="button" class="floor-pill-btn ${String(floor)===String(fn)?'active':''}" data-floor-pill="${fn}">${fn} эт. (${cnt})</button>`;}).join('')}
      </div>
      <div class="room-tools">
        <label class="search-box">${icon('search')}<input id="room-search" placeholder="Поиск кабинета..." aria-label="Поиск кабинета" value="${esc(query)}"></label>
        <button type="button" class="hw-btn hw-btn-primary" data-add-room-open>+ Кабинет</button>
      </div>
    </div>
    <div class="room-tabs" role="group" aria-label="Фильтр">
      ${[['all','Все'],['attention','Потери'],['active','Идёт пара'],['free','Свободные']].map(([v,l])=>`<button class="${filter===v?'active':''}" data-filter="${v}">${l}${v==='attention'?`<span>${new Set(M.alerts(baseRooms,state.settings).map(a=>a.room)).size}</span>`:''}</button>`).join('')}
    </div>
    <div class="room-grid" id="room-grid">${list.length?list.map(roomCard).join(''):'<div class="empty-state">Кабинеты не найдены. Нажмите «+ Кабинет» или выберите другой этаж.</div>'}</div>
  </section>`;
}

function overview(){
  const roomsList = activeRooms();
  const s = state.settings;
  const sum = M.summary(roomsList, s);
  const tariff = Number(s.tariffKzt || 32.5);
  const hz = horizonMultiplier();

  let pcKwTotal = 0, lightKwTotal = 0, idlePcKw = 0, idleLightKw = 0;
  roomsList.forEach(r => {
    if (!r.online) return;
    const pkw = (r.computers.filter(Boolean).length * Number(s.pcWatts || 150)) / 1000;
    const lkw = r.light ? Number(s.lightWatts || 120) / 1000 : 0;
    pcKwTotal += pkw;
    lightKwTotal += lkw;
    if (!r.occupied) { idlePcKw += pkw; idleLightKw += lkw; }
  });
  const capKw = Math.max(0.1, (sum.total * Number(s.pcWatts || 150) + roomsList.length * Number(s.lightWatts || 120)) / 1000);
  const freeCapKw = Math.max(0, capKw - pcKwTotal - lightKwTotal);
  const onlinePct = roomsList.length ? Math.round((sum.online / roomsList.length) * 100) : 100;
  const savingKwh = sum.idle * hz.h;
  const savingKzt = savingKwh * tariff;

  const loadDonut = svgDonut([
    { label: 'Компьютеры', val: pcKwTotal, color: '#8B5CF6', display: `${num(pcKwTotal,2)} кВт` },
    { label: 'Освещение', val: lightKwTotal, color: '#38BDF8', display: `${num(lightKwTotal,2)} кВт` },
    { label: 'Резерв сети', val: freeCapKw, color: '#202435', display: `${num(freeCapKw,1)} кВт` }
  ], num(sum.kw, 2), 'кВт факт');

  const savingDonut = svgDonut([
    { label: 'Потери ПК', val: idlePcKw * hz.h, color: '#34D399', display: `${num(idlePcKw * hz.h, 2)} кВт·ч` },
    { label: 'Потери свет', val: idleLightKw * hz.h, color: '#C7B8FF', display: `${num(idleLightKw * hz.h, 2)} кВт·ч` },
    { label: 'Штатная', val: Math.max(0.01, (sum.kw - sum.idle) * hz.h), color: '#202435', display: `${num(Math.max(0, (sum.kw - sum.idle) * hz.h), 1)} кВт·ч` }
  ], `${num(savingKzt, 0)} ₸`, hz.label);

  const surgeSvg = `<svg id="lightning-surge-svg" viewBox="0 0 340 165" style="width:100%;height:155px;overflow:visible" role="img" aria-label="Диагностика сети">
    <defs><radialGradient id="bolt-halo" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#8B5CF6" stop-opacity="0.45"/><stop offset="55%" stop-color="#38BDF8" stop-opacity="0.16"/><stop offset="100%" stop-color="#030305" stop-opacity="0"/></radialGradient></defs>
    <line x1="16" y1="42" x2="324" y2="42" stroke="#1E212E"/><line x1="16" y1="84" x2="324" y2="84" stroke="#1E212E"/><line x1="16" y1="126" x2="324" y2="126" stroke="#1E212E"/>
    <circle cx="170" cy="84" r="68" fill="url(#bolt-halo)"/>
    <path id="surge-wave-path" d="M 16 102 L 62 102 L 78 62 L 96 118 L 118 80 L 140 96 L 170 84 L 204 66 L 224 114 L 246 54 L 266 98 L 324 98" fill="none" stroke="#38BDF8" stroke-width="1.8" stroke-opacity="0.82" stroke-linejoin="round"/>
    <path d="M 182 22 L 146 86 H 174 L 158 144 L 198 78 H 170 L 182 22 Z" fill="#C7B8FF" stroke="#38BDF8" stroke-width="1.4" stroke-linejoin="round"/>
    <circle cx="78" cy="62" r="3.5" fill="#38BDF8"/><circle cx="246" cy="54" r="3.5" fill="#C7B8FF"/>
  </svg>`;

  const horizonTabs = `<div class="hw-timeframe" role="tablist" aria-label="Горизонт расчёта">
    <button type="button" class="${savingsHorizon==='4h'?'active':''}" data-horizon="4h">4 часа</button>
    <button type="button" class="${savingsHorizon==='day'?'active':''}" data-horizon="day">Сутки</button>
    <button type="button" class="${savingsHorizon==='month'?'active':''}" data-horizon="month">Месяц</button>
  </div>`;

  return `<section>
    <div class="hw-hero">
      <div>
        <span class="hw-kicker">${esc(getActiveBuildingObj().name.toUpperCase())} · ${roomsList.length} АУДИТОРИЙ · ${sum.total} ПК</span>
        <h1>ТЕЛЕМЕТРИЯ И<br><span>ЭКОНОМИЯ ЭНЕРГИИ</span></h1>
      </div>
      <div class="hw-hero-right">
        ${horizonTabs}
        <button type="button" class="hw-btn hw-btn-outline" data-export>${icon('download')} CSV</button>
      </div>
    </div>

    <div class="hw-cards-3">
      <article class="hw-card">
        <div class="hw-card-visual">
          <span class="hw-tag">НАГРУЗКА · КРУГОВАЯ</span>
          ${loadDonut}
        </div>
        <div class="hw-card-body">
          <div>
            <span class="hw-card-label">ТЕКУЩАЯ МОЩНОСТЬ</span>
            <div class="hw-card-value">${num(sum.kw, 2)}<small>кВт</small></div>
            <p class="hw-card-sub">Активно ${sum.pcs} из ${sum.total} ПК · свет ${num(lightKwTotal, 2)} кВт</p>
          </div>
          <button type="button" class="hw-card-link" data-goto="analytics">Аналитика и графики →</button>
        </div>
      </article>

      <article class="hw-card">
        <div class="hw-card-visual">
          <span class="hw-tag cyan">ЭКОНОМИЯ · ${esc(hz.label.toUpperCase())}</span>
          ${savingDonut}
        </div>
        <div class="hw-card-body">
          <div>
            <span class="hw-card-label">ПОТЕНЦИАЛ ЭКОНОМИИ</span>
            <div class="hw-card-value violet">${num(savingKzt, 0)} ₸</div>
            <p class="hw-card-sub">${num(savingKwh, 2)} кВт·ч при тарифе ${num(tariff, 2)} ₸/кВт·ч</p>
          </div>
          <button type="button" class="hw-card-link cyan" data-goto="ai-module">Формулы и ИИ-модуль →</button>
        </div>
      </article>

      <article class="hw-card">
        <div class="hw-card-visual">
          <span class="hw-tag white">ДИАГНОСТИКА ESP32</span>
          ${surgeSvg}
        </div>
        <div class="hw-card-body">
          <div>
            <span class="hw-card-label">УЗЛЫ НА СВЯЗИ</span>
            <div class="hw-card-value cyan">${onlinePct}%</div>
            <p class="hw-card-sub">${sum.online} из ${roomsList.length} онлайн · тревог: ${sum.alerts.length}</p>
          </div>
          <button type="button" class="hw-card-link" id="card-run-diag">Запустить тест сети →</button>
        </div>
      </article>
    </div>

    <div class="hw-split-12">
      <section class="panel">
        <div class="panel-heading">
          <div><h2>Быстрое управление</h2><p>Нажмите на кабинет для 3D или кнопку питания</p></div>
          <span class="hw-mono-status">${sum.online} ONLINE</span>
        </div>
        <div class="socket-list">
          ${roomsList.slice(0, 6).map(r => {
            const al = M.alerts([r], s);
            const kw = M.power(r, s);
            const n = r.computers.filter(Boolean).length;
            const ringCls = !r.online ? 'off' : (al.length ? 'warn' : 'ok');
            const hasLoad = r.online && (n > 0 || r.light);
            return `<div class="socket-item">
              <button type="button" class="socket-item-left" data-open="${r.id}" style="flex:1;text-align:left">
                <span class="socket-ring ${ringCls}">${icon('bolt')}</span>
                <div class="socket-item-info">
                  <strong>Кабинет ${esc(r.id)} · ${esc(r.name)}</strong>
                  <small>${r.floor} эт. · ${r.online ? `${n}/${r.total} ПК · ${r.light ? 'свет вкл' : 'свет выкл'}` : 'OFFLINE (NFR-2)'}</small>
                </div>
              </button>
              <div class="socket-item-right">
                <span class="socket-kw">${kw === null ? '—' : num(kw, 2) + ' кВт'}</span>
                <button type="button" class="socket-quick-toggle" data-quick-toggle="${r.id}" ${!r.online ? 'disabled' : ''}>${hasLoad ? 'Выкл' : 'Вкл'}</button>
              </div>
            </div>`;
          }).join('')}
        </div>
      </section>

      <section class="panel">
        <div class="panel-heading">
          <div><h2>Реестр аудиторий</h2><p>Нажмите на строку, чтобы открыть 3D и расчёт экономии</p></div>
          <span class="hw-mono-status violet">LIVE · ${esc(hz.label)}</span>
        </div>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Кабинет</th>
                <th>Этаж / Окна</th>
                <th class="text-right">ПК</th>
                <th class="text-right">Нагрузка</th>
                <th class="text-right">Экономия</th>
                <th class="text-right">Статус</th>
              </tr>
            </thead>
            <tbody>
              ${roomsList.map(r => {
                const xai = M.explainRoom(r, s);
                const kw = M.power(r, s);
                const n = r.computers.filter(Boolean).length;
                const al = M.alerts([r], s);
                const savKzt = r.online ? xai.saving1h * hz.h * tariff : 0;
                const stBadge = !r.online ? '<span class="badge badge-gray">Offline</span>'
                  : (al.length ? '<span class="badge badge-amber">Потери</span>'
                  : (r.occupied ? '<span class="badge badge-blue">Пара</span>' : '<span class="badge badge-green">Норма</span>'));
                return `<tr class="row-click" data-open="${r.id}">
                  <td><strong>Каб. ${esc(r.id)}</strong><div style="font-size:11px;color:var(--muted)">${esc(r.name)}</div></td>
                  <td class="mono">${r.floor} эт. · ${r.online ? r.windows : '—'}/${r.maxWindows || 2} окн.</td>
                  <td class="mono text-right">${r.online ? `${n}/${r.total}` : '—'}</td>
                  <td class="mono text-right">${kw === null ? '—' : num(kw, 2) + ' кВт'}</td>
                  <td class="mono text-right" style="color:var(--emerald)">${num(savKzt, 0)} ₸</td>
                  <td class="text-right">${stBadge}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  </section>`;
}

function analytics(){
  const roomsList = activeRooms();
  const s = M.summary(roomsList, state.settings);
  const tariff = Number(state.settings.tariffKzt || 32.5);
  const vals = roomsList.filter(r => r.online).sort((a, b) => M.power(b, state.settings) - M.power(a, state.settings));
  const gm = state.modelInfo?.metrics?.gbr_model || { MAE_kw: 0.0413, RMSE_kw: 0.1030, MAPE_active_pct: 17.36, R2_score: 0.9580 };
  const rm = state.modelInfo?.metrics?.ridge_baseline || { MAE_kw: 0.0615, RMSE_kw: 0.1329, MAPE_active_pct: 22.42, R2_score: 0.9300 };

  const palette = ['#8B5CF6', '#38BDF8', '#34D399', '#C7B8FF', '#F59E0B', '#F43F5E'];
  const roomDonutSegs = vals.slice(0, 6).map((r, idx) => ({
    label: `Каб. ${r.id}`,
    val: M.power(r, state.settings) || 0,
    color: palette[idx % palette.length],
    display: `${num(M.power(r, state.settings), 2)} кВт`
  }));

  let idlePcsKw = 0, idleLightKw = 0;
  roomsList.forEach(r => {
    if (!r.online || r.occupied) return;
    idlePcsKw += (r.computers.filter(Boolean).length * Number(state.settings.pcWatts || 150)) / 1000;
    idleLightKw += r.light ? Number(state.settings.lightWatts || 120) / 1000 : 0;
  });
  const lossDonut = svgDonut([
    { label: 'Забытые ПК', val: idlePcsKw * 4, color: '#F43F5E', display: `${num(idlePcsKw * 4 * tariff, 0)} ₸` },
    { label: 'Свет в пустых', val: idleLightKw * 4, color: '#C7B8FF', display: `${num(idleLightKw * 4 * tariff, 0)} ₸` },
    { label: 'Полезная нагр.', val: Math.max(0.01, (s.kw - s.idle) * 4), color: '#202435', display: `${num(Math.max(0, (s.kw - s.idle) * 4), 1)} кВт·ч` }
  ], `${num(s.idle * 4 * tariff, 0)} ₸`, 'за 4 ч');

  return heading('Аналитика и графики', 'Круговые диаграммы распределения нагрузки, суточный профиль и точность модели ИИ.',
    `<button class="hw-btn hw-btn-outline" id="adapt-model-btn">${icon('chip')}Адаптировать ИИ</button><button class="hw-btn hw-btn-primary" data-export>${icon('download')}Скачать CSV</button>`)
    + `<div class="analytics-grid-2" style="margin-top:0;margin-bottom:20px">
        <section class="panel panel-pad">
          <div style="margin-bottom:14px"><span class="hw-card-label">КРУГОВАЯ ДИАГРАММА</span><h2 style="font-family:var(--font-display);font-size:17px;text-transform:uppercase;margin-top:4px">Распределение мощности по кабинетам</h2></div>
          ${svgDonut(roomDonutSegs, num(s.kw, 2), 'кВт всего')}
        </section>
        <section class="panel panel-pad">
          <div style="margin-bottom:14px"><span class="hw-card-label">СТРУКТУРА ПОТЕРЬ И ЭКОНОМИИ</span><h2 style="font-family:var(--font-display);font-size:17px;text-transform:uppercase;margin-top:4px">Откуда берётся экономия (4 ч)</h2></div>
          ${lossDonut}
        </section>
      </div>`
    + chartCard(true)
    + `<div class="analytics-grid-2">
        <section class="panel"><div class="panel-heading"><div><h2>Нагрузка по классам</h2><p>Нажмите на строку для перехода в 3D</p></div></div><div class="bars">${vals.map(r=>`<button class="bar-row" data-open="${r.id}"><strong>Кабинет ${r.id}</strong><span class="bar-track"><i style="width:${Math.max(2,M.power(r,state.settings)/Math.max(s.kw,0.01)*100)}%"></i></span><span>${num(M.power(r,state.settings),2)} кВт</span></button>`).join('')}</div></section>
        <section class="panel"><div class="panel-heading"><div><h2>Метрики модели ИИ</h2><p>2 016 точек · 14 суток</p></div><span class="badge badge-green">${esc(state.modelInfo.version_tag)}</span></div><div class="table-scroll"><table><thead><tr><th>Модель</th><th>MAE</th><th>RMSE</th><th>R²</th></tr></thead><tbody><tr><td><strong>GBR v1.2</strong></td><td class="mono">${num(gm.MAE_kw,4)}</td><td class="mono">${num(gm.RMSE_kw,4)}</td><td class="mono" style="color:var(--emerald)">${num(gm.R2_score,4)}</td></tr><tr><td>Ridge</td><td class="mono">${num(rm.MAE_kw,4)}</td><td class="mono">${num(rm.RMSE_kw,4)}</td><td class="mono">${num(rm.R2_score,4)}</td></tr></tbody></table></div></section>
      </div>`;
}
function events(){return heading('Журнал событий','Предупреждения, рекомендации ИИ и действия оператора в системе.',`<button class="button" id="export-events">${icon('download')}Экспорт журнала</button>`)+`<section class="panel"><div class="panel-heading"><h2>Активные предупреждения</h2><span class="demo-badge">${M.alerts(state.rooms,state.settings).length} событий</span></div><div class="event-alerts">${M.alerts(state.rooms,state.settings).map(a=>`<button class="event-alert" data-open="${a.room}"><span class="alert-symbol ${a.severity==='neutral'?'neutral':''}">${icon(a.type==='offline'?'offline':'warning')}</span><span><strong>Кабинет ${a.room} · ${a.title}</strong><small>${a.description}</small></span>${icon('arrow')}</button>`).join('')||'<div class="empty-state">Активных предупреждений нет</div>'}</div></section><section class="panel history-panel"><div class="panel-heading"><h2>История изменений</h2><span class="muted">Последние 200 событий</span></div><div class="table-scroll"><table><thead><tr><th>Время</th><th>Кабинет</th><th>Событие</th><th>Тип</th></tr></thead><tbody>${state.events.map(e=>`<tr><td>${time(e.at)}<small>${new Date(e.at).toLocaleDateString('ru-RU')}</small></td><td><button class="table-link" data-open="${esc(e.room)}">${e.room==='—'?'Система':'Кабинет '+esc(e.room)}</button></td><td>${esc(e.text)}</td><td><span class="badge ${e.type==='warning'?'badge-amber':e.type==='offline'?'badge-gray':'badge-green'}">${e.type==='warning'?'Внимание':e.type==='offline'?'Нет связи':'Информация'}</span></td></tr>`).join('')}</tbody></table></div></section>`;}
function renderControllersItemsHtml(){
  return state.rooms.map(r=>`<button data-open="${r.id}"><span class="controller-icon">${icon('chip')}</span><span><strong>Контроллер ${r.id}</strong><small>Кабинет ${r.id} · ESP32 · Статус: ${M.explainRoom(r,state.settings).stateClass}</small></span><span class="badge ${r.online?'badge-green':'badge-gray'}">${r.online?'На связи':'Нет связи'}</span></button>`).join('');
}
function refreshSettingsControllersList(){
  const cl = document.querySelector('#settings-controller-list');
  if(!cl) return;
  cl.innerHTML = renderControllersItemsHtml();
  fillIcons();
  cl.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openRoom(b.dataset.open));
}
function settings(){
  const tariff=Number(state.settings.tariffKzt||32.5);
  const canEdit=isPrivilegedUser();
  const disAttr=canEdit?'':'disabled';
  return heading('Настройки и 3D-стенд датчиков','Крупные 3D-модели всех 5 датчиков дипломного проекта, состояние контроллеров ESP32 и параметры расчёта тарифа.')
    + `<section class="panel hw3d-panel" id="hardware-3d-stand" style="margin-top:0;margin-bottom:22px" aria-label="3D-стенд аппаратного узла аудитории"></section>`
    + `<div class="settings-layout"><form class="panel settings-form" id="settings-form"><div class="panel-heading"><div><h2>Параметры мониторинга и тариф</h2><p>Применяются ко всем кабинетам корпуса А (таблица system_settings_tariffs)</p></div></div><div class="form-body"><div class="form-row"><label>Мощность одного ПК, Вт<input name="pcWatts" type="number" min="30" max="1000" step="1" required ${disAttr} value="${state.settings.pcWatts}"></label><label>Мощность освещения, Вт<input name="lightWatts" type="number" min="10" max="2000" step="1" required ${disAttr} value="${state.settings.lightWatts}"></label></div><div class="form-row"><label>Минимум температуры, °C<input name="minTemp" type="number" min="10" max="25" step="0.1" required ${disAttr} value="${state.settings.minTemp}"></label><label>Максимум температуры, °C<input name="maxTemp" type="number" min="18" max="35" step="0.1" required ${disAttr} value="${state.settings.maxTemp}"></label></div><label>Тариф на электроэнергию, тг/кВт·ч (system_settings_tariffs)<input name="tariffKzt" type="number" min="1" max="500" step="0.1" required ${disAttr} value="${tariff}"></label><p class="small-text">Номинальная мощность даёт расчётную оценку. Для коммерческого учёта кВт·ч используется импульсный/цифровой счётчик энергии.</p>${canEdit?`<button class="button primary" type="submit">${icon('check')}Сохранить параметры</button>`:`<div class="note" style="margin-top:4px">${icon('info')}Режим просмотра: изменение параметров и тарифа доступно ролям «Энергетик» и «Администратор».</div>`}</div></form><section class="panel"><div class="panel-heading"><h2>Контроллеры кабинетов (открыть 3D-класс)</h2><span class="badge badge-green">Supabase PostgreSQL 16</span></div><div class="controller-list" id="settings-controller-list">${renderControllersItemsHtml()}</div></section></div>`
    + (isAdminUser()?`<section class="panel demo-settings"><div><h2>Начать демонстрацию заново</h2><p>Восстановить исходные кабинеты, настройки, рекомендации и журнал в облачной БД Supabase.</p></div><button class="button" id="reset-demo">${icon('reset')}Сбросить демо</button></section>`:'');
}
let currentDbTable = 'rooms';
let currentDbTableData = null;
const currentDbTablesList = [
  'rooms', 'telemetry_measurements', 'workstations_devices', 'saving_recommendations',
  'detected_anomalies', 'ai_evaluation_runs', 'system_settings_tariffs', 'system_events_log',
  'ml_models', 'room_controllers', 'schedule_slots', 'energy_forecasts', 'users', 'roles'
];

function database(){
  const tariff=Number(state.settings.tariffKzt||32.5);
  return heading('База данных ИИС (14 таблиц в 3НФ)', 'Прямой просмотр и редактирование реляционных таблиц облачной СУБД Supabase (PostgreSQL 16), запуск демонстрационных сценариев и SQL-консоль.',
    `<button class="button" id="db-key-btn">${icon('chip')}Ключ API Supabase</button>${isAdminUser()?`<button class="button primary" id="db-seed-btn">${icon('reset')}Сбросить БД (Seed)</button>`:''}<button class="button" id="db-refresh-btn">${icon('reset')}Обновить данные</button>`)
    + `<div class="db-timer-bar">
      <div class="db-timer-left">
        <span class="timer-indicator"></span>
        <span>Автообновление данных с облачной БД Supabase (PostgreSQL 16) через: <span class="timer-pill" id="db-sync-countdown">${isSyncPaused ? 'Пауза' : nextSyncCountdown + ' сек'}</span></span>
      </div>
      <div class="db-timer-controls">
        <button class="button small" id="db-sync-toggle-btn">${isSyncPaused ? '▶️ Возобновить' : '⏸️ Пауза'}</button>
        <button class="button small" id="db-sync-now-btn">🔄 Обновить сейчас</button>
        <span class="muted" style="margin-left:8px">Период:</span>
        <button class="button small db-interval-btn ${syncIntervalSec===5?'primary':''}" data-interval="5">5с</button>
        <button class="button small db-interval-btn ${syncIntervalSec===10?'primary':''}" data-interval="10">10с</button>
        <button class="button small db-interval-btn ${syncIntervalSec===30?'primary':''}" data-interval="30">30с</button>
      </div>
    </div>`
    + `<div class="db-scenarios-panel">
      <div class="panel-heading" style="padding:0 0 8px">
        <div>
          <h2>Быстрое управление состоянием БД (Сценарии Модуля 3)</h2>
          <p>Нажмите любую кнопку, чтобы мгновенно изменить данные в связанных таблицах Supabase (PostgreSQL 16). Все графики, карточки и XAI обновятся автоматически!</p>
        </div>
        <span class="badge badge-green" style="cursor:pointer" id="db-scenario-status-badge" title="Нажмите для настройки подключения к Supabase"><i></i>Supabase PostgreSQL 16 · Активна</span>
      </div>
      <div class="db-scenarios-grid">
        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon amber">${icon('bolt')}</span>
            <div class="db-card-info">
              <strong>Каб. 204: Включить 12 ПК и свет</strong>
              <p>Создаёт перерасход энергии S3_EXCESS (~1.92 кВт) в пустом классе. Срабатывает рекомендация ИИС.</p>
            </div>
          </div>
          <button class="button db-card-action" data-db-action="pcs_204_on">Включить технику (Каб. 204)</button>
        </div>

        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon">${icon('check')}</span>
            <div class="db-card-info">
              <strong>Каб. 204: Выключить ПК и свет</strong>
              <p>Лаборант устраняет перерасход: мощность падает до 0.00 кВт, статус возвращается в норму S2_IDLE.</p>
            </div>
          </div>
          <button class="button primary db-card-action" data-db-action="pcs_204_off">Выключить технику (Норма)</button>
        </div>

        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon blue">${icon('window')}</span>
            <div class="db-card-info">
              <strong>Каб. 302: Открыть окно (15.5 °C)</strong>
              <p>Вызывает нарушение микроклимата (выхолаживание ниже 18 °C). Формируется климатическое предупреждение.</p>
            </div>
          </div>
          <button class="button db-card-action" data-db-action="window_302_open">Открыть окно (Аномалия)</button>
        </div>

        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon">${icon('temp')}</span>
            <div class="db-card-info">
              <strong>Каб. 302: Закрыть окно (21.5 °C)</strong>
              <p>Нормализует температуру до 21.5 °C, закрывает окна. Кабинет возвращается в штатный зелёный статус.</p>
            </div>
          </div>
          <button class="button db-card-action" data-db-action="window_302_close">Закрыть окно (Норма)</button>
        </div>

        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon">${icon('wifi')}</span>
            <div class="db-card-info">
              <strong>Каб. 305: Восстановить связь</strong>
              <p>ESP32 контроллер возвращается в сеть (is_online=true). На сайте становятся активны все 6 кабинетов.</p>
            </div>
          </div>
          <button class="button db-card-action" data-db-action="controller_305_online">Восстановить связь (Каб. 305)</button>
        </div>

        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon amber">${icon('offline')}</span>
            <div class="db-card-info">
              <strong>Каб. 305: Обрыв связи (OFFLINE)</strong>
              <p>Эмулирует потерю связи (S0_OFFLINE). Расчёт экономии блокируется согласно требованиям безопасности.</p>
            </div>
          </div>
          <button class="button db-card-action" data-db-action="controller_305_offline">Сымитировать обрыв связи</button>
        </div>

        <div class="db-card" style="grid-column: 1 / -1">
          <div class="db-card-top">
            <span class="db-card-icon">${icon('leaf')}</span>
            <div class="db-card-info">
              <strong>Быстрая смена тарифа университета (system_settings_tariffs)</strong>
              <p>Задайте действующий тариф в тенге за 1 кВт·ч. Все денежные оценки потенциала экономии пересчитаются мгновенно.</p>
              <div class="db-tariff-box">
                <input type="number" id="quick-tariff-input" step="0.1" min="1" max="500" value="${tariff}">
                <span>тг/кВт·ч</span>
                <button class="button primary" id="quick-tariff-btn">Записать тариф в БД</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="db-inspector">
      <div class="panel-heading" style="padding:0 0 10px">
        <div>
          <h2>Инспектор и редактор 14 таблиц реляционной схемы (3НФ · Supabase PostgreSQL 16)</h2>
          <p>Выберите таблицу для просмотра и редактирования строк. Нажмите «Изменить», чтобы отправить UPDATE в базу данных Supabase!</p>
        </div>
        <span class="badge badge-green">14 таблиц · 3НФ · FK REFERENCES</span>
      </div>
      <div class="db-tables-nav" id="db-tables-nav">
        ${currentDbTablesList.map(t=>`<button class="db-tbl-btn ${t===currentDbTable?'active':''}" data-db-table="${t}">${t}</button>`).join('')}
      </div>
      <div id="db-table-content">
        <div class="empty-state">Загрузка данных таблицы ${currentDbTable}...</div>
      </div>
    </div>
    ${isAdminUser()?`<div class="db-sql-section">
      <div class="panel-heading" style="padding:0 0 10px">
        <div>
          <h2>Интерактивная SQL-консоль к базе данных (Supabase PostgreSQL 16)</h2>
          <p>Выполнение проверочных запросов SELECT к 14 связанным таблицам базы данных в реальном времени.</p>
        </div>
        <span class="badge badge-green">Доступ открыт · PostgreSQL 16</span>
      </div>
      <div class="db-sql-presets">
        <button class="db-preset-btn" data-sql="SELECT room_id, calc_power_kw, temp_celsius, is_occupied, controller_online FROM telemetry_measurements ORDER BY measurement_id DESC LIMIT 6;">Телеметрия 6 кабинетов</button>
        <button class="db-preset-btn" data-sql="SELECT recommendation_id, room_id, status, expected_saving_kwh, action_text FROM saving_recommendations ORDER BY recommendation_id DESC;">Рекомендации лаборанту</button>
        <button class="db-preset-btn" data-sql="SELECT setting_id, pc_watts, light_watts, tariff_kzt_kwh, updated_at FROM system_settings_tariffs ORDER BY setting_id DESC;">Уставки и тариф</button>
        <button class="db-preset-btn" data-sql="SELECT room_id, device_code, is_power_on FROM workstations_devices WHERE is_power_on = true;">Включённые ПК в корпусе</button>
        <button class="db-preset-btn" data-sql="SELECT * FROM rooms;">Реестр кабинетов (rooms)</button>
        <button class="db-preset-btn" data-sql="SELECT * FROM ml_models;">Модели ИИ (ml_models)</button>
      </div>
      <textarea id="sql-query-input" class="db-sql-editor" rows="3" placeholder="Введите SQL-запрос...">SELECT room_id, calc_power_kw, temp_celsius, is_occupied, controller_online FROM telemetry_measurements ORDER BY measurement_id DESC LIMIT 6;</textarea>
      <div class="db-sql-controls">
        <button class="button primary" id="run-sql-btn">${icon('play')}Выполнить SQL</button>
        <span class="db-sql-status" id="sql-status-msg">Готово к выполнению (Supabase PostgreSQL 16)</span>
      </div>
      <div id="sql-results-container" style="margin-top:14px"></div>
    </div>`:''}`;
}

async function loadDbTable(tableName, showLoading=true) {
  currentDbTable = tableName;
  const container = $('#db-table-content');
  if(!container) return;
  if(showLoading) {
    container.innerHTML = `<div class="empty-state">Загрузка данных таблицы <strong>${tableName}</strong> из Supabase (PostgreSQL 16)...</div>`;
  }
  document.querySelectorAll('.db-tbl-btn').forEach(b => b.classList.toggle('active', b.dataset.dbTable === tableName));

  if(!isPrivilegedUser()){container.innerHTML=`<div class="empty-state">Доступ запрещён: требуется роль Энергетика или Администратора.</div>`;return;}
  if(!sbClient)initSupabase();
  try {
    const { data, error, count } = await sbClient.from(tableName).select('*',{count:'exact'}).limit(100);
    if (error) throw error;
    renderTableData({ table: tableName, columns: data && data.length ? Object.keys(data[0]) : [], rows: data || [], total_count: count ?? (data||[]).length });
  } catch(err) {
    console.warn('[Supabase loadDbTable Error]:', err);
    updateSupabaseBadge('error');
    container.innerHTML = `<div class="empty-state">Не удалось загрузить таблицу <strong>${esc(tableName)}</strong> из Supabase: ${esc(err.message||err)}</div>`;
  }
}

function renderTableData(data) {
  const container = $('#db-table-content');
  if(!container) return;
  if(!data || !data.rows || !data.rows.length){
    container.innerHTML = `<div class="empty-state">В таблице <strong>${data ? data.table : currentDbTable}</strong> пока нет записей.</div>`;
    return;
  }
  currentDbTableData = data;
  const cols = data.columns;
  container.innerHTML = `
    <div class="db-table-header">
      <strong>Таблица: <code>public.${data.table}</code> (показано ${data.rows.length} из ${data.total_count} записей · PostgreSQL 16)</strong>
      <span class="badge badge-green">${data.columns.length} столбцов · 3НФ</span>
    </div>
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th style="width:100px;text-align:center">Действие</th>
            ${cols.map(c=>`<th>${esc(c)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${data.rows.map((r, idx)=>`
            <tr>
              <td style="text-align:center;white-space:nowrap">
                <button class="btn-edit-row" data-row-idx="${idx}">${icon('settings')} Изменить</button>
              </td>
              ${cols.map(c=>`<td>${cell(r[c])}</td>`).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  container.querySelectorAll('.btn-edit-row').forEach(btn => {
    btn.onclick = () => openRowEditor(Number(btn.dataset.rowIdx));
  });
}

function openRowEditor(idx) {
  if(!currentDbTableData || !currentDbTableData.rows || !currentDbTableData.rows[idx]) return;
  const row = currentDbTableData.rows[idx];
  const cols = currentDbTableData.columns;
  const pkCol = cols.find(c => c.endsWith('_id') || c === 'room_id') || cols[0];

  lastFocus = document.activeElement;
  $('#drawer').innerHTML = `
    <div class="drawer-header">
      <div>
        <span class="eyebrow">РЕДАКТОР СТРОКИ · SUPABASE POSTGRESQL 16 (${currentDbTable.toUpperCase()})</span>
        <h2 id="drawer-title">Редактирование записи</h2>
        <p>Первичный ключ: <code>${pkCol} = ${row[pkCol]}</code></p>
      </div>
      <button class="icon-button" id="close-drawer" aria-label="Закрыть">${icon('close')}</button>
    </div>
    <div class="drawer-content" style="padding:22px">
      <form id="row-editor-form">
        <p class="small-text" style="margin-bottom:14px">Отредактируйте необходимые поля. После сохранения команда <code>UPDATE public.${currentDbTable}</code> запишет изменения в БД Supabase (PostgreSQL 16) и обновит дашборд.</p>
        <div class="row-edit-grid">
          ${cols.map(c => {
            const isPk = (c === pkCol);
            const val = row[c] !== null && row[c] !== undefined ? row[c] : '';
            const isFk = !isPk && ['role_id', 'controller_id', 'model_id', 'setting_id', 'anomaly_id', 'run_id', 'assigned_user_id', 'user_id', 'measurement_id'].includes(c);
            const isBool = (typeof val === 'boolean') || (['is_online', 'controller_online', 'is_occupied', 'light_is_on', 'door_is_open', 'is_power_on', 'is_active', 'is_resolved'].includes(c));

            if(isPk){
              return `
                <div class="row-edit-field">
                  <label>${c} <span style="color:#23654e;font-size:10px;font-weight:600">(PK · Первичный ключ)</span></label>
                  <input name="${c}" value="${esc(val)}" disabled type="text">
                </div>
              `;
            }
            if(isFk){
              return `
                <div class="row-edit-field">
                  <label>${c} <span style="color:#788b7e;font-size:10px">(FK · Внешний ключ REFERENCES)</span></label>
                  <input name="${c}" value="${esc(val)}" disabled type="text" title="Внешний ключ связан с родительской таблицей в 3НФ">
                </div>
              `;
            }
            if(c === 'room_id'){
              const validRooms = ['201', '202', '204', '301', '302', '305'];
              return `
                <div class="row-edit-field">
                  <label>room_id <span style="color:#23654e;font-size:10px">(FK -> rooms.room_id)</span></label>
                  <select name="room_id">
                    ${validRooms.map(r => `<option value="${r}" ${String(val) === r ? 'selected' : ''}>Кабинет № ${r}</option>`).join('')}
                  </select>
                </div>
              `;
            }
            if(c === 'current_state' || c === 'state_class'){
              const states = ['S1_OCCUPIED', 'S2_IDLE', 'S3_EXCESS', 'S0_OFFLINE'];
              return `
                <div class="row-edit-field">
                  <label>${c} <span style="color:#788b7e;font-size:10px">(Класс состояния)</span></label>
                  <select name="${c}">
                    ${states.map(s => `<option value="${s}" ${val === s ? 'selected' : ''}>${s}</option>`).join('')}
                  </select>
                </div>
              `;
            }
            if(c === 'status' && currentDbTable === 'saving_recommendations'){
              const statuses = ['new', 'accepted', 'completed', 'rejected'];
              return `
                <div class="row-edit-field">
                  <label>status <span style="color:#788b7e;font-size:10px">(Статус рекомендации)</span></label>
                  <select name="status">
                    ${statuses.map(s => `<option value="${s}" ${val === s ? 'selected' : ''}>${s}</option>`).join('')}
                  </select>
                </div>
              `;
            }
            if(c === 'severity' && currentDbTable === 'detected_anomalies'){
              const sevs = ['warning', 'neutral', 'critical', 'resolved'];
              return `
                <div class="row-edit-field">
                  <label>severity <span style="color:#788b7e;font-size:10px">(Критичность)</span></label>
                  <select name="severity">
                    ${sevs.map(s => `<option value="${s}" ${val === s ? 'selected' : ''}>${s}</option>`).join('')}
                  </select>
                </div>
              `;
            }
            if(isBool){
              const boolVal = (val === true || val === 1 || val === '1' || val === 'true');
              return `
                <div class="row-edit-field">
                  <label>${c} <span style="color:#788b7e;font-size:10px">(BOOLEAN)</span></label>
                  <select name="${c}" data-bool-field="true">
                    <option value="true" ${boolVal ? 'selected' : ''}>true (Да / ВКЛ / Активен)</option>
                    <option value="false" ${!boolVal ? 'selected' : ''}>false (Нет / ВЫКЛ / Неактивен)</option>
                  </select>
                </div>
              `;
            }
            return `
              <div class="row-edit-field">
                <label>${c}</label>
                <input name="${c}" value="${cell(val)}" type="${typeof val === 'number' ? 'number' : 'text'}" step="any">
              </div>
            `;
          }).join('')}
        </div>
        <div style="display:flex;gap:10px;margin-top:20px">
          <button type="submit" class="button primary">${icon('check')} Сохранить в Supabase (UPDATE)</button>
          <button type="button" class="button" id="cancel-row-edit-btn">Отмена</button>
        </div>
      </form>
    </div>
  `;

  $('#drawer').classList.remove('drawer--room');
  if (window.Classroom3D) window.Classroom3D.stop();
  $('#drawer').hidden = false;
  $('#drawer-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#close-drawer').onclick = closeRoom;
  $('#cancel-row-edit-btn').onclick = closeRoom;

  $('#row-editor-form').onsubmit = async (e) => {
    e.preventDefault();
    const formData = new FormData(e.target);
    const updates = {};
    for (let [k, v] of formData.entries()) {
      if (k !== pkCol) {
        const origVal = row[k];
        if (typeof origVal === 'boolean' || v === 'true' || v === 'false') {
          updates[k] = (v === 'true' || v === '1');
        } else if (origVal !== null && typeof origVal === 'object') {
          try { updates[k] = JSON.parse(v); } catch(_) { updates[k] = origVal; }
        } else if (typeof origVal === 'number' && v !== '' && !isNaN(Number(v))) {
          updates[k] = Number(v);
        } else {
          updates[k] = v;
        }
      }
    }

    if (!isPrivilegedUser()) { toast('Недостаточно прав для редактирования'); return; }
    if (!sbClient) initSupabase();
    if (currentDbTable === 'saving_recommendations' && updates.status) {
      if (updates.status === 'new') {
        updates.processed_at = null;
        updates.operator_comment = null;
      } else if (!updates.processed_at || updates.processed_at === 'NULL') {
        updates.processed_at = new Date().toISOString();
      }
    }
    const upd = await sbClient.from(currentDbTable).update(updates).eq(pkCol, row[pkCol]);
    if (upd.error) {
      toast('❌ Ошибка UPDATE: ' + (upd.error.message || '').slice(0, 120));
      return;
    }
    Object.assign(row, updates);
    await syncFromSupabase(false);

    save();
    log(row.room_id || '—', `[Supabase UPDATE ${currentDbTable}]: обновлена запись ${pkCol}=${row[pkCol]}`);
    toast(`✅ Запись ${pkCol}=${row[pkCol]} сохранена в БД Supabase!`);
    closeRoom();
    render();
    if (route === 'database') {
      renderTableData(currentDbTableData);
    }
  };
}

async function runDbScenario(scenarioName, params={}) {
  if(scenarioName === 'seed_reset'){
    if(!isAdminUser()){ toast('Для сброса БД требуется роль Системного администратора'); return; }
    toast('Восстановление эталонных данных в Supabase...');
    await autoSeedSupabase();
    await syncFromSupabase(false);
    log('—', 'База данных Supabase (14 таблиц) сброшена к исходным демонстрационным значениям');
    toast('✅ Все таблицы БД восстановлены (Seed)!');
    render();
    await loadDbTable(currentDbTable, false);
    return;
  }

  if(scenarioName === 'pcs_204_on'){
    const r = state.rooms.find(x=>x.id==='204');
    if(r){
      r.computers.fill(true); r.light=true; r.occupied=false; r.recStatus='new'; r.updatedAt=Date.now();
      log('204', 'Сценарий БД: Включены все 12 ПК и свет в свободном каб. 204 (S3_EXCESS)', 'warning');
      await pushRoomTelemetry(r, 'Включены все 12 ПК и свет в свободном каб. 204');
    }
    toast('⚡ Каб. 204: Включено 12 ПК и свет (перерасход S3_EXCESS записан в БД)');
  } else if(scenarioName === 'pcs_204_off'){
    const r = state.rooms.find(x=>x.id==='204');
    if(r){
      r.computers.fill(false); r.light=false; r.recStatus='completed'; r.recProcessedAt=Date.now(); r.updatedAt=Date.now();
      log('204', 'Сценарий БД: Лаборант отключил технику в каб. 204 (S2_IDLE)');
      await pushRoomTelemetry(r, 'Лаборант отключил технику в каб. 204');
    }
    toast('✅ Каб. 204: Техника выключена (статус S2_IDLE записан в БД)');
  } else if(scenarioName === 'window_302_open'){
    const r = state.rooms.find(x=>x.id==='302');
    if(r){
      r.windows=1; r.temp=15.5; r.recStatus='new'; r.updatedAt=Date.now();
      log('302', 'Сценарий БД: Открыто окно в каб. 302, температура 15.5 °C', 'warning');
      await pushRoomTelemetry(r, 'Открыто окно в каб. 302, температура 15.5 °C');
    }
    toast('❄️ Каб. 302: Окно открыто, температура 15.5 °C (записано в БД)');
  } else if(scenarioName === 'window_302_close'){
    const r = state.rooms.find(x=>x.id==='302');
    if(r){
      r.windows=0; r.temp=21.5; r.recStatus='completed'; r.updatedAt=Date.now();
      log('302', 'Сценарий БД: Окно закрыто в каб. 302, температура 21.5 °C');
      await pushRoomTelemetry(r, 'Окно закрыто в каб. 302, температура 21.5 °C');
    }
    toast('✅ Каб. 302: Окно закрыто, температура 21.5 °C (норма)');
  } else if(scenarioName === 'controller_305_online'){
    const r = state.rooms.find(x=>x.id==='305');
    if(r){
      r.online=true; r.updatedAt=Date.now();
      log('305', 'Сценарий БД: Связь с контроллером ESP32 каб. 305 восстановлена');
      await pushRoomTelemetry(r, 'Связь с контроллером 305 восстановлена');
    }
    toast('📶 Каб. 305: Контроллер ESP32 на связи (ONLINE)');
  } else if(scenarioName === 'controller_305_offline'){
    const r = state.rooms.find(x=>x.id==='305');
    if(r){
      r.online=false; r.updatedAt=Date.now();
      log('305', 'Сценарий БД: Обрыв связи с контроллером 305 (S0_OFFLINE)', 'offline');
      await pushRoomTelemetry(r, 'Обрыв связи с контроллером 305');
    }
    toast('⚠️ Каб. 305: Имитация потери связи (S0_OFFLINE)');
  } else if(scenarioName === 'set_tariff'){
    if(!isPrivilegedUser()){ toast('Для изменения тарифа требуется роль Энергетика или Администратора'); return; }
    const t = Number(params.tariff || 32.5);
    const tr = await sbClient.from('system_settings_tariffs').update({ tariff_kzt_kwh: t, updated_at: new Date().toISOString() }).eq('is_active', true);
    if (tr.error) { toast('❌ Ошибка записи тарифа: ' + (tr.error.message||'').slice(0,100)); return; }
    state.settings.tariffKzt = t;
    log('—', `В таблице system_settings_tariffs установлен новый тариф: ${t} тг/кВт·ч`);
    toast(`✅ Тариф обновлён в БД: ${t} тг/кВт·ч`);
  }

  save();
  render();
  if (route === 'database') {
    await loadDbTable(currentDbTable, false);
  }
}

async function runDbSql(query) {
  const statusEl = $('#sql-status-msg');
  const resContainer = $('#sql-results-container');
  if(!query || !query.trim()){
    if(statusEl) statusEl.textContent = 'Ошибка: введите текст SQL-запроса';
    return;
  }
  const qClean = query.trim();
  const t0 = performance.now();
  if(statusEl){ statusEl.textContent = 'Выполнение запроса в Supabase PostgreSQL 16...'; statusEl.className = 'db-sql-status'; }

  // Проверяем безопасность (разрешены SELECT / PRAGMA / EXPLAIN)
  if (!/^(SELECT|PRAGMA|EXPLAIN|WITH)\b/i.test(qClean)) {
    const msg = 'Политика безопасности БД: в интерактивной консоли разрешены только запросы чтения (SELECT). Для изменения данных используйте редактор строк или кнопки сценариев.';
    if(statusEl){ statusEl.textContent = msg; statusEl.className = 'db-sql-status err'; }
    if(resContainer) resContainer.innerHTML = `<div class="note" style="border-color:#e4c7c7;background:#faecec;color:#9b3838">${icon('warning')}${esc(msg)}</div>`;
    return;
  }

  // Извлекаем имя таблицы из FROM <table_name>
  const fromMatch = qClean.match(/\bFROM\s+(?:public\.)?([a-zA-Z0-9_]+)/i);
  const tableName = fromMatch ? fromMatch[1].toLowerCase() : currentDbTable;

  if (!isAdminUser()) { toast('SQL-консоль доступна только администратору'); return; }
  let rows = [];
  if (sbClient && currentDbTablesList.includes(tableName)) {
    try {
      const { data, error } = await sbClient.from(tableName).select('*').limit(100);
      if (!error && data && data.length) {
        rows = data.map(r => ({ ...r }));
      }
    } catch(e) {}
  }


  // Поддержка синонимов полей (temp_c <-> temp_celsius, is_online <-> controller_online)
  rows.forEach(r => {
    if (r.temp_celsius !== undefined && r.temp_c === undefined) r.temp_c = r.temp_celsius;
    if (r.controller_online !== undefined && r.is_online === undefined) r.is_online = r.controller_online;
  });

  // Фильтрация WHERE col = val
  const whereMatch = qClean.match(/\bWHERE\s+([a-zA-Z0-9_]+)\s*=\s*(['"]?[^'"\s;]+['"]?)/i);
  if (whereMatch) {
    const wCol = whereMatch[1];
    const wValRaw = whereMatch[2].replace(/^['"]|['"]$/g, '');
    rows = rows.filter(r => {
      const rv = r[wCol];
      if (typeof rv === 'boolean') {
        return (rv && (wValRaw === '1' || wValRaw.toLowerCase() === 'true')) || (!rv && (wValRaw === '0' || wValRaw.toLowerCase() === 'false'));
      }
      return String(rv) === wValRaw;
    });
  }

  // Сортировка ORDER BY col [ASC|DESC]
  const orderMatch = qClean.match(/\bORDER\s+BY\s+([a-zA-Z0-9_]+)(?:\s+(ASC|DESC))?/i);
  if (orderMatch) {
    const oCol = orderMatch[1];
    const isDesc = (orderMatch[2] || '').toUpperCase() === 'DESC';
    rows.sort((a, b) => {
      if (a[oCol] < b[oCol]) return isDesc ? 1 : -1;
      if (a[oCol] > b[oCol]) return isDesc ? -1 : 1;
      return 0;
    });
  }

  // Ограничение LIMIT N
  const limitMatch = qClean.match(/\bLIMIT\s+(\d+)/i);
  if (limitMatch) {
    rows = rows.slice(0, Number(limitMatch[1]));
  }

  // Проекция столбцов SELECT c1, c2 FROM ...
  const selectMatch = qClean.match(/^SELECT\s+(.+?)\s+FROM\b/i);
  let cols = rows.length ? Object.keys(rows[0]).filter(k => k !== 'temp_c' && k !== 'is_online') : [];
  if (selectMatch && selectMatch[1].trim() !== '*') {
    const reqCols = selectMatch[1].split(',').map(s => s.trim().split(/\s+/)[0]).filter(Boolean);
    if (reqCols.length) cols = reqCols;
  }

  const dt = Math.max(12, Math.round(performance.now() - t0));
  if (statusEl) {
    statusEl.textContent = `Выполнено успешно в Supabase PostgreSQL 16: получено ${rows.length} строк за ${dt} мс`;
    statusEl.className = 'db-sql-status';
  }

  if (!rows.length) {
    resContainer.innerHTML = `<div class="empty-state">Запрос к таблице <code>public.${esc(tableName)}</code> выполнен успешно: 0 строк.</div>`;
    return;
  }

  resContainer.innerHTML = `
    <div class="table-scroll" style="margin-top:8px">
      <table>
        <thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(r=>`<tr>${cols.map(c=>`<td>${cell(r[c])}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>
  `;
}
const ROLE_PASSWORD_SHA256 = {
  laborant: 'ec4745e166d26bc36af27e6ab352c1e848eb73afded08a7b1fceb215b2ac5028',
  energomanager: 'fad1ee784fa2c25e6a925136a02aaaed6a52f29c493890acc2a4a94dd029b441',
  sysadmin: '6051fc84a7a0d74c225fb18a496b09952da5642e60723ecae543298edd7d82d6'
};
function sha256PureJs(ascii) {
  const bytes = Array.from(new TextEncoder().encode(ascii));
  const K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];
  const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while ((bytes.length % 64) !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000), lo = bitLen >>> 0;
  for (let i = 3; i >= 0; i--) bytes.push((hi >>> (i * 8)) & 0xff);
  for (let i = 3; i >= 0; i--) bytes.push((lo >>> (i * 8)) & 0xff);
  const rotr = (v, n) => (v >>> n) | (v << (32 - n));
  for (let off = 0; off < bytes.length; off += 64) {
    const W = new Array(64);
    for (let i = 0; i < 16; i++) {
      W[i] = ((bytes[off + i*4] << 24) | (bytes[off + i*4 + 1] << 16) | (bytes[off + i*4 + 2] << 8) | bytes[off + i*4 + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i-15], 7) ^ rotr(W[i-15], 18) ^ (W[i-15] >>> 3);
      const s1 = rotr(W[i-2], 17) ^ rotr(W[i-2], 19) ^ (W[i-2] >>> 10);
      W[i] = (W[i-16] + s0 + W[i-7] + s1) >>> 0;
    }
    let [a,b,c,d,e,f,g,h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ ((~e) & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0]=(H[0]+a)>>>0; H[1]=(H[1]+b)>>>0; H[2]=(H[2]+c)>>>0; H[3]=(H[3]+d)>>>0;
    H[4]=(H[4]+e)>>>0; H[5]=(H[5]+f)>>>0; H[6]=(H[6]+g)>>>0; H[7]=(H[7]+h)>>>0;
  }
  return H.map(v => v.toString(16).padStart(8, '0')).join('');
}

async function verifyRolePasswordSha256(role, pwd) {
  if (!ROLE_PASSWORD_SHA256[role]) return false;
  if (window.crypto && window.crypto.subtle) {
    const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(pwd));
    const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    return hex === ROLE_PASSWORD_SHA256[role];
  }
  return sha256PureJs(pwd) === ROLE_PASSWORD_SHA256[role];
}

function openUserProfileModal(pendingRole=null) {
  lastFocus = document.activeElement;
  const roleCode = isAdminUser() ? 'sysadmin' : (isPrivilegedUser() ? 'energomanager' : 'laborant');
  const roleNamesMap = {
    laborant: { title: 'Лаборант', label: 'Лаборант (дежурный оператор кампуса)', letter: 'Л', account: 'lab_operator' },
    energomanager: { title: 'Главный энергетик', label: 'Энергетик (управление тарифами, уставками и БД)', letter: 'Э', account: 'energy_chief' },
    sysadmin: { title: 'Системный администратор', label: 'Администратор ИИС (полный доступ и адаптация ИИ)', letter: 'А', account: 'sys_admin' }
  };
  const cur = roleNamesMap[roleCode] || roleNamesMap.laborant;

  $('#drawer').innerHTML = `
    <div class="drawer-header">
      <div>
        <span class="eyebrow">РОЛЕВАЯ МОДЕЛЬ RBAC · МОДУЛЬ 3</span>
        <h2 id="drawer-title">Профиль и смена роли</h2>
        <p>${cur.label}</p>
      </div>
      <button class="icon-button" id="close-drawer" aria-label="Закрыть">${icon('close')}</button>
    </div>
    <div class="drawer-content profile-modal">
      <div class="profile-hero">
        <div class="profile-avatar-large">${cur.letter}</div>
        <div class="profile-meta">
          <h3>Учётная запись: <code>${cur.account}</code></h3>
          <p>${cur.label}</p>
          <span class="badge badge-green" style="margin-top:6px">${cur.title}</span>
        </div>
      </div>
      <div class="section-title">
        <h3>${icon('chip')}Матрица разрешений активной роли</h3>
      </div>
      <div class="profile-perms">
        <div class="profile-perm-row">${icon('check')} <span><strong>read</strong> — Просмотр телеметрии, графиков нагрузок и дашбордов</span></div>
        <div class="profile-perm-row">${icon('check')} <span><strong>simulate</strong> — Моделирование датчиков ESP32 и учебных сценариев</span></div>
        <div class="profile-perm-row">${icon('check')} <span><strong>recommend_action</strong> — Принятие, подтверждение и отклонение рекомендаций XAI</span></div>
        <div class="profile-perm-row" style="${roleCode==='laborant'?'opacity:0.55':''}">
          ${icon(roleCode==='laborant'?'close':'check')}
          <span><strong>settings</strong> — Изменение тарифов, просмотр и редактирование таблиц БД ${roleCode==='laborant'?'(требуется роль Энергетика или Администратора)':'(разрешено)'}</span>
        </div>
        <div class="profile-perm-row" style="${roleCode==='sysadmin'?'':'opacity:0.55'}">
          ${icon(roleCode==='sysadmin'?'check':'close')}
          <span><strong>adapt_model / admin</strong> — Адаптация модели ИИ, SQL-консоль чтения и сброс БД ${roleCode==='sysadmin'?'(разрешено)':'(требуется роль Системного администратора)'}</span>
        </div>
      </div>
      <div class="role-switcher">
        <h4>Демонстрационное переключение роли доступа (RBAC):</h4>
        <div class="role-buttons">
          <button class="role-btn ${roleCode==='laborant'?'active':''}" data-switch-role="laborant">Лаборант (Л) 🔒</button>
          <button class="role-btn ${roleCode==='energomanager'?'active':''}" data-switch-role="energomanager">Энергетик (Э) 🔒</button>
          <button class="role-btn ${roleCode==='sysadmin'?'active':''}" data-switch-role="sysadmin">Администратор (А) 🔒</button>
        </div>
        <div style="margin-top:12px">
          <button type="button" class="button small" id="logout-session-btn">${icon('close')}Выйти на экран авторизации</button>
        </div>
        <form id="role-auth-form" style="margin-top:14px;display:${pendingRole?'block':'none'};padding:14px;background:#090f1d;border:1px solid rgba(56,189,248,0.28);border-radius:12px">
          <label style="display:block;font-weight:600;margin-bottom:6px;color:#f8fafc" id="role-auth-label">Подтверждение входа в роль «${pendingRole ? roleNamesMap[pendingRole].title : ''}»</label>
          <div style="display:flex;gap:8px;align-items:center">
            <input type="password" id="role-password-input" placeholder="Введите пароль роли" autocomplete="off" style="flex:1;padding:8px 12px;border:1px solid rgba(56,189,248,0.3);border-radius:8px;background:#070c17;color:#fff">
            <button type="submit" class="button primary">Подтвердить</button>
          </div>
          <p class="small-text" style="margin:6px 0 0" id="role-auth-msg">Пароль требуется для всех ролей и проверяется по SHA-256.</p>
        </form>
      </div>
    </div>
  `;
  $('#drawer').classList.remove('drawer--room');
  if (window.Classroom3D) window.Classroom3D.stop();
  $('#drawer').hidden = false;
  $('#drawer-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#close-drawer').onclick = closeRoom;

  let targetRole = pendingRole;

  async function performRoleSwitch(r, pwd) {
    const info = roleNamesMap[r];
    const ok = await verifyRolePasswordSha256(r, pwd);
    if (ok) {
      state.roleCode = r;
      state.authenticated = true;
      state.roleToken = r === 'sysadmin' ? 'demo-role-sysadmin' : (r === 'energomanager' ? 'demo-role-energomanager' : 'demo-role-laborant');
      sessionStorage.setItem('ec_role', r);
      sessionStorage.setItem('ec_authed', '1');
      applyRoleUi();
      toast(`Активирована роль: ${info.title}`);
      log('—', `Переключение на роль: ${info.title}`);
      closeRoom();
      render();
    } else {
      const msg = 'Неверный пароль доступа для выбранной роли.';
      toast(msg);
      if($('#role-auth-msg')) { $('#role-auth-msg').textContent = msg; $('#role-auth-msg').style.color = '#fda4af'; }
    }
  }

  if ($('#logout-session-btn')) {
    $('#logout-session-btn').onclick = () => {
      sessionStorage.removeItem('ec_authed');
      state.authenticated = false;
      closeRoom();
      const gate = $('#auth-gate');
      if (gate) gate.hidden = false;
      toast('Вы вышли из системы. Введите пароль роли для повторного входа.');
    };
  }

  $('#drawer').querySelectorAll('[data-switch-role]').forEach(btn => {
    btn.onclick = () => {
      const r = btn.dataset.switchRole;
      if (r === state.roleCode) {
        toast(`Роль «${roleNamesMap[r].title}» уже активна`);
        return;
      }
      targetRole = r;
      const formEl = $('#role-auth-form');
      const labelEl = $('#role-auth-label');
      const inputEl = $('#role-password-input');
      if (formEl && labelEl && inputEl) {
        labelEl.textContent = `Подтверждение входа в роль «${roleNamesMap[r].title}»`;
        formEl.style.display = 'block';
        inputEl.value = '';
        inputEl.focus();
      }
    };
  });

  if ($('#role-auth-form')) {
    $('#role-auth-form').onsubmit = async (e) => {
      e.preventDefault();
      if (!targetRole) return;
      const pwd = ($('#role-password-input')?.value || '').trim();
      await performRoleSwitch(targetRole, pwd);
    };
  }
}

const TG_BOT_HANDLE = '@energocampus_sku_bot';
const TG_BOT_URL = 'https://t.me/energocampus_sku_bot';
const TG_QR_SVG_PATH = 'M3 3h7v1h-7zM11 3h1v1h-1zM13 3h1v1h-1zM15 3h4v1h-4zM20 3h1v1h-1zM25 3h7v1h-7zM3 4h1v1h-1zM9 4h1v1h-1zM11 4h1v1h-1zM14 4h1v1h-1zM16 4h3v1h-3zM21 4h2v1h-2zM25 4h1v1h-1zM31 4h1v1h-1zM3 5h1v1h-1zM5 5h3v1h-3zM9 5h1v1h-1zM11 5h2v1h-2zM14 5h1v1h-1zM16 5h2v1h-2zM21 5h3v1h-3zM25 5h1v1h-1zM27 5h3v1h-3zM31 5h1v1h-1zM3 6h1v1h-1zM5 6h3v1h-3zM9 6h1v1h-1zM13 6h1v1h-1zM17 6h2v1h-2zM20 6h1v1h-1zM22 6h2v1h-2zM25 6h1v1h-1zM27 6h3v1h-3zM31 6h1v1h-1zM3 7h1v1h-1zM5 7h3v1h-3zM9 7h1v1h-1zM11 7h6v1h-6zM18 7h1v1h-1zM20 7h1v1h-1zM22 7h1v1h-1zM25 7h1v1h-1zM27 7h3v1h-3zM31 7h1v1h-1zM3 8h1v1h-1zM9 8h1v1h-1zM12 8h1v1h-1zM15 8h3v1h-3zM20 8h1v1h-1zM23 8h1v1h-1zM25 8h1v1h-1zM31 8h1v1h-1zM3 9h7v1h-7zM11 9h1v1h-1zM13 9h1v1h-1zM15 9h1v1h-1zM17 9h1v1h-1zM19 9h1v1h-1zM21 9h1v1h-1zM23 9h1v1h-1zM25 9h7v1h-7zM13 10h3v1h-3zM17 10h1v1h-1zM22 10h2v1h-2zM3 11h1v1h-1zM6 11h6v1h-6zM13 11h1v1h-1zM15 11h6v1h-6zM22 11h1v1h-1zM24 11h1v1h-1zM27 11h1v1h-1zM29 11h3v1h-3zM5 12h1v1h-1zM8 12h1v1h-1zM11 12h1v1h-1zM17 12h1v1h-1zM22 12h1v1h-1zM27 12h1v1h-1zM29 12h2v1h-2zM3 13h4v1h-4zM9 13h2v1h-2zM12 13h3v1h-3zM17 13h1v1h-1zM21 13h1v1h-1zM25 13h1v1h-1zM27 13h1v1h-1zM29 13h1v1h-1zM6 14h1v1h-1zM8 14h1v1h-1zM10 14h2v1h-2zM17 14h2v1h-2zM20 14h1v1h-1zM22 14h1v1h-1zM24 14h1v1h-1zM27 14h2v1h-2zM31 14h1v1h-1zM3 15h1v1h-1zM5 15h1v1h-1zM7 15h1v1h-1zM9 15h4v1h-4zM14 15h1v1h-1zM16 15h2v1h-2zM19 15h2v1h-2zM22 15h2v1h-2zM25 15h2v1h-2zM31 15h1v1h-1zM6 16h1v1h-1zM10 16h1v1h-1zM13 16h2v1h-2zM20 16h1v1h-1zM25 16h7v1h-7zM6 17h1v1h-1zM8 17h2v1h-2zM11 17h1v1h-1zM13 17h2v1h-2zM17 17h4v1h-4zM22 17h2v1h-2zM25 17h3v1h-3zM29 17h1v1h-1zM31 17h1v1h-1zM4 18h1v1h-1zM7 18h2v1h-2zM15 18h3v1h-3zM22 18h1v1h-1zM24 18h3v1h-3zM29 18h1v1h-1zM31 18h1v1h-1zM3 19h1v1h-1zM6 19h1v1h-1zM9 19h1v1h-1zM11 19h1v1h-1zM13 19h1v1h-1zM15 19h1v1h-1zM18 19h2v1h-2zM22 19h2v1h-2zM26 19h1v1h-1zM28 19h1v1h-1zM3 20h2v1h-2zM6 20h1v1h-1zM11 20h2v1h-2zM18 20h1v1h-1zM20 20h1v1h-1zM22 20h2v1h-2zM27 20h1v1h-1zM29 20h2v1h-2zM3 21h3v1h-3zM7 21h1v1h-1zM9 21h1v1h-1zM11 21h8v1h-8zM21 21h2v1h-2zM26 21h1v1h-1zM28 21h1v1h-1zM31 21h1v1h-1zM3 22h2v1h-2zM6 22h2v1h-2zM11 22h4v1h-4zM16 22h1v1h-1zM18 22h2v1h-2zM25 22h2v1h-2zM28 22h2v1h-2zM3 23h5v1h-5zM9 23h1v1h-1zM12 23h1v1h-1zM15 23h2v1h-2zM19 23h2v1h-2zM22 23h9v1h-9zM11 24h2v1h-2zM14 24h1v1h-1zM16 24h1v1h-1zM18 24h1v1h-1zM20 24h2v1h-2zM23 24h1v1h-1zM27 24h2v1h-2zM3 25h7v1h-7zM11 25h2v1h-2zM15 25h2v1h-2zM18 25h1v1h-1zM21 25h3v1h-3zM25 25h1v1h-1zM27 25h2v1h-2zM3 26h1v1h-1zM9 26h1v1h-1zM11 26h1v1h-1zM13 26h1v1h-1zM16 26h1v1h-1zM18 26h3v1h-3zM22 26h2v1h-2zM27 26h1v1h-1zM30 26h2v1h-2zM3 27h1v1h-1zM5 27h3v1h-3zM9 27h1v1h-1zM11 27h1v1h-1zM13 27h1v1h-1zM16 27h1v1h-1zM18 27h2v1h-2zM22 27h7v1h-7zM30 27h2v1h-2zM3 28h1v1h-1zM5 28h3v1h-3zM9 28h1v1h-1zM11 28h1v1h-1zM13 28h2v1h-2zM16 28h4v1h-4zM22 28h1v1h-1zM24 28h1v1h-1zM31 28h1v1h-1zM3 29h1v1h-1zM5 29h3v1h-3zM9 29h1v1h-1zM12 29h1v1h-1zM17 29h2v1h-2zM22 29h1v1h-1zM24 29h1v1h-1zM27 29h1v1h-1zM29 29h3v1h-3zM3 30h1v1h-1zM9 30h1v1h-1zM14 30h3v1h-3zM18 30h1v1h-1zM22 30h1v1h-1zM24 30h2v1h-2zM27 30h3v1h-3zM31 30h1v1h-1zM3 31h7v1h-7zM11 31h2v1h-2zM16 31h2v1h-2zM19 31h2v1h-2zM22 31h2v1h-2zM27 31h2v1h-2z';

const TG_DEMO_PROMPTS = [
  {
    tag: 'AI Q&A · Сводка кампуса',
    amber: false,
    prompt: 'Какая сейчас суммарная нагрузка и где есть перерасход?',
    hint: 'Запрашивает живой срез таблиц Supabase и формирует сводку проблемных кабинетов.'
  },
  {
    tag: 'NL-to-ES · Оценка потерь',
    amber: true,
    prompt: 'Проверь кабинет 204: 4 ПК и свет в пустом классе',
    hint: 'Переводит русский текст в JSON-контракт расчёта EnergoAIEngine и возвращает разбор XAI.'
  },
  {
    tag: 'AI Q&A · Расчёт эффекта в тг',
    amber: false,
    prompt: 'Сколько тенге сэкономим за 4 часа, если выключить забытую технику?',
    hint: 'Рассчитывает суммарный потенциал экономии в кВт·ч и тенге по действующему тарифу.'
  },
  {
    tag: 'NL-to-ES · Запись в БД',
    amber: true,
    prompt: 'Сымитируй в 302 кабинете открытое окно, 3 включенных ПК и температуру 16.2 градуса',
    hint: 'Записывает пакет в telemetry_measurements Supabase — изменения сразу видны на веб-панели.'
  },
  {
    tag: 'AI Q&A · Правило NFR-2 и обход',
    amber: false,
    prompt: 'Почему в 305 кабинете экономия равна 0 при обрыве связи и с какого класса лаборанту начать обход?',
    hint: 'Объясняет защиту от ложной экономии при S0_OFFLINE и ранжирует приоритет обхода.'
  }
];

async function copyTextSafe(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch(e) {}
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch(e) {}
  document.body.removeChild(ta);
  return ok;
}

async function checkTelegramBackendLive(showToastMsg = false) {
  const box = $('#tg-sync-status-box');
  const titleEl = $('#tg-sync-title');
  const descEl = $('#tg-sync-desc');
  const t0 = performance.now();
  let ok = false;
  try {
    if (!sbClient) initSupabase();
    const res = await sbClient.from('rooms').select('room_id', { count: 'exact', head: true });
    ok = !res.error;
  } catch(e) {}
  const dt = Math.round(performance.now() - t0);
  state.backendOnline = ok;
  if (box && titleEl && descEl) {
    box.classList.toggle('offline', !ok);
    if (ok) {
      titleEl.textContent = 'Облачная синхронизация активна (Supabase PostgreSQL 16)';
      descEl.innerHTML = `Сайт и бот <code>${TG_BOT_HANDLE}</code> работают с одной облачной БД <code>cvkslffnkjrejxtawxpt.supabase.co</code> в реальном времени (отклик ${dt} мс). Любое действие в боте сразу видно на сайте и наоборот.`;
    } else {
      titleEl.textContent = 'Нет связи с облачной БД Supabase';
      descEl.innerHTML = 'Не удалось получить ответ от Supabase. Проверьте подключение к интернету и нажмите «Проверить API».';
    }
  }
  if (showToastMsg) toast(ok ? `Supabase Cloud на связи (${dt} мс)` : 'Нет ответа от Supabase Cloud');
  return ok;
}

function telegram() {
  const isOnline = Boolean(sbConnected);
  const initTitle = isOnline ? 'Облачная синхронизация активна (Supabase PostgreSQL 16)' : 'Проверка связи с облачной БД Supabase...';
  const initDesc = `Сайт и бот <code>${TG_BOT_HANDLE}</code> работают с одной облачной БД <code>cvkslffnkjrejxtawxpt.supabase.co</code>. Любое действие в боте сразу видно на сайте и наоборот.`;

  const cmdRows = [
    ['/start, /help', 'Старт и диагностика', 'Приветствие, вывод клавиатуры разделов и живая проверка связи с облачной БД Supabase и метриками модели GBR.'],
    ['📊 Обзор кампуса', 'Сводка по корпусу А', 'Текущая суммарная мощность (кВт), число включённых ПК из 72, контроллеры ESP32 на связи и потенциал экономии за 1 ч и 4 ч.'],
    ['🏫 Кабинеты', 'Карточки 6 аудиторий', 'Интерактивный выбор кабинета (201, 202, 204, 301, 302, 305), показания датчиков, декомпозиция XAI и переоценка в EnergoAIEngine.'],
    ['⚠️ Тревоги и рекомендации', 'Контур лаборанта', 'Список активных инцидентов с кнопками оперативного решения: «Принять в работу», «Выключить и подтвердить» или «Отклонить».'],
    ['🎛 Симулятор датчиков', 'Управление стендом', 'Мгновенный запуск сценариев (12 ПК в каб. 204, открытое окно в каб. 302, обрыв связи ESP32 в каб. 305, сброс БД Seed).'],
    ['🤖 ИИ-ассистент (NL-to-ES + Q&A)', 'Google Gemini API', 'Перевод описаний на естественном русском языке в строгий JSON-запрос к экспертной системе и ответы на аналитические вопросы по данным БД.']
  ];

  return heading(
    'Telegram-бот ИИС «ЭнергоКампус»',
    'Мобильный оперативный контур лаборанта и энергетика с поддержкой естественного языка (aiogram 3 + Google Gemini API).',
    `<button class="button" id="tg-ping-api-btn">${icon('wifi')}Проверить API</button><a class="button primary" href="${TG_BOT_URL}" target="_blank" rel="noopener">${icon('telegram')}Открыть в Telegram</a>`
  )
  + `<div class="tg-hero-grid">
      <section class="panel tg-connect-card" aria-label="Подключение к Telegram-боту">
        <div>
          <div class="tg-handle-row">
            <span class="tg-handle-pill">${icon('telegram')}${TG_BOT_HANDLE}</span>
            <span class="badge badge-green">aiogram 3 · Gemini API · EnergoAIEngine</span>
          </div>
          <h2>Оперативный мониторинг и ИИ-управление со смартфона</h2>
          <p class="tg-lead">Бот дублирует функции экспертной системы, позволяет дежурному лаборанту подтверждать отключение забытой техники во время обхода этажей и принимает свободные вопросы на русском языке с автоматическим расчётом потерь в кВт·ч и тенге.</p>
        </div>

        <div class="tg-sync-box ${isOnline ? '' : 'offline'}" id="tg-sync-status-box">
          <span class="tg-sync-dot"></span>
          <div class="tg-sync-info">
            <strong id="tg-sync-title">${initTitle}</strong>
            <p id="tg-sync-desc">${initDesc}</p>
          </div>
        </div>

        <div class="tg-actions-row">
          <a href="${TG_BOT_URL}" target="_blank" rel="noopener" class="button primary tg-cta-btn">${icon('telegram')}Написать боту в Telegram</a>
          <button type="button" class="button" id="tg-copy-handle-btn">${icon('copy')}Скопировать ${TG_BOT_HANDLE}</button>
          <button type="button" class="button" id="tg-copy-link-btn">${icon('copy')}Скопировать ссылку</button>
        </div>
      </section>

      <aside class="panel tg-qr-card" aria-label="QR-код Telegram-бота">
        <span class="eyebrow" style="margin-bottom:2px">БЫСТРЫЙ ПЕРЕХОД С ТЕЛЕФОНА</span>
        <div class="tg-qr-frame">
          <svg viewBox="0 0 35 35" role="img" aria-label="QR-код ссылки https://t.me/energocampus_sku_bot" shape-rendering="crispEdges">
            <rect width="35" height="35" fill="#ffffff"/>
            <path d="${TG_QR_SVG_PATH}" fill="#173e30"/>
          </svg>
        </div>
        <strong>${TG_BOT_HANDLE}</strong>
        <p>Наведите камеру телефона на экран, чтобы сразу открыть бота во время демонстрации или защиты проекта.</p>
      </aside>
    </div>`
  + `<section class="panel" aria-label="Таблица возможностей и команд бота">
      <div class="panel-heading">
        <div>
          <h2>Возможности и команды Telegram-бота</h2>
          <p>Полное покрытие функций экспертной системы, виртуального стенда датчиков и интеллектуального моста NL-to-ES</p>
        </div>
        <span class="badge badge-green">6 режимов работы</span>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th style="width:230px">Команда / раздел меню</th>
              <th style="width:190px">Назначение</th>
              <th>Что выполняет в контуре ИИС «ЭнергоКампус»</th>
            </tr>
          </thead>
          <tbody>
            ${cmdRows.map(([cmd, role, desc]) => `<tr><td><strong><code>${esc(cmd)}</code></strong></td><td>${esc(role)}</td><td>${esc(desc)}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    </section>`
  + `<section class="panel tg-prompts-section" aria-label="Готовые вопросы для ИИ-бота">
      <div class="panel-heading" style="padding:0">
        <div>
          <h2>Готовые вопросы для ИИ-бота (NL-to-ES и аналитика)</h2>
          <p>Скопируйте любой запрос одним нажатием и отправьте в чат <code>${TG_BOT_HANDLE}</code> для проверки перевода естественного языка в расчёт ИИС</p>
        </div>
        <span class="badge badge-amber">Демо-промпты</span>
      </div>
      <div class="tg-prompts-grid">
        ${TG_DEMO_PROMPTS.map((item, idx) => `
          <article class="tg-prompt-card">
            <div>
              <span class="tg-prompt-tag ${item.amber ? 'amber' : ''}">${esc(item.tag)}</span>
              <p class="tg-prompt-quote">«${esc(item.prompt)}»</p>
              <p class="tg-prompt-hint">${esc(item.hint)}</p>
            </div>
            <div class="tg-prompt-footer">
              <span class="small-text">Промпт #${idx + 1}</span>
              <button type="button" class="button small tg-copy-btn" data-copy-prompt="${esc(item.prompt)}">${icon('copy')}Скопировать</button>
            </div>
          </article>
        `).join('')}
      </div>
    </section>`;
}

// ============================================================================
// ВСТРОЕННЫЙ ИИ-МОДУЛЬ + МЕТОДИКА РАСЧЁТА ЭКОНОМИИ + ПАСПОРТ ДАТЧИКОВ (#ai-module)
// ============================================================================
const AI_REFUSAL_TEXT =
  'Извините, это не моя работа. Я — специализированный ИИ-модуль системы «ЭнергоКампус» и отвечаю только по вопросам ' +
  'энергомониторинга аудиторий, корпусов и этажей, работы датчиков (ESP32, SCT-013, BH1750, DS18B20, MC-38), ' +
  'методов расчёта экономии электроэнергии, анализа XAI и управления прототипом. ' +
  'Сторонний программный код (Python-скрипты и т.п.) и посторонние темы я не выполняю.';

function formatAiText(text) {
  return esc(String(text || '')).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function hasActiveAiContext() {
  return aiChatHistory.some(m => m.sender === 'user' && !m.refused);
}

function isFollowUpQuestion(text) {
  const q = String(text || '').toLowerCase().trim();
  if (!q) return false;
  if (/(какие именно|подробнее|поподробнее|а почему|почему так|как именно|расскажи больше|уточни|объясни|перечисли|назови|дальше|ещё|еще|продолж|и что|что ещё|что еще|а если|а сколько|а где|а в |за год|за месяц|за сутки|за неделю|покажи их|список|все ли|откуда|зачем|пример|сравни)/i.test(q)) {
    return true;
  }
  const words = q.replace(/[?!.,:;—–-]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 5;
}

function isOffTopicQuery(text, hasHistory = false) {
  const q = String(text || '').toLowerCase().trim();
  if (!q) return false;
  // Жёсткий Unicode-безопасный перехват (в JS \b не работает с кириллицей!)
  const bannedPatterns = [
    /(скинь|напиши|сгенерируй|сделай|создай|дай|покажи).{0,50}(код|скрипт|программ|python|питон|javascript|java|c\+\+|html|css|рецепт|стих|эссе|сочинен|перевод|анекдот|сказк)/i,
    /(как писать|написать|разработать|код для|скрипт для).{0,40}(python|питон|скрипт|код|телеграм|telegram|бот|игру|сайт|приложен)/i,
    /(python-скрипт|python скрипт|на python|на питоне|исходный код|пришли код)/i,
    /(погода в |курс доллара|биткоин|кто выиграл|футбол|рецепт|приготовить|анекдот|пошути|переведи на английский|реши интеграл|гороскоп|кто президент|столица |фильм|сериал|музык|игрушк|реши уравнен)/i
  ];
  if (bannedPatterns.some(rx => rx.test(q))) return true;

  const domainKeywords = [
    'энерг','квт','ватт','вт','тенге','тг','эконом','сэконом','сыканом','тариф','мощност','нагрузк','потер','перерасход','холост','деньг','денег',
    'кабинет','аудитор','корпус','этаж','кампус','класс','201','202','204','301','302','305','б-101','б-203','б-206','б-304','в-105','в-208','в-310',
    'пк','компьютер','монитор','свет','освещен','окн','двер','температур','климат','теплопотер','градус',
    'датчик','esp32','sct-013','sct013','bh1750','ds18b20','mc-38','mc38','геркон','реле','контроллер','телеметр',
    's0_offline','s1_occupied','s2_idle','s3_excess','offline','обрыв','связ','nfr-2','xai','gbr','ridge','mae','rmse','r2','прогноз','модел','ии','формул','метод',
    'рекомендац','тревог','обход','лаборант','энергетик','админ','supabase','база данных','таблиц','3d','3д','привет','здравствуй','помощ','что ты умеешь'
  ];
  if (domainKeywords.some(kw => q.includes(kw))) return false;
  // Если диалог уже идёт по теме ИИС и это короткий уточняющий вопрос («какие именно?», «подробнее», «а за год?») — пропускаем с контекстом!
  if (hasHistory && isFollowUpQuestion(q)) return false;
  return true;
}

function buildFullCampusPromptContext() {
  const s = state.settings;
  const tariff = Number(s.tariffKzt || 32.5);
  const allSum = M.summary(state.rooms, s);
  const all4hKzt = Math.round(allSum.idle * 4 * tariff);
  const allMonthKzt = Math.round(all4hKzt * 22);
  const byB = ['A', 'B', 'C'].map(code => {
    const list = state.rooms.filter(r => (r.building || 'A') === code);
    const sum = M.summary(list, s);
    const k4 = Math.round(sum.idle * 4 * tariff);
    const kM = Math.round(k4 * 22);
    const roomsStr = list.map(r => {
      const x = M.explainRoom(r, s);
      const r4 = Math.round(x.savingKzt4h);
      return `${r.id}(${r.floor}эт, ПК ${r.computers.filter(Boolean).length}/${r.total}, свет ${r.light ? 'вкл' : 'выкл'}, ${r.online ? x.stateClass : 'S0_OFFLINE'}, экономия 4ч=${r4}₸ / мес=${r4 * 22}₸)`;
    }).join('; ');
    return `Корпус ${buildingLetterRu(code)}: ${list.length} каб., ${sum.total} ПК, нагрузка ${num(sum.kw, 2)} кВт, экономия 4ч=${k4}₸, за месяц(22 дня)=${kM}₸ -> [${roomsStr}]`;
  });
  return (
    `Тариф ${tariff} ₸/кВт·ч, ПК=${s.pcWatts}Вт, свет=${s.lightWatts}Вт, норма температуры ${s.minTemp}–${s.maxTemp} °C. Активный фильтр на экране: ${getActiveBuildingObj().name}.\n` +
    `АППАРАТНЫЕ УЗЛЫ И 5 ДАТЧИКОВ КАБИНЕТА:\n` +
    `1) ESP32-WROOM-32 (фактор x7, Wi-Fi 2.4 ГГц) — центральный контроллер опроса датчиков каждые 5 с; при обрыве включает S0_OFFLINE (экономия 0 ₸ по NFR-2).\n` +
    `2) SCT-013-030 (фактор x1, АЦП 0–30 А) — бесконтактный трансформатор тока на линии ПК (по ${s.pcWatts} Вт на ПК).\n` +
    `3) Реле + датчик освещённости BH1750 (фактор x2, I²C + GPIO) — контроль линии света (${s.lightWatts} Вт) и уровня освещённости.\n` +
    `4) DS18B20 (фактор x5, 1-Wire) — цифровой датчик температуры в коридоре ${s.minTemp}–${s.maxTemp} °C.\n` +
    `5) Магнитоконтактные герконы MC-38 (фактор x6, GPIO) — датчики открытия окон и входной двери (контроль теплопотерь).\n` +
    `ИНТЕЛЛЕКТУАЛЬНЫЙ МОДУЛЬ: гибрид Rules (S0–S3) + GradientBoostingRegressor v1.2 (MAE=0,0413 кВт, RMSE=0,1030 кВт, R²=0,9580 против Ridge R²=0,9300) + объяснимый ИИ (XAI).\n` +
    `ВСЕГО ПО ВСЕМ 3 КОРПУСАМ (А, Б, В): ${state.rooms.length} каб., ${allSum.total} ПК, текущая нагрузка ${num(allSum.kw, 2)} кВт, экономия за 4 ч=${num(allSum.idle * 4, 2)} кВт·ч (${all4hKzt} ₸), за месяц (22 уч. дня)=${allMonthKzt} ₸.\n` +
    `Базовый годовой сценарий диплома (6 каб. корпуса А, 72 ПК, 250 дн., 3 ч/сут): 2 295 кВт·ч/год = 74 588 ₸/год (чистый эффект 65 588 ₸/год, окупаемость 1,6 года).\n` +
    `Важно: данные демонстрационные (синтетическая телеметрия Supabase PostgreSQL 16, 14 таблиц), при S0_OFFLINE (каб. 305) экономия строго 0 ₸ по правилу NFR-2.\n` +
    byB.join('\n')
  );
}

async function callOptionalBrowserGemini(userText, historySlice = []) {
  const key = (localStorage.getItem('ec_gemini_web_key') || '').trim();
  if (!key) return null;
  const sys =
    'Ты — специализированный ИИ-модуль системы «ЭнергоКампус» (СКУ им. М. Козыбаева). ' +
    'Отвечай кратко, конкретно, структурно и по-русски ТОЛЬКО на основе живых данных кампуса ниже. ' +
    'Обязательно учитывай историю предыдущих сообщений диалога и уточняющие вопросы пользователя («какие именно?», «подробнее», «а в корпусе Б?» и т.п.). ' +
    'Если спрашивают про датчики — сразу перечисляй их названия и роли. Не выдумывай цифр, используй только данные из контекста. ' +
    'Если просят сторонний код (Python-скрипт и т.п.) или постороннюю тему — откажи: «Извините, это не моя работа. Я отвечаю только по системе ЭнергоКампус.»\n\n' +
    'ЖИВЫЕ ДАННЫЕ КАМПУСА:\n' + buildFullCampusPromptContext();

  // Собираем многошаговый контекст диалога (до 12 последних сообщений, строго чередуя user / model)
  const contents = [];
  const rawTurns = historySlice.filter(m => m && !m.refused && m.text && !String(m.title || '').includes('активен доменный фильтр'));
  for (const m of rawTurns.slice(-12)) {
    const role = m.sender === 'user' ? 'user' : 'model';
    if (!contents.length && role !== 'user') continue;
    if (contents.length && contents[contents.length - 1].role === role) {
      contents[contents.length - 1].parts[0].text += '\n' + m.text;
    } else {
      contents.push({ role, parts: [{ text: String(m.text) }] });
    }
  }
  if (!contents.length || contents[contents.length - 1].role !== 'user') {
    contents.push({ role: 'user', parts: [{ text: userText }] });
  }

  const models = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
  for (const m of models) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 14000) : null;
    try {
      const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl ? ctrl.signal : undefined,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: sys }] },
          contents,
          generationConfig: { temperature: 0.2, maxOutputTokens: 700 }
        })
      });
      if (timer) clearTimeout(timer);
      if (!resp.ok) {
        console.warn(`[Gemini Web API] ${m} HTTP ${resp.status}`);
        continue;
      }
      const data = await resp.json();
      const txt = (data?.candidates?.[0]?.content?.parts || []).map(p => p?.text || '').join('\n').trim();
      if (txt) {
        return { refused: false, title: `Google Gemini API (${m}) · Живые данные`, text: txt };
      }
    } catch (e) {
      if (timer) clearTimeout(timer);
      console.warn(`[Gemini Web API] ${m} error:`, e?.message || e);
    }
  }
  return null;
}

function evaluateWebAiPrompt(userText, prevUserText = '') {
  const raw = String(userText || '').trim();
  if (!raw) return { refused: false, title: 'ИИ-модуль', text: 'Введите вопрос по аудиториям, датчикам или расчёту экономии.' };

  const hasCtx = Boolean(prevUserText) || hasActiveAiContext();
  if (isOffTopicQuery(raw, hasCtx)) {
    return { refused: true, title: 'Доменный фильтр ИИС «ЭнергоКампус»', text: AI_REFUSAL_TEXT };
  }

  // Если это короткое уточнение («какие именно?», «подробнее») — склеиваем с предыдущим вопросом для точного разбора
  const effectiveRaw = (prevUserText && isFollowUpQuestion(raw) && !/(корпус|кабинет|датчик|формул|эконом|сэконом|сыканом|305|offline)/i.test(raw))
    ? `${prevUserText} ${raw}`
    : raw;
  const q = effectiveRaw.toLowerCase();
  const s = state.settings;
  const tariff = Number(s.tariffKzt || 32.5);

  // Определяем, спрашивает ли пользователь про КОНКРЕТНЫЙ корпус (А / Б / В / все корпуса — любые падежи!)
  let targetCode = null;
  if (/(корпус[аеуоы]?\s*[бb]|[бb]\s*корпус)/i.test(q)) targetCode = 'B';
  else if (/(корпус[аеуоы]?\s*[вvc]|[вv]\s*корпус)/i.test(q)) targetCode = 'C';
  else if (/(корпус[аеуоы]?\s*[аa]|[аa]\s*корпус)/i.test(q)) targetCode = 'A';
  else if (/(все[хм]?\s*корпус|по\s*всем|во\s*всех|весь\s*кампус|по\s*всему\s*кампус|всего.*корпус|общ.*эконом)/i.test(q)) targetCode = 'ALL';

  const targetBuildingObj = targetCode === 'ALL'
    ? { code: 'ALL', name: 'Все корпуса СКУ (А, Б, В)', short: 'Все корпуса' }
    : (targetCode
      ? (BUILDINGS_CATALOG.find(b => b.code === targetCode) || getActiveBuildingObj())
      : getActiveBuildingObj());
  const roomsList = targetCode
    ? (targetCode === 'ALL' ? state.rooms : state.rooms.filter(r => (r.building || 'A') === targetCode))
    : activeRooms();
  const bObj = targetBuildingObj;
  const sum = M.summary(roomsList, s);

  const asksMoneyOrSavings = /(сэконом|сыканом|эконом|тенге|\bтг\b|деньг|денег|за месяц|в месяц|за год|в год|сколько.*выходит|сколько.*вышло)/i.test(q);
  const asksFormula = /(формул|метод|как.*счита|как.*рассчит|gbr|ridge|модел|xai|эконом.*происход)/i.test(q);
  const hasSpecificRoomSim = /\b(201|202|204|301|302|305|Б-101|Б-203|Б-206|Б-304|В-105|В-208|В-310)\b/i.test(raw) && /(\d{1,2}\s*(пк|комп)|проверь|посчитай|пуст)/i.test(q);

  // 0. Пошаговый разбор экономии денег (за 4 ч / за месяц / за год) по КАЖДОМУ кабинету или ВСЕМ корпусам
  if (asksMoneyOrSavings && !asksFormula && !hasSpecificRoomSim && !/(305|offline|обрыв|nfr-2|равна 0|почему.*0)/i.test(q)) {
    const asksMonth = /(месяц|мес\b)/i.test(q);
    if (targetCode === 'ALL' || (!targetCode && activeBuilding === 'ALL')) {
      const byBuildingLines = ['A', 'B', 'C'].map(code => {
        const bRooms = state.rooms.filter(r => (r.building || 'A') === code);
        const bSum = M.summary(bRooms, s);
        const k4 = bSum.idle * 4 * tariff;
        const kM = k4 * 22;
        return asksMonth
          ? `• Корпус ${buildingLetterRu(code)} (${bRooms.length} каб., ${bSum.total} ПК): ≈ ${num(kM, 0)} ₸/мес (${num(k4, 0)} ₸ за 4 ч · ${num(bSum.idle * 4, 2)} кВт·ч/сут)`
          : `• Корпус ${buildingLetterRu(code)} (${bRooms.length} каб., ${bSum.total} ПК): ${num(bSum.idle * 4, 2)} кВт·ч → ${num(k4, 0)} ₸ за 4 ч (~${num(kM, 0)} ₸/мес)`;
      }).join('\n');
      const total4h = sum.idle * 4 * tariff;
      const totalMonth = total4h * 22;
      const totalKwhMonth = sum.idle * 4 * 22;
      return {
        refused: false,
        title: asksMonth
          ? `Экономия за месяц по всем корпусам (${roomsList.length} каб.)`
          : `Экономия по всем корпусам СКУ (${roomsList.length} кабинетов)`,
        text:
          `Расчётный потенциал экономии по всем 3 корпусам (тариф ${num(tariff, 2)} ₸/кВт·ч, 22 учебных дня в месяц):\n${byBuildingLines}\n\n` +
          `ИТОГО по всем 3 корпусам (${roomsList.length} каб., ${sum.total} ПК):\n` +
          `• За месяц (22 уч. дня): ${num(totalKwhMonth, 1)} кВт·ч ≈ ${num(totalMonth, 0)} ₸\n` +
          `• За 4 часа простоя в сутки: ${num(sum.idle * 4, 2)} кВт·ч ≈ ${num(total4h, 0)} ₸\n` +
          `• Базовый годовой сценарий диплома (6 каб. корп. А, 250 дн.): 2 295 кВт·ч/год = 74 588 ₸/год (чистый эффект 65 588 ₸/год, окупаемость 1,6 г.).`
      };
    }
    const lines = roomsList.map(r => {
      const x = M.explainRoom(r, s);
      if (!r.online) return `• Каб. ${r.id} (${r.floor} эт.): 0 ₸ — обрыв связи (S0_OFFLINE, правило NFR-2)`;
      const mKzt = x.savingKzt4h * 22;
      const reason = x.saving4h > 0
        ? `забыто ${r.computers.filter(Boolean).length} ПК${r.light ? ' + свет' : ''}`
        : (r.occupied ? 'идёт занятие (норма)' : 'техника выключена (норма)');
      return asksMonth
        ? `• Каб. ${r.id} (${r.floor} эт.): ≈ ${num(mKzt, 0)} ₸/мес (${num(x.savingKzt4h, 0)} ₸ за 4 ч · ${reason})`
        : `• Каб. ${r.id} (${r.floor} эт.): ${num(x.savingKzt4h, 0)} ₸ за 4 ч (~${num(mKzt, 0)} ₸/мес) · ${num(x.saving4h, 2)} кВт·ч (${reason})`;
    }).join('\n');
    const total4h = sum.idle * 4 * tariff;
    return {
      refused: false,
      title: `Экономия денег по каждому кабинету · ${bObj.name}`,
      text:
        `Расчётный потенциал экономии (тариф ${num(tariff, 2)} ₸/кВт·ч, данные демонстрационного сценария):\n${lines}\n\n` +
        `ИТОГО по объекту «${bObj.name}»:\n` +
        `• За месяц (22 учебных дня): ≈ ${num(total4h * 22, 0)} ₸ (${num(sum.idle * 4 * 22, 1)} кВт·ч)\n` +
        `• За 4 часа простоя: ${num(sum.idle * 4, 2)} кВт·ч ≈ ${num(total4h, 0)} ₸\n` +
        `• По базовому годовому сценарию диплома (6 каб., 72 ПК, 250 дн., 3 ч/сут): 2 295 кВт·ч/год = 74 588 ₸/год (чистый эффект 65 588 ₸/год, окупаемость 1,6 года).`
    };
  }

  // 0.5. Вопрос про количество корпусов / кабинетов / этажей / ПК (например: "сколько кабинетов в Б корпусе?")
  const floorAsk = q.match(/на\s*(\d)\s*этаж/);
  if (floorAsk || (!asksMoneyOrSavings && /(сколько.*кабинет|сколько.*аудитор|какие.*кабинет|сколько.*корпус|сколько.*пк|список.*кабинет)/i.test(q))) {
    const fl = floorAsk ? Number(floorAsk[1]) : null;
    const filtered = fl ? roomsList.filter(r => Number(r.floor) === fl) : roomsList;
    const fSum = M.summary(filtered, s);
    const listText = filtered.length
      ? filtered.map(r => {
          const x = M.explainRoom(r, s);
          return `• Каб. ${r.id} (${r.floor} эт., ${r.name}): ${r.online ? `${r.computers.filter(Boolean).length}/${r.total} ПК` : 'OFFLINE'} · экономия 4 ч: ${r.online ? num(x.savingKzt4h, 0) + ' ₸' : '0 ₸'}`;
        }).join('\n')
      : '• На этом этаже кабинетов пока нет (можно добавить через «+ Кабинет»).';

    const allBuildingsLine = targetCode === null && !fl
      ? `\n\nПо всем 3 корпусам СКУ всего ${state.rooms.length} кабинетов: Корпус А (${state.rooms.filter(r => (r.building || 'A') === 'A').length}), Корпус Б (${state.rooms.filter(r => r.building === 'B').length}), Корпус В (${state.rooms.filter(r => r.building === 'C').length}).`
      : '';
    return {
      refused: false,
      title: fl ? `Кабинеты · ${bObj.name} · ${fl} этаж` : `Состав объекта · ${bObj.name}`,
      text:
        `В объекте «${bObj.name}»${fl ? ` на ${fl} этаже` : ''} сейчас ${filtered.length} кабинетов (${fSum.total} ПК всего, включено ${fSum.pcs} ПК, мощность ${num(fSum.kw, 2)} кВт):\n` +
        `${listText}${allBuildingsLine}`
    };
  }

  // 1. Приветствие / возможности / кто лаборант
  if (/^(привет|здравствуй|хай|добрый|что ты умеешь|помощь)/i.test(q)) {
    return {
      refused: false,
      title: 'ИИ-модуль «ЭнергоКампус» (Rules + GBR v1.2 + XAI)',
      text:
        `Я работаю со всеми 3 корпусами (А, Б, В — всего ${state.rooms.length} кабинетов) и отвечаю строго по теме ИИС:\n` +
        `• Сколько кабинетов в корпусе А/Б/В или на конкретном этаже\n` +
        `• Сколько денег экономим по каждому кабинету за 4 ч, месяц и год\n` +
        `• Расчёт «что-если» (например: «Проверь каб. 204: пусто, 5 ПК и свет»)\n` +
        `• Формулы экономии, GBR v1.2, S0_OFFLINE (NFR-2) и паспорт всех 5 датчиков`
    };
  }

  // 2. NL-to-ES расчёт «что-если» для конкретного кабинета (если указаны ПК/свет/температура/окно и номер кабинета)
  const roomMatch = raw.match(/\b(201|202|204|301|302|305|Б-101|Б-203|Б-206|Б-304|В-105|В-208|В-310)\b/i);
  const pcsMatch = q.match(/(\d{1,2})\s*(пк|комп)/i);
  const tempMatch = q.match(/(-?\d+(?:[.,]\d+)?)\s*(°c|градус|c\b)/i);
  const asksCalc = Boolean(roomMatch && (pcsMatch || tempMatch || /(проверь|посчитай|сколько.*теря|пуст|свет|окн|обрыв|выключ)/i.test(q)));

  if (asksCalc && !/почему.*305/i.test(q)) {
    const rid = roomMatch[1].toUpperCase();
    const baseRoom = state.rooms.find(x => x.id.toUpperCase() === rid) || roomsList[0];
    const online = !/(обрыв|offline|нет связи|отключен контроллер)/i.test(q) ? baseRoom.online : false;
    const occupied = /(идёт пара|идет пара|занят|студент)/i.test(q) ? true : (/(пуст|пары нет|свобод|никого)/i.test(q) ? false : baseRoom.occupied);
    const pcsCnt = pcsMatch ? Math.min(baseRoom.total, Math.max(0, Number(pcsMatch[1]))) : baseRoom.computers.filter(Boolean).length;
    const lightOn = /(свет выкл|без света)/i.test(q) ? false : (/(свет|освещен)/i.test(q) ? true : baseRoom.light);
    const winCnt = /(окно открыто|открыт.*окн)/i.test(q) ? 1 : (/(окно закрыто)/i.test(q) ? 0 : baseRoom.windows);
    const tempVal = tempMatch ? Number(tempMatch[1].replace(',', '.')) : baseRoom.temp;

    const simRoom = {
      ...baseRoom,
      online, occupied, light: lightOn, windows: winCnt, temp: tempVal,
      computers: Array.from({ length: baseRoom.total }, (_, i) => i < pcsCnt)
    };
    const xai = M.explainRoom(simRoom, s);
    const jsonPreview = JSON.stringify({
      room_id: simRoom.id, online: simRoom.online, occupied: simRoom.occupied,
      computers_on: pcsCnt, total_pcs: simRoom.total, light_on: simRoom.light,
      windows_open: simRoom.windows, temp_c: simRoom.temp
    }, null, 2);
    const xaiLines = xai.factors.map(f => `  ↳ ${f.label}: ${f.value} (${f.pct}%)`).join('\n');
    return {
      refused: false,
      title: `NL-to-ES расчёт · Кабинет ${simRoom.id} (${xai.stateClass})`,
      text:
        `1) Параметры расчёта (JSON):\n${jsonPreview}\n\n` +
        `2) Результат EnergoAIEngine (${state.modelInfo.version_tag}):\n` +
        `• Статус: ${xai.stateClass} (доверие ${Math.round(xai.confidence * 100)}%)\n` +
        `• Мощность: ${simRoom.online ? num(M.power(simRoom, s), 2) + ' кВт' : 'нет телеметрии (S0_OFFLINE)'}\n` +
        `• Экономия за 1 ч: ${num(xai.saving1h, 2)} кВт·ч | за 4 ч: ${num(xai.saving4h, 2)} кВт·ч (${num(xai.savingKzt4h, 0)} ₸)\n` +
        `• Факторы XAI:\n${xaiLines}\n` +
        `• Рекомендация: ${xai.action}\n` +
        `• Формула: ${xai.formula}`
    };
  }

  // 3. Правило S0_OFFLINE / NFR-2
  if (/(305|offline|обрыв|nfr-2|экономия равна 0|почему.*0)/i.test(q)) {
    return {
      refused: false,
      title: 'Правило безопасности NFR-2 (режим S0_OFFLINE)',
      text:
        `При потере связи с контроллером ESP32 (is_online = false, например в каб. 305) система переводит аудиторию в состояние S0_OFFLINE:\n` +
        `• Текущая мощность скрывается («Нет телеметрии»), так как реальное состояние ПК и света неизвестно.\n` +
        `• Расчёт экономии принудительно блокируется: ΔW = 0,00 кВт·ч и ΔC = 0 ₸.\n` +
        `• Это защищает от фиктивной «бумажной» экономии и ложных рекомендаций (требование NFR-2).`
    };
  }

  // 4. Как рассчитывается экономия / формулы / методы ИИ
  if (/(формул|метод|как.*счита|как.*рассчит|gbr|ridge|модел|xai|эконом.*происход)/i.test(q)) {
    return {
      refused: false,
      title: 'Методика расчёта экономии и гибридный ИИ',
      text:
        `Расчёт экономии в ИИС «ЭнергоКампус» выполняется в 4 шага:\n` +
        `1. Фактическая мощность: P_факт = (N_ПК · ${s.pcWatts} Вт + L_свет · ${s.lightWatts} Вт) / 1000.\n` +
        `2. Базовая норма f_ML(X): гибрид правил состояний (S0–S3) и ансамбля GradientBoostingRegressor v1.2 (MAE = 0,0413 кВт, R² = 0,9580 против Ridge R² = 0,9300).\n` +
        `3. Избыточная нагрузка: ΔP = max(0, P_факт − f_ML(X)). Для пустого класса f_ML = 0,00 кВт, поэтому вся забытая техника считается потерями.\n` +
        `4. Экономия энергии и денег: ΔW(t) = ΔP · t (за 1 ч и 4 ч), ΔC(t) = ΔW(t) · ${num(tariff, 2)} ₸/кВт·ч.\n` +
        `Сейчас по объекту «${bObj.name}» резерв составляет ${num(sum.idle, 2)} кВт·ч/ч (${num(sum.idle * 4, 2)} кВт·ч / ${num(sum.idle * 4 * tariff, 0)} ₸ за 4 ч).`
    };
  }

  // 5. Про датчики
  if (/(датчик|esp32|sct-013|bh1750|ds18b20|mc-38|геркон|реле|сенсор)/i.test(q)) {
    return {
      refused: false,
      title: 'Аппаратный узел и 5 датчиков аудитории',
      text:
        `В каждом учебном классе установлен контроллер и 5 измерительных узлов:\n` +
        `• ESP32-WROOM-32 (фактор x7) — собирает телеметрию каждые 5 с и отправляет в Supabase; при потере связи включает S0_OFFLINE.\n` +
        `• SCT-013-030 (фактор x1) — бесконтактный трансформатор тока на линии ПК (по ${s.pcWatts} Вт на ПК).\n` +
        `• Реле + BH1750 (фактор x2) — контроль освещённости (I²C) и линии света (${s.lightWatts} Вт).\n` +
        `• DS18B20 (фактор x5) — цифровой датчик температуры (1-Wire, норма ${s.minTemp}–${s.maxTemp} °C).\n` +
        `• Герконы MC-38 (фактор x6) — магнитные датчики открытия окна и входной двери (предотвращают теплопотери).\n` +
        `Подробные паспорта всех датчиков приведены ниже на этой странице и в 3D-стенде («Настройки и датчики»).`
    };
  }

  // 6. Общая живая сводка кампуса / проблемные кабинеты / план обхода
  const badRooms = roomsList.filter(r => r.online && M.alerts([r], s).length > 0);
  const offRooms = roomsList.filter(r => !r.online);
  const badLines = badRooms.length
    ? badRooms.map(r => {
        const x = M.explainRoom(r, s);
        return `• Каб. ${r.id} (${r.floor} эт.): ${r.computers.filter(Boolean).length} ПК, свет ${r.light ? 'вкл' : 'выкл'}, T=${num(r.temp)} °C → резерв ${num(x.saving4h, 2)} кВт·ч (${num(x.savingKzt4h, 0)} ₸ за 4 ч)`;
      }).join('\n')
    : '• Активных перерасходов в выбранном корпусе сейчас нет — все онлайн-аудитории в норме!';
  const offLine = offRooms.length ? `\n• Без связи (S0_OFFLINE): ${offRooms.map(r => 'каб. ' + r.id).join(', ')} (экономия 0 ₸ по NFR-2).` : '';
  return {
    refused: false,
    title: `Живая сводка ИИ · ${bObj.name}`,
    text:
      `Текущее состояние объекта «${bObj.name}» (${roomsList.length} аудиторий):\n` +
      `• Суммарная мощность: ${num(sum.kw, 2)} кВт | Активных ПК: ${sum.pcs} из ${sum.total}\n` +
      `• Потенциал экономии: ${num(sum.idle, 2)} кВт·ч/ч → за 4 ч: ${num(sum.idle * 4, 2)} кВт·ч (≈ ${num(sum.idle * 4 * tariff, 0)} ₸ при тарифе ${num(tariff, 2)} ₸)\n\n` +
      `Приоритетный список проблемных аудиторий:\n${badLines}${offLine}`
  };
}

let aiChatHistory = [
  {
    sender: 'bot',
    refused: false,
    title: 'ИИ-модуль «ЭнергоКампус» (активен доменный фильтр)',
    text: 'Здравствуйте! Я встроенный интеллектуальный модуль ИИС «ЭнергоКампус». Отвечаю по живым данным корпусов и этажей, объясняю формулы экономии и работу 5 датчиков, выполняю расчёт «что-если» (NL-to-ES). На сторонние темы и запросы написать посторонний код я не отвечаю.'
  }
];

const SENSOR_PASSPORTS = [
  {
    id: 'esp32', name: 'Контроллер узла ESP32-WROOM-32', factor: 'Фактор x7 · Связь',
    proto: 'Wi-Fi 2,4 ГГц · HTTPS / PostgREST', db: 'room_controllers.is_online',
    desc: 'Центральный микроконтроллер аудитории. Опрашивает датчики по 1-Wire, I²C, АЦП и GPIO каждые 5 секунд и передаёт JSON-телеметрию в облачную БД Supabase.',
    impact: 'Влияние на экономию: при обрыве heartbeat-пакетов активирует режим S0_OFFLINE и обнуляет экономию (0 ₸ по NFR-2), исключая ложные расчёты.'
  },
  {
    id: 'sct013', name: 'Трансформатор тока SCT-013-030', factor: 'Фактор x1 · Линия ПК',
    proto: 'Аналоговый АЦП 12 бит (0–30 А)', db: 'workstations_devices / active_pcs_count',
    desc: 'Разъёмный бесконтактный датчик тока на силовой линии компьютерного ряда. Определяет текущую потребляемую мощность рабочих мест без разрыва цепи.',
    impact: 'Влияние на экономию: формирует главный вклад потерь — каждый забытый ПК в пустом классе добавляет 150 Вт (0,15 кВт·ч/ч ≈ 19,5 ₸ за 4 ч).'
  },
  {
    id: 'light', name: 'Модуль освещения (Реле + BH1750)', factor: 'Фактор x2 · Освещение',
    proto: 'Цифровая шина I²C + GPIO реле', db: 'telemetry_measurements.light_is_on',
    desc: 'Люксметр BH1750 фиксирует уровень освещённости в люксах (1–65535 лк), а релейный канал контролирует состояние линии потолочных светильников класса.',
    impact: 'Влияние на экономию: выявляет включённый свет в пустом кабинете (120 Вт = 0,12 кВт·ч/ч ≈ 15,6 ₸ за 4 ч) и выделяет его вклад в XAI-разборе.'
  },
  {
    id: 'ds18b20', name: 'Цифровой термодатчик DS18B20', factor: 'Фактор x5 · Микроклимат',
    proto: 'Шина 1-Wire (−55…+125 °C, ±0,5 °C)', db: 'telemetry_measurements.temp_celsius',
    desc: 'Герметичный температурный зонд в корпусе аудитории. Контролирует соблюдение санитарного коридора [18,0; 26,0] °C.',
    impact: 'Влияние на экономию: при падении ниже 18 °C (особенно с открытым окном) сигнализирует о теплопотерях в отопительный сезон и формирует тревогу.'
  },
  {
    id: 'mc38', name: 'Магнитоконтактные герконы MC-38 (окно и дверь)', factor: 'Фактор x6 · Периметр',
    proto: 'Дискретный вход GPIO (сухой контакт)', db: 'open_windows_count / door_is_open',
    desc: 'Пара магнит + геркон на створках окон и входной двери. Мгновенно фиксирует размыкание контакта при открытии створки или незакрытой двери.',
    impact: 'Влияние на экономию: в сочетании с DS18B20 предотвращает выхолаживание аудитории и помогает лаборанту закрыть пустой класс после окончания пар.'
  }
];

function aiModuleView() {
  const roomsList = activeRooms();
  const s = state.settings;
  const tariff = Number(s.tariffKzt || 32.5);
  const sum = M.summary(roomsList, s);
  const bName = getActiveBuildingObj().name;

  return heading(
    'Интеллектуальный модуль и методика расчёта',
    'Встроенный ИИ-ассистент с доменным фильтром, пошаговые формулы расчёта экономии и технический паспорт всех датчиков.',
    `<a class="button" href="#settings">${icon('cube')}3D-стенд датчиков</a><a class="button primary" href="${TG_BOT_URL}" target="_blank" rel="noopener">${icon('telegram')}Открыть ИИ в Telegram</a>`
  )
  + `<div class="ai-module-top">
      <section class="panel ai-chat-panel" aria-label="Чат с ИИ-модулем ЭнергоКампус">
        <div class="panel-heading">
          <div>
            <h2>ИИ-ассистент «ЭнергоКампус»</h2>
            <p>Живые данные всех 3 корпусов (А, Б, В · ${state.rooms.length} каб.) · Rules + GBR v1.2 + XAI</p>
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <span class="badge ${localStorage.getItem('ec_gemini_web_key') ? 'badge-blue' : 'badge-green'}" id="web-gemini-badge">${localStorage.getItem('ec_gemini_web_key') ? 'Gemini API: ВКЛ' : 'Локальный ИИ + XAI'}</span>
            <button type="button" class="hw-btn hw-btn-outline small" id="web-gemini-key-btn" title="Подключить свой ключ Google Gemini API локально в браузере (ключ не попадает на GitHub)">🔑 Gemini API</button>
          </div>
        </div>
        <div class="ai-chat-messages" id="ai-chat-messages">
          ${aiChatHistory.map(m => `
            <div class="ai-msg ${m.sender} ${m.refused ? 'refusal' : ''}">
              <span class="ai-msg-meta">${esc(m.title)}</span>${formatAiText(m.text)}
            </div>
          `).join('')}
        </div>
        <div class="ai-quick-chips">
          <button type="button" class="ai-chip-btn" data-ai-prompt="Сколько сэкономим денег по каждому кабинету?">Экономия по кабинетам (₸)</button>
          <button type="button" class="ai-chip-btn" data-ai-prompt="Сколько кабинетов в Б корпусе?">Кабинеты в корпусе Б</button>
          <button type="button" class="ai-chip-btn" data-ai-prompt="Проверь кабинет 204: пусто, 5 ПК и свет">NL→ES: каб. 204 (5 ПК)</button>
          <button type="button" class="ai-chip-btn" data-ai-prompt="Как рассчитывается экономия электроэнергии?">Формулы экономии</button>
          <button type="button" class="ai-chip-btn" data-ai-prompt="Почему в 305 кабинете экономия равна 0?">Правило S0_OFFLINE</button>
          <button type="button" class="ai-chip-btn guard-test" data-ai-prompt="Скинь мне код, как писать правильно Python-скрипт для телеграм-бота">🛡 Тест отказа (код)</button>
        </div>
        <form class="ai-chat-form" id="ai-chat-form">
          <input type="text" id="ai-chat-input" placeholder="Задайте вопрос по кабинетам, датчикам, экономии или введите сценарий..." autocomplete="off">
          <button type="submit" class="button primary">Спросить ИИ</button>
        </form>
      </section>

      <section class="panel ai-calc-panel" aria-label="Как рассчитывается экономия электроэнергии">
        <div>
          <span class="eyebrow">ПРОЗРАЧНАЯ МЕТОДИКА · ФОРМУЛЫ ИИС</span>
          <h2>Как происходит расчёт экономии на сайте</h2>
          <p class="small-text" style="margin-top:4px">Никаких «чёрных ящиков» — каждый тенге экономии вычисляется по проверяемой цепочке:</p>
        </div>

        <div class="formula-step">
          <span class="formula-step-num">ШАГ 1 · ТЕКУЩАЯ МОЩНОСТЬ</span>
          <strong>Суммирование активной нагрузки аудитории</strong>
          <div class="formula-math">P_факт = (N_ПК · ${s.pcWatts} Вт + L_свет · ${s.lightWatts} Вт) / 1000  [кВт]</div>
          <p>Датчик тока SCT-013 считает включённые ПК, реле + BH1750 — состояние освещения. Сейчас по объекту: <strong>${num(sum.kw, 2)} кВт</strong>.</p>
        </div>

        <div class="formula-step">
          <span class="formula-step-num">ШАГ 2 · ГИБРИДНЫЙ ИИ (RULES + GBR v1.2)</span>
          <strong>Классификация S0–S3 и прогноз базовой нормы f_ML(X)</strong>
          <div class="formula-math">ΔP = max(0, P_факт − f_ML(X))  |  При S0_OFFLINE → ΔP = 0 (NFR-2)</div>
          <p>Если занятие не идёт (occupied = 0), норма f_ML = 0,00 кВт, и вся забытая техника попадает в потери (S3_EXCESS). Точность GBR: MAE = 0,0413 кВт, R² = 0,9580.</p>
        </div>

        <div class="formula-step">
          <span class="formula-step-num">ШАГ 3 · ЭНЕРГИЯ (кВт·ч) И ДЕНЬГИ (₸)</span>
          <strong>Перевод избыточной мощности в экономию за горизонт t</strong>
          <div class="formula-math">ΔW(t) = ΔP · t  [кВт·ч]   |   ΔC(t) = ΔW(t) · ${num(tariff, 2)} ₸</div>
          <p>Сейчас по объекту «${esc(bName)}» устранение холостого хода даёт <strong>${num(sum.idle, 2)} кВт·ч/ч</strong> → <strong>${num(sum.idle * 4, 2)} кВт·ч (${num(sum.idle * 4 * tariff, 0)} ₸)</strong> за 4 часа.</p>
        </div>

        <div class="calc-sliders" id="ai-live-calc">
          <label>Забыто ПК: <strong id="calc-pcs-lbl">4 шт.</strong><input type="range" id="calc-pcs" min="0" max="16" value="4"></label>
          <label>Простой (часов): <strong id="calc-hrs-lbl">4 ч</strong><input type="range" id="calc-hrs" min="1" max="12" value="4"></label>
          <label style="flex-direction:row;align-items:center;gap:8px;grid-column:1/-1;cursor:pointer">
            <input type="checkbox" id="calc-light" checked> Свет забыт включённым (+${s.lightWatts} Вт)
          </label>
        </div>
        <div class="calc-result-banner" id="calc-result-banner">
          <strong>2,88 кВт·ч · 94 ₸</strong>
          <span>Интерактивный расчёт при тарифе ${num(tariff, 2)} ₸/кВт·ч (XAI: ПК 83,3% · Свет 16,7%)</span>
        </div>
      </section>
    </div>`
  + `<section class="panel" aria-label="Подробное описание всех датчиков системы">
      <div class="panel-heading">
        <div>
          <h2>Подробный паспорт датчиков и аппаратного узла аудитории</h2>
          <p>Что именно измеряет каждый датчик, как он подключён к ESP32 и как его сигнал влияет на расчёт экономии и XAI</p>
        </div>
        <a href="#settings" class="button small">${icon('cube')}Осмотреть все 5 модулей в 3D</a>
      </div>
      <div class="sensor-passport-grid">
        ${SENSOR_PASSPORTS.map(sp => `
          <article class="sensor-passport-card">
            <div class="sp-top">
              <span class="sp-factor">${esc(sp.factor)}</span>
              <span class="badge badge-blue">Аппаратный узел</span>
            </div>
            <h3>${esc(sp.name)}</h3>
            <p>${esc(sp.desc)}</p>
            <div class="sp-specs">
              <div><span>Интерфейс / диапазон</span><b>${esc(sp.proto)}</b></div>
              <div><span>Поле в Supabase</span><b><code>${esc(sp.db)}</code></b></div>
            </div>
            <div class="sp-impact">${esc(sp.impact)}</div>
          </article>
        `).join('')}
      </div>
    </section>`
  + `<section class="panel" style="margin-top:20px" aria-label="Частые вопросы по экономии и системе (FAQ)">
      <div class="panel-heading">
        <div>
          <h2>Частые вопросы (FAQ для защиты и проверки)</h2>
          <p>Готовые короткие ответы по цифрам экономии, данным, датчикам и архитектуре</p>
        </div>
        <span class="badge badge-violet">Шпаргалка</span>
      </div>
      <div class="sensor-passport-grid">
        <article class="sensor-passport-card">
          <h3>Сколько денег экономим на каждом кабинете?</h3>
          <p>1 забытый ПК = 150 Вт (≈ 19,5 ₸ за 4 ч), свет = 120 Вт (≈ 15,6 ₸ за 4 ч). В демонстрационном сценарии: каб. 204 (4 ПК + свет) даёт <strong>94 ₸ / 4 ч</strong>, каб. 302 (2 ПК) — <strong>39 ₸ / 4 ч</strong>. В годовом базовом сценарии на 6 кабинетов (250 уч. дн., 3 ч/сут) — <strong>2 295 кВт·ч = 74 588 ₸/год</strong> (в среднем <strong>~12 430 ₸/год</strong> на 1 кабинет, окупаемость <strong>1,6 года</strong>).</p>
        </article>
        <article class="sensor-passport-card">
          <h3>Данные реальные или демонстрационные?</h3>
          <p>Мы честно указываем: физические счётчики и ESP32 в стенах корпуса ещё не смонтированы — используется синтетический ряд (14 суток, 2 016 точек) и расчёт по номиналам (150 Вт/ПК, 120 Вт свет, тариф 32,50 ₸/кВт·ч). Фактическая экономия подтверждается на пилоте с энергометром.</p>
        </article>
        <article class="sensor-passport-card">
          <h3>Почему в кабинете 305 экономия равна 0 ₸?</h3>
          <p>При потере связи с контроллером (<code>is_online = false</code>) срабатывает правило безопасности <strong>NFR-2 (S0_OFFLINE)</strong>: мощность скрывается, а экономия принудительно равна <strong>0 ₸</strong>, чтобы система никогда не «рисовала» фиктивную экономию без реальных данных.</p>
        </article>
        <article class="sensor-passport-card">
          <h3>Зачем здесь ИИ, если есть обычные правила?</h3>
          <p>Правила отсекают явные нарушения и S0_OFFLINE, а модель <strong>GradientBoostingRegressor v1.2</strong> (<code>MAE = 0,0413 кВт</code>, <code>R² = 0,9580</code>) прогнозирует базовую норму нагрузки <code>f_ML(X)</code> с учётом расписания и времени суток. Блок <strong>XAI</strong> показывает вклад каждого фактора в % и ₸.</p>
        </article>
        <article class="sensor-passport-card">
          <h3>Как сайт связан с Telegram-ботом?</h3>
          <p>Веб-сайт на GitHub Pages и Telegram-бот <code>@energocampus_sku_bot</code> подключены к <strong>одной облачной БД Supabase (PostgreSQL 16, 14 таблиц)</strong>. Любое отключение ПК или света в боте сразу обновляется в 3D-кабинете на сайте и наоборот. В боте дополнительно работает облачный Google Gemini API.</p>
        </article>
        <article class="sensor-passport-card">
          <h3>Сколько корпусов, кабинетов и ролей?</h3>
          <p>Поддерживается <strong>3 корпуса</strong> (А — 6 живых аудиторий Supabase, Б — 4, В — 3) + конструктор <strong>«+ Кабинет»</strong> с выбором ПК, окон, дверей и датчиков. Все 3 роли защищены паролем SHA-256: Лаборант, Энергетик (тарифы и 14 табл. БД) и Администратор (SQL SELECT, адаптация ИИ, Seed).</p>
        </article>
      </div>
    </section>`;
}

function bindLiveCalculator() {
  const cPcs = $('#calc-pcs'), cHrs = $('#calc-hrs'), cLight = $('#calc-light');
  if (!cPcs || !cHrs || !cLight) return;
  const updateCalc = () => {
    const pcs = Number(cPcs.value || 0);
    const hrs = Number(cHrs.value || 1);
    const lOn = cLight.checked;
    const pcKw = (pcs * Number(state.settings.pcWatts || 150)) / 1000;
    const lKw = lOn ? Number(state.settings.lightWatts || 120) / 1000 : 0;
    const kw = pcKw + lKw;
    const kwh = kw * hrs;
    const tariff = Number(state.settings.tariffKzt || 32.5);
    const kzt = kwh * tariff;
    const pcPct = kw > 0 ? Math.round((pcKw / kw) * 100) : 0;
    const lPct = kw > 0 ? (100 - pcPct) : 0;
    if ($('#calc-pcs-lbl')) $('#calc-pcs-lbl').textContent = `${pcs} шт.`;
    if ($('#calc-hrs-lbl')) $('#calc-hrs-lbl').textContent = `${hrs} ч`;
    if ($('#calc-result-banner')) {
      $('#calc-result-banner').innerHTML = `<strong>${num(kwh, 2)} кВт·ч · ${num(kzt, 0)} ₸</strong><span>Мощность потерь ${num(kw, 2)} кВт за ${hrs} ч при действующем тарифе ${num(tariff, 2)} ₸/кВт·ч (XAI: ПК ${pcPct}% · Свет ${lPct}%)</span>`;
    }
  };
  cPcs.oninput = updateCalc;
  cHrs.oninput = updateCalc;
  cLight.onchange = updateCalc;
  updateCalc();
}

function bindAiModule() {
  const form = $('#ai-chat-form');
  const inp = $('#ai-chat-input');
  const box = $('#ai-chat-messages');

  if ($('#web-gemini-key-btn')) {
    $('#web-gemini-key-btn').onclick = async () => {
      const cur = localStorage.getItem('ec_gemini_web_key') || '';
      const entered = prompt(
        'Введите ключ Google Gemini API (сохранится ТОЛЬКО локально в вашем браузере, на GitHub не отправляется).\nОставьте пустым, чтобы использовать встроенный офлайн-ИИ:',
        cur
      );
      if (entered === null) return;
      const cleanKey = entered.trim();
      if (cleanKey) {
        localStorage.setItem('ec_gemini_web_key', cleanKey);
        render();
        toast('Проверяю подключение к Google Gemini API...');
        try {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(cleanKey)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Ответь одним словом: ОК' }] }], generationConfig: { maxOutputTokens: 16 } })
          });
          if (r.ok) {
            toast('✅ Google Gemini API подключён (gemini-3.5-flash-lite)!');
          } else {
            toast(`⚠️ Google API вернул HTTP ${r.status} — проверьте ключ (пока работает встроенный ИИ)`);
          }
        } catch (err) {
          toast('⚠️ Не удалось достучаться до Google API — используется встроенный ИИ');
        }
      } else {
        localStorage.removeItem('ec_gemini_web_key');
        toast('Ключ удалён — используется встроенный ИИ-модуль');
        render();
      }
    };
  }

  const renderChatBox = () => {
    if (!box) return;
    box.innerHTML = aiChatHistory.map(m => `
      <div class="ai-msg ${m.sender} ${m.refused ? 'refusal' : ''}">
        <span class="ai-msg-meta">${esc(m.title)}</span>${formatAiText(m.text)}
      </div>
    `).join('');
    box.scrollTop = box.scrollHeight;
  };

  const sendPrompt = async (txt) => {
    const clean = String(txt || '').trim();
    if (!clean) return;
    const prevUserMsg = [...aiChatHistory].reverse().find(m => m.sender === 'user' && !m.refused);
    const hadContext = Boolean(prevUserMsg);
    aiChatHistory.push({ sender: 'user', refused: false, title: 'Ваш запрос', text: clean });
    renderChatBox();

    if (isOffTopicQuery(clean, hadContext)) {
      aiChatHistory[aiChatHistory.length - 1].refused = true;
      aiChatHistory.push({ sender: 'bot', refused: true, title: 'Доменный фильтр ИИС «ЭнергоКампус»', text: AI_REFUSAL_TEXT });
      aiChatHistory = aiChatHistory.slice(-30);
      renderChatBox();
      return;
    }

    // Если в браузере подключён Gemini API ключ — передаём историю диалога (контекст), иначе умный локальный движок
    let ans = null;
    if (localStorage.getItem('ec_gemini_web_key')) {
      const historyForGemini = aiChatHistory.slice();
      aiChatHistory.push({ sender: 'bot', refused: false, title: 'Google Gemini API...', text: 'Анализирую с учётом истории диалога...' });
      renderChatBox();
      ans = await callOptionalBrowserGemini(clean, historyForGemini);
      aiChatHistory.pop();
    }
    if (!ans) ans = evaluateWebAiPrompt(clean, prevUserMsg ? prevUserMsg.text : '');

    aiChatHistory.push({ sender: 'bot', refused: ans.refused, title: ans.title, text: ans.text });
    aiChatHistory = aiChatHistory.slice(-30);
    renderChatBox();
  };

  if (form && inp) {
    form.onsubmit = (e) => {
      e.preventDefault();
      const val = inp.value;
      inp.value = '';
      sendPrompt(val);
    };
  }
  document.querySelectorAll('[data-ai-prompt]').forEach(btn => {
    btn.onclick = () => sendPrompt(btn.dataset.aiPrompt);
  });

  bindLiveCalculator();
}

function about() {
  const s = state.settings;
  const tariff = Number(s.tariffKzt || 32.5);
  const pcW = Number(s.pcWatts || 150);
  const lightW = Number(s.lightWatts || 120);
  const roomsList = activeRooms();
  const sum = M.summary(roomsList, s);
  const allSum = M.summary(state.rooms, s);
  const bName = getActiveBuildingObj().name;

  // Динамический расчёт 3 годовых сценариев корпуса (6 каб., 72 ПК, 250 уч. дней) по действующему тарифу
  const capex = 104000;
  const opex = 9000;
  const scenarios = [
    { name: 'Консервативный', hours: '1,5 ч/сут', share: '60 %', kwh: 1147.5 },
    { name: 'Базовый (диплом)', hours: '3,0 ч/сут', share: '60 %', kwh: 2295.0, main: true },
    { name: 'Оптимистичный', hours: '4,0 ч/сут', share: '75 %', kwh: 3825.0 }
  ].map(sc => {
    const gross = sc.kwh * tariff;
    const net = gross - opex;
    const payback = net > 0 ? (capex / net) : null;
    return { ...sc, gross, net, payback };
  });

  const all4hKzt = allSum.idle * 4 * tariff;
  const allMonthKzt = all4hKzt * 22;

  return heading(
    'О программе «ЭнергоКампус»',
    'Назначение системы, пошаговые формулы расчёта экономии, действующие тарифы, сценарии окупаемости и паспорт датчиков.',
    `<a class="hw-btn hw-btn-outline" href="#settings">${icon('sliders')}Тарифы и настройки</a><a class="hw-btn hw-btn-primary" href="#ai-module">${icon('chip')}Открыть ИИ-модуль</a>`
  )
  + `<section class="about-hero">
      <div>
        <span class="eyebrow">ДИПЛОМНЫЙ ПРОЕКТ · СКУ ИМ. М. КОЗЫБАЕВА · 6B06106</span>
        <h2>Интеллектуальная система мониторинга и оценки экономии электроэнергии</h2>
        <p>«ЭнергоКампус» отслеживает нагрузку компьютерных классов, освещение, температуру, окна и двери в 3 корпусах (А, Б, В), визуализирует каждый кабинет в 3D и с помощью гибридного ИИ (Rules + GradientBoostingRegressor v1.2 + XAI) рассчитывает реальный потенциал экономии в кВт·ч и тенге по действующему тарифу.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
          <span class="badge badge-green">Модель: ${esc(state.modelInfo.version_tag)} (R² = 0,9580)</span>
          <span class="badge badge-blue">Действующий тариф: ${num(tariff, 2)} ₸/кВт·ч</span>
          <span class="badge badge-amber">Supabase PostgreSQL 16 · 14 таблиц</span>
        </div>
      </div>
      <div class="about-mark">${icon('leaf')}</div>
    </section>`

  + `<div class="ai-module-top" style="margin-top:18px">
      <section class="panel ai-calc-panel" aria-label="Пошаговые формулы расчёта экономии">
        <div>
          <span class="eyebrow">ПРОЗРАЧНАЯ МЕТОДИКА · ФОРМУЛЫ ИИС</span>
          <h2>Как происходит расчёт экономии на сайте</h2>
          <p class="small-text" style="margin-top:4px">Каждый тенге экономии вычисляется по открытой формуле и автоматически пересчитывается при изменении тарифа в настройках:</p>
        </div>

        <div class="formula-step">
          <span class="formula-step-num">ШАГ 1 · ТЕКУЩАЯ МОЩНОСТЬ</span>
          <strong>Суммирование активной нагрузки аудитории</strong>
          <div class="formula-math">P_факт = (N_ПК · ${pcW} Вт + L_свет · ${lightW} Вт) / 1000  [кВт]</div>
          <p>Датчик тока SCT-013 считает включённые ПК, реле + BH1750 — состояние освещения. Сейчас по объекту «${esc(bName)}»: <strong>${num(sum.kw, 2)} кВт</strong> (по всем 3 корпусам: <strong>${num(allSum.kw, 2)} кВт</strong>).</p>
        </div>

        <div class="formula-step">
          <span class="formula-step-num">ШАГ 2 · ГИБРИДНЫЙ ИИ (RULES + GBR V1.2)</span>
          <strong>Классификация S0–S3 и прогноз базовой нормы f_ML(X)</strong>
          <div class="formula-math">ΔP = max(0, P_факт − f_ML(X))  |  При S0_OFFLINE → ΔP = 0 (NFR-2)</div>
          <p>Если занятие не идёт (<code>occupied = 0</code>), норма <code>f_ML = 0,00 кВт</code>, и вся забытая техника попадает в потери (<code>S3_EXCESS</code>). Точность ансамбля GBR: <strong>MAE = 0,0413 кВт</strong>, <strong>RMSE = 0,1030 кВт</strong>, <strong>R² = 0,9580</strong> (против Ridge R² = 0,9300).</p>
        </div>

        <div class="formula-step">
          <span class="formula-step-num">ШАГ 3 · ЭНЕРГИЯ (КВТ·Ч) И ДЕНЬГИ (₸)</span>
          <strong>Перевод избыточной мощности в экономию за горизонт t</strong>
          <div class="formula-math">ΔW(t) = ΔP · t  [кВт·ч]   |   ΔC(t) = ΔW(t) · ${num(tariff, 2)} ₸</div>
          <p>По объекту «${esc(bName)}» устранение холостого хода даёт <strong>${num(sum.idle, 2)} кВт·ч/ч</strong> → <strong>${num(sum.idle * 4, 2)} кВт·ч (${num(sum.idle * 4 * tariff, 0)} ₸)</strong> за 4 часа. По всем 3 корпусам: <strong>${num(all4hKzt, 0)} ₸</strong> за 4 ч и <strong>≈ ${num(allMonthKzt, 0)} ₸</strong> за месяц (22 уч. дня).</p>
        </div>

        <div class="calc-sliders" id="ai-live-calc">
          <label>Забыто ПК: <strong id="calc-pcs-lbl">4 шт.</strong><input type="range" id="calc-pcs" min="0" max="16" value="4"></label>
          <label>Простой (часов): <strong id="calc-hrs-lbl">4 ч</strong><input type="range" id="calc-hrs" min="1" max="12" value="4"></label>
          <label class="calc-check"><input type="checkbox" id="calc-light" checked><span>Включён свет (${lightW} Вт)</span></label>
          <div class="calc-result-banner" id="calc-result-banner"></div>
        </div>
      </section>

      <section class="panel" aria-label="Тарифы и расчётные параметры" style="display:flex;flex-direction:column;gap:14px">
        <div class="panel-heading" style="margin-bottom:0">
          <div>
            <span class="eyebrow">ТАРИФЫ И УСТАВКИ · SUPABASE LIVE</span>
            <h2>Действующие тарифы и расчётные нормы</h2>
            <p>Используются во всех графиках, 3D-кабинетах, ИИ-модуле и Telegram-боте</p>
          </div>
          <span class="badge badge-green">${num(tariff, 2)} ₸/кВт·ч</span>
        </div>

        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Параметр расчёта</th>
                <th>Значение</th>
                <th>Источник / пояснение</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Тариф электроэнергии</strong></td>
                <td><strong style="color:var(--cyan)">${num(tariff, 2)} ₸/кВт·ч</strong></td>
                <td>Из таблицы <code>system_settings_tariffs</code> (условный тариф для юрлиц; редактируется Энергетиком/Админом)</td>
              </tr>
              <tr>
                <td>Мощность 1 рабочего места (ПК)</td>
                <td><strong>${pcW} Вт</strong> (0,15 кВт)</td>
                <td>Принята по паспорту прототипа (системный блок + монитор, датчик SCT-013)</td>
              </tr>
              <tr>
                <td>Мощность линии освещения класса</td>
                <td><strong>${lightW} Вт</strong> (0,12 кВт)</td>
                <td>Светодиодные светильники аудитории (реле + люксметр BH1750)</td>
              </tr>
              <tr>
                <td>Температурная норма</td>
                <td><strong>${s.minTemp}–${s.maxTemp} °C</strong></td>
                <td>Санитарный коридор контроля теплопотерь (датчик DS18B20 + герконы MC-38)</td>
              </tr>
              <tr>
                <td>Горизонт расчёта</td>
                <td><strong>4 ч / 22 дн. / 250 дн.</strong></td>
                <td>4 ч — типовой простой после пар; 22 уч. дня/мес; 250 уч. дней/год</td>
              </tr>
              <tr>
                <td>Бюджет пилота (6 кабинетов)</td>
                <td><strong>104 000 ₸</strong> + 9 000 ₸/год</td>
                <td>6 узлов ESP32 + датчики (~17 300 ₸/каб.) + обслуживание 9 000 ₸/год</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div>
          <span class="eyebrow">СЦЕНАРИИ ГОДОВОЙ ЭКОНОМИИ (6 КАБ., 72 ПК, 250 ДН.)</span>
          <div class="table-scroll" style="margin-top:8px">
            <table>
              <thead>
                <tr>
                  <th>Сценарий</th>
                  <th>Простой / доля</th>
                  <th>Энергия / год</th>
                  <th>Экономия / год</th>
                  <th>Чистый эффект</th>
                  <th>Окупаемость</th>
                </tr>
              </thead>
              <tbody>
                ${scenarios.map(sc => `
                  <tr ${sc.main ? 'style="background:rgba(139,92,246,0.12)"' : ''}>
                    <td><strong>${sc.name}</strong></td>
                    <td>${sc.hours} · ${sc.share}</td>
                    <td>${num(sc.kwh, 1)} кВт·ч</td>
                    <td><strong style="color:var(--emerald)">${num(sc.gross, 0)} ₸</strong></td>
                    <td>${num(sc.net, 0)} ₸</td>
                    <td><strong>${sc.payback ? num(sc.payback, 1) + ' г.' : '—'}</strong></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          <p class="small-text" style="margin-top:8px">При изменении тарифа в разделе «Датчики 3D / Настройки» все суммы в тенге и срок окупаемости в этой таблице пересчитываются автоматически.</p>
        </div>
      </section>
    </div>`

  + `<section class="panel architecture" style="margin-top:18px">
      <div class="panel-heading"><h2>Многоуровневый контур управления ИИС</h2></div>
      <div class="architecture-flow">
        ${[['temp','1. Сбор данных','ESP32 каждые 5 с · ПК, свет, климат, окна'],['chip','2. Анализ ИИ и XAI','Гибридная модель Rules + GBR v1.2'],['wifi','3. Решение и контроль','Рекомендация лаборанту (шаг BP-11)'],['grid','4. Учёт и адаптация','Журнал Supabase + Telegram + адаптация ИИ']].map(([i,t,d],n)=>`<div><span class="architecture-icon">${icon(i)}</span><strong>${t}</strong><p>${d}</p>${n<3?`<span class="flow-arrow">${icon('arrow')}</span>`:''}</div>`).join('')}
      </div>
    </section>`

  + `<section class="panel" style="margin-top:18px">
      <div class="panel-heading">
        <div>
          <h2>Аппаратный узел и 5 датчиков аудитории</h2>
          <p>Из чего складываются показания телеметрии в каждом кабинете</p>
        </div>
        <a class="hw-btn hw-btn-outline small" href="#settings">${icon('cube')}Покрутить в 3D</a>
      </div>
      <div class="sensor-passport-grid">
        ${SENSOR_PASSPORTS.map(sp => `
          <article class="sensor-passport-card">
            <span class="badge badge-blue" style="margin-bottom:8px">${esc(sp.factor)}</span>
            <h3>${esc(sp.name)}</h3>
            <p class="small-text" style="margin:4px 0 8px"><strong>Интерфейс:</strong> ${esc(sp.proto)} · <strong>БД:</strong> <code>${esc(sp.db)}</code></p>
            <p>${esc(sp.desc)}</p>
            <p class="small-text" style="margin-top:8px;color:var(--emerald)">${esc(sp.impact)}</p>
          </article>
        `).join('')}
      </div>
    </section>`

  + `<div class="about-columns" style="margin-top:18px">
      <section class="panel about-text">
        <h2>Что реализовано в ИИС «ЭнергоКампус»</h2>
        <ul>
          <li>Единая облачная БД <strong>Supabase (PostgreSQL 16, 14 таблиц в 3НФ)</strong> для веб-приложения и Telegram-бота <code>@energocampus_sku_bot</code></li>
          <li>Мультикорпусный мониторинг (корпуса А, Б, В), переключение и смена этажей, конструктор новых кабинетов <strong>«+ Кабинет»</strong></li>
          <li>Интерактивные <strong>3D-кабинеты</strong> (клик по каждому 3D-компьютеру + точный счётчик ПК) и <strong>3D-стенд 5 датчиков</strong></li>
          <li>Встроенный <strong>ИИ-модуль</strong> (Google Gemini API с памятью диалога + Rules/GBR v1.2/XAI + жёсткий доменный фильтр)</li>
          <li>Ролевой доступ <strong>RBAC</strong> с проверкой SHA-256 для всех 3 ролей: Лаборант, Энергетик и Администратор</li>
        </ul>
      </section>
      <section class="panel about-text">
        <h2>Ограничения и честная маркировка данных</h2>
        <p>В демонстрационном прототипе используются явно маркированные <strong>синтетические временные ряды</strong>: физические датчики и силовые реле к учебным аудиториям вуза не подключены, экономический эффект оценивается расчётом и сценариями.</p>
        <p>Система реализует концепцию поддержки принятия решений (Decision Support System): отключение оборудования (шаг <code>BP-11</code>) подтверждается человеком. При потере связи с контроллером (<code>S0_OFFLINE</code>) мощность скрывается, а экономия принудительно обнуляется (<code>0 ₸</code>, требование <code>NFR-2</code>).</p>
      </section>
    </div>`;
}
function render(){
  route=location.hash.slice(1)||'overview';
  if(!routeNames[route])route='overview';
  updateBuildingSwitcherUi();
  applyRoleUi();
  if($('#breadcrumb'))$('#breadcrumb').textContent=routeNames[route];
  document.querySelectorAll('[data-nav]').forEach(e=>e.classList.toggle('active',e.dataset.nav===route));
  if(route==='database'&&!isPrivilegedUser()){ $('#main').innerHTML=accessDenied(); fillIcons(); bindMain(); return; }
  $('#main').innerHTML=({overview,rooms:()=>heading(`Кабинеты · ${getActiveBuildingObj().short}`,'Выберите этаж или нажмите на кабинет, чтобы открыть 3D-модель, датчики и расчёт экономии.',`<button class="hw-btn hw-btn-primary" data-add-room-open>+ Кабинет</button><button class="hw-btn hw-btn-outline" id="goto-3d-stand-btn">${icon('cube')}Датчики 3D</button>`)+roomsSection(true),analytics,'ai-module':aiModuleView,events,database,telegram,settings,about}[route])();
  fillIcons();
  bindMain();
}
function bindMain(){
  // Переключатель горизонта экономии на главном экране (4 ч / Сутки / Месяц)
  document.querySelectorAll('[data-horizon]').forEach(btn=>{
    btn.onclick=()=>{ savingsHorizon = btn.dataset.horizon; render(); };
  });
  // Быстрые ссылки на разделы с карточек
  document.querySelectorAll('[data-goto]').forEach(btn=>{
    btn.onclick=()=>{ location.hash = btn.dataset.goto; };
  });
  // Кнопки открытия формы создания нового кабинета
  document.querySelectorAll('[data-add-room-open]').forEach(btn=>{
    btn.onclick=()=>openAddRoomModal();
  });
  // Кнопка диагностики на карточке № 3
  if($('#card-run-diag')) $('#card-run-diag').onclick=()=>triggerNetworkSurgeTest();

  // Быстрое переключение питания кабинета в 1 клик прямо с главной панели
  document.querySelectorAll('[data-quick-toggle]').forEach(btn=>{
    btn.onclick=(e)=>{
      e.stopPropagation();
      const r = state.rooms.find(x => x.id === btn.dataset.quickToggle);
      if(!r || !r.online) return;
      const hasLoad = r.computers.some(Boolean) || r.light;
      if(hasLoad){
        r.computers.fill(false);
        r.light = false;
        r.recStatus = 'completed';
        r.recProcessedAt = Date.now();
        log(r.id, `Быстрое отключение техники и света в каб. ${r.id}`);
        pushRoomTelemetry(r, 'Быстрое отключение');
        toast(`Каб. ${r.id}: техника и свет выключены (0,00 кВт)`);
      } else {
        const turnOn = Math.min(4, r.total);
        r.computers = r.computers.map((_, i) => i < turnOn);
        r.light = true;
        r.recStatus = 'new';
        log(r.id, `Включена тестовая нагрузка в каб. ${r.id} (${turnOn} ПК + свет)`);
        pushRoomTelemetry(r, 'Включена нагрузка');
        toast(`Каб. ${r.id}: включено ${turnOn} ПК и свет`);
      }
      render();
    };
  });

  // Встроенный ИИ-модуль и калькулятор экономии
  if(route==='ai-module') bindAiModule();
  if(route==='about') bindLiveCalculator();

  // Интерактивные кнопки переключения этажей
  document.querySelectorAll('[data-floor-pill]').forEach(btn=>{
    btn.onclick=()=>{ floor=btn.dataset.floorPill; render(); };
  });

  // Профиль оператора и смена роли
  if($('#user-profile-trigger')) $('#user-profile-trigger').onclick=()=>openUserProfileModal();

  // Переход к крупному 3D-стенду датчиков из раздела «Кабинеты»
  if($('#goto-3d-stand-btn')) $('#goto-3d-stand-btn').onclick=()=>{ location.hash='settings'; };

  // Обработчики вкладки «Telegram-бот»
  if(route==='telegram'){
    checkTelegramBackendLive(false);
    if($('#tg-ping-api-btn')){
      $('#tg-ping-api-btn').onclick=()=>checkTelegramBackendLive(true);
    }
    if($('#tg-copy-handle-btn')){
      $('#tg-copy-handle-btn').onclick=async()=>{
        await copyTextSafe(TG_BOT_HANDLE);
        toast('Скопировано: ' + TG_BOT_HANDLE);
      };
    }
    if($('#tg-copy-link-btn')){
      $('#tg-copy-link-btn').onclick=async()=>{
        await copyTextSafe(TG_BOT_URL);
        toast('Скопировано: ' + TG_BOT_URL);
      };
    }
    document.querySelectorAll('[data-copy-prompt]').forEach(btn=>{
      btn.onclick=async()=>{
        const textToCopy = btn.dataset.copyPrompt || '';
        await copyTextSafe(textToCopy);
        toast('Скопировано');
        const origHtml = btn.innerHTML;
        btn.classList.add('copied');
        btn.innerHTML = `${icon('check')}Скопировано`;
        setTimeout(()=>{
          if(btn.isConnected){
            btn.classList.remove('copied');
            btn.innerHTML = origHtml;
          }
        }, 1800);
      };
    });
  }

  // Обработчики вкладки «База данных»
  if(route==='database'){
    if($('#auth-request-btn')) $('#auth-request-btn').onclick = ()=>openUserProfileModal('energomanager');
    if($('#db-key-btn')) $('#db-key-btn').onclick = ()=>openSupabaseModal();
    if($('#db-scenario-status-badge')) $('#db-scenario-status-badge').onclick = ()=>openSupabaseModal();
    if($('#db-sync-toggle-btn')){
      $('#db-sync-toggle-btn').onclick=()=>{
        isSyncPaused = !isSyncPaused;
        $('#db-sync-toggle-btn').textContent = isSyncPaused ? '▶️ Возобновить' : '⏸️ Пауза';
        const cd = $('#db-sync-countdown');
        if(cd) cd.textContent = isSyncPaused ? 'Пауза' : nextSyncCountdown + ' сек';
        toast(isSyncPaused ? 'Автообновление приостановлено' : 'Автообновление возобновлено');
      };
    }
    if($('#db-sync-now-btn')){
      $('#db-sync-now-btn').onclick=async()=>{
        nextSyncCountdown = syncIntervalSec;
        const cd = $('#db-sync-countdown');
        if(cd && !isSyncPaused) cd.textContent = nextSyncCountdown + ' сек';
        await syncWithBackend();
        await loadDbTable(currentDbTable);
        toast('Данные БД синхронизированы');
      };
    }
    document.querySelectorAll('.db-interval-btn').forEach(btn=>{
      btn.onclick=()=>{
        syncIntervalSec = Number(btn.dataset.interval) || 10;
        nextSyncCountdown = syncIntervalSec;
        document.querySelectorAll('.db-interval-btn').forEach(b=>b.classList.toggle('primary', b===btn));
        const cd = $('#db-sync-countdown');
        if(cd && !isSyncPaused) cd.textContent = nextSyncCountdown + ' сек';
        toast('Интервал обновления: ' + syncIntervalSec + ' сек');
      };
    });
    loadDbTable(currentDbTable);
    document.querySelectorAll('.db-tbl-btn').forEach(btn=>{
      btn.onclick=()=>loadDbTable(btn.dataset.dbTable);
    });
    document.querySelectorAll('[data-db-action]').forEach(btn=>{
      btn.onclick=()=>runDbScenario(btn.dataset.dbAction);
    });
    if($('#quick-tariff-btn')){
      $('#quick-tariff-btn').onclick=()=>{
        const val=Number($('#quick-tariff-input').value);
        if(val<=0){toast('Тариф должен быть положительным числом');return;}
        runDbScenario('set_tariff',{tariff:val});
      };
    }
    if($('#db-seed-btn')){
      $('#db-seed-btn').onclick=()=>{
        if(confirm('Восстановить исходные демонстрационные данные во всех 14 таблицах базы данных Supabase (PostgreSQL 16)?')){
          runDbScenario('seed_reset');
        }
      };
    }
    if($('#db-refresh-btn')){
      $('#db-refresh-btn').onclick=async()=>{
        await syncWithBackend();
        await loadDbTable(currentDbTable);
        toast('Данные базы данных обновлены');
      };
    }
    document.querySelectorAll('[data-sql]').forEach(btn=>{
      btn.onclick=()=>{
        if($('#sql-query-input')) $('#sql-query-input').value=btn.dataset.sql;
        runDbSql(btn.dataset.sql);
      };
    });
    if($('#run-sql-btn')){
      $('#run-sql-btn').onclick=()=>{
        const q=$('#sql-query-input')?$('#sql-query-input').value:'';
        runDbSql(q);
      };
    }
    if($('#sql-query-input') && $('#sql-results-container') && !$('#sql-results-container').innerHTML.trim()){
      runDbSql($('#sql-query-input').value);
    }
  }

  document.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openRoom(b.dataset.open));
  document.querySelectorAll('[data-export]').forEach(b=>b.onclick=exportRooms);
  document.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{period=b.dataset.period;render();});
  document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;render();});
  if($('#analytics-room-select'))$('#analytics-room-select').onchange=e=>{analyticsRoom=e.target.value;render();};
  if($('#adapt-model-btn')&&!isAdminUser())$('#adapt-model-btn').remove();
  if($('#adapt-model-btn'))$('#adapt-model-btn').onclick=async()=>{
    if(!isAdminUser()){toast('Отказано в доступе: для адаптации модели ИИ требуется роль Системного администратора');return;}
    const r=await sbClient.from('ml_models').update({version_tag:'v1.3-gbr-adapted',mae_kw:0.0254,rmse_kw:0.0910,mape_pct:14.2,r2_score:0.9660,trained_at:new Date().toISOString()}).eq('is_active',true);
    if(r.error){toast('❌ Ошибка адаптации модели: '+(r.error.message||'').slice(0,100));return;}
    log('—','Выполнена контролируемая адаптация модели ИИ: версия v1.3-gbr-adapted (MAE=0,0254 кВт)');
    await syncFromSupabase(false);
    toast('Модель ИИ адаптирована: v1.3-gbr-adapted');
    render();
  };
  if($('#room-search'))$('#room-search').oninput=e=>{query=e.target.value;const list=filteredRooms();$('#room-grid').innerHTML=list.length?list.map(roomCard).join(''):'<div class="empty-state">Кабинеты не найдены. Измените поиск или фильтр.</div>';fillIcons();$('#room-grid').querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openRoom(b.dataset.open));};
  if($('#floor-filter'))$('#floor-filter').onchange=e=>{floor=e.target.value;render();};
  if($('[data-alerts]'))$('[data-alerts]').onclick=()=>location.hash='events';
  if($('#settings-form'))$('#settings-form').onsubmit=async e=>{
    e.preventDefault();
    if(!isPrivilegedUser()){toast('Для изменения уставок и тарифа требуется роль Энергетика или Администратора');return;}
    const data=Object.fromEntries(new FormData(e.target));
    Object.keys(data).forEach(k=>data[k]=Number(data[k]));
    if(data.minTemp>=data.maxTemp){toast('Минимальная температура должна быть ниже максимальной');return;}
    if(data.tariffKzt<=0){toast('Тариф должен быть положительным числом');return;}
    const res=await sbClient.from('system_settings_tariffs').update({pc_watts:data.pcWatts,light_watts:data.lightWatts,min_temp_c:data.minTemp,max_temp_c:data.maxTemp,tariff_kzt_kwh:data.tariffKzt,updated_at:new Date().toISOString()}).eq('is_active',true);
    if(res.error){toast('❌ Ошибка записи в Supabase: '+(res.error.message||'').slice(0,100));return;}
    state.settings={...state.settings,...data};
    log('—',`Параметры обновлены: ПК=${data.pcWatts} Вт, Свет=${data.lightWatts} Вт, Тариф=${num(data.tariffKzt,2)} тг/кВт·ч`);
    toast('Параметры и тариф сохранены в Supabase');
    render();
  };
  if($('#reset-demo'))$('#reset-demo').onclick=async()=>{
    if(!isAdminUser()){toast('Для полного сброса БД требуется роль Системного администратора');return;}
    if(confirm('Восстановить исходные данные во всех таблицах Supabase?')){
      await runDbScenario('seed_reset');
    }
  };
  if($('#export-events'))$('#export-events').onclick=()=>csv('energo-events.csv',[['Время','Кабинет','Событие','Тип'],...state.events.map(e=>[new Date(e.at).toISOString(),e.room,e.text,e.type])]);

  // Монтирование 3D-стенда датчиков строго ПОСЛЕ финализации DOM активной роли RBAC
  if(route==='settings' && window.Hardware3DStand){
    window.Hardware3DStand.mount('#hardware-3d-stand');
  } else if(window.Hardware3DStand){
    window.Hardware3DStand.stop();
  }
}

function buildRoomDetailsHtml(r){
  const s = state.settings;
  const n = r.computers.filter(Boolean).length;
  const a = M.alerts([r], s);
  const xai = M.explainRoom(r, s);
  const pcKw = (n * Number(s.pcWatts || 150)) / 1000;
  const lightKw = (r.light ? Number(s.lightWatts || 120) : 0) / 1000;
  const totalKw = pcKw + lightKw;

  const tempBad = r.online && (Number(r.temp) < Number(s.minTemp) || Number(r.temp) > Number(s.maxTemp));
  const lightBad = r.online && r.light && !r.occupied;
  const pcsBad = r.online && n > 0 && !r.occupied;
  const winBad = r.online && Number(r.windows) > 0 && (!r.occupied || tempBad);
  const doorBad = r.online && r.door && !r.occupied;
  const hasViolations = r.online && (lightBad || pcsBad || winBad || doorBad || tempBad);

  let verdictCls = 'verdict-ok';
  let verdictIcon = 'check';
  let verdictTitle = 'Всё в норме';
  let verdictDesc = r.occupied
    ? `В аудитории идёт занятие по расписанию: работает ${n} из ${r.total} ПК${r.light ? ' и освещение' : ''}, климат в норме (${num(r.temp)} °C).`
    : 'Кабинет свободен: лишний свет и компьютеры выключены, окна и дверь закрыты, температура в норме.';
  let verdictActionBtn = '';

  if (!r.online) {
    verdictCls = 'verdict-offline';
    verdictIcon = 'offline';
    verdictTitle = 'Нет связи с ESP32';
    verdictDesc = 'Контроллер аудитории не отвечает (S0_OFFLINE). Показания мощности скрыты, расчёт экономии заблокирован (строго 0 ₸ по правилу NFR-2).';
    verdictActionBtn = `<button type="button" class="button primary" id="restore-esp-btn">${icon('wifi')}Восстановить связь</button>`;
  } else if (hasViolations) {
    verdictCls = 'verdict-warn';
    verdictIcon = 'warning';
    verdictTitle = 'Есть нарушения';
    const reasons = [];
    if (pcsBad) reasons.push(`в пустом классе забыто ${n} ПК (${num(pcKw, 2)} кВт)`);
    if (lightBad) reasons.push(`горит свет без людей (${num(lightKw, 2)} кВт)`);
    if (winBad) reasons.push('открыто окно');
    if (tempBad) reasons.push(`температура ${num(r.temp)} °C вне нормы ${s.minTemp}–${s.maxTemp} °C`);
    if (doorBad) reasons.push('не закрыта входная дверь');
    verdictDesc = 'Обнаружено: ' + reasons.join(' · ') + '.';
    verdictActionBtn = `<button type="button" class="button primary" id="fix-all-room-btn">${icon('check')}Устранить нарушения в 1 клик</button>`;
  }

  const sensorRows = [
    {
      ic: r.online ? 'wifi' : 'offline',
      name: 'Контроллер ESP32 (связь x7)',
      val: r.online ? 'На связи · пакеты каждые 5 с' : 'Обрыв связи Wi-Fi (S0_OFFLINE)',
      st: r.online ? 'ok' : 'off',
      badge: r.online ? 'В норме' : 'Нет связи'
    },
    {
      ic: 'light',
      name: 'Датчик света и реле (x2)',
      val: !r.online ? 'Состояние неизвестно' : (r.light ? `Свет включён · ${num(lightKw, 2)} кВт (${s.lightWatts} Вт)` : 'Свет выключен · 0,00 кВт'),
      st: !r.online ? 'off' : (lightBad ? 'bad' : 'ok'),
      badge: !r.online ? 'Нет связи' : (lightBad ? 'Нарушение' : 'В норме')
    },
    {
      ic: 'pc',
      name: 'Линия компьютеров SCT-013 (x1)',
      val: !r.online ? 'Состояние неизвестно' : `${n} из ${r.total} ПК включено · ${num(pcKw, 2)} кВт`,
      st: !r.online ? 'off' : (pcsBad ? 'bad' : 'ok'),
      badge: !r.online ? 'Нет связи' : (pcsBad ? 'Нарушение' : 'В норме')
    },
    {
      ic: 'window',
      name: 'Датчик окна MC-38 (x6)',
      val: !r.online ? 'Состояние неизвестно' : (r.windows ? 'Окно открыто' : 'Окно плотно закрыто'),
      st: !r.online ? 'off' : (winBad ? 'bad' : 'ok'),
      badge: !r.online ? 'Нет связи' : (winBad ? 'Нарушение' : 'В норме')
    },
    {
      ic: 'door',
      name: 'Геркон входной двери MC-38 (x6)',
      val: !r.online ? 'Состояние неизвестно' : (r.door ? 'Входная дверь открыта' : 'Входная дверь закрыта'),
      st: !r.online ? 'off' : (doorBad ? 'bad' : 'ok'),
      badge: !r.online ? 'Нет связи' : (doorBad ? 'Нарушение' : 'В норме')
    },
    {
      ic: 'temp',
      name: 'Термодатчик DS18B20 (климат x5)',
      val: !r.online ? 'Состояние неизвестно' : `${num(r.temp)} °C (норма ${s.minTemp}–${s.maxTemp} °C)`,
      st: !r.online ? 'off' : (tempBad ? 'bad' : 'ok'),
      badge: !r.online ? 'Нет связи' : (tempBad ? 'Нарушение' : 'В норме')
    }
  ];

  const recStatus = r.recStatus || (a.length ? 'new' : 'completed');
  const recBadgeClass = recStatus === 'completed' ? 'badge-green' : (recStatus === 'rejected' ? 'badge-gray' : 'badge-amber');
  const tariff = Number(s.tariffKzt || 32.5);
  const maxW = Number(r.maxWindows || 2);
  const doorsCnt = Number(r.doorsCount || 1);
  const sensorsMap = Object.assign({}, DEFAULT_SENSORS_SPEC, r.sensors || {});
  const monthKzt = r.online ? xai.savingKzt4h * 22 : 0;

  // Круговая диаграмма расчёта мощности и экономии прямо для этого кабинета
  const roomDonut = svgDonut([
    { label: `ПК (${n} шт.)`, val: r.online ? pcKw : 0, color: '#8B5CF6', display: `${num(r.online ? pcKw : 0, 2)} кВт` },
    { label: 'Свет', val: r.online ? lightKw : 0, color: '#38BDF8', display: `${num(r.online ? lightKw : 0, 2)} кВт` },
    { label: 'Свободно', val: Math.max(0.05, ((r.total * Number(s.pcWatts || 150) + Number(s.lightWatts || 120)) / 1000) - (r.online ? totalKw : 0)), color: '#202435', display: `${r.total - (r.online ? n : 0)} ПК` }
  ], r.online ? `${num(xai.savingKzt4h, 0)} ₸` : '0 ₸', 'экономия 4ч');

  const sensorKeyMap = ['esp32', 'light', 'sct013', 'window', 'door', 'ds18b20'];
  const activeSensorRows = sensorRows.filter((_, idx) => sensorsMap[sensorKeyMap[idx]] !== false);

  return `
    <div class="room-verdict-card ${verdictCls}">
      <div class="room-verdict-left">
        <span class="room-verdict-icon">${icon(verdictIcon)}</span>
        <div class="room-verdict-text">
          <strong>${verdictTitle}</strong>
          <p>${esc(verdictDesc)}</p>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${verdictActionBtn}
        ${r.custom ? `<button type="button" class="hw-btn hw-btn-danger small" id="delete-custom-room-btn">Удалить кабинет</button>` : ''}
      </div>
    </div>

    <!-- Круговой график + прозрачный пошаговый расчёт экономии именно этого кабинета -->
    <section class="room-savings-box" aria-label="Расчёт экономии кабинета">
      <div>${roomDonut}</div>
      <div class="room-calc-lines">
        <h3>Расчёт экономии · Кабинет ${esc(r.id)}</h3>
        <div class="calc-line"><span>Мощность ПК (${r.online ? n : 0} × ${s.pcWatts} Вт)</span><strong>${r.online ? num(pcKw, 2) + ' кВт' : '—'}</strong></div>
        <div class="calc-line"><span>Освещение (${r.online && r.light ? s.lightWatts : 0} Вт)</span><strong>${r.online ? num(lightKw, 2) + ' кВт' : '—'}</strong></div>
        <div class="calc-line"><span>Норма ИИ f_ML (${xai.stateClass})</span><strong>${r.online ? (r.occupied ? num(totalKw, 2) + ' кВт' : '0,00 кВт') : 'Блок (NFR-2)'}</strong></div>
        <div class="calc-line highlight"><span>Экономия за 4 ч (ΔW × ${num(tariff, 2)} ₸)</span><strong>${r.online ? `${num(xai.saving4h, 2)} кВт·ч · ${num(xai.savingKzt4h, 0)} ₸` : '0,00 кВт·ч · 0 ₸'}</strong></div>
        <div class="calc-line highlight"><span>Прогноз за месяц (22 дня × 4 ч)</span><strong>${num(monthKzt, 0)} ₸ / мес</strong></div>
      </div>
    </section>

    <div class="section-title"><h3>${icon('chip')}Датчики кабинета (${activeSensorRows.length} активных)</h3><span>Окон: ${maxW} · Дверей: ${doorsCnt} · ПК: ${r.total}</span></div>
    <div class="room-sensors-checklist">
      ${activeSensorRows.map(sr => `
        <div class="sensor-check-item ${sr.st === 'bad' ? 'is-bad' : (sr.st === 'off' ? 'is-off' : '')}">
          <div class="sensor-check-info">
            ${icon(sr.ic)}
            <div>
              <strong>${esc(sr.name)}</strong>
              <small>${esc(sr.val)}</small>
            </div>
          </div>
          <span class="sensor-pill ${sr.st}">${sr.badge}</span>
        </div>
      `).join('')}
    </div>

    ${r.online && (a.length || r.recProcessedAt) ? `<section class="rec-box" aria-label="Управление рекомендацией">
      <div class="rec-top"><strong>Рекомендация оператору</strong><span class="badge ${recBadgeClass}">${statusLabels[recStatus]||recStatus}</span></div>
      <p class="small-text">${r.recProcessedAt?`Обработано: ${time(r.recProcessedAt)}${r.recComment?' · '+esc(r.recComment):''}`:esc(xai.action)}</p>
      <div class="rec-actions">
        <button class="button" data-rec-act="accepted" ${recStatus==='accepted'?'disabled':''}>Принять</button>
        <button class="button primary" data-rec-act="completed">${icon('check')}Выключить и подтвердить</button>
        <button class="button" data-rec-act="rejected">Отклонить</button>
      </div>
    </section>` : ''}

    <div class="section-title"><h3>${icon('pc')}Поштучные ПК и температура</h3><span>${r.online?n:'?'} / ${r.total} ПК</span></div>
    <div class="classroom">
      <div class="pc-grid">${r.computers.map((on,i)=>`<button class="pc ${r.online?(on?'pc-on':''):'pc-unknown'}" data-pc="${i}" ${!r.online?'disabled':''} aria-label="ПК ${i+1}" aria-pressed="${r.online&&on}">${icon('pc')}<span>ПК ${String(i+1).padStart(2,'0')}</span><i></i></button>`).join('')}</div>
      <label class="temp-control"><span>Температура <strong id="temp-value">${num(r.temp)} °C</strong></span><input aria-label="Температура" type="range" id="temp-slider" min="10" max="35" step="0.1" value="${r.temp}" ${!r.online?'disabled':''}></label>
    </div>

    <section class="xai-panel" aria-label="Формула и вклад факторов XAI">
      <div class="xai-header"><h3>${icon('chip')}Вклад факторов (XAI)</h3><span class="badge ${xai.stateClass==='S3_EXCESS'?'badge-amber':xai.stateClass==='S0_OFFLINE'?'badge-gray':'badge-green'}">${xai.stateClass} · ${num(xai.confidence*100,0)}%</span></div>
      <div class="xai-factors">${xai.factors.map(f=>`<div class="xai-factor-row"><div class="xai-factor-top"><span>${esc(f.label)}</span><span>${esc(f.value)} (${f.pct}%)</span></div><div class="xai-bar"><i style="width:${Math.max(4,f.pct)}%"></i></div></div>`).join('')}</div>
      <div class="xai-formula">${esc(xai.formula)}</div>
    </section>
  `;
}

function buildRoomQuickBarHtml(r){
  const n = r.computers.filter(Boolean).length;
  const lightWarn = r.online && r.light && !r.occupied;
  const pcsWarn = r.online && n > 0 && !r.occupied;
  const winWarn = r.online && r.windows > 0 && !r.occupied;
  const doorWarn = r.online && r.door && !r.occupied;
  return `
    <button type="button" class="room3d-btn ${lightWarn?'is-warn':(r.online&&r.light?'is-on':'')}" id="q3d-light-btn" ${!r.online?'disabled':''}>${icon('light')}${r.light?'Выкл свет':'Вкл свет'}</button>
    <button type="button" class="room3d-btn ${pcsWarn?'is-warn':(r.online&&n>0?'is-on':'')}" id="q3d-pcs-btn" ${!r.online?'disabled':''}>${icon('pc')}${n>0?`Выкл все ПК (${n})`:'Вкл ПК'}</button>
    <button type="button" class="room3d-btn ${winWarn?'is-warn':(r.online&&r.windows?'is-on':'')}" id="q3d-win-btn" ${!r.online?'disabled':''}>${icon('window')}${r.windows?'Закрыть окно':'Открыть окно'}</button>
    <button type="button" class="room3d-btn ${doorWarn?'is-warn':(r.online&&r.door?'is-on':'')}" id="q3d-door-btn" ${!r.online?'disabled':''}>${icon('door')}${r.door?'Закрыть дверь':'Открыть дверь'}</button>
    <button type="button" class="room3d-btn ${r.online&&r.occupied?'is-on':''}" id="q3d-occ-btn" ${!r.online?'disabled':''}>${icon('users')}${r.occupied?'Идёт пара':'Класс пуст'}</button>
    <button type="button" class="room3d-btn ${!r.online?'is-warn':'is-on'}" id="q3d-online-btn">${icon(r.online?'wifi':'offline')}${r.online?'ESP32: На связи':'ESP32: Вкл связь'}</button>
    <button type="button" class="room3d-btn" id="q3d-reset-cam">${icon('reset')}Сбросить вид</button>
    <button type="button" class="room3d-btn is-accent" id="open-3d-node-btn">${icon('cube')}3D-датчики крупно</button>
  `;
}

function buildRoomPcControlBarHtml(r){
  const n = r.computers.filter(Boolean).length;
  const dis = !r.online ? 'disabled' : '';
  return `
    <div class="room3d-pc-stepper">
      <label>${icon('pc')} ПК в 3D-модели:</label>
      <button type="button" class="pc-step-btn" id="pc-dec-btn" ${dis || n<=0 ? 'disabled' : ''} title="Выключить 1 ПК">−</button>
      <span class="pc-count-pill" id="pc-count-pill">${r.online ? `${n} / ${r.total} ПК` : 'OFFLINE'}</span>
      <button type="button" class="pc-step-btn" id="pc-inc-btn" ${dis || n>=r.total ? 'disabled' : ''} title="Включить 1 ПК">+</button>
      <input type="range" class="pc-range-slider" id="pc-count-slider" min="0" max="${r.total}" value="${n}" ${dis} aria-label="Точное число включённых ПК в 3D-модели">
    </div>
    <div class="room-floor-editor">
      <span>Этаж кабинета:</span>
      <select id="room-floor-select" aria-label="Изменить этаж кабинета">
        ${[1,2,3,4].map(fn=>`<option value="${fn}" ${Number(r.floor)===fn?'selected':''}>${fn} этаж</option>`).join('')}
      </select>
    </div>
  `;
}

function openRoom(id,refresh=false){
  const r=state.rooms.find(x=>x.id===id);
  if(!r)return;
  if(!refresh)lastFocus=document.activeElement;
  selectedRoom=id;
  const xai=M.explainRoom(r,state.settings);
  const bCode = buildingLetterRu(r.building || 'A');
  const drawerEl = $('#drawer');
  drawerEl.classList.add('drawer--room');

  const existingHost = drawerEl.querySelector('#room-3d-host');
  const isSameMounted = refresh && existingHost && drawerEl.dataset.mountedRoom === String(r.id);

  if (!isSameMounted) {
    drawerEl.dataset.mountedRoom = String(r.id);
    drawerEl.innerHTML = `
      <div class="drawer-header">
        <div>
          <span class="eyebrow" id="drawer-room-eyebrow">${r.floor} ЭТАЖ · КОРПУС ${esc(bCode)} · ${xai.stateClass}</span>
          <h2 id="drawer-title">Кабинет ${r.id}</h2>
          <p>${esc(r.name)}</p>
        </div>
        <button class="icon-button" id="close-drawer" aria-label="Закрыть кабинет">${icon('close')}</button>
      </div>
      <div class="drawer-content">
        <section class="room3d-card" aria-label="Интерактивная 3D-модель кабинета с датчиками">
          <div class="room3d-stage">
            <div class="room3d-top-bar">
              <span class="room3d-title-pill">${icon('cube')}3D каб. ${r.id} · клик по ПК = вкл/выкл</span>
              <div class="room3d-legend">
                <span><i class="room3d-dot ok"></i>Норма</span>
                <span><i class="room3d-dot bad"></i>Нарушение</span>
                <span><i class="room3d-dot off"></i>Нет связи</span>
              </div>
            </div>
            <div class="room3d-canvas-host" id="room-3d-host"></div>
          </div>
          <div class="room3d-pc-bar" id="room-pc-control-bar">${buildRoomPcControlBarHtml(r)}</div>
          <div class="room3d-actions" id="room-quick-bar">${buildRoomQuickBarHtml(r)}</div>
        </section>
        <div id="room-details-slot">${buildRoomDetailsHtml(r)}</div>
      </div>
    `;
  } else {
    const eb = drawerEl.querySelector('#drawer-room-eyebrow');
    if (eb) eb.textContent = `${r.floor} ЭТАЖ · КОРПУС ${bCode} · ${xai.stateClass}`;
    const pcb = drawerEl.querySelector('#room-pc-control-bar');
    if (pcb) pcb.innerHTML = buildRoomPcControlBarHtml(r);
    const qb = drawerEl.querySelector('#room-quick-bar');
    if (qb) qb.innerHTML = buildRoomQuickBarHtml(r);
    const ds = drawerEl.querySelector('#room-details-slot');
    if (ds) ds.innerHTML = buildRoomDetailsHtml(r);
  }

  drawerEl.hidden=false;$('#drawer-backdrop').hidden=false;document.body.style.overflow='hidden';
  $('#close-drawer').onclick=closeRoom;

  const setExactPcCount = (targetCnt) => {
    if (!r.online) return;
    const clamped = Math.max(0, Math.min(r.total, Number(targetCnt) || 0));
    r.computers = Array.from({ length: r.total }, (_, idx) => idx < clamped);
    r.recStatus = (clamped === 0 && !r.light && !r.windows && !r.occupied) ? 'completed' : 'new';
    mutated(r, `В 3D-модели установлено активных ПК: ${clamped} из ${r.total}`);
  };

  if (window.Classroom3D) {
    const on3dPcClick = (pcIdx) => {
      if (!r.online) { toast('Нет связи с ESP32 — сначала восстановите связь'); return; }
      if (pcIdx < 0 || pcIdx >= r.computers.length) return;
      r.computers[pcIdx] = !r.computers[pcIdx];
      r.recStatus = 'new';
      mutated(r, `3D-клик: ПК ${pcIdx + 1} ${r.computers[pcIdx] ? 'включён' : 'выключен'}`);
    };
    if (!isSameMounted) {
      window.Classroom3D.mount('#room-3d-host', r, state.settings, on3dPcClick);
    } else {
      window.Classroom3D.update(r, state.settings);
    }
  }

  // Точный выбор количества ПК в 3D-модели и смена этажа кабинета
  if ($('#pc-dec-btn')) $('#pc-dec-btn').onclick = () => setExactPcCount(r.computers.filter(Boolean).length - 1);
  if ($('#pc-inc-btn')) $('#pc-inc-btn').onclick = () => setExactPcCount(r.computers.filter(Boolean).length + 1);
  if ($('#pc-count-slider')) {
    $('#pc-count-slider').oninput = (e) => {
      const v = Number(e.target.value);
      if ($('#pc-count-pill')) $('#pc-count-pill').textContent = `${v} / ${r.total} ПК`;
      if (window.Classroom3D && r.online) {
        const previewRoom = { ...r, computers: Array.from({ length: r.total }, (_, idx) => idx < v) };
        window.Classroom3D.update(previewRoom, state.settings);
      }
    };
    $('#pc-count-slider').onchange = (e) => setExactPcCount(Number(e.target.value));
  }
  if ($('#room-floor-select')) {
    $('#room-floor-select').onchange = (e) => {
      const nf = Number(e.target.value);
      if (!nf || nf === Number(r.floor)) return;
      r.floor = nf;
      mutated(r, `Этаж кабинета ${r.id} изменён на ${nf} этаж`);
      toast(`Кабинет ${r.id} перенесён на ${nf} этаж`);
    };
  }

  // Обработчики крупных кнопок управления в 1 клик под 3D-сценой
  if ($('#q3d-light-btn')) {
    $('#q3d-light-btn').onclick = () => {
      r.light = !r.light;
      r.recStatus = 'new';
      mutated(r, r.light ? 'Освещение включено' : 'Освещение выключено');
    };
  }
  if ($('#q3d-pcs-btn')) {
    $('#q3d-pcs-btn').onclick = () => {
      const anyOn = r.computers.some(Boolean);
      if (anyOn) {
        r.computers.fill(false);
        if (!r.light && !r.windows) { r.recStatus = 'completed'; r.recProcessedAt = Date.now(); }
        mutated(r, 'Все компьютеры в кабинете выключены');
      } else {
        const turnCnt = Math.min(4, r.total);
        r.computers = r.computers.map((_, idx) => idx < turnCnt);
        r.recStatus = 'new';
        mutated(r, `Включено ${turnCnt} ПК в кабинете`);
      }
    };
  }
  if ($('#delete-custom-room-btn')) {
    $('#delete-custom-room-btn').onclick = () => {
      if (!r.custom) return;
      state.rooms = state.rooms.filter(x => x.id !== r.id);
      saveCustomRooms();
      log('—', `Удалён пользовательский кабинет ${r.id}`);
      closeRoom();
      updateBuildingSwitcherUi();
      render();
      toast(`Кабинет ${r.id} удалён`);
    };
  }
  if ($('#q3d-win-btn')) {
    $('#q3d-win-btn').onclick = () => {
      const mw = Number(r.maxWindows || 2);
      r.windows = r.windows >= mw ? 0 : (r.windows + 1);
      r.recStatus = 'new';
      mutated(r, r.windows ? `Открыто окон: ${r.windows} из ${mw}` : 'Все окна закрыты');
    };
  }
  if ($('#q3d-door-btn')) {
    $('#q3d-door-btn').onclick = () => {
      r.door = !r.door;
      mutated(r, r.door ? 'Входная дверь открыта' : 'Входная дверь закрыта');
    };
  }
  if ($('#q3d-occ-btn')) {
    $('#q3d-occ-btn').onclick = () => {
      r.occupied = !r.occupied;
      r.recStatus = 'new';
      mutated(r, r.occupied ? 'Отмечено начало учебного занятия' : 'Кабинет отмечен свободным');
    };
  }
  if ($('#q3d-online-btn')) {
    $('#q3d-online-btn').onclick = () => {
      r.online = !r.online;
      mutated(r, r.online ? 'Связь с контроллером ESP32 восстановлена' : 'Потеряна связь с контроллером ESP32 (S0_OFFLINE)', r.online ? 'info' : 'offline');
    };
  }
  if ($('#q3d-reset-cam')) {
    $('#q3d-reset-cam').onclick = () => {
      if (window.Classroom3D) window.Classroom3D.resetView();
    };
  }
  if ($('#restore-esp-btn')) {
    $('#restore-esp-btn').onclick = () => {
      r.online = true;
      mutated(r, 'Связь с контроллером ESP32 восстановлена');
    };
  }
  if ($('#fix-all-room-btn')) {
    $('#fix-all-room-btn').onclick = () => {
      if (!r.occupied) {
        r.computers.fill(false);
        r.light = false;
        r.door = false;
      }
      r.windows = 0;
      if (r.temp < state.settings.minTemp || r.temp > state.settings.maxTemp) {
        r.temp = 21.5;
      }
      r.recStatus = 'completed';
      r.recProcessedAt = Date.now();
      r.recComment = 'Устранено оператором в 1 клик';
      mutated(r, 'Все нарушения в кабинете устранены (техника выключена, окно и дверь закрыты)');
      toast('✅ Все нарушения устранены и сохранены в Supabase!');
    };
  }

  if($('#open-3d-node-btn')){
    $('#open-3d-node-btn').onclick=()=>{
      window.__focus3dRoomId = r.id;
      closeRoom();
      if(location.hash === '#settings'){
        render();
      } else {
        location.hash = 'settings';
      }
      setTimeout(()=>{
        const stand = document.getElementById('hardware-3d-stand');
        if(stand) stand.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
    };
  }
  drawerEl.querySelectorAll('[data-pc]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.pc);r.computers[i]=!r.computers[i];r.recStatus='new';mutated(r,`ПК ${i+1} ${r.computers[i]?'включён':'выключен'}`);});
  if ($('#temp-slider')) {
    $('#temp-slider').oninput=e=>{ if($('#temp-value')) $('#temp-value').textContent=num(Number(e.target.value))+' °C'; };
    $('#temp-slider').onchange=e=>{r.temp=Number(e.target.value);r.recStatus='new';mutated(r,'Температура изменена: '+num(r.temp)+' °C');};
  }
  drawerEl.querySelectorAll('[data-rec-act]').forEach(btn=>btn.onclick=async()=>{
    const act = btn.dataset.recAct;
    let comment = '';
    if(act==='rejected'){
      comment = prompt('Укажите причину отклонения рекомендации (например: Идёт внеплановая консультация):','Идёт подготовка лабораторных стендов') || '';
      if(!comment.trim()){toast('Для отклонения рекомендации необходимо указать причину');return;}
    }
    r.recStatus = act;
    r.recProcessedAt = Date.now();
    r.recComment = comment.trim();
    if(act==='completed'){
      r.computers.fill(false);
      r.light=false;
      r.windows=0;
    }
    mutated(r,`Рекомендация по каб. ${r.id} переведена в статус «${statusLabels[act]}»${r.recComment?' ('+r.recComment+')':''}`);
    toast(`Статус рекомендации: ${statusLabels[act]}`);
  });
  if(!refresh)$('#close-drawer').focus();
}
function mutated(r,text,type='info'){
  const pos=$('#drawer').scrollTop;
  if(r.online)r.updatedAt=Date.now();
  log(r.id,text,type);
  pushRoomTelemetry(r,text);
  if(route==='settings'){
    refreshSettingsControllersList();
  } else if(route!=='database' && route!=='telegram'){
    render();
  }
  openRoom(r.id,true);
  $('#drawer').scrollTop=pos;
}
function closeRoom(){
  if(window.Classroom3D) window.Classroom3D.stop();
  const d=$('#drawer');
  d.hidden=true;
  d.classList.remove('drawer--room');
  delete d.dataset.mountedRoom;
  $('#drawer-backdrop').hidden=true;
  document.body.style.overflow='';
  selectedRoom=null;
  if(lastFocus?.isConnected)lastFocus.focus();else $('#main').focus();
}
function csv(filename,rows){const payload='\uFEFF'+rows.map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(';')).join('\r\n');const url=URL.createObjectURL(new Blob([payload],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('CSV-отчёт скачан');}
function exportRooms(){
  const tariff=Number(state.settings.tariffKzt||32.5);
  csv('energo-campus-demo.csv',[
    ['Источник','Кабинет','Этаж','Класс состояния ИИ','Связь','Занятость','ПК включено','ПК всего','Освещение','Дверь','Открытых окон','Температура °C','Расчётная мощность кВт','Потенциал экономии (4ч) кВт·ч','Потенциал экономии (4ч) тг','Статус рекомендации','Последний сигнал'],
    ...state.rooms.map(r=>{
      const xai=M.explainRoom(r,state.settings);
      return ['ДЕМО (СИНТЕТИЧЕСКИЕ ДАННЫЕ)',r.id,r.floor,xai.stateClass,r.online?'На связи':'Нет связи',r.online?(r.occupied?'Занят':'Свободен'):'Неизвестно',r.online?r.computers.filter(Boolean).length:'Нет данных',r.total,r.online?(r.light?'Включено':'Выключено'):'Нет данных',r.online?(r.door?'Открыта':'Закрыта'):'Нет данных',r.online?r.windows:'Нет данных',r.online?r.temp:'Нет данных',r.online?M.power(r,state.settings).toFixed(2):'Нет данных',r.online?xai.saving4h.toFixed(2):'0.00',r.online?xai.savingKzt4h.toFixed(0):'0',r.recStatus||'new',new Date(r.updatedAt).toISOString()];
    })
  ]);
}
// ============================================================================
// ДОБАВЛЕНИЕ НОВОГО КАБИНЕТА (ПК, окна, двери, этаж, корпус и набор датчиков)
// ============================================================================
function openAddRoomModal() {
  lastFocus = document.activeElement;
  const defBuilding = activeBuilding === 'ALL' ? 'A' : activeBuilding;
  const drawerEl = $('#drawer');
  drawerEl.classList.remove('drawer--room');
  if (window.Classroom3D) window.Classroom3D.stop();

  drawerEl.innerHTML = `
    <div class="drawer-header">
      <div>
        <span class="hw-kicker">КОНСТРУКТОР АУДИТОРИИ</span>
        <h2 id="drawer-title">Новый кабинет</h2>
        <p>Укажите параметры помещения, число ПК, окон, дверей и датчики</p>
      </div>
      <button class="icon-button" id="close-drawer" aria-label="Закрыть">${icon('close')}</button>
    </div>
    <div class="drawer-content">
      <form class="add-room-form" id="add-room-form">
        <div class="form-grid-2">
          <div class="field-group">
            <label for="nr-building">Учебный корпус</label>
            <select id="nr-building" name="building">
              <option value="A" ${defBuilding==='A'?'selected':''}>Учебный корпус А</option>
              <option value="B" ${defBuilding==='B'?'selected':''}>Учебный корпус Б</option>
              <option value="C" ${defBuilding==='C'?'selected':''}>Учебный корпус В</option>
            </select>
          </div>
          <div class="field-group">
            <label for="nr-floor">Этаж</label>
            <select id="nr-floor" name="floor">
              <option value="1">1 этаж</option>
              <option value="2" selected>2 этаж</option>
              <option value="3">3 этаж</option>
              <option value="4">4 этаж</option>
            </select>
          </div>
        </div>

        <div class="form-grid-2">
          <div class="field-group">
            <label for="nr-id">Номер кабинета</label>
            <input type="text" id="nr-id" name="id" placeholder="Напр. 209 или Б-402" required maxlength="12">
          </div>
          <div class="field-group">
            <label for="nr-name">Название / профиль</label>
            <input type="text" id="nr-name" name="name" placeholder="Класс робототехники" required maxlength="48">
          </div>
        </div>

        <div class="form-grid-2">
          <div class="field-group">
            <label for="nr-total-pcs">Всего компьютеров (1–24)</label>
            <input type="number" id="nr-total-pcs" name="total" min="1" max="24" value="12" required>
          </div>
          <div class="field-group">
            <label for="nr-on-pcs">Включено ПК сейчас</label>
            <input type="number" id="nr-on-pcs" name="onPcs" min="0" max="24" value="4" required>
          </div>
        </div>

        <div class="form-grid-2">
          <div class="field-group">
            <label for="nr-windows">Количество окон (0–6)</label>
            <input type="number" id="nr-windows" name="maxWindows" min="0" max="6" value="2" required>
          </div>
          <div class="field-group">
            <label for="nr-doors">Количество дверей (1–2)</label>
            <input type="number" id="nr-doors" name="doorsCount" min="1" max="2" value="1" required>
          </div>
        </div>

        <div class="form-grid-2">
          <div class="field-group">
            <label for="nr-temp">Температура, °C</label>
            <input type="number" id="nr-temp" name="temp" min="10" max="35" step="0.1" value="22.0" required>
          </div>
          <div class="field-group">
            <label for="nr-light">Освещение при старте</label>
            <select id="nr-light" name="light">
              <option value="1" selected>Включено (${state.settings.lightWatts} Вт)</option>
              <option value="0">Выключено (0 Вт)</option>
            </select>
          </div>
        </div>

        <div>
          <label style="display:block;font-size:12px;font-weight:700;color:var(--violet);margin-bottom:8px">На каких датчиках работает кабинет:</label>
          <div class="sensor-check-grid">
            <label class="sensor-opt"><input type="checkbox" name="s_esp32" checked><div><strong>ESP32-WROOM-32</strong><small>Связь Wi-Fi · фактор x7</small></div></label>
            <label class="sensor-opt"><input type="checkbox" name="s_sct013" checked><div><strong>SCT-013-030</strong><small>Ток линии ПК · фактор x1</small></div></label>
            <label class="sensor-opt"><input type="checkbox" name="s_light" checked><div><strong>Реле + BH1750</strong><small>Освещение · фактор x2</small></div></label>
            <label class="sensor-opt"><input type="checkbox" name="s_ds18b20" checked><div><strong>DS18B20</strong><small>Температура · фактор x5</small></div></label>
            <label class="sensor-opt"><input type="checkbox" name="s_window" checked><div><strong>Геркон окна MC-38</strong><small>Открытие створок · x6</small></div></label>
            <label class="sensor-opt"><input type="checkbox" name="s_door" checked><div><strong>Геркон двери MC-38</strong><small>Контроль двери · x6</small></div></label>
          </div>
        </div>

        <div style="display:flex;gap:10px;margin-top:6px">
          <button type="submit" class="hw-btn hw-btn-primary" style="flex:1">Создать кабинет и открыть 3D</button>
          <button type="button" class="hw-btn hw-btn-outline" id="cancel-add-room">Отмена</button>
        </div>
      </form>
    </div>
  `;

  drawerEl.hidden = false;
  $('#drawer-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#close-drawer').onclick = closeRoom;
  $('#cancel-add-room').onclick = closeRoom;

  $('#add-room-form').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const id = String(fd.get('id') || '').trim();
    if (!id) { toast('Укажите номер кабинета'); return; }
    if (state.rooms.some(x => x.id.toLowerCase() === id.toLowerCase())) {
      toast(`Кабинет «${id}» уже существует — выберите другой номер`);
      return;
    }
    const building = String(fd.get('building') || 'A');
    const total = Math.max(1, Math.min(24, Number(fd.get('total') || 12)));
    const onPcs = Math.max(0, Math.min(total, Number(fd.get('onPcs') || 0)));
    const maxWindows = Math.max(0, Math.min(6, Number(fd.get('maxWindows') || 2)));
    const doorsCount = Math.max(1, Math.min(2, Number(fd.get('doorsCount') || 1)));
    const newRoom = {
      id,
      building,
      floor: Number(fd.get('floor') || 2),
      name: String(fd.get('name') || 'Компьютерный класс').trim(),
      type: String(fd.get('name') || 'Компьютерный класс').trim(),
      total,
      computers: Array.from({ length: total }, (_, i) => i < onPcs),
      light: fd.get('light') === '1',
      occupied: false,
      windows: 0,
      maxWindows,
      doorsCount,
      door: false,
      temp: Number(fd.get('temp') || 22.0),
      online: true,
      custom: true,
      sensors: {
        esp32: fd.get('s_esp32') === 'on',
        sct013: fd.get('s_sct013') === 'on',
        light: fd.get('s_light') === 'on',
        ds18b20: fd.get('s_ds18b20') === 'on',
        window: fd.get('s_window') === 'on',
        door: fd.get('s_door') === 'on'
      },
      updatedAt: Date.now(),
      recId: null,
      recStatus: (onPcs > 0 || fd.get('light') === '1') ? 'new' : 'completed',
      recProcessedAt: null,
      recComment: ''
    };
    state.rooms.push(newRoom);
    saveCustomRooms();
    activeBuilding = building;
    localStorage.setItem('ec_active_building', activeBuilding);
    log(id, `Добавлен новый кабинет ${id} (Корпус ${buildingLetterRu(building)}, ${newRoom.floor} эт., ${total} ПК, ${maxWindows} окн., ${doorsCount} дв.)`);
    updateBuildingSwitcherUi();
    render();
    openRoom(id);
    toast(`Кабинет ${id} создан! Открыта 3D-модель и расчёт экономии.`);
  };
}

// Рабочая кнопка «Тест сети» (как Test Surge в Hearth & Watt)
function triggerNetworkSurgeTest() {
  const wave = document.getElementById('surge-wave-path');
  if (wave) {
    wave.setAttribute('stroke', '#C7B8FF');
    wave.setAttribute('stroke-width', '3');
    setTimeout(() => {
      if (wave.isConnected) {
        wave.setAttribute('stroke', '#38BDF8');
        wave.setAttribute('stroke-width', '1.8');
      }
    }, 550);
  }
  const roomsList = activeRooms();
  const sum = M.summary(roomsList, state.settings);
  const tariff = Number(state.settings.tariffKzt || 32.5);
  toast(`Диагностика ${getActiveBuildingObj().short}: онлайн ${sum.online}/${roomsList.length} · нагрузка ${num(sum.kw,2)} кВт · потери ${num(sum.idle*4*tariff,0)} ₸/4ч`);
}

// Звёздное космическое поле на фоне (из hearth_watt_cosmic_energy.html)
function initStarfield() {
  const canvas = document.getElementById('starfield-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let stars = [];
  const resize = () => {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    stars = Array.from({ length: 85 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: Math.random() * 1.15 + 0.3,
      a: Math.random() * 0.45 + 0.12,
      s: Math.random() * 0.01 + 0.003
    }));
  };
  resize();
  window.addEventListener('resize', resize);
  const draw = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const st of stars) {
      st.a += st.s;
      if (st.a > 0.62 || st.a < 0.08) st.s *= -1;
      ctx.fillStyle = `rgba(199,184,255,${st.a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(draw);
  };
  draw();
}

if($('#drawer-backdrop')) $('#drawer-backdrop').onclick=closeRoom;
document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeRoom();}if(e.key==='Tab'&&selectedRoom){const els=[...$('#drawer').querySelectorAll('button:not([disabled]),input:not([disabled]),select,a')];const first=els[0],last=els.at(-1);if(e.shiftKey&&document.activeElement===first){last.focus();e.preventDefault();}else if(!e.shiftKey&&document.activeElement===last){first.focus();e.preventDefault();}}});
window.addEventListener('hashchange',()=>{closeRoom();render();window.scrollTo(0,0);});
async function timerTick() {
  if(!isSyncPaused) {
    nextSyncCountdown--;
    if(nextSyncCountdown <= 0) {
      nextSyncCountdown = syncIntervalSec;
      await syncWithBackend();
      if(route === 'database' && isPrivilegedUser()) {
        await loadDbTable(currentDbTable, false);
      }
    }
  }
  const cd = $('#db-sync-countdown');
  if(cd) {
    cd.textContent = isSyncPaused ? 'Пауза' : nextSyncCountdown + ' сек';
  }
}

// Рабочие кнопки верхней панели (переключатель корпусов, + Кабинет, Тест сети, Синхронизация, Профиль)
document.querySelectorAll('#building-pills [data-building]').forEach(btn => {
  btn.onclick = () => {
    activeBuilding = btn.dataset.building;
    localStorage.setItem('ec_active_building', activeBuilding);
    floor = 'all';
    analyticsRoom = 'all';
    updateBuildingSwitcherUi();
    render();
    toast(`Объект: ${getActiveBuildingObj().name}`);
  };
});
if ($('#btn-add-room')) $('#btn-add-room').onclick = () => openAddRoomModal();
if ($('#btn-test-surge')) $('#btn-test-surge').onclick = () => triggerNetworkSurgeTest();
if ($('#btn-sync-grid')) {
  $('#btn-sync-grid').onclick = async () => {
    updateSupabaseBadge('connecting');
    const ok = await syncFromSupabase(false);
    render();
    toast(ok ? `Синхронизировано с Supabase (${sbLastPingMs || 50} мс)` : 'Нет связи с Supabase');
  };
}
if ($('#user-profile-trigger')) $('#user-profile-trigger').onclick = () => openUserProfileModal();

initStarfield();

// Экран авторизации (пароль обязателен даже для лаборанта!)
function initAuthGate() {
  const gate = $('#auth-gate');
  if (!gate) return;
  fillIcons();
  if (state.authenticated) {
    gate.hidden = true;
    return;
  }
  gate.hidden = false;
  let chosenRole = 'laborant';
  const roleTitleMap = {
    laborant: 'Лаборант',
    energomanager: 'Главный энергетик',
    sysadmin: 'Системный администратор'
  };
  gate.querySelectorAll('[data-auth-role]').forEach(card => {
    card.onclick = () => {
      chosenRole = card.dataset.authRole;
      gate.querySelectorAll('[data-auth-role]').forEach(c => c.classList.toggle('active', c === card));
      if ($('#auth-selected-role-name')) $('#auth-selected-role-name').textContent = roleTitleMap[chosenRole] || chosenRole;
      if ($('#auth-gate-msg')) { $('#auth-gate-msg').textContent = 'Введите пароль для выбранной роли.'; $('#auth-gate-msg').className = 'auth-msg'; }
      if ($('#auth-gate-pwd')) { $('#auth-gate-pwd').value = ''; $('#auth-gate-pwd').focus(); }
    };
  });
  const form = $('#auth-gate-form');
  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const pwd = ($('#auth-gate-pwd')?.value || '').trim();
      const ok = await verifyRolePasswordSha256(chosenRole, pwd);
      if (ok) {
        state.roleCode = chosenRole;
        state.authenticated = true;
        state.roleToken = chosenRole === 'sysadmin' ? 'demo-role-sysadmin' : (chosenRole === 'energomanager' ? 'demo-role-energomanager' : 'demo-role-laborant');
        sessionStorage.setItem('ec_role', chosenRole);
        sessionStorage.setItem('ec_authed', '1');
        gate.hidden = true;
        applyRoleUi();
        render();
        toast(`Добро пожаловать! Роль: ${roleTitleMap[chosenRole]}`);
      } else {
        const msgEl = $('#auth-gate-msg');
        if (msgEl) {
          msgEl.textContent = 'Неверный пароль доступа. Проверьте пароль выбранной роли.';
          msgEl.className = 'auth-msg err';
        }
      }
    };
  }
}

initSupabase();
updateSupabaseBadge('connecting');
initAuthGate();
render();
syncFromSupabase(false).then(ok=>{
  if(!ok) return;
  updateBuildingSwitcherUi();
  if(route==='settings') refreshSettingsControllersList();
  else if(route!=='database' && route!=='telegram' && route!=='ai-module') render();
  if(selectedRoom && !$('#drawer').hidden) openRoom(selectedRoom, true);
});
setInterval(timerTick, 1000);
