'use strict';
/**
 * lib/bravia.js
 * Sony Bravia TV client. Supports three official control interfaces:
 *
 *  1. REST API   – JSON-RPC over HTTP,  POST http://tv/sony/<service>, header X-Auth-PSK
 *                   (services: system, audio, appControl, avContent, videoScreen, ...)
 *  2. IRCC-IP    – SOAP over HTTP,      POST http://tv/sony/ircc   (base64 IRCC codes)
 *  3. Simple IP control – raw TCP 20060, fixed 24-byte messages (legacy Bravia + all modern)
 *
 * Reference: https://pro-bravia.sony.net/remote-display-control/
 */
const net = require('net');
const { EventEmitter } = require('events');

/* ------------------------------------------------------------------ */
/* IRCC code tables                                                    */
/* ------------------------------------------------------------------ */

// Official base64 IRCC codes (REST API / IRCC-IP SOAP).
const IRCC = {
  power: 'AAAAAQAAAAEAAAAVAw==',       // TvPower (toggle)
  powerOff: 'AAAAAQAAAAEAAAAvAw==',    // Sleep / PowerOff
  home: 'AAAAAQAAAAEAAABgAw==',
  options: 'AAAAAgAAAJcAAAA2Aw==',
  back: 'AAAAAgAAAJcAAAAjAw==',        // Return
  up: 'AAAAAQAAAAEAAAB0Aw==',
  down: 'AAAAAQAAAAEAAAB1Aw==',
  left: 'AAAAAQAAAAEAAAA0Aw==',
  right: 'AAAAAQAAAAEAAAAzAw==',
  ok: 'AAAAAQAAAAEAAABlAw==',          // Confirm
  red: 'AAAAAgAAAJcAAAAlAw==',
  green: 'AAAAAgAAAJcAAAAmAw==',
  yellow: 'AAAAAgAAAJcAAAAnAw==',
  blue: 'AAAAAgAAAJcAAAAkAw==',
  num1: 'AAAAAQAAAAEAAAAAAw==',
  num2: 'AAAAAQAAAAEAAAABAw==',
  num3: 'AAAAAQAAAAEAAAACAw==',
  num4: 'AAAAAQAAAAEAAAADAw==',
  num5: 'AAAAAQAAAAEAAAAEAw==',
  num6: 'AAAAAQAAAAEAAAAFAw==',
  num7: 'AAAAAQAAAAEAAAAGAw==',
  num8: 'AAAAAQAAAAEAAAAHAw==',
  num9: 'AAAAAQAAAAEAAAAIAw==',
  num0: 'AAAAAQAAAAEAAAAJAw==',
  volup: 'AAAAAQAAAAEAAAASAw==',
  voldown: 'AAAAAQAAAAEAAAATAw==',
  mute: 'AAAAAQAAAAEAAAAUAw==',
  chup: 'AAAAAQAAAAEAAAAQAw==',
  chdown: 'AAAAAQAAAAEAAAARAw==',
  display: 'AAAAAQAAAAEAAAA6Aw==',
  input: 'AAAAAQAAAAEAAAAlAw==',
  audio: 'AAAAAQAAAAEAAAAXAw==',
  subtitle: 'AAAAAgAAAJcAAAAoAw==',
  dot: 'AAAAAgAAAJcAAAAdAw==',
  picoff: 'AAAAAQAAAAEAAAA+Aw==',
  wide: 'AAAAAgAAAKQAAAA9Aw==',
  jump: 'AAAAAQAAAAEAAAA7Aw==',
  syncmenu: 'AAAAAgAAABoAAABYAw==',
  forward: 'AAAAAgAAAJcAAAAcAw==',
  play: 'AAAAAgAAAJcAAAAaAw==',
  rewind: 'AAAAAgAAAJcAAAAbAw==',
  prev: 'AAAAAgAAAJcAAAA8Aw==',
  stop: 'AAAAAgAAAJcAAAAYAw==',
  next: 'AAAAAgAAAJcAAAA9Aw==',
  pause: 'AAAAAgAAAJcAAAAZAw==',
  flashplus: 'AAAAAgAAAJcAAAB4Aw==',
  flashminus: 'AAAAAgAAAJcAAAB5Aw==',
  video2: 'AAAAAQAAAAEAAABBAw==',
  picturemode: 'AAAAAQAAAAEAAABkAw==',
  demo: 'AAAAAgAAAHcAAAB7Aw==',
  hdmi1: 'AAAAAgAAABoAAABaAw==',
  hdmi2: 'AAAAAgAAABoAAABbAw==',
  hdmi3: 'AAAAAgAAABoAAABcAw==',
  hdmi4: 'AAAAAgAAABoAAABdAw==',
  actionmenu: 'AAAAAgAAAMQAAABLAw==',
  help: 'AAAAAgAAAMQAAABNAw==',
  androidmenu: 'AAAAAgAAAMQAAABPAw=='
};

// Simple IP control "setIrccCode" parameter values (last of 16 param bytes).
const SIMPLE_IR = {
  display: 5, home: 6, options: 7, back: 8, up: 9, down: 10, right: 11, left: 12,
  ok: 13, red: 14, green: 15, yellow: 16, blue: 17,
  num1: 18, num2: 19, num3: 20, num4: 21, num5: 22, num6: 23, num7: 24, num8: 25,
  num9: 26, num0: 27, volup: 30, voldown: 31, mute: 32, chup: 33, chdown: 34,
  subtitle: 35, dot: 38, picoff: 50, wide: 61, jump: 62, syncmenu: 76, forward: 77,
  play: 78, rewind: 79, prev: 80, stop: 81, next: 82, pause: 84, flashplus: 86,
  flashminus: 87, power: 98, audio: 99, input: 101, sleep: 104, sleeptimer: 105,
  video2: 108, picturemode: 110, demo: 121, hdmi1: 124, hdmi2: 125, hdmi3: 126,
  hdmi4: 127, actionmenu: 129, help: 130
};

const INPUT_TYPES = { hdmi: 1, composite: 3, component: 4, widi: 5 }; // Simple IP control codes

/* tur 12/p2: basit-IP yanıt tamponu sınırı. Her basit-IP mesajı 24 bayttır;
   64KB ≈ 2700 mesaj — herhangi bir meşru TV yanıtı için fazlasıyla cömert.
   Aşım = kötü niyetli/bozuk TV (veya 20060'i taklit eden LAN saldırganı)
   sınırsız veri gönderiyor demektir (simpleRequest içinde işlenir). */
const SIMPLE_MAX_RESPONSE_BYTES = 64 * 1024;

class BraviaError extends Error {
  constructor(message, { code = 'error', status = 0, needsPsk = false } = {}) {
    super(message);
    this.name = 'BraviaError';
    this.code = code;        // error | offline | timeout | unsupported | auth
    this.status = status;
    this.needsPsk = needsPsk;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchTimeout(url, opts = {}, ms = 3000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch (err) {
    if (err.name === 'AbortError') throw new BraviaError('TV time out yaptı', { code: 'timeout' });
    throw new BraviaError(`Bağlantı kurulamadı: ${err.message}`, { code: 'offline' });
  } finally {
    clearTimeout(t);
  }
}

/* tur 13/p2: REST yanıtı boyut sınırlı oku. `res.text()` gövdeyi SINIRSIZ
   biriktirirdi; fetchTimeout yalnız EKSİK yanıtı keser, TAMAMLANMIŞ dev yanıtı
   sınırlamaz. Kötü niyetli/bozuk TV (veya REST'i taklit eden cihaz) ~600MB'lık
   tam yanıt gönderirse (4sn içinde LAN hızında mümkün) bellek tükenirdi (konuk
   cihazda OOM). Tavan 2MB (meşru Sony REST yanıtları <100KB). Aşım → iptal +
   BraviaError. Okuma/abort hatası → '' (mevcut zarif davranış korunur: json
   null → getState kısmi döner). Normal (<2MB) yanıtta res.text ile birebir. */
const REST_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
async function readBodyBounded(res) {
  if (!res.body || typeof res.body.getReader !== 'function') return await res.text().catch(() => '');
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > REST_MAX_RESPONSE_BYTES) {
        try { await reader.cancel(); } catch {}
        throw new BraviaError('TV yanıtı aşırı büyük', { code: 'error' });
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof BraviaError) throw err;   // aşım → bilinçli olarak yukarı
    return '';                                      // abort/okuma hatası → zarif boş
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return Buffer.concat(chunks).toString('utf8');
}

/* ------------------------------------------------------------------ */
/* Simple IP control message helpers (24-byte fixed protocol)          */
/* ------------------------------------------------------------------ */

function simpleMsg(type, fourcc, params = '#'.repeat(16)) {
  // Callers pass exactly 16 param characters ('#' = no-parameter padding per spec).
  const p = String(params).slice(0, 16).padEnd(16, '#');
  const buf = Buffer.alloc(24);
  buf[0] = 0x2a; buf[1] = 0x53;                 // * S
  buf[2] = type.charCodeAt(0);
  buf.write(fourcc, 3, 'ascii');
  buf.write(p, 7, 'ascii');
  buf[23] = 0x0a;                                // LF
  return buf;
}

function parseSimple(buf) {
  const msgs = [];
  let i = 0;
  while (i + 24 <= buf.length) {
    const chunk = buf.slice(i, i + 24);
    if (chunk[0] !== 0x2a || chunk[1] !== 0x53) { i += 1; continue; }
    msgs.push({
      type: String.fromCharCode(chunk[2]),
      fourcc: chunk.slice(3, 7).toString('ascii'),
      params: chunk.slice(7, 23).toString('ascii')
    });
    i += 24;
  }
  return msgs;
}

function simpleAnswer(msgs) {
  // First 'A' message decides success: params all '0' => ok, all 'F' => error.
  const a = msgs.find((m) => m.type === 'A') || msgs[0];
  if (!a) throw new BraviaError('TV yanıtlamadı', { code: 'error' });
  if (/^F+$/.test(a.params)) throw new BraviaError('TV komutu reddetti (Simple IP control)', { code: 'error' });
  return a;
}

/* ------------------------------------------------------------------ */
/* Bravia client                                                       */
/* ------------------------------------------------------------------ */

class Bravia extends EventEmitter {
  /**
   * @param {string} ip  TV IPv4 address (or hostname)
   * @param {object} opts {name, psk, port (REST, default 80), simplePort (default 20060), mode ('rest'|'simple'|'auto')}
   */
  constructor(ip, opts = {}) {
    super();
    this.ip = ip;
    this.name = opts.name || ip;
    this.psk = opts.psk || '';
    this.port = opts.port || 80;
    this.simplePort = opts.simplePort || 20060;
    this.mode = opts.mode === 'rest' || opts.mode === 'simple' ? opts.mode : null;
    this.base = `http://${ip}:${this.port}`;
    this._disposed = false;
    this._notifySock = null;
    this._notifyTimer = null;
    this._idCounter = 1;
  }

  dispose() {
    this._disposed = true;
    if (this._notifyTimer) clearTimeout(this._notifyTimer);
    if (this._notifySock) { try { this._notifySock.destroy(); } catch {} this._notifySock = null; }
  }

  /* ------------------------- REST API ----------------------------- */

  async rest(service, method, params = [], version = '1.0', timeoutMs = 4000) {
    const body = JSON.stringify({ method, id: this._idCounter++, params, version });
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (this.psk) headers['X-Auth-PSK'] = this.psk;
    const res = await fetchTimeout(`${this.base}/sony/${service}`, { method: 'POST', headers, body }, timeoutMs);
    const text = await readBodyBounded(res);   // tur 13/p2: boyut sınırlı (res.text() sınırsızdı)
    let json = null;
    try { json = JSON.parse(text); } catch {}
    const tvErr = json && Array.isArray(json.error) ? json.error : null;
    if (!res.ok || tvErr) {
      const needsPsk = res.status === 401 || res.status === 403 || (tvErr && tvErr[0] === 401);
      const msg = tvErr ? `${tvErr[0]} – ${tvErr[1]}` : `HTTP ${res.status}`;
      throw new BraviaError(`${service}.${method} hatası: ${msg}`, {
        code: needsPsk ? 'auth' : 'error',
        status: res.status,
        needsPsk
      });
    }
    return json ? json.result : null;
  }

  /* ----------------------- IRCC-IP (SOAP) ------------------------- */

  async ircc(codeOrName) {
    // tur 5 hata sınıfı (prototype-chain) burada da geçerliydi: `params.name`/
    // `params.code` istemci-kontrollü (execute case 'ircc'/'raw-ircc', default
    // dalının hasOwn guard'INI atlar). Düz nesnede `IRCC['toString']` kalıt
    // fonksiyon (truthy) → kod = native function → SOAP XML'e çöp sızardı.
    // Yalnızca GERÇEK own anahtarları eşle; diğerlerini ham kod olarak geçir.
    const code = (typeof codeOrName === 'string' && Object.hasOwn(IRCC, codeOrName))
      ? IRCC[codeOrName]
      : codeOrName;
    if (!code) throw new BraviaError(`Bilinmeyen IRCC komutu: ${codeOrName}`, { code: 'unsupported' });
    const xml =
      `<?xml version="1.0"?>` +
      `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">` +
      `<s:Body><u:X_SendIRCC xmlns:u="urn:schemas-sony-com:service:IRCC:1"><IRCCCode>${code}</IRCCCode></u:X_SendIRCC></s:Body>` +
      `</s:Envelope>`;
    const headers = {
      'Content-Type': 'text/xml; charset=UTF-8',
      'SOAPACTION': '"urn:schemas-sony-com:service:IRCC:1#X_SendIRCC"',
      Accept: '*/*'
    };
    if (this.psk) headers['X-Auth-PSK'] = this.psk;
    const res = await fetchTimeout(`${this.base}/sony/ircc`, { method: 'POST', headers, body: xml }, 4000);
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      const needsPsk = res.status === 401 || res.status === 403;
      throw new BraviaError(`IRCC-IP hatası: HTTP ${res.status}${text ? ` – ${text.slice(0, 120)}` : ''}`, {
        code: needsPsk ? 'auth' : 'error', status: res.status, needsPsk
      });
    }
    return true;
  }

  /* ------------------- Simple IP control (TCP) -------------------- */

  _simpleSocket(timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
      const s = net.connect({ host: this.ip, port: this.simplePort, family: 4, connectTimeout: timeoutMs });
      const fail = (msg, code) => { s.destroy(); reject(new BraviaError(msg, { code })); };
      s.setTimeout(timeoutMs);
      s.once('connect', () => resolve(s));
      s.once('error', (e) => fail(`TCP ${this.simplePort} bağlantısı başarısız: ${e.message}`, 'offline'));
      s.once('timeout', () => fail('TCP time out', 'timeout'));
    });
  }

  async simpleRequest(type, fourcc, params = '', timeoutMs = 3500) {
    const msg = simpleMsg(type, fourcc, params);
    const sock = await this._simpleSocket(timeoutMs);
    try {
      sock.write(msg);
      sock.setTimeout(timeoutMs);
      const data = await new Promise((resolve) => {
        let buf = Buffer.alloc(0);
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(buf); } };
        sock.on('data', (d) => {
          buf = Buffer.concat([buf, d]);
          // tur 12/p2: sınır aşımı = TV (veya 20060 portunu taklit eden LAN
          // saldırganı) 0x0a İÇERMEYEN veriyle buf'ı sınırsız dolduruyor. finish
          // yalnız 0x0a/end/error/timeout'ta çağlırdı; sürekli akışta idle timeout
          // her veride sıfırlanır + 0x0a yok → buf sınırsız büyür (bellek
          // tükenmesi) + her concat O(n) (karesel CPU). Tavan aşılınca kes + bitir.
          if (buf.length > SIMPLE_MAX_RESPONSE_BYTES) {
            try { sock.destroy(); } catch {}
            finish();
            return;
          }
          if (buf.includes(0x0a)) setTimeout(finish, 120); // allow second message (e.g. *SNPOWR)
        });
        sock.on('end', finish);
        sock.on('error', finish);
        sock.on('timeout', finish);
      });
      const msgs = parseSimple(data);
      if (!msgs.length) throw new BraviaError('TV boş yanıt döndürdü', { code: 'error' });
      return msgs;
    } finally {
      sock.destroy();
    }
  }

  _simpleCmd(fourcc, params = '') {
    return this.simpleRequest('C', fourcc, params).then((msgs) => {
      const a = simpleAnswer(msgs);
      if (/^F+$/.test(a.params)) throw new BraviaError('Simple IP control: komut reddedildi', { code: 'error' });
      // Extra notify in the same reply (e.g. power state after setPowerStatus)
      const n = msgs.find((m) => m.type === 'N');
      return { ok: true, answer: a, notify: n || null };
    });
  }

  async _simpleQuery(fourcc, timeoutMs = 3500) {
    const msgs = await this.simpleRequest('E', fourcc, '#'.repeat(16), timeoutMs);
    const a = simpleAnswer(msgs);
    return a;
  }

  /* ---------------- Persistent notify socket ---------------------- */

  openNotify() {
    if (this.mode !== 'simple' || this._disposed) return;
    if (this._notifySock && !this._notifySock.destroyed) return;
    if (this._notifyTimer) return; // already retrying
    const connect = () => {
      let sock = null;
      try {
        sock = net.connect({ host: this.ip, port: this.simplePort, family: 4 });
      } catch (e) { this._scheduleNotifyRetry(); return; }
      this._notifySock = sock;
      sock.setKeepAlive(true, 10000);
      sock.setTimeout(0);
      let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 24) {
          const head = buf.slice(0, 24);
          if (head[0] === 0x2a && head[1] === 0x53 && head[23] === 0x0a) {
            for (const m of parseSimple(head)) this._onNotify(m);
            buf = buf.slice(24);
          } else {
            const i = buf.indexOf(0x2a, 1);
            if (i < 0) buf = Buffer.alloc(0); else buf = buf.slice(i);
            break;
          }
        }
      });
      sock.on('close', () => { this._notifySock = null; this._scheduleNotifyRetry(); });
      sock.on('error', () => { try { sock.destroy(); } catch {} });
    };
    connect();
  }

  _scheduleNotifyRetry() {
    if (this._disposed || this._notifyTimer) return;
    this._notifyTimer = setTimeout(() => {
      this._notifyTimer = null;
      if (!this._disposed && !this._notifySock) this.openNotify();
    }, 5000);
  }

  _onNotify(m) {
    if (m.type !== 'N') return;
    const last = m.params.length ? m.params[m.params.length - 1] : '';
    if (m.fourcc === 'POWR') this.emit('notify', { kind: 'power', on: last === '1' });
    else if (m.fourcc === 'VOLU') { const v = parseInt(m.params, 10); if (!Number.isNaN(v)) this.emit('notify', { kind: 'volume', volume: v }); }
    else if (m.fourcc === 'AMUT') this.emit('notify', { kind: 'mute', on: last === '1' });
    else if (m.fourcc === 'INPT') {
      const type = parseInt(m.params[7], 10);
      const port = parseInt(m.params.slice(12), 10);
      this.emit('notify', { kind: 'input', type, port });
    } else if (m.fourcc === 'PMUT') this.emit('notify', { kind: 'picmute', on: last === '1' });
  }

  /* --------------------------- Detect ----------------------------- */

  /**
   * Detect which interfaces this TV supports.
   * @returns {{mode:'rest'|'simple', needsPsk:boolean, power?:boolean}}
   */
  static async detect(ip, opts = {}) {
    const b = new Bravia(ip, opts);
    const t = opts.timeoutMs || 1800;
    // REST API ve Simple IP control aynı anda probe edilir; REST önceliklidir.
    const [r, s] = await Promise.all([
      (async () => {
        try {
          const result = await b.rest('system', 'getPowerStatus', [], '1.0', t);
          const power = result && result[0] ? result[0].status === 'active' : null;
          // Sony, okumaları (getPowerStatus) PSK'siz açar ama yazma yetkisi PSK ister.
          // Zararsız idempotent yazma: güncel güç durumunu aynı değeriyle geri gönder → durum değişmez.
          let needsPsk = false;
          if (power !== null) {
            try {
              await b.rest('system', 'setPowerStatus', [{ status: power }], '1.0', t);
            } catch (err) {
              if (err instanceof BraviaError && (err.code === 'auth' || err.needsPsk)) needsPsk = true;
            }
          }
          return { mode: 'rest', needsPsk, power };
        } catch (err) {
          if (err instanceof BraviaError && err.needsPsk) return { mode: 'rest', needsPsk: true };
          return null;
        }
      })(),
      (async () => {
        try {
          const a = await b._simpleQuery('POWR', t);
          return { mode: 'simple', needsPsk: false, power: a.params[a.params.length - 1] === '1' };
        } catch {
          return null;
        }
      })()
    ]);
    if (r) return r;
    if (s) return s;
    throw new BraviaError('TV bulunamadı veya IP control kapalı', { code: 'offline' });
  }

  /** Full read-only state probe. */
  async getState() {
    if (!this.mode) {
      const d = await Bravia.detect(this.ip, { psk: this.psk, port: this.port, simplePort: this.simplePort });
      this.mode = d.mode;
    }
    const state = { ip: this.ip, mode: this.mode, online: true };
    if (this.mode === 'rest') {
      const [power, vol, inputs, content, info] = await Promise.allSettled([
        this.rest('system', 'getPowerStatus'),
        this.rest('audio', 'getVolumeInformation'),
        this.rest('avContent', 'getCurrentExternalInputsStatus', [], '1.1')
          .catch(() => this.rest('avContent', 'getCurrentExternalInputsStatus', [], '1.0')),
        this.rest('avContent', 'getPlayingContentInfo'),
        this.rest('system', 'getSystemInformation')
      ]);
      // TV yanıtı GÜVENİLMESIZ — `result` dizi olmak ZORUNDA değil (bozuk firmware
      // veya sahte/impersone cihaz dizi-olmayan result döndürerek getState'i
      // düşürebilir: `.find`/`.every` TypeError → TV yanlışlıkla "offline" görünür.
      // Canlı doğrulandı (sahte TV). Her erişimden önce Array.isArray ile doğrula.
      if (power.status === 'fulfilled' && Array.isArray(power.value) && power.value[0]) state.power = power.value[0].status === 'active';
      if (vol.status === 'fulfilled' && Array.isArray(vol.value)) {
        const sp = vol.value.find((x) => x && x.target === 'speaker') || vol.value[0];
        if (sp && typeof sp === 'object') { state.volume = sp.volume; state.mute = !!sp.mute; state.maxVolume = sp.maxVolume; }
      }
      if (inputs.status === 'fulfilled' && Array.isArray(inputs.value)) {
        const v = inputs.value;
        if (Array.isArray(v[0])) state.inputs = v[0];                    // Sony: result = [[inputs…]]
        else if (v.every((x) => x && x.uri)) state.inputs = v;          // Bazı firmware'ler: result = [inputs…]
        else if (v[0] && v[0].uri) state.inputs = [v[0]];
      }
      if (content.status === 'fulfilled' && Array.isArray(content.value) && content.value[0]) state.content = content.value[0];
      if (info.status === 'fulfilled' && Array.isArray(info.value) && info.value[0]) {
        const i = info.value[0];
        // Firmware'ler farklı anahtarlar döndürür: bu ağdaki KD-55X8505C → model/name/product,
        // yeni nesil → productName/deviceName. İkilerini de destekle.
        state.model = [i.model || i.productName, i.name || i.deviceName].filter(Boolean).join(' ');
        // Kimlik alanlari — Faz 2.5 (otomatik yeniden kesif) ayni TV'yi
        // IP degisiminden taniyabilmek icin bunlari karsilastirir.
        // PSK tek basina yetmez: PSK'siz kurulan TV'lerde HER Bravia
        // "needsPsk:false" doner, dolayisiyla kimlik ayirt edilemez.
        if (i.macAddr) state.macAddr = String(i.macAddr);
        if (i.serial) state.serial = String(i.serial);
      }
      // If the core probes all failed (e.g. bad PSK), surface the real error.
      if (!('power' in state) && !('volume' in state)) {
        const first = [power, vol, inputs, content, info].find((r) => r.status === 'rejected');
        if (first) {
          const e = first.reason || new BraviaError('REST API yanıt vermedi', {});
          if (e.needsPsk) e.message = 'PSK gerekli veya hatalı – TV ayarındaki 4 haneli anahtarı girin';
          throw e;
        }
      }
    } else {
      const [p, v, m, inp] = await Promise.allSettled([
        this._simpleQuery('POWR'),
        this._simpleQuery('VOLU'),
        this._simpleQuery('AMUT'),
        this._simpleQuery('INPT')
      ]);
      if (p.value) state.power = p.value.params[p.value.params.length - 1] === '1';
      if (v.value) { const n = parseInt(v.value.params, 10); if (!Number.isNaN(n)) state.volume = n; }
      if (m.value) state.mute = m.value.params[m.value.params.length - 1] === '1';
      if (inp.value) {
        const type = parseInt(inp.value.params[7], 10);
        const port = parseInt(inp.value.params.slice(12), 10);
        const names = { 1: 'hdmi', 3: 'composite', 4: 'component', 5: 'widi' };
        state.input = { type, port, name: (names[type] || 'input') + (port ? ` ${port}` : '') };
      }
    }
    return state;
  }

  /* ----------------------- Semantic actions ----------------------- */

  async power(on) {
    if (this.mode === 'rest') {
      const r = await this.rest('system', 'setPowerStatus', [{ status: !!on }]);
      return r;
    }
    const r = await this._simpleCmd('POWR', String(on ? '1' : '0').padStart(16, '0'));
    if (r.notify) this._onNotify(r.notify);
    return null;
  }

  async volume(set) {
    if (this.mode === 'rest') {
      let vol = String(set);
      if (set === 'up') vol = '+1';
      else if (set === 'down') vol = '-1';
      return this.rest('audio', 'setAudioVolume', [{ target: 'speaker', volume: vol }]);
    }
    if (set === 'up' || set === 'down') {
      const a = await this._simpleQuery('VOLU');
      const cur = parseInt(a.params, 10) || 0;
      const next = Math.max(0, Math.min(100, cur + (set === 'up' ? 1 : -1)));
      return this._simpleCmd('VOLU', String(next).padStart(16, '0'));
    }
    return this._simpleCmd('VOLU', String(set).padStart(16, '0'));
  }

  async mute(on) {
    if (this.mode === 'rest') return this.rest('audio', 'setAudioMute', [{ status: !!on }]);
    const r = await this._simpleCmd('AMUT', String(on ? '1' : '0').padStart(16, '0'));
    if (r.notify) this._onNotify(r.notify);
    return null;
  }

  async input(type, port) {
    port = parseInt(port, 10) || 1;
    if (this.mode === 'rest') {
      const scheme = { hdmi: 'hdmi', component: 'component', composite: 'component', av: 'component', widi: 'widi', mirroring: 'widi' }[type] || 'hdmi';
      return this.rest('avContent', 'setPlayContent', [{ uri: `extInput:${scheme}?port=${port}` }]);
    }
    const t = INPUT_TYPES[type];
    if (!t) throw new BraviaError(`Simple IP control desteklemiyor: ${type}`, { code: 'unsupported' });
    // 16 bytes: 7x'0' + type + 4x'0' + 4-digit port (HDMI=1, Composite=3, Component=4, Wid=5)
    const params = '0'.repeat(7) + t + '0'.repeat(4) + String(port).padStart(4, '0');
    const r = await this._simpleCmd('INPT', params);
    if (r.notify) this._onNotify(r.notify);
    return null;
  }

  async scene(value) {
    if (this.mode === 'rest') return this.rest('videoScreen', 'setSceneSetting', [{ value }]);
    const params = String(value).slice(0, 16).padEnd(16, '#');
    return this._simpleCmd('SCEN', params);
  }

  async apps() {
    if (this.mode !== 'rest') return null;
    const r = await this.rest('appControl', 'getApplicationList');
    if (!Array.isArray(r) || !r.length) return [];
    if (Array.isArray(r[0])) return r[0];                        // Sony: result = [[apps…]]
    if (r.every((x) => x && x.uri)) return r;                    // Bazı firmware'ler: result = [apps…]
    return r[0] ? [r[0]] : [];
  }

  async launchApp(uri) {
    if (this.mode !== 'rest') throw new BraviaError('Bu TV uygulama başlatmayı desteklemiyor (Simple IP control)', { code: 'unsupported' });
    return this.rest('appControl', 'setActiveApp', [{ uri }]);
  }

  /** Kumandadaki "INPUT" tuşu (IRCC / Simple IRCC) — giriş seçmekten farklıdır. */
  async inputKey() {
    if (this.mode === 'simple') {
      if (SIMPLE_IR.input == null) throw new BraviaError('Bu TV "input" tuşunu desteklemiyor', { code: 'unsupported' });
      return this._simpleCmd('IRCC', '0'.repeat(15) + SIMPLE_IR.input);
    }
    return this.ircc('input');
  }

  /**
   * Execute a semantic action. `action` is one of the keys in ACTIONS
   * (see below); `params` is action-specific.
   */
  async execute(action, params = {}) {
    switch (action) {
      case 'power': return this.power(params.on !== false);
      case 'powerOff': return this.power(false);
      case 'volup': return this.volume('up');
      case 'voldown': return this.volume('down');
      case 'volume': return this.volume(params.value);
      case 'mute': return this.mute(params.on !== false);
      case 'unmute': return this.mute(false);
      case 'inputKey': return this.inputKey();
      case 'input':
        // params yoksa bu kumandadaki INPUT tuşu demektir; varsa giriş seçimi
        if (!params || (!params.type && !params.port)) return this.inputKey();
        return this.input(params.type || 'hdmi', params.port || 1);
      case 'hdmi1': return this.input('hdmi', 1);
      case 'hdmi2': return this.input('hdmi', 2);
      case 'hdmi3': return this.input('hdmi', 3);
      case 'hdmi4': return this.input('hdmi', 4);
      case 'composite': return this.input('composite', 1);
      case 'component': return this.input('component', 1);
      case 'widi': return this.input('widi', 1);
      case 'app':
        if (!params.uri) throw new BraviaError('Uygulama URI gerekli', { code: 'error' });
        return this.launchApp(params.uri);
      case 'scene': return this.scene(params.value || 'auto');
      case 'ircc': return this.ircc(params.name);
      case 'raw-ircc': return this.ircc(params.code);
      default:
        // Own-property kontrol şart: `IRCC[action]` düz nesnede Object.prototype
        // üyelerini de truthy döndürür (action="toString" → kalıt fonksiyon),
        // böylece aşağıdaki "Bilinmeyen aksiyon" throw'u atlanır ve TV'ye çöp
        // IRCC kodu giderdi. Yalnızca GERÇEK IRCC anahtarları içeri girsin.
        if (Object.hasOwn(IRCC, action)) {
          if (this.mode === 'simple' && SIMPLE_IR[action] != null) {
            const p = '0'.repeat(15) + SIMPLE_IR[action];
            return this._simpleCmd('IRCC', p);
          }
          if (this.mode === 'simple') {
            // Not in the simple set: try the closest equivalent
            if (action === 'chup' || action === 'chdown' || action === 'subtitle' || action === 'dot')
              return this._simpleCmd('IRCC', '0'.repeat(15) + SIMPLE_IR[action]);
            throw new BraviaError(`Bu TV "${action}" komutunu desteklemiyor`, { code: 'unsupported' });
          }
          return this.ircc(action);
        }
        throw new BraviaError(`Bilinmeyen aksiyon: ${action}`, { code: 'unsupported' });
    }
  }
}

/** All semantic actions, with Turkish labels (used by the UI). */
const ACTIONS = [
  { key: 'power', label: 'Aç / Kapat' },
  { key: 'powerOff', label: 'Kapat (Sleep)' },
  { key: 'volup', label: 'Ses +' },
  { key: 'voldown', label: 'Ses −' },
  { key: 'volume', label: 'Sesi Ayarla', needs: 'value' },
  { key: 'mute', label: 'Sessize Al' },
  { key: 'unmute', label: 'Sesi Aç' },
  { key: 'chup', label: 'Kanal +' },
  { key: 'chdown', label: 'Kanal −' },
  { key: 'home', label: 'Ana Menü' },
  { key: 'back', label: 'Geri' },
  { key: 'options', label: 'Options' },
  { key: 'ok', label: 'OK / Onay' },
  { key: 'up', label: 'Yukarı' },
  { key: 'down', label: 'Aşağı' },
  { key: 'left', label: 'Sol' },
  { key: 'right', label: 'Sağ' },
  { key: 'num0', label: '0' }, { key: 'num1', label: '1' }, { key: 'num2', label: '2' },
  { key: 'num3', label: '3' }, { key: 'num4', label: '4' }, { key: 'num5', label: '5' },
  { key: 'num6', label: '6' }, { key: 'num7', label: '7' }, { key: 'num8', label: '8' },
  { key: 'num9', label: '9' }, { key: 'dot', label: 'Nokta' },
  { key: 'play', label: 'Oynat' }, { key: 'pause', label: 'Duraklat' }, { key: 'stop', label: 'Durdur' },
  { key: 'prev', label: 'Önceki' }, { key: 'next', label: 'Sonraki' },
  { key: 'rewind', label: 'Geri Sar' }, { key: 'forward', label: 'İleri Sar' },
  { key: 'red', label: 'Kırmızı' }, { key: 'green', label: 'Yeşil' },
  { key: 'yellow', label: 'Sarı' }, { key: 'blue', label: 'Mavi' },
  { key: 'input', label: 'Giriş Seç', needs: 'type,port' },
  { key: 'hdmi1', label: 'HDMI 1' }, { key: 'hdmi2', label: 'HDMI 2' },
  { key: 'hdmi3', label: 'HDMI 3' }, { key: 'hdmi4', label: 'HDMI 4' },
  { key: 'audio', label: 'Audio' }, { key: 'display', label: 'Display' },
  { key: 'subtitle', label: 'Altyazı' }, { key: 'picoff', label: 'Görsel Off' },
  { key: 'wide', label: 'Wide' }, { key: 'jump', label: 'Jump' },
  { key: 'syncmenu', label: 'Sync Menü' }, { key: 'picturemode', label: 'Görsel Modu' },
  { key: 'video2', label: 'Video 2' }, { key: 'demo', label: 'Demo' },
  { key: 'actionmenu', label: 'Action Menü' }, { key: 'help', label: 'Yardım' },
  { key: 'androidmenu', label: 'Android Menü' }, { key: 'inputKey', label: 'INPUT Tuşu' },
  { key: 'app', label: 'Uygulama Aç', needs: 'uri' },
  { key: 'scene', label: 'Sahne (auto/general)', needs: 'value' },
  { key: 'ircc', label: 'IRCC Kodu (raw)', needs: 'name' }
];

module.exports = { Bravia, BraviaError, IRCC, SIMPLE_IR, ACTIONS };
