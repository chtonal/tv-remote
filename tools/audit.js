'use strict';
/**
 * AUDIT — otomatik statik denetim koşturucusu (sürekli denetim sisteminin
 * otomatikleştirilebilir kısmı; protokol ve döngü kuralı: bak AUDIT.md).
 *
 * Neden: commit öncesi denetimlerde HER turda yeni hata çıktı (5 turda 16 hata).
 * Bu yüzden denetim tur-tur-e ve DÖNGÜSEL hale getirildi. Bu araç, elle yapılan
 * turlardan otomatikleştirilebilir olanları tek komutta koşar:
 *
 *   npm run audit              # rapor + CI için exit code (0 = temiz)
 *   node tools/audit.js --verbose
 *
 * DİNAMİK turlar (fuzz, race, çökme yüzeyi, API siyah-kutu, kimlik DoS)
 * `npm test` içindeki regresyon testleriyle zaten otomatiktir:
 *   test/api-input · test/auth-crash · test/bravia-execute · test/mdns · test/store
 *
 * Kapsanan statik kontroller:
 *   1. syntax         — tüm .js (node --check) + .sh (bash -n)
 *   2. doc-integrity  — *.md code-fence dengesi + trailing newline
 *   3. config-hygiene — .gitignore/.gitattributes/LICENSE/CI kalitesi
 *   4. regression     — ana regresyon test dosyaları mevcut mu
 *   5. secrets        — izlenen dosyalarda gerçek MAC (FAIL) / özel-IP (WARN)
 *
 * Çıkış: 0 = hata yok; 1 = en az bir FAIL. WARN'lar exit code'u etkilemez
 * (yeniden gözden geçirme yardımcısı; gerçek veri zaten .gitignore'lu data/).
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const VERBOSE = process.argv.includes('--verbose');
const EXCLUDE_DIRS = new Set(['node_modules', '.git', 'data', 'certs']);

/* ------------------------------ durum ------------------------------ */
const state = { failures: 0, warnings: 0, checks: 0 };
function pass(msg) { state.checks++; console.log('  ✓ ' + msg); }
function fail(msg) { state.checks++; state.failures++; console.log('  ✗ FAIL  ' + msg); }
function warn(msg) { state.warnings++; console.log('  ⚠ WARN  ' + msg); }
function info(msg) { console.log('    ' + msg); }
function section(name) { console.log('\n── ' + name + ' ' + '─'.repeat(Math.max(0, 46 - name.length))); }

/* --------------------------- dosya gezgini -------------------------- */
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}
function filesWithExt(exts) {
  const all = walk(ROOT);
  const lower = exts.map((e) => e.toLowerCase());
  return all.filter((f) => lower.includes(path.extname(f).toLowerCase()));
}

/* --------------------------- 1. syntax ----------------------------- */
function checkSyntax() {
  section('1. syntax');
  const js = filesWithExt(['.js']);
  const sh = filesWithExt(['.sh']);
  let bad = 0;
  for (const f of js) {
    try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); }
    catch (e) { bad++; fail('node --check ' + path.relative(ROOT, f) + ': ' + String(e.message).split('\n')[0]); }
  }
  for (const f of sh) {
    try { execFileSync('bash', ['-n', f], { stdio: 'pipe' }); }
    catch (e) { bad++; fail('bash -n ' + path.relative(ROOT, f) + ': ' + String(e.message).split('\n')[0]); }
  }
  if (bad === 0) pass(`syntax: ${js.length} .js + ${sh.length} .sh temiz`);
}

/* ------------------------ 2. doc-integrity ------------------------- */
function checkDocIntegrity() {
  section('2. doc-integrity (markdown)');
  const mds = filesWithExt(['.md']);
  let fenceBad = 0, nlBad = 0;
  for (const f of mds) {
    const rel = path.relative(ROOT, f);
    const raw = fs.readFileSync(f, 'utf8');
    // fence dengesi: ``` (opsiyonel > blockquote ön eki) satırları çift olmalı
    const fences = raw.split('\n').filter((l) => /^\s*>?\s*```/.test(l)).length;
    if (fences % 2 !== 0) { fenceBad++; fail(`${rel}: code-fence sayısı tek (${fences}) — kapanmamış blok`); }
    // trailing newline
    if (raw.length > 0 && !raw.endsWith('\n')) { nlBad++; fail(`${rel}: trailing newline yok`); }
  }
  if (fenceBad === 0 && nlBad === 0) pass(`doc-integrity: ${mds.length} .md fence dengeli + newline`);
}

/* ------------------------- 3. config-hygiene ------------------------ */
function checkConfigHygiene() {
  section('3. config-hygiene');
  const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return null; } };

  // .gitignore: gerçek veri + gizli anahtarlar kapalı olmalı
  const gi = read('.gitignore');
  if (gi === null) fail('.gitignore yok');
  else {
    for (const needle of ['data/', 'certs/', '*.pem', '*.key']) {
      if (gi.split('\n').some((l) => l.trim() === needle)) pass(`.gitignore içeriyor: ${needle}`);
      else fail(`.gitignore eksik: ${needle} (veri/anahtar sızabilir)`);
    }
  }

  // .gitattributes: satır sonu tutarlılığı
  const ga = read('.gitattributes');
  if (ga === null) fail('.gitattributes yok (CRLF/LF karışıklığı riski)');
  else if (/text=auto/.test(ga)) pass('.gitattributes: text=auto mevcut');
  else fail('.gitattributes: text=auto deseni yok');

  // LICENSE
  if (read('LICENSE') !== null || read('LICENSE.md') !== null || read('LICENCE') !== null) pass('LICENSE mevcut');
  else fail('LICENSE yok (package.json MIT diyor ama liset dosyası yok)');

  // CI: push tetikleyicisi main/master dinlemeli (defaultBranch uyumsuzluğu)
  const wfDir = path.join(ROOT, '.github', 'workflows');
  let wfFiles = [];
  try { wfFiles = fs.readdirSync(wfDir).filter((f) => /\.ya?ml$/.test(f)).map((f) => path.join(wfDir, f)); } catch {}
  if (wfFiles.length === 0) warn('.github/workflows yok (CI tanımlı değil)');
  else {
    const anyMain = wfFiles.some((f) => /(?:^|\s)-\s*['"]?(main|master)['"]?\s*$/m.test(fs.readFileSync(f, 'utf8')) || /\b(main|master)\b/.test(fs.readFileSync(f, 'utf8')));
    if (anyMain) pass(`CI: ${wfFiles.length} workflow, main/master tetikleyicisi var`);
    else warn('CI: workflow bulundu ama main/master tetikleyicisi doğrulanamadı');
  }

  // package.json ↔ package-lock.json version tutarlılığı (tur 2 / pass 2):
  // package.json bump'lanıp lock güncellenmezse lock STALE kalır (commit'te
  // çelişki). Zero-dep projede lock minimal ama version alanları eşleşmeli.
  try {
    const pj = JSON.parse(read('package.json') || '{}');
    const plRaw = read('package-lock.json');
    if (plRaw !== null) {
      const pl = JSON.parse(plRaw);
      if (pj.version && pl.version && pj.version !== pl.version) {
        fail(`package-lock.json version (${pl.version}) ≠ package.json (${pj.version}) — lock stale`);
      } else {
        pass(`package.json ↔ package-lock.json version eşleşiyor (${pj.version})`);
      }
    }
  } catch (e) {
    warn(`version-sync kontrolü atlandı: ${e.message}`);
  }
}

/* --------------------------- 4. regression -------------------------- */
function checkRegression() {
  section('4. regression test kapsama');
  // Bu dosyalar geçmiş denetim turlarında bulunan hataların KALICI bekçileri.
  const required = [
    'api-input.test.js',        // giriş doğrulama + race (tur 4)
    'auth-crash.test.js',       // kimlik DoS / URIError (tur 5)
    'auth-rate-limit.test.js',  // rate-limit bypass: yanlış credential her uçta sayılır (tur 11)
    'auth-session.test.js',     // cookie bayrakları: Secure/HttpOnly/SameSite (tur 11)
    'bravia-execute.test.js',   // prototype-chain (tur 5)
    'crash-surface.test.js',    // proses-seviyesi uncaught/rejection safety-net (tur 9)
    'frontend-xss.test.js',     // err.message innerHTML → textContent (tur 15)
    'listener-leaks.test.js',   // graceful shutdown + SSE havuz temizliği (tur 17)
    'macro-engine.test.js',     // adım doğrulama + delayMs clamp (tur 14)
    'mdns.test.js',             // mDNS parser fuzz (tur 3)
    'network-protocol.test.js', // TV yanıtı Array.isArray guard (tur 13)
    'path-traversal.test.js',   // statik allowlist + containment (tur 16)
    'sse-resources.test.js',    // SSE backpressure + max clients + timeout (tur 12)
    'simple-ip-exhaustion.test.js', // basit-IP yanıt tamponu tavanı — bellek tükenmesi (tur 12)
    'store.test.js',            // şema koruması (tur 3)
    'discovery.test.js', 'tables.test.js', 'ircc-reference.test.js',
  ];
  const testDir = path.join(ROOT, 'test');
  let present = fs.existsSync(testDir) ? fs.readdirSync(testDir) : [];
  let missing = 0;
  for (const r of required) {
    if (present.includes(r)) pass(`regresyon testi mevcut: test/${r}`);
    else { missing++; fail(`regresyon testi EKSİK: test/${r} (bulunan hata geri dönebilir)`); }
  }
  if (missing === 0) info(`toplam ${required.length} kritik regresyon dosyası mevcut`);
}

/* --------------------------- 5. secrets ----------------------------- */
/* MAC'yi "gerçek sızıntı mı, sentetik örnek mi" diye ayır.
   IEEE 802: ilk oktetin 1. biti (0x02) = "locally administered" → SENTETİK
   (02:, 06:, 0A:, 12: … gibi example/test MAC'leri). Gerçek cihaz MAC'leri
   vendor-OUI kullanır ve bu bit TEMİZDİR → şüpheli (FAIL). Açıkça test
   example'ları (DE:AD:BE:EF…) da benign. */
const BENIGN_MAC = /^(DE:AD:BE:EF|AA:BB:CC|00:00:00|FF:FF:FF|12:34:56)/i;
function macIsBenign(mac) {
  if (BENIGN_MAC.test(mac)) return true;
  const first = parseInt(mac.slice(0, 2), 16);
  return Number.isFinite(first) && (first & 0x02) !== 0;   // locally administered
}
const BENIGN_IP = new Set(['192.168.1.1', '192.168.0.1', '10.0.0.1', '192.168.1.50', '172.16.0.1', '0.0.0.0']);
const TEXT_EXT = ['.js', '.md', '.json', '.yml', '.yaml', '.html', '.sh', '.txt', '.css', '.bat'];
const TEXT_NAMES = ['.gitignore', '.gitattributes', '.env.example', 'Dockerfile'];

function checkSecrets() {
  section('5. secrets (gerçek kimlik taraması)');
  const all = walk(ROOT);
  const textFiles = all.filter((f) => {
    const base = path.basename(f);
    if (TEXT_NAMES.includes(base)) return true;
    const ext = path.extname(f).toLowerCase();
    return TEXT_EXT.includes(ext);
  });
  const macRe = /([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}/g;
  const privRe = /\b(192\.168|10|172\.(?:1[6-9]|2[0-9]|3[01]))\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g;
  let macBad = 0, ipWarn = 0;
  for (const f of textFiles) {
    const rel = path.relative(ROOT, f);
    let raw;
    try { raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const m of raw.match(macRe) || []) {
      if (!macIsBenign(m)) { macBad++; fail(`olası GERÇEK MAC ${rel}: ${m}`); }
    }
    for (const m of raw.match(privRe) || []) {
      // jenerik placeholder (192.168.x.x) ve bilinen örnekler hariç
      if (/\bx\b/i.test(m)) continue;
      if (BENIGN_IP.has(m)) continue;
      ipWarn++; warn(`özel-IP ${rel}: ${m} (gerçek veri mi, jenerik örnek mi? gözden geçir)`);
    }
  }
  if (macBad === 0) pass(`secrets: ${textFiles.length} metin dosyasında gerçek-MAC imzası yok`);
  if (ipWarn > 0) info(`not: ${ipWarn} özel-IP örneği gözden geçirme için işaretlendi (WARN, exit code'u etkilemez)`);
}

/* --------------------------- orkestrasyon -------------------------- */
function audit() {
  state.failures = 0; state.warnings = 0; state.checks = 0;   // tekrar çağrılabilirlik
  console.log('='.repeat(52));
  console.log('TvRemote — otomatik statik denetim (tools/audit.js)');
  console.log('='.repeat(52));
  checkSyntax();
  checkDocIntegrity();
  checkConfigHygiene();
  checkRegression();
  checkSecrets();
  console.log('\n' + '='.repeat(52));
  console.log(state.failures === 0
    ? `SONUC: ${state.checks} kontrol, HATA YOK ✓  (${state.warnings} uyarı)`
    : `SONUC: ${state.failures} HATA ✗  (${state.warnings} uyarı, ${state.checks} kontrol)`);
  console.log('Dinamik turlar: npm test   |   Protokol + döngü kuralı: AUDIT.md');
  console.log('='.repeat(52));
  return { failures: state.failures, warnings: state.warnings, checks: state.checks };
}

module.exports = { audit };

if (require.main === module) {
  const r = audit();
  process.exit(r.failures === 0 ? 0 : 1);
}