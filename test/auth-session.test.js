'use strict';
/**
 * Auth-session regresyonu (tur 11).
 *
 * Cookie güvenlik bayrakları: HttpOnly + SameSite=Strict + Max-Age HER ZAMAN;
 * **Secure YALNIZCA TLS aktifken** — HTTP'de Secure cookie'yi tarayıcı REDDEDER
 * (girişi kırar), TLS'de yoksa downgrade/MITM'de PIN cookie sızabilir. Düzeltme:
 * pinCookieAttrs() koşullu Secure. İki dal test edilir: HTTP (Secure yok) +
 * TLS (openssl self-signed sertifika → Secure var). (timing-safe login + DoS
 * cookie vektörleri zaten test/auth-crash'te; burası cookie ÖZNİTELİKLERİ.)
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');
const PIN = '1234';

let opensslAvailable = true;
try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); } catch { opensslAvailable = false; }

function spawnServer(env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvremote-auth-'));
  fs.writeFileSync(path.join(dataDir, 'tvs.json'), '{"tvs":[],"nextId":1}');
  const proc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: '0', TV_DATA_DIR: dataDir, TV_REDISCOVER: '0', TV_REMOTE_PIN: PIN, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('hazır olmadı:\n' + out)), 12000);
    proc.stdout.on('data', (d) => {
      out += d;
      const m = /https?:\/\/127\.0\.0\.1:(\d+)/.exec(out);   // http VE https
      if (m) { clearTimeout(timer); resolve({ proc, port: +m[1], dataDir }); }
    });
    proc.stderr.on('data', (d) => { out += d; });
    proc.on('exit', (c) => { clearTimeout(timer); reject(new Error('erken çıktı ' + c + ':\n' + out)); });
  });
}
function login(port, tls) {
  return new Promise((resolve, reject) => {
    const mod = tls ? https : http;
    const body = JSON.stringify({ pin: PIN });
    const req = mod.request({
      host: '127.0.0.1', port, path: '/api/login', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      rejectUnauthorized: false,   // TLS dalında self-signed (HTTP'de etkisiz)
    }, (res) => {
      let data = ''; res.on('data', (d) => { data += d; });
      res.on('end', () => resolve({ status: res.statusCode, cookie: res.headers['set-cookie'], body: data }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
function reap(proc, dataDir) {
  proc.kill('SIGTERM');
  return new Promise((res) => { proc.on('exit', res); setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} res(); }, 3000); })
    .then(() => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} });
}

test('HTTP: cookie well-formed, Secure YOK (HTTP.de Secure girişi kırar)', async () => {
  const { proc, port, dataDir } = await spawnServer();
  const r = await login(port, false);
  assert.equal(r.status, 200, 'login 200 olmalı');
  const c = (r.cookie || [])[0] || '';
  assert.match(c, /HttpOnly/, 'HttpOnly olmalı');
  assert.match(c, /SameSite=Strict/, 'SameSite=Strict olmalı');
  assert.match(c, /Max-Age=2592000/, 'Max-Age=2592000 olmalı');
  assert.ok(!/;\s*Secure/.test(c), `HTTP'de Secure OLMAMALI (gelen: ${c})`);
  await reap(proc, dataDir);
});

test('TLS: cookie Secure İÇERİR (downgrade/MITM koruması)', { skip: opensslAvailable ? false : 'openssl yok' }, async () => {
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvremote-cert-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem'),
    '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  const { proc, port, dataDir } = await spawnServer({
    TV_TLS_CERT: path.join(certDir, 'cert.pem'), TV_TLS_KEY: path.join(certDir, 'key.pem'),
  });
  const r = await login(port, true);
  assert.equal(r.status, 200, 'TLS login 200 olmalı');
  const c = (r.cookie || [])[0] || '';
  assert.match(c, /;\s*Secure/, `TLS'de Secure OLMALI (gelen: ${c})`);
  assert.match(c, /HttpOnly/, 'HttpOnly korunmalı');
  assert.match(c, /SameSite=Strict/, 'SameSite=Strict korunmalı');
  await reap(proc, dataDir);
  try { fs.rmSync(certDir, { recursive: true, force: true }); } catch {}
});