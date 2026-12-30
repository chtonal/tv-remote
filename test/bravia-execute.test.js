'use strict';
/**
 * Bravia.execute — prototype-chain regresyonu (commit öncesi denetim — 5. tur).
 *
 * Neden: `execute`'in default dalında `if (IRCC[action])` own-property kontrolü
 * yapmıyordu. IRCC düz object literal olduğundan Object.prototype üyeleri
 * (toString, constructor, valueOf, __proto__…) truthy function döndürüyordu →
 * "Bilinmeyen aksiyon" throw'u ATLANIYOR ve TV'ye çöp IRCC kodu gönderiliyordu.
 * Düzeltme: `Object.hasOwn(IRCC, action)`.
 *
 * Bu test ircc'i stub'lar (ağa çıkmaz) ve iki şeyi doğrular:
 *   1) proto anahtarları 'unsupported' ile reddedilir ve ircc HİÇ çağrılmaz,
 *   2) gerçek IRCC anahtarı tanınır ve ircc'ye yönlendirilir (geriye uyumlu).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { Bravia } = require('../lib/bravia');

function stubbed() {
  const b = new Bravia('203.0.113.1', { psk: '0000' });  // bağlantı kurulmaz
  const calls = [];
  b.ircc = async (name) => { calls.push(name); return { stubbed: true }; };
  return { b, calls };
}

test('execute: Object.prototype anahtarları çöp IRCC göndermeden reddedilir', async () => {
  const { b, calls } = stubbed();
  const protoKeys = ['toString', 'constructor', 'valueOf', 'hasOwnProperty',
    '__proto__', '__defineGetter__', '__defineSetter__', 'isPrototypeOf',
    'propertyIsEnumerable', 'toLocaleString'];
  for (const k of protoKeys) {
    calls.length = 0;
    await assert.rejects(
      () => b.execute(k, {}),
      (e) => e && e.code === 'unsupported',
      `execute('${k}') 'unsupported' fırlatmalı`
    );
    assert.equal(calls.length, 0, `execute('${k}') ircc'i ÇAĞIRMAMALI (çöp kod TV'ye gitmemeli)`);
  }
});

test('execute: gerçek IRCC anahtarı tanınır ve irccye yönlendirilir', async () => {
  const { b, calls } = stubbed();
  // 'home' IRCC'de var ama switch case'i değil → default → hasOwn true → ircc()
  const r = await b.execute('home', {});
  assert.deepEqual(r, { stubbed: true }, 'gerçek anahtar işlenmeli');
  assert.deepEqual(calls, ['home'], 'ircc doğru adla çağrılmalı');
});

test('execute: tamamen bilinmeyen aksiyon da unsupported', async () => {
  const { b, calls } = stubbed();
  await assert.rejects(
    () => b.execute('olmayan-aksiyon-xyz-999', {}),
    (e) => e && e.code === 'unsupported'
  );
  assert.equal(calls.length, 0, 'bilinmeyen aksiyon ircc çağırmamalı');
});

test('execute: __proto__ atası bile çöp komuta dönüşmez', async () => {
  // Özel '__proto__' vektörü: execute içine sızarsa prototipi kirletirme riski.
  const { b, calls } = stubbed();
  await assert.rejects(() => b.execute('__proto__', {}), (e) => e.code === 'unsupported');
  assert.equal(calls.length, 0);
});
test('ircc: prototype anahtarı kalıt üyeyi SOAP XMLine KOYMAZ (params.name/code yolu)', async () => {
  // tur 5 guard'ı execute'ın DEFAULT dalında (Object.hasOwn, satır ~585). Ama
  // 'ircc'/'raw-ircc' case'leri params.name/params.code'u DOĞRUDAN ircc()'e
  // geçirir (guard'sız). ircc içi `IRCC[codeOrName] || codeOrName` düz nesnede
  // kalıt üye döndürür (toString→function, __proto__→[object Object]) → SOAP
  // XML'e native-code çöpü sızardı. Gerçek ircc() + stub'lı fetch ile doğrula.
  const b = new Bravia('203.0.113.1', { psk: '0000' });  // GERÇEK ircc (stub'lanmamış)
  const origFetch = globalThis.fetch;
  let captured = '';
  globalThis.fetch = async (url, opts) => {
    captured = (opts && opts.body) || '';
    return { ok: true, status: 200, text: async () => '' };
  };
  try {
    const protoKeys = ['toString', 'constructor', 'valueOf', '__proto__',
      'hasOwnProperty', 'toLocaleString', 'isPrototypeOf', 'propertyIsEnumerable'];
    for (const k of protoKeys) {
      captured = '';
      await b.ircc(k);
      assert.ok(!/\bfunction\b|\[object Object\]/.test(captured),
        `ircc('${k}') kalıt üyeyi XML'e koydu (çöp IRCC TV'ye gider): ${captured.slice(0, 140)}`);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('ircc: gerçek anahtar + ham kod doğru eşlenir (geriye uyumlu)', async () => {
  const { IRCC } = require('../lib/bravia');
  const b = new Bravia('203.0.113.1', { psk: '0000' });
  const origFetch = globalThis.fetch;
  let captured = '';
  globalThis.fetch = async (url, opts) => { captured = (opts && opts.body) || ''; return { ok: true, status: 200, text: async () => '' }; };
  try {
    const realKey = Object.keys(IRCC)[0];                 // gerçek bir IRCC anahtarı
    await b.ircc(realKey);
    assert.ok(captured.includes(String(IRCC[realKey]).slice(0, 8)),
      `gerçek anahtar (${realKey}) eşlenen kodla XMLine girmedi: ${captured.slice(0, 140)}`);
    captured = '';
    await b.ircc('100700000001');                          // IRCC'de olmayan ham kod
    assert.ok(captured.includes('100700000001'), `ham kod aynen geçmeli: ${captured.slice(0, 140)}`);
  } finally {
    globalThis.fetch = origFetch;
  }
});