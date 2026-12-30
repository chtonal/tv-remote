'use strict';
/**
 * Discovery testleri.
 *
 * P1-4: candidateIps() /25-/28 alt ağlarda yanlış enumerasyon yapıyordu.
 * /24 için doğru (254 adres), ancak daha dar ağlarda ağ adresini hiç
 * hesaba katmıyordu. Bu testler hedef davranışı tanımlar.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { candidateIps, getLanSubnets } = require('../lib/discovery');

function lastOctet(ip) { return Number(ip.split('.')[3]); }

test('candidateIps: /24 -> .1 .. .254 (254 adres)', () => {
  const ips = candidateIps({ base: '203.0.113', prefix: 24, self: '203.0.113.5' });
  assert.equal(ips.length, 254);
  assert.equal(lastOctet(ips[0]), 1);
  assert.equal(lastOctet(ips[ips.length - 1]), 254);
  // Ag (0) ve broadcast (255) dahil edilmemeli
  assert.ok(!ips.includes('203.0.113.0'), 'ag adresi dahil edilmemeli');
  assert.ok(!ips.includes('203.0.113.255'), 'broadcast dahil edilmemeli');
});

test('candidateIps: /25 -> self IP\'nin bulunduğu yariyi tarar', () => {
  // 203.0.113.130/25 -> ag 203.0.113.128/25 -> kullanilabilir .129..254
  const ips = candidateIps({ base: '203.0.113', prefix: 25, self: '203.0.113.130' });
  assert.equal(ips.length, 126, '/25 icin 126 kullanilabilir adres');
  assert.equal(lastOctet(ips[0]), 129);
  assert.equal(lastOctet(ips[ips.length - 1]), 254);
  assert.ok(ips.every((ip) => ip.startsWith('203.0.113.')));
});

test('candidateIps: /25 -> alt yari (self .10 ise .1..126)', () => {
  const ips = candidateIps({ base: '203.0.113', prefix: 25, self: '203.0.113.10' });
  assert.equal(ips.length, 126);
  assert.equal(lastOctet(ips[0]), 1);
  assert.equal(lastOctet(ips[ips.length - 1]), 126);
});

test('candidateIps: /26 -> dogru blok', () => {
  // 203.0.113.200/26 -> ag 203.0.113.192/26 -> .193..254
  const ips = candidateIps({ base: '203.0.113', prefix: 26, self: '203.0.113.200' });
  assert.equal(ips.length, 62, '/26 icin 62 kullanilabilir adres');
  assert.equal(lastOctet(ips[0]), 193);
  assert.equal(lastOctet(ips[ips.length - 1]), 254);
});

test('candidateIps: /28 -> 14 adres', () => {
  // 203.0.113.90/28 -> ag 203.0.113.80/28 -> .81..94
  const ips = candidateIps({ base: '203.0.113', prefix: 28, self: '203.0.113.90' });
  assert.equal(ips.length, 14, '/28 icin 14 kullanilabilir adres');
  assert.equal(lastOctet(ips[0]), 81);
  assert.equal(lastOctet(ips[ips.length - 1]), 94);
});

test('candidateIps: self yoksa /25 icin makul varsayilan', () => {
  const ips = candidateIps({ base: '203.0.113', prefix: 25 });
  assert.equal(ips.length, 126);
  assert.ok(ips.every((ip) => ip.startsWith('203.0.113.')));
});

test('candidateIps: sonuc tekrarsiz', () => {
  for (const prefix of [24, 25, 26, 28]) {
    const ips = candidateIps({ base: '10.0.0', prefix, self: '10.0.0.7' });
    assert.equal(new Set(ips).size, ips.length, `prefix ${prefix} tekrarli IP uretiyor`);
  }
});

test('getLanSubnets: donen degerler candidateIps ile tutarli', () => {
  const subnets = getLanSubnets();
  assert.ok(Array.isArray(subnets));
  for (const s of subnets) {
    assert.equal(typeof s.base, 'string');
    assert.ok(s.prefix >= 24 && s.prefix <= 28, `beklenmeyen prefix: ${s.prefix}`);
    const ips = candidateIps(s);
    assert.ok(ips.length > 0, `base ${s.base} icin IP uretilemiyor`);
    // uretilen adresler base ile ayni /24 blogunda olmali
    for (const ip of ips) {
      assert.ok(ip.startsWith(s.base + '.'), `${ip} base ${s.base} ile eslesmiyor`);
    }
  }
});