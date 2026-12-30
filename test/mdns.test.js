'use strict';
/**
 * P1-5 — mDNS DNS-si paket ayrıştırma testleri.
 *
 * Bu testler sentetik paketler kurar; gerçek ağa ihtiyaç duymaz.
 * Kapsanan senaryolar:
 *   - duz (pointer'siz) isim  -> ofset dogru ilerlemeli
 *   - compression pointer'li isim
 *   - PTR + SRV + A tam yanit
 *   - soru bolumu olan paket
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  encodeDnsName, parseDnsName, parseMdnsMessage, buildMdnsQuery
} = require('../lib/discovery');

/* ---------------------- yardimcilar ---------------------- */

function buildPacket({ qd = 0, an = 0, ns = 0, ar = 0, body }) {
  const h = Buffer.alloc(12);
  h.writeUInt16BE(0, 0);
  h.writeUInt16BE(0x8400, 2);        // response, authoritative
  h.writeUInt16BE(qd, 4);
  h.writeUInt16BE(an, 6);
  h.writeUInt16BE(ns, 8);
  h.writeUInt16BE(ar, 10);
  return Buffer.concat([h, body]);
}

/** Standart kaynak kaydi: name + type + class + ttl + rdata */
function rr(nameBuf, type, rdata, ttl = 120) {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(1, 2);          // IN
  head.writeUInt32BE(ttl, 4);
  head.writeUInt16BE(rdata.length, 8);
  return Buffer.concat([nameBuf, head, rdata]);
}

/* ---------------------- parseDnsName ---------------------- */

test('encodeDnsName + parseDnsName: duz isim gerigeri döner', () => {
  const enc = encodeDnsName('_ip-control._tcp.local.');
  const r = parseDnsName(enc, 0);
  assert.equal(r.name, '_ip-control._tcp.local');
  // KRITIK: donen ofset isimden SONRA olmali, baslangicta değil.
  assert.equal(r.offset, enc.length,
    `duz isimde ofset ${r.offset} döndü, beklenen ${enc.length} (isimden sonra)`);
});

test('parseDnsName: pointer\'li isim de dogru ofset döner', () => {
  const src = encodeDnsName('_ip-control._tcp.local.');
  const ptr = Buffer.from([0xc0, 0x00]);
  const buf = Buffer.concat([src, ptr]);
  const r = parseDnsName(buf, src.length);
  assert.equal(r.name, '_ip-control._tcp.local');
  assert.equal(r.offset, src.length + 2, 'pointer sonrasi ofset +2 olmali');
});

test('parseDnsName: kendine pointer\'da sonsuz döngüye düşmez', () => {
  const selfPtr = Buffer.from([0xc0, 0x00]);
  const r = parseDnsName(selfPtr, 0);
  assert.equal(typeof r.name, 'string');
  assert.ok(Number.isFinite(r.offset));
});

test('parseDnsName: ZINCIRLEME pointer takip edilir (gerçek mDNS deseni)', () => {
  // Gerçek TV paketinden birebir desen (hex dogrulandi):
  //   [0]   "_androidtvremote2._tcp.local"        <- tam yazilmis servis tipi
  //   [30]  "KD-55X8505C" + pointer -> 0          <- instance adi (ICINDE pointer!)
  //   [44]  pointer -> 30                          <- SRV ismi (zincirleme)
  const ptrTo = (v) => Buffer.from([0xc0 | ((v >> 8) & 0x3f), v & 0xff]);

  const a = encodeDnsName('_androidtvremote2._tcp.local.');            // 30 bayt
  const inst = Buffer.concat([
    Buffer.from([11]), Buffer.from('KD-55X8505C'), ptrTo(0)            // 14 bayt
  ]);
  const buf = Buffer.concat([a, inst, ptrTo(a.length)]);

  const r = parseDnsName(buf, a.length + inst.length);   // 44: pointer -> 30
  assert.equal(
    r.name, 'KD-55X8505C._androidtvremote2._tcp.local',
    `zincirleme pointer kirpildi: ${r.name}`
  );
  assert.equal(r.offset, a.length + inst.length + 2, 'ofset ilk pointer sonrasi olmali');
});

test('parseDnsName: ayni hedefe iki kez gidilirse durur (dongu yok)', () => {
  // 0xc0 0x00 -> 0'a pointer; 0'da yine 0xc0 0x00 -> siniriz.
  const buf = Buffer.concat([Buffer.from([0xc0, 0x00]), Buffer.from([0xc0, 0x00])]);
  const r = parseDnsName(buf, 0);
  assert.ok(Number.isFinite(r.offset));
  assert.ok(r.offset <= buf.length);
});

/* ---------------------- parseMdnsMessage ---------------------- */

test('parseMdnsMessage: PTR + SRV + A tam yaniti dogru cozer', () => {
  const svcType = encodeDnsName('_ip-control._tcp.local.');
  const inst = encodeDnsName('Bravia 1._ip-control._tcp.local.');
  const host = encodeDnsName('bravia.local.');

  const ptr = rr(svcType, 12, inst);
  const srvRdata = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 80]), host]);
  const srv = rr(inst, 33, srvRdata);
  const a = rr(host, 1, Buffer.from([203, 0, 113, 90]));

  const pkt = buildPacket({ an: 1, ar: 2, body: Buffer.concat([ptr, srv, a]) });
  const recs = parseMdnsMessage(pkt);

  const types = recs.map((r) => r.type);
  assert.deepEqual(types, ['PTR', 'SRV', 'A'], `beklenen [PTR,SRV,A], gelen ${types}`);

  assert.equal(recs.find((r) => r.type === 'PTR').rdata, 'Bravia 1._ip-control._tcp.local');

  const s = recs.find((r) => r.type === 'SRV');
  assert.equal(s.port, 80);
  assert.equal(s.target.replace(/\.$/, ''), 'bravia.local');

  assert.equal(recs.find((r) => r.type === 'A').ip, '203.0.113.90');
});

test('parseMdnsMessage: compression pointer iceren yanit da cozulur', () => {
  // Gerçek dünya: ilk isim tam yazilir, sonrakiler pointer ile kısaltılır.
  const svcType = encodeDnsName('_ip-control._tcp.local.');
  const inst = encodeDnsName('Bravia 1._ip-control._tcp.local.');
  const host = encodeDnsName('bravia.local.');

  const ptr = rr(svcType, 12, inst);

  // DNS compression pointer'i BIG-ENDIAN (ag sırası): [0xC0|hi, lo]
  const ptr16 = (v) => Buffer.from([0xc0 | ((v >> 8) & 0x3f), v & 0xff]);

  const ptrVal = svcType.length;                       // inst burada basliyor
  const srvName = ptr16(ptrVal);
  const srvRdata = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 80]), host]);
  const srvHead = Buffer.alloc(10);
  srvHead.writeUInt16BE(33, 0); srvHead.writeUInt16BE(1, 2);
  srvHead.writeUInt32BE(120, 4); srvHead.writeUInt16BE(srvRdata.length, 8);
  const srv = Buffer.concat([srvName, srvHead, srvRdata]);

  const aOff = svcType.length + inst.length;           // host burada basliyor
  const aName = ptr16(aOff);
  const aRdata = Buffer.from([203, 0, 113, 91]);
  const aHead = Buffer.alloc(10);
  aHead.writeUInt16BE(1, 0); aHead.writeUInt16BE(1, 2);
  aHead.writeUInt32BE(120, 4); aHead.writeUInt16BE(aRdata.length, 8);
  const a = Buffer.concat([aName, aHead, aRdata]);

  const pkt = buildPacket({ an: 1, ar: 2, body: Buffer.concat([ptr, srv, a]) });
  const recs = parseMdnsMessage(pkt);

  const types = recs.map((r) => r.type);
  assert.deepEqual(types, ['PTR', 'SRV', 'A'], `pointer'li yanit cozuulemedi: ${types}`);
  assert.equal(recs.find((r) => r.type === 'A').ip, '203.0.113.91');
});

test('parseMdnsMessage: soru bolumu olan paket de dogru ilerler', () => {
  const q = buildMdnsQuery('_ip-control._tcp.local.');
  assert.equal(q.readUInt16BE(4), 1, 'soru sayaci 1 olmali');

  const svcType = encodeDnsName('_ip-control._tcp.local.');
  const inst = encodeDnsName('Bravia 1._ip-control._tcp.local.');
  const ptr = rr(svcType, 12, inst);
  const pkt = buildPacket({ qd: 1, an: 0, ar: 1, body: Buffer.concat([q.slice(12), ptr]) });
  const recs = parseMdnsMessage(pkt);
  const p = recs.find((r) => r.type === 'PTR');
  assert.ok(p, 'soru bolumunden sonra PTR bulunamadi');
  assert.equal(p.rdata, 'Bravia 1._ip-control._tcp.local');
});

test('parseMdnsMessage: A kaydi yoksa sahte IP uretmez', () => {
  const svcType = encodeDnsName('_sony._tcp.local.');
  const inst = encodeDnsName('X._sony._tcp.local.');
  const pkt = buildPacket({ an: 1, body: rr(svcType, 12, inst) });
  const recs = parseMdnsMessage(pkt);
  assert.equal(recs.filter((r) => r.type === 'A').length, 0);
});

test('buildMdnsQuery: gecerli DNS sorusu uretir', () => {
  const q = buildMdnsQuery('_ip-control._tcp.local.');
  assert.equal(q.readUInt16BE(4), 1, 'qdcount');
  assert.equal(q.readUInt16BE(6), 0, 'ancount');
  const nameLen = encodeDnsName('_ip-control._tcp.local.').length;
  assert.equal(q.readUInt16BE(12 + nameLen), 12, 'QTYPE = PTR');
  assert.equal(q.readUInt16BE(14 + nameLen), 1, 'QCLASS = IN');
});

/* ------------------- MdnsBrowser: sira onemsizligi ------------------- */

const { MdnsBrowser } = require('../lib/discovery');

function makeBrowser() {
  const found = [];
  const b = new MdnsBrowser((e) => found.push(e), { durationMs: 100000 });
  b._emit = MdnsBrowser.prototype._emit.bind(b);
  return { b, found };
}

test('MdnsBrowser: A kaydi SRV\'DEN ONCE gelse de bulunur', () => {
  const { b, found } = makeBrowser();
  const svcType = encodeDnsName('_ip-control._tcp.local.');
  const inst = encodeDnsName('Bravia 1._ip-control._tcp.local.');
  const host = encodeDnsName('bravia.local.');

  // Paket 1: sadece A (SRV henuz gelmedi)
  const aOnly = buildPacket({ ar: 1, body: rr(host, 1, Buffer.from([203, 0, 113, 90])) });
  b._onMessage(aOnly);
  assert.equal(found.length, 0, 'SRV gelmeden yayinlanmamali');

  // Paket 2: SRV geldi -> tampondaki A ile eslesmeli
  const srvRdata = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 80]), host]);
  const srvOnly = buildPacket({ ar: 1, body: rr(inst, 33, srvRdata) });
  b._onMessage(srvOnly);

  assert.equal(found.length, 1, `SRV sonrasi yayinlanmali, gelen ${found.length}`);
  assert.equal(found[0].ip, '203.0.113.90');
  assert.equal(found[0].port, 80);
});

test('MdnsBrowser: SRV once, A sonra — klasik sıra hala çalışır', () => {
  const { b, found } = makeBrowser();
  const svcType = encodeDnsName('_ip-control._tcp.local.');
  const inst = encodeDnsName('Bravia 1._ip-control._tcp.local.');
  const host = encodeDnsName('bravia.local.');

  const srvRdata = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 80]), host]);
  b._onMessage(buildPacket({ ar: 1, body: rr(inst, 33, srvRdata) }));
  assert.equal(found.length, 0);

  b._onMessage(buildPacket({ ar: 1, body: rr(host, 1, Buffer.from([203, 0, 113, 91])) }));
  assert.equal(found.length, 1);
  assert.equal(found[0].ip, '203.0.113.91');
});

test('MdnsBrowser: ayni IP iki kez yayinlanmaz', () => {
  const { b, found } = makeBrowser();
  const inst = encodeDnsName('Bravia 1._ip-control._tcp.local.');
  const host = encodeDnsName('bravia.local.');
  const srvRdata = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 80]), host]);
  const aRec = rr(host, 1, Buffer.from([203, 0, 113, 90]));

  b._onMessage(buildPacket({ ar: 1, body: rr(inst, 33, srvRdata) }));
  b._onMessage(buildPacket({ ar: 1, body: aRec }));
  b._onMessage(buildPacket({ ar: 1, body: aRec }));   // ayni IP tekrar
  assert.equal(found.length, 1, 'ayni IP tek sefer yayinlanmali');
});

test('MdnsBrowser: PTR servis tipini saklar (SRV gelmese bile)', () => {
  const { b } = makeBrowser();
  const svcType = encodeDnsName('_ip-control._tcp.local.');
  const inst = encodeDnsName('Bravia 1._ip-control._tcp.local.');
  b._onMessage(buildPacket({ an: 1, body: rr(svcType, 12, inst) }));

  // Anahtar normHost'tan gecer: nokta-only silinir + kucuk harf.
  // Deger: "Bravia 1._ip-control._tcp.local" -> "_ip-control._tcp"
  assert.equal(
    b.ptrInstances.get('bravia 1._ip-control._tcp.local'),
    '_ip-control._tcp'
  );

  // SRV sonradan gelirse tipi buradan almalı (uyumsuz anahtar olmasin)
  const b2res = [];
  const b2 = new MdnsBrowser((e) => b2res.push(e), { durationMs: 100000 });
  const host = encodeDnsName('bravia.local.');
  b2._onMessage(buildPacket({ an: 1, body: rr(svcType, 12, inst) }));          // PTR
  const srvRdata = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 80]), host]);
  b2._onMessage(buildPacket({ ar: 1, body: rr(inst, 33, srvRdata) }));          // SRV
  b2._onMessage(buildPacket({ ar: 1, body: rr(host, 1, Buffer.from([203, 0, 113, 92])) })); // A
  assert.equal(b2res.length, 1, 'PTR+SRV+A sirasiyla gelince de bulunmali');
  assert.equal(b2res[0].serviceType, '_ip-control._tcp');
});

test('MdnsBrowser: bozuk paket sessizce yutulur (patlamaz)', () => {
  const { b, found } = makeBrowser();
  b._onMessage(Buffer.alloc(4));            // 12 baytlık header'dan kisa
  b._onMessage(Buffer.from([0xff, 0xff]));  // tamamen garbage
  assert.equal(found.length, 0);
});

/* Fuzz regresyonu.
   Neden: `parseMdnsMessage` bozuk pakette RangeError FIRLATIR (sınır
   okumaları). Üretimde tek çağıranı `_onMessage` ve orada try/catch var,
   yani sunucu düşmüyor — ama bu sözleşme test edilmezse biri catch'i
   kaldırır ve ağdan gelen tek bir bozuk paket sunucuyu öldürür.

   Bu test 8000 rastgele/bozuk paketi besler, kaçışan istisna olmadığını
   ve ayracın SONRASINDA hala çalışır olduğunu doğrular.
   (Fuzz koşturan bağımsız script: 11 farklı hata modu buldu, hepsi
   yakalandığını gösterdi.) */
test('MdnsBrowser: 8000 rastgele/bozuk paket — kaçışan istisna yok', () => {
  const { b, found } = makeBrowser();
  let fed = 0;

  const feed = (buf) => {
    fed++;
    b._onMessage(buf);            // hiçbir istisna kaçmamalı
  };

  // 1) Tamamen rastgele
  for (let i = 0; i < 2500; i++) {
    const len = 1 + Math.floor(Math.random() * 200);
    const buf = Buffer.alloc(len);
    for (let j = 0; j < len; j++) buf[j] = Math.floor(Math.random() * 256);
    feed(buf);
  }

  // 2) Geçerli başlık + şişirilmiş sayaçlar + bozuk gövde
  for (let i = 0; i < 2500; i++) {
    const buf = Buffer.alloc(12 + Math.floor(Math.random() * 150));
    buf.writeUInt16BE(0x8180, 2);
    buf.writeUInt16BE(Math.floor(Math.random() * 5), 4);
    buf.writeUInt16BE(Math.floor(Math.random() * 9), 6);   // an  şişirilmiş
    buf.writeUInt16BE(Math.floor(Math.random() * 9), 10);  // ar  şişirilmiş
    for (let j = 12; j < buf.length; j++) buf[j] = Math.floor(Math.random() * 256);
    feed(buf);
  }

  // 3) Compression pointer döngüleri
  for (let i = 0; i < 3000; i++) {
    const buf = Buffer.alloc(60);
    buf.writeUInt16BE(0x8180, 2);
    buf.writeUInt16BE(0, 4);
    buf.writeUInt16BE(1, 6);
    const off = 12 + Math.floor(Math.random() * 40);
    buf[off] = 0xc0 | ((off >> 8) & 0x3f);
    buf[off + 1] = off & 0xff;                              // kendi üstüne
    feed(buf);
  }

  assert.ok(fed >= 8000, `en az 8000 paket beslenmeli, gelen ${fed}`);

  // Kritik: bozuk paketlerden sonra ayrac HALA çalışıyor mu?
  const svcType = encodeDnsName('_ip-control._tcp.local.');
  const inst = encodeDnsName('Fuzz Bravia._ip-control._tcp.local.');
  const host = encodeDnsName('fuzz.local.');
  const srvRdata = Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 80]), host]);
  b._onMessage(buildPacket({ ar: 1, body: rr(inst, 33, srvRdata) }));          // SRV
  b._onMessage(buildPacket({ ar: 1, body: rr(host, 1, Buffer.from([203, 0, 113, 7])) })); // A
  assert.equal(found.length, 1, 'fuzz sonrası geçerli paket hâlâ çözülmeli');
  assert.equal(found[0].ip, '203.0.113.7');
});