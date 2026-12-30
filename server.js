'use strict';
/**
 * TvRemote – self-hosted web remote for Sony Bravia TVs.
 * Zero dependencies. Node >= 18.
 *
 *   node server.js            (PORT=7669 TV_REMOTE_PIN=secret node server.js)
 *
 * Varsayılan port 7669 = telefon tuş takımında "SONY" (S=7 O=6 N=6 Y=9).
 *
 * Browser UI  →  http://<bu-IP>:7669
 * REST API    →  /api/*  (see README)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { URL } = require('url');

const { Bravia, BraviaError, ACTIONS } = require('./lib/bravia');
const { Store } = require('./lib/store');
const { MdnsBrowser, scanSubnet } = require('./lib/discovery');

const VERSION = '1.1.0';
/**
 * Varsayılan port: 7669 — telefon tuş takımında "SONY" (S=7, O=6, N=6, Y=9).
 * 8080/80/3000 gibi sık kullanılan portlarla çakışma riskini azaltmak için
 * akılda kalıcı bir seçim. `PORT=…` env değişkeni ile her zaman değiştirilebilir;
 * port doluysa otomatik olarak bir üst porta denenir (aşağıda `tryListen`).
 */
const PORT = parseInt(process.env.PORT || '7669', 10);
const HOST = process.env.HOST || '0.0.0.0';
const PIN = process.env.TV_REMOTE_PIN || '';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.TV_DATA_DIR ? path.resolve(process.env.TV_DATA_DIR) : path.join(__dirname, 'data');
const STATE_TTL_MS = 3000;

/* ---------------------------- state -------------------------------- */

const store = new Store(path.join(DATA_DIR, 'tvs.json'));
let db = store.load({ tvs: [], nextId: 1 });
const macroStore = new Store(path.join(DATA_DIR, 'macros.json'));
const conn = new Map();        // tvId -> Bravia
const stateCache = new Map();  // tvId -> {ts, state}
const sseClients = new Set();
let scanRunning = false;
let mdnsRunning = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------------------- helpers ------------------------------ */

function saveDb() { store.save(db); }

function publicTv(tv) {
  return {
    id: tv.id, name: tv.name, ip: tv.ip,
    psk: tv.psk ? '••••' : '',
    port: tv.port || 80, simplePort: tv.simplePort || 20060,
    mode: tv.mode || null, source: tv.source || 'manual', addedAt: tv.addedAt || null
  };
}

function getBravia(tv) {
  let b = conn.get(tv.id);
  if (!b) {
    b = new Bravia(tv.ip, {
      name: tv.name, psk: tv.psk || '', port: tv.port || 80, simplePort: tv.simplePort || 20060
    });
    b.on('notify', (n) => {
      const cur = stateCache.get(tv.id) || { state: {}, ts: 0 };
      cur.state = { ...cur.state };
      if (n.kind === 'power') cur.state.power = n.on;
      if (n.kind === 'volume') cur.state.volume = n.volume;
      if (n.kind === 'mute') cur.state.mute = n.on;
      if (n.kind === 'input') cur.state.input = n;
      if (n.kind === 'picmute') cur.state.picmute = n.on;
      cur.state.online = true;
      cur.ts = Date.now();
      stateCache.set(tv.id, cur);
      sse('tv-state', { tvId: tv.id, ...cur.state });
    });
    conn.set(tv.id, b);
  }
  return b;
}

async function refreshState(tv) {
  const b = getBravia(tv);
  const cached = stateCache.get(tv.id);
  if (cached && cached.complete && Date.now() - cached.ts < STATE_TTL_MS) return cached.state;
  let state;
  try {
    state = await b.getState();
    if (b.mode) tv.mode = b.mode;
    // Faz 2.5: kimliği kaydet — IP değişse bile aynı TV'yi tanımak için.
    if (state.macAddr && tv.macAddr !== state.macAddr) tv.macAddr = state.macAddr;
    if (state.serial && tv.serial !== state.serial) tv.serial = state.serial;
    stateCache.set(tv.id, { ts: Date.now(), complete: true, state });
    if (b.mode === 'simple') b.openNotify();
    saveDb();
  } catch (err) {
    state = { online: false, error: err.message, code: err.code || 'error', needsPsk: !!err.needsPsk, ip: tv.ip };
    stateCache.set(tv.id, { ts: Date.now(), complete: true, state });
  }
  return state;
}

async function dispatch(tv, action, params) {
  const b = getBravia(tv);
  try {
    await b.execute(action, params || {});
    // optimistic local state + mark cache stale so the next refresh re-probes
    const cur = stateCache.get(tv.id);
    if (cur && cur.state) {
      // 'power' bir toggle'dır: bilinen durumu çevir, bilinmiyorsa tahmin etme
      if (action === 'power') {
        if (params && params.on === false) cur.state.power = false;
        else if (typeof cur.state.power === 'boolean') cur.state.power = !cur.state.power;
      }
      if (action === 'powerOff') cur.state.power = false;
      if (action === 'mute') cur.state.mute = true;
      if (action === 'unmute') cur.state.mute = false;
      if (action === 'volume' && params && params.value) cur.state.volume = parseInt(params.value, 10);
    }
    invalidateState(tv.id);
    sse('command-ok', { tvId: tv.id, action, params });
    return { ok: true, action };
  } catch (err) {
    sse('command-err', { tvId: tv.id, action, error: err.message, code: err.code });
    throw err;
  }
}

function invalidateState(tvId) {
  const c = stateCache.get(tvId);
  if (c) c.ts = 0; // next refresh re-probes the TV
}

/* Makro motoru sabitleri + adım doğrulama (tur 14).
   Oluşturmada steps İÇERİĞİ doğrulanmıyordu: [null, 42, "x"] gibi bozuk
   adımlar kaydedilip çalıştırılınca belirsiz 502'ye yol açıyordu; delayMs
   sınırsızdı (dev değer makroyi/HTTP isteğini günlerce kilitler). */
const MACRO_MAX_STEPS = 32;
const MACRO_MAX_DELAY_MS = 60000;   // 60sn — tek adım makroyu kilitlemesin

/* Her adım { action: string, params?: any, delayMs?: number } olmalı.
   params TİPİ SERBEST: frontend JSON.parse ile sayı/dizi/string de gönderebilir
   (app.js:400). action her zaman geçerli (select varsayılan 'volup', app.js:375). */
function validateMacroSteps(steps) {
  if (!Array.isArray(steps) || !steps.length) return 'steps boş veya dizi değil';
  if (steps.length > MACRO_MAX_STEPS) return `en fazla ${MACRO_MAX_STEPS} adım gönderebilirsin`;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!s || typeof s !== 'object' || Array.isArray(s)) return `adım ${i + 1}: nesne olmalı`;
    if (typeof s.action !== 'string' || !s.action.trim()) return `adım ${i + 1}: action (geçerli komut) gerekli`;
    if (s.delayMs != null && (typeof s.delayMs !== 'number' || !Number.isFinite(s.delayMs) || s.delayMs < 0 || s.delayMs > MACRO_MAX_DELAY_MS)) {
      return `adım ${i + 1}: delayMs 0–${MACRO_MAX_DELAY_MS} ms arası olmalı (gelen: ${JSON.stringify(s.delayMs)})`;
    }
  }
  return null;
}

async function runMacro(tv, macro) {
  const started = Date.now();
  let step = 0;
  try {
    for (const s of macro.steps) {
      sse('macro-progress', { tvId: tv.id, macroId: macro.id, step: step++, total: macro.steps.length, action: s.action });
      await dispatch(tv, s.action, s.params || {});
      if (s.delayMs) await sleep(Math.min(s.delayMs, MACRO_MAX_DELAY_MS));  // clamp: eski/bozuk makrolarda dev gecikme kilidini önler
    }
    sse('macro-done', { tvId: tv.id, macroId: macro.id, ms: Date.now() - started });
    return { ok: true, ms: Date.now() - started };
  } catch (err) {
    sse('macro-failed', { tvId: tv.id, macroId: macro.id, step, error: err.message });
    throw err;
  }
}

/* ------------------------------ SSE -------------------------------- */

/* SSE backpressure + sınır (tur 12: resource-exhaustion).
   - Okumayan/ölü bir istemciye yazmaya devam etmek socket buffer'ını SINIRSIZ
     büyütür (memory leak). writableLength eşiği aşılırsa istemci düşürülür.
   - Eşzamanlı bağlantı sayısı SSE_MAX_CLIENTS ile sınırlı (fd/bellek spam). */
const SSE_MAX_BUFFERED = 1024 * 1024;   // 1MB kuyruk / istemci
// Eşzamanlı SSE bağlantı sınırı. Env ile ayarlanabilir (test/operasyon için);
// varsayılan 32. En az 1.
const SSE_MAX_CLIENTS = Math.max(1, Number(process.env.TV_SSE_MAX_CLIENTS) || 32);

function dropSseClient(c) {
  if (sseClients.delete(c)) { try { c.end(); } catch {} }
}
function sseWrite(c, msg) {
  if (c.writableLength > SSE_MAX_BUFFERED) { dropSseClient(c); return; }
  try { c.write(msg); } catch { dropSseClient(c); }
}

function sse(type, data) {
  const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of sseClients) sseWrite(c, msg);
}

setInterval(() => {
  for (const c of sseClients) sseWrite(c, ': hb\n\n');
}, 25000).unref();

/* ---------------------------- discovery ---------------------------- */

function startMdns(onFound) {
  if (mdnsRunning) return;
  mdnsRunning = true;
  let browser = null;
  try {
    browser = new MdnsBrowser(onFound, { durationMs: 4000 });
    browser.start();
    setTimeout(() => {
      mdnsRunning = false;
      try { browser.stop(); } catch {}
      const results = browser.results();
      sse('mdns-done', { count: results.length });
    }, 4200);
  } catch (e) {
    // tur 17 (listener-leaks): start senkron throw ederse (nadir — dgram.createSocket)
    // mdnsRunning sonsuza dek true kalıp mDNS'i KALICI devre dışı bırakırdı.
    // Bayrağı sıfırla + yarım kalan browser'ı temizle; tarama boş sonuçla döner.
    mdnsRunning = false;
    try { if (browser) browser.stop(); } catch {}
  }
}

async function runScan(kind) {
  if (scanRunning) return { skipped: 'scan already running' };
  scanRunning = true;
  const started = Date.now();
  sse('scan-start', { kind, ts: started });
  const found = [];
  try {
    if (kind !== 'subnet') {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 4500);
        startMdns((f) => { found.push(f); sse('mdns-found', f); });
        // resolve when browser stops
        const iv = setInterval(() => {
          if (!mdnsRunning) { clearInterval(iv); clearTimeout(timer); resolve(); }
        }, 300);
      });
    }
    if (kind !== 'mdns') {
      const subnetFound = await scanSubnet({
        onProgress: (p) => sse('scan-progress', p)
      });
      for (const f of subnetFound) {
        if (!found.some((x) => x.ip === f.ip)) found.push(f);
      }
    }
  } finally {
    scanRunning = false;
  }
  // mDNS bulunanlar (protokol bilgisi yok) için hızlı algılama
  const unknown = found.filter((f) => !f.mode);
  if (unknown.length) {
    await Promise.all(unknown.map(async (f) => {
      try {
        const d = await Bravia.detect(f.ip, { timeoutMs: 1800 });
        f.mode = d.mode;
        f.needsPsk = !!d.needsPsk;
        if (d.power != null) f.power = d.power;
      } catch {}
    }));
  }
  sse('scan-done', { count: found.length, ms: Date.now() - started });
  return { found };
}

/* ------------------- Faz 2.5: otomatik yeniden kesif ------------------- */
/* Kayıtlı bir TV erişilemez hâle gelirse (IP değişmiş olabilir) LAN'i
   tarayıp AYNI TV'yi kimliğinden tanımaya çalışır.

   GÜVENLİK KURALI: rastgele bir Bravia'yı yanlışlıkla "Yedek TV" ilan
   etmemek için:
     1. Kayıtlı kimlik (macAddr/serial) varsa -> BİREBİR eşleşme şart.
     2. Kimlik yoksa ve PSK varsa -> PSK kabulü + tek aday şartı.
     3. Ne kimlik ne PSK varsa -> ATLA (ayrırt edilemez).
     4. Birden fazla aday eşleşirse -> OTOMATİK DEĞİŞTİRME, kullanıcıya sor. */

const REDISCOVER_ENABLED = process.env.TV_REDISCOVER !== '0';
const REDISCOVER_INTERVAL_MS = Math.max(
  60000,
  parseInt(process.env.TV_REDISCOVER_INTERVAL_MS || '', 10) || 600000
);
let rediscovering = false;
let lastRediscoverAt = 0;

/** Bir aday IP'nin gerçekten `tv` olup olmadığını kimlikten anla. */
async function identifyCandidate(ip, tv) {
  const b = new Bravia(ip, {
    name: tv.name, psk: tv.psk || '',
    port: tv.port || 80, simplePort: tv.simplePort || 20060
  });
  let state;
  try {
    state = await b.getState();
  } catch {
    return null;                       // erişilemedi veya PSK reddedildi
  }
  if (!state || state.online === false) return null;

  const normMac = (s) => (s ? String(s).toLowerCase() : null);
  const macA = normMac(tv.macAddr), macB = normMac(state.macAddr);
  if (macA && macB) return macA === macB ? { match: 'mac', ip, state } : null;

  if (tv.serial && state.serial) {
    return String(tv.serial) === String(state.serial)
      ? { match: 'serial', ip, state } : null;
  }

  // Kimlik karşılaştırılamıyorsa (henüz MAC/serial toplanmamış) PSK'ye
  // DÜŞMÜYORUZ. Gerekçe — canlı testte doğrulandı: aynı PSK'yi (0000)
  // kullanan iki Bravia TV'de bu yedek YANLIŞ TV'yi eşleştirip kayıtları
  // yer değiştiriyordu ("Yedek TV" kimliksizdi ve başkasını yakaladı).
  // Bunun yerine kimlik zorunlu: TV bir kez başarılı bağlanınca
  // macAddr/serial kaydedilir (refreshState), sonraki IP değişimlerinde
  // yeniden keşif çalışır.
  return null;
}

/** Çevrimdışı bir TV için LAN'de yerine yeni bir adres ara. */
async function rediscoverOne(tv) {
  const taken = new Set(db.tvs.filter((t) => t.id !== tv.id).map((t) => t.ip));
  let found = [];
  try {
    found = await scanSubnet({ timeoutMs: 1500 });
  } catch { return null; }

  const candidates = found.filter((f) => f.ip !== tv.ip && !taken.has(f.ip));
  if (!candidates.length) return null;

  const matches = [];
  for (const c of candidates) {
    const id = await identifyCandidate(c.ip, tv);
    if (id) matches.push(id);
  }
  if (!matches.length) {
    // Neden bulunamadığını raporla — UI kullanıcıya doğru yolu söylesin.
    return { reason: (tv.macAddr || tv.serial) ? 'no-match' : 'no-identity' };
  }
  if (matches.length > 1) {
    // Birden fazla aday -> kimlik belirsiz. Güvenli olan: dokunma.
    return { ambiguous: matches.map((m) => m.ip) };
  }
  return matches[0];
}

/** Bulunan yeni adresi kayda işle ve arayüre bildir. */
function applyRediscovery(tv, hit) {
  const oldIp = tv.ip;
  tv.ip = hit.ip;
  if (hit.state) {
    if (hit.state.macAddr) tv.macAddr = hit.state.macAddr;
    if (hit.state.serial) tv.serial = hit.state.serial;
    if (hit.state.mode) tv.mode = hit.state.mode;
  }
  const b = conn.get(tv.id);
  if (b) b.dispose();
  conn.delete(tv.id);
  stateCache.delete(tv.id);
  saveDb();
  sse('tv-ip-changed', { tvId: tv.id, name: tv.name, oldIp, ip: tv.ip, via: hit.match });
  return { oldIp, ip: tv.ip, via: hit.match };
}

/** Tüm çevrimdışı TV'ler için tek geçiş. */
async function rediscoverSweep({ force = false } = {}) {
  if (!REDISCOVER_ENABLED) return { disabled: true };
  if (rediscovering || scanRunning) return { skipped: 'zaten çalışıyor' };
  if (!force && Date.now() - lastRediscoverAt < REDISCOVER_INTERVAL_MS) {
    return { skipped: 'interval' };
  }

  const offline = db.tvs.filter((tv) => {
    const c = stateCache.get(tv.id);
    return !c || (c.state && c.state.online === false);
  });
  if (!offline.length) return { checked: 0 };

  rediscovering = true;
  lastRediscoverAt = Date.now();
  const results = [];
  try {
    for (const tv of offline) {
      sse('rediscover-start', { tvId: tv.id, name: tv.name, ip: tv.ip });
      let hit = null;
      try { hit = await rediscoverOne(tv); } catch { hit = null; }
      if (hit && hit.ip) {
        results.push({ tvId: tv.id, name: tv.name, ...applyRediscovery(tv, hit) });
      } else if (hit && hit.ambiguous) {
        results.push({ tvId: tv.id, name: tv.name, ambiguous: hit.ambiguous });
        sse('rediscover-ambiguous', { tvId: tv.id, name: tv.name, ips: hit.ambiguous });
      } else {
        results.push({
          tvId: tv.id, name: tv.name, found: false,
          reason: (hit && hit.reason) || 'not-found',
          // Kimliği yoksa kullanıcıya ne yapması gerektiğini söyle
          hint: (hit && hit.reason === 'no-identity')
            ? 'Bu TVnin parmak izi (MAC/serial) kayıtlı değil — bir kez bağlantı kurulunca otomatik kaydedilir'
            : undefined
        });
      }
    }
  } finally {
    rediscovering = false;
  }
  const changed = results.filter((r) => r.ip).length;
  sse('rediscover-done', { count: results.length, changed, results });
  return { checked: offline.length, changed, results };
}

/* --------------------------- TV registry --------------------------- */

function findTv(id) { return db.tvs.find((t) => t.id === id); }

function validIp(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip || '');
  return !!m && m.slice(1).every((p) => Number(p) <= 255);
}

/* --- Giriş doğrulama + eşzamanlılık koruması (siyah-kutu fuzz bulgusu) ---
   Fuzz testi üç şeyi gösterdi:
   1) port:"abc" / port:{} / port:99999 / name:{a:1} gibi çöp değerler 200 ile
      kabul edilip tvs.json'a yazılıyordu → sonra net.connect'i bozar, UI'ı satar.
   2) Geçersiz IP 502 döndürüyordu (5xx = sunucu hatası sinyali) → oysa bu
      müşteri girişi hatası, doğru kod 400.
   3) find→await detect→push arasında race vardı: eşzamanlı aynı IP → kopya kayıt. */
function coercePort(v, label, fallback) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new BraviaError(`${label} geçersiz — 1-65535 arası tam sayı olmalı (gelen: ${JSON.stringify(v)})`, { code: 'error', status: 400 });
  }
  return n;
}
function coerceStr(v, label, maxLen) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
    throw new BraviaError(`${label} metin olmalı`, { code: 'error', status: 400 });
  }
  return String(v).trim().slice(0, maxLen);
}

/* Eşzamanlı aynı-IP eklemelerini serialize eden set. addTv AWAIT'DEN ÖNCE
   senkron olarak bu sete yazar; böylece ikinci istek push'a hiç ulaşamaz. */
const pendingIpAdds = new Set();

async function addTv(raw) {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const ip = coerceStr(src.ip, 'ip', 45);
  const name = coerceStr(src.name, 'name', 80);
  const psk = coerceStr(src.psk, 'psk', 16);
  const source = coerceStr(src.source, 'source', 20) || 'manual';
  const port = coercePort(src.port, 'port', 80);
  const simplePort = coercePort(src.simplePort, 'simplePort', 20060);
  if (!validIp(ip)) throw new BraviaError('Geçerli bir IPv4 adresi girin', { code: 'error', status: 400 });
  // Race koruması: check-and-add senkron (await'den önce).
  if (pendingIpAdds.has(ip)) throw new BraviaError('Bu IP şu anda ekleniyor/güncelleniyor', { code: 'conflict', status: 409 });
  pendingIpAdds.add(ip);
  try {
    return await addTvInner(name, ip, psk, port, simplePort, source);
  } finally {
    pendingIpAdds.delete(ip);   // her çıkışta (return/throw) serbest bırak
  }
}

async function addTvInner(name, ip, psk, port, simplePort, source) {
  const existing = db.tvs.find((t) => t.ip === ip && (t.port || 80) === (port || 80));
  if (existing) {
    existing.name = name || existing.name;
    if (psk && psk !== existing.psk) {
      // Yeni anahtar: kaydetmeden önce TV'de doğrula (sert sınır: 6 sn)
      const d = await Promise.race([
        Bravia.detect(ip, { psk, port, simplePort }).catch((err) => {
          if (err && (err.code === 'auth' || err.needsPsk)) return { needsPsk: true };
          return null;
        }),
        new Promise((resolve) => setTimeout(() => resolve(null), 6000))
      ]);
      if (d && d.needsPsk) throw new BraviaError('Anahtar TV tarafından kabul edilmedi — TV ayarındaki 4 haneli PSK\'yi kontrol edin (varsayılan genelde 0000)', { code: 'auth', needsPsk: true });
      existing.psk = psk;
      stateCache.delete(existing.id);
    }
    existing.port = port; existing.simplePort = simplePort;
    saveDb();
    const b = conn.get(existing.id);
    if (b) b.dispose();
    conn.delete(existing.id);
    return existing;
  }
  // Detect before saving so we can report the protocol (hard cap: 6 sn)
  const det = await Promise.race([
    Bravia.detect(ip, { psk, port, simplePort }).catch((err) => {
      if (err && (err.code === 'auth' || err.needsPsk)) return { mode: 'rest', needsPsk: true };
      return null;
    }),
    new Promise((resolve) => setTimeout(() => resolve(null), 6000))
  ]);
  // TV PSK istiyor → anahtar yoksa veya hatalıysa bozuk TV kaydetme; UI PSK sorsun
  if (det && det.needsPsk) {
    if (!psk) throw new BraviaError('Bu TV 4 haneli anahtar (PSK) istiyor — anahtarı girip tekrar deneyin (varsayılan genelde 0000)', { code: 'auth', needsPsk: true });
    throw new BraviaError('Girilen anahtar TV tarafından kabul edilmedi — TV ayarındaki 4 haneli anahtarı kontrol edin (varsayılan genelde 0000)', { code: 'auth', needsPsk: true });
  }
  const tv = {
    id: db.nextId++,
    name: name || ip,
    ip, psk: psk || '',
    port, simplePort,
    mode: det ? det.mode : null,
    source,
    addedAt: new Date().toISOString()
  };
  if (det && det.power != null) stateCache.set(tv.id, { ts: Date.now(), complete: false, state: { online: true, power: det.power, ip, mode: det.mode } });
  db.tvs.push(tv);
  saveDb();
  return tv;
}

/* ------------------------- HTTP plumbing --------------------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

/* Sunulacak statik dosyalar — PWA manifesti ve ikonlar dahil (yol haritası P2-17).
   Önceki `startsWith` listesi yeni PNG'leri 404'e düşürüyordu. */
const STATIC_FILES = new Set([
  '/index.html', '/style.css', '/app.js', '/icon.svg', '/manifest.json',
  '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png'
]);

/* P2-16 — CORS. VARSAYILAN KAPALI (guvenli). Etkinlestirmek icin:
     TV_REMOTE_CORS_ORIGIN=*                 LAN icin tum origin'lere izin ver
     TV_REMOTE_CORS_ORIGIN=https://ha.local  yalnizca belirli origin
   Not: PIN acikken cookie'ler SameSite=Strict oldugu icin cross-site
   istekler kimlik bilgisini tasimaz; ayrica X-Pin header'i bilinmedikçe
   yetki verilmez. Yani CORS only "read-only + bilinmeyen origin" riski ekler. */
const CORS_ORIGIN = String(process.env.TV_REMOTE_CORS_ORIGIN || '').trim();

function applyCors(req, res) {
  if (!CORS_ORIGIN) return;
  res.setHeader('Access-Control-Allow-Origin', CORS_ORIGIN);
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Pin');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function sendError(res, code, message, extra = {}) {
  sendJson(res, code, { ok: false, error: message, ...extra });
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (e) { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

/* Kimlik değerlendirmesi — boolean yerine durum döner: {ok, hadCredential}.
   `hadCredential` ayrımı KRİTİK (tur 11/p2): PIN yalnızca /api/login'de değil,
   HER uca X-Pin header / pin cookie ile de gönderilebiliyor. Rate-limit sadece
   /api/login'deyse saldırgan yanlış X-Pin'i herhangi bir uca göndererek sınırsız
   PIN denemesi yapabiliyordu (bypass). authGate yanlış-credential'i
   (hadCredential && !ok) paylaşılan loginAttempts sayacına işler; credential
   YOKSA (ör. sayfa yüklemesi) ceza yazmaz. */
function evaluateAuth(req) {
  if (!PIN) return { ok: true, hadCredential: false };
  let hadCredential = false;
  const cookie = (req.headers.cookie || '').split(';').map((s) => s.trim());
  const pin = cookie.find((c) => c.startsWith('pin='));
  if (pin) {
    hadCredential = true;
    // decodeURIComponent bozuk percent-encoding'de URIError FIRLATIR. onRequest
    // senkron olduğundan bu tüm sunucuyu düşürürdü (DoS — canlı doğrulandı:
    // tek `Cookie: pin=%zz` isteği süreci öldürdü). Bozuk encoding → ham değerle
    // karşılaştır; PIN ile eşleşmez → zarif 401, çökme yok.
    let decoded;
    try { decoded = decodeURIComponent(pin.slice(4)); }
    catch { decoded = pin.slice(4); }
    if (timingSafeEq(decoded, PIN)) return { ok: true, hadCredential };
  }
  if (req.headers['x-pin']) {
    hadCredential = true;
    if (timingSafeEq(String(req.headers['x-pin']), PIN)) return { ok: true, hadCredential };
  }
  return { ok: false, hadCredential };
}

/** Sabit zamanlı karşılaştırma — PIN uzunluğundan/süresinden bilgi sızdırmasın. */
function timingSafeEq(a, b) {
  const ba = Buffer.from(String(a == null ? '' : a));
  const bb = Buffer.from(String(b == null ? '' : b));
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/* tur 11 (auth-session): cookie güvenlik bayrakları TEK yerden.
   Secure YALNIZCA TLS aktifken eklenir — HTTP'de Secure cookie'yi tarayıcı
   REDDEDER (girişi kırar). HttpOnly: JS okuyamaz (XSS çalamaz).
   SameSite=Strict: CSRF. Max-Age: oturum süresi (0 = sil). */
function pinCookieAttrs(maxAge) {
  return `Path=/; SameSite=Strict; Max-Age=${maxAge}; HttpOnly${TLS_ENABLED ? '; Secure' : ''}`;
}

/* ------------------------- PIN oturumu ----------------------------- */
/* TV_REMOTE_PIN set edildiğinde arayüz kilitlenmesin diye giriş/çıkış uçları.
   /api/login kapının DIŞINDA çalışır (aksi halde PIN.i gönderemez).. */

const loginAttempts = new Map();          // ip -> {fails, blockedUntil}
const LOGIN_MAX_FAILS = 8;
const LOGIN_BLOCK_MS = 5 * 60 * 1000;

function clientIp(req) {
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

async function handleLogin(req, res) {
  let body;
  try { body = await readBody(req); } catch (e) { return sendError(res, 400, e.message); }

  if (!PIN) return sendJson(res, 200, { ok: true, pinRequired: false });

  const ip = clientIp(req);
  const rec = loginAttempts.get(ip) || { fails: 0, blockedUntil: 0 };
  if (rec.blockedUntil && Date.now() < rec.blockedUntil) {
    const s = Math.ceil((rec.blockedUntil - Date.now()) / 1000);
    return sendError(res, 429, `Çok fazla hatalı deneme — ${s} sn sonra tekrar deneyin`, { code: 'rate' });
  }

  if (!timingSafeEq(body.pin, PIN)) {
    rec.fails += 1;
    if (rec.fails >= LOGIN_MAX_FAILS) { rec.blockedUntil = Date.now() + LOGIN_BLOCK_MS; rec.fails = 0; }
    loginAttempts.set(ip, rec);
    return sendError(res, 401, 'PIN hatalı', { needsPin: true });
  }

  loginAttempts.delete(ip);
  res.setHeader('Set-Cookie',
    `pin=${encodeURIComponent(PIN)}; ${pinCookieAttrs(2592000)}`);
  return sendJson(res, 200, { ok: true, pinRequired: true });
}

function authGate(req, res) {
  if (!PIN) return true;   // PIN kapalı → açık geç (rate-limit yok)
  const auth = evaluateAuth(req);
  if (auth.ok) {
    loginAttempts.delete(clientIp(req));   // geçerli kimlik → sayacı sıfırla (handleLogin ile tutarlı)
    return true;
  }
  // tur 11/p2: YANLIŞ credential HER uçta rate-limit'e sayılır (loginAttempts
  // paylaşılan sayacı). Yoksa PIN, /api/login'i atlayıp herhangi bir uca yanlış
  // X-Pin/cookie göndererek sınırsız denenebilirdi. Credential YOKSA ceza yok.
  if (auth.hadCredential) {
    const ip = clientIp(req);
    const rec = loginAttempts.get(ip) || { fails: 0, blockedUntil: 0 };
    if (rec.blockedUntil && Date.now() < rec.blockedUntil) {
      const s = Math.ceil((rec.blockedUntil - Date.now()) / 1000);
      return sendError(res, 429, `Çok fazla hatalı deneme — ${s} sn sonra tekrar deneyin`, { code: 'rate' });
    }
    rec.fails += 1;
    if (rec.fails >= LOGIN_MAX_FAILS) { rec.blockedUntil = Date.now() + LOGIN_BLOCK_MS; rec.fails = 0; }
    loginAttempts.set(ip, rec);
  }
  if (req.url.startsWith('/api/')) {
    sendError(res, 401, 'PIN gerekli', { needsPin: true });
  } else {
    res.writeHead(401, {
      'Content-Type': 'text/html; charset=utf-8',
      'Set-Cookie': `pin=; ${pinCookieAttrs(0)}`
    });
    res.end('<!doctype html><meta charset="utf-8"><p>Bu kumanda için PIN gerekli. <code>TV_REMOTE_PIN</code> ile başlatıldı.</p>');
  }
  return false;
}

function lanUrls(port = PORT) {
  const scheme = TLS_ENABLED ? 'https' : 'http';
  const urls = [`${scheme}://127.0.0.1:${port}`];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal) urls.push(`${scheme}://${info.address}:${port}`);
    }
  }
  return urls;
}

/* ---------------------------- router ------------------------------- */

async function handle(req, res) {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = u.pathname;

  // Static
  if (req.method === 'GET' && (p === '/' || STATIC_FILES.has(p))) {
    const file = p === '/' ? 'index.html' : p.slice(1);
    const full = path.join(PUBLIC_DIR, path.normalize(file));
    // path.sep şart: yoksa "PUBLIC_DIRX" kardeş dizin "PUBLIC_DIR" ile başladığı
    // için kontrolden geçerdi (prefix-override). Gerçek containedlik = PUBLIC_DIR+sep.
    // (Birincil savunma STATIC_FILES allowlist'i; bu defense-in-depth — tur 16.)
    if (!full.startsWith(PUBLIC_DIR + path.sep)) return sendError(res, 403, 'forbidden');
    fs.readFile(full, (err, data) => {
      if (err) return sendError(res, 404, 'not found');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
    return;
  }

  // SSE
  if (req.method === 'GET' && p === '/api/events') {
    // tur 12: eşzamanlı bağlantı sınırı (fd/bellek spam'ine karşı).
    if (sseClients.size >= SSE_MAX_CLIENTS) {
      return sendError(res, 503, `çok fazla eşzamanlı SSE bağlantısı (sınır ${SSE_MAX_CLIENTS})`);
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 2500\n\n');
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  // PIN oturumunu kapat
  if (req.method === 'POST' && p === '/api/logout') {
    res.setHeader('Set-Cookie', `pin=; ${pinCookieAttrs(0)}`);
    return sendJson(res, 200, { ok: true });
  }

  // Health / meta
  if (req.method === 'GET' && p === '/api/health') {
    const actualPort = server.address() && server.address().port ? server.address().port : PORT;
    return sendJson(res, 200, { ok: true, version: VERSION, pinRequired: !!PIN, urls: lanUrls(actualPort), tvs: db.tvs.length });
  }

  if (req.method === 'GET' && p === '/api/actions') {
    return sendJson(res, 200, { actions: ACTIONS });
  }

  // TV list
  if (req.method === 'GET' && p === '/api/tvs') {
    const out = db.tvs.map((tv) => {
      const c = stateCache.get(tv.id);
      const base = publicTv(tv);
      base.online = c ? c.state.online !== false : null;
      base.power = c ? c.state.power : null;
      base.volume = c ? c.state.volume : null;
      return base;
    });
    return sendJson(res, 200, { tvs: out });
  }

  // Add TV
  if (req.method === 'POST' && p === '/api/tvs') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendError(res, 400, e.message); }
    try {
      const tv = await addTv(body);
      sse('tv-added', publicTv(tv));
      return sendJson(res, 200, { ok: true, tv: publicTv(tv), detected: !!tv.mode });
    } catch (err) {
      // Doğrulama/race hataları 4xx döner (err.status); TV bağlantı hataları 502.
      return sendError(res, err.status || 502, err.message, { code: err.code, needsPsk: !!err.needsPsk });
    }
  }

  const tvMatch = p.match(/^\/api\/tvs\/(\d+)(\/.*)?$/);
  if (tvMatch) {
    const tv = findTv(parseInt(tvMatch[1], 10));
    if (!tv) return sendError(res, 404, 'TV bulunamadı');
    const sub = tvMatch[2] || '';

    if (req.method === 'PUT' && sub === '') {
      let body;
      try { body = await readBody(req); } catch (e) { return sendError(res, 400, e.message); }
      // Tur 7/p2: ADD ucu coercePort/coerceStr/validIp ile doğruluyor; UPDATE
      // port/simplePort'u ham parseInt'le kabul ediyordu (port:"abc" → NaN,
      // 99999/-5 → sessizce kaydedilip TV bozuk portla kalıcı bozuluyordu).
      // Tutarlılık + kısmi-değişim önleme: ÖNCE doğrula (400), hepsi geçerliyse uygula.
      let upd;
      try {
        upd = {};
        if (body.name) upd.name = coerceStr(body.name, 'name', 64);
        if (body.psk !== undefined) upd.psk = coerceStr(body.psk, 'psk', 16);
        if (body.ip !== undefined) {
          if (!validIp(body.ip)) return sendError(res, 400, 'Geçerli bir IPv4 adresi girin');
          upd.ip = String(body.ip);
        }
        if (body.port) upd.port = coercePort(body.port, 'port', tv.port || 80);
        if (body.simplePort) upd.simplePort = coercePort(body.simplePort, 'simplePort', tv.simplePort || 20060);
      } catch (err) {
        return sendError(res, err.status || 400, err.message, { code: err.code });
      }
      Object.assign(tv, upd);   // tümü geçerli → tek seferde uygula (kısmi değişim yok)
      const b = conn.get(tv.id);
      if (b) b.dispose();
      conn.delete(tv.id);
      stateCache.delete(tv.id);
      saveDb();
      sse('tv-updated', publicTv(tv));
      return sendJson(res, 200, { ok: true, tv: publicTv(tv) });
    }

    if (req.method === 'DELETE' && sub === '') {
      const b = conn.get(tv.id);
      if (b) b.dispose();
      conn.delete(tv.id);
      stateCache.delete(tv.id);
      db.tvs = db.tvs.filter((t) => t.id !== tv.id);
      saveDb();
      sse('tv-removed', { id: tv.id });
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && sub === '/probe') {
      // Force re-detect (e.g. after PSK change)
      const b = conn.get(tv.id);
      if (b) { b.mode = null; b.dispose(); conn.delete(tv.id); }
      stateCache.delete(tv.id);
      const state = await refreshState(tv);
      sse('tv-state', { tvId: tv.id, ...state });
      return sendJson(res, 200, { ok: true, state });
    }

    if (req.method === 'GET' && sub === '/state') {
      const state = await refreshState(tv);
      return sendJson(res, 200, { ok: true, state });
    }

    if (req.method === 'POST' && sub === '/command') {
      let body;
      try { body = await readBody(req); } catch (e) { return sendError(res, 400, e.message); }
      if (!body.action) return sendError(res, 400, 'action gerekli');
      try {
        const r = await dispatch(tv, body.action, body.params || {});
        return sendJson(res, 200, r);
      } catch (err) {
        return sendError(res, err.code === 'auth' ? 401 : 502, err.message, { code: err.code, needsPsk: !!err.needsPsk, action: body.action });
      }
    }

    if (req.method === 'GET' && sub === '/apps') {
      const b = getBravia(tv);
      try {
        const apps = await b.apps();
        return sendJson(res, 200, { ok: true, apps: apps || [] });
      } catch (err) {
        return sendError(res, 502, err.message, { code: err.code, needsPsk: !!err.needsPsk });
      }
    }

    if (req.method === 'POST' && sub === '/apps/launch') {
      let body;
      try { body = await readBody(req); } catch (e) { return sendError(res, 400, e.message); }
      if (!body.uri) return sendError(res, 400, 'uri gerekli');
      try {
        await dispatch(tv, 'app', { uri: body.uri });
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendError(res, 502, err.message, { code: err.code, needsPsk: !!err.needsPsk });
      }
    }
  }

  // Macros
  if (req.method === 'GET' && p === '/api/macros') {
    const macros = macroStore.load({ macros: [] }).macros;
    return sendJson(res, 200, { macros });
  }

  if (req.method === 'POST' && p === '/api/macros') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendError(res, 400, e.message); }
    const mstore = macroStore;
    const d = mstore.load({ macros: [], nextId: 1 });
    if (!body.name || !Array.isArray(body.steps) || !body.steps.length) return sendError(res, 400, 'name ve steps gerekli');
    const stepErr = validateMacroSteps(body.steps);   // tur 14: adım içeriği + delayMs sınırı
    if (stepErr) return sendError(res, 400, stepErr);
    const macro = { id: d.nextId++, name: String(body.name).slice(0, 64), steps: body.steps.slice(0, MACRO_MAX_STEPS), created: new Date().toISOString() };
    d.macros.push(macro);
    mstore.save(d);
    sse('macro-added', macro);
    return sendJson(res, 200, { ok: true, macro });
  }

  const macroMatch = p.match(/^\/api\/macros\/(\d+)(\/.*)?$/);
  if (macroMatch) {
    const id = parseInt(macroMatch[1], 10);
    const sub = macroMatch[2] || '';
    const mstore = macroStore;
    const d = mstore.load({ macros: [], nextId: 1 });
    const macro = d.macros.find((m) => m.id === id);
    if (!macro) return sendError(res, 404, 'makro bulunamadı');

    if (req.method === 'DELETE' && sub === '') {
      d.macros = d.macros.filter((m) => m.id !== id);
      mstore.save(d);
      sse('macro-removed', { id });
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'POST' && sub === '/run') {
      let body = {};
      try { body = await readBody(req).catch(() => ({})); } catch {}
      const tv = body.tvId ? findTv(body.tvId) : db.tvs[0];
      if (!tv) return sendError(res, 400, 'TV seçin');
      try {
        const r = await runMacro(tv, macro);
        return sendJson(res, 200, { ok: true, tvId: tv.id, ...r });
      } catch (err) {
        return sendError(res, 502, err.message, { code: err.code });
      }
    }
  }

  // Discovery
  if (req.method === 'POST' && p === '/api/discover') {
    let body = {};
    try { body = await readBody(req).catch(() => ({})); } catch {}
    const kind = body.kind === 'mdns' || body.kind === 'subnet' ? body.kind : 'all';
    const result = await runScan(kind);
    return sendJson(res, 200, { ok: true, ...result });
  }

  // Faz 2.5: çevrimdışı TV'leri elle yeniden keşfet
  if (req.method === 'POST' && p === '/api/tvs/rediscover') {
    const result = await rediscoverSweep({ force: true });
    return sendJson(res, 200, { ok: true, ...result });
  }
  // Scan a single IP (used by "TV Ekle" test + auto-detect)
  if (req.method === 'POST' && p === '/api/discover/ip') {
    let body;
    try { body = await readBody(req); } catch (e) { return sendError(res, 400, e.message); }
    if (!body.ip) return sendError(res, 400, 'ip gerekli');
    try {
      const d = await Bravia.detect(body.ip, { psk: body.psk || '', port: 80, simplePort: 20060 });
      return sendJson(res, 200, { ok: true, detected: d });
    } catch (err) {
      return sendError(res, 502, err.message, { code: err.code, needsPsk: !!err.needsPsk });
    }
  }

  return sendError(res, 404, 'not found');
}

/* ---------------------------- server -------------------------------- */

/* Safety net: senkron fırlatan bir yol (ör. bozuk pin cookie → URIError)
   routeRequest'te yakalanmasa süreci düşürürdü — canlı doğrulandı, tek bozuk
   cookie isteği sunucuyu öldürdü (DoS). handleLogin/handle zaten .catch'li;
   bu sarmalayıcı applyCors/authGate gibi SENKRON adımları da kapsar. */
function onRequest(req, res) {
  try {
    routeRequest(req, res);
  } catch (err) {
    console.warn('[request] ' + (err && err.stack ? err.stack.split('\n')[0] : String(err)));
    if (!res.headersSent) { try { sendError(res, 500, 'internal error'); } catch {} }
    else { try { res.end(); } catch {} }
  }
}

function routeRequest(req, res) {
  const pathOnly = (req.url || '').split('?')[0];
  // P2-16: CORS basliklari. Preflight (OPTIONS) kimlik bilgisi TASIMAZ,
  // bu yuzden authGate'ten ONCE cevaplanir — aksi halde PIN acikken
  // tarayici preflight'i 401 alip geriste asla gecmez.
  applyCors(req, res);
  if (req.method === 'OPTIONS' && CORS_ORIGIN) {
    res.writeHead(204);
    return res.end();
  }
  // /api/login kapının DIŞINDA çalışır — PIN'i ancak buradan gönderabilirsin
  if (pathOnly === '/api/login') {
    if (req.method !== 'POST') return sendError(res, 405, 'POST gerekli');
    return handleLogin(req, res).catch((err) => {
      try { sendError(res, 500, err.message || 'internal error'); } catch {}
    });
  }
  if (!authGate(req, res)) return;
  handle(req, res).catch((err) => {
    try { sendError(res, 500, err.message || 'internal error'); } catch {}
  });

}

/* Faz 2.4: yerel TLS. Sertifa dosyalari varsa https, yoksa http.

   ONERILEN - mkcert: yerel bir CA olusturur ve onu isletim sisteminin
   guven anahtar zincirine ekler, boylece tarayici gercekten guvenli der
   ve uyari gostermez:
     mkcert -install
     mkcert -keyfile certs/privkey.pem -certfile certs/fullchain.pem \
            localhost 127.0.0.1 ::1 <LAN-IP>

   mkcert yoksa openssl ile de ayni dosya yollari uretilebilir
   (scripts/make-selfsigned-cert.sh). Ancak o yolda iPhone tarafinda
   profili elle kurup  Ayarlar > Genel > About > Certificate Trust
   Settings  bolumunda anahtarina "tam guven" vermek gerekir.

   Sertifa dosyalari yoksa sunucu aynen http calismaya devam eder.
*/
const TLS_CERT = process.env.TV_TLS_CERT || path.join(__dirname, 'certs', 'fullchain.pem');
const TLS_KEY = process.env.TV_TLS_KEY || path.join(__dirname, 'certs', 'privkey.pem');

function loadTlsOptions() {
  if (!fs.existsSync(TLS_CERT) || !fs.existsSync(TLS_KEY)) return null;
  try {
    return { cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) };
  } catch (e) {
    console.warn('[tls] sertifika okunamadi (' + e.message + ') - http ile devam');
    return null;
  }
}

const tlsOptions = loadTlsOptions();
const TLS_ENABLED = !!tlsOptions;
const server = TLS_ENABLED
  ? require('https').createServer(tlsOptions, onRequest)
  : http.createServer(onRequest);

/* tur 12: slowloris / slow-body sınırları (explicit — Node varsayılanına
   güvenmek yerine niyet belgelensin). ÖNEMLİ: `requestTimeout` YALNIZCA isteği
   ALMAYA ilişir (yanıta değil) → SSE uzun ömürlü akışı etkilemez; GET + boş
   gövde anında tamamlanır, süre yanıt akışına uygulanmaz. */
server.requestTimeout = 30000;    // 30sn: yavaş-gövde (slow-body) istemcisini sınırla
server.headersTimeout = 60000;    // 60sn: eksik header (slowloris) bağlantılarını kes
server.keepAliveTimeout = 5000;   // 5sn: boşta keep-alive bağlantıları

function tryListen(port, attemptsLeft) {
  const onError = (err) => {
    if (err.code === 'EADDRINUSE' && attemptsLeft > 0) {
      console.log(`Port ${port} kullanımda, ${port + 1} deneniyor…`);
      server.removeListener('error', onError);
      tryListen(port + 1, attemptsLeft - 1);
      return;
    }
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${port} kullanımda (10 deneme başarısız). Farklı bir port için: PORT=7770 node server.js`);
      process.exit(1);
    }
    throw err;
  };
  server.once('error', onError);
  server.listen(port, HOST, () => {
    server.removeListener('error', onError);
    // Gerçek bağlanılan portu yaz (PORT=0 veya EADDRINUSE sonrası doğru olsun;
    // entegrasyon testi bu satırdan portu okur).
    const actualPort = server.address() ? server.address().port : port;
    console.log('');
    console.log('  📺  TvRemote v' + VERSION);
    console.log('  ─────────────────────────────────────────────');
    for (const u of lanUrls(actualPort)) console.log('   ' + u);
    if (PIN) console.log('   PIN koruması AÇIK');
    console.log('  ─────────────────────────────────────────────');
    console.log('  TV ayarları: Ayarlar → Ağı ve İnternet → Ev ağı ayarları → IP kontrol');
    console.log('               (Simple IP control: AÇIK · REST/IRCC için PSK önerilir)');
    console.log('');
  });
}

tryListen(PORT, 10);
/* Faz 2.5: çevrimdışı TV'leri periyodik olarak yeniden keşfet.
   TV_REDISCOVER=0 ile kapatılır, aralık TV_REDISCOVER_INTERVAL_MS ile
   ayarlanır (varsayılan 10 dk, en az 60 sn). */
if (REDISCOVER_ENABLED) {
  const rediscoverIv = setInterval(() => {
    rediscoverSweep().catch((e) => console.warn('[rediscover] ' + e.message));
  }, REDISCOVER_INTERVAL_MS);
  rediscoverIv.unref();   // süreç kapanışını engellemesin
  console.log('  Otomatik yeniden keşif: ' + Math.round(REDISCOVER_INTERVAL_MS / 60000) +
              ' dk\'da bir (TV_REDISCOVER=0 ile kapat)');
}

/* ------------------------- graceful shutdown ----------------------- */
/* systemd/Docker "restart" sırasında açık TV soketleri ve SSE
   istemcileri temizlensin; yoksa 5 sn'lik notify-retry kuyruğu oluşur. */

let shuttingDown = false;

function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} alındı — bağlantılar kapatılıyor…`);
  for (const c of sseClients) { try { c.end(); } catch {} }
  sseClients.clear();
  for (const b of conn.values()) { try { b.dispose(); } catch {} }
  conn.clear();
  try { saveDb(); } catch {}
  server.close(() => process.exit(exitCode));
  setTimeout(() => process.exit(exitCode), 2000).unref();   // kuyrukta kalan istekler
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

/* Proces kararlılığı safety-net (tur 9/p2 — crash-surface). Bilinen async/sync
   yollar `.catch` + `onRequest` try/catch ile korunuyor; ama BEKLENMEDİK bir throw
   (timer / event-callback / denetim-dışı kod yolu) olursa proses hard-crash yapar.
   O durumda graceful cleanup (SSE end, conn dispose, saveDb) ÇALIŞMAZ → SSE
   istemcileri asılı kalır, son DB yazısı kaybolur, TV soketleri sızar. Production
   Node servislerde standart: proses-seviyesi yakalayıcı → log + graceful shutdown
   + non-zero exit (systemd/Docker `Restart=on-failure` restart'ını tetikler). */
process.on('uncaughtException', (err) => {
  console.error('[fatal] yakalanmamış istisna — proces kapanıyor:', (err && err.stack) || String(err));
  shutdown('uncaughtException', 1);
});
process.on('unhandledRejection', (reason) => {
  console.error('[fatal] işlenmemiş promise rejection — proces kapanıyor:', (reason && reason.stack) || String(reason));
  shutdown('unhandledRejection', 1);
});
