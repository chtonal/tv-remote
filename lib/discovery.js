'use strict';
/**
 * lib/discovery.js
 * Sony Bravia TV discovery on the LAN.
 *  1. mDNS/Bonjour browsing (UDP 5353, multicast 224.0.0.251)
 *     - _ip-control._tcp, _androidtvremote2._tcp, _sony._tcp
 *  2. Subnet scan fallback: REST probe (POST /sony/system) + Simple IP control (TCP 20060)
 */
const dgram = require('dgram');
const os = require('os');
const dns = require('dns');
const net = require('net');
const { Bravia, BraviaError } = require('./bravia');

/* ---------------------------- mDNS -------------------------------- */

function encodeDnsName(name) {
  const parts = name.replace(/\.$/, '').split('.');
  const chunks = [];
  for (const p of parts) {
    const b = Buffer.from(p, 'utf8');
    chunks.push(Buffer.from([b.length]), b);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

function buildMdnsQuery(typeName) {
  const qname = Buffer.from(typeName, 'utf8');
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0);        // id
  header.writeUInt16BE(0, 2);        // flags: standard query
  header.writeUInt16BE(1, 4);        // questions
  header.writeUInt16BE(0, 6);        // answers
  header.writeUInt16BE(0, 8);        // authority
  header.writeUInt16BE(0, 10);       // additional
  return Buffer.concat([header, encodeDnsName(typeName), Buffer.from([0, 12, 0, 1])]); // PTR, IN
}

/**
 * DNS ismini cozumler (RFC 1035 §3.1 + compression).
 *
 * ONEMLI: donen `offset`, isimin BITTIGI akis konumudur. Compression
 * pointer kullanildiysa pointer'in bittigi konum (cur+2), kullanilmadiysa
 * bitiren 0 baytinın sonrasi. Eski sürüm `end` degerini yalnizca pointer
 * dalinda güncelliyordu; duz isimlerde BAŞLANGIÇ ofsetini döndürüyordu.
 * Bu, parseMdnsMessage'in tüm kayıtları yanlış konumdan okumasına ve
 * RangeError'a yol açıyordu — bkz. test/mdns.test.js
 */
function parseDnsName(buf, offset) {
  const labels = [];
  let end = offset;   // isimden sonraki akış konumu
  let cur = offset;
  const seenPtr = new Set();
  let jumps = 0;
  while (true) {
    if (cur >= buf.length || jumps > 16) break;
    const byte = buf[cur];
    if (byte === 0) {
      cur += 1;
      if (end === offset) end = cur;   // duz isim: bitis = 0 baytin sonrasi
      break;
    }
    if ((byte & 0xc0) === 0xc0) {
      if (cur + 1 >= buf.length) break;
      if (jumps === 0) end = cur + 2;   // pointer'in bittigi konum
      const pointer = ((byte & 0x3f) << 8) | buf[cur + 1];
      // ONEMLI: zincirleme pointer GECERLIDIR. Gerçek mDNS paketlerinde
      // instance adi "KD-55X8505C" + pointer("_androidtvremote2._tcp.local")
      // seklinde yazilir; o pointer'in hedefi de kendi icinde pointer
      // icerabilir. Yalnizca AYNI hedefe ikinci kez gidiliyorsa (gerçek
      // dongu) duruyoruz. Eski surum ikinci pointer'da break ediyordu ve
      // ismi "KD-55X8505C" diye kirpiyordu.
      if (seenPtr.has(pointer)) break;
      seenPtr.add(pointer);
      cur = pointer;
      jumps += 1;
      continue;
    }
    cur += 1;
    const l = byte;
    if (cur + l > buf.length) break;
    labels.push(buf.slice(cur, cur + l).toString('utf8'));
    cur += l;
  }
  return { name: labels.join('.'), offset: end };
}

function parseMdnsMessage(buf) {
  const records = [];
  let offset = 12;
  const qdcount = buf.readUInt16BE(4);
  const ancount = buf.readUInt16BE(6);
  const nscount = buf.readUInt16BE(8);
  const arcount = buf.readUInt16BE(10);
  const total = qdcount + ancount + nscount + arcount;

  for (let i = 0; i < total; i++) {
    const isQuestion = i < qdcount;
    const { name, offset: afterName } = parseDnsName(buf, offset);
    offset = afterName;
    if (isQuestion) { offset += 4; continue; }   // QTYPE + QCLASS

    // Kisilmis/bozuk pakete karsi sinir kontrolu
    if (offset + 10 > buf.length) break;
    const type = buf.readUInt16BE(offset);
    const rdlen = buf.readUInt16BE(offset + 8);
    const rdataStart = offset + 10;
    const rdataEnd = Math.min(rdataStart + rdlen, buf.length);
    // ONEMLI: rdata compression pointer icerabilir; biz yine de rdlen kadar
    // ilerliyoruz (RFC geregi). Pointer'a bakmaksizin.
    offset = rdataEnd;

    if (type === 12 && rdataEnd > rdataStart) {          // PTR
      let inst = '';
      try { inst = parseDnsName(buf, rdataStart).name; } catch {}
      records.push({ type: 'PTR', name, rdata: inst });
    } else if (type === 33 && rdataEnd >= rdataStart + 6) {  // SRV
      const port = buf.readUInt16BE(rdataStart + 4);
      // Hedef ismi buf'tan okuyoruz (rdata diliminden değil) ki içindeki
      // compression pointer'ler dogru çalışsın.
      let target = '';
      try { target = parseDnsName(buf, rdataStart + 6).name; } catch {}
      records.push({ type: 'SRV', name, port, target });
    } else if (type === 1 && rdlen === 4) {               // A
      records.push({ type: 'A', name, ip: [...buf.slice(rdataStart, rdataEnd)].join('.') });
    } else if (type === 28 && rdlen === 16) {             // AAAA
      records.push({
        type: 'AAAA', name,
        ip6: [...buf.slice(rdataStart, rdataEnd)].map((b) => b.toString(16).padStart(2, '0')).join(':')
      });
    }
  }
  return records;
}

/**hostname karsilastirma icin normalize: nokta-only + kucuk harf. */
function normHost(s) {
  return String(s || '').replace(/\.$/, '').toLowerCase();
}

class MdnsBrowser {
  constructor(onFound, { types = null, durationMs = 3000 } = {}) {
    this.onFound = onFound;
    this.types = types || ['_ip-control._tcp.local.', '_androidtvremote2._tcp.local.', '_sony._tcp.local.'];
    this.durationMs = durationMs;
    this.found = new Map(); // instance name -> {type, target, port, ip}
    this.ips = new Map();
    // Sira onemli olmamali: mDNS yanitlari PTR/SRV/A'yi ayri paketlerde
    // gonderebilir ve A, SRV'den ONCE gelebilir. Ikisini de tampona alip
    // gelince eslestiriyoruz.
    this.ptrInstances = new Map(); // instance (lower) -> servis tipi
    this.aRecords = new Map();      // host (lower) -> ip
    this._sock = dgram.createSocket('udp4');
    this._stopTimer = null;
    this._requery = null;
  }

  start() {
    const sock = this._sock;
    sock.on('error', (e) => this._debug(e.message));
    sock.on('message', (msg, rinfo) => this._onMessage(msg));
    sock.bind(0, '0.0.0.0', () => {
      try {
        sock.setBroadcast(true);
        sock.addMembership('224.0.0.251', '0.0.0.0');
      } catch {}
      this._sendQueries();
    });
    this._requery = setInterval(() => this._sendQueries(), 1500);
    this._stopTimer = setTimeout(() => this.stop(), this.durationMs);
    return this;
  }

  _debug() {}

  _sendQueries() {
    try {
      for (const t of this.types) {
        this._sock.send(buildMdnsQuery(t), 5353, '224.0.0.251', () => {});
      }
    } catch {}
  }

  _onMessage(buf) {
    let records;
    try { records = parseMdnsMessage(buf); } catch { return; }

    // 1) PTR'ler: instance -> servis tipi (SRV gelmezse tip bilgisi buradan)
    for (const r of records) {
      if (r.type !== 'PTR' || !r.rdata) continue;
      const inst = normHost(r.rdata);
      if (!this.ptrInstances.has(inst)) {
        // "Bravia 1._ip-control._tcp.local" -> "_ip-control._tcp"
        // ONEMLI: instance adi birden çok etiket içerebilir ("Salon Bravia 1."),
        // bu yüzden slice(0,3) yerine "_" ile başlayan ilk etiketten itibaren
        // aliyoruz.
        const parts = r.rdata.replace(/\.$/, '').split('.');
        const idx = parts.findIndex((p) => p.startsWith('_'));
        const svc = (idx >= 0 && idx + 1 < parts.length)
          ? parts.slice(idx, idx + 2).join('.')
          : r.rdata;
        this.ptrInstances.set(inst, svc);
      }
    }

    // 2) SRV'ler: daha once tamponlanmis A kaydiyla eslesirse HEMEN yay
    for (const r of records) {
      if (r.type !== 'SRV') continue;
      const inst = r.name;
      const prev = this.found.get(inst);
      const entry = prev || {
        type: this.ptrInstances.get(normHost(inst)) || '',
        target: r.target,
        port: r.port,
        ip: null
      };
      entry.target = r.target;
      entry.port = r.port;
      this.found.set(inst, entry);

      const tKey = normHost(r.target);
      if (!entry.ip && this.aRecords.has(tKey)) {
        entry.ip = this.aRecords.get(tKey);
        this._emit(entry);
      }
    }

    // 3) A kayitlari: tampona al, eslesen SRV varsa yay
    for (const r of records) {
      if (r.type !== 'A') continue;
      const key = normHost(r.name);
      if (!this.aRecords.has(key)) this.aRecords.set(key, r.ip);
      for (const v of this.found.values()) {
        if (!v.ip && v.target && normHost(v.target) === key) {
          v.ip = r.ip;
          this._emit(v);
        }
      }
    }
  }

  _emit(entry) {
    if (!entry.ip) return;
    if (this.ips.has(entry.ip)) return;
    this.ips.set(entry.ip, true);
    this.onFound({ ip: entry.ip, instance: null, via: 'mdns', serviceType: entry.type, port: entry.port });
  }

  results() {
    return [...this.found.values()].filter((v) => v.ip);
  }

  stop() {
    if (this._stopTimer) clearTimeout(this._stopTimer);
    if (this._requery) clearInterval(this._requery);
    try { this._sock.close(); } catch {}
  }
}

/* ------------------------- subnet scan ----------------------------- */

/**
 * Sanal köprü/tunnel arabirimleri gerçek LAN değildir. docker0 (172.17.0.1/16)
 * özellikle sorunlu: geniş /16 olduğu için doğru sayılamaz ve taramak
 * 65534 adreslik ağın sadece bir /24'lük parçasını tarar.
 */
const VIRTUAL_IFACE = /^(docker|br-|veth|virbr|zt|tailscale|utun|bridge|vmnet|pan|tun|tap)/i;

function getLanSubnets() {
  const ifaces = os.networkInterfaces();
  const subnets = [];
  for (const name of Object.keys(ifaces)) {
    if (VIRTUAL_IFACE.test(name)) continue; // docker0, br-xxxx, veth*, virbr*, ...
    for (const info of ifaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal) {
        const ipParts = info.address.split('.').map(Number);
        const maskParts = (info.cidr || '24').toString().split('/');
        const prefix = parseInt(maskParts[1], 10) || 24;
        // Yalnızca /24 ve daha dar ağlar doğru sayılabilir. /23 ve geniş
        // ağlar (VPN /16, docker /16) 65534 adresin yalnızca 254'ünü
        // tarattığı için atlanır — bkz. test/discovery.test.js
        if (prefix < 24 || prefix > 28) continue;
        const base = ipParts.slice(0, 3);
        const first = ipParts[0];
        const priority = (first === 192 || first === 10) ? 0 : 1; // 192.168/10 önce
        subnets.push({ base: base.join('.'), prefix, self: info.address, priority });
      }
    }
  }
  // Fallback: guess /24 from first non-internal, non-virtual IPv4
  if (!subnets.length) {
    for (const name of Object.keys(ifaces)) {
      if (VIRTUAL_IFACE.test(name)) continue;
      for (const info of ifaces[name] || []) {
        if (info.family === 'IPv4' && !info.internal) {
          const [a, b, c] = info.address.split('.');
          subnets.push({ base: `${a}.${b}.${c}`, prefix: 24, self: info.address, priority: 1 });
        }
      }
    }
  }
  subnets.sort((x, y) => (x.priority || 0) - (y.priority || 0));
  return subnets;
}

/**
 * Alt ağın taranacak host adresleri.
 *
 * /24 için: .1 .. .254 (ağ ve broadcast hariç).
 * /25../28 için: self IP'nin bulunduğu BLOĞUN host adresleri. Eski sürüm
 * ağ adresini hiç hesaba katmıyordu; örn. 203.0.113.200/26 için .1..62
 * üretiyordu, oysa doğru blok .193..254'tür. bkz. test/discovery.test.js
 */
function candidateIps(subnet) {
  const ips = [];
  const prefix = subnet.prefix;

  if (prefix <= 24) {
    const [a, b, c] = subnet.base.split('.').map(Number);
    for (let i = 1; i <= 254; i++) ips.push(`${a}.${b}.${c}.${i}`);
    return ips;
  }

  // /25 - /28: self IP'den ağ adresini hesapla, o bloğun hostlerini üret.
  const selfParts = String(subnet.self || `${subnet.base}.1`).split('.').map(Number);
  const ipInt = selfParts[0] * 16777216 + selfParts[1] * 65536 + selfParts[2] * 256 + selfParts[3];
  const block = Math.pow(2, 32 - prefix);          // /25 -> 128, /28 -> 16
  const netInt = Math.floor(ipInt / block) * block; // ağ adresi
  for (let i = 1; i < block - 1; i++) {             // ağ ve broadcast hariç
    const v = netInt + i;
    ips.push(
      `${Math.floor(v / 16777216) % 256}.${Math.floor(v / 65536) % 256}.` +
      `${Math.floor(v / 256) % 256}.${v % 256}`
    );
  }
  return ips;
}

/** Probe one IP with REST + Simple IP control. Resolves to result or null. */
async function probeIp(ip, psk = '', timeoutMs = 1800) {
  try {
    const d = await Bravia.detect(ip, { psk, port: 80, simplePort: 20060, timeoutMs });
    let name = ip;
    try {
      const r = await Promise.race([
        dns.promises.reverse(ip),
        new Promise((res) => setTimeout(res, 250))
      ]);
      if (Array.isArray(r) && r[0] && !/\.local\.?$/i.test(r[0])) name = r[0];
    } catch {}
    return { ip, name, mode: d.mode, needsPsk: d.needsPsk, power: d.power, via: 'scan' };
  } catch {
    return null;
  }
}

/** Extra IPs for scanning (comma-separated), e.g. SCAN_EXTRA_IPS=127.0.0.1,192.168.1.50 */
function extraIpsFromEnv() {
  const raw = (process.env.SCAN_EXTRA_IPS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return raw.filter((ip) => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && ip.split('.').every((p) => Number(p) <= 255));
}

async function scanSubnet({ onProgress, limit = 254, timeoutMs = 1800 } = {}) {
  const subnets = getLanSubnets();
  const results = [];
  const seen = new Set();
  // Öncelikli/ek IP'ler (test veya bilinen adresler) önce taransın
  for (const ip of extraIpsFromEnv()) {
    if (seen.has(ip)) continue;
    const r = await probeIp(ip, '', timeoutMs);
    if (r) { results.push(r); seen.add(ip); }
    if (onProgress) onProgress({ done: 1, total: 1, extra: ip });
  }
  for (const subnet of subnets.slice(0, 3)) {
    const ips = candidateIps(subnet).filter((ip) => ip !== subnet.self && !seen.has(ip)).slice(0, limit);
    let done = 0;
    const batch = 48;
    for (let i = 0; i < ips.length; i += batch) {
      const chunk = ips.slice(i, i + batch);
      const settled = await Promise.allSettled(chunk.map((ip) => probeIp(ip, '', timeoutMs)));
      settled.forEach((s, j) => {
        if (s.value) {
          results.push(s.value);
          seen.add(chunk[j]);
        }
        done += 1;
        if (onProgress) onProgress({ done, total: ips.length });
      });
    }
  }
  return results;
}

module.exports = {
  MdnsBrowser, scanSubnet, getLanSubnets, candidateIps, probeIp,
  // Saf mDNS fonksiyonlari — test edilebilirlik icin disa actilir (P2-14).
  // BKZ. test/mdns.test.js
  encodeDnsName, buildMdnsQuery, parseDnsName, parseMdnsMessage
};
