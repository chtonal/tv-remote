'use strict';
/**
 * Makro motoru giriş doğrulama regresyonu (tur 14).
 *
 * Neden: POST /api/macros steps İÇERİĞİNİ doğrulamıyordu — [null, 42, "x"] gibi
 * bozuk adımlar kaydedilip çalıştırılınca belirsiz 502'ye yol açıyordu; delayMs
 * sınırsızdı (dev değer makroyi/HTTP isteğını günlerce kilitler). Düzeltme:
 * validateMacroSteps (adım nesne + action metin + delayMs 0–60000) + runMacro clamp.
 *
 * KRİTİK uyumluluk: frontend params'ı JSON.parse ile sayı/dizi/string de
 * gönderir (app.js:400) ve action select varsayılan 'volup'tır (app.js:375).
 * Bu test geçerli frontend biçimini (params:number dahil) KABUL eder.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');
let proc = null, baseUrl = null, dataDir = null;

function startServer() {
  return new Promise((resolve, reject) => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvremote-macro-'));
    fs.writeFileSync(path.join(dataDir, 'tvs.json'), '{"tvs":[],"nextId":1}');
    fs.writeFileSync(path.join(dataDir, 'macros.json'), '{"macros":[],"nextId":1}');
    proc = spawn(process.execPath, [SERVER], {
      env: { ...process.env, PORT: '0', TV_DATA_DIR: dataDir, TV_REDISCOVER: '0', TV_REMOTE_PIN: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = ''; let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error('sunucu hazır olmadı:\n' + out)); } }, 12000);
    proc.stdout.on('data', (d) => {
      out += d;
      const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (m && !settled) { settled = true; clearTimeout(timer); baseUrl = 'http://127.0.0.1:' + m[1]; setTimeout(resolve, 150); }
    });
    proc.stderr.on('data', (d) => { out += d; });
    proc.on('exit', (code) => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error('sunucu erken çıktı (code ' + code + '):\n' + out)); } });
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
async function postMacro(steps, name = 't') {
  const res = await fetch(baseUrl + '/api/macros', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, steps }),
  });
  let txt = ''; try { txt = await res.text(); } catch {}
  return { code: res.status, txt };
}

before(async () => { await startServer(); });
after(async () => { await stopServer(); });

test('geçerli frontend biçimi KABUL edilir (params:number/dizi/string dahil)', async () => {
  // app.js:397-409 — action dizi, delayMs sayı, params JSON.parse ile HER tip olabilir.
  const steps = [
    { action: 'volup', delayMs: 0 },
    { action: 'volume', delayMs: 2500, params: { value: '50' } },  // shorthand nesne
    { action: 'volup', delayMs: 300, params: 2500 },                 // JSON.parse → sayı
    { action: 'app', delayMs: 0, params: ['a', 'b'] },               // JSON.parse → dizi
    { action: 'home', delayMs: 1200 },
  ];
  const r = await postMacro(steps);
  assert.equal(r.code, 200, `geçerli frontend makrosu 200 olmalı, gelen ${r.code}: ${r.txt.slice(0, 80)}`);
});

test('bozuk adım biçimleri 400 ile reddedilir', async () => {
  const bad = [
    ['null adım', [null]],
    ['sayı adım', [42]],
    ['dizi adım', [['power']]],
    ['action eksik', [{ delayMs: 0 }]],
    ['action boş', [{ action: '   ', delayMs: 0 }]],
    ['action sayı', [{ action: 123 }]],
  ];
  for (const [label, steps] of bad) {
    const r = await postMacro(steps);
    assert.equal(r.code, 400, `${label} → 400 beklenirken ${r.code}: ${r.txt.slice(0, 60)}`);
  }
});

test('sınırsız/negatif delayMs 400 ile reddedilir (kilitlenme önlemi)', async () => {
  const bad = [
    ['dev delayMs', [{ action: 'power', delayMs: 999999999 }]],
    ['negatif delayMs', [{ action: 'power', delayMs: -5 }]],
    ['delayMs string', [{ action: 'power', delayMs: 'fast' }]],
  ];
  // not: kesirli delayMs (ör. 1.5) GEÇERLİ — setTimeout kaldırır, zararsız.
  for (const [label, steps] of bad) {
    const r = await postMacro(steps);
    assert.equal(r.code, 400, `${label} → 400 beklenirken ${r.code}`);
  }
  // geçerli sınır değer kabul edilmeli
  const okr = await postMacro([{ action: 'power', delayMs: 60000 }]);
  assert.equal(okr.code, 200, `60000 ms sınırda geçerli olmalı, gelen ${okr.code}`);
});

test('32 adımdan fazla 400 ile reddedilir', async () => {
  const steps = Array.from({ length: 33 }, () => ({ action: 'ok', delayMs: 0 }));
  const r = await postMacro(steps);
  assert.equal(r.code, 400, `33 adım → 400 beklenirken ${r.code}`);
});