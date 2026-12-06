const M = EnergyModel;
const $ = (s,el=document)=>el.querySelector(s);

// ============================================================================
// РљРѕРЅС„РёРіСѓСЂР°С†РёСЏ Рё РєР»РёРµРЅС‚ РѕР±Р»Р°С‡РЅРѕР№ Р±Р°Р·С‹ РґР°РЅРЅС‹С… Supabase (PostgreSQL 16)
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
let customTableEdits = {};

const CTRL_MAP = {
  '201': { id: 1, mac: '30:AE:A4:01:20:01', ip: '192.168.10.201' },
  '202': { id: 2, mac: '30:AE:A4:01:20:02', ip: '192.168.10.202' },
  '204': { id: 3, mac: '30:AE:A4:01:20:04', ip: '192.168.10.204' },
  '301': { id: 4, mac: '30:AE:A4:01:30:01', ip: '192.168.10.301' },
  '302': { id: 5, mac: '30:AE:A4:01:30:02', ip: '192.168.10.302' },
  '305': { id: 6, mac: '30:AE:A4:01:30:05', ip: '192.168.10.305' }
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
  const badge = document.getElementById('supabase-badge');
  const dot = document.getElementById('sb-dot');
  const text = document.getElementById('sb-text');
  const modeBadge = document.getElementById('db-mode-badge');
  if (modeBadge) {
    modeBadge.innerHTML = '<span class="sb-dot-indicator"></span><b>PostgreSQL 16 В· 14 С‚Р°Р±Р»РёС†</b>';
  }
  if (!badge || !dot || !text) return;

  if (status === 'connecting') {
    badge.style.borderColor = '#d97706';
    badge.style.color = '#92400e';
    badge.style.background = '#fef3c7';
    dot.style.background = '#f59e0b';
    text.textContent = 'Supabase (РЎРёРЅС…СЂРѕРЅРёР·Р°С†РёСЏ...)';
    badge.title = 'Р’С‹РїРѕР»РЅСЏРµС‚СЃСЏ РїРѕРґРєР»СЋС‡РµРЅРёРµ Рє РѕР±Р»Р°С‡РЅРѕР№ РЎРЈР‘Р” Supabase (cvkslffnkjrejxtawxpt.supabase.co)';
  } else if (status === 'error') {
    badge.style.borderColor = '#dc2626';
    badge.style.color = '#991b1b';
    badge.style.background = '#fee2e2';
    dot.style.background = '#ef4444';
    text.textContent = 'Supabase (РќРµС‚ СЃРІСЏР·Рё)';
    badge.title = 'РќРµ СѓРґР°Р»РѕСЃСЊ СЃРІСЏР·Р°С‚СЊСЃСЏ СЃ РѕР±Р»Р°С‡РЅРѕР№ РЎРЈР‘Р” Supabase. РќР°Р¶РјРёС‚Рµ РґР»СЏ РґРёР°РіРЅРѕСЃС‚РёРєРё РїРѕРґРєР»СЋС‡РµРЅРёСЏ.';
  } else {
    badge.style.borderColor = '#23654e';
    badge.style.color = '#173e30';
    badge.style.background = '#eaf5eb';
    dot.style.background = '#22c55e';
    text.textContent = 'Supabase Cloud (Live)';
    badge.title = `РћР±Р»Р°С‡РЅР°СЏ РЎРЈР‘Р” Supabase (PostgreSQL 16 В· 14 С‚Р°Р±Р»РёС† РІ 3РќР¤${sbLastPingMs ? ' В· ' + sbLastPingMs + ' РјСЃ' : ''}). РќР°Р¶РјРёС‚Рµ РґР»СЏ РґРёР°РіРЅРѕСЃС‚РёРєРё СЃРІСЏР·Рё.`;
  }
}

async function autoSeedSupabase() {
  if (!sbClient) return false;
  try {
    const nowIso = new Date().toISOString();
    const seedRooms = M.seed();
    const def = M.defaults;

    // 1. РЈСЃС‚Р°РІРєРё Рё С‚Р°СЂРёС„ (system_settings_tariffs)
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

    // 2. РђРєС‚РёРІРЅР°СЏ РјРѕРґРµР»СЊ РР (ml_models)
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

    // 3. РђСѓРґРёС‚РѕСЂРёРё РєРѕСЂРїСѓСЃР° Рђ (rooms)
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

    // 4. РљРѕРЅС‚СЂРѕР»Р»РµСЂС‹ ESP32 (room_controllers)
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

    // 5. РџРѕС€С‚СѓС‡РЅС‹Р№ СЂРµРµСЃС‚СЂ 72 РџРљ (workstations_devices)
    await Promise.all(seedRooms.flatMap(r=>{
      const on=[],off=[];
      r.computers.forEach((v,idx)=>{(v?on:off).push(`PC-${String(idx+1).padStart(2,'0')}`);});
      const q=[];
      if(on.length)q.push(sbClient.from('workstations_devices').update({rated_watts:def.pcWatts,is_power_on:true,updated_at:nowIso}).eq('room_id',String(r.id)).in('device_code',on));
      if(off.length)q.push(sbClient.from('workstations_devices').update({rated_watts:def.pcWatts,is_power_on:false,updated_at:nowIso}).eq('room_id',String(r.id)).in('device_code',off));
      return q;
    }));

    // 6. РЎРІРµР¶РёРµ Р±Р°Р·РѕРІС‹Рµ Р·Р°РјРµСЂС‹ С‚РµР»РµРјРµС‚СЂРёРё РґР»СЏ РІСЃРµС… 6 Р°СѓРґРёС‚РѕСЂРёР№ (telemetry_measurements)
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

    // 7. Р’РѕСЃСЃС‚Р°РЅРѕРІР»РµРЅРёРµ Р°РєС‚РёРІРЅС‹С… СЂРµРєРѕРјРµРЅРґР°С†РёР№ РґР»СЏ РєР°Р±. 204 Рё 302 (СЃРѕР±Р»СЋРґР°СЏ chk_processed_time)
    const { data: existingRecs } = await sbClient.from('saving_recommendations').select('*').order('recommendation_id', { ascending: true });
    if (existingRecs && existingRecs.length) {
      for (const rec of existingRecs) {
        if (rec.recommendation_id === 1) {
          await sbClient.from('saving_recommendations').update({
            room_id: '204',
            action_text: 'Р’С‹РєР»СЋС‡РёС‚СЊ 4 РџРљ Рё РѕСЃРІРµС‰РµРЅРёРµ РІ СЃРІРѕР±РѕРґРЅРѕРј РєР°Р±. 204',
            expected_saving_kwh: 2.88,
            expected_saving_kzt: 93.60,
            status: 'new',
            processed_at: null,
            operator_comment: null
          }).eq('recommendation_id', 1);
        } else if (rec.recommendation_id === 2) {
          await sbClient.from('saving_recommendations').update({
            room_id: '302',
            action_text: 'Р’С‹РєР»СЋС‡РёС‚СЊ 2 РџРљ Рё Р·Р°РєСЂС‹С‚СЊ РѕРєРЅРѕ РІ СЃРІРѕР±РѕРґРЅРѕРј РєР°Р±. 302',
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
            operator_comment: 'Р—Р°РєСЂС‹С‚Рѕ РїСЂРё СЃР±СЂРѕСЃРµ СЃС‚РµРЅРґР° Seed'
          }).eq('recommendation_id', rec.recommendation_id);
        }
      }
    }

    // 8. Р—Р°РїРёСЃСЊ РІ Р¶СѓСЂРЅР°Р» СЃРѕР±С‹С‚РёР№ (system_events_log)
    await sbClient.from('system_events_log').insert([{
      room_id: null,
      user_id: 3,
      event_type: 'control',
      event_text: 'Р’С‹РїРѕР»РЅРµРЅ РїРѕР»РЅС‹Р№ СЃР±СЂРѕСЃ Р‘Р” Supabase (Seed) Рє СЌС‚Р°Р»РѕРЅРЅРѕРјСѓ СЃРѕСЃС‚РѕСЏРЅРёСЋ 6 Р°СѓРґРёС‚РѕСЂРёР№',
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
    ? `РџСЂСЏРјР°СЏ СЃРІСЏР·СЊ СЃ РѕР±Р»Р°РєРѕРј Р°РєС‚РёРІРЅР° (${currentKey.slice(0, 16)}...${currentKey.slice(-6)}${sbLastPingMs ? ' В· РѕС‚РєР»РёРє ' + sbLastPingMs + ' РјСЃ' : ''})`
    : 'Р’С‹РїРѕР»РЅСЏРµС‚СЃСЏ РїРѕРґРєР»СЋС‡РµРЅРёРµ РёР»Рё РѕС‚СЃСѓС‚СЃС‚РІСѓРµС‚ РґРѕСЃС‚СѓРї Рє СЃРµС‚Рё РРЅС‚РµСЂРЅРµС‚';

  $('#drawer').innerHTML = `
    <div class="drawer-header">
      <div>
        <span class="eyebrow">РћР‘Р›РђР§РќРђРЇ РЎРЈР‘Р” В· SUPABASE CLOUD (POSTGRESQL 16)</span>
        <h2 id="drawer-title">РџРѕРґРєР»СЋС‡РµРЅРёРµ Рє Supabase</h2>
        <p>Р РµР»СЏС†РёРѕРЅРЅР°СЏ Р±Р°Р·Р° РґР°РЅРЅС‹С… РРРЎ В«Р­РЅРµСЂРіРѕРљР°РјРїСѓСЃВ» (14 С‚Р°Р±Р»РёС† РІ 3РќР¤)</p>
      </div>
      <button class="icon-button" id="close-drawer" aria-label="Р—Р°РєСЂС‹С‚СЊ">${icon('close')}</button>
    </div>
    <div class="drawer-content" style="padding:22px 26px">
      <div class="sb-modal-card" id="sb-modal-status-box" style="${sbConnected ? '' : 'background:#fef3c7;border-color:#d97706'}">
        <h4>${icon(sbConnected ? 'check' : 'warning')} РЎС‚Р°С‚СѓСЃ РїРѕРґРєР»СЋС‡РµРЅРёСЏ: ${sbConnected ? 'РђРєС‚РёРІРЅРѕ (Supabase PostgreSQL 16)' : 'РџСЂРѕРІРµСЂРєР° СЃРѕРµРґРёРЅРµРЅРёСЏ...'}</h4>
        <p id="sb-modal-status-text">${esc(maskedStatus)}</p>
      </div>

      <div class="sb-meta-grid">
        <div class="sb-meta-item">
          <small>URL РїСЂРѕРµРєС‚Р° Supabase</small>
          <strong>cvkslffnkjrejxtawxpt.supabase.co</strong>
        </div>
        <div class="sb-meta-item">
          <small>РЎС…РµРјР° Р±Р°Р·С‹ РґР°РЅРЅС‹С…</small>
          <strong>public В· 14 С‚Р°Р±Р»РёС† (3РќР¤, FK REFERENCES)</strong>
        </div>
        <div class="sb-meta-item">
          <small>РџСЂРѕС‚РѕРєРѕР» РѕР±РјРµРЅР°</small>
          <strong>REST API (PostgREST) + WebSockets</strong>
        </div>
        <div class="sb-meta-item">
          <small>Р•РґРёРЅС‹Р№ РєРѕРЅС‚СѓСЂ</small>
          <strong>GitHub Pages + @energocampus_sku_bot</strong>
        </div>
      </div>

      <form id="sb-key-form" style="margin-top:18px">
        <div class="row-edit-field" style="margin-bottom:14px">
          <label>URL РѕР±Р»Р°С‡РЅРѕРіРѕ РїСЂРѕРµРєС‚Р° (Project URL)</label>
          <input type="text" value="${SUPABASE_URL}" readonly style="background:#f2f6f3;color:#23573f;font-weight:500">
        </div>
        <div class="row-edit-field" style="margin-bottom:14px">
          <label>РџСѓР±Р»РёС‡РЅС‹Р№ РєР»СЋС‡ API (<code>publishable / anon key</code>)</label>
          <input type="text" id="sb-key-input" placeholder="sb_publishable_..." value="${esc(currentKey)}" ${!isAdminUser() ? 'readonly' : ''} autocomplete="off" style="font-family:Consolas,monospace;font-size:12px">
          <small style="display:block;color:#6c7e6b;font-size:10px;margin-top:6px;line-height:1.5">
            РџСѓР±Р»РёС‡РЅС‹Р№ РєР»СЋС‡ РѕР±Р»Р°С‡РЅРѕРіРѕ РїСЂРѕРµРєС‚Р° РІСЃС‚СЂРѕРµРЅ РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ вЂ” СЃР°Р№С‚ РЅР° GitHub Pages РїРѕРґРєР»СЋС‡Р°РµС‚СЃСЏ Рє Supabase Р°РІС‚РѕРјР°С‚РёС‡РµСЃРєРё СЃСЂР°Р·Сѓ РїРѕСЃР»Рµ РѕС‚РєСЂС‹С‚РёСЏ СЃС‚СЂР°РЅРёС†С‹.
          </small>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:18px">
          ${isAdminUser() ? `<button type="submit" class="button primary">${icon('check')} РЎРѕС…СЂР°РЅРёС‚СЊ РєР»СЋС‡ Рё СЃРёРЅС…СЂРѕРЅРёР·РёСЂРѕРІР°С‚СЊ</button>` : ''}
          <button type="button" class="button ${!isAdminUser() ? 'primary' : ''}" id="sb-ping-btn">${icon('wifi')} РџСЂРѕРІРµСЂРёС‚СЊ СЃРІСЏР·СЊ (Ping)</button>
          ${isAdminUser() ? `<button type="button" class="button" id="sb-seed-cloud-btn">${icon('reset')} РЎР±СЂРѕСЃРёС‚СЊ 14 С‚Р°Р±Р»РёС† (Seed)</button>` : ''}
        </div>
      </form>

      <div class="note" style="margin-top:20px">
        ${icon('info')}
        <div>
          <strong>Р•РґРёРЅР°СЏ РѕР±Р»Р°С‡РЅР°СЏ Р°СЂС…РёС‚РµРєС‚СѓСЂР°:</strong><br>
          Р›СЋР±РѕРµ РїРµСЂРµРєР»СЋС‡РµРЅРёРµ РџРљ, СЃРІРµС‚Р°, РѕРєРЅР°, С‚РµРјРїРµСЂР°С‚СѓСЂС‹, С‚Р°СЂРёС„Р° РёР»Рё СЃС‚Р°С‚СѓСЃР° СЂРµРєРѕРјРµРЅРґР°С†РёРё РєР°Рє РЅР° СЃР°Р№С‚Рµ, С‚Р°Рє Рё РІ Telegram-Р±РѕС‚Рµ <code>@energocampus_sku_bot</code> РјРіРЅРѕРІРµРЅРЅРѕ Р·Р°РїРёСЃС‹РІР°РµС‚СЃСЏ РІ РѕР±Р»Р°С‡РЅСѓСЋ РЎРЈР‘Р” Supabase (PostgreSQL 16) Рё СЃРѕС…СЂР°РЅСЏРµС‚СЃСЏ РїРѕСЃР»Рµ РѕР±РЅРѕРІР»РµРЅРёСЏ СЃС‚СЂР°РЅРёС†С‹ (<code>F5</code>).
        </div>
      </div>
    </div>
  `;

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
      statusBox.querySelector('h4').innerHTML = `${icon('clock')} Р’С‹РїРѕР»РЅСЏРµС‚СЃСЏ РїРѕРґРєР»СЋС‡РµРЅРёРµ Рє Supabase Cloud...`;
    }
    if (statusText) statusText.textContent = `РћС‚РїСЂР°РІРєР° Р·Р°РїСЂРѕСЃР° Рє ${SUPABASE_URL}/rest/v1/rooms ...`;

    const cloudOk = await syncFromSupabase(false);
    const nowStr = new Date().toLocaleTimeString('ru-RU');
    if (cloudOk) {
      if (statusBox) {
        statusBox.style.background = '#e8f5e9';
        statusBox.style.borderColor = '#23654e';
        statusBox.querySelector('h4').innerHTML = `${icon('check')} РџРѕРґРєР»СЋС‡РµРЅРѕ Рє Supabase Cloud (PostgreSQL 16)!`;
      }
      if (statusText) {
        statusText.innerHTML = `<strong>РЎРІСЏР·СЊ СЃ РѕР±Р»Р°РєРѕРј Р°РєС‚РёРІРЅР° (${nowStr})!</strong> РџРѕР»СѓС‡РµРЅС‹ Р¶РёРІС‹Рµ РґР°РЅРЅС‹Рµ РёР· РїСЂРѕРµРєС‚Р° <code>cvkslffnkjrejxtawxpt</code> (6 РєР°Р±РёРЅРµС‚РѕРІ, 72 РџРљ, 14 С‚Р°Р±Р»РёС† РІ 3РќР¤).`;
      }
      toast('вњ… РџРѕРґРєР»СЋС‡РµРЅРѕ Рє РѕР±Р»Р°С‡РЅРѕР№ Р‘Р” Supabase (PostgreSQL 16)!');
    } else {
      if (statusBox) {
        statusBox.style.background = '#fee2e2';
        statusBox.style.borderColor = '#dc2626';
        statusBox.querySelector('h4').innerHTML = `${icon('warning')} РћС€РёР±РєР° РїРѕРґРєР»СЋС‡РµРЅРёСЏ Рє Supabase Cloud`;
      }
      if (statusText) {
        statusText.textContent = 'РџСЂРѕРІРµСЂСЊС‚Рµ РєРѕСЂСЂРµРєС‚РЅРѕСЃС‚СЊ РїСѓР±Р»РёС‡РЅРѕРіРѕ РєР»СЋС‡Р° API Рё РЅР°Р»РёС‡РёРµ РёРЅС‚РµСЂРЅРµС‚-СЃРѕРµРґРёРЅРµРЅРёСЏ.';
      }
      toast('вљ пёЏ РћС€РёР±РєР° РїРѕРґРєР»СЋС‡РµРЅРёСЏ Рє Supabase Cloud');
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
          statusBox.querySelector('h4').innerHTML = `${icon('check')} РџСЂРѕРІРµСЂРєР° СЃРІСЏР·Рё РїСЂРѕР№РґРµРЅР° (${dt} РјСЃ)`;
        }
        if (statusText) {
          statusText.innerHTML = `РћС‚РІРµС‚ РѕС‚ <code>cvkslffnkjrejxtawxpt.supabase.co</code> РїРѕР»СѓС‡РµРЅ Р·Р° <strong>${dt} РјСЃ</strong>. Р’СЃРµ 14 С‚Р°Р±Р»РёС† СЃРёРЅС…СЂРѕРЅРёР·РёСЂРѕРІР°РЅС‹.`;
        }
        render();
        toast(`вњ… РЎРІСЏР·СЊ СЃ Supabase Cloud Р°РєС‚РёРІРЅР° (${dt} РјСЃ)`);
      } else {
        if (statusBox) {
          statusBox.style.background = '#fee2e2';
          statusBox.style.borderColor = '#dc2626';
          statusBox.querySelector('h4').innerHTML = `${icon('warning')} РќРµС‚ РѕС‚РІРµС‚Р° РѕС‚ Supabase Cloud`;
        }
        toast('вљ пёЏ РќРµ СѓРґР°Р»РѕСЃСЊ РїРѕР»СѓС‡РёС‚СЊ РѕС‚РІРµС‚ РѕС‚ Supabase Cloud');
      }
    };
  }

  if ($('#sb-seed-cloud-btn')) {
    $('#sb-seed-cloud-btn').onclick = async () => {
      if (!isAdminUser()) {
        toast('Р”Р»СЏ РїРѕР»РЅРѕРіРѕ СЃР±СЂРѕСЃР° Р‘Р” С‚СЂРµР±СѓРµС‚СЃСЏ СЂРѕР»СЊ РЎРёСЃС‚РµРјРЅРѕРіРѕ Р°РґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂР°');
        return;
      }
      toast('Р’РѕСЃСЃС‚Р°РЅРѕРІР»РµРЅРёРµ СЌС‚Р°Р»РѕРЅРЅС‹С… РґР°РЅРЅС‹С… РІ Supabase Cloud...');
      await autoSeedSupabase();
      await syncFromSupabase(false);
      if (statusText) {
        statusText.innerHTML = `<strong>РўР°Р±Р»РёС†С‹ СѓСЃРїРµС€РЅРѕ РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅС‹ (Seed)!</strong> Р—Р°РїРёСЃР°РЅС‹ СЌС‚Р°Р»РѕРЅРЅС‹Рµ СЃРѕСЃС‚РѕСЏРЅРёСЏ 6 РєР°Р±РёРЅРµС‚РѕРІ, 72 РџРљ, РєРѕРЅС‚СЂРѕР»Р»РµСЂРѕРІ ESP32, СЂРµРєРѕРјРµРЅРґР°С†РёР№ Рё С‚Р°СЂРёС„Р°.`;
      }
      toast('вњ… Р’СЃРµ 14 С‚Р°Р±Р»РёС† Supabase РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅС‹ Рє РёСЃС…РѕРґРЅРѕРјСѓ Seed!');
      render();
      if (route === 'database') await loadDbTable(currentDbTable, false);
    };
  }
}

function promptSupabaseKey() {
  openSupabaseModal();
}

function setupSupabaseRealtime() {
  if (!sbClient || sbRealtimeSubscribed) return;
  try {
    sbClient.channel('realtime-energocampus')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, () => {
        syncFromSupabase().then((ok) => { if (ok && route !== 'database') render(); });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'workstations_devices' }, () => {
        syncFromSupabase().then((ok) => { if (ok && route !== 'database') render(); });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'telemetry_measurements' }, () => {
        syncFromSupabase().then((ok) => { if (ok && route !== 'database') render(); });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'saving_recommendations' }, () => {
        syncFromSupabase().then((ok) => { if (ok && route !== 'database') render(); });
      })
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

    state.rooms = dbRooms.map(r => {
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

      const roomObj = {
        id: String(r.room_id),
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
      return roomObj;
    });

    if (dbEvents) {
      state.events = dbEvents.map(e => ({
        at: new Date(e.created_at || Date.now()).getTime(),
        room: e.room_id || 'вЂ”',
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
let state={
  rooms:M.seed(),
  settings:{...M.defaults},
  events:[],
  roleCode:(['energomanager','sysadmin'].includes(sessionStorage.getItem('ec_role'))?sessionStorage.getItem('ec_role'):'laborant'),
  roleToken:'demo-role-laborant',
  backendOnline:false,
  modelInfo:{
    version_tag:'v1.2-gbr',
    algorithm_type:'Hybrid Rule-Based + scikit-learn GradientBoostingRegressor',
    metrics:{gbr_model:{MAE_kw:0.0413,RMSE_kw:0.1030,MAPE_active_pct:17.36,R2_score:0.9580},ridge_baseline:{MAE_kw:0.0615,RMSE_kw:0.1329,MAPE_active_pct:22.42,R2_score:0.9300}}
  }
};
let syncIntervalSec = 10;
let nextSyncCountdown = syncIntervalSec;
let isSyncPaused = false;

function isPrivilegedUser(){
  return state.roleCode==='energomanager'||state.roleCode==='sysadmin';
}
function isAdminUser(){
  return state.roleCode==='sysadmin';
}
const ROLE_INFO={
  laborant:{title:'Р”РµР¶СѓСЂРЅС‹Р№ Р»Р°Р±РѕСЂР°РЅС‚',label:'РћРїРµСЂР°С‚РѕСЂ РРРЎ В· РљРѕСЂРїСѓСЃ Рђ',letter:'Р›'},
  energomanager:{title:'Р“Р»Р°РІРЅС‹Р№ СЌРЅРµСЂРіРµС‚РёРє',label:'Р­РЅРµСЂРіРµС‚РёРє В· С‚Р°СЂРёС„С‹ Рё Р‘Р”',letter:'Р­'},
  sysadmin:{title:'РЎРёСЃС‚РµРјРЅС‹Р№ Р°РґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂ',label:'РђРґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂ РРРЎ В· РїРѕР»РЅС‹Р№ РґРѕСЃС‚СѓРї',letter:'Рђ'}
};
function applyRoleUi(){
  const info=ROLE_INFO[state.roleCode]||ROLE_INFO.laborant;
  document.querySelectorAll('.avatar').forEach(a=>a.textContent=info.letter);
  if($('#user-display-name'))$('#user-display-name').textContent=info.title;
  if($('#user-display-role'))$('#user-display-role').textContent=info.label;
  const navDb=$('#nav-item-database');
  if(navDb)navDb.style.display=isPrivilegedUser()?'flex':'none';
}
function cell(v){return esc(v===null||v===undefined?'NULL':(typeof v==='object'?JSON.stringify(v):v));}
function accessDenied(){
  return heading('Р‘Р°Р·Р° РґР°РЅРЅС‹С… РРРЎ','Р Р°Р·РґРµР» РґРѕСЃС‚СѓРїРµРЅ С‚РѕР»СЊРєРѕ СЂРѕР»СЏРј В«Р­РЅРµСЂРіРµС‚РёРєВ» Рё В«РђРґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂВ».')+`<section class="panel"><div class="empty-state">${icon('warning')}<p style="margin:10px 0"><strong>Р”РѕСЃС‚СѓРї Р·Р°РїСЂРµС‰С‘РЅ.</strong> РўРµРєСѓС‰Р°СЏ СЂРѕР»СЊ В«${esc((ROLE_INFO[state.roleCode]||ROLE_INFO.laborant).title)}В» РЅРµ РёРјРµРµС‚ РїСЂР°РІР° РїСЂРѕСЃРјРѕС‚СЂР° Рё СЂРµРґР°РєС‚РёСЂРѕРІР°РЅРёСЏ С‚Р°Р±Р»РёС† Р‘Р”.</p><button class="button primary" id="auth-request-btn">${icon('users')}Р’РѕР№С‚Рё РєР°Рє Р­РЅРµСЂРіРµС‚РёРє / РђРґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂ</button></div></section>`;
}
if(!state.events.length)state.events=[
  {at:Date.now()-2*60000,room:'204',text:'Р’ СЃРІРѕР±РѕРґРЅРѕРј РєР°Р±РёРЅРµС‚Рµ РѕСЃС‚Р°Р»РёСЃСЊ РІРєР»СЋС‡РµРЅС‹ 4 РџРљ Рё СЃРІРµС‚ (СЂРµРєРѕРјРµРЅРґР°С†РёСЏ: РЅРѕРІР°СЏ)',type:'warning'},
  {at:Date.now()-5*60000,room:'302',text:'РўРµРјРїРµСЂР°С‚СѓСЂР° 17,8 В°C. РћРєРЅРѕ РѕС‚РєСЂС‹С‚Рѕ РІ СЃРІРѕР±РѕРґРЅРѕРј РєР»Р°СЃСЃРµ',type:'warning'},
  {at:Date.now()-8*60000,room:'305',text:'РџРѕС‚РµСЂСЏРЅР° СЃРІСЏР·СЊ СЃ РєРѕРЅС‚СЂРѕР»Р»РµСЂРѕРј (S0_OFFLINE, СЂР°СЃС‡С‘С‚ СЌРєРѕРЅРѕРјРёРё Р·Р°Р±Р»РѕРєРёСЂРѕРІР°РЅ)',type:'offline'},
  {at:Date.now()-15*60000,room:'201',text:'РљР°Р±РёРЅРµС‚ РѕС‚РјРµС‡РµРЅ РєР°Рє Р·Р°РЅСЏС‚С‹Р№ (С€С‚Р°С‚РЅРѕРµ Р·Р°РЅСЏС‚РёРµ)',type:'info'}
];
let route='overview',filter='all',floor='all',query='',period='day',analyticsRoom='all',selectedRoom=null,lastFocus=null;
const routeNames={overview:'РћР±Р·РѕСЂ РєР°РјРїСѓСЃР°',rooms:'РљР°Р±РёРЅРµС‚С‹',analytics:'РђРЅР°Р»РёС‚РёРєР°',events:'Р–СѓСЂРЅР°Р» СЃРѕР±С‹С‚РёР№',database:'Р‘Р°Р·Р° РґР°РЅРЅС‹С… (14 С‚Р°Р±Р»РёС†)',telegram:'Telegram-Р±РѕС‚ РРРЎ',settings:'РќР°СЃС‚СЂРѕР№РєРё Рё РґР°С‚С‡РёРєРё',about:'Рћ РїСЂРѕРµРєС‚Рµ'};
const statusLabels={new:'РќРѕРІР°СЏ СЂРµРєРѕРјРµРЅРґР°С†РёСЏ',accepted:'РџСЂРёРЅСЏС‚Р° РІ СЂР°Р±РѕС‚Сѓ',completed:'Р’С‹РїРѕР»РЅРµРЅР° (РїРѕРґС‚РІРµСЂР¶РґРµРЅРѕ)',rejected:'РћС‚РєР»РѕРЅРµРЅР° Р»Р°Р±РѕСЂР°РЅС‚РѕРј'};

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
  const ok=await syncFromSupabase(false);
  if(ok){
    if(route!=='database'&&route!=='settings'&&route!=='telegram')render();
    if(selectedRoom&&!$('#drawer').hidden)openRoom(selectedRoom,true);
  }
}

async function pushRoomTelemetry(r, noteText){
  if(!sbClient)initSupabase();
  if(!sbClient){toast('РќРµС‚ СЃРІСЏР·Рё СЃ Supabase вЂ” РёР·РјРµРЅРµРЅРёРµ РЅРµ СЃРѕС…СЂР°РЅРµРЅРѕ');updateSupabaseBadge('error');return false;}
  try{
    const nowIso=new Date().toISOString();
    const activeCount=r.computers?r.computers.filter(Boolean).length:0;
    const powerKw=r.online?Number((M.power(r,state.settings)||0).toFixed(2)):0;
    const xai=M.explainRoom(r,state.settings);
    const meta=CTRL_MAP[r.id]||{id:1};
    const onCodes=[],offCodes=[];
    (r.computers||[]).forEach((on,i)=>{(on?onCodes:offCodes).push(`PC-${String(i+1).padStart(2,'0')}`);});
    const ops=[
      sbClient.from('rooms').update({current_state:xai.stateClass}).eq('room_id',r.id),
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
    if(bad){console.warn('[Supabase write error]',bad.error);toast('РћС€РёР±РєР° Р·Р°РїРёСЃРё РІ Supabase: '+(bad.error.message||'').slice(0,90));updateSupabaseBadge('error');return false;}
    sbConnected=true;updateSupabaseBadge('connected');
    return true;
  }catch(err){
    console.warn('[Supabase Live Update Error]:',err);
    updateSupabaseBadge('error');
    return false;
  }
}

function heading(title,sub,actions=''){return `<div class="page-heading"><div><div class="eyebrow">Р­РќР•Р Р“РРЇ РџРћР” РљРћРќРўР РћР›Р•Рњ</div><h1>${title}</h1><p>${sub}</p></div><div class="heading-actions">${actions}</div></div>`;}
function dateButton(){return `<span class="date-pill">${icon('clock')}${new Date().toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'})}</span>`;}
function metrics(){
  const s=M.summary(state.rooms,state.settings);
  const tariff=Number(state.settings.tariffKzt||32.5);
  return `<div class="metrics">
<article class="metric metric-clickable" id="metric-power-card" title="РќР°Р¶РјРёС‚Рµ РґР»СЏ РїРµСЂРµС…РѕРґР° Рє СЃРїРёСЃРєСѓ РєР°Р±РёРЅРµС‚РѕРІ"><div class="metric-label">Р Р°СЃС‡С‘С‚РЅР°СЏ РјРѕС‰РЅРѕСЃС‚СЊ<span class="metric-icon">${icon('bolt')}</span></div><div class="metric-value">${num(s.kw,2)}<span>РєР’С‚</span></div><div class="metric-footer"><span class="green-dot"></span>${s.online} РёР· ${state.rooms.length} РєРѕРЅС‚СЂРѕР»Р»РµСЂРѕРІ РЅР° СЃРІСЏР·Рё ${icon('arrow')}</div></article>
<article class="metric metric-clickable" id="metric-pcs-card" title="РќР°Р¶РјРёС‚Рµ РґР»СЏ РїРµСЂРµС…РѕРґР° Рє СЃРїРёСЃРєСѓ РєР°Р±РёРЅРµС‚РѕРІ"><div class="metric-label">Р’РєР»СЋС‡РµРЅРѕ РєРѕРјРїСЊСЋС‚РµСЂРѕРІ<span class="metric-icon">${icon('pc')}</span></div><div class="metric-value">${s.pcs}<span>/ ${s.total}</span></div><div class="metric-footer">${s.unknown} РџРљ Р±РµР· Р°РєС‚СѓР°Р»СЊРЅС‹С… РґР°РЅРЅС‹С… ${icon('arrow')}</div></article>
<article class="metric metric-clickable" id="metric-alerts-card" title="РќР°Р¶РјРёС‚Рµ РґР»СЏ С„РёР»СЊС‚СЂР°С†РёРё РєР°Р±РёРЅРµС‚РѕРІ, С‚СЂРµР±СѓСЋС‰РёС… РІРЅРёРјР°РЅРёСЏ"><div class="metric-label">РўСЂРµР±СѓСЋС‚ РІРЅРёРјР°РЅРёСЏ<span class="metric-icon amber-icon">${icon('warning')}</span></div><div class="metric-value">${new Set(s.alerts.map(a=>a.room)).size}<span>РєР°Р±РёРЅРµС‚Р°</span></div><div class="metric-footer"><span class="amber-dot"></span>${s.alerts.length} Р°РєС‚РёРІРЅС‹С… РїСЂРµРґСѓРїСЂРµР¶РґРµРЅРёСЏ ${icon('arrow')}</div></article>
<article class="metric metric-green metric-clickable" id="metric-saving-card" title="РќР°Р¶РјРёС‚Рµ РґР»СЏ РїРµСЂРµС…РѕРґР° Рє Р°РЅР°Р»РёС‚РёРєРµ Рё СЂР°СЃС‡С‘С‚Сѓ СЌРєРѕРЅРѕРјРёРё РІ С‚РµРЅРіРµ"><div class="metric-label">РџРѕС‚РµРЅС†РёР°Р» СЌРєРѕРЅРѕРјРёРё<span class="metric-icon">${icon('leaf')}</span></div><div class="metric-value">${num(s.idle,2)}<span>РєР’С‚В·С‡ / С‡Р°СЃ</span></div><div class="metric-footer">в‰€ ${num(s.idle*tariff,0)} С‚Рі/С‡ (Р·Р° 4 С‡: ${num(s.idle*4*tariff,0)} С‚Рі) ${icon('arrow')}</div></article></div>`;
}
const profiles={day:{current:[.25,.22,.2,.2,.2,.25,.3,.65,2.4,3.8,3.2,4.1,3.5,4.4,3.5,3.2,2.5,1.7,1.2,.5,.3,.25,.23,.2],base:[.8,.8,.7,.7,.7,.8,.9,1.6,3.2,4.8,4.2,5.3,4.6,5.4,4.6,4.2,3.6,2.8,2.3,1.6,1.4,1.2,1.1,.9],labels:['00:00','04:00','08:00','12:00','16:00','20:00','23:00'],unit:'РєР’С‚',title:'РџРѕС‚СЂРµР±Р»РµРЅРёРµ Р·Р° СЃСѓС‚РєРё'},week:{current:[24,28,26,30,22,9,7],base:[34,38,35,41,33,16,13],labels:['РџРЅ','Р’С‚','РЎСЂ','Р§С‚','РџС‚','РЎР±','Р’СЃ'],unit:'РєР’С‚В·С‡',title:'РџРѕС‚СЂРµР±Р»РµРЅРёРµ Р·Р° РЅРµРґРµР»СЋ'}};
function getScaledProfile(){
  const raw = profiles[period];
  if(analyticsRoom==='all') return {current:raw.current,base:raw.base,labels:raw.labels,unit:raw.unit,title:raw.title,max:period==='day'?6:50};
  const r = state.rooms.find(x=>x.id===analyticsRoom);
  const share = r ? (r.total / 72) : (12 / 72);
  return {
    current:raw.current.map(v=>Number((v*share).toFixed(2))),
    base:raw.base.map(v=>Number((v*share).toFixed(2))),
    labels:raw.labels,
    unit:raw.unit,
    title:`${raw.title} (РєР°Р±. ${analyticsRoom})`,
    max:period==='day'?1.5:12
  };
}
function chart(useRoomFilter=false){
  const p = useRoomFilter ? getScaledProfile() : {...profiles[period],max:period==='day'?6:50};
  const max=p.max,W=760,H=180,x=i=>i/(p.current.length-1)*W,y=v=>H-Math.min(v,max)/max*H,line=arr=>arr.map((v,i)=>(i?'L':'M')+x(i).toFixed(1)+','+y(v).toFixed(1)).join(' ');
  return `<div class="chart-wrap"><div class="chart-scale">${[max,max*.75,max*.5,max*.25,0].map(n=>`<span>${num(n,n%1?1:0)}</span>`).join('')}</div><div class="chart-plot"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${p.title}. РЎРёРЅС‚РµС‚РёС‡РµСЃРєРёР№ РґРµРјРѕРЅСЃС‚СЂР°С†РёРѕРЅРЅС‹Р№ СЃС†РµРЅР°СЂРёР№: С„Р°РєС‚РёС‡РµСЃРєРѕРµ Рё Р±Р°Р·РѕРІРѕРµ РїРѕС‚СЂРµР±Р»РµРЅРёРµ." preserveAspectRatio="none">${[0,45,90,135,180].map(y=>`<path d="M0 ${y}H760" stroke="#e9eeea" stroke-dasharray="4 4"/>`).join('')}<path d="${line(p.current)} L760,180 L0,180 Z" fill="#e4f2e7"/><path d="${line(p.base)}" fill="none" stroke="#b7c4bc" stroke-width="2" stroke-dasharray="6 6"/><path d="${line(p.current)}" fill="none" stroke="#24836a" stroke-width="3" stroke-linejoin="round"/>${p.current.map((v,i)=>`<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="#24836a" opacity="0"><title>${period==='day'?String(i).padStart(2,'0')+':00':p.labels[i]}: ${num(v,2)} ${p.unit}</title></circle>`).join('')}</svg><div class="chart-x">${p.labels.map(l=>`<span>${l}</span>`).join('')}</div></div></div>`;
}
function chartCard(withRoomSelect=false){
  const p = withRoomSelect ? getScaledProfile() : profiles[period];
  const roomSelectHtml = withRoomSelect ? `<select id="analytics-room-select" aria-label="Р’С‹Р±РѕСЂ РєР°Р±РёРЅРµС‚Р° РґР»СЏ РіСЂР°С„РёРєР°"><option value="all" ${analyticsRoom==='all'?'selected':''}>Р’СЃРµ РєР°Р±РёРЅРµС‚С‹ РєРѕСЂРїСѓСЃР° Рђ</option>${state.rooms.map(r=>`<option value="${r.id}" ${analyticsRoom===r.id?'selected':''}>РљР°Р±РёРЅРµС‚ ${r.id} (${r.name})</option>`).join('')}</select>` : '';
  return `<section class="panel energy-panel"><div class="panel-heading"><div><h2>РџРѕС‚СЂРµР±Р»РµРЅРёРµ СЌРЅРµСЂРіРёРё <span class="unit-label">${p.unit}</span></h2><p>Р”РёРЅР°РјРёРєР° РЅР°РіСЂСѓР·РєРё Р·Р° ${period==='day'?'СЃСѓС‚РєРё (24 С‡)':'РЅРµРґРµР»СЋ (7 РґРЅ.)'} ${withRoomSelect&&analyticsRoom!=='all'?`В· РљР°Р±РёРЅРµС‚ ${analyticsRoom}`:'В· РљРѕСЂРїСѓСЃ Рђ'}</p></div><div class="analytics-controls">${roomSelectHtml}<div class="segmented" aria-label="РџРµСЂРёРѕРґ РіСЂР°С„РёРєР°"><button data-period="day" class="${period==='day'?'active':''}">РЎСѓС‚РєРё</button><button data-period="week" class="${period==='week'?'active':''}">РќРµРґРµР»СЏ</button></div></div></div>${chart(withRoomSelect)}<div class="chart-footer"><div class="legend"><span><i class="legend-green"></i>РЎ СЌРЅРµСЂРіРѕРєРѕРЅС‚СЂРѕР»РµРј РРРЎ</span><span><i class="legend-dash"></i>Р‘Р°Р·РѕРІС‹Р№ РїСЂРѕРіРЅРѕР· f_ML(X) Р±РµР· РєРѕРЅС‚СЂРѕР»СЏ</span></div><span class="chart-demo">РЎРёРЅС‚РµС‚РёС‡РµСЃРєРёР№ РґРµРјРѕРЅСЃС‚СЂР°С†РёРѕРЅРЅС‹Р№ СЂСЏРґ</span></div></section>`;
}
function alertPanel(){const a=M.alerts(state.rooms,state.settings);return `<section class="panel alert-panel"><div class="panel-heading"><h2>РћР±СЂР°С‚РёС‚Рµ РІРЅРёРјР°РЅРёРµ <span class="count-badge">${a.length}</span></h2><span class="status-orbit">${icon('bell')}</span></div><div class="alert-list">${a.length?a.slice(0,3).map(x=>`<button class="alert-item" data-open="${x.room}"><span class="alert-symbol ${x.severity==='neutral'?'neutral':''}">${icon(x.type==='offline'?'offline':x.type==='temperature'?'temp':'bolt')}</span><span><strong>РљР°Р±РёРЅРµС‚ ${x.room}</strong><span>${x.title}</span><small>${x.description}</small></span>${icon('arrow')}</button>`).join(''):`<div class="all-clear">${icon('check')}Р’СЃРµ РєР°Р±РёРЅРµС‚С‹ РІ РїРѕСЂСЏРґРєРµ</div>`}</div><button class="panel-link" data-alerts>Р’СЃРµ РїСЂРµРґСѓРїСЂРµР¶РґРµРЅРёСЏ ${icon('arrow')}</button></section>`;}
function roomCard(r){const a=M.alerts([r],state.settings),n=r.computers.filter(Boolean).length,kw=M.power(r,state.settings),status=!r.online?'РќРµС‚ СЃРІСЏР·Рё':a.length?'РўСЂРµР±СѓРµС‚ РІРЅРёРјР°РЅРёСЏ':r.occupied?'РРґС‘С‚ Р·Р°РЅСЏС‚РёРµ':'Р’СЃС‘ РІ РїРѕСЂСЏРґРєРµ';return `<button class="room-card ${!r.online?'room-offline':a.length?'room-warning':''}" data-open="${r.id}"><div class="room-top"><span class="room-number">${icon('door')}<strong>${r.id}</strong></span><span class="badge ${!r.online?'badge-gray':a.length?'badge-amber':r.occupied?'badge-blue':'badge-green'}"><i></i>${status}</span></div><div class="room-name">${r.name}</div><div class="room-sensors"><div><span>${icon('pc')}РљРѕРјРїСЊСЋС‚РµСЂС‹</span><strong>${r.online?`${n}<small> / ${r.total}</small>`:'вЂ”'}</strong></div><div><span>${icon('light')}РћСЃРІРµС‰РµРЅРёРµ</span><strong class="${r.online&&r.light?'on-value':''}">${r.online?(r.light?'Р’РєР»СЋС‡РµРЅРѕ':'Р’С‹РєР»СЋС‡РµРЅРѕ'):'вЂ”'}</strong></div><div><span>${icon('temp')}РўРµРјРїРµСЂР°С‚СѓСЂР°</span><strong class="${r.online&&(r.temp<state.settings.minTemp||r.temp>state.settings.maxTemp)?'text-amber':''}">${r.online?num(r.temp)+'В°C':'вЂ”'}</strong></div></div><div class="room-mini"><span>${icon('door')}${r.online?(r.door?'РћС‚РєСЂС‹С‚Р°':'Р—Р°РєСЂС‹С‚Р°'):'РќРµС‚ РґР°РЅРЅС‹С…'}</span><span class="${r.online&&r.windows?'text-amber':''}">${icon('window')}${r.online?(r.windows?'РћРєРЅРѕ РѕС‚РєСЂС‹С‚Рѕ':'РћРєРЅР° Р·Р°РєСЂС‹С‚С‹'):'РќРµС‚ РґР°РЅРЅС‹С…'}</span></div><div class="room-bottom"><span>${icon('bolt')}<strong>${kw===null?'вЂ”':num(kw,2)}</strong>${kw===null?'РќРµС‚ С‚РµР»РµРјРµС‚СЂРёРё':'РєР’С‚'}</span><span>${r.floor} СЌС‚Р°Р¶ ${icon('arrow')}</span></div></button>`;}
function filteredRooms(){return state.rooms.filter(r=>(floor==='all'||r.floor===Number(floor))&&(!query||`${r.id} ${r.name}`.toLowerCase().includes(query.toLowerCase()))&&(filter==='all'||(filter==='attention'&&M.alerts([r],state.settings).length)||(filter==='active'&&r.online&&r.occupied)||(filter==='free'&&r.online&&!r.occupied)));}
function roomsSection(full=false){const list=filteredRooms();return `<section class="rooms-section"><div class="rooms-title"><div><h2>${full?'Р’СЃРµ РєР°Р±РёРЅРµС‚С‹':'РЎРѕСЃС‚РѕСЏРЅРёРµ РєР°Р±РёРЅРµС‚РѕРІ'} <span class="plain-count">${state.rooms.length}</span></h2><p>Р’СЃС‘ РІР°Р¶РЅРѕРµ Рѕ РєР°Р¶РґРѕРј РєР°Р±РёРЅРµС‚Рµ вЂ” РІ РѕРґРЅРѕРј РјРµСЃС‚Рµ</p></div><div class="room-tools"><label class="search-box">${icon('search')}<input id="room-search" placeholder="РќР°Р№С‚Рё РєР°Р±РёРЅРµС‚" aria-label="РќР°Р№С‚Рё РєР°Р±РёРЅРµС‚" value="${esc(query)}"></label><select id="floor-filter" aria-label="Р­С‚Р°Р¶"><option value="all" ${floor==='all'?'selected':''}>Р’СЃРµ СЌС‚Р°Р¶Рё</option><option value="2" ${floor==='2'?'selected':''}>2 СЌС‚Р°Р¶</option><option value="3" ${floor==='3'?'selected':''}>3 СЌС‚Р°Р¶</option></select></div></div><div class="room-tabs" role="group" aria-label="РЎРѕСЃС‚РѕСЏРЅРёРµ РєР°Р±РёРЅРµС‚РѕРІ">${[['all','Р’СЃРµ РєР°Р±РёРЅРµС‚С‹'],['attention','РўСЂРµР±СѓСЋС‚ РІРЅРёРјР°РЅРёСЏ'],['active','РРґС‘С‚ Р·Р°РЅСЏС‚РёРµ'],['free','РЎРІРѕР±РѕРґРЅС‹Рµ']].map(([v,l])=>`<button class="${filter===v?'active':''}" data-filter="${v}">${l}${v==='attention'?`<span>${new Set(M.alerts(state.rooms,state.settings).map(a=>a.room)).size}</span>`:''}</button>`).join('')}</div><div class="room-grid" id="room-grid">${list.length?list.map(roomCard).join(''):'<div class="empty-state">РљР°Р±РёРЅРµС‚С‹ РЅРµ РЅР°Р№РґРµРЅС‹. РР·РјРµРЅРёС‚Рµ РїРѕРёСЃРє РёР»Рё С„РёР»СЊС‚СЂ.</div>'}</div></section>`;}
function overview(){return heading('РћР±Р·РѕСЂ РєР°РјРїСѓСЃР°','РЎР»РµРґРёС‚Рµ Р·Р° РєР°Р±РёРЅРµС‚Р°РјРё. Р—Р°РјРµС‡Р°Р№С‚Рµ РїРѕС‚РµСЂРё. РЎРѕС…СЂР°РЅСЏР№С‚Рµ СЌРЅРµСЂРіРёСЋ.',dateButton()+`<button class="button" data-export>${icon('download')}РћС‚С‡С‘С‚</button>`)+metrics()+`<div class="insight-row">${chartCard(false)}${alertPanel()}</div>`+roomsSection();}
function analytics(){
  const s=M.summary(state.rooms,state.settings);
  const tariff=Number(state.settings.tariffKzt||32.5);
  const vals=state.rooms.filter(r=>r.online).sort((a,b)=>M.power(b,state.settings)-M.power(a,state.settings));
  const selectedRoomObj = analyticsRoom!=='all' ? state.rooms.find(r=>r.id===analyticsRoom) : null;
  const targetIdleKw = selectedRoomObj ? (selectedRoomObj.online && !selectedRoomObj.occupied ? M.power(selectedRoomObj,state.settings) : 0) : s.idle;
  const targetSavings4h = targetIdleKw * 4;
  const targetKzt4h = targetSavings4h * tariff;
  const gm = state.modelInfo?.metrics?.gbr_model || {MAE_kw:0.0413,RMSE_kw:0.1030,MAPE_active_pct:17.36,R2_score:0.9580};
  const rm = state.modelInfo?.metrics?.ridge_baseline || {MAE_kw:0.0615,RMSE_kw:0.1329,MAPE_active_pct:22.42,R2_score:0.9300};
  return heading('РђРЅР°Р»РёС‚РёРєР° СЌРЅРµСЂРіРѕРїРѕС‚СЂРµР±Р»РµРЅРёСЏ','РќР°РіСЂСѓР·РєР° РїРѕ РєР°Р±РёРЅРµС‚Р°Рј, РёРЅС‚РµР»Р»РµРєС‚СѓР°Р»СЊРЅР°СЏ РѕС†РµРЅРєР° Рё РїРѕС‚РµРЅС†РёР°Р» СЌРєРѕРЅРѕРјРёРё РІ РєР’С‚В·С‡ Рё С‚РµРЅРіРµ.',`<button class="button" id="adapt-model-btn">${icon('chip')}РђРґР°РїС‚РёСЂРѕРІР°С‚СЊ РјРѕРґРµР»СЊ РР</button><button class="button" data-export>${icon('download')}РЎРєР°С‡Р°С‚СЊ CSV</button>`)
    +metrics()
    +chartCard(true)
    +`<div class="analytics-lower"><section class="panel"><div class="panel-heading"><div><h2>РќР°РіСЂСѓР·РєР° РїРѕ РєР°Р±РёРЅРµС‚Р°Рј</h2><p>Р Р°СЃС‡С‘С‚ РїРѕ С‚РµРєСѓС‰РµРјСѓ СЃРѕСЃС‚РѕСЏРЅРёСЋ СѓСЃС‚СЂРѕР№СЃС‚РІ Рё РјРѕРґРµР»Рё РР (${esc(state.modelInfo.version_tag)})</p></div></div><div class="bars">${vals.map(r=>`<button class="bar-row" data-open="${r.id}"><strong>РљР°Р±РёРЅРµС‚ ${r.id}</strong><span class="bar-track"><i style="width:${Math.max(1,M.power(r,state.settings)/Math.max(s.kw,0.01)*100)}%"></i></span><span>${num(M.power(r,state.settings),2)} РєР’С‚</span></button>`).join('')}</div></section><section class="panel saving-card"><span class="large-leaf">${icon('leaf')}</span><h2>Р§С‚Рѕ РјРѕР¶РЅРѕ СЃСЌРєРѕРЅРѕРјРёС‚СЊ? (${analyticsRoom==='all'?'РљРѕСЂРїСѓСЃ Рђ':'РљР°Р±. '+analyticsRoom})</h2><p>РџСЂРё РѕС‚РєР»СЋС‡РµРЅРёРё С‚РµС…РЅРёРєРё РІ СЃРІРѕР±РѕРґРЅС‹С… Р°СѓРґРёС‚РѕСЂРёСЏС… РїРѕ СЂРµРєРѕРјРµРЅРґР°С†РёРё РРРЎ:</p><div class="saving-number">${num(targetSavings4h,2)} <span>РєР’С‚В·С‡ Р·Р° 4 С‡Р°СЃР° (РїРѕ ${num(targetIdleKw,2)} РєР’С‚В·С‡/С‡)</span></div><div class="kzt-pill">в‰€ ${num(targetKzt4h,0)} С‚Рі Р·Р° 4 С‡ (${num(targetIdleKw*tariff,1)} С‚Рі/С‡ РїСЂРё С‚Р°СЂРёС„Рµ ${num(tariff,2)} С‚Рі/РєР’С‚В·С‡)</div><p class="small-text">Р Р°СЃС‡С‘С‚ РІС‹РїРѕР»РЅРµРЅ РїРѕ С„РѕСЂРјСѓР»Рµ (1.1): О”C = О”W В· C_С‚Р°СЂ. Р Р°СЃС‡С‘С‚РЅС‹Р№ С‚Р°СЂРёС„: ${num(tariff,2)} С‚Рі/РєР’С‚В·С‡ (С‚Р°Р±Р»РёС†Р° system_settings_tariffs).</p></section></div>`
    +`<section class="panel metrics-table-box"><div class="panel-heading" style="padding:0 0 12px"><div><h2>Р’РµСЂРёС„РёРєР°С†РёСЏ СЂРµРіСЂРµСЃСЃРёРѕРЅРЅРѕР№ РјРѕРґРµР»Рё РР (scikit-learn)</h2><p>РЎСЂР°РІРЅРµРЅРёРµ Р°РЅСЃР°РјР±Р»СЏ GradientBoostingRegressor Рё Р»РёРЅРµР№РЅРѕР№ СЂРµРіСЂРµСЃСЃРёРё Ridge РЅР° СЃРёРЅС‚РµС‚РёС‡РµСЃРєРѕР№ РІС‹Р±РѕСЂРєРµ (14 СЃСѓС‚РѕРє, 2016 С‚РѕС‡РµРє)</p></div><span class="badge badge-green">РђРєС‚РёРІРЅР°: ${esc(state.modelInfo.version_tag)}</span></div><div class="table-scroll" style="margin-top:8px"><table><thead><tr><th>РњРѕРґРµР»СЊ РїСЂРѕРіРЅРѕР·РёСЂРѕРІР°РЅРёСЏ Р±Р°Р·РѕРІРѕР№ РЅР°РіСЂСѓР·РєРё f_ML(X)</th><th>MAE, РєР’С‚</th><th>RMSE, РєР’С‚</th><th>MAPE (Р°РєС‚РёРІ.), %</th><th>РљРѕСЌС„С„РёС†РёРµРЅС‚ РґРµС‚РµСЂРјРёРЅР°С†РёРё RВІ</th></tr></thead><tbody><tr><td><strong>GradientBoostingRegressor (РѕСЃРЅРѕРІРЅР°СЏ РјРѕРґРµР»СЊ РРРЎ)</strong></td><td>${num(gm.MAE_kw,4)}</td><td>${num(gm.RMSE_kw,4)}</td><td>${num(gm.MAPE_active_pct,2)} %</td><td>${num(gm.R2_score,4)}</td></tr><tr><td>Ridge Regression (Р±Р°Р·РѕРІР°СЏ Р»РёРЅРµР№РЅР°СЏ РјРѕРґРµР»СЊ СЃСЂР°РІРЅРµРЅРёСЏ)</td><td>${num(rm.MAE_kw,4)}</td><td>${num(rm.RMSE_kw,4)}</td><td>${num(rm.MAPE_active_pct,2)} %</td><td>${num(rm.R2_score,4)}</td></tr></tbody></table></div></section>`
    +`<div class="note">${icon('info')}РўРµРєСѓС‰Р°СЏ РјРѕС‰РЅРѕСЃС‚СЊ СЂР°СЃСЃС‡РёС‚Р°РЅР° РїРѕ РјРѕРґРµР»Рё: РџРљ вЂ” ${state.settings.pcWatts} Р’С‚, РѕСЃРІРµС‰РµРЅРёРµ РєР°Р±РёРЅРµС‚Р° вЂ” ${state.settings.lightWatts} Р’С‚, С‚Р°СЂРёС„ вЂ” ${num(tariff,2)} С‚Рі/РєР’С‚В·С‡. Р’СЂРµРјРµРЅРЅС‹Рµ СЂСЏРґС‹ СЏРІР»СЏСЋС‚СЃСЏ СЃРёРЅС‚РµС‚РёС‡РµСЃРєРёРјРё РґРµРјРѕРЅСЃС‚СЂР°С†РёРѕРЅРЅС‹РјРё РґР°РЅРЅС‹РјРё Рё РЅРµ РІС‹РґР°СЋС‚СЃСЏ Р·Р° РїРѕРєР°Р·Р°РЅРёСЏ С„РёР·РёС‡РµСЃРєРёС… СЃС‡С‘С‚С‡РёРєРѕРІ.</div>`;
}
function events(){return heading('Р–СѓСЂРЅР°Р» СЃРѕР±С‹С‚РёР№','РџСЂРµРґСѓРїСЂРµР¶РґРµРЅРёСЏ, СЂРµРєРѕРјРµРЅРґР°С†РёРё РР Рё РґРµР№СЃС‚РІРёСЏ РѕРїРµСЂР°С‚РѕСЂР° РІ СЃРёСЃС‚РµРјРµ.',`<button class="button" id="export-events">${icon('download')}Р­РєСЃРїРѕСЂС‚ Р¶СѓСЂРЅР°Р»Р°</button>`)+`<section class="panel"><div class="panel-heading"><h2>РђРєС‚РёРІРЅС‹Рµ РїСЂРµРґСѓРїСЂРµР¶РґРµРЅРёСЏ</h2><span class="demo-badge">${M.alerts(state.rooms,state.settings).length} СЃРѕР±С‹С‚РёР№</span></div><div class="event-alerts">${M.alerts(state.rooms,state.settings).map(a=>`<button class="event-alert" data-open="${a.room}"><span class="alert-symbol ${a.severity==='neutral'?'neutral':''}">${icon(a.type==='offline'?'offline':'warning')}</span><span><strong>РљР°Р±РёРЅРµС‚ ${a.room} В· ${a.title}</strong><small>${a.description}</small></span>${icon('arrow')}</button>`).join('')||'<div class="empty-state">РђРєС‚РёРІРЅС‹С… РїСЂРµРґСѓРїСЂРµР¶РґРµРЅРёР№ РЅРµС‚</div>'}</div></section><section class="panel history-panel"><div class="panel-heading"><h2>РСЃС‚РѕСЂРёСЏ РёР·РјРµРЅРµРЅРёР№</h2><span class="muted">РџРѕСЃР»РµРґРЅРёРµ 200 СЃРѕР±С‹С‚РёР№</span></div><div class="table-scroll"><table><thead><tr><th>Р’СЂРµРјСЏ</th><th>РљР°Р±РёРЅРµС‚</th><th>РЎРѕР±С‹С‚РёРµ</th><th>РўРёРї</th></tr></thead><tbody>${state.events.map(e=>`<tr><td>${time(e.at)}<small>${new Date(e.at).toLocaleDateString('ru-RU')}</small></td><td><button class="table-link" data-open="${esc(e.room)}">${e.room==='вЂ”'?'РЎРёСЃС‚РµРјР°':'РљР°Р±РёРЅРµС‚ '+esc(e.room)}</button></td><td>${esc(e.text)}</td><td><span class="badge ${e.type==='warning'?'badge-amber':e.type==='offline'?'badge-gray':'badge-green'}">${e.type==='warning'?'Р’РЅРёРјР°РЅРёРµ':e.type==='offline'?'РќРµС‚ СЃРІСЏР·Рё':'РРЅС„РѕСЂРјР°С†РёСЏ'}</span></td></tr>`).join('')}</tbody></table></div></section>`;}
function settings(){
  const tariff=Number(state.settings.tariffKzt||32.5);
  return heading('РќР°СЃС‚СЂРѕР№РєРё Рё РґР°С‚С‡РёРєРё','РџР°СЂР°РјРµС‚СЂС‹ СЂР°СЃС‡С‘С‚Р° РјРѕС‰РЅРѕСЃС‚Рё, С‚Р°СЂРёС„Р° Рё СЃРѕСЃС‚РѕСЏРЅРёРµ РґРµРјРѕРЅСЃС‚СЂР°С†РёРѕРЅРЅС‹С… РєРѕРЅС‚СЂРѕР»Р»РµСЂРѕРІ.')+`<div class="settings-layout"><form class="panel settings-form" id="settings-form"><div class="panel-heading"><div><h2>РџР°СЂР°РјРµС‚СЂС‹ РјРѕРЅРёС‚РѕСЂРёРЅРіР° Рё С‚Р°СЂРёС„</h2><p>РџСЂРёРјРµРЅСЏСЋС‚СЃСЏ РєРѕ РІСЃРµРј РєР°Р±РёРЅРµС‚Р°Рј РєРѕСЂРїСѓСЃР° Рђ (С‚Р°Р±Р»РёС†Р° system_settings_tariffs)</p></div></div><div class="form-body"><div class="form-row"><label>РњРѕС‰РЅРѕСЃС‚СЊ РѕРґРЅРѕРіРѕ РџРљ, Р’С‚<input name="pcWatts" type="number" min="30" max="1000" step="1" required value="${state.settings.pcWatts}"></label><label>РњРѕС‰РЅРѕСЃС‚СЊ РѕСЃРІРµС‰РµРЅРёСЏ, Р’С‚<input name="lightWatts" type="number" min="10" max="2000" step="1" required value="${state.settings.lightWatts}"></label></div><div class="form-row"><label>РњРёРЅРёРјСѓРј С‚РµРјРїРµСЂР°С‚СѓСЂС‹, В°C<input name="minTemp" type="number" min="10" max="25" step="0.1" required value="${state.settings.minTemp}"></label><label>РњР°РєСЃРёРјСѓРј С‚РµРјРїРµСЂР°С‚СѓСЂС‹, В°C<input name="maxTemp" type="number" min="18" max="35" step="0.1" required value="${state.settings.maxTemp}"></label></div><label>РўР°СЂРёС„ РЅР° СЌР»РµРєС‚СЂРѕСЌРЅРµСЂРіРёСЋ, С‚Рі/РєР’С‚В·С‡ (system_settings_tariffs)<input name="tariffKzt" type="number" min="1" max="500" step="0.1" required value="${tariff}"></label><p class="small-text">РќРѕРјРёРЅР°Р»СЊРЅР°СЏ РјРѕС‰РЅРѕСЃС‚СЊ РґР°С‘С‚ СЂР°СЃС‡С‘С‚РЅСѓСЋ РѕС†РµРЅРєСѓ. Р”Р»СЏ РєРѕРјРјРµСЂС‡РµСЃРєРѕРіРѕ СѓС‡С‘С‚Р° РєР’С‚В·С‡ РёСЃРїРѕР»СЊР·СѓРµС‚СЃСЏ РёРјРїСѓР»СЊСЃРЅС‹Р№/С†РёС„СЂРѕРІРѕР№ СЃС‡С‘С‚С‡РёРє СЌРЅРµСЂРіРёРё.</p><button class="button primary" type="submit">${icon('check')}РЎРѕС…СЂР°РЅРёС‚СЊ РїР°СЂР°РјРµС‚СЂС‹</button></div></form><section class="panel"><div class="panel-heading"><h2>РљРѕРЅС‚СЂРѕР»Р»РµСЂС‹ РєР°Р±РёРЅРµС‚РѕРІ</h2><span class="badge badge-green">Supabase PostgreSQL 16 В· 14 С‚Р°Р±Р»РёС†</span></div><div class="controller-list">${state.rooms.map(r=>`<button data-open="${r.id}"><span class="controller-icon">${icon('chip')}</span><span><strong>РљРѕРЅС‚СЂРѕР»Р»РµСЂ ${r.id}</strong><small>РљР°Р±РёРЅРµС‚ ${r.id} В· ESP32 В· РЎС‚Р°С‚СѓСЃ: ${M.explainRoom(r,state.settings).stateClass}</small></span><span class="badge ${r.online?'badge-green':'badge-gray'}">${r.online?'РќР° СЃРІСЏР·Рё':'РќРµС‚ СЃРІСЏР·Рё'}</span></button>`).join('')}</div></section></div><section class="panel hw3d-panel" id="hardware-3d-stand" aria-label="3D-СЃС‚РµРЅРґ Р°РїРїР°СЂР°С‚РЅРѕРіРѕ СѓР·Р»Р° Р°СѓРґРёС‚РѕСЂРёРё"></section><section class="panel demo-settings"><div><h2>РќР°С‡Р°С‚СЊ РґРµРјРѕРЅСЃС‚СЂР°С†РёСЋ Р·Р°РЅРѕРІРѕ</h2><p>Р’РѕСЃСЃС‚Р°РЅРѕРІРёС‚СЊ РёСЃС…РѕРґРЅС‹Рµ РєР°Р±РёРЅРµС‚С‹, РЅР°СЃС‚СЂРѕР№РєРё, СЂРµРєРѕРјРµРЅРґР°С†РёРё Рё Р¶СѓСЂРЅР°Р» РІ Р‘Р” Рё Р±СЂР°СѓР·РµСЂРµ.</p></div><button class="button" id="reset-demo">${icon('reset')}РЎР±СЂРѕСЃРёС‚СЊ РґРµРјРѕ</button></section>`;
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
  return heading('Р‘Р°Р·Р° РґР°РЅРЅС‹С… РРРЎ (14 С‚Р°Р±Р»РёС† РІ 3РќР¤)', 'РџСЂСЏРјРѕР№ РїСЂРѕСЃРјРѕС‚СЂ Рё СЂРµРґР°РєС‚РёСЂРѕРІР°РЅРёРµ СЂРµР»СЏС†РёРѕРЅРЅС‹С… С‚Р°Р±Р»РёС† РѕР±Р»Р°С‡РЅРѕР№ РЎРЈР‘Р” Supabase (PostgreSQL 16), Р·Р°РїСѓСЃРє РґРµРјРѕРЅСЃС‚СЂР°С†РёРѕРЅРЅС‹С… СЃС†РµРЅР°СЂРёРµРІ Рё SQL-РєРѕРЅСЃРѕР»СЊ.',
    `<button class="button" id="db-key-btn">${icon('chip')}РљР»СЋС‡ API Supabase</button>${isAdminUser()?`<button class="button primary" id="db-seed-btn">${icon('reset')}РЎР±СЂРѕСЃРёС‚СЊ Р‘Р” (Seed)</button>`:''}<button class="button" id="db-refresh-btn">${icon('reset')}РћР±РЅРѕРІРёС‚СЊ РґР°РЅРЅС‹Рµ</button>`)
    + `<div class="db-timer-bar">
      <div class="db-timer-left">
        <span class="timer-indicator"></span>
        <span>РђРІС‚РѕРѕР±РЅРѕРІР»РµРЅРёРµ РґР°РЅРЅС‹С… СЃ РѕР±Р»Р°С‡РЅРѕР№ Р‘Р” Supabase (PostgreSQL 16) С‡РµСЂРµР·: <span class="timer-pill" id="db-sync-countdown">${isSyncPaused ? 'РџР°СѓР·Р°' : nextSyncCountdown + ' СЃРµРє'}</span></span>
      </div>
      <div class="db-timer-controls">
        <button class="button small" id="db-sync-toggle-btn">${isSyncPaused ? 'в–¶пёЏ Р’РѕР·РѕР±РЅРѕРІРёС‚СЊ' : 'вЏёпёЏ РџР°СѓР·Р°'}</button>
        <button class="button small" id="db-sync-now-btn">рџ”„ РћР±РЅРѕРІРёС‚СЊ СЃРµР№С‡Р°СЃ</button>
        <span class="muted" style="margin-left:8px">РџРµСЂРёРѕРґ:</span>
        <button class="button small db-interval-btn ${syncIntervalSec===5?'primary':''}" data-interval="5">5СЃ</button>
        <button class="button small db-interval-btn ${syncIntervalSec===10?'primary':''}" data-interval="10">10СЃ</button>
        <button class="button small db-interval-btn ${syncIntervalSec===30?'primary':''}" data-interval="30">30СЃ</button>
      </div>
    </div>`
    + `<div class="db-scenarios-panel">
      <div class="panel-heading" style="padding:0 0 8px">
        <div>
          <h2>Р‘С‹СЃС‚СЂРѕРµ СѓРїСЂР°РІР»РµРЅРёРµ СЃРѕСЃС‚РѕСЏРЅРёРµРј Р‘Р” (РЎС†РµРЅР°СЂРёРё РњРѕРґСѓР»СЏ 3)</h2>
          <p>РќР°Р¶РјРёС‚Рµ Р»СЋР±СѓСЋ РєРЅРѕРїРєСѓ, С‡С‚РѕР±С‹ РјРіРЅРѕРІРµРЅРЅРѕ РёР·РјРµРЅРёС‚СЊ РґР°РЅРЅС‹Рµ РІ СЃРІСЏР·Р°РЅРЅС‹С… С‚Р°Р±Р»РёС†Р°С… Supabase (PostgreSQL 16). Р’СЃРµ РіСЂР°С„РёРєРё, РєР°СЂС‚РѕС‡РєРё Рё XAI РѕР±РЅРѕРІСЏС‚СЃСЏ Р°РІС‚РѕРјР°С‚РёС‡РµСЃРєРё!</p>
        </div>
        <span class="badge badge-green" style="cursor:pointer" id="db-scenario-status-badge" title="РќР°Р¶РјРёС‚Рµ РґР»СЏ РЅР°СЃС‚СЂРѕР№РєРё РїРѕРґРєР»СЋС‡РµРЅРёСЏ Рє Supabase"><i></i>Supabase PostgreSQL 16 В· РђРєС‚РёРІРЅР°</span>
      </div>
      <div class="db-scenarios-grid">
        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon amber">${icon('bolt')}</span>
            <div class="db-card-info">
              <strong>РљР°Р±. 204: Р’РєР»СЋС‡РёС‚СЊ 12 РџРљ Рё СЃРІРµС‚</strong>
              <p>РЎРѕР·РґР°С‘С‚ РїРµСЂРµСЂР°СЃС…РѕРґ СЌРЅРµСЂРіРёРё S3_EXCESS (~1.92 РєР’С‚) РІ РїСѓСЃС‚РѕРј РєР»Р°СЃСЃРµ. РЎСЂР°Р±Р°С‚С‹РІР°РµС‚ СЂРµРєРѕРјРµРЅРґР°С†РёСЏ РРРЎ.</p>
            </div>
          </div>
          <button class="button db-card-action" data-db-action="pcs_204_on">Р’РєР»СЋС‡РёС‚СЊ С‚РµС…РЅРёРєСѓ (РљР°Р±. 204)</button>
        </div>

        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon">${icon('check')}</span>
            <div class="db-card-info">
              <strong>РљР°Р±. 204: Р’С‹РєР»СЋС‡РёС‚СЊ РџРљ Рё СЃРІРµС‚</strong>
              <p>Р›Р°Р±РѕСЂР°РЅС‚ СѓСЃС‚СЂР°РЅСЏРµС‚ РїРµСЂРµСЂР°СЃС…РѕРґ: РјРѕС‰РЅРѕСЃС‚СЊ РїР°РґР°РµС‚ РґРѕ 0.00 РєР’С‚, СЃС‚Р°С‚СѓСЃ РІРѕР·РІСЂР°С‰Р°РµС‚СЃСЏ РІ РЅРѕСЂРјСѓ S2_IDLE.</p>
            </div>
          </div>
          <button class="button primary db-card-action" data-db-action="pcs_204_off">Р’С‹РєР»СЋС‡РёС‚СЊ С‚РµС…РЅРёРєСѓ (РќРѕСЂРјР°)</button>
        </div>

        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon blue">${icon('window')}</span>
            <div class="db-card-info">
              <strong>РљР°Р±. 302: РћС‚РєСЂС‹С‚СЊ РѕРєРЅРѕ (15.5 В°C)</strong>
              <p>Р’С‹Р·С‹РІР°РµС‚ РЅР°СЂСѓС€РµРЅРёРµ РјРёРєСЂРѕРєР»РёРјР°С‚Р° (РІС‹С…РѕР»Р°Р¶РёРІР°РЅРёРµ РЅРёР¶Рµ 18 В°C). Р¤РѕСЂРјРёСЂСѓРµС‚СЃСЏ РєР»РёРјР°С‚РёС‡РµСЃРєРѕРµ РїСЂРµРґСѓРїСЂРµР¶РґРµРЅРёРµ.</p>
            </div>
          </div>
          <button class="button db-card-action" data-db-action="window_302_open">РћС‚РєСЂС‹С‚СЊ РѕРєРЅРѕ (РђРЅРѕРјР°Р»РёСЏ)</button>
        </div>

        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon">${icon('temp')}</span>
            <div class="db-card-info">
              <strong>РљР°Р±. 302: Р—Р°РєСЂС‹С‚СЊ РѕРєРЅРѕ (21.5 В°C)</strong>
              <p>РќРѕСЂРјР°Р»РёР·СѓРµС‚ С‚РµРјРїРµСЂР°С‚СѓСЂСѓ РґРѕ 21.5 В°C, Р·Р°РєСЂС‹РІР°РµС‚ РѕРєРЅР°. РљР°Р±РёРЅРµС‚ РІРѕР·РІСЂР°С‰Р°РµС‚СЃСЏ РІ С€С‚Р°С‚РЅС‹Р№ Р·РµР»С‘РЅС‹Р№ СЃС‚Р°С‚СѓСЃ.</p>
            </div>
          </div>
          <button class="button db-card-action" data-db-action="window_302_close">Р—Р°РєСЂС‹С‚СЊ РѕРєРЅРѕ (РќРѕСЂРјР°)</button>
        </div>

        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon">${icon('wifi')}</span>
            <div class="db-card-info">
              <strong>РљР°Р±. 305: Р’РѕСЃСЃС‚Р°РЅРѕРІРёС‚СЊ СЃРІСЏР·СЊ</strong>
              <p>ESP32 РєРѕРЅС‚СЂРѕР»Р»РµСЂ РІРѕР·РІСЂР°С‰Р°РµС‚СЃСЏ РІ СЃРµС‚СЊ (is_online=true). РќР° СЃР°Р№С‚Рµ СЃС‚Р°РЅРѕРІСЏС‚СЃСЏ Р°РєС‚РёРІРЅС‹ РІСЃРµ 6 РєР°Р±РёРЅРµС‚РѕРІ.</p>
            </div>
          </div>
          <button class="button db-card-action" data-db-action="controller_305_online">Р’РѕСЃСЃС‚Р°РЅРѕРІРёС‚СЊ СЃРІСЏР·СЊ (РљР°Р±. 305)</button>
        </div>

        <div class="db-card">
          <div class="db-card-top">
            <span class="db-card-icon amber">${icon('offline')}</span>
            <div class="db-card-info">
              <strong>РљР°Р±. 305: РћР±СЂС‹РІ СЃРІСЏР·Рё (OFFLINE)</strong>
              <p>Р­РјСѓР»РёСЂСѓРµС‚ РїРѕС‚РµСЂСЋ СЃРІСЏР·Рё (S0_OFFLINE). Р Р°СЃС‡С‘С‚ СЌРєРѕРЅРѕРјРёРё Р±Р»РѕРєРёСЂСѓРµС‚СЃСЏ СЃРѕРіР»Р°СЃРЅРѕ С‚СЂРµР±РѕРІР°РЅРёСЏРј Р±РµР·РѕРїР°СЃРЅРѕСЃС‚Рё.</p>
            </div>
          </div>
          <button class="button db-card-action" data-db-action="controller_305_offline">РЎС‹РјРёС‚РёСЂРѕРІР°С‚СЊ РѕР±СЂС‹РІ СЃРІСЏР·Рё</button>
        </div>

        <div class="db-card" style="grid-column: 1 / -1">
          <div class="db-card-top">
            <span class="db-card-icon">${icon('leaf')}</span>
            <div class="db-card-info">
              <strong>Р‘С‹СЃС‚СЂР°СЏ СЃРјРµРЅР° С‚Р°СЂРёС„Р° СѓРЅРёРІРµСЂСЃРёС‚РµС‚Р° (system_settings_tariffs)</strong>
              <p>Р—Р°РґР°Р№С‚Рµ РґРµР№СЃС‚РІСѓСЋС‰РёР№ С‚Р°СЂРёС„ РІ С‚РµРЅРіРµ Р·Р° 1 РєР’С‚В·С‡. Р’СЃРµ РґРµРЅРµР¶РЅС‹Рµ РѕС†РµРЅРєРё РїРѕС‚РµРЅС†РёР°Р»Р° СЌРєРѕРЅРѕРјРёРё РїРµСЂРµСЃС‡РёС‚Р°СЋС‚СЃСЏ РјРіРЅРѕРІРµРЅРЅРѕ.</p>
              <div class="db-tariff-box">
                <input type="number" id="quick-tariff-input" step="0.1" min="1" max="500" value="${tariff}">
                <span>С‚Рі/РєР’С‚В·С‡</span>
                <button class="button primary" id="quick-tariff-btn">Р—Р°РїРёСЃР°С‚СЊ С‚Р°СЂРёС„ РІ Р‘Р”</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="db-inspector">
      <div class="panel-heading" style="padding:0 0 10px">
        <div>
          <h2>РРЅСЃРїРµРєС‚РѕСЂ Рё СЂРµРґР°РєС‚РѕСЂ 14 С‚Р°Р±Р»РёС† СЂРµР»СЏС†РёРѕРЅРЅРѕР№ СЃС…РµРјС‹ (3РќР¤ В· Supabase PostgreSQL 16)</h2>
          <p>Р’С‹Р±РµСЂРёС‚Рµ С‚Р°Р±Р»РёС†Сѓ РґР»СЏ РїСЂРѕСЃРјРѕС‚СЂР° Рё СЂРµРґР°РєС‚РёСЂРѕРІР°РЅРёСЏ СЃС‚СЂРѕРє. РќР°Р¶РјРёС‚Рµ В«РР·РјРµРЅРёС‚СЊВ», С‡С‚РѕР±С‹ РѕС‚РїСЂР°РІРёС‚СЊ UPDATE РІ Р±Р°Р·Сѓ РґР°РЅРЅС‹С… Supabase!</p>
        </div>
        <span class="badge badge-green">14 С‚Р°Р±Р»РёС† В· 3РќР¤ В· FK REFERENCES</span>
      </div>
      <div class="db-tables-nav" id="db-tables-nav">
        ${currentDbTablesList.map(t=>`<button class="db-tbl-btn ${t===currentDbTable?'active':''}" data-db-table="${t}">${t}</button>`).join('')}
      </div>
      <div id="db-table-content">
        <div class="empty-state">Р—Р°РіСЂСѓР·РєР° РґР°РЅРЅС‹С… С‚Р°Р±Р»РёС†С‹ ${currentDbTable}...</div>
      </div>
    </div>
    ${isAdminUser()?`<div class="db-sql-section">
      <div class="panel-heading" style="padding:0 0 10px">
        <div>
          <h2>РРЅС‚РµСЂР°РєС‚РёРІРЅР°СЏ SQL-РєРѕРЅСЃРѕР»СЊ Рє Р±Р°Р·Рµ РґР°РЅРЅС‹С… (Supabase PostgreSQL 16)</h2>
          <p>Р’С‹РїРѕР»РЅРµРЅРёРµ РїСЂРѕРІРµСЂРѕС‡РЅС‹С… Р·Р°РїСЂРѕСЃРѕРІ SELECT Рє 14 СЃРІСЏР·Р°РЅРЅС‹Рј С‚Р°Р±Р»РёС†Р°Рј Р±Р°Р·С‹ РґР°РЅРЅС‹С… РІ СЂРµР°Р»СЊРЅРѕРј РІСЂРµРјРµРЅРё.</p>
        </div>
        <span class="badge badge-green">Р”РѕСЃС‚СѓРї РѕС‚РєСЂС‹С‚ В· PostgreSQL 16</span>
      </div>
      <div class="db-sql-presets">
        <button class="db-preset-btn" data-sql="SELECT room_id, calc_power_kw, temp_celsius, is_occupied, controller_online FROM telemetry_measurements ORDER BY measurement_id DESC LIMIT 6;">РўРµР»РµРјРµС‚СЂРёСЏ 6 РєР°Р±РёРЅРµС‚РѕРІ</button>
        <button class="db-preset-btn" data-sql="SELECT recommendation_id, room_id, status, expected_saving_kwh, action_text FROM saving_recommendations ORDER BY recommendation_id DESC;">Р РµРєРѕРјРµРЅРґР°С†РёРё Р»Р°Р±РѕСЂР°РЅС‚Сѓ</button>
        <button class="db-preset-btn" data-sql="SELECT setting_id, pc_watts, light_watts, tariff_kzt_kwh, valid_from FROM system_settings_tariffs ORDER BY setting_id DESC;">РЈСЃС‚Р°РІРєРё Рё С‚Р°СЂРёС„</button>
        <button class="db-preset-btn" data-sql="SELECT room_id, device_code, is_power_on FROM workstations_devices WHERE is_power_on = true;">Р’РєР»СЋС‡С‘РЅРЅС‹Рµ РџРљ РІ РєРѕСЂРїСѓСЃРµ</button>
        <button class="db-preset-btn" data-sql="SELECT * FROM rooms;">Р РµРµСЃС‚СЂ РєР°Р±РёРЅРµС‚РѕРІ (rooms)</button>
        <button class="db-preset-btn" data-sql="SELECT * FROM ml_models;">РњРѕРґРµР»Рё РР (ml_models)</button>
      </div>
      <textarea id="sql-query-input" class="db-sql-editor" rows="3" placeholder="Р’РІРµРґРёС‚Рµ SQL-Р·Р°РїСЂРѕСЃ...">SELECT room_id, calc_power_kw, temp_celsius, is_occupied, controller_online FROM telemetry_measurements ORDER BY measurement_id DESC LIMIT 6;</textarea>
      <div class="db-sql-controls">
        <button class="button primary" id="run-sql-btn">${icon('play')}Р’С‹РїРѕР»РЅРёС‚СЊ SQL</button>
        <span class="db-sql-status" id="sql-status-msg">Р“РѕС‚РѕРІРѕ Рє РІС‹РїРѕР»РЅРµРЅРёСЋ (Supabase PostgreSQL 16)</span>
      </div>
      <div id="sql-results-container" style="margin-top:14px"></div>
    </div>`:''}`;
}

function getLiveTableData(tableName) {
  if (customTableEdits[tableName]) {
    return customTableEdits[tableName];
  }
  const nowIso = new Date().toISOString();
  const tariff = Number(state.settings.tariffKzt || 32.5);
  const pcW = Number(state.settings.pcWatts || 150);
  const lightW = Number(state.settings.lightWatts || 120);

  if (tableName === 'rooms') {
    const rows = state.rooms.map(r => ({
      room_id: String(r.id),
      building_code: 'A',
      floor_num: Number(r.floor),
      room_name: r.name,
      room_type: r.type || r.name,
      total_pcs: Number(r.total || 12),
      current_state: M.explainRoom(r, state.settings).stateClass,
      created_at: '2026-05-01T08:00:00Z'
    }));
    return { table: 'rooms', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'room_controllers') {
    const rows = state.rooms.map((r, i) => ({
      controller_id: i + 1,
      room_id: String(r.id),
      device_uid: `ESP32-A-${r.id}`,
      firmware_ver: 'v2.4.1-esp32',
      ip_address: `192.168.10.${101 + i}`,
      polling_sec: 5,
      is_online: Boolean(r.online),
      last_seen_at: new Date(r.updatedAt || Date.now()).toISOString()
    }));
    return { table: 'room_controllers', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'workstations_devices') {
    const rows = [];
    let devId = 1;
    state.rooms.forEach(r => {
      r.computers.forEach((on, idx) => {
        rows.push({
          device_id: devId++,
          room_id: String(r.id),
          device_code: `PC-${String(idx + 1).padStart(2, '0')}`,
          device_type: 'Desktop PC',
          nominal_watts: pcW,
          is_power_on: Boolean(on),
          updated_at: new Date(r.updatedAt || Date.now()).toISOString()
        });
      });
    });
    return { table: 'workstations_devices', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'telemetry_measurements') {
    const rows = state.rooms.map((r, i) => {
      const activePcs = r.computers.filter(Boolean).length;
      const kw = r.online ? Number(M.power(r, state.settings).toFixed(2)) : 0;
      return {
        measurement_id: 1001 + i,
        room_id: String(r.id),
        controller_id: i + 1,
        measured_at: new Date(r.updatedAt || Date.now()).toISOString(),
        controller_online: Boolean(r.online),
        is_occupied: Boolean(r.occupied),
        active_pcs_count: activePcs,
        total_pcs_count: Number(r.total || 12),
        light_is_on: Boolean(r.light),
        pc_unit_watts: pcW,
        light_line_watts: lightW,
        tariff_kzt_kwh: tariff,
        temp_celsius: Number(r.temp),
        open_windows_count: Number(r.windows || 0),
        door_is_open: Boolean(r.door),
        calc_power_kw: kw
      };
    });
    return { table: 'telemetry_measurements', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'saving_recommendations') {
    const rows = state.rooms.map((r, i) => {
      const xai = M.explainRoom(r, state.settings);
      return {
        recommendation_id: i + 1,
        room_id: String(r.id),
        anomaly_id: i + 1,
        assigned_user_id: 1,
        action_text: xai.action,
        expected_saving_kwh: Number(xai.saving4h.toFixed(2)),
        expected_saving_kzt: Number(xai.savingKzt4h.toFixed(0)),
        status: r.recStatus || (xai.stateClass === 'S3_EXCESS' ? 'new' : 'completed'),
        operator_comment: r.recComment || (xai.stateClass === 'S3_EXCESS' ? 'РћР¶РёРґР°РµС‚ РїРѕРґС‚РІРµСЂР¶РґРµРЅРёСЏ РґРµР¶СѓСЂРЅРѕРіРѕ Р»Р°Р±РѕСЂР°РЅС‚Р°' : 'Р’С‹РїРѕР»РЅРµРЅРѕ РІ С€С‚Р°С‚РЅРѕРј СЂРµР¶РёРјРµ'),
        created_at: new Date(Date.now() - (i + 1) * 300000).toISOString(),
        processed_at: r.recProcessedAt ? new Date(r.recProcessedAt).toISOString() : null
      };
    });
    return { table: 'saving_recommendations', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'detected_anomalies') {
    const rows = [];
    let aid = 1;
    state.rooms.forEach((r, i) => {
      const alerts = M.alerts([r], state.settings);
      alerts.forEach(a => {
        rows.push({
          anomaly_id: aid++,
          room_id: String(r.id),
          run_id: i + 1,
          anomaly_type: a.type,
          severity: a.severity || 'warning',
          title: a.title,
          description: a.description,
          is_resolved: false,
          detected_at: new Date(r.updatedAt || Date.now()).toISOString()
        });
      });
    });
    if (!rows.length) {
      rows.push({
        anomaly_id: 1, room_id: '204', run_id: 3, anomaly_type: 'energy',
        severity: 'resolved', title: 'РџРµСЂРµСЂР°СЃС…РѕРґ СѓСЃС‚СЂР°РЅС‘РЅ Р»Р°Р±РѕСЂР°РЅС‚РѕРј',
        description: 'Р’СЃРµ РџРљ Рё РѕСЃРІРµС‰РµРЅРёРµ РІ СЃРІРѕР±РѕРґРЅРѕРј РєР»Р°СЃСЃРµ РѕС‚РєР»СЋС‡РµРЅС‹', is_resolved: true, detected_at: nowIso
      });
    }
    return { table: 'detected_anomalies', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'ai_evaluation_runs') {
    const rows = state.rooms.map((r, i) => {
      const xai = M.explainRoom(r, state.settings);
      const actualKw = r.online ? Number(M.power(r, state.settings).toFixed(2)) : 0;
      const baseKw = xai.baselineKw !== null ? Number(xai.baselineKw.toFixed(2)) : 0.02;
      return {
        run_id: i + 1,
        room_id: String(r.id),
        measurement_id: 1001 + i,
        model_id: 1,
        state_class: xai.stateClass,
        confidence_score: Number(xai.confidence.toFixed(2)),
        baseline_kw: baseKw,
        actual_kw: actualKw,
        residual_kw: Number((actualKw - baseKw).toFixed(2)),
        saving_4h_kwh: Number(xai.saving4h.toFixed(2)),
        saving_4h_kzt: Number(xai.savingKzt4h.toFixed(0)),
        formula_trace: xai.formula,
        evaluated_at: nowIso
      };
    });
    return { table: 'ai_evaluation_runs', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'system_settings_tariffs') {
    const rows = [
      {
        setting_id: 1,
        pc_watts: pcW,
        light_watts: lightW,
        min_temp_c: Number(state.settings.minTemp || 18),
        max_temp_c: Number(state.settings.maxTemp || 24),
        tariff_kzt_kwh: tariff,
        is_active: true,
        valid_from: '2026-01-01T00:00:00Z',
        updated_by_user_id: 2
      }
    ];
    return { table: 'system_settings_tariffs', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'system_events_log') {
    const rows = state.events.slice(0, 30).map((e, i) => ({
      event_id: i + 1,
      room_id: (e.room && e.room !== 'вЂ”' && e.room !== 'РЎРРЎРўР•РњРђ') ? String(e.room) : '204',
      user_id: 1,
      event_type: e.type || 'info',
      event_text: e.text,
      created_at: new Date(e.at || Date.now()).toISOString()
    }));
    return { table: 'system_events_log', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'ml_models') {
    const gm = state.modelInfo?.metrics?.gbr_model || { MAE_kw: 0.0413, RMSE_kw: 0.1030, MAPE_active_pct: 17.36, R2_score: 0.9580 };
    const rm = state.modelInfo?.metrics?.ridge_baseline || { MAE_kw: 0.0615, RMSE_kw: 0.1329, MAPE_active_pct: 22.42, R2_score: 0.9300 };
    const rows = [
      {
        model_id: 1,
        version_tag: state.modelInfo?.version_tag || 'v1.2-gbr',
        algorithm_name: 'Hybrid Rules + GradientBoostingRegressor (scikit-learn)',
        mae_kw: gm.MAE_kw,
        rmse_kw: gm.RMSE_kw,
        mape_pct: gm.MAPE_active_pct,
        r2_score: gm.R2_score,
        training_samples: 2016,
        is_active: true,
        trained_at: '2026-05-10T10:00:00Z'
      },
      {
        model_id: 2,
        version_tag: 'v1.0-ridge',
        algorithm_name: 'Ridge Linear Regression (Р±Р°Р·РѕРІР°СЏ РјРѕРґРµР»СЊ СЃСЂР°РІРЅРµРЅРёСЏ)',
        mae_kw: rm.MAE_kw,
        rmse_kw: rm.RMSE_kw,
        mape_pct: rm.MAPE_active_pct,
        r2_score: rm.R2_score,
        training_samples: 2016,
        is_active: false,
        trained_at: '2026-05-01T10:00:00Z'
      }
    ];
    return { table: 'ml_models', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'schedule_slots') {
    const rows = [
      { slot_id: 1, room_id: '201', day_of_week: 1, start_time: '09:00', end_time: '10:50', subject_name: 'РџСЂРѕРіСЂР°РјРјРёСЂРѕРІР°РЅРёРµ РЅР° Python', teacher_name: 'РђСЃС‚Р°РїРµРЅРєРѕ Рќ.Р’.', group_code: 'РРЎРў-22', expected_pcs: 10 },
      { slot_id: 2, room_id: '202', day_of_week: 1, start_time: '09:00', end_time: '10:50', subject_name: 'РЎР°РјРѕСЃС‚РѕСЏС‚РµР»СЊРЅР°СЏ РїРѕРґРіРѕС‚РѕРІРєР° (РЎР РћРџ)', teacher_name: 'Р”РµР¶СѓСЂРЅС‹Р№ Р»Р°Р±РѕСЂР°РЅС‚', group_code: 'РРљРў-23', expected_pcs: 0 },
      { slot_id: 3, room_id: '204', day_of_week: 1, start_time: '11:00', end_time: '12:50', subject_name: 'РЎРµС‚РµРІС‹Рµ С‚РµС…РЅРѕР»РѕРіРёРё Рё С‚РµР»РµРєРѕРјРјСѓРЅРёРєР°С†РёРё', teacher_name: 'РљР°СЃРёРјРѕРІ Р.Р .', group_code: 'Р’РўРёРџРћ-21', expected_pcs: 12 },
      { slot_id: 4, room_id: '301', day_of_week: 1, start_time: '09:00', end_time: '10:50', subject_name: 'РРЅР¶РµРЅРµСЂРЅР°СЏ Рё РєРѕРјРїСЊСЋС‚РµСЂРЅР°СЏ РіСЂР°С„РёРєР°', teacher_name: 'Р”РѕР»РјР°С‚РѕРІР° Р›.Р’.', group_code: 'РРЎ-22', expected_pcs: 9 },
      { slot_id: 5, room_id: '302', day_of_week: 1, start_time: '14:00', end_time: '15:50', subject_name: 'РђРЅР°Р»РёР· РґР°РЅРЅС‹С… Рё РјР°С€РёРЅРЅРѕРµ РѕР±СѓС‡РµРЅРёРµ', teacher_name: 'РђС…РјРµС‚Р¶Р°РЅРѕРІ Р .', group_code: 'РРЎРў-21', expected_pcs: 12 },
      { slot_id: 6, room_id: '305', day_of_week: 1, start_time: '15:00', end_time: '16:50', subject_name: 'Р”РёРїР»РѕРјРЅРѕРµ РїСЂРѕРµРєС‚РёСЂРѕРІР°РЅРёРµ', teacher_name: 'РљРѕРјРёСЃСЃРёСЏ РєР°С„РµРґСЂС‹', group_code: 'РРљРў-21', expected_pcs: 8 }
    ];
    return { table: 'schedule_slots', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'energy_forecasts') {
    const rows = state.rooms.map((r, i) => {
      const xai = M.explainRoom(r, state.settings);
      const kw = r.online ? Number(M.power(r, state.settings).toFixed(2)) : 0;
      return {
        forecast_id: i + 1,
        room_id: String(r.id),
        model_id: 1,
        horizon_hours: 4,
        predicted_baseline_kw: xai.baselineKw !== null ? Number(xai.baselineKw.toFixed(2)) : 0.02,
        actual_power_kw: kw,
        predicted_saving_kwh: Number(xai.saving4h.toFixed(2)),
        predicted_saving_kzt: Number(xai.savingKzt4h.toFixed(0)),
        forecast_for_timestamp: new Date(Date.now() + 4 * 3600000).toISOString()
      };
    });
    return { table: 'energy_forecasts', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'users') {
    const rows = [
      { user_id: 1, username: 'lab_operator', full_name: 'Р”РµР¶СѓСЂРЅС‹Р№ Р»Р°Р±РѕСЂР°РЅС‚ РєРѕСЂРїСѓСЃР° Рђ', email: 'laborant@sku.edu.kz', role_id: 1, is_active: true, created_at: '2026-01-15T09:00:00Z' },
      { user_id: 2, username: 'energy_chief', full_name: 'Р“Р»Р°РІРЅС‹Р№ СЌРЅРµСЂРіРµС‚РёРє РєР°РјРїСѓСЃР°', email: 'energomanager@sku.edu.kz', role_id: 2, is_active: true, created_at: '2026-01-15T09:00:00Z' },
      { user_id: 3, username: 'sys_admin', full_name: 'РЎРёСЃС‚РµРјРЅС‹Р№ Р°РґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂ РРРЎ', email: 'admin@sku.edu.kz', role_id: 3, is_active: true, created_at: '2026-01-15T09:00:00Z' }
    ];
    return { table: 'users', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  if (tableName === 'roles') {
    const rows = [
      { role_id: 1, role_code: 'laborant', role_name: 'Р”РµР¶СѓСЂРЅС‹Р№ Р»Р°Р±РѕСЂР°РЅС‚', permissions_json: '["read","simulate","recommend_action"]', description: 'РћРїРµСЂР°С‚РёРІРЅС‹Р№ РјРѕРЅРёС‚РѕСЂРёРЅРі Р°СѓРґРёС‚РѕСЂРёР№ Рё РІС‹РїРѕР»РЅРµРЅРёРµ СЂРµРєРѕРјРµРЅРґР°С†РёР№ XAI' },
      { role_id: 2, role_code: 'energomanager', role_name: 'Р“Р»Р°РІРЅС‹Р№ СЌРЅРµСЂРіРµС‚РёРє', permissions_json: '["read","simulate","recommend_action","settings","db_edit"]', description: 'РЈРїСЂР°РІР»РµРЅРёРµ С‚Р°СЂРёС„Р°РјРё, СѓСЃС‚Р°РІРєР°РјРё РјРёРєСЂРѕРєР»РёРјР°С‚Р° Рё С‚Р°Р±Р»РёС†Р°РјРё Р‘Р”' },
      { role_id: 3, role_code: 'sysadmin', role_name: 'РЎРёСЃС‚РµРјРЅС‹Р№ Р°РґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂ', permissions_json: '["read","simulate","recommend_action","settings","db_edit","adapt_model","sql_console"]', description: 'РџРѕР»РЅС‹Р№ РґРѕСЃС‚СѓРї Рє РєРѕРЅС‚СѓСЂСѓ РРРЎ, Р°РґР°РїС‚Р°С†РёРё РјРѕРґРµР»РµР№ РР Рё SQL-РєРѕРЅСЃРѕР»Рё' }
    ];
    return { table: 'roles', columns: Object.keys(rows[0]), rows, total_count: rows.length };
  }

  return { table: tableName, columns: ['id'], rows: [], total_count: 0 };
}

async function loadDbTable(tableName, showLoading=true) {
  currentDbTable = tableName;
  const container = $('#db-table-content');
  if(!container) return;
  if(showLoading) {
    container.innerHTML = `<div class="empty-state">Р—Р°РіСЂСѓР·РєР° РґР°РЅРЅС‹С… С‚Р°Р±Р»РёС†С‹ <strong>${tableName}</strong> РёР· Supabase (PostgreSQL 16)...</div>`;
  }
  document.querySelectorAll('.db-tbl-btn').forEach(b => b.classList.toggle('active', b.dataset.dbTable === tableName));

  if(!isPrivilegedUser()){container.innerHTML=`<div class="empty-state">Р”РѕСЃС‚СѓРї Р·Р°РїСЂРµС‰С‘РЅ: С‚СЂРµР±СѓРµС‚СЃСЏ СЂРѕР»СЊ Р­РЅРµСЂРіРµС‚РёРєР° РёР»Рё РђРґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂР°.</div>`;return;}
  if(!sbClient)initSupabase();
  try {
    const { data, error, count } = await sbClient.from(tableName).select('*',{count:'exact'}).limit(100);
    if (error) throw error;
    renderTableData({ table: tableName, columns: data && data.length ? Object.keys(data[0]) : [], rows: data || [], total_count: count ?? (data||[]).length });
  } catch(err) {
    console.warn('[Supabase loadDbTable Error]:', err);
    updateSupabaseBadge('error');
    container.innerHTML = `<div class="empty-state">РќРµ СѓРґР°Р»РѕСЃСЊ Р·Р°РіСЂСѓР·РёС‚СЊ С‚Р°Р±Р»РёС†Сѓ <strong>${esc(tableName)}</strong> РёР· Supabase: ${esc(err.message||err)}</div>`;
  }
}

function renderTableData(data) {
  const container = $('#db-table-content');
  if(!container) return;
  if(!data || !data.rows || !data.rows.length){
    container.innerHTML = `<div class="empty-state">Р’ С‚Р°Р±Р»РёС†Рµ <strong>${data ? data.table : currentDbTable}</strong> РїРѕРєР° РЅРµС‚ Р·Р°РїРёСЃРµР№.</div>`;
    return;
  }
  currentDbTableData = data;
  const cols = data.columns;
  container.innerHTML = `
    <div class="db-table-header">
      <strong>РўР°Р±Р»РёС†Р°: <code>public.${data.table}</code> (РїРѕРєР°Р·Р°РЅРѕ ${data.rows.length} РёР· ${data.total_count} Р·Р°РїРёСЃРµР№ В· PostgreSQL 16)</strong>
      <span class="badge badge-green">${data.columns.length} СЃС‚РѕР»Р±С†РѕРІ В· 3РќР¤</span>
    </div>
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th style="width:100px;text-align:center">Р”РµР№СЃС‚РІРёРµ</th>
            ${cols.map(c=>`<th>${esc(c)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${data.rows.map((r, idx)=>`
            <tr>
              <td style="text-align:center;white-space:nowrap">
                <button class="btn-edit-row" data-row-idx="${idx}">${icon('settings')} РР·РјРµРЅРёС‚СЊ</button>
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
        <span class="eyebrow">Р Р•Р”РђРљРўРћР  РЎРўР РћРљР В· SUPABASE POSTGRESQL 16 (${currentDbTable.toUpperCase()})</span>
        <h2 id="drawer-title">Р РµРґР°РєС‚РёСЂРѕРІР°РЅРёРµ Р·Р°РїРёСЃРё</h2>
        <p>РџРµСЂРІРёС‡РЅС‹Р№ РєР»СЋС‡: <code>${pkCol} = ${row[pkCol]}</code></p>
      </div>
      <button class="icon-button" id="close-drawer" aria-label="Р—Р°РєСЂС‹С‚СЊ">${icon('close')}</button>
    </div>
    <div class="drawer-content" style="padding:22px">
      <form id="row-editor-form">
        <p class="small-text" style="margin-bottom:14px">РћС‚СЂРµРґР°РєС‚РёСЂСѓР№С‚Рµ РЅРµРѕР±С…РѕРґРёРјС‹Рµ РїРѕР»СЏ. РџРѕСЃР»Рµ СЃРѕС…СЂР°РЅРµРЅРёСЏ РєРѕРјР°РЅРґР° <code>UPDATE public.${currentDbTable}</code> Р·Р°РїРёС€РµС‚ РёР·РјРµРЅРµРЅРёСЏ РІ Р‘Р” Supabase (PostgreSQL 16) Рё РѕР±РЅРѕРІРёС‚ РґР°С€Р±РѕСЂРґ.</p>
        <div class="row-edit-grid">
          ${cols.map(c => {
            const isPk = (c === pkCol);
            const val = row[c] !== null && row[c] !== undefined ? row[c] : '';
            const isFk = !isPk && ['role_id', 'controller_id', 'model_id', 'setting_id', 'anomaly_id', 'run_id', 'assigned_user_id', 'user_id', 'measurement_id'].includes(c);
            const isBool = (typeof val === 'boolean') || (['is_online', 'controller_online', 'is_occupied', 'light_is_on', 'door_is_open', 'is_power_on', 'is_active', 'is_resolved'].includes(c));

            if(isPk){
              return `
                <div class="row-edit-field">
                  <label>${c} <span style="color:#23654e;font-size:10px;font-weight:600">(PK В· РџРµСЂРІРёС‡РЅС‹Р№ РєР»СЋС‡)</span></label>
                  <input name="${c}" value="${esc(val)}" disabled type="text">
                </div>
              `;
            }
            if(isFk){
              return `
                <div class="row-edit-field">
                  <label>${c} <span style="color:#788b7e;font-size:10px">(FK В· Р’РЅРµС€РЅРёР№ РєР»СЋС‡ REFERENCES)</span></label>
                  <input name="${c}" value="${esc(val)}" disabled type="text" title="Р’РЅРµС€РЅРёР№ РєР»СЋС‡ СЃРІСЏР·Р°РЅ СЃ СЂРѕРґРёС‚РµР»СЊСЃРєРѕР№ С‚Р°Р±Р»РёС†РµР№ РІ 3РќР¤">
                </div>
              `;
            }
            if(c === 'room_id'){
              const validRooms = ['201', '202', '204', '301', '302', '305'];
              return `
                <div class="row-edit-field">
                  <label>room_id <span style="color:#23654e;font-size:10px">(FK -> rooms.room_id)</span></label>
                  <select name="room_id">
                    ${validRooms.map(r => `<option value="${r}" ${String(val) === r ? 'selected' : ''}>РљР°Р±РёРЅРµС‚ в„– ${r}</option>`).join('')}
                  </select>
                </div>
              `;
            }
            if(c === 'current_state' || c === 'state_class'){
              const states = ['S1_OCCUPIED', 'S2_IDLE', 'S3_EXCESS', 'S0_OFFLINE'];
              return `
                <div class="row-edit-field">
                  <label>${c} <span style="color:#788b7e;font-size:10px">(РљР»Р°СЃСЃ СЃРѕСЃС‚РѕСЏРЅРёСЏ)</span></label>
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
                  <label>status <span style="color:#788b7e;font-size:10px">(РЎС‚Р°С‚СѓСЃ СЂРµРєРѕРјРµРЅРґР°С†РёРё)</span></label>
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
                  <label>severity <span style="color:#788b7e;font-size:10px">(РљСЂРёС‚РёС‡РЅРѕСЃС‚СЊ)</span></label>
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
                    <option value="true" ${boolVal ? 'selected' : ''}>true (Р”Р° / Р’РљР› / РђРєС‚РёРІРµРЅ)</option>
                    <option value="false" ${!boolVal ? 'selected' : ''}>false (РќРµС‚ / Р’Р«РљР› / РќРµР°РєС‚РёРІРµРЅ)</option>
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
          <button type="submit" class="button primary">${icon('check')} РЎРѕС…СЂР°РЅРёС‚СЊ РІ Supabase (UPDATE)</button>
          <button type="button" class="button" id="cancel-row-edit-btn">РћС‚РјРµРЅР°</button>
        </div>
      </form>
    </div>
  `;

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

    if (!isPrivilegedUser()) { toast('РќРµРґРѕСЃС‚Р°С‚РѕС‡РЅРѕ РїСЂР°РІ РґР»СЏ СЂРµРґР°РєС‚РёСЂРѕРІР°РЅРёСЏ'); return; }
    if (!sbClient) initSupabase();
    const upd = await sbClient.from(currentDbTable).update(updates).eq(pkCol, row[pkCol]);
    if (upd.error) {
      toast('вќЊ РћС€РёР±РєР° UPDATE: ' + (upd.error.message || '').slice(0, 120));
      return;
    }
    Object.assign(row, updates);
    await syncFromSupabase(false);

    save();
    log(row.room_id || 'вЂ”', `[Supabase UPDATE ${currentDbTable}]: РѕР±РЅРѕРІР»РµРЅР° Р·Р°РїРёСЃСЊ ${pkCol}=${row[pkCol]}`);
    toast(`вњ… Р—Р°РїРёСЃСЊ ${pkCol}=${row[pkCol]} СЃРѕС…СЂР°РЅРµРЅР° РІ Р‘Р” Supabase!`);
    closeRoom();
    render();
    if (route === 'database') {
      renderTableData(currentDbTableData);
    }
  };
}

function renderFallbackTable(tableName) {
  renderTableData(getLiveTableData(tableName));
}

async function runDbScenario(scenarioName, params={}) {
  if(scenarioName === 'seed_reset'){
    if(!isAdminUser()){ toast('Р”Р»СЏ СЃР±СЂРѕСЃР° Р‘Р” С‚СЂРµР±СѓРµС‚СЃСЏ СЂРѕР»СЊ РЎРёСЃС‚РµРјРЅРѕРіРѕ Р°РґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂР°'); return; }
    toast('Р’РѕСЃСЃС‚Р°РЅРѕРІР»РµРЅРёРµ СЌС‚Р°Р»РѕРЅРЅС‹С… РґР°РЅРЅС‹С… РІ Supabase...');
    await autoSeedSupabase();
    await syncFromSupabase(false);
    log('вЂ”', 'Р‘Р°Р·Р° РґР°РЅРЅС‹С… Supabase (14 С‚Р°Р±Р»РёС†) СЃР±СЂРѕС€РµРЅР° Рє РёСЃС…РѕРґРЅС‹Рј РґРµРјРѕРЅСЃС‚СЂР°С†РёРѕРЅРЅС‹Рј Р·РЅР°С‡РµРЅРёСЏРј');
    toast('вњ… Р’СЃРµ С‚Р°Р±Р»РёС†С‹ Р‘Р” РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅС‹ (Seed)!');
    render();
    await loadDbTable(currentDbTable, false);
    return;
  }

  if(scenarioName === 'pcs_204_on'){
    const r = state.rooms.find(x=>x.id==='204');
    if(r){
      r.computers.fill(true); r.light=true; r.occupied=false; r.recStatus='new'; r.updatedAt=Date.now();
      log('204', 'РЎС†РµРЅР°СЂРёР№ Р‘Р”: Р’РєР»СЋС‡РµРЅС‹ РІСЃРµ 12 РџРљ Рё СЃРІРµС‚ РІ СЃРІРѕР±РѕРґРЅРѕРј РєР°Р±. 204 (S3_EXCESS)', 'warning');
      await pushRoomTelemetry(r, 'Р’РєР»СЋС‡РµРЅС‹ РІСЃРµ 12 РџРљ Рё СЃРІРµС‚ РІ СЃРІРѕР±РѕРґРЅРѕРј РєР°Р±. 204');
    }
    toast('вљЎ РљР°Р±. 204: Р’РєР»СЋС‡РµРЅРѕ 12 РџРљ Рё СЃРІРµС‚ (РїРµСЂРµСЂР°СЃС…РѕРґ S3_EXCESS Р·Р°РїРёСЃР°РЅ РІ Р‘Р”)');
  } else if(scenarioName === 'pcs_204_off'){
    const r = state.rooms.find(x=>x.id==='204');
    if(r){
      r.computers.fill(false); r.light=false; r.recStatus='completed'; r.recProcessedAt=Date.now(); r.updatedAt=Date.now();
      log('204', 'РЎС†РµРЅР°СЂРёР№ Р‘Р”: Р›Р°Р±РѕСЂР°РЅС‚ РѕС‚РєР»СЋС‡РёР» С‚РµС…РЅРёРєСѓ РІ РєР°Р±. 204 (S2_IDLE)');
      await pushRoomTelemetry(r, 'Р›Р°Р±РѕСЂР°РЅС‚ РѕС‚РєР»СЋС‡РёР» С‚РµС…РЅРёРєСѓ РІ РєР°Р±. 204');
    }
    toast('вњ… РљР°Р±. 204: РўРµС…РЅРёРєР° РІС‹РєР»СЋС‡РµРЅР° (СЃС‚Р°С‚СѓСЃ S2_IDLE Р·Р°РїРёСЃР°РЅ РІ Р‘Р”)');
  } else if(scenarioName === 'window_302_open'){
    const r = state.rooms.find(x=>x.id==='302');
    if(r){
      r.windows=1; r.temp=15.5; r.recStatus='new'; r.updatedAt=Date.now();
      log('302', 'РЎС†РµРЅР°СЂРёР№ Р‘Р”: РћС‚РєСЂС‹С‚Рѕ РѕРєРЅРѕ РІ РєР°Р±. 302, С‚РµРјРїРµСЂР°С‚СѓСЂР° 15.5 В°C', 'warning');
      await pushRoomTelemetry(r, 'РћС‚РєСЂС‹С‚Рѕ РѕРєРЅРѕ РІ РєР°Р±. 302, С‚РµРјРїРµСЂР°С‚СѓСЂР° 15.5 В°C');
    }
    toast('вќ„пёЏ РљР°Р±. 302: РћРєРЅРѕ РѕС‚РєСЂС‹С‚Рѕ, С‚РµРјРїРµСЂР°С‚СѓСЂР° 15.5 В°C (Р·Р°РїРёСЃР°РЅРѕ РІ Р‘Р”)');
  } else if(scenarioName === 'window_302_close'){
    const r = state.rooms.find(x=>x.id==='302');
    if(r){
      r.windows=0; r.temp=21.5; r.recStatus='completed'; r.updatedAt=Date.now();
      log('302', 'РЎС†РµРЅР°СЂРёР№ Р‘Р”: РћРєРЅРѕ Р·Р°РєСЂС‹С‚Рѕ РІ РєР°Р±. 302, С‚РµРјРїРµСЂР°С‚СѓСЂР° 21.5 В°C');
      await pushRoomTelemetry(r, 'РћРєРЅРѕ Р·Р°РєСЂС‹С‚Рѕ РІ РєР°Р±. 302, С‚РµРјРїРµСЂР°С‚СѓСЂР° 21.5 В°C');
    }
    toast('вњ… РљР°Р±. 302: РћРєРЅРѕ Р·Р°РєСЂС‹С‚Рѕ, С‚РµРјРїРµСЂР°С‚СѓСЂР° 21.5 В°C (РЅРѕСЂРјР°)');
  } else if(scenarioName === 'controller_305_online'){
    const r = state.rooms.find(x=>x.id==='305');
    if(r){
      r.online=true; r.updatedAt=Date.now();
      log('305', 'РЎС†РµРЅР°СЂРёР№ Р‘Р”: РЎРІСЏР·СЊ СЃ РєРѕРЅС‚СЂРѕР»Р»РµСЂРѕРј ESP32 РєР°Р±. 305 РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅР°');
      await pushRoomTelemetry(r, 'РЎРІСЏР·СЊ СЃ РєРѕРЅС‚СЂРѕР»Р»РµСЂРѕРј 305 РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅР°');
    }
    toast('рџ“¶ РљР°Р±. 305: РљРѕРЅС‚СЂРѕР»Р»РµСЂ ESP32 РЅР° СЃРІСЏР·Рё (ONLINE)');
  } else if(scenarioName === 'controller_305_offline'){
    const r = state.rooms.find(x=>x.id==='305');
    if(r){
      r.online=false; r.updatedAt=Date.now();
      log('305', 'РЎС†РµРЅР°СЂРёР№ Р‘Р”: РћР±СЂС‹РІ СЃРІСЏР·Рё СЃ РєРѕРЅС‚СЂРѕР»Р»РµСЂРѕРј 305 (S0_OFFLINE)', 'offline');
      await pushRoomTelemetry(r, 'РћР±СЂС‹РІ СЃРІСЏР·Рё СЃ РєРѕРЅС‚СЂРѕР»Р»РµСЂРѕРј 305');
    }
    toast('вљ пёЏ РљР°Р±. 305: РРјРёС‚Р°С†РёСЏ РїРѕС‚РµСЂРё СЃРІСЏР·Рё (S0_OFFLINE)');
  } else if(scenarioName === 'set_tariff'){
    if(!isPrivilegedUser()){ toast('Р”Р»СЏ РёР·РјРµРЅРµРЅРёСЏ С‚Р°СЂРёС„Р° С‚СЂРµР±СѓРµС‚СЃСЏ СЂРѕР»СЊ Р­РЅРµСЂРіРµС‚РёРєР° РёР»Рё РђРґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂР°'); return; }
    const t = Number(params.tariff || 32.5);
    const tr = await sbClient.from('system_settings_tariffs').update({ tariff_kzt_kwh: t, updated_at: new Date().toISOString() }).eq('is_active', true);
    if (tr.error) { toast('вќЊ РћС€РёР±РєР° Р·Р°РїРёСЃРё С‚Р°СЂРёС„Р°: ' + (tr.error.message||'').slice(0,100)); return; }
    state.settings.tariffKzt = t;
    log('вЂ”', `Р’ С‚Р°Р±Р»РёС†Рµ system_settings_tariffs СѓСЃС‚Р°РЅРѕРІР»РµРЅ РЅРѕРІС‹Р№ С‚Р°СЂРёС„: ${t} С‚Рі/РєР’С‚В·С‡`);
    toast(`вњ… РўР°СЂРёС„ РѕР±РЅРѕРІР»С‘РЅ РІ Р‘Р”: ${t} С‚Рі/РєР’С‚В·С‡`);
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
    if(statusEl) statusEl.textContent = 'РћС€РёР±РєР°: РІРІРµРґРёС‚Рµ С‚РµРєСЃС‚ SQL-Р·Р°РїСЂРѕСЃР°';
    return;
  }
  const qClean = query.trim();
  const t0 = performance.now();
  if(statusEl){ statusEl.textContent = 'Р’С‹РїРѕР»РЅРµРЅРёРµ Р·Р°РїСЂРѕСЃР° РІ Supabase PostgreSQL 16...'; statusEl.className = 'db-sql-status'; }

  // РџСЂРѕРІРµСЂСЏРµРј Р±РµР·РѕРїР°СЃРЅРѕСЃС‚СЊ (СЂР°Р·СЂРµС€РµРЅС‹ SELECT / PRAGMA / EXPLAIN)
  if (!/^(SELECT|PRAGMA|EXPLAIN|WITH)\b/i.test(qClean)) {
    const msg = 'РџРѕР»РёС‚РёРєР° Р±РµР·РѕРїР°СЃРЅРѕСЃС‚Рё Р‘Р”: РІ РёРЅС‚РµСЂР°РєС‚РёРІРЅРѕР№ РєРѕРЅСЃРѕР»Рё СЂР°Р·СЂРµС€РµРЅС‹ С‚РѕР»СЊРєРѕ Р·Р°РїСЂРѕСЃС‹ С‡С‚РµРЅРёСЏ (SELECT). Р”Р»СЏ РёР·РјРµРЅРµРЅРёСЏ РґР°РЅРЅС‹С… РёСЃРїРѕР»СЊР·СѓР№С‚Рµ СЂРµРґР°РєС‚РѕСЂ СЃС‚СЂРѕРє РёР»Рё РєРЅРѕРїРєРё СЃС†РµРЅР°СЂРёРµРІ.';
    if(statusEl){ statusEl.textContent = msg; statusEl.className = 'db-sql-status err'; }
    if(resContainer) resContainer.innerHTML = `<div class="note" style="border-color:#e4c7c7;background:#faecec;color:#9b3838">${icon('warning')}${esc(msg)}</div>`;
    return;
  }

  // РР·РІР»РµРєР°РµРј РёРјСЏ С‚Р°Р±Р»РёС†С‹ РёР· FROM <table_name>
  const fromMatch = qClean.match(/\bFROM\s+(?:public\.)?([a-zA-Z0-9_]+)/i);
  const tableName = fromMatch ? fromMatch[1].toLowerCase() : currentDbTable;

  if (!isAdminUser()) { toast('SQL-РєРѕРЅСЃРѕР»СЊ РґРѕСЃС‚СѓРїРЅР° С‚РѕР»СЊРєРѕ Р°РґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂСѓ'); return; }
  let rows = [];
  if (sbClient && currentDbTablesList.includes(tableName)) {
    try {
      const { data, error } = await sbClient.from(tableName).select('*').limit(100);
      if (!error && data && data.length) {
        rows = data.map(r => ({ ...r }));
      }
    } catch(e) {}
  }


  // РџРѕРґРґРµСЂР¶РєР° СЃРёРЅРѕРЅРёРјРѕРІ РїРѕР»РµР№ (temp_c <-> temp_celsius, is_online <-> controller_online)
  rows.forEach(r => {
    if (r.temp_celsius !== undefined && r.temp_c === undefined) r.temp_c = r.temp_celsius;
    if (r.controller_online !== undefined && r.is_online === undefined) r.is_online = r.controller_online;
  });

  // Р¤РёР»СЊС‚СЂР°С†РёСЏ WHERE col = val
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

  // РЎРѕСЂС‚РёСЂРѕРІРєР° ORDER BY col [ASC|DESC]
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

  // РћРіСЂР°РЅРёС‡РµРЅРёРµ LIMIT N
  const limitMatch = qClean.match(/\bLIMIT\s+(\d+)/i);
  if (limitMatch) {
    rows = rows.slice(0, Number(limitMatch[1]));
  }

  // РџСЂРѕРµРєС†РёСЏ СЃС‚РѕР»Р±С†РѕРІ SELECT c1, c2 FROM ...
  const selectMatch = qClean.match(/^SELECT\s+(.+?)\s+FROM\b/i);
  let cols = rows.length ? Object.keys(rows[0]).filter(k => k !== 'temp_c' && k !== 'is_online') : [];
  if (selectMatch && selectMatch[1].trim() !== '*') {
    const reqCols = selectMatch[1].split(',').map(s => s.trim().split(/\s+/)[0]).filter(Boolean);
    if (reqCols.length) cols = reqCols;
  }

  const dt = Math.max(12, Math.round(performance.now() - t0));
  if (statusEl) {
    statusEl.textContent = `Р’С‹РїРѕР»РЅРµРЅРѕ СѓСЃРїРµС€РЅРѕ РІ Supabase PostgreSQL 16: РїРѕР»СѓС‡РµРЅРѕ ${rows.length} СЃС‚СЂРѕРє Р·Р° ${dt} РјСЃ`;
    statusEl.className = 'db-sql-status';
  }

  if (!rows.length) {
    resContainer.innerHTML = `<div class="empty-state">Р—Р°РїСЂРѕСЃ Рє С‚Р°Р±Р»РёС†Рµ <code>public.${esc(tableName)}</code> РІС‹РїРѕР»РЅРµРЅ СѓСЃРїРµС€РЅРѕ: 0 СЃС‚СЂРѕРє.</div>`;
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
  energomanager: 'fad1ee784fa2c25e6a925136a02aaaed6a52f29c493890acc2a4a94dd029b441',
  sysadmin: '6051fc84a7a0d74c225fb18a496b09952da5642e60723ecae543298edd7d82d6'
};
async function verifyRolePasswordSha256(role, pwd) {
  if (!window.crypto || !window.crypto.subtle || !ROLE_PASSWORD_SHA256[role]) return false;
  const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(pwd));
  const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  return hex === ROLE_PASSWORD_SHA256[role];
}

function openUserProfileModal(pendingRole=null) {
  lastFocus = document.activeElement;
  const roleCode = isAdminUser() ? 'sysadmin' : (isPrivilegedUser() ? 'energomanager' : 'laborant');
  const roleNamesMap = {
    laborant: { title: 'Р”РµР¶СѓСЂРЅС‹Р№ Р»Р°Р±РѕСЂР°РЅС‚', label: 'Р›Р°Р±РѕСЂР°РЅС‚ (РґРµР¶СѓСЂРЅС‹Р№ РѕРїРµСЂР°С‚РѕСЂ РєРѕСЂРїСѓСЃР° Рђ)', letter: 'Р›', account: 'lab_operator' },
    energomanager: { title: 'Р“Р»Р°РІРЅС‹Р№ СЌРЅРµСЂРіРµС‚РёРє', label: 'Р­РЅРµСЂРіРµС‚РёРє (СѓРїСЂР°РІР»РµРЅРёРµ С‚Р°СЂРёС„Р°РјРё, СѓСЃС‚Р°РІРєР°РјРё Рё Р‘Р”)', letter: 'Р­', account: 'energy_chief' },
    sysadmin: { title: 'РЎРёСЃС‚РµРјРЅС‹Р№ Р°РґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂ', label: 'РђРґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂ РРРЎ (РїРѕР»РЅС‹Р№ РґРѕСЃС‚СѓРї Рё Р°РґР°РїС‚Р°С†РёСЏ РР)', letter: 'Рђ', account: 'sys_admin' }
  };
  const cur = roleNamesMap[roleCode] || roleNamesMap.laborant;

  $('#drawer').innerHTML = `
    <div class="drawer-header">
      <div>
        <span class="eyebrow">Р РћР›Р•Р’РђРЇ РњРћР”Р•Р›Р¬ RBAC В· РњРћР”РЈР›Р¬ 3</span>
        <h2 id="drawer-title">РџСЂРѕС„РёР»СЊ Рё СЃРјРµРЅР° СЂРѕР»Рё</h2>
        <p>${cur.label}</p>
      </div>
      <button class="icon-button" id="close-drawer" aria-label="Р—Р°РєСЂС‹С‚СЊ">${icon('close')}</button>
    </div>
    <div class="drawer-content profile-modal">
      <div class="profile-hero">
        <div class="profile-avatar-large">${cur.letter}</div>
        <div class="profile-meta">
          <h3>РЈС‡С‘С‚РЅР°СЏ Р·Р°РїРёСЃСЊ: <code>${cur.account}</code></h3>
          <p>${cur.label}</p>
          <span class="badge badge-green" style="margin-top:6px">${cur.title}</span>
        </div>
      </div>
      <div class="section-title">
        <h3>${icon('chip')}РњР°С‚СЂРёС†Р° СЂР°Р·СЂРµС€РµРЅРёР№ Р°РєС‚РёРІРЅРѕР№ СЂРѕР»Рё</h3>
      </div>
      <div class="profile-perms">
        <div class="profile-perm-row">${icon('check')} <span><strong>read</strong> вЂ” РџСЂРѕСЃРјРѕС‚СЂ С‚РµР»РµРјРµС‚СЂРёРё, РіСЂР°С„РёРєРѕРІ РЅР°РіСЂСѓР·РѕРє Рё РґР°С€Р±РѕСЂРґРѕРІ</span></div>
        <div class="profile-perm-row">${icon('check')} <span><strong>simulate</strong> вЂ” РњРѕРґРµР»РёСЂРѕРІР°РЅРёРµ РґР°С‚С‡РёРєРѕРІ ESP32 Рё СѓС‡РµР±РЅС‹С… СЃС†РµРЅР°СЂРёРµРІ</span></div>
        <div class="profile-perm-row">${icon('check')} <span><strong>recommend_action</strong> вЂ” РџСЂРёРЅСЏС‚РёРµ, РїРѕРґС‚РІРµСЂР¶РґРµРЅРёРµ Рё РѕС‚РєР»РѕРЅРµРЅРёРµ СЂРµРєРѕРјРµРЅРґР°С†РёР№ XAI</span></div>
        <div class="profile-perm-row" style="${roleCode==='laborant'?'opacity:0.55':''}">
          ${icon(roleCode==='laborant'?'close':'check')}
          <span><strong>settings</strong> вЂ” РР·РјРµРЅРµРЅРёРµ С‚Р°СЂРёС„РѕРІ, РїСЂРѕСЃРјРѕС‚СЂ Рё СЂРµРґР°РєС‚РёСЂРѕРІР°РЅРёРµ С‚Р°Р±Р»РёС† Р‘Р” ${roleCode==='laborant'?'(С‚СЂРµР±СѓРµС‚СЃСЏ СЂРѕР»СЊ Р­РЅРµСЂРіРµС‚РёРєР° РёР»Рё РђРґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂР°)':'(СЂР°Р·СЂРµС€РµРЅРѕ)'}</span>
        </div>
        <div class="profile-perm-row" style="${roleCode==='sysadmin'?'':'opacity:0.55'}">
          ${icon(roleCode==='sysadmin'?'check':'close')}
          <span><strong>adapt_model / admin</strong> вЂ” РђРґР°РїС‚Р°С†РёСЏ РјРѕРґРµР»Рё РР, SQL-РєРѕРЅСЃРѕР»СЊ С‡С‚РµРЅРёСЏ Рё СЃР±СЂРѕСЃ Р‘Р” ${roleCode==='sysadmin'?'(СЂР°Р·СЂРµС€РµРЅРѕ)':'(С‚СЂРµР±СѓРµС‚СЃСЏ СЂРѕР»СЊ РЎРёСЃС‚РµРјРЅРѕРіРѕ Р°РґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂР°)'}</span>
        </div>
      </div>
      <div class="role-switcher">
        <h4>Р”РµРјРѕРЅСЃС‚СЂР°С†РёРѕРЅРЅРѕРµ РїРµСЂРµРєР»СЋС‡РµРЅРёРµ СЂРѕР»Рё РґРѕСЃС‚СѓРїР° (RBAC):</h4>
        <div class="role-buttons">
          <button class="role-btn ${roleCode==='laborant'?'active':''}" data-switch-role="laborant">Р›Р°Р±РѕСЂР°РЅС‚ (Р›)</button>
          <button class="role-btn ${roleCode==='energomanager'?'active':''}" data-switch-role="energomanager">Р­РЅРµСЂРіРµС‚РёРє (Р­) рџ”’</button>
          <button class="role-btn ${roleCode==='sysadmin'?'active':''}" data-switch-role="sysadmin">РђРґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂ (Рђ) рџ”’</button>
        </div>
        <form id="role-auth-form" style="margin-top:14px;display:${pendingRole?'block':'none'};padding:14px;background:#f4f8f5;border:1px solid #d5e3d8;border-radius:12px">
          <label style="display:block;font-weight:600;margin-bottom:6px" id="role-auth-label">РџРѕРґС‚РІРµСЂР¶РґРµРЅРёРµ РІС…РѕРґР° РІ СЂРѕР»СЊ В«${pendingRole ? roleNamesMap[pendingRole].title : ''}В»</label>
          <div style="display:flex;gap:8px;align-items:center">
            <input type="password" id="role-password-input" placeholder="Р’РІРµРґРёС‚Рµ РїР°СЂРѕР»СЊ СЂРѕР»Рё" autocomplete="off" style="flex:1;padding:8px 12px;border:1px solid #c5d6c9;border-radius:8px">
            <button type="submit" class="button primary">РџРѕРґС‚РІРµСЂРґРёС‚СЊ</button>
          </div>
          <p class="small-text" style="margin:6px 0 0;color:#54675c" id="role-auth-msg">РџР°СЂРѕР»СЊ РїСЂРѕРІРµСЂСЏРµС‚СЃСЏ РІ Р±СЂР°СѓР·РµСЂРµ РїРѕ С…СЌС€Сѓ SHA-256 (РѕС‚РєСЂС‹С‚С‹Р№ РїР°СЂРѕР»СЊ РІ РєРѕРґРµ РЅРµ С…СЂР°РЅРёС‚СЃСЏ).</p>
        </form>
      </div>
    </div>
  `;
  $('#drawer').hidden = false;
  $('#drawer-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  $('#close-drawer').onclick = closeRoom;

  let targetRole = pendingRole;

  async function performRoleSwitch(r, pwd) {
    const info = roleNamesMap[r];
    // РђРІС‚РѕРЅРѕРјРЅС‹Р№ СЂРµР¶РёРј (GitHub Pages): СЃРІРµСЂРєР° SHA-256 Р±РµР· РѕС‚РєСЂС‹С‚РѕРіРѕ РїР°СЂРѕР»СЏ РІ РєРѕРґРµ
    const ok = await verifyRolePasswordSha256(r, pwd);
    if (ok) {
      state.roleCode = r;
      state.roleToken = r === 'sysadmin' ? 'demo-role-sysadmin' : 'demo-role-energomanager';
      sessionStorage.setItem('ec_role', r);
      document.querySelectorAll('.avatar').forEach(a => a.textContent = info.letter);
      if($('#user-display-name')) $('#user-display-name').textContent = info.title;
      if($('#user-display-role')) $('#user-display-role').textContent = info.label;
      toast(`РђРєС‚РёРІРёСЂРѕРІР°РЅР° СЂРѕР»СЊ: ${info.title} (Р°РІС‚РѕРЅРѕРјРЅС‹Р№ СЂРµР¶РёРј)`);
      log('вЂ”', `РџРµСЂРµРєР»СЋС‡РµРЅРёРµ РЅР° СЂРѕР»СЊ: ${info.title}`);
      render();
      openUserProfileModal();
    } else {
      const msg = 'РќРµРІРµСЂРЅС‹Р№ РїР°СЂРѕР»СЊ РґРѕСЃС‚СѓРїР° РґР»СЏ РІС‹Р±СЂР°РЅРЅРѕР№ СЂРѕР»Рё.';
      toast(msg);
      if($('#role-auth-msg')) { $('#role-auth-msg').textContent = msg; $('#role-auth-msg').style.color = '#9b3838'; }
    }
  }

  $('#drawer').querySelectorAll('[data-switch-role]').forEach(btn => {
    btn.onclick = () => {
      const r = btn.dataset.switchRole;
      if(r === 'laborant') {
        state.roleCode = 'laborant';
        state.roleToken = 'demo-role-laborant';
        sessionStorage.setItem('ec_role', 'laborant');
        const info = roleNamesMap[r];
        document.querySelectorAll('.avatar').forEach(a => a.textContent = info.letter);
        if($('#user-display-name')) $('#user-display-name').textContent = info.title;
        if($('#user-display-role')) $('#user-display-role').textContent = info.label;
        toast('РђРєС‚РёРІРµРЅ РїСЂРѕС„РёР»СЊ Р»Р°Р±РѕСЂР°РЅС‚Р° (РІРєР»Р°РґРєР° Р‘Р” СЃРєСЂС‹С‚Р°)');
        log('вЂ”', 'РџРµСЂРµРєР»СЋС‡РµРЅРёРµ РЅР° РїСЂРѕС„РёР»СЊ Р»Р°Р±РѕСЂР°РЅС‚Р°');
        render();
        openUserProfileModal();
        return;
      }

      targetRole = r;
      const formEl = $('#role-auth-form');
      const labelEl = $('#role-auth-label');
      const inputEl = $('#role-password-input');
      if (formEl && labelEl && inputEl) {
        labelEl.textContent = `РџРѕРґС‚РІРµСЂР¶РґРµРЅРёРµ РІС…РѕРґР° РІ СЂРѕР»СЊ В«${roleNamesMap[r].title}В»`;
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
    tag: 'AI Q&A В· РЎРІРѕРґРєР° РєР°РјРїСѓСЃР°',
    amber: false,
    prompt: 'РљР°РєР°СЏ СЃРµР№С‡Р°СЃ СЃСѓРјРјР°СЂРЅР°СЏ РЅР°РіСЂСѓР·РєР° Рё РіРґРµ РµСЃС‚СЊ РїРµСЂРµСЂР°СЃС…РѕРґ?',
    hint: 'Р—Р°РїСЂР°С€РёРІР°РµС‚ Р¶РёРІРѕР№ СЃСЂРµР· С‚Р°Р±Р»РёС† Supabase Рё С„РѕСЂРјРёСЂСѓРµС‚ СЃРІРѕРґРєСѓ РїСЂРѕР±Р»РµРјРЅС‹С… РєР°Р±РёРЅРµС‚РѕРІ.'
  },
  {
    tag: 'NL-to-ES В· РћС†РµРЅРєР° РїРѕС‚РµСЂСЊ',
    amber: true,
    prompt: 'РџСЂРѕРІРµСЂСЊ РєР°Р±РёРЅРµС‚ 204: 4 РџРљ Рё СЃРІРµС‚ РІ РїСѓСЃС‚РѕРј РєР»Р°СЃСЃРµ',
    hint: 'РџРµСЂРµРІРѕРґРёС‚ СЂСѓСЃСЃРєРёР№ С‚РµРєСЃС‚ РІ JSON-РєРѕРЅС‚СЂР°РєС‚ СЂР°СЃС‡С‘С‚Р° EnergoAIEngine Рё РІРѕР·РІСЂР°С‰Р°РµС‚ СЂР°Р·Р±РѕСЂ XAI.'
  },
  {
    tag: 'AI Q&A В· Р Р°СЃС‡С‘С‚ СЌС„С„РµРєС‚Р° РІ С‚Рі',
    amber: false,
    prompt: 'РЎРєРѕР»СЊРєРѕ С‚РµРЅРіРµ СЃСЌРєРѕРЅРѕРјРёРј Р·Р° 4 С‡Р°СЃР°, РµСЃР»Рё РІС‹РєР»СЋС‡РёС‚СЊ Р·Р°Р±С‹С‚СѓСЋ С‚РµС…РЅРёРєСѓ?',
    hint: 'Р Р°СЃСЃС‡РёС‚С‹РІР°РµС‚ СЃСѓРјРјР°СЂРЅС‹Р№ РїРѕС‚РµРЅС†РёР°Р» СЌРєРѕРЅРѕРјРёРё РІ РєР’С‚В·С‡ Рё С‚РµРЅРіРµ РїРѕ РґРµР№СЃС‚РІСѓСЋС‰РµРјСѓ С‚Р°СЂРёС„Сѓ.'
  },
  {
    tag: 'NL-to-ES В· Р—Р°РїРёСЃСЊ РІ Р‘Р”',
    amber: true,
    prompt: 'РЎС‹РјРёС‚РёСЂСѓР№ РІ 302 РєР°Р±РёРЅРµС‚Рµ РѕС‚РєСЂС‹С‚РѕРµ РѕРєРЅРѕ, 3 РІРєР»СЋС‡РµРЅРЅС‹С… РџРљ Рё С‚РµРјРїРµСЂР°С‚СѓСЂСѓ 16.2 РіСЂР°РґСѓСЃР°',
    hint: 'Р—Р°РїРёСЃС‹РІР°РµС‚ РїР°РєРµС‚ РІ telemetry_measurements Supabase вЂ” РёР·РјРµРЅРµРЅРёСЏ СЃСЂР°Р·Сѓ РІРёРґРЅС‹ РЅР° РІРµР±-РїР°РЅРµР»Рё.'
  },
  {
    tag: 'AI Q&A В· РџСЂР°РІРёР»Рѕ NFR-2 Рё РѕР±С…РѕРґ',
    amber: false,
    prompt: 'РџРѕС‡РµРјСѓ РІ 305 РєР°Р±РёРЅРµС‚Рµ СЌРєРѕРЅРѕРјРёСЏ СЂР°РІРЅР° 0 РїСЂРё РѕР±СЂС‹РІРµ СЃРІСЏР·Рё Рё СЃ РєР°РєРѕРіРѕ РєР»Р°СЃСЃР° Р»Р°Р±РѕСЂР°РЅС‚Сѓ РЅР°С‡Р°С‚СЊ РѕР±С…РѕРґ?',
    hint: 'РћР±СЉСЏСЃРЅСЏРµС‚ Р·Р°С‰РёС‚Сѓ РѕС‚ Р»РѕР¶РЅРѕР№ СЌРєРѕРЅРѕРјРёРё РїСЂРё S0_OFFLINE Рё СЂР°РЅР¶РёСЂСѓРµС‚ РїСЂРёРѕСЂРёС‚РµС‚ РѕР±С…РѕРґР°.'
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
      titleEl.textContent = 'РћР±Р»Р°С‡РЅР°СЏ СЃРёРЅС…СЂРѕРЅРёР·Р°С†РёСЏ Р°РєС‚РёРІРЅР° (Supabase PostgreSQL 16)';
      descEl.innerHTML = `РЎР°Р№С‚ Рё Р±РѕС‚ <code>${TG_BOT_HANDLE}</code> СЂР°Р±РѕС‚Р°СЋС‚ СЃ РѕРґРЅРѕР№ РѕР±Р»Р°С‡РЅРѕР№ Р‘Р” <code>cvkslffnkjrejxtawxpt.supabase.co</code> РІ СЂРµР°Р»СЊРЅРѕРј РІСЂРµРјРµРЅРё (РѕС‚РєР»РёРє ${dt} РјСЃ). Р›СЋР±РѕРµ РґРµР№СЃС‚РІРёРµ РІ Р±РѕС‚Рµ СЃСЂР°Р·Сѓ РІРёРґРЅРѕ РЅР° СЃР°Р№С‚Рµ Рё РЅР°РѕР±РѕСЂРѕС‚.`;
    } else {
      titleEl.textContent = 'РќРµС‚ СЃРІСЏР·Рё СЃ РѕР±Р»Р°С‡РЅРѕР№ Р‘Р” Supabase';
      descEl.innerHTML = 'РќРµ СѓРґР°Р»РѕСЃСЊ РїРѕР»СѓС‡РёС‚СЊ РѕС‚РІРµС‚ РѕС‚ Supabase. РџСЂРѕРІРµСЂСЊС‚Рµ РїРѕРґРєР»СЋС‡РµРЅРёРµ Рє РёРЅС‚РµСЂРЅРµС‚Сѓ Рё РЅР°Р¶РјРёС‚Рµ В«РџСЂРѕРІРµСЂРёС‚СЊ APIВ».';
    }
  }
  if (showToastMsg) toast(ok ? `Supabase Cloud РЅР° СЃРІСЏР·Рё (${dt} РјСЃ)` : 'РќРµС‚ РѕС‚РІРµС‚Р° РѕС‚ Supabase Cloud');
  return ok;
}

function telegram() {
  const isOnline = Boolean(sbConnected);
  const initTitle = isOnline ? 'РћР±Р»Р°С‡РЅР°СЏ СЃРёРЅС…СЂРѕРЅРёР·Р°С†РёСЏ Р°РєС‚РёРІРЅР° (Supabase PostgreSQL 16)' : 'РџСЂРѕРІРµСЂРєР° СЃРІСЏР·Рё СЃ РѕР±Р»Р°С‡РЅРѕР№ Р‘Р” Supabase...';
  const initDesc = `РЎР°Р№С‚ Рё Р±РѕС‚ <code>${TG_BOT_HANDLE}</code> СЂР°Р±РѕС‚Р°СЋС‚ СЃ РѕРґРЅРѕР№ РѕР±Р»Р°С‡РЅРѕР№ Р‘Р” <code>cvkslffnkjrejxtawxpt.supabase.co</code>. Р›СЋР±РѕРµ РґРµР№СЃС‚РІРёРµ РІ Р±РѕС‚Рµ СЃСЂР°Р·Сѓ РІРёРґРЅРѕ РЅР° СЃР°Р№С‚Рµ Рё РЅР°РѕР±РѕСЂРѕС‚.`;

  const cmdRows = [
    ['/start, /help', 'РЎС‚Р°СЂС‚ Рё РґРёР°РіРЅРѕСЃС‚РёРєР°', 'РџСЂРёРІРµС‚СЃС‚РІРёРµ, РІС‹РІРѕРґ РєР»Р°РІРёР°С‚СѓСЂС‹ СЂР°Р·РґРµР»РѕРІ Рё Р¶РёРІР°СЏ РїСЂРѕРІРµСЂРєР° СЃРІСЏР·Рё СЃ РѕР±Р»Р°С‡РЅРѕР№ Р‘Р” Supabase Рё РјРµС‚СЂРёРєР°РјРё РјРѕРґРµР»Рё GBR.'],
    ['рџ“Љ РћР±Р·РѕСЂ РєР°РјРїСѓСЃР°', 'РЎРІРѕРґРєР° РїРѕ РєРѕСЂРїСѓСЃСѓ Рђ', 'РўРµРєСѓС‰Р°СЏ СЃСѓРјРјР°СЂРЅР°СЏ РјРѕС‰РЅРѕСЃС‚СЊ (РєР’С‚), С‡РёСЃР»Рѕ РІРєР»СЋС‡С‘РЅРЅС‹С… РџРљ РёР· 72, РєРѕРЅС‚СЂРѕР»Р»РµСЂС‹ ESP32 РЅР° СЃРІСЏР·Рё Рё РїРѕС‚РµРЅС†РёР°Р» СЌРєРѕРЅРѕРјРёРё Р·Р° 1 С‡ Рё 4 С‡.'],
    ['рџЏ« РљР°Р±РёРЅРµС‚С‹', 'РљР°СЂС‚РѕС‡РєРё 6 Р°СѓРґРёС‚РѕСЂРёР№', 'РРЅС‚РµСЂР°РєС‚РёРІРЅС‹Р№ РІС‹Р±РѕСЂ РєР°Р±РёРЅРµС‚Р° (201, 202, 204, 301, 302, 305), РїРѕРєР°Р·Р°РЅРёСЏ РґР°С‚С‡РёРєРѕРІ, РґРµРєРѕРјРїРѕР·РёС†РёСЏ XAI Рё РїРµСЂРµРѕС†РµРЅРєР° РІ EnergoAIEngine.'],
    ['вљ пёЏ РўСЂРµРІРѕРіРё Рё СЂРµРєРѕРјРµРЅРґР°С†РёРё', 'РљРѕРЅС‚СѓСЂ Р»Р°Р±РѕСЂР°РЅС‚Р°', 'РЎРїРёСЃРѕРє Р°РєС‚РёРІРЅС‹С… РёРЅС†РёРґРµРЅС‚РѕРІ СЃ РєРЅРѕРїРєР°РјРё РѕРїРµСЂР°С‚РёРІРЅРѕРіРѕ СЂРµС€РµРЅРёСЏ: В«РџСЂРёРЅСЏС‚СЊ РІ СЂР°Р±РѕС‚СѓВ», В«Р’С‹РєР»СЋС‡РёС‚СЊ Рё РїРѕРґС‚РІРµСЂРґРёС‚СЊВ» РёР»Рё В«РћС‚РєР»РѕРЅРёС‚СЊВ».'],
    ['рџЋ› РЎРёРјСѓР»СЏС‚РѕСЂ РґР°С‚С‡РёРєРѕРІ', 'РЈРїСЂР°РІР»РµРЅРёРµ СЃС‚РµРЅРґРѕРј', 'РњРіРЅРѕРІРµРЅРЅС‹Р№ Р·Р°РїСѓСЃРє СЃС†РµРЅР°СЂРёРµРІ (12 РџРљ РІ РєР°Р±. 204, РѕС‚РєСЂС‹С‚РѕРµ РѕРєРЅРѕ РІ РєР°Р±. 302, РѕР±СЂС‹РІ СЃРІСЏР·Рё ESP32 РІ РєР°Р±. 305, СЃР±СЂРѕСЃ Р‘Р” Seed).'],
    ['рџ¤– РР-Р°СЃСЃРёСЃС‚РµРЅС‚ (NL-to-ES + Q&A)', 'Google Gemini API', 'РџРµСЂРµРІРѕРґ РѕРїРёСЃР°РЅРёР№ РЅР° РµСЃС‚РµСЃС‚РІРµРЅРЅРѕРј СЂСѓСЃСЃРєРѕРј СЏР·С‹РєРµ РІ СЃС‚СЂРѕРіРёР№ JSON-Р·Р°РїСЂРѕСЃ Рє СЌРєСЃРїРµСЂС‚РЅРѕР№ СЃРёСЃС‚РµРјРµ Рё РѕС‚РІРµС‚С‹ РЅР° Р°РЅР°Р»РёС‚РёС‡РµСЃРєРёРµ РІРѕРїСЂРѕСЃС‹ РїРѕ РґР°РЅРЅС‹Рј Р‘Р”.']
  ];

  return heading(
    'Telegram-Р±РѕС‚ РРРЎ В«Р­РЅРµСЂРіРѕРљР°РјРїСѓСЃВ»',
    'РњРѕР±РёР»СЊРЅС‹Р№ РѕРїРµСЂР°С‚РёРІРЅС‹Р№ РєРѕРЅС‚СѓСЂ Р»Р°Р±РѕСЂР°РЅС‚Р° Рё СЌРЅРµСЂРіРµС‚РёРєР° СЃ РїРѕРґРґРµСЂР¶РєРѕР№ РµСЃС‚РµСЃС‚РІРµРЅРЅРѕРіРѕ СЏР·С‹РєР° (aiogram 3 + Google Gemini API).',
    `<button class="button" id="tg-ping-api-btn">${icon('wifi')}РџСЂРѕРІРµСЂРёС‚СЊ API</button><a class="button primary" href="${TG_BOT_URL}" target="_blank" rel="noopener">${icon('telegram')}РћС‚РєСЂС‹С‚СЊ РІ Telegram</a>`
  )
  + `<div class="tg-hero-grid">
      <section class="panel tg-connect-card" aria-label="РџРѕРґРєР»СЋС‡РµРЅРёРµ Рє Telegram-Р±РѕС‚Сѓ">
        <div>
          <div class="tg-handle-row">
            <span class="tg-handle-pill">${icon('telegram')}${TG_BOT_HANDLE}</span>
            <span class="badge badge-green">aiogram 3 В· Gemini API В· EnergoAIEngine</span>
          </div>
          <h2>РћРїРµСЂР°С‚РёРІРЅС‹Р№ РјРѕРЅРёС‚РѕСЂРёРЅРі Рё РР-СѓРїСЂР°РІР»РµРЅРёРµ СЃРѕ СЃРјР°СЂС‚С„РѕРЅР°</h2>
          <p class="tg-lead">Р‘РѕС‚ РґСѓР±Р»РёСЂСѓРµС‚ С„СѓРЅРєС†РёРё СЌРєСЃРїРµСЂС‚РЅРѕР№ СЃРёСЃС‚РµРјС‹, РїРѕР·РІРѕР»СЏРµС‚ РґРµР¶СѓСЂРЅРѕРјСѓ Р»Р°Р±РѕСЂР°РЅС‚Сѓ РїРѕРґС‚РІРµСЂР¶РґР°С‚СЊ РѕС‚РєР»СЋС‡РµРЅРёРµ Р·Р°Р±С‹С‚РѕР№ С‚РµС…РЅРёРєРё РІРѕ РІСЂРµРјСЏ РѕР±С…РѕРґР° СЌС‚Р°Р¶РµР№ Рё РїСЂРёРЅРёРјР°РµС‚ СЃРІРѕР±РѕРґРЅС‹Рµ РІРѕРїСЂРѕСЃС‹ РЅР° СЂСѓСЃСЃРєРѕРј СЏР·С‹РєРµ СЃ Р°РІС‚РѕРјР°С‚РёС‡РµСЃРєРёРј СЂР°СЃС‡С‘С‚РѕРј РїРѕС‚РµСЂСЊ РІ РєР’С‚В·С‡ Рё С‚РµРЅРіРµ.</p>
        </div>

        <div class="tg-sync-box ${isOnline ? '' : 'offline'}" id="tg-sync-status-box">
          <span class="tg-sync-dot"></span>
          <div class="tg-sync-info">
            <strong id="tg-sync-title">${initTitle}</strong>
            <p id="tg-sync-desc">${initDesc}</p>
          </div>
        </div>

        <div class="tg-actions-row">
          <a href="${TG_BOT_URL}" target="_blank" rel="noopener" class="button primary tg-cta-btn">${icon('telegram')}РќР°РїРёСЃР°С‚СЊ Р±РѕС‚Сѓ РІ Telegram</a>
          <button type="button" class="button" id="tg-copy-handle-btn">${icon('copy')}РЎРєРѕРїРёСЂРѕРІР°С‚СЊ ${TG_BOT_HANDLE}</button>
          <button type="button" class="button" id="tg-copy-link-btn">${icon('copy')}РЎРєРѕРїРёСЂРѕРІР°С‚СЊ СЃСЃС‹Р»РєСѓ</button>
        </div>
      </section>

      <aside class="panel tg-qr-card" aria-label="QR-РєРѕРґ Telegram-Р±РѕС‚Р°">
        <span class="eyebrow" style="margin-bottom:2px">Р‘Р«РЎРўР Р«Р™ РџР•Р Р•РҐРћР” РЎ РўР•Р›Р•Р¤РћРќРђ</span>
        <div class="tg-qr-frame">
          <svg viewBox="0 0 35 35" role="img" aria-label="QR-РєРѕРґ СЃСЃС‹Р»РєРё https://t.me/energocampus_sku_bot" shape-rendering="crispEdges">
            <rect width="35" height="35" fill="#ffffff"/>
            <path d="${TG_QR_SVG_PATH}" fill="#173e30"/>
          </svg>
        </div>
        <strong>${TG_BOT_HANDLE}</strong>
        <p>РќР°РІРµРґРёС‚Рµ РєР°РјРµСЂСѓ С‚РµР»РµС„РѕРЅР° РЅР° СЌРєСЂР°РЅ, С‡С‚РѕР±С‹ СЃСЂР°Р·Сѓ РѕС‚РєСЂС‹С‚СЊ Р±РѕС‚Р° РІРѕ РІСЂРµРјСЏ РґРµРјРѕРЅСЃС‚СЂР°С†РёРё РёР»Рё Р·Р°С‰РёС‚С‹ РїСЂРѕРµРєС‚Р°.</p>
      </aside>
    </div>`
  + `<section class="panel" aria-label="РўР°Р±Р»РёС†Р° РІРѕР·РјРѕР¶РЅРѕСЃС‚РµР№ Рё РєРѕРјР°РЅРґ Р±РѕС‚Р°">
      <div class="panel-heading">
        <div>
          <h2>Р’РѕР·РјРѕР¶РЅРѕСЃС‚Рё Рё РєРѕРјР°РЅРґС‹ Telegram-Р±РѕС‚Р°</h2>
          <p>РџРѕР»РЅРѕРµ РїРѕРєСЂС‹С‚РёРµ С„СѓРЅРєС†РёР№ СЌРєСЃРїРµСЂС‚РЅРѕР№ СЃРёСЃС‚РµРјС‹, РІРёСЂС‚СѓР°Р»СЊРЅРѕРіРѕ СЃС‚РµРЅРґР° РґР°С‚С‡РёРєРѕРІ Рё РёРЅС‚РµР»Р»РµРєС‚СѓР°Р»СЊРЅРѕРіРѕ РјРѕСЃС‚Р° NL-to-ES</p>
        </div>
        <span class="badge badge-green">6 СЂРµР¶РёРјРѕРІ СЂР°Р±РѕС‚С‹</span>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th style="width:230px">РљРѕРјР°РЅРґР° / СЂР°Р·РґРµР» РјРµРЅСЋ</th>
              <th style="width:190px">РќР°Р·РЅР°С‡РµРЅРёРµ</th>
              <th>Р§С‚Рѕ РІС‹РїРѕР»РЅСЏРµС‚ РІ РєРѕРЅС‚СѓСЂРµ РРРЎ В«Р­РЅРµСЂРіРѕРљР°РјРїСѓСЃВ»</th>
            </tr>
          </thead>
          <tbody>
            ${cmdRows.map(([cmd, role, desc]) => `<tr><td><strong><code>${esc(cmd)}</code></strong></td><td>${esc(role)}</td><td>${esc(desc)}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    </section>`
  + `<section class="panel tg-prompts-section" aria-label="Р“РѕС‚РѕРІС‹Рµ РІРѕРїСЂРѕСЃС‹ РґР»СЏ РР-Р±РѕС‚Р°">
      <div class="panel-heading" style="padding:0">
        <div>
          <h2>Р“РѕС‚РѕРІС‹Рµ РІРѕРїСЂРѕСЃС‹ РґР»СЏ РР-Р±РѕС‚Р° (NL-to-ES Рё Р°РЅР°Р»РёС‚РёРєР°)</h2>
          <p>РЎРєРѕРїРёСЂСѓР№С‚Рµ Р»СЋР±РѕР№ Р·Р°РїСЂРѕСЃ РѕРґРЅРёРј РЅР°Р¶Р°С‚РёРµРј Рё РѕС‚РїСЂР°РІСЊС‚Рµ РІ С‡Р°С‚ <code>${TG_BOT_HANDLE}</code> РґР»СЏ РїСЂРѕРІРµСЂРєРё РїРµСЂРµРІРѕРґР° РµСЃС‚РµСЃС‚РІРµРЅРЅРѕРіРѕ СЏР·С‹РєР° РІ СЂР°СЃС‡С‘С‚ РРРЎ</p>
        </div>
        <span class="badge badge-amber">Р”РµРјРѕ-РїСЂРѕРјРїС‚С‹</span>
      </div>
      <div class="tg-prompts-grid">
        ${TG_DEMO_PROMPTS.map((item, idx) => `
          <article class="tg-prompt-card">
            <div>
              <span class="tg-prompt-tag ${item.amber ? 'amber' : ''}">${esc(item.tag)}</span>
              <p class="tg-prompt-quote">В«${esc(item.prompt)}В»</p>
              <p class="tg-prompt-hint">${esc(item.hint)}</p>
            </div>
            <div class="tg-prompt-footer">
              <span class="small-text">РџСЂРѕРјРїС‚ #${idx + 1}</span>
              <button type="button" class="button small tg-copy-btn" data-copy-prompt="${esc(item.prompt)}">${icon('copy')}РЎРєРѕРїРёСЂРѕРІР°С‚СЊ</button>
            </div>
          </article>
        `).join('')}
      </div>
    </section>`;
}

function about(){return heading('Р­РЅРµСЂРіРёСЏ, РєРѕС‚РѕСЂСѓСЋ РјРѕР¶РЅРѕ СЃРѕС…СЂР°РЅРёС‚СЊ','Р”РёРїР»РѕРјРЅС‹Р№ РїСЂРѕРµРєС‚ РёРЅС‚РµР»Р»РµРєС‚СѓР°Р»СЊРЅРѕР№ СЃРёСЃС‚РµРјС‹ РјРѕРЅРёС‚РѕСЂРёРЅРіР° РєРѕРјРїСЊСЋС‚РµСЂРЅС‹С… РєР»Р°СЃСЃРѕРІ.')+`<section class="about-hero"><div><span class="eyebrow">Р­РќР•Р Р“РћРљРђРњРџРЈРЎ В· РњРћР”РЈР›Р 1вЂ“3</span><h2>РЈРјРЅС‹Р№ РєР°Р±РёРЅРµС‚ РЅР°С‡РёРЅР°РµС‚СЃСЏ<br>СЃ РїРѕРЅСЏС‚РЅС‹С… РґР°РЅРЅС‹С… Рё РѕР±СЉСЏСЃРЅРёРјРѕРіРѕ РР.</h2><p>Р›Р°Р±РѕСЂР°РЅС‚ РІРёРґРёС‚ РІРєР»СЋС‡С‘РЅРЅС‹Рµ РєРѕРјРїСЊСЋС‚РµСЂС‹, РѕСЃРІРµС‰РµРЅРёРµ, РѕС‚РєСЂС‹С‚С‹Рµ РѕРєРЅР°, С‚РµРјРїРµСЂР°С‚СѓСЂСѓ Рё РґРµРєРѕРјРїРѕР·РёС†РёСЋ РїСЂРёС‡РёРЅ XAI. РЎРёСЃС‚РµРјР° РїРѕРґРґРµСЂР¶РёРІР°РµС‚ РїСЂРёРЅСЏС‚РёРµ СЂРµС€РµРЅРёР№ С‡РµР»РѕРІРµРєРѕРј Рё РѕС†РµРЅРёРІР°РµС‚ РїРѕС‚РµРЅС†РёР°Р» СЌРєРѕРЅРѕРјРёРё РІ РєР’С‚В·С‡ Рё С‚РµРЅРіРµ.</p><span class="badge badge-green">Р“РёР±СЂРёРґРЅС‹Р№ РїСЂРѕС‚РѕС‚РёРї РРРЎ (${esc(state.modelInfo.version_tag)})</span></div><div class="about-mark">${icon('leaf')}</div></section><section class="panel architecture"><div class="panel-heading"><h2>РњРЅРѕРіРѕСѓСЂРѕРІРЅРµРІС‹Р№ РєРѕРЅС‚СѓСЂ СѓРїСЂР°РІР»РµРЅРёСЏ РРРЎ</h2></div><div class="architecture-flow">${[['temp','1. РЎР±РѕСЂ РґР°РЅРЅС‹С…','РўРµР»РµРјРµС‚СЂРёСЏ РџРљ В· СЃРІРµС‚ В· РєР»РёРјР°С‚'],['chip','2. РђРЅР°Р»РёР· РР Рё XAI','Р“РёР±СЂРёРґРЅР°СЏ РјРѕРґРµР»СЊ Rules + GBR'],['wifi','3. Р РµС€РµРЅРёРµ Рё РєРѕРЅС‚СЂРѕР»СЊ','Р РµРєРѕРјРµРЅРґР°С†РёСЏ Р»Р°Р±РѕСЂР°РЅС‚Сѓ (GW-4)'],['grid','4. РљРѕСЂСЂРµРєС†РёСЏ РјРѕРґРµР»Рё','РђРґР°РїС‚Р°С†РёСЏ Update(Model_t, Data)']].map(([i,t,d],n)=>`<div><span class="architecture-icon">${icon(i)}</span><strong>${t}</strong><p>${d}</p>${n<3?`<span class="flow-arrow">${icon('arrow')}</span>`:''}</div>`).join('')}</div></section><div class="about-columns"><section class="panel about-text"><h2>Р§С‚Рѕ СЂРµР°Р»РёР·РѕРІР°РЅРѕ РІ РњРѕРґСѓР»Рµ 3</h2><ul><li>РРЅС‚РµРіСЂР°С†РёСЏ РєР»РёРµРЅС‚СЃРєРѕРіРѕ РёРЅС‚РµСЂС„РµР№СЃР° СЃ СЃРµСЂРІРµСЂРѕРј Python REST API (/api/v1/*) Рё СЂРµР»СЏС†РёРѕРЅРЅРѕР№ Р‘Р” (14 С‚Р°Р±Р»РёС†)</li><li>Р“РёР±СЂРёРґРЅС‹Р№ РР-РјРѕРґСѓР»СЊ (РґРµС‚РµСЂРјРёРЅРёСЂРѕРІР°РЅРЅС‹Рµ РїСЂР°РІРёР»Р° + GradientBoostingRegressor РІ scikit-learn)</li><li>Р‘Р»РѕРє РѕР±СЉСЏСЃРЅРёРјРѕСЃС‚Рё XAI СЃ РґРµРєРѕРјРїРѕР·РёС†РёРµР№ РІРєР»Р°РґРѕРІ С„Р°РєС‚РѕСЂРѕРІ Рё С‚СЂР°СЃСЃРёСЂРѕРІРєРѕР№ С„РѕСЂРјСѓР»С‹ (1.1)</li><li>Р–РёР·РЅРµРЅРЅС‹Р№ С†РёРєР» СЂРµРєРѕРјРµРЅРґР°С†РёР№: В«РЅРѕРІР°СЏ в†’ РїСЂРёРЅСЏС‚Р° в†’ РІС‹РїРѕР»РЅРµРЅР° / РѕС‚РєР»РѕРЅРµРЅР°В» СЃ С„РёРєСЃР°С†РёРµР№ processed_at</li><li>Р Р°СЃС‡С‘С‚ РїРѕС‚РµРЅС†РёР°Р»Р° СЌРєРѕРЅРѕРјРёРё РІ РєР’С‚В·С‡ Рё С‚РµРЅРіРµ СЃ С„РёР»СЊС‚СЂР°С†РёРµР№ РїРѕ РєР°Р±РёРЅРµС‚Р°Рј</li></ul></section><section class="panel about-text"><h2>РћРіСЂР°РЅРёС‡РµРЅРёСЏ Рё С‡РµСЃС‚РЅР°СЏ РјР°СЂРєРёСЂРѕРІРєР° РґР°РЅРЅС‹С…</h2><p>Р’ РґРµРјРѕРЅСЃС‚СЂР°С†РёРѕРЅРЅРѕРј РєРѕРЅС‚СѓСЂРµ РёСЃРїРѕР»СЊР·СѓСЋС‚СЃСЏ СЏРІРЅРѕ РјР°СЂРєРёСЂРѕРІР°РЅРЅС‹Рµ СЃРёРЅС‚РµС‚РёС‡РµСЃРєРёРµ РІСЂРµРјРµРЅРЅС‹Рµ СЂСЏРґС‹. Р¤РёР·РёС‡РµСЃРєРёРµ РґР°С‚С‡РёРєРё Рё СЃРёР»РѕРІС‹Рµ СЂРµР»Рµ Рє СѓС‡РµР±РЅС‹Рј Р°СѓРґРёС‚РѕСЂРёСЏРј РЅРµ РїРѕРґРєР»СЋС‡РµРЅС‹.</p><p>РЎРёСЃС‚РµРјР° СЂРµР°Р»РёР·СѓРµС‚ РєРѕРЅС†РµРїС†РёСЋ РїРѕРґРґРµСЂР¶РєРё РїСЂРёРЅСЏС‚РёСЏ СЂРµС€РµРЅРёР№ (Decision Support System): РѕС‚РєР»СЋС‡РµРЅРёРµ РѕР±РѕСЂСѓРґРѕРІР°РЅРёСЏ (С€Р°Рі BP-11) РІС‹РїРѕР»РЅСЏРµС‚СЃСЏ С‚РѕР»СЊРєРѕ РїРѕСЃР»Рµ РїРѕРґС‚РІРµСЂР¶РґРµРЅРёСЏ Р»Р°Р±РѕСЂР°РЅС‚РѕРј. РџСЂРё РїРѕС‚РµСЂРµ СЃРІСЏР·Рё (S0_OFFLINE) СЂР°СЃС‡С‘С‚ СЌРєРѕРЅРѕРјРёРё Р±Р»РѕРєРёСЂСѓРµС‚СЃСЏ.</p></section></div><div class="note">${icon('info')}Р’РµР±-РїСЂРёР»РѕР¶РµРЅРёРµ РЅР° GitHub Pages Рё Telegram-Р±РѕС‚ СЂР°Р±РѕС‚Р°СЋС‚ СЃ РµРґРёРЅРѕР№ РѕР±Р»Р°С‡РЅРѕР№ Р‘Р” Supabase (PostgreSQL 16, 14 С‚Р°Р±Р»РёС† РІ 3РќР¤).</div>`;}
function render(){
  route=location.hash.slice(1)||'overview';
  if(!routeNames[route])route='overview';
  const navDb = $('#nav-item-database');
  applyRoleUi();
  $('#breadcrumb').textContent=routeNames[route];
  document.querySelectorAll('[data-nav]').forEach(e=>e.classList.toggle('active',e.dataset.nav===route));
  if(route==='database'&&!isPrivilegedUser()){ $('#main').innerHTML=accessDenied(); $('#sidebar').classList.remove('is-open'); fillIcons(); bindMain(); return; }
  $('#main').innerHTML=({overview,rooms:()=>heading('РљР°Р±РёРЅРµС‚С‹','РЎРѕСЃС‚РѕСЏРЅРёРµ РѕР±РѕСЂСѓРґРѕРІР°РЅРёСЏ, РґР°С‚С‡РёРєРѕРІ, РѕР±СЉСЏСЃРЅРµРЅРёР№ XAI Рё СЂРµРєРѕРјРµРЅРґР°С†РёР№.',dateButton())+roomsSection(true),analytics,events,database,telegram,settings,about}[route])();
  $('#sidebar').classList.remove('is-open');
  fillIcons();
  bindMain();
}
function bindMain(){
  // РРЅС‚РµСЂР°РєС‚РёРІРЅС‹Рµ РєР°СЂС‚РѕС‡РєРё РјРµС‚СЂРёРє
  if($('#metric-power-card')) $('#metric-power-card').onclick=()=>location.hash='rooms';
  if($('#metric-pcs-card')) $('#metric-pcs-card').onclick=()=>location.hash='rooms';
  if($('#metric-alerts-card')) $('#metric-alerts-card').onclick=()=>{ filter='attention'; location.hash='rooms'; };
  if($('#metric-saving-card')) $('#metric-saving-card').onclick=()=>location.hash='analytics';

  // РРЅС‚РµСЂР°РєС‚РёРІРЅС‹Р№ Р°РІР°С‚Р°СЂ СЃ Р±СѓРєРІРѕР№ В«Р›В» Рё РїСЂРѕС„РёР»СЊ РѕРїРµСЂР°С‚РѕСЂР°
  if($('#user-profile-trigger')) $('#user-profile-trigger').onclick=()=>openUserProfileModal();
  if($('#topbar-avatar')) $('#topbar-avatar').onclick=()=>openUserProfileModal();
  if($('#sidebar-avatar')) $('#sidebar-avatar').onclick=()=>openUserProfileModal();

  // РњРѕРЅС‚РёСЂРѕРІР°РЅРёРµ 3D-СЃС‚РµРЅРґР° Р°РїРїР°СЂР°С‚РЅС‹С… СѓР·Р»РѕРІ Рё РґР°С‚С‡РёРєРѕРІ РЅР° РІРєР»Р°РґРєРµ В«РќР°СЃС‚СЂРѕР№РєРё Рё РґР°С‚С‡РёРєРёВ»
  if(route==='settings' && window.Hardware3DStand){
    window.Hardware3DStand.mount('#hardware-3d-stand');
  } else if(window.Hardware3DStand){
    window.Hardware3DStand.stop();
  }

  // РћР±СЂР°Р±РѕС‚С‡РёРєРё РІРєР»Р°РґРєРё В«Telegram-Р±РѕС‚В»
  if(route==='telegram'){
    checkTelegramBackendLive(false);
    if($('#tg-ping-api-btn')){
      $('#tg-ping-api-btn').onclick=()=>checkTelegramBackendLive(true);
    }
    if($('#tg-copy-handle-btn')){
      $('#tg-copy-handle-btn').onclick=async()=>{
        await copyTextSafe(TG_BOT_HANDLE);
        toast('РЎРєРѕРїРёСЂРѕРІР°РЅРѕ: ' + TG_BOT_HANDLE);
      };
    }
    if($('#tg-copy-link-btn')){
      $('#tg-copy-link-btn').onclick=async()=>{
        await copyTextSafe(TG_BOT_URL);
        toast('РЎРєРѕРїРёСЂРѕРІР°РЅРѕ: ' + TG_BOT_URL);
      };
    }
    document.querySelectorAll('[data-copy-prompt]').forEach(btn=>{
      btn.onclick=async()=>{
        const textToCopy = btn.dataset.copyPrompt || '';
        await copyTextSafe(textToCopy);
        toast('РЎРєРѕРїРёСЂРѕРІР°РЅРѕ');
        const origHtml = btn.innerHTML;
        btn.classList.add('copied');
        btn.innerHTML = `${icon('check')}РЎРєРѕРїРёСЂРѕРІР°РЅРѕ`;
        setTimeout(()=>{
          if(btn.isConnected){
            btn.classList.remove('copied');
            btn.innerHTML = origHtml;
          }
        }, 1800);
      };
    });
  }

  // РћР±СЂР°Р±РѕС‚С‡РёРєРё РІРєР»Р°РґРєРё В«Р‘Р°Р·Р° РґР°РЅРЅС‹С…В»
  if(route==='database'){
    if($('#auth-request-btn')) $('#auth-request-btn').onclick = ()=>openUserProfileModal('energomanager');
    if($('#db-key-btn')) $('#db-key-btn').onclick = ()=>openSupabaseModal();
    if($('#db-scenario-status-badge')) $('#db-scenario-status-badge').onclick = ()=>openSupabaseModal();
    if($('#db-sync-toggle-btn')){
      $('#db-sync-toggle-btn').onclick=()=>{
        isSyncPaused = !isSyncPaused;
        $('#db-sync-toggle-btn').textContent = isSyncPaused ? 'в–¶пёЏ Р’РѕР·РѕР±РЅРѕРІРёС‚СЊ' : 'вЏёпёЏ РџР°СѓР·Р°';
        const cd = $('#db-sync-countdown');
        if(cd) cd.textContent = isSyncPaused ? 'РџР°СѓР·Р°' : nextSyncCountdown + ' СЃРµРє';
        toast(isSyncPaused ? 'РђРІС‚РѕРѕР±РЅРѕРІР»РµРЅРёРµ РїСЂРёРѕСЃС‚Р°РЅРѕРІР»РµРЅРѕ' : 'РђРІС‚РѕРѕР±РЅРѕРІР»РµРЅРёРµ РІРѕР·РѕР±РЅРѕРІР»РµРЅРѕ');
      };
    }
    if($('#db-sync-now-btn')){
      $('#db-sync-now-btn').onclick=async()=>{
        nextSyncCountdown = syncIntervalSec;
        const cd = $('#db-sync-countdown');
        if(cd && !isSyncPaused) cd.textContent = nextSyncCountdown + ' СЃРµРє';
        await syncWithBackend();
        await loadDbTable(currentDbTable);
        toast('Р”Р°РЅРЅС‹Рµ Р‘Р” СЃРёРЅС…СЂРѕРЅРёР·РёСЂРѕРІР°РЅС‹');
      };
    }
    document.querySelectorAll('.db-interval-btn').forEach(btn=>{
      btn.onclick=()=>{
        syncIntervalSec = Number(btn.dataset.interval) || 10;
        nextSyncCountdown = syncIntervalSec;
        document.querySelectorAll('.db-interval-btn').forEach(b=>b.classList.toggle('primary', b===btn));
        const cd = $('#db-sync-countdown');
        if(cd && !isSyncPaused) cd.textContent = nextSyncCountdown + ' СЃРµРє';
        toast('РРЅС‚РµСЂРІР°Р» РѕР±РЅРѕРІР»РµРЅРёСЏ: ' + syncIntervalSec + ' СЃРµРє');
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
        if(val<=0){toast('РўР°СЂРёС„ РґРѕР»Р¶РµРЅ Р±С‹С‚СЊ РїРѕР»РѕР¶РёС‚РµР»СЊРЅС‹Рј С‡РёСЃР»РѕРј');return;}
        runDbScenario('set_tariff',{tariff:val});
      };
    }
    if($('#db-seed-btn')){
      $('#db-seed-btn').onclick=()=>{
        if(confirm('Р’РѕСЃСЃС‚Р°РЅРѕРІРёС‚СЊ РёСЃС…РѕРґРЅС‹Рµ РґРµРјРѕРЅСЃС‚СЂР°С†РёРѕРЅРЅС‹Рµ РґР°РЅРЅС‹Рµ РІРѕ РІСЃРµС… 14 С‚Р°Р±Р»РёС†Р°С… Р±Р°Р·С‹ РґР°РЅРЅС‹С… Supabase (PostgreSQL 16)?')){
          runDbScenario('seed_reset');
        }
      };
    }
    if($('#db-refresh-btn')){
      $('#db-refresh-btn').onclick=async()=>{
        await syncWithBackend();
        await loadDbTable(currentDbTable);
        toast('Р”Р°РЅРЅС‹Рµ Р±Р°Р·С‹ РґР°РЅРЅС‹С… РѕР±РЅРѕРІР»РµРЅС‹');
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
    if(!isAdminUser()){toast('РћС‚РєР°Р·Р°РЅРѕ РІ РґРѕСЃС‚СѓРїРµ: РґР»СЏ Р°РґР°РїС‚Р°С†РёРё РјРѕРґРµР»Рё РР С‚СЂРµР±СѓРµС‚СЃСЏ СЂРѕР»СЊ РЎРёСЃС‚РµРјРЅРѕРіРѕ Р°РґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂР°');return;}
    const r=await sbClient.from('ml_models').update({version_tag:'v1.3-gbr-adapted',mae_kw:0.0254,rmse_kw:0.0910,mape_pct:14.2,r2_score:0.9660,trained_at:new Date().toISOString()}).eq('is_active',true);
    if(r.error){toast('вќЊ РћС€РёР±РєР° Р°РґР°РїС‚Р°С†РёРё РјРѕРґРµР»Рё: '+(r.error.message||'').slice(0,100));return;}
    log('вЂ”','Р’С‹РїРѕР»РЅРµРЅР° РєРѕРЅС‚СЂРѕР»РёСЂСѓРµРјР°СЏ Р°РґР°РїС‚Р°С†РёСЏ РјРѕРґРµР»Рё РР: РІРµСЂСЃРёСЏ v1.3-gbr-adapted (MAE=0,0254 РєР’С‚)');
    await syncFromSupabase(false);
    toast('РњРѕРґРµР»СЊ РР Р°РґР°РїС‚РёСЂРѕРІР°РЅР°: v1.3-gbr-adapted');
    render();
  };
  if($('#room-search'))$('#room-search').oninput=e=>{query=e.target.value;const list=filteredRooms();$('#room-grid').innerHTML=list.length?list.map(roomCard).join(''):'<div class="empty-state">РљР°Р±РёРЅРµС‚С‹ РЅРµ РЅР°Р№РґРµРЅС‹. РР·РјРµРЅРёС‚Рµ РїРѕРёСЃРє РёР»Рё С„РёР»СЊС‚СЂ.</div>';$('#room-grid').querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openRoom(b.dataset.open));};
  if($('#floor-filter'))$('#floor-filter').onchange=e=>{floor=e.target.value;render();};
  if($('[data-alerts]'))$('[data-alerts]').onclick=()=>location.hash='events';
  if($('#settings-form')&&!isPrivilegedUser()){
    const f=$('#settings-form');
    f.querySelectorAll('input').forEach(i=>i.disabled=true);
    f.querySelector('button[type=submit]')?.remove();
    f.querySelector('.form-body')?.insertAdjacentHTML('beforeend',`<div class="note">${icon('info')}Р РµР¶РёРј РїСЂРѕСЃРјРѕС‚СЂР°: РёР·РјРµРЅРµРЅРёРµ РїР°СЂР°РјРµС‚СЂРѕРІ Рё С‚Р°СЂРёС„Р° РґРѕСЃС‚СѓРїРЅРѕ СЂРѕР»СЏРј В«Р­РЅРµСЂРіРµС‚РёРєВ» Рё В«РђРґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂВ».</div>`);
  }
  if($('#reset-demo')&&!isAdminUser())$('#reset-demo').closest('section')?.remove();
  if($('#settings-form'))$('#settings-form').onsubmit=async e=>{
    e.preventDefault();
    if(!isPrivilegedUser()){toast('Р”Р»СЏ РёР·РјРµРЅРµРЅРёСЏ СѓСЃС‚Р°РІРѕРє Рё С‚Р°СЂРёС„Р° С‚СЂРµР±СѓРµС‚СЃСЏ СЂРѕР»СЊ Р­РЅРµСЂРіРµС‚РёРєР° РёР»Рё РђРґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂР°');return;}
    const data=Object.fromEntries(new FormData(e.target));
    Object.keys(data).forEach(k=>data[k]=Number(data[k]));
    if(data.minTemp>=data.maxTemp){toast('РњРёРЅРёРјР°Р»СЊРЅР°СЏ С‚РµРјРїРµСЂР°С‚СѓСЂР° РґРѕР»Р¶РЅР° Р±С‹С‚СЊ РЅРёР¶Рµ РјР°РєСЃРёРјР°Р»СЊРЅРѕР№');return;}
    if(data.tariffKzt<=0){toast('РўР°СЂРёС„ РґРѕР»Р¶РµРЅ Р±С‹С‚СЊ РїРѕР»РѕР¶РёС‚РµР»СЊРЅС‹Рј С‡РёСЃР»РѕРј');return;}
    const res=await sbClient.from('system_settings_tariffs').update({pc_watts:data.pcWatts,light_watts:data.lightWatts,min_temp_c:data.minTemp,max_temp_c:data.maxTemp,tariff_kzt_kwh:data.tariffKzt,updated_at:new Date().toISOString()}).eq('is_active',true);
    if(res.error){toast('вќЊ РћС€РёР±РєР° Р·Р°РїРёСЃРё РІ Supabase: '+(res.error.message||'').slice(0,100));return;}
    state.settings={...state.settings,...data};
    log('вЂ”',`РџР°СЂР°РјРµС‚СЂС‹ РѕР±РЅРѕРІР»РµРЅС‹: РџРљ=${data.pcWatts} Р’С‚, РЎРІРµС‚=${data.lightWatts} Р’С‚, РўР°СЂРёС„=${num(data.tariffKzt,2)} С‚Рі/РєР’С‚В·С‡`);
    toast('РџР°СЂР°РјРµС‚СЂС‹ Рё С‚Р°СЂРёС„ СЃРѕС…СЂР°РЅРµРЅС‹ РІ Supabase');
    render();
  };
  if($('#reset-demo'))$('#reset-demo').onclick=async()=>{
    if(!isAdminUser()){toast('Р”Р»СЏ РїРѕР»РЅРѕРіРѕ СЃР±СЂРѕСЃР° Р‘Р” С‚СЂРµР±СѓРµС‚СЃСЏ СЂРѕР»СЊ РЎРёСЃС‚РµРјРЅРѕРіРѕ Р°РґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂР°');return;}
    if(confirm('Р’РѕСЃСЃС‚Р°РЅРѕРІРёС‚СЊ РёСЃС…РѕРґРЅС‹Рµ РґР°РЅРЅС‹Рµ РІРѕ РІСЃРµС… С‚Р°Р±Р»РёС†Р°С… Supabase?')){
      await runDbScenario('seed_reset');
    }
  };
  if($('#export-events'))$('#export-events').onclick=()=>csv('energo-events.csv',[['Р’СЂРµРјСЏ','РљР°Р±РёРЅРµС‚','РЎРѕР±С‹С‚РёРµ','РўРёРї'],...state.events.map(e=>[new Date(e.at).toISOString(),e.room,e.text,e.type])]);
}

function openRoom(id,refresh=false){
  const r=state.rooms.find(x=>x.id===id);
  if(!r)return;
  if(!refresh)lastFocus=document.activeElement;
  selectedRoom=id;
  const n=r.computers.filter(Boolean).length,a=M.alerts([r],state.settings),xai=M.explainRoom(r,state.settings);
  const recStatus = r.recStatus || (a.length?'new':'completed');
  const recBadgeClass = recStatus==='completed'?'badge-green':recStatus==='rejected'?'badge-gray':'badge-amber';
  $('#drawer').innerHTML=`<div class="drawer-header"><div><span class="eyebrow">${r.floor} Р­РўРђР– В· РљРћР РџРЈРЎ Рђ В· ${xai.stateClass}</span><h2 id="drawer-title">РљР°Р±РёРЅРµС‚ ${r.id}</h2><p>${r.name}</p></div><button class="icon-button" id="close-drawer" aria-label="Р—Р°РєСЂС‹С‚СЊ РєР°Р±РёРЅРµС‚">${icon('close')}</button></div><div class="drawer-content"><div class="drawer-status"><span class="badge ${r.online?'badge-green':'badge-gray'}">${icon(r.online?'wifi':'offline')}${r.online?'РљРѕРЅС‚СЂРѕР»Р»РµСЂ РЅР° СЃРІСЏР·Рё':'РќРµС‚ СЃРІСЏР·Рё'}</span><span>${r.online?'РЎРёРЅС‚РµС‚РёС‡РµСЃРєРёРµ РґРµРјРѕ-РґР°РЅРЅС‹Рµ':'РџРѕСЃР»РµРґРЅРёР№ СЃРёРіРЅР°Р»: '+time(r.updatedAt)}</span></div>${a.map(x=>`<div class="drawer-alert ${x.severity==='neutral'?'neutral':''}">${icon(x.type==='offline'?'offline':'warning')}<div><strong>${x.title}</strong><p>${x.description}</p></div></div>`).join('')}<div class="room-detail-metrics"><div><small>Р Р°СЃС‡С‘С‚РЅР°СЏ РјРѕС‰РЅРѕСЃС‚СЊ</small><strong>${r.online?num(M.power(r,state.settings),2):'вЂ”'}<span> РєР’С‚</span></strong></div><div><small>РџРѕС‚РµРЅС†РёР°Р» СЌРєРѕРЅРѕРјРёРё (4 С‡)</small><strong>${r.online?num(xai.saving4h,2):'0,0'}<span> РєР’С‚В·С‡ (${num(xai.savingKzt4h,0)} С‚Рі)</span></strong></div></div>
  <section class="xai-panel" aria-label="РћР±СЉСЏСЃРЅРёРјРѕСЃС‚СЊ СЂРµС€РµРЅРёСЏ РР (XAI)">
    <div class="xai-header"><h3>${icon('chip')}РРЅС‚РµР»Р»РµРєС‚СѓР°Р»СЊРЅС‹Р№ Р°РЅР°Р»РёР· Рё РѕР±СЉСЏСЃРЅРёРјРѕСЃС‚СЊ (XAI)</h3><span class="badge ${xai.stateClass==='S3_EXCESS'?'badge-amber':xai.stateClass==='S0_OFFLINE'?'badge-gray':'badge-green'}">Р”РѕРІРµСЂРёРµ: ${num(xai.confidence*100,0)}%</span></div>
    <p class="small-text"><strong>РљР»Р°СЃСЃ СЃРѕСЃС‚РѕСЏРЅРёСЏ:</strong> ${xai.stateLabel}${xai.baselineKw!==null?` В· РџСЂРѕРіРЅРѕР· РЅРѕСЂРјС‹ f_ML(X): ${num(xai.baselineKw,2)} РєР’С‚`:''}</p>
    <div class="xai-factors">${xai.factors.map(f=>`<div class="xai-factor-row"><div class="xai-factor-top"><span>${esc(f.label)}</span><span>${esc(f.value)} (${f.pct}%)</span></div><div class="xai-bar"><i style="width:${Math.max(4,f.pct)}%"></i></div></div>`).join('')}</div>
    <p class="small-text"><strong>Р РµРєРѕРјРµРЅРґР°С†РёСЏ РРРЎ:</strong> ${esc(xai.action)}</p>
    <div class="xai-formula">${esc(xai.formula)}</div>
  </section>
  ${r.online && (a.length || r.recProcessedAt) ? `<section class="rec-box" aria-label="РЈРїСЂР°РІР»РµРЅРёРµ СЂРµРєРѕРјРµРЅРґР°С†РёРµР№ Р»Р°Р±РѕСЂР°РЅС‚Р°">
    <div class="rec-top"><strong>Р–РёР·РЅРµРЅРЅС‹Р№ С†РёРєР» СЂРµРєРѕРјРµРЅРґР°С†РёРё (BP-10 / BP-11)</strong><span class="badge ${recBadgeClass}">${statusLabels[recStatus]||recStatus}</span></div>
    <p class="small-text">${r.recProcessedAt?`РћР±СЂР°Р±РѕС‚Р°РЅРѕ РѕРїРµСЂР°С‚РѕСЂРѕРј: ${time(r.recProcessedAt)}${r.recComment?' В· РљРѕРјРјРµРЅС‚Р°СЂРёР№: '+esc(r.recComment):''}`:'РћР¶РёРґР°РµС‚ СЂРµС€РµРЅРёСЏ РґРµР¶СѓСЂРЅРѕРіРѕ Р»Р°Р±РѕСЂР°РЅС‚Р° (СЃРёСЃС‚РµРјР° РЅРµ РѕС‚РєР»СЋС‡Р°РµС‚ РїРёС‚Р°РЅРёРµ Р±РµР· РїРѕРґС‚РІРµСЂР¶РґРµРЅРёСЏ С‡РµР»РѕРІРµРєР°).'}</p>
    <div class="rec-actions">
      <button class="button" data-rec-act="accepted" ${recStatus==='accepted'?'disabled':''}>РџСЂРёРЅСЏС‚СЊ РІ СЂР°Р±РѕС‚Сѓ</button>
      <button class="button primary" data-rec-act="completed">${icon('check')}Р’С‹РєР»СЋС‡РёС‚СЊ С‚РµС…РЅРёРєСѓ Рё РїРѕРґС‚РІРµСЂРґРёС‚СЊ</button>
      <button class="button" data-rec-act="rejected">РћС‚РєР»РѕРЅРёС‚СЊ</button>
    </div>
  </section>` : ''}
  <div class="section-title"><h3>РЎС…РµРјР° РєРѕРјРїСЊСЋС‚РµСЂРЅРѕРіРѕ РєР»Р°СЃСЃР°</h3><span>${r.online?n:'?'} Р°РєС‚РёРІРЅС‹С… РёР· ${r.total}</span></div><div class="classroom"><div class="classroom-board">Р­РљР РђРќ / РџР Р•РџРћР”РђР’РђРўР•Р›Р¬</div><div class="pc-grid">${r.computers.map((on,i)=>`<button class="pc ${r.online?(on?'pc-on':''):'pc-unknown'}" data-pc="${i}" ${!r.online?'disabled':''} aria-label="РџРљ ${i+1}: ${r.online?(on?'РІРєР»СЋС‡С‘РЅ, РІС‹РєР»СЋС‡РёС‚СЊ РІ РґРµРјРѕ':'РІС‹РєР»СЋС‡РµРЅ, РІРєР»СЋС‡РёС‚СЊ РІ РґРµРјРѕ'):'РЅРµС‚ РґР°РЅРЅС‹С…'}" aria-pressed="${r.online&&on}">${icon('pc')}<span>РџРљ ${String(i+1).padStart(2,'0')}</span><i></i></button>`).join('')}</div><div class="classroom-door">${icon('door')}Р’РҐРћР”</div></div><p class="small-text room-hint">РќР°Р¶РјРёС‚Рµ РЅР° РєРѕРјРїСЊСЋС‚РµСЂ, С‡С‚РѕР±С‹ РёР·РјРµРЅРёС‚СЊ РµРіРѕ СЃРѕСЃС‚РѕСЏРЅРёРµ РІ СЃРёРјСѓР»СЏС‚РѕСЂРµ.</p><div class="section-title"><h3>РџРѕРєР°Р·Р°РЅРёСЏ РґР°С‚С‡РёРєРѕРІ</h3><span>РўРµРєСѓС‰РµРµ СЃРѕСЃС‚РѕСЏРЅРёРµ</span></div><div class="sensor-detail-grid">${[['light','РћСЃРІРµС‰РµРЅРёРµ',r.light?'Р’РєР»СЋС‡РµРЅРѕ':'Р’С‹РєР»СЋС‡РµРЅРѕ'],['door','Р”РІРµСЂСЊ',r.door?'РћС‚РєСЂС‹С‚Р°':'Р—Р°РєСЂС‹С‚Р°'],['window','РћРєРЅР°',r.windows?'РћРґРЅРѕ РѕС‚РєСЂС‹С‚Рѕ':'Р’СЃРµ Р·Р°РєСЂС‹С‚С‹'],['temp','РўРµРјРїРµСЂР°С‚СѓСЂР°',num(r.temp)+' В°C']].map(([i,t,v])=>`<div>${icon(i)}<span>${t}<strong>${r.online?v:'РќРµС‚ РґР°РЅРЅС‹С…'}</strong></span></div>`).join('')}</div><button type="button" class="button full-width hw3d-room-jump" id="open-3d-node-btn">${icon('cube')}РћСЃРјРѕС‚СЂРµС‚СЊ 3D-СѓР·РµР» РєР°Р±РёРЅРµС‚Р°</button><section class="simulator"><div class="section-title"><h3>${icon('play')}РЎРёРјСѓР»СЏС‚РѕСЂ РґР°С‚С‡РёРєРѕРІ</h3><span class="badge badge-green">Р”РµРјРѕ</span></div><p>РР·РјРµРЅРёС‚Рµ РїРѕРєР°Р·Р°РЅРёСЏ Рё РїРѕСЃРјРѕС‚СЂРёС‚Рµ, РєР°Рє РїРµСЂРµСЃС‡РёС‚С‹РІР°РµС‚СЃСЏ РѕР±СЉСЏСЃРЅРµРЅРёРµ XAI Рё РїРѕС‚РµРЅС†РёР°Р» СЌРєРѕРЅРѕРјРёРё.</p><label class="toggle-row"><span>РЎРІСЏР·СЊ СЃ РєРѕРЅС‚СЂРѕР»Р»РµСЂРѕРј</span><input type="checkbox" data-field="online" ${r.online?'checked':''} role="switch"><span class="switch"></span></label><label class="toggle-row"><span>Р’ РєР°Р±РёРЅРµС‚Рµ РёРґС‘С‚ Р·Р°РЅСЏС‚РёРµ<small>Р—Р°РґР°С‘С‚СЃСЏ РІСЂСѓС‡РЅСѓСЋ Р»Р°Р±РѕСЂР°РЅС‚РѕРј РёР»Рё РїРѕ СЂР°СЃРїРёСЃР°РЅРёСЋ</small></span><input type="checkbox" data-field="occupied" ${r.occupied?'checked':''} ${!r.online?'disabled':''} role="switch"><span class="switch"></span></label>${[['light','РЎРІРµС‚ РІРєР»СЋС‡С‘РЅ'],['door','Р”РІРµСЂСЊ РѕС‚РєСЂС‹С‚Р°'],['windows','РћРєРЅРѕ РѕС‚РєСЂС‹С‚Рѕ']].map(([k,t])=>`<label class="toggle-row"><span>${t}</span><input type="checkbox" data-field="${k}" ${r[k]?'checked':''} ${!r.online?'disabled':''} role="switch"><span class="switch"></span></label>`).join('')}<label class="temp-control"><span>РўРµРјРїРµСЂР°С‚СѓСЂР° <strong id="temp-value">${num(r.temp)} В°C</strong></span><input aria-label="РўРµРјРїРµСЂР°С‚СѓСЂР° РІ РєР°Р±РёРЅРµС‚Рµ" type="range" id="temp-slider" min="10" max="35" step="0.1" value="${r.temp}" ${!r.online?'disabled':''}></label><button class="button primary full-width" id="shutdown-demo" ${!r.online?'disabled':''}>${icon('leaf')}РЎРјРѕРґРµР»РёСЂРѕРІР°С‚СЊ РІС‹РєР»СЋС‡РµРЅРёРµ С‚РµС…РЅРёРєРё</button><p class="small-text">РњРµРЅСЏРµС‚СЃСЏ С‚РѕР»СЊРєРѕ РґРµРјРѕРЅСЃС‚СЂР°С†РёСЏ. Р”Р»СЏ СЂРµР°Р»СЊРЅС‹С… РџРљ РїРѕС‚СЂРµР±СѓРµС‚СЃСЏ С€С‚Р°С‚РЅРѕРµ Р·Р°РІРµСЂС€РµРЅРёРµ СЂР°Р±РѕС‚С‹.</p></section></div>`;
  $('#drawer').hidden=false;$('#drawer-backdrop').hidden=false;document.body.style.overflow='hidden';
  $('#close-drawer').onclick=closeRoom;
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
  $('#drawer').querySelectorAll('[data-pc]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.pc);r.computers[i]=!r.computers[i];r.recStatus='new';mutated(r,`РџРљ ${i+1} ${r.computers[i]?'РІРєР»СЋС‡С‘РЅ':'РІС‹РєР»СЋС‡РµРЅ'} РІ СЃРёРјСѓР»СЏС‚РѕСЂРµ`);});
  $('#drawer').querySelectorAll('[data-field]').forEach(c=>c.onchange=()=>{const k=c.dataset.field;r[k]=k==='windows'?(c.checked?1:0):c.checked;r.recStatus='new';const texts={online:c.checked?'РЎРІСЏР·СЊ РІРѕСЃСЃС‚Р°РЅРѕРІР»РµРЅР° (РґРµРјРѕ)':'РЎРІСЏР·СЊ РїРѕС‚РµСЂСЏРЅР° (РґРµРјРѕ)',occupied:c.checked?'РќР°С‡Р°С‚Рѕ Р·Р°РЅСЏС‚РёРµ (РґРµРјРѕ)':'РљР°Р±РёРЅРµС‚ РѕС‚РјРµС‡РµРЅ СЃРІРѕР±РѕРґРЅС‹Рј (РґРµРјРѕ)',light:c.checked?'РћСЃРІРµС‰РµРЅРёРµ РІРєР»СЋС‡РµРЅРѕ (РґРµРјРѕ)':'РћСЃРІРµС‰РµРЅРёРµ РІС‹РєР»СЋС‡РµРЅРѕ (РґРµРјРѕ)',door:c.checked?'Р”РІРµСЂСЊ РѕС‚РєСЂС‹С‚Р° (РґРµРјРѕ)':'Р”РІРµСЂСЊ Р·Р°РєСЂС‹С‚Р° (РґРµРјРѕ)',windows:c.checked?'РћРєРЅРѕ РѕС‚РєСЂС‹С‚Рѕ (РґРµРјРѕ)':'РћРєРЅРѕ Р·Р°РєСЂС‹С‚Рѕ (РґРµРјРѕ)'};mutated(r,texts[k],k==='online'&&!c.checked?'offline':'info');});
  $('#temp-slider').oninput=e=>$('#temp-value').textContent=num(Number(e.target.value))+' В°C';
  $('#temp-slider').onchange=e=>{r.temp=Number(e.target.value);r.recStatus='new';mutated(r,'РўРµРјРїРµСЂР°С‚СѓСЂР° РёР·РјРµРЅРµРЅР°: '+num(r.temp)+' В°C (РґРµРјРѕ)');};
  $('#shutdown-demo').onclick=()=>{r.computers.fill(false);r.light=false;r.windows=0;r.recStatus='completed';r.recProcessedAt=Date.now();r.recComment='РЁС‚Р°С‚РЅРѕРµ РѕС‚РєР»СЋС‡РµРЅРёРµ Р»Р°Р±РѕСЂР°РЅС‚РѕРј';mutated(r,'РљРѕРјРїСЊСЋС‚РµСЂС‹ Рё СЃРІРµС‚ РІС‹РєР»СЋС‡РµРЅС‹ РїРѕ РїРѕРґС‚РІРµСЂР¶РґРµРЅРёСЋ Р»Р°Р±РѕСЂР°РЅС‚Р°');toast('РўРµС…РЅРёРєР° РІС‹РєР»СЋС‡РµРЅР°, СЃС‚Р°С‚СѓСЃ СЂРµРєРѕРјРµРЅРґР°С†РёРё: Р’С‹РїРѕР»РЅРµРЅР°');};
  $('#drawer').querySelectorAll('[data-rec-act]').forEach(btn=>btn.onclick=async()=>{
    const act = btn.dataset.recAct;
    let comment = '';
    if(act==='rejected'){
      comment = prompt('РЈРєР°Р¶РёС‚Рµ РїСЂРёС‡РёРЅСѓ РѕС‚РєР»РѕРЅРµРЅРёСЏ СЂРµРєРѕРјРµРЅРґР°С†РёРё (РЅР°РїСЂРёРјРµСЂ: РРґС‘С‚ РІРЅРµРїР»Р°РЅРѕРІР°СЏ РєРѕРЅСЃСѓР»СЊС‚Р°С†РёСЏ):','РРґС‘С‚ РїРѕРґРіРѕС‚РѕРІРєР° Р»Р°Р±РѕСЂР°С‚РѕСЂРЅС‹С… СЃС‚РµРЅРґРѕРІ') || '';
      if(!comment.trim()){toast('Р”Р»СЏ РѕС‚РєР»РѕРЅРµРЅРёСЏ СЂРµРєРѕРјРµРЅРґР°С†РёРё РЅРµРѕР±С…РѕРґРёРјРѕ СѓРєР°Р·Р°С‚СЊ РїСЂРёС‡РёРЅСѓ');return;}
    }
    r.recStatus = act;
    r.recProcessedAt = Date.now();
    r.recComment = comment.trim();
    if(act==='completed'){
      r.computers.fill(false);
      r.light=false;
      r.windows=0;
    }
    mutated(r,`Р РµРєРѕРјРµРЅРґР°С†РёСЏ РїРѕ РєР°Р±. ${r.id} РїРµСЂРµРІРµРґРµРЅР° РІ СЃС‚Р°С‚СѓСЃ В«${statusLabels[act]}В»${r.recComment?' ('+r.recComment+')':''}`);
    toast(`РЎС‚Р°С‚СѓСЃ СЂРµРєРѕРјРµРЅРґР°С†РёРё: ${statusLabels[act]}`);
  });
  if(!refresh)$('#close-drawer').focus();
}
function mutated(r,text,type='info'){const active=document.activeElement;const pos=$('#drawer').scrollTop;const field=active?.dataset.field,pc=active?.dataset.pc,controlId=active?.id;if(r.online)r.updatedAt=Date.now();log(r.id,text,type);pushRoomTelemetry(r,text);render();openRoom(r.id,true);const focusTarget=field?$('#drawer').querySelector('[data-field="'+field+'"]'):pc!==undefined?$('#drawer').querySelector('[data-pc="'+pc+'"]'):controlId?document.getElementById(controlId):$('#close-drawer');focusTarget?.focus({preventScroll:true});$('#drawer').scrollTop=pos;}
function closeRoom(){$('#drawer').hidden=true;$('#drawer-backdrop').hidden=true;document.body.style.overflow='';selectedRoom=null;if(lastFocus?.isConnected)lastFocus.focus();else $('#main').focus();}
function csv(filename,rows){const payload='\uFEFF'+rows.map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(';')).join('\r\n');const url=URL.createObjectURL(new Blob([payload],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('CSV-РѕС‚С‡С‘С‚ СЃРєР°С‡Р°РЅ');}
function exportRooms(){
  const tariff=Number(state.settings.tariffKzt||32.5);
  csv('energo-campus-demo.csv',[
    ['РСЃС‚РѕС‡РЅРёРє','РљР°Р±РёРЅРµС‚','Р­С‚Р°Р¶','РљР»Р°СЃСЃ СЃРѕСЃС‚РѕСЏРЅРёСЏ РР','РЎРІСЏР·СЊ','Р—Р°РЅСЏС‚РѕСЃС‚СЊ','РџРљ РІРєР»СЋС‡РµРЅРѕ','РџРљ РІСЃРµРіРѕ','РћСЃРІРµС‰РµРЅРёРµ','Р”РІРµСЂСЊ','РћС‚РєСЂС‹С‚С‹С… РѕРєРѕРЅ','РўРµРјРїРµСЂР°С‚СѓСЂР° В°C','Р Р°СЃС‡С‘С‚РЅР°СЏ РјРѕС‰РЅРѕСЃС‚СЊ РєР’С‚','РџРѕС‚РµРЅС†РёР°Р» СЌРєРѕРЅРѕРјРёРё (4С‡) РєР’С‚В·С‡','РџРѕС‚РµРЅС†РёР°Р» СЌРєРѕРЅРѕРјРёРё (4С‡) С‚Рі','РЎС‚Р°С‚СѓСЃ СЂРµРєРѕРјРµРЅРґР°С†РёРё','РџРѕСЃР»РµРґРЅРёР№ СЃРёРіРЅР°Р»'],
    ...state.rooms.map(r=>{
      const xai=M.explainRoom(r,state.settings);
      return ['Р”Р•РњРћ (РЎРРќРўР•РўРР§Р•РЎРљРР• Р”РђРќРќР«Р•)',r.id,r.floor,xai.stateClass,r.online?'РќР° СЃРІСЏР·Рё':'РќРµС‚ СЃРІСЏР·Рё',r.online?(r.occupied?'Р—Р°РЅСЏС‚':'РЎРІРѕР±РѕРґРµРЅ'):'РќРµРёР·РІРµСЃС‚РЅРѕ',r.online?r.computers.filter(Boolean).length:'РќРµС‚ РґР°РЅРЅС‹С…',r.total,r.online?(r.light?'Р’РєР»СЋС‡РµРЅРѕ':'Р’С‹РєР»СЋС‡РµРЅРѕ'):'РќРµС‚ РґР°РЅРЅС‹С…',r.online?(r.door?'РћС‚РєСЂС‹С‚Р°':'Р—Р°РєСЂС‹С‚Р°'):'РќРµС‚ РґР°РЅРЅС‹С…',r.online?r.windows:'РќРµС‚ РґР°РЅРЅС‹С…',r.online?r.temp:'РќРµС‚ РґР°РЅРЅС‹С…',r.online?M.power(r,state.settings).toFixed(2):'РќРµС‚ РґР°РЅРЅС‹С…',r.online?xai.saving4h.toFixed(2):'0.00',r.online?xai.savingKzt4h.toFixed(0):'0',r.recStatus||'new',new Date(r.updatedAt).toISOString()];
    })
  ]);
}
$('#notifications').onclick=()=>location.hash='events';$('#mobile-menu').onclick=()=>$('#sidebar').classList.toggle('is-open');$('#drawer-backdrop').onclick=closeRoom;
document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeRoom();$('#sidebar').classList.remove('is-open');}if(e.key==='Tab'&&selectedRoom){const els=[...$('#drawer').querySelectorAll('button:not([disabled]),input:not([disabled]),select,a')];const first=els[0],last=els.at(-1);if(e.shiftKey&&document.activeElement===first){last.focus();e.preventDefault();}else if(!e.shiftKey&&document.activeElement===last){first.focus();e.preventDefault();}}});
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
    cd.textContent = isSyncPaused ? 'РџР°СѓР·Р°' : nextSyncCountdown + ' СЃРµРє';
  }
}

// РЎР»СѓС€Р°С‚РµР»СЊ РєР»РёРєР° РїРѕ Р·РЅР°С‡РєСѓ Supabase РІ С€Р°РїРєРµ
document.addEventListener('click', (e) => {
  const sbBadge = e.target.closest('#supabase-badge');
  if (sbBadge) {
    promptSupabaseKey();
  }
});

initSupabase();
updateSupabaseBadge('connecting');
render();
syncFromSupabase(false).then(ok=>{ if(ok) render(); });
setInterval(timerTick, 1000);
