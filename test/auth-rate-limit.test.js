'use strict';
/**
 * auth-session / rate-limit bypass regresyonu (tur 11 / pass 2).
 *
 * Sorun: PIN rate-limit'i (loginAttempts) YALNIZCA /api/login'deydi (handleLogin).
 * PIN ayrıca HER uca X-Pin header / pin cookie ile gönderilebiliyor; authGate →
 * checkAuth orada rate-limit'LEMİYORDU. Yani saldırgan yanlış X-Pin'i /api/health
 * (veya herhangi bir uca) göndererek /api/login'in 8-deneme kilidini BYPASS edip
 * sınırsız PIN denemesi yapabiliyordu (canlı: 100'lerce yanlış X-Pin → hep 401).
 *
 * Düzeltme: authGate artık yanlış-credential'i (hadCredential && !ok) PAYLAŞILAN
 * loginAttempts sayacına işliyor → 8 yanlış deneme (HER uçtan) → 429 kilit.
 * Credential OLMAYAN istekler (sayfa yüklemesi/probe) cezalandırılmaz; geçerli
 * kimlik kilidi açar + sayacı sıfırlar.
 *
 * Bu test kendi PIN'li sunucusunu spawn eder (izole loginAttempts durumu).
 * Break-test: authGate'deki `if (auth.hadCredential)` bloğunu kapat → 9. yanlış
 * 401 döner (429 değil) → test 1 FAIL.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');
const PIN = 'rate-secret';
let proc = null, baseUrl = null, dataDir = null;

function startServer() {
  return new Promise((resolve, reject) => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvremote-rate-'));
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
      const m = /https?:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (m && !settled) { settled = true; clearTimeout(timer); baseUrl = 'http://127.0.0.1:' + m[1]; setTimeout(resolve, 150); }
    });
    proc.stderr.on('data', (d) => { out += d; });
    proc.on('exit', (code) => {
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

test('rate-limit bypass KAPALI: yanlış X-Pin her uçta sayılır → 8 sonra 429', async () => {
  const wrong = { 'X-Pin': 'definitely-wrong' };
  // İlk 8 yanlış → 401 (sayaç 1..8; 8.'de kilit başlar ama o isteğin cevabı hâlâ 401).
  for (let i = 1; i <= 8; i++) {
    const r = await hit(wrong);
    assert.equal(r.status, 401, `yanlış X-Pin deneme ${i} → 401 beklenirken ${r.status}`);
  }
  // 9. yanlış → 429 (kilit aktif). ÖNCESİ (bypass): sınırsız 401 dönerdi.
  const blocked = await hit(wrong);
  assert.equal(blocked.status, 429, `9. yanlış deneme 429 (kilit) olmalı, gelen ${blocked.status}`);
});

test('geçerli kimlik kilidi açar + yetkilendirir (200)', async () => {
  const ok = await hit({ 'X-Pin': PIN });
  assert.equal(ok.status, 200, `doğru X-Pin 200 olmalı, gelen ${ok.status}`);
});

test('kilit açıldıktan sonra yanlış → 401 (sayaç sıfırlandı)', async () => {
  const r = await hit({ 'X-Pin': 'wrong-again' });
  assert.equal(r.status, 401, `doğru kimlik sonrası yanlış → 401, gelen ${r.status}`);
});

test('credential OLMAYAN istek cezalandırılmaz (probe 401, kilitlenmez)', async () => {
  // Cookie/X-Pin YOK → hadCredential=false → sayaç artmaz. 12 ardışık probe
  // (8'i aşsa bile) kilitlenMEMELİ → hepsi 401. (Yanlış-credential sayılmaz.)
  for (let i = 0; i < 12; i++) {
    const r = await hit({});
    assert.equal(r.status, 401, `credential-sız probe ${i} → 401 (kilitlenmemeli), gelen ${r.status}`);
  }
});

test('yanlış pin COOKIE de rate-limit\'e sayılır (paylaşılan sayaç, X-Pin\'den bağımsız)', async () => {
  // Deterministik: önce doğru cookie ile sayacı sıfırla (fails=0), sonra 9 yanlış
  // cookie → 8'i kilidi açar (fails 1..8 → 401), 9.'si 429. Önceki test durumundan
  // bağımsız. Cookie yolu da aynı evaluateAuth/authGate rate-limit'ini kullanır.
  const reset = await hit({ Cookie: 'pin=' + PIN });
  assert.equal(reset.status, 200, `temizleme doğru cookie 200 olmalı, gelen ${reset.status}`);
  const wrongCookie = { Cookie: 'pin=wrong-cookie-pin' };
  let last = null;
  for (let i = 0; i < 9; i++) last = await hit(wrongCookie);
  assert.equal(last.status, 429, `9. yanlış cookie 429 olmalı, gelen ${last.status}`);
  const ok = await hit({ Cookie: 'pin=' + PIN });
  assert.equal(ok.status, 200, `doğru cookie 200 olmalı, gelen ${ok.status}`);
});