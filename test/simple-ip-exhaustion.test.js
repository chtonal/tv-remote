'use strict';
/**
 * simple-IP bellek-tükenmesi regresyonu (tur 12 / pass 2 — resource-exhaustion).
 *
 * Sorun: Bravia.simpleRequest'in yanıt tamponu (buf) SINIRSIZ birikiyordu.
 * `finish` yalnız 0x0a görülünce / end / error / timeout'ta çağlırdı. Kötü
 * niyetli/bozuk bir TV (veya 20060 portunu taklit eden LAN saldırganı) 0x0a
 * İÇERMEYEN veriyi SÜREKLİ gönderirse: idle timeout her veride sıfırlanır (asla
 * ateşlemez) + 0x0a yok → finish hiç çağülmez → buf sınırsız büyür (bellek
 * tükenmesi) + her concat O(n) (karesel CPU).
 *
 * Düzeltme: `SIMPLE_MAX_RESPONSE_BYTES` (64KB) tavanı; aşılınca soket kesilir +
 * finish çağlır (promise çözülür/kırılır, asılı kalmaz).
 *
 * Test 1: sahte kötü-niyetli TV 0x0a'sız veri akıtır → sınır varsa promise ~64KB'de
 *   kırılır ('rejected'); sınır yoksa SONSUZ asılı kalır (race → HUNG → FAIL).
 * Test 2: meşru 24-baytlık yanıt tavandan ZARAR görmez (çözülür).
 * Break-test: tavan kaldırılınca test 1 → HUNG → FAIL.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { Bravia } = require('../lib/bravia');

/** Sahte kötü-niyetli simple-IP TV: komut alınca 0x0a İÇERMEYEN veri akıtır. */
function startMaliciousTv() {
  return new Promise((resolve) => {
    let bytesSent = 0;
    const conns = new Set();
    const srv = net.createServer((sock) => {
      conns.add(sock);
      sock.on('close', () => conns.delete(sock));
      sock.on('data', () => {
        const iv = setInterval(() => {
          try { sock.write(Buffer.alloc(4096, 0x41)); bytesSent += 4096; }  // 'A' dolgu, 0x0a YOK
          catch { clearInterval(iv); }
        }, 2);
        sock.on('close', () => clearInterval(iv));
        sock.on('error', () => clearInterval(iv));
      });
    });
    // shutdown: bağlantıları ZORLA kes + sunucuyu kapat (await'siz). Açık soket
    // varsa srv.close(callback) asılı kalırdı — break-test durumunda kritik.
    const shutdown = () => {
      for (const c of conns) { try { c.destroy(); } catch {} }
      conns.clear();
      try { srv.close(); } catch {}
    };
    srv.listen(0, '127.0.0.1', () => resolve({ srv, sent: () => bytesSent, shutdown }));
  });
}

/** Geçerli 24-baytlık simple-IP 'A' (answer) yanıtı — meşru TV yanıtı örneği. */
function validAnswerMsg() {
  const b = Buffer.alloc(24);
  b[0] = 0x2a; b[1] = 0x53;            // *S
  b[2] = 0x41;                          // 'A' (answer)
  b.write('PWRO', 3, 'ascii');          // fourcc
  b.write('0000000000000001', 7, 'ascii'); // params (16)
  b[23] = 0x0a;                         // LF
  return b;
}

test('simple-IP: kötü niyetli TV 0x0a-sız veri akıtırsa tampon sınırlanır (takılmaz)', async () => {
  const { srv, sent, shutdown } = await startMaliciousTv();
  const port = srv.address().port;
  const b = new Bravia('127.0.0.1', { name: 'evil-tv', psk: '', port: 80, simplePort: port });
  try {
    // _simpleQuery → simpleRequest. Sınır varsa buf ~64KB'de kesilir + promise
    // kırılır (parseSimple 0x0a'sız veride [] → 'boş yanıt' throw). Sınır YOKSA
    // promise sonsuza dek asılı kalır (TV veri akmaya devam eder, timeout sıfırlanır).
    const result = await Promise.race([
      b._simpleQuery('SNPOWR', 1500).then(() => 'resolved').catch((e) => 'rejected:' + (e && e.code)),
      new Promise((r) => setTimeout(() => r('HUNG'), 6000)),
    ]);
    assert.notEqual(result, 'HUNG',
      `simpleRequest asılı kaldı — yanıt tamponu sınırlanmadı (bellek tükenmesi vektörü). Sahte TV ${sent()} bayt gönderdi.`);
  } finally {
    try { b.dispose(); } catch {}
    shutdown();   // açık soket kalsa bile asılı kalmaz
  }
});

test('simple-IP: tavan meşru yanıtı zarar vermez (24 baytlık geçerli mesaj çözülür)', async () => {
  const srv = net.createServer((sock) => {
    sock.on('data', () => { try { sock.write(validAnswerMsg()); } catch {} });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const b = new Bravia('127.0.0.1', { name: 'good-tv', psk: '', port: 80, simplePort: port });
  try {
    // _simpleQuery tek mesaj nesnesi döndürür (simpleAnswer → 'A' mesajı).
    const answer = await Promise.race([
      b._simpleQuery('SNPOWR', 1500),
      new Promise((r) => setTimeout(() => r('HUNG'), 4000)),
    ]);
    assert.notEqual(answer, 'HUNG', 'meşru yanıt takılmamalı (tavan yanlış-pozitif olmamalı)');
    assert.ok(answer && typeof answer === 'object', `geçerli yanıt çözülmeli, gelen: ${JSON.stringify(answer)}`);
    assert.equal(answer.fourcc, 'PWRO', 'fourcc çözümlenmeli');
    assert.equal(answer.type, 'A', 'type A (answer) olmalı');
  } finally {
    try { b.dispose(); } catch {}
    await new Promise((r) => srv.close(r));
  }
});