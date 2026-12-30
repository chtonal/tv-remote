'use strict';
/**
 * Kimlik DoS regresyonu (commit öncesi denetim — 5. tur).
 *
 * Neden: canlı denetimde bir açığı DOĞRULADIK — PIN açıkken `checkAuth` içindeki
 * `decodeURIComponent(pin.slice(4))` bozuk percent-encoding'de (ör. `pin=%zz`)
 * URIError fırlatıyor. `onRequest` senkron ve `uncaughtException` handler yok,
 * dolayısıyla TEK bir bozuk cookie isteği tüm sunucuyu öldürüyordu:
 *   stack: Server.onRequest → HTTPParser.parserOnHeadersComplete → exit 1.
 *
 * Düzeltme (iki katman):
 *   1) Kök neden: decodeURIComponent try/catch → bozuk encoding zarif 401.
 *   2) Safety-net: onRequest try/catch → gelecek senkron hatalar 500, çökme yok.
 *
 * Bu test sunucuyu PIN ile spawn eder, bozuk cookie vektorlerini fırlatır ve
 * sürecin HAYATTA kaldığını + geçerli pin'in hâlâ çalıştığını doğrular.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');
const PIN = 'secret';
let proc = null, baseUrl = null, dataDir = null, exited = false;

function startServer() {
  return new Promise((resolve, reject) => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvremote-auth-'));
    fs.writeFileSync(path.join(dataDir, 'tvs.json'), '{"tvs":[],"nextId":1}');
    fs.writeFileSync(path.join(dataDir, 'macros.json'), '{"macros":[]}');
    proc = spawn(process.execPath, [SERVER], {
      env: { ...process.env, PORT: '0', TV_DATA_DIR: dataDir, TV_REDISCOVER: '0', TV_REMOTE_PIN: PIN },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; reject(new Error('sunucu 12sn içinde hazır olmadı:\n' + out)); }
    }, 12000);
    proc.stdout.on('data', (d) => {
      out += d;
      const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (m && !settled) { settled = true; clearTimeout(timer); baseUrl = 'http://127.0.0.1:' + m[1]; setTimeout(resolve, 150); }
    });
    proc.stderr.on('data', (d) => { out += d; });
    proc.on('exit', (code) => {
      exited = true;
      if (!settled) { settled = true; clearTimeout(timer); reject(new Error('sunucu erken çıktı (code ' + code + '):\n' + out)); }
    });
  });
}

function stopServer() {
  return new Promise((resolve) => {
    const cleanup = () => { try { if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} proc = null; baseUrl = null; dataDir = null; resolve(); };
    if (!proc || proc.exitCode !== null) return cleanup();
    const force = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 3000);
    proc.on('exit', () => { clearTimeout(force); cleanup(); });
    try { proc.kill('SIGTERM'); } catch {}
  });
}

async function hit(headers) {
  const r = await fetch(baseUrl + '/api/health', { headers });
  return { status: r.status };
}

before(async () => { await startServer(); });
after(async () => { await stopServer(); });

test('bozuk pin cookie vektorleri sunucuyu DÜŞÜRMEZ (401 + proces hayatta)', async () => {
  const vectors = ['%zz', '%', '%E0%A4', '%2', '%C0', 'a%', '%E0%'];
  for (const v of vectors) {
    const r = await hit({ Cookie: 'pin=' + v });
    assert.equal(exited, false, `pin=${v} gönderildikten sonra sunucu ÇÖKTİ`);
    assert.equal(r.status, 401, `pin=${v} → 401 beklenirken ${r.status}`);
  }
});

test('geçerli pin cookie hâlâ yetkilendirir (200)', async () => {
  const r = await hit({ Cookie: 'pin=' + PIN });
  assert.equal(exited, false, 'sunucu çökmüş');
  assert.equal(r.status, 200, `geçerli pin → 200 beklenirken ${r.status}`);
});

test('geçerli-ama-yanlış encoding pin reddedilir (401)', async () => {
  // sec%40ret → decode "sec@ret" ≠ "secret" → reddedilmeli (çökmemeli).
  const r = await hit({ Cookie: 'pin=sec%40ret' });
  assert.equal(exited, false);
  assert.equal(r.status, 401, `yanlış pin → 401 beklenirken ${r.status}`);
});

test('X-Pin header yolu bozuk/eksik değerlerde çökmez', async () => {
  for (const h of ['%zz', '', 'secret-ish']) {
    const r = await hit({ 'X-Pin': h });
    assert.equal(exited, false, `X-Pin=${h} sonrası çökme`);
    assert.equal(r.status, 401, `X-Pin=${h} → 401 beklenirken ${r.status}`);
  }
});

test('sunucu tüm saldırı vektörleri boyunca hayatta kaldı (sağlamlık)', async () => {
  // Yukarıdaki tüm bozuk-cookie/X-Pin saldırılarından sonra proces ayakta
  // olmalı. (PIN kapalı sunucuda checkAuth !PIN'de erken döner; çökme yüzeyi
  // orada yok — bu test PIN-AÇIK yolun sağlamlığını kapatır.)
  assert.equal(exited, false, 'sunucu tüm vektörler sonrası çökmüş olmalı');
  const r = await hit({ Cookie: 'pin=' + PIN });
  assert.equal(r.status, 200, 'son kontrolde geçerli pin hâlâ çalışıyor olmalı');
});