'use strict';
/**
 * SSE kaynak tükenmesi regresyonu (tur 12: resource-exhaustion).
 *
 * Neden: tur 12'de üç zayıflık bulundu/düzeltildi:
 *   1) SSE backpressure yoktu — okumayan istemcinin socket buffer'ı sınırsız
 *      büyürdü (memory leak). → `writableLength` eşiği + `dropSseClient`.
 *   2) SSE bağlantı sınırı yoktu — fd/bellek spam. → `SSE_MAX_CLIENTS` (503).
 *   3) Server timeout'ları explicit değildi — slowloris/slow-body. →
 *      `requestTimeout`/`headersTimeout`/`keepAliveTimeout`.
 *
 * Bu test iki şeyi deterministik doğrular (TV_SSE_MAX_CLIENTS=3 ile):
 *   - normal SSE akışı çalışır (retry satırı akar),
 *   - sınır aşılınca 503 döner (kopya/spam bağlantı engellenir).
 * Backpressure drop ve timeout'lar dışarıdan deterministik test edilemediği
 * için kod incelemesi + canlı prob ile doğrulandı (AUDIT.md §6).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');
let proc = null, baseUrl = null, dataDir = null;

function startServer() {
  return new Promise((resolve, reject) => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvremote-sse-'));
    fs.writeFileSync(path.join(dataDir, 'tvs.json'), '{"tvs":[],"nextId":1}');
    fs.writeFileSync(path.join(dataDir, 'macros.json'), '{"macros":[]}');
    proc = spawn(process.execPath, [SERVER], {
      env: { ...process.env, PORT: '0', TV_DATA_DIR: dataDir, TV_REDISCOVER: '0', TV_REMOTE_PIN: '', TV_SSE_MAX_CLIENTS: '3' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let settled = false;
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

/* SSE bağlantısı aç. 200 ise AÇIK tut (sseClients'ta kalsın), 503 ise gövdeyi
   okuyup tamamla. Dönüş: { req, res, statusCode }. */
function openSSE() {
  return new Promise((resolve) => {
    let done = false;
    const req = http.get(baseUrl + '/api/events', (res) => {
      if (res.statusCode === 200) {
        done = true;
        // Akışı ELLEME (paused bırak) — çağıran ister readFirstChunk yapar,
        // ister bağlantıyı açık tutar. Data listener eklemeyiz ki retry chunk
        // yutulmasın (paused modda buffer'lanır, sonra okunabilir).
        resolve({ req, res, statusCode: 200 });
      } else {
        let body = '';
        res.on('data', (d) => { body += d; });
        res.on('end', () => { if (!done) { done = true; resolve({ req, res, statusCode: res.statusCode, body }); } });
      }
    });
    req.on('error', () => { if (!done) { done = true; resolve({ req, res: null, statusCode: 0 }); } });
  });
}
function readFirstChunk(res, ms = 800) {
  return new Promise((resolve) => {
    let buf = '';
    const to = setTimeout(() => { cleanup(); resolve(buf); }, ms);
    const onData = (d) => { buf += d; if (buf.includes('\n\n')) { cleanup(); resolve(buf); } };
    const cleanup = () => { clearTimeout(to); res.removeListener('data', onData); };
    res.on('data', onData);
  });
}

before(async () => { await startServer(); });
after(async () => { await stopServer(); });

test('SSE: akış çalışır (retry) + bağlantı sınırı aşılınca 503', async () => {
  const held = [];
  try {
    // 1) ilk bağlantı 200 + retry satırı akıyor
    const first = await openSSE();
    assert.equal(first.statusCode, 200, 'ilk SSE bağlantısı 200 olmalı');
    const retry = await readFirstChunk(first.res);
    assert.ok(retry.includes('retry:'), `SSE retry satırı akmalı, gelen: ${JSON.stringify(retry.slice(0, 40))}`);
    held.push(first);

    // 2) sınırı doldur (TV_SSE_MAX_CLIENTS=3 → 2 tane daha 200)
    const c2 = await openSSE(); assert.equal(c2.statusCode, 200); held.push(c2);
    const c3 = await openSSE(); assert.equal(c3.statusCode, 200); held.push(c3);

    // 3) taşan bağlantı 503 (spam/fd tükenmesi engelli)
    const over = await openSSE();
    assert.equal(over.statusCode, 503, `sınır aşılınca 503 olmalı, gelen ${over.statusCode}`);
  } finally {
    for (const c of held) { try { c.req.destroy(); } catch {} try { c.res && c.res.destroy(); } catch {} }
  }
});