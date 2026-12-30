'use strict';
/* global fetch, EventSource */

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

const state = {
  tvs: [],
  current: null,        // tv object
  live: null,           // latest state for current tv
  apps: null,           // apps for current tv
  macros: [],
  actions: [],
  editingTvId: null
};

/* ------------------------------- api ------------------------------ */

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const err = new Error((data && data.error) || `HTTP ${res.status}`);
    err.code = data && data.code;
    err.needsPsk = !!(data && data.needsPsk);
    err.needsPin = !!(data && data.needsPin);
    // Sunucu TV_REMOTE_PIN ile korunuyorsa kimlik doğrulamasız çağrı 401 döner
    if (err.needsPin) showPinGate();
    throw err;
  }
  return data;
}

/* ------------------------------ toasts ---------------------------- */

function toast(msg, kind = '') {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<span class="t-dot"></span><span></span>`;
  el.lastElementChild.textContent = msg;
  box.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity 0.3s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 320);
  }, kind === 'err' ? 5200 : 2600);
}

/* ------------------------------ PIN kapısı ------------------------- */
/* Sunucu TV_REMOTE_PIN ile başlatıldığında tüm /api/* çağrıları 401 + needsPin döner. */

function showPinGate() {
  const gate = $('#pinGate');
  if (!gate || !gate.hidden) return;           // zaten açık — tekrar açma
  gate.hidden = false;
  const out = $('#pinResult');
  out.textContent = '';
  out.className = 'test-result';
  setTimeout(() => $('#pinInput').focus(), 60);
}

async function submitPin() {
  const input = $('#pinInput');
  const out = $('#pinResult');
  const btn = $('#btnPinSubmit');
  const pin = input.value.trim();
  if (!pin) { out.textContent = 'PIN girin.'; out.className = 'test-result err'; return; }
  btn.disabled = true;
  out.textContent = 'doğrulanıyor…';
  out.className = 'test-result';
  try {
    // api() kullanmiyoruz: 401'de showPinGate'i yeniden tetiklemesin
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) { location.reload(); return; }
    out.textContent = (data && data.error) || 'PIN hatalı';
    out.className = 'test-result err';
    input.select();
  } catch (err) {
    out.textContent = err.message;
    out.className = 'test-result err';
  }
  btn.disabled = false;
}

/* -------------------------------- pano ------------------------------ */
/* navigator.clipboard yalnızca güvenli bağlamda (HTTPS/localhost) tanımlıdır.
   LAN üzerindeki http:// adreslerde execCommand fallback'i şart. */

function legacyCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fallback'e düş */ }
  }
  return legacyCopy(text);
}

/* --------------------------- son seçilen TV ------------------------- */
/* iOS standalone uygulamalar bellekten atılıp yeniden yüklenebilir. */

const LAST_TV_KEY = 'tvremote:lastTv';

function pickInitialTv() {
  const lastId = parseInt(localStorage.getItem(LAST_TV_KEY), 10);
  return state.tvs.find((t) => t.id === lastId) || state.tvs[0];
}

/* ---------------------------- app icons --------------------------- */

const APP_STYLE = {
  netflix: { bg: '#e50914', glyph: 'N' },
  youtube: { bg: '#ff0033', glyph: '▶' },
  prime: { bg: '#00a8e1', glyph: 'P' },
  disney: { bg: '#113ccf', glyph: 'D' },
  spotify: { bg: '#1db954', glyph: '♪' },
  tivibu: { bg: '#f5478f', glyph: 'T' },
  exxen: { bg: '#5b21b6', glyph: 'E' },
  twitch: { bg: '#9146ff', glyph: 'T' },
  plex: { bg: '#e5a00d', glyph: 'P' },
  'apple tv': { bg: '#1c1c1e', glyph: '' },
  pubg: { bg: '#f0a500', glyph: 'P' },
  mubi: { bg: '#ff5a1f', glyph: 'M' },
  crunchyroll: { bg: '#f4791f', glyph: 'C' },
  disneyparks: { bg: '#113ccf', glyph: 'D' },
  'apple tv': { bg: '#1c1c1e', glyph: '' },
  tiktok: { bg: '#010101', glyph: 'T' },
  vivaldi: { bg: '#f62424', glyph: 'V' },
  browser: { bg: '#0a84ff', glyph: '◉' }
};

function appStyle(title, metaIcon) {
  const slug = (metaIcon || '').split('/').pop().toLowerCase();
  const t = (title || '').toLowerCase();
  const keys = Object.keys(APP_STYLE);
  for (const k of keys) {
    if (slug === k || slug.includes(k) || t.includes(k)) return APP_STYLE[k];
  }
  // hash to a stable color
  let h = 0;
  for (const ch of t || 'tv') h = (h * 31 + ch.charCodeAt(0)) % 360;
  return { bg: `hsl(${h} 55% 38%)`, glyph: ((title || '?').trim()[0] || '?').toUpperCase() };
}

/* --------------------------- rendering ---------------------------- */

function renderTvList() {
  const sel = $('#tvSelect');
  const wrap = $('#tvPickerWrap');
  sel.innerHTML = '';
  for (const tv of state.tvs) {
    const o = document.createElement('option');
    o.value = tv.id;
    o.textContent = `${tv.name} (${tv.ip})`;
    sel.appendChild(o);
  }
  if (state.current) sel.value = String(state.current.id);
  wrap.hidden = !state.tvs.length;
  $('#emptyState').hidden = state.tvs.length > 0;
  $('#remote').hidden = !state.tvs.length;
}

function applyLive(state_) {
  if (!state_) return;
  const dot = $('#tvStatusDot');
  const powerPill = $('#pillPower');
  const offlineHint = $('#offlineHint');
  if (state_.online === false) {
    dot.className = 'status-dot err';
    powerPill.className = 'pill off';
    $('#powerLabel').textContent = 'Çevrimdışı';
    if (offlineHint) offlineHint.hidden = false;
    return;
  }
  if (offlineHint) offlineHint.hidden = true;
  if (state_.power === true) {
    dot.className = 'status-dot on';
    powerPill.className = 'pill on';
    $('#powerLabel').textContent = 'Açık';
  } else if (state_.power === false) {
    dot.className = 'status-dot off';
    powerPill.className = 'pill off';
    $('#powerLabel').textContent = 'Kapalı';
  } else {
    dot.className = 'status-dot';
    $('#powerLabel').textContent = 'Bilinmiyor';
  }
  if (typeof state_.volume === 'number') {
    const max = state_.maxVolume || 100;
    $('#volFill').style.width = Math.min(100, (state_.volume / max) * 100) + '%';
    $('#volLabel').textContent = state_.mute ? '🔇' : String(state_.volume);
  }
  if (state_.input) $('#inputLabel').textContent = state_.input.name || `Tip ${state_.input.type}`;
  if (state_.model) {
    $('#modelLabel').hidden = false;
    $('#modelLabel').textContent = state_.model;
  }
  if (state_.mode) $('#protoLabel').textContent = state_.mode === 'rest' ? 'REST API' : 'Simple IP';
  // highlight active input (REST: content.uri · Simple: input.type/port)
  const activeUri = (state_.content && state_.content.uri) || '';
  const inp = state_.input || null;
  $$('.input-btn').forEach((b) => {
    const act = b.dataset.action;
    let match = false;
    if (act.startsWith('hdmi')) {
      const n = parseInt(act.slice(4), 10);
      match = activeUri.includes(`hdmi?port=${n}`) || (inp && inp.type === 1 && inp.port === n);
    } else if (act === 'component') {
      match = activeUri.includes('component?port=') || (inp && inp.type === 4);
    } else if (act === 'composite') {
      match = activeUri.includes('composite?port=') || (inp && inp.type === 3);
    }
    b.classList.toggle('active', !!match);
  });
}

/* ---------------------------- commands ---------------------------- */

let lastRepeat = 0;
async function send(action, params) {
  if (!state.current) return;
  const tv = state.current;
  try {
    await api(`/api/tvs/${tv.id}/command`, { method: 'POST', body: { action, params } });
  } catch (err) {
    if (err.needsPsk) toast(`PSK gerekli: ${tv.name} için 4 haneli anahtarı TV ayarlarından girin.`, 'err');
    else toast(err.message, 'err');
  }
}

function bindActions(root) {
  $$('[data-action]', root).forEach((btn) => {
    const action = btn.dataset.action;
    const params = btn.dataset.params ? JSON.parse(btn.dataset.params) : {};
    const repeatable = ['volup', 'voldown', 'chup', 'chdown'].includes(action);

    if (repeatable) {
      // Hızlı dokunuş = tam 1 komut; basılı tutma (350ms+) = tekrar (130ms'de 1, en fazla 15 sn)
      let timer = null, kick = null, didRepeat = false;
      const stop = () => { if (timer) { clearInterval(timer); timer = null; } if (kick) { clearTimeout(kick); kick = null; } };
      btn.addEventListener('pointerdown', (e) => {
        if (typeof e.button === 'number' && e.button !== 0) return;
        stop();
        didRepeat = false;
        const first = Date.now();
        kick = setTimeout(() => {
          didRepeat = true;
          send(action, params);
          timer = setInterval(() => {
            if (Date.now() - first > 15000) { stop(); return; } // 15s cap
            send(action, params);
          }, 130);
        }, 350);
      });
      ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((ev) => btn.addEventListener(ev, stop));
      btn.addEventListener('click', (e) => {
        if (didRepeat) { didRepeat = false; return; } // basılı tutma zaten gönderdi → çift gönderimi engelle
        send(action, params);
      });
      btn.addEventListener('contextmenu', (e) => e.preventDefault()); // mobil uzun basmada menü açılmasın
    } else {
      btn.addEventListener('click', () => send(action, params));
    }
  });
}

/* ------------------------------- apps ------------------------------ */

async function loadApps() {
  if (!state.current) return;
  const tv = state.current;
  const grid = $('#appsGrid');
  grid.innerHTML = '<div class="hint">Yükleniyor…</div>';
  try {
    const data = await api(`/api/tvs/${tv.id}/apps`);
    state.apps = data.apps;
    grid.innerHTML = '';
    if (!data.apps.length) {
      grid.innerHTML = '<div class="hint">Bu TV uygulama listesi döndürmedi (Simple IP control modunda uygulama başlatma yok).</div>';
      $('#appsCount').textContent = '';
      return;
    }
    $('#appsCount').textContent = `${data.apps.length} uygulama`;
    for (const app of data.apps) {
      const b = document.createElement('button');
      b.className = 'app-btn';
      const st = appStyle(app.title, app.icon);
      // tur 15 (frontend-xss): app.title/app.icon TV-kontrollü. st.glyph (app.title'ın
      // ilk harfi) + st.bg daha önce innerHTML'e giriyordu — tek karakter bugün XSS
      // oluşturmasa da latent sink + disiplin tutarsızlığı (codebase kuralı: dinamik
      // veri textContent/style, innerHTML sadece statik yapı). Artık icon+name tamamen
      // DOM API ile kuruluyor; innerHTML'e hiçbir dinamik veri sızmıyor.
      const icon = document.createElement('span');
      icon.className = 'app-icon';
      icon.style.background = st.bg;
      icon.textContent = st.glyph;
      const nameEl = document.createElement('span');
      nameEl.textContent = app.title;
      b.appendChild(icon);
      b.appendChild(nameEl);
      b.title = app.uri;
      b.addEventListener('click', () => send('app', { uri: app.uri }));
      grid.appendChild(b);
    }
  } catch (err) {
    grid.innerHTML = '<div class="hint"></div>';
    // tur 15 (frontend-xss): err.message TV-kontrollü olabilir — sahte/bozuk TV
    // hata yanıtı (ör. {"error":[400,"<img src=x onerror=…>"]}) sunucu mesajına
    // sızmak suretiyle innerHTML'de script çalıştırabilirdi. Statik yapı
    // innerHTML'de, DINAMİK veri textContent'te (codebase disiplini).
    grid.firstElementChild.textContent = err.message + (err.needsPsk ? ' — PSK girin' : '');
  }
}

/* ------------------------------ macros ----------------------------- */

function renderMacros() {
  const list = $('#macrosList');
  list.innerHTML = '';
  if (!state.macros.length) {
    list.innerHTML = '<div class="hint">Henüz makro yok. Alttan hızlı hazır makrolardan birini ekleyin veya kendiniz oluşturun.</div>';
    return;
  }
  for (const m of state.macros) {
    const li = document.createElement('div');
    li.className = 'macro-item';
    li.innerHTML = `
      <div class="grow">
        <span class="m-name"></span>
        <span class="m-meta"></span>
      </div>
      <button class="btn primary sm run">▶ Çalıştır</button>
      <button class="btn ghost sm del">Sil</button>`;
    li.querySelector('.m-name').textContent = m.name;
    li.querySelector('.m-meta').textContent = `${m.steps.length} adım`;
    li.querySelector('.run').addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        await api(`/api/macros/${m.id}/run`, { method: 'POST', body: { tvId: state.current ? state.current.id : null } });
        toast(`Makro "${m.name}" tamamlandı`, 'ok');
      } catch (err) { toast(err.message, 'err'); }
      e.target.disabled = false;
    });
    li.querySelector('.del').addEventListener('click', async () => {
      await api(`/api/macros/${m.id}`, { method: 'DELETE' });
      state.macros = state.macros.filter((x) => x.id !== m.id);
      renderMacros();
    });
    list.appendChild(li);
  }
}

function addMacroStep() {
  const ol = $('#macroSteps');
  const li = document.createElement('li');
  li.innerHTML = `
    <span class="idx"></span>
    <select class="s-action"></select>
    <input class="s-param" placeholder="param (ops.)" />
    <button class="rm" title="Kaldır">✕</button>`;
  const sel = li.querySelector('.s-action');
  for (const a of state.actions) {
    const o = document.createElement('option');
    o.value = a.key;
    o.textContent = a.label;
    sel.appendChild(o);
  }
  sel.value = 'volup';
  li.querySelector('.rm').addEventListener('click', () => { li.remove(); renumberSteps(); });
  ol.appendChild(li);
  renumberSteps();
}

function renumberSteps() {
  $$('#macroSteps li').forEach((li, i) => { li.querySelector('.idx').textContent = `${i + 1}.`; });
}

function stepDelayMs(li) {
  const p = li.querySelector('.s-param').value.trim();
  if (!p) return 0;
  const m = p.match(/^(\d+)\s*ms$/i) || p.match(/^(\d+)$/i);
  return m ? parseInt(m[1], 10) : 0;
}

async function saveMacro() {
  const name = $('#macroName').value.trim();
  const steps = $$('#macroSteps li').map((li) => {
    const action = li.querySelector('.s-action').value;
    const raw = li.querySelector('.s-param').value.trim();
    const step = { action, delayMs: stepDelayMs(li) };
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        Object.assign(step, { params: parsed });
      } catch {
        // common shorthand: "value", "uri", "type,port"
        if (action === 'volume') step.params = { value: raw };
        else if (action === 'app') step.params = { uri: raw };
        else if (action === 'scene') step.params = { value: raw };
        else if (action === 'input') { const [type, port] = raw.split(','); step.params = { type, port }; }
        else if (action === 'ircc') step.params = { name: raw };
        else step.params = { value: raw };
      }
    }
    return step;
  });
  if (!name || !steps.length) return toast('Makro adı ve en az bir adım gerekli', 'err');
  try {
    await api('/api/macros', { method: 'POST', body: { name, steps } });
    state.macros = (await api('/api/macros')).macros;
    renderMacros();
    $('#macroName').value = '';
    $('#macroSteps').innerHTML = '';
    toast('Makro kaydedildi', 'ok');
  } catch (err) { toast(err.message, 'err'); }
}

async function addPreset(kind) {
  const presets = {
    netflix: {
      name: 'Netflix\'i aç',
      steps: [
        { action: 'power', delayMs: 2500 },
        { action: 'home', delayMs: 1200 },
        { action: 'ok', delayMs: 1200 },
        { action: 'down', delayMs: 300 },
        { action: 'down', delayMs: 300 },
        { action: 'right', delayMs: 300 },
        { action: 'ok', delayMs: 0 }
      ]
    },
    hdmi2: {
      name: 'TV + HDMI 2 + Ses 20',
      steps: [
        { action: 'power', delayMs: 2500 },
        { action: 'hdmi2', delayMs: 800 },
        { action: 'volume', params: { value: '20' }, delayMs: 0 }
      ]
    },
    off: { name: 'TV\'yi kapat', steps: [{ action: 'powerOff', delayMs: 0 }] }
  };
  const p = presets[kind];
  if (!p) return;
  await api('/api/macros', { method: 'POST', body: p }).catch(() => {});
  state.macros = (await api('/api/macros')).macros;
  renderMacros();
  toast(`"${p.name}" makrosu eklendi`, 'ok');
}

/* ----------------------- TV ekle (tarama öncelikli) ----------------- */

let scanSelection = null; // seçilen tarama sonucu
let scanBusy = false;

function openTvAddModal(tab = 'scan', autostart = false) {
  const modal = $('#tvAddModal');
  scanSelection = null;
  $('#scanAddPanel').hidden = true;
  $('#scanAddResult').textContent = '';
  $('#scanName').value = '';
  const pskEl = $('#scanPsk');
  pskEl.value = '';
  pskEl.required = false;
  pskEl.classList.remove('req');
  $('#manualPsk').required = false;
  $('#manualPsk').classList.remove('req');
  $('#btnScanAdd').textContent = 'Bağlan ve Kaydet';
  switchAddTab(tab);
  modal.hidden = false;
  if (autostart) setTimeout(startModalScan, 60);
}

function closeTvAddModal() {
  if (scanBusy) return; // tarama sürerken kapatma
  $('#tvAddModal').hidden = true;
}

function switchAddTab(name) {
  $$('#tvAddTabs .mtab').forEach((b) => b.classList.toggle('active', b.dataset.mtab === name));
  $$('.mtab-body').forEach((b) => { b.hidden = b.dataset.mtabbody !== name; });
}

async function startModalScan() {
  if (scanBusy) return;
  scanBusy = true;
  const btn = $('#btnModalScan');
  btn.disabled = true;
  const list = $('#modalScanList');
  list.innerHTML = '<li class="hint">Taranıyor… (mDNS + alt ağ, ~15-25 sn)</li>';
  $('#modalScanProgress').textContent = 'taranıyor…';
  try {
    const data = await api('/api/discover', { method: 'POST', body: { kind: 'all' } });
    renderScanResults(data.found || []);
  } catch (err) {
    list.innerHTML = '<li class="hint"></li>';
    list.firstElementChild.textContent = 'Tarama hatası: ' + err.message;  // tur 15: XSS — textContent
    $('#modalScanProgress').textContent = 'hata';
  }
  btn.disabled = false;
  scanBusy = false;
}

function renderScanResults(found) {
  const list = $('#modalScanList');
  list.innerHTML = '';
  if (!found.length) {
    $('#modalScanProgress').textContent = 'bulunamadı';
    list.innerHTML = '<li class="hint">Ağda Sony TV bulunamadı.<br/>· TV\'de <b>IP kontrol</b> açık mı? · Aynı alt ağda mı? · <b>Manuel IP</b> sekmesinden TV\'nin IP adresiyle deneyin.</li>';
    return;
  }
  $('#modalScanProgress').textContent = `${found.length} TV bulundu`;
  for (const f of found) {
    const saved = state.tvs.find((t) => t.ip === f.ip);
    const li = document.createElement('li');
    li.className = 'scan-row' + (saved ? ' saved' : '');
    li.innerHTML = `
      <span class="s-dot ${f.power ? 'on' : ''}"></span>
      <span class="s-name"></span>
      <span class="s-ip"></span>
      ${f.mode ? '<span class="s-mode"></span>' : ''}
      ${saved ? '<span class="s-state">Kayıtlı ✓</span>' : ''}
      <button class="s-add">${saved ? 'Güncelle' : 'Bağlan'}</button>`;
    li.querySelector('.s-name').textContent = (f.name && f.name !== f.ip) ? f.name : 'Sony TV';
    li.querySelector('.s-ip').textContent = f.ip;
    if (f.mode) li.querySelector('.s-mode').textContent = f.mode === 'rest' ? 'REST' : 'Simple IP';
    li.querySelector('.s-add').addEventListener('click', () => selectScanResult(f, saved || null));
    list.appendChild(li);
  }
}

function selectScanResult(f, saved = null) {
  scanSelection = f;
  const pskEl = $('#scanPsk');
  $('#scanName').value = saved ? (saved.name || '') : ((f.name && f.name !== f.ip) ? f.name : '');
  pskEl.value = '';
  pskEl.placeholder = saved && saved.psk ? '•••• (yeni anahtarı girin)' : '0000';
  pskEl.required = false;
  pskEl.classList.remove('req');
  const needPsk = !!f.needsPsk;
  if (needPsk) { pskEl.required = true; pskEl.classList.add('req'); }
  const out = $('#scanAddResult');
  if (needPsk) {
    out.textContent = 'Bu TV 4 haneli anahtar (PSK) istiyor — TV\'deki anahtarı girin (varsayılan genelde 0000).';
    out.className = 'test-result warn';
  } else if (saved) {
    out.textContent = 'Kayıtlı TV güncellenecek. PSK boş bırakılırsa mevcut anahtar korunur.';
    out.className = 'test-result';
  } else {
    out.textContent = '';
    out.className = 'test-result';
  }
  $('#btnScanAdd').textContent = saved ? 'Güncelle ve Kaydet' : 'Bağlan ve Kaydet';
  $('#scanAddPanel').hidden = false;
  if (needPsk) pskEl.focus();
}

async function confirmScanAdd() {
  if (!scanSelection) return;
  const btn = $('#btnScanAdd');
  const out = $('#scanAddResult');
  const pskEl = $('#scanPsk');
  if (pskEl.required && !pskEl.value.trim()) {
    out.textContent = 'Bu TV için 4 haneli anahtar (PSK) gerekli.';
    out.className = 'test-result err';
    pskEl.focus();
    return;
  }
  btn.disabled = true;
  out.textContent = 'bağlanıyor…';
  out.className = 'test-result';
  const body = {
    name: $('#scanName').value.trim() || scanSelection.ip,
    ip: scanSelection.ip,
    psk: pskEl.value.trim()
  };
  try {
    const data = await api('/api/tvs', { method: 'POST', body });
    await reloadTvs();
    if (data.tv && data.tv.id) {
      state.current = state.tvs.find((t) => t.id === data.tv.id) || state.current;
      renderTvList();
    }
    closeTvAddModal();
    toast(`"${body.name}" eklendi`, 'ok');
  } catch (err) {
    out.textContent = err.message + (err.needsPsk ? ' — TV\'deki anahtarı kontrol edin (varsayılan genelde 0000)' : '');
    out.className = 'test-result err';
    if (err.needsPsk) { pskEl.required = true; pskEl.classList.add('req'); pskEl.focus(); }
  }
  btn.disabled = false;
}

async function manualTest() {
  const ip = $('#manualIp').value.trim();
  const psk = $('#manualPsk').value.trim();
  const out = $('#manualTestResult');
  if (!ip) return;
  out.textContent = 'test ediliyor…';
  out.className = 'test-result';
  try {
    const d = await api('/api/discover/ip', { method: 'POST', body: { ip, psk } });
    out.textContent = `Başarılı! Mod: ${d.detected.mode === 'rest' ? 'REST API' : 'Simple IP control'}`;
    out.className = 'test-result ok';
  } catch (err) {
    out.textContent = err.message + (err.needsPsk ? ' (PSK gerekli — TV\'deki 4 haneli anahtarı girin)' : '');
    out.className = 'test-result err';
    if (err.needsPsk) {
      const el = $('#manualPsk');
      el.required = true; el.classList.add('req'); el.focus();
    }
  }
}

async function manualAdd() {
  const ip = $('#manualIp').value.trim();
  if (!ip) { toast('IP adresi girin', 'err'); return; }
  const btn = $('#btnManualAdd');
  btn.disabled = true;
  try {
    const data = await api('/api/tvs', { method: 'POST', body: {
      name: $('#manualName').value.trim() || ip,
      ip,
      psk: $('#manualPsk').value.trim()
    } });
    await reloadTvs();
    if (data.tv && data.tv.id) {
      state.current = state.tvs.find((t) => t.id === data.tv.id) || state.current;
      renderTvList();
    }
    closeTvAddModal();
    toast('TV eklendi', 'ok');
  } catch (err) {
    toast(err.message + (err.needsPsk ? ' — TV\'deki 4 haneli anahtarı (PSK) girin' : ''), 'err');
    if (err.needsPsk) {
      const el = $('#manualPsk');
      el.required = true; el.classList.add('req'); el.focus();
    }
  }
  btn.disabled = false;
}

/* ------------------------- TV düzenle (mevcut) --------------------- */

function openTvModal(tvId) {
  const tv = state.tvs.find((t) => t.id === tvId);
  if (!tv) return;
  state.editingTvId = tvId;
  $('#tvName').value = tv.name || '';
  $('#tvIp').value = tv.ip || '';
  $('#tvPsk').value = '';
  $('#tvPsk').placeholder = tv.psk ? '•••• (değiştirmek için girin)' : '0000';
  $('#tvTestResult').textContent = '';
  $('#tvTestResult').className = 'test-result';
  $('#tvModal').hidden = false;
  setTimeout(() => $('#tvName').focus(), 50);
}

function closeTvModal() {
  $('#tvModal').hidden = true;
  state.editingTvId = null;
}

async function testTvConnection() {
  const ip = $('#tvIp').value.trim();
  const psk = $('#tvPsk').value.trim();
  const out = $('#tvTestResult');
  if (!ip) return;
  out.textContent = 'test ediliyor…';
  out.className = 'test-result';
  try {
    const d = await api('/api/discover/ip', { method: 'POST', body: { ip, psk } });
    out.textContent = `Başarılı! Mod: ${d.detected.mode === 'rest' ? 'REST API' : 'Simple IP control'}`;
    out.className = 'test-result ok';
  } catch (err) {
    out.textContent = err.message + (err.needsPsk ? ' (PSK gerekli)' : '');
    out.className = 'test-result err';
  }
}

async function saveTv() {
  if (!state.editingTvId) return;
  const body = {
    name: $('#tvName').value.trim(),
    ip: $('#tvIp').value.trim(),
    psk: $('#tvPsk').value.trim()
  };
  const saveBtn = $('#btnTvSave');
  saveBtn.disabled = true;
  try {
    await api(`/api/tvs/${state.editingTvId}`, { method: 'PUT', body });
    await reloadTvs();
    closeTvModal();
    toast('TV güncellendi', 'ok');
  } catch (err) {
    toast(err.message + (err.needsPsk ? ' — TV\'deki PSK değerini girin' : ''), 'err');
  }
  saveBtn.disabled = false;
}

async function deleteTv() {
  if (!state.current) return;
  if (!confirm(`"${state.current.name}" silinsin mi?`)) return;
  try {
    await api(`/api/tvs/${state.current.id}`, { method: 'DELETE' });
    state.current = null;
    state.live = null;
    await reloadTvs();
    toast('TV silindi', 'ok');
  } catch (err) { toast(err.message, 'err'); }
}

/* ------------------------------ state ------------------------------ */

async function reloadTvs(keepCurrent = true) {
  const data = await api('/api/tvs');
  state.tvs = data.tvs;
  if (state.current) {
    const still = state.tvs.find((t) => t.id === state.current.id);
    state.current = still || null;
  }
  if (!state.current && state.tvs.length) state.current = pickInitialTv();
  renderTvList();
  if (state.current) {
    state.live = null;
    applyLive(null);
    await refreshLive();
    loadApps();
  }
}

async function refreshLive() {
  if (!state.current) return;
  try {
    const data = await api(`/api/tvs/${state.current.id}/state`);
    state.live = data.state;
    applyLive(data.state);
  } catch {
    /* keep last */
  }
}

/* -------------------------------- SSE ------------------------------ */

let es = null;

function connectSse() {
  if (es) { try { es.close(); } catch {} es = null; }
  es = new EventSource('/api/events');
  es.addEventListener('tv-state', (e) => {
    let d;
    try { d = JSON.parse(e.data); } catch { return; }
    if (state.current && d.tvId === state.current.id) applyLive(d);
  });
  es.addEventListener('macro-progress', (e) => {
    let d;
    try { d = JSON.parse(e.data); } catch { return; }
    toast(`Makro: adım ${d.step + 1}/${d.total} — ${d.action}`);
  });
  es.addEventListener('scan-progress', (e) => {
    let d;
    try { d = JSON.parse(e.data); } catch { return; }
    const el = $('#modalScanProgress');
    if (el) el.textContent = `taranıyor: ${d.done}/${d.total} IP`;
  });
  es.addEventListener('tv-added', () => reloadTvs());
  es.addEventListener('tv-removed', () => reloadTvs());
  es.addEventListener('tv-updated', () => reloadTvs());

  // Faz 2.5: otomatik yeniden keşif olayları
  es.addEventListener('tv-ip-changed', (e) => {
    let d; try { d = JSON.parse(e.data); } catch { return; }
    toast(`${d.name} yeni adreste bulundu: ${d.oldIp} → ${d.ip}`, 'ok');
    reloadTvs();
    if (state.current && state.current.id === d.tvId) refreshLive();
  });
  es.addEventListener('rediscover-ambiguous', (e) => {
    let d; try { d = JSON.parse(e.data); } catch { return; }
    toast(`${d.name} için birden çok aday var (${(d.ips || []).join(', ')}) — elle seçmen gerekiyor`, 'err');
  });
  es.addEventListener('rediscover-done', (e) => {
    let d; try { d = JSON.parse(e.data); } catch { return; }
    if (d.changed) return;                 // tv-ip-changed zaten bildirdi
    const noId = (d.results || []).find((r) => r.reason === 'no-identity');
    if (noId) toast(`${noId.name}: parmak izi kayıtlı değil — TV bir kez bağlanınca otomatik kaydedilir`, 'err');
  });
  const reloadMacros = () => api('/api/macros').then((x) => { state.macros = x.macros; renderMacros(); });
  es.addEventListener('macro-added', reloadMacros);
  es.addEventListener('macro-removed', reloadMacros);
  es.onerror = () => { /* EventSource auto-reconnects */ };
}

/* ---------------------------- keyboard ----------------------------- */

const KEYMAP = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  Enter: 'ok', Backspace: 'back', Escape: 'back',
  m: 'mute', p: 'power', h: 'home', i: 'input', a: 'audio',
  ' ': 'play'
};

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea, select')) return;
  if (!$('#remote').hidden) {
    if (/^[0-9]$/.test(e.key)) { send('num' + e.key); e.preventDefault(); return; }
    if (e.key === '.') { send('dot'); e.preventDefault(); return; }
    const act = KEYMAP[e.key];
    if (act) { send(act); e.preventDefault(); }
  }
});

/* ------------------------------- init ------------------------------ */

async function init() {
  // health / meta
  try {
    const h = await api('/api/health');
    const lan = (h.urls || []).find((u) => !u.startsWith('http://127.0.0.1'));
    if (lan) {
      const el = $('#lanLink');
      el.textContent = lan;
      el.title = 'Bu adresi telefon/tabletten aç';
      el.addEventListener('click', async () => {
        const ok = await copyText(lan);
        toast(ok ? 'Adres kopyalandı' : `Kopyalanamadı — adres: ${lan}`, ok ? 'ok' : 'err');
      });
    }
  } catch {}

  state.actions = (await api('/api/actions').catch(() => ({ actions: [] }))).actions;
  state.macros = (await api('/api/macros').catch(() => ({ macros: [] }))).macros;
  renderMacros();
  await reloadTvs();
  bindActions(document);
  connectSse();

  // poll selected TV state
  setInterval(() => { if (state.current && !document.hidden) refreshLive(); }, 5000);

  // buttons — TV ekle (tarama öncelikli)
  $('#btnAddTv').addEventListener('click', () => openTvAddModal('scan'));
  $('#btnAddTvEmpty').addEventListener('click', () => openTvAddModal('scan'));
  $('#btnScan').addEventListener('click', () => openTvAddModal('scan', true));
  $('#btnScanEmpty').addEventListener('click', () => openTvAddModal('scan', true));
  $$('#tvAddTabs .mtab').forEach((b) => b.addEventListener('click', () => switchAddTab(b.dataset.mtab)));
  $('#btnModalScan').addEventListener('click', startModalScan);
  $('#btnScanAdd').addEventListener('click', confirmScanAdd);
  $('#btnScanAddCancel').addEventListener('click', () => { $('#scanAddPanel').hidden = true; scanSelection = null; });
  $('#btnManualTest').addEventListener('click', manualTest);
  $('#btnManualAdd').addEventListener('click', manualAdd);
  $('#btnTvAddClose').addEventListener('click', closeTvAddModal);
  $('#tvAddModal').addEventListener('click', (e) => { if (e.target.id === 'tvAddModal') closeTvAddModal(); });

  // buttons — TV düzenle
  $('#btnTvCancel').addEventListener('click', closeTvModal);
  $('#btnTvSave').addEventListener('click', saveTv);
  $('#btnTestTv').addEventListener('click', testTvConnection);
  $('#tvModal').addEventListener('click', (e) => { if (e.target.id === 'tvModal') closeTvModal(); });
  $('#btnOfflineScan').addEventListener('click', () => openTvAddModal('scan', true));
  // Faz 2.5: çevrimdışı TV'yi kimlikten yeniden keşfet
  $('#btnOfflineRediscover').addEventListener('click', async () => {
    const btn = $('#btnOfflineRediscover');
    btn.disabled = true;
    toast('LAN taranıyor — kimlik eşleşmesi aranıyor…');
    try {
      const d = await api('/api/tvs/rediscover', { method: 'POST' });
      const r = (d.results || []).find((x) => x.tvId === (state.current && state.current.id));
      if (r && r.ip) toast(`${r.name} bulundu: ${r.oldIp} → ${r.ip}`, 'ok');
      else if (r && r.ambiguous) toast(`Birden çok aday: ${r.ambiguous.join(', ')}`, 'err');
      else if (r && r.hint) toast(r.hint, 'err');
      else toast('Eşleşen TV bulunamadı — "Ağda Tara"yı deneyebilirsin');
    } catch (err) { toast(err.message, 'err'); }
    finally { btn.disabled = false; }
  });
  $('#btnProbe').addEventListener('click', async () => {
    if (!state.current) return;
    toast('Durum yenileniyor…');
    try {
      const d = await api(`/api/tvs/${state.current.id}/probe`, { method: 'POST' });
      state.live = d.state;
      applyLive(d.state);
      toast('Durum yenilendi', 'ok');
    } catch (err) { toast(err.message, 'err'); }
  });
  $('#btnEditTv').addEventListener('click', () => { if (state.current) openTvModal(state.current.id); });
  $('#btnDelTv').addEventListener('click', deleteTv);
  $('#tvSelect').addEventListener('change', async (e) => {
    state.current = state.tvs.find((t) => t.id === parseInt(e.target.value, 10)) || null;
    state.live = null;
    state.apps = null;
    applyLive(null);
    if (state.current) {
      try { localStorage.setItem(LAST_TV_KEY, String(state.current.id)); } catch {}
      await refreshLive();
      loadApps();
    }
  });
  $('#btnPower').addEventListener('click', async () => {
    const on = state.live && state.live.power === true;
    await send(on ? 'powerOff' : 'power');
    setTimeout(refreshLive, 900);
  });
  $('#btnRefreshApps').addEventListener('click', loadApps);
  $('#btnAddStep').addEventListener('click', addMacroStep);
  $('#btnSaveMacro').addEventListener('click', saveMacro);
  $$('[data-preset]').forEach((b) => b.addEventListener('click', () => addPreset(b.dataset.preset)));

  // tabs
  $$('.tab').forEach((t) => t.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.remove('active'));
    t.classList.add('active');
    const name = t.dataset.tab;
    $$('.tab-body').forEach((b) => { b.hidden = b.dataset.tabbody !== name; });
  }));

  // PIN kapısı (TV_REMOTE_PIN açıkken)
  $('#btnPinSubmit').addEventListener('click', submitPin);
  $('#pinInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitPin(); });

  // iOS: arka plandan dönüşte SSE bağlantısı kopmuş olabilir → tazele
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    connectSse();
    if (state.current) refreshLive();
  });
}

init();
