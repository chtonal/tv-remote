'use strict';
/**
 * Listener/interval/socket leak regresyonu (tur 17).
 *
 * KOD İNCELEMESİ (lifecycle sağlam): shutdown SSE'yi end+clear eder, conn'i
 * dispose eder, server.close+2sn backstop; b.on('notify') if(!b) İÇİNDE (örnek
 * başına 1); req.on_* istek-ömrü (GC); interval'ler unref/self-clearing; mDNS
 * stop() timer+interval+socket temizler; clientIp=remoteAddress (spoof yok);
 * loginAttempts gerçek-IP sınırlı. Bu test iki dışsal gözlemlenebilir değişmezi
 * kilitler: (1) graceful shutdown askıda kalmaz, (2) SSE havuzu disconnect'te
 * slot açar (birikme yok).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');

function spawnServer(extraEnv = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvremote-ll-'));
  fs.writeFileSync(path.join(dataDir, 'tvs.json'), '{"tvs":[],"nextId":1}');
  const proc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: '0', TV_DATA_DIR: dataDir, TV_REDISCOVER: '0', TV_REMOTE_PIN: '', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('hazır olmadı:\n' + out)), 12000);
    proc.stdout.on('data', (d) => {
      out += d;
      const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (m) { clearTimeout(timer); resolve({ proc, port: +m[1], dataDir }); }
    });
    proc.stderr.on('data', (d) => { out += d; });
    proc.on('exit', (c) => { clearTimeout(timer); reject(new Error('erken çıktı ' + c + ':\n' + out)); });
  });
}
function openSse(port) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/events', method: 'GET', headers: { Accept: 'text/event-stream' } }, (res) => {
      resolve({ req, status: res.statusCode });
      res.on('data', () => {});   // stream'i tüket (backpressure/destroy için)
    });
    req.on('error', () => resolve({ req, status: 0 }));
    req.end();
  });
}
function cleanup(proc, dataDir, sockets) {
  for (const s of sockets) { try { s.destroy(); } catch {} }
  try { proc.kill('SIGTERM'); } catch {}
  setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} }, 300);
}

test('graceful shutdown: aktif SSE ile SIGTERM → backstop içinde temiz exit', async () => {
  const { proc, port, dataDir } = await spawnServer();
  const sse = await openSse(port);
  assert.equal(sse.status, 200, 'SSE açılmalı');
  const t0 = Date.now();
  const exited = new Promise((resolve) => proc.on('exit', () => resolve(Date.now() - t0)));
  proc.kill('SIGTERM');
  const ms = await exited;
  assert.ok(ms < 4000, `shutdown 4sn'yi aşmamalı (backstop 2sn), gelen ${ms}ms`);
  try { sse.req.destroy(); } catch {}
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
});

test('SSE havuz: disconnect slot açar (istemci birikmez)', async () => {
  const { proc, port, dataDir } = await spawnServer({ TV_SSE_MAX_CLIENTS: '2' });
  const a = await openSse(port);
  const b = await openSse(port);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const c = await openSse(port);            // max dolu → 503
  assert.equal(c.status, 503, 'max dolunca 503 dönmeli');
  try { c.req.destroy(); } catch {}
  a.req.destroy();                           // bir istemci kopar → sunucu 'close' işler
  await new Promise((r) => setTimeout(r, 500));
  const d = await openSse(port);             // slot açıldıysa 200
  assert.equal(d.status, 200, `disconnect sonra yeni bağlantı 200 olmalı (slot açıldı), gelen ${d.status}`);
  cleanup(proc, dataDir, [a.req, b.req, d.req]);
  await new Promise((r) => proc.on('exit', r));
});