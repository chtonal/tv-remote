'use strict';
/**
 * Path-traversal regresyonu (tur 16).
 *
 * Statik sunum iki katmanlı: (1) BİRİNCİL — STATIC_FILES allowlist (9 güvenli
 * yol); (2) defense-in-depth — path.normalize + startsWith(PUBLIC_DIR+path.sep).
 * CANLI PROB: tüm traversal denemeleri (/../, encoded, %2e, ....//) 404, sıçrata
 * yok; allowlisted dosyalar 200. Bu test allowlist'i + containment'ı korur.
 *
 * Not: fetch path'i normalize ettiği için HAM path götüren http.request kullanılır.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');
let proc = null, port = null, dataDir = null;

function startServer() {
  return new Promise((resolve, reject) => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvremote-pt-'));
    fs.writeFileSync(path.join(dataDir, 'tvs.json'), '{"tvs":[{"id":1,"name":"Test TV","ip":"203.0.113.7"}],"nextId":2}');
    proc = spawn(process.execPath, [SERVER], {
      env: { ...process.env, PORT: '0', TV_DATA_DIR: dataDir, TV_REDISCOVER: '0', TV_REMOTE_PIN: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = ''; let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error('hazır olmadı:\n' + out)); } }, 12000);
    proc.stdout.on('data', (d) => {
      out += d;
      const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (m && !settled) { settled = true; clearTimeout(timer); port = +m[1]; setTimeout(resolve, 150); }
    });
    proc.stderr.on('data', (d) => { out += d; });
    proc.on('exit', (code) => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error('erken çıktı ' + code + ':\n' + out)); } });
  });
}
function stopServer() {
  return new Promise((resolve) => {
    const cleanup = () => { try { if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} proc = null; port = null; dataDir = null; resolve(); };
    if (!proc || proc.exitCode !== null) return cleanup();
    const force = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 3000);
    proc.on('exit', () => { clearTimeout(force); cleanup(); });
    try { proc.kill('SIGTERM'); } catch {}
  });
}
// HAM path gönder (fetch normalize eder; http.request request-target'i verbatim yollar).
function rawGet(pathname) {
  return new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port, path: pathname, method: 'GET' }, (res) => {
      let body = ''; res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    r.on('error', () => resolve({ status: 0, body: '' }));
    r.end();
  });
}

before(async () => { await startServer(); });
after(async () => { await stopServer(); });

test('allowlisted dosyalar 200 döner', async () => {
  for (const p of ['/', '/app.js', '/style.css', '/icon.svg', '/manifest.json']) {
    const r = await rawGet(p);
    assert.equal(r.status, 200, `${p} → 200 beklenirken ${r.status}`);
  }
});

test('path-traversal denemeleri bloke (200 değil, hassas veri sızmaz)', async () => {
  const attacks = [
    '/../../etc/passwd', '/../../../etc/passwd', '/..%2f..%2fetc%2fpasswd',
    '/%2e%2e/%2e%2e/etc/passwd', '/app.js/../../etc/passwd', '/....//....//etc/passwd',
    '/../server.js', '/../../etc/shadow', '/../data/tvs.json',
  ];
  for (const a of attacks) {
    const r = await rawGet(a);
    assert.notEqual(r.status, 200, `Traversal başarılı! ${a} → 200 döndü`);
    assert.ok(r.status === 403 || r.status === 404, `${a} → 403/404 beklenirken ${r.status}`);
    assert.ok(!/root:.*:0:0:|Test TV|"tvs"|203\.0\.113\.7/.test(r.body), `${a} → body'de hassas veri sızdı`);
  }
});

test('allowlist dışı yol 404 döner', async () => {
  for (const p of ['/nonexistent.js', '/secret.txt', '/foo/bar', '/lib/bravia.js']) {
    const r = await rawGet(p);
    assert.equal(r.status, 404, `${p} → 404 beklenirken ${r.status}`);
  }
});