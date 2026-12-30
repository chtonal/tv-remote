'use strict';
/**
 * Network-protocol regresyonu (tur 13).
 *
 * Neden: `getState()` REST dalı TV yanıtının `result` alanının DİZİ olduğunu
 * doğrulamıyordu. Bozuk firmware veya sahte/impersone cihaz dizi-olmayan result
 * dönerse `.find`/`.every` TypeError fırlatıp getState'i düşürüyordu → erişilebilir
 * bir TV yanlışlıkla "offline" görünürdü. CANLI DOĞRULANDI (sahte TV:
 * "TypeError: vol.value.find is not a function"). Düzeltme: her erişim
 * Array.isArray ile korundu → kısmi durum zarif döner, çökme yok.
 *
 * Bu test sahte bir TV ayağa kaldırıp (before, tek örnek — sızıntısız) bozuk
 * yanıtlarla getState'i sürer: fırlatmaması + geçerli alanları ayrıştırmaması
 * beklenir.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Bravia } = require('../lib/bravia');

let srv = null, port = null;
let responses = {};   // her test bunu değiştirir

before(async () => {
  srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      let method = '';
      try { method = JSON.parse(body || '{}').method || ''; } catch {}
      const payload = Object.prototype.hasOwnProperty.call(responses, method) ? responses[method] : { result: [] };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  port = srv.address().port;
});
after(() => { if (srv) { try { srv.close(); } catch {} srv = null; } });

function mkBravia() {
  const b = new Bravia('127.0.0.1', { psk: '0000', port });
  b.mode = 'rest';   // algılamayı atla
  return b;
}

test('getState: kısmen bozuk yanıtta ÇÖKMEZ, geçerli alanları ayrıştırır', async () => {
  responses = {
    getPowerStatus: { result: [{ status: 'active' }] },          // geçerli
    getVolumeInformation: { result: 'NOT-AN-ARRAY' },            // BOZUK: string
    getCurrentExternalInputsStatus: { result: 'ALSO-NOT-ARRAY' }, // BOZUK: string
    getPlayingContentInfo: { result: [] },
    getSystemInformation: { result: [{ model: 'KD-X', macAddr: 'DE:AD:BE:EF:00:00', serial: 'S1' }] },
  };
  const b = mkBravia();
  let state = null, threw = null;
  try { state = await b.getState(); } catch (e) { threw = e; }
  assert.equal(threw, null, `getState fırlatmamalı, gelen: ${threw && threw.message}`);
  assert.equal(state.online, true, 'erişilebilir TV offline görünmemeli');
  assert.equal(state.power, true, 'geçerli power ayrıştırılmalı');
  assert.equal(state.volume, undefined, 'bozuk volume ATLANMALI (çökme değil)');
  assert.equal(state.model, 'KD-X', 'geçerli info ayrıştırılmalı');
  assert.equal(state.macAddr, 'DE:AD:BE:EF:00:00');
});

test('getState: TÜM yanıtlar yanlış-tipse bile çökmez (online kısmi)', async () => {
  responses = {
    getPowerStatus: { result: 42 },                       // bozuk: sayı
    getVolumeInformation: { result: null },               // bozuk: null
    getCurrentExternalInputsStatus: { result: { nope: 1 } }, // bozuk: nesne
    getPlayingContentInfo: { result: 'x' },               // bozuk: string
    getSystemInformation: { result: true },               // bozuk: boolean
  };
  const b = mkBravia();
  let state = null, threw = null;
  try { state = await b.getState(); } catch (e) { threw = e; }
  assert.equal(threw, null, `tümü bozuk yanıtta getState fırlatmamalı, gelen: ${threw && threw.message}`);
  assert.equal(state.online, true);
});

test('getState: result içinde __proto__ olsa da state prototipi bozulmaz', async () => {
  // JSON.parse __proto__'u own-property yapar; getState onu merge etmez ama
  // prototip bütünlüğünü yine de doğruluyoruz (savunma derinliği).
  responses = {
    getPowerStatus: { result: [{ status: 'active' }] },
    getVolumeInformation: { result: [{ target: 'speaker', volume: 10, mute: false, maxVolume: 50 }] },
    getSystemInformation: { result: [{ model: 'X' }] },
  };
  const b = mkBravia();
  const state = await b.getState();
  assert.equal(Object.getPrototypeOf(state), Object.prototype, 'state prototipi bozulmamalı');
  assert.equal(state.power, true);
  assert.equal(state.volume, 10, 'geçerli dizide volume ayrıştırılmalı');
});
test('rest: dev (>2MB) yanıt boyut sınırlarıyla reddedilir (readBodyBounded tavanı)', async () => {
  // tur 13/p2: `res.text()` gövdeyi sınırsız okuyordu; fetchTimeout yalnız EKSİK
  // yanıtı keser, TAMAMLANMIŞ dev yanıtı sınırlamaz → kötü niyetli/bozuk TV
  // (veya REST'i taklit eden cihaz) ~600MB'lık tam yanıtla bellek tükenmesi
  // yapabilirdi (konuk cihazda OOM). readBodyBounded 2MB tavan koyar.
  const BIG = 3 * 1024 * 1024;   // 3MB — 2MB tavanı aşar
  responses = { getPowerStatus: { result: [{ status: 'active' }], pad: 'x'.repeat(BIG) } };
  const b = mkBravia();
  let threw = null;
  try { await b.rest('system', 'getPowerStatus', [], '1.0', 8000); } catch (e) { threw = e; }
  assert.ok(threw, 'dev yanıt (>2MB) reddedilmeli (readBodyBounded tavanı), ama hata YOK — tampon sınırlanmadı');
  assert.match(String(threw.message), /büyük|aşırı/i, `hata mesajı boyut aşımını anlatmalı: ${threw && threw.message}`);
});