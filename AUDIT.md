# Denetim Protokolü (AUDIT)

> Bu proje, commit öncesi **sürekli ve döngüsel denetim** ile güvenli hale getirilir.
> Her denetim turu **farklı** bir yol/yöntem kullanır; tüm yöntemler bittiğinde
> başa dönülür. Sebep: **5 turda 16 gerçek hata** bulundu — her geçiş yeni şey
> ortaya çıkarıyor. **Kural: hatalar varken `git commit` çalıştırılmaz.**

## 1. Felsefe

- Tek seferlik denetim yetersizdir. Her turda (statik okuma, canlı fuzz, eşzamanlılık,
  çökme yüzeyi, prototype sorguları…) **yeni** hata çıktı. Bu yüzden denetim ad-hoc
  yerine **kalıcı bir protokole** bağlandı.
- Her tur **farklı bir zemin** alır; aynı zemini tekrarlamak körlüğü kaçırır.
- Turlar **döngüsel**: katalog tamamlanınca 1. tura dönülür. Kod değişimi + yeni
  bulgular her pass'ta yeni sorun yüzeye çıkarır (16 hata bunu kanıtladı).
- Otomatikleştirilebilir turlar **araç/test'e** çevrilir → her pass'ta yeniden koşılır
  (`npm run audit`, `npm test`). Elle turlar bu dosyada işaretlenir.

## 2. Git-commit kapısı (ZORUNLU)

Commit yalnızca şu üçü aynı anda sağlandığında çalıştırılır:

1. `npm run audit` → **0 FAIL** (statik: syntax · doc-integrity · config-hygiene ·
   regresyon-kapsam · secrets)
2. `npm test` → **tüm testler geçer** (dinamik: parser-fuzz · data-resilience ·
   api-blackbox · concurrency-race · crash-surface · prototype-injection)
3. Bu dosyadaki **tur kataloğu**ndaki yöntemlerin tümü `done` + **0 açık hata**

Tek komutla: **`npm run gate`** ( = `npm run audit && npm test` )

> **FAIL** commit'i bloklar. **WARN** gözden geçirme yardımcısıdır, bloklamaz
> (ör. birim-test fixture IP'si). Kapının otoritesi `failures === 0`'dır.

## 3. Yöntem kataloğu (denetim turları)

| # | Yöntem | Ne tarar | Otomasyon | Durum |
|---|--------|----------|-----------|-------|
| 1 | `static-secrets` | gerçek IP/MAC/seri/PSK sızıntısı | `audit` §5 + `npm test` | ✅ done |
| 2 | `config-hygiene` | .gitignore · .gitattributes · CI · LICENSE | `audit` §3 | ✅ done |
| 3 | `doc-integrity` | README/ROADMAP doğruluğu · markdown fence | `audit` §2 + manual | ✅ done |
| 4 | `regression-coverage` | kritik regresyon test dosyaları mevcut | `audit` §4 + `npm test` | ✅ done |
| 5 | `parser-fuzz` | mDNS/JSON/IRCC ayrıştırıcı → bozuk girdi | `test/mdns` | ✅ done |
| 6 | `data-resilience` | bozuk/yanlış-tip veri dosyası · şema koruması | `test/store` | ✅ done |
| 7 | `api-blackbox` | adversarial HTTP · giriş doğrulama · HTTP semantiği | `test/api-input` | ✅ done |
| 8 | `concurrency-race` | eşzamanlı op · TOCTOU · kopya kayıt | `test/api-input` | ✅ done |
| 9 | `crash-surface` | fırlatan yerleşikler · yakalanmayan yol · proces kararlılığı | `test/auth-crash` | ✅ done |
| 10 | `prototype-injection` | hasOwnProperty · `__proto__` · pollution | `test/bravia-execute` | ✅ done |
| 11 | `auth-session` | PIN/cookie/timing-safe · login rate-limit | `test/auth-crash` + `test/auth-session` | ✅ done |
| 12 | `resource-exhaustion` | SSE bağlantı sınırı · slowloris · server timeout · fd/memory sızıntısı | `test/sse-resources` + canlı | ✅ done |
| 13 | `network-protocol` | Bravia yanıt ayrıştırma · sahte/bozuk TV yanıtı · socket timeout | `test/network-protocol` + canlı | ✅ done |
| 14 | `macro-engine` | bozuk makro adımı · döngü/özyineleme güvenliği | `test/macro-engine` + canlı | ✅ done |
| 15 | `frontend-xss` | `public/app.js` innerHTML/enjeksiyon · kullanıcı verisi render | `test/frontend-xss` + canlı | ✅ done |
| 16 | `path-traversal` | statik sunum · `path.normalize` bypass · allowlist | `test/path-traversal` + canlı | ✅ done |
| 17 | `listener-leaks` | setInterval/socket/listener temizliği (kapanış + istek başına) | `test/listener-leaks` + canlı | ✅ done |
| 18 | `git-readiness` | commit kapısı · hook'lar · ne commit'e gidecek | `audit` §3 + gate | ✅ done |

**Döngü kuralı:** 1 → 18 sırayla koş. 18'den sonra **1'e dön** (yeni pass). Her
pass'ta önce `pending`/`kısmi` olanları bitir, sonra `done` olanları **taze gözle**
yeniden değerlendir ( kod değişimleri + yeni bulgular eski "temiz" sonuçları geçersiz
kılar ). Bu dosyadaki §6 günlüğü her pass'ta genişletilir.

## 4. Şiddet tanımları

| Seviye | Anlam | Commit'i bloklar mı |
|--------|-------|---------------------|
| 🔴 **FAIL / kritik** | güvenlik · data-bütünlüğü · çökme · sızıntı | **EVET** |
| 🟠 **FAIL / orta** | yanlış davranış · HTTP semantiği · yapılandırma | **EVET** |
| 🟡 **FAIL / düşük** | doküman · tutarlılık · estetik | **EVET** |
| ⚪ **WARN** | gözden geçirme yardımcısı (ör. test fixture) | hayır |

## 5. Çalıştırma

```bash
npm run audit   # statik turlar (hızlı, ~1sn)    → tools/audit.js
npm test        # dinamik regresyon turları (~5sn) → test/*.test.js
npm run gate    # ikisi birlikte = commit kapısı
```

Elle turlar (12-17) için: ilgili zemine canlı/prob saldırı yap, bulguyu §6'ya ekle,
düzelt, regresyon testi yaz, sonra `npm run gate` ile kapayı doğrula.

## 6. Hata günlüğü (bulunan → düzeltilen)

| Tur | Hata | Şiddet | Düzeltme | Regresyon |
|-----|------|--------|----------|-----------|
| 1 | gerçek MAC/seri/IP 24 yerde sızıyordu | 🔴 | RFC 5737 `203.0.113.x`e sanitize | `audit` §5 |
| 1 | CI hiç tetiklenmezdi (defaultBranch) | 🔴 | workflow `main`+`master` dinler | `audit` §3 |
| 1 | bundle ID uyuşmazlığı | 🟠 | `project.yml` ↔ workflow eşit | — |
| 1 | `.gitignore` boşlukları (certs/*.pem/*.key) | 🟠 | eklendi | `audit` §3 |
| 1 | `.gitattributes` yoktu | 🟡 | eklendi | `audit` §3 |
| 2 | LICENSE yoktu | 🟠 | MIT eklendi | `audit` §3 |
| 2 | README bu oturum özelliklerini içermiyordu | 🟡 | 8 bölüm güncellendi | — |
| 2 | `.gitattributes` desen hatası (yanlış eşleşme) | 🟡 | kökle çapalandı (`/README.md`) | `audit` §2 |
| 3 | store tip uyumsuzluğunda 500 | 🔴 | şema koruması (`.bad` + varsayılan) | `test/store` |
| 3 | mDNS fuzz sözleşmesi test edilmemişti | 🟡 | 8000 paket regresyonu | `test/mdns` |
| 3 | ROADMAP bozuk markdown + yetim içerik | 🟡 | fence/onay/artık düzeltildi | `audit` §2 |
| 4 | port/isim/psk doğrulanmıyordu → çöp veri | 🔴 | `coercePort`/`coerceStr` → 400 | `test/api-input` |
| 4 | geçersiz IP 502 döndürüyordu (olmalı 400) | 🟠 | `err.status` önceliği | `test/api-input` |
| 4 | eşzamanlı ekleme race → kopya kayıt | 🔴 | `pendingIpAdds` guard + 409 | `test/api-input` |
| 5 | bozuk cookie → sunucu çökmesi (DoS) | 🔴 | `decodeURIComponent` try/catch + `onRequest` safety-net | `test/auth-crash` |
| 5 | prototype-chain → çöp IRCC TV'ye | 🟠 | `Object.hasOwn(IRCC, action)` | `test/bravia-execute` |
| 12 | SSE backpressure leak (okumayan istemci buffer'ı) | 🟠 | `writableLength` eşiği + `dropSseClient` | `test/sse-resources` |
| 12 | SSE bağlantı sınırı yoktu (fd/bellek spam) | 🟡 | `SSE_MAX_CLIENTS` + 503 | `test/sse-resources` |
| 12 | server timeout'ları explicit değildi (slowloris) | 🟡 | `requestTimeout`/`headersTimeout`/`keepAliveTimeout` | canlı prob |
| 13 | getState: TV yanıtı dizi varsayımı → TypeError, TV "offline" | 🟠 | `Array.isArray` guard'ları (5 erişim) | `test/network-protocol` |
| 14 | makro adımları doğrulanmıyordu + delayMs sınırsız → kilitlenme | 🟠 | `validateMacroSteps` + runMacro clamp | `test/macro-engine` |
| 15 | err.message innerHTML'e gömülüyordu (TV-kontrollü) → XSS | 🟠 | textContent'e çevrildi (app.js 318/502) | `test/frontend-xss` |
| 16 | `startsWith(PUBLIC_DIR)` prefix-override (latent, allowlist maskeliyor) | 🟡 | `PUBLIC_DIR + path.sep` containment | `test/path-traversal` |
| 17 | lifecycle sağlam; mDNS bayrağı start-throw'da takılı kalırdı (latent) | 🟡 | `startMdns` try/catch + reset | `test/listener-leaks` |
| 11 | PIN cookie'sinde `Secure` yoktu (TLS'de downgrade/MITM riski) | 🟡 | `pinCookieAttrs` koşullu Secure | `test/auth-session` |
| 1·p2 | gerçek TV adları (data/tvs.json ile birebir) tracked dosyalara sızmış | 🟡 | jenerikleşti (Test/Yedek TV) | manuel çapraz-kontrol |
| 2·p2 | package-lock.json version stale (1.0.0 ≠ package.json 1.1.0) | 🟡 | lock 1.1.0'a sync + audit version-sync bekçisi | `audit` §3 |
| 3·p2 | ROADMAP satır-ref'leri kod evolution'ıyla kaydı (40+) | 🟡 | anlık-görüntü disclaimer notu (sembol grep) | manuel + `audit` §2 |
| 4·p2 | audit §4 regression bekçisi 7 yeni test dosyasını kapsamıyordu | 🟡 | `required` 8→15 dosya | `audit` §4 + break-test |
| 5·p2 | ircc() params.name/code yolu prototype-chain (tur-5 guard'ı dışı) | 🟡 | `Object.hasOwn` ircc içinde | `test/bravia-execute` + break-test |
| 6·p2 | store şema guard'ı yüzeysel: iç dizi bozukluğu kaçırıyordu | 🟠 | `_deepShapeOk` derin kontrol | `test/store` + break-test |
| 7·p2 | PUT update port/simplePort doğrulamasız (ADD coercePort ile tutarsız) | 🟡 | coercePort/coerceStr + doğrula-önce | `test/api-input` + break-test |
| 9·p2 | proses-seviyesi uncaught/rejection safety-net yoktu → beklenmedik throw'da hard-crash (cleanup atlanır) | 🟠 | proses handler'ları → [fatal] log + graceful shutdown + exit(1) | `test/crash-surface` + break-test |
| 11·p2 | PIN rate-limit yalnız /api/login'deydi → X-Pin/cookie ile diğer uçlardan sınırsız brute-force (bypass) | 🟠 | `evaluateAuth` + authGate paylaşılan sayac | `test/auth-rate-limit` + break-test |
| 12·p2 | simple-IP yanıt tamponu sınırsız: kötü niyetli TV 0x0a'sız veri akıtırsa bellek tükenmesi + karesel CPU | 🟠 | `SIMPLE_MAX_RESPONSE_BYTES` (64KB) tavanı | `test/simple-ip-exhaustion` + break-test |
| 13·p2 | REST yanıtı `res.text()` sınırsız okunuyordu → tamamlanmış dev yanıtla bellek tükenmesi | 🟠 | `readBodyBounded` 2MB tavan | `test/network-protocol` + break-test |
| 15·p2 | app-icon glyph/bg (`appStyle(app.title,app.icon)` çıktısı; TV-kontrollü app.title/app.icon'dan türeyir) innerHTML şablonuna interpol ediliyordu → latent XSS sink (tek karakter bugün zararsız, ama AppStyle/template değişirse açılır) + "dinamik veri textContent" disiplin tutarsızlığı | 🟡 | app-button tamamen DOM API'ye (icon.textContent + style.background); `test/frontend-xss` st.glyph/st.bg vektörüyle genişletildi | `test/frontend-xss` + break-test |
| 18·p2 | `.gitattributes` eol=crlf listesi 2 STALE entry içeriyordu (`/package.json`, `/package-lock.json` — aslında LF; npm lock LF üretir) → liste 11 gerçek CRLF dosyayla birebir eşleşmiyordu; fresh-checkout'ta LF→CRLF churn + npm-lock eol savaşı riski | 🟡 | 2 stale entry kaldırıldı → liste tam 11 CRLF dosyası; package.json/lock `* text=auto`→LF (blob değişmedi, zero-warning hold) | manuel git-readiness (zero-warning `git add`) |

**Toplam: 38 bulgu düzeltildi** (pass 1: 25 + pass 2: 13).
Pass 1 — 16 gerçek hata (tur 1-5) + 3 kaynak-tükenmesi (tur 12) + 1 network-protocol (tur 13) + 1 macro-engine (tur 14) + 1 frontend-xss (tur 15) + 1 path-traversal (tur 16) + 1 listener-leaks (tur 17) + 1 auth-session (tur 11). Pass 2 — 1 gerçek-veri-adı sızıntısı (tur 1) + 1 stale-lock version (tur 2) + 1 kaymış satır-ref (tur 3) + 1 eksik regression bekçisi (tur 4) + 1 ircc prototype-chain (tur 5) + 1 yüzeysel şema guard (tur 6) + 1 doğrulamasız update port (tur 7) + 1 proses crash-safety-net (tur 9; tur 8 TEMİZ) + 1 rate-limit bypass (tur 11; tur 10 TEMİZ) + 1 simple-IP tampon tavanı (tur 12) + 1 REST yanıt tavanı (tur 13) + 1 app-icon innerHTML latent sink (tur 15·p2; tur 14 TEMİZ) + 1 stale `.gitattributes` eol=crlf entry (tur 18·p2; tur 16+17 TEMİZ).
Bu pass'ta `tools/audit.js` ilk çalıştırmasında ayrıca 3 trailing newline
(`deploy/README.md`, `ios/INSTALL.md`, `ios/README.md`) düzeltildi ve 1 MAC
yanlış-pozitifi (`02:11:22:33:44:55` = locally-administered doküman örneği)
için araç hassaslaştırıldı.

## 7. Devam eden pass durumu

- **Pass 1 — TAMAMLANDI: 18/18 tur `done`** (25 bulgu, 0 açık issue).
- **Pass 2 tur 1 (static-secrets) `done`:** TAZE gözle yeniden incelendi.
  Gerçek MAC/IP/serial tracked dosyalarda YOK ✓ (tur 1 sanitizasyonu hold; audit §5
  onaylar). **Bulgu:** gerçek TV *adları* (data/tvs.json'daki adlarla birebir) bir
  çok dosyaya sızmış — ROADMAP, server.js yorumları, test fixture, UI placeholder'ları
  (Swift + index.html) — hatta *bu AUDIT.md'de* (özyineleme: bulguyu anlatmak için
  adı yazmak yeniden sızdırırdı). Tümü jenerikleşti; `data/tvs.json` (gitignored)
  tek gerçek-veri kaynağı. Ders: ilk grep `--include` ile Swift/HTML'i atlamıştı →
  kapsamlı tarama tüm uzantıları taradı.
  Not: otomatik pattern-scan MAC/IP/serial *formatını* görür, serbest-metin adı
  göremez → bu tur manuel çapraz-kontrol ile kapatıldı.
- **Pass 2 tur 2 (config-hygiene) `done`:** .gitignore/.gitattributes/LICENSE/
  package.json scripts/CI `branches:[main,master]`/bundle-ID (`net.tvremote.braviaremote`
  — project.yml↔workflow↔README hizalı) doğrulandı ✓; 6 yeni test dosyası LF (git
  warning yok). **Bulgu:** `package-lock.json` version STALE (1.0.0 ≠ package.json
  1.1.0) → sync (CRLF korundu). Kalıcı bekçi: `audit` §3'e version-sync eklendi
  (break-test doğruladı: stale→FAIL, eşleşme→PASS); audit 18→19 kontrol.
- **Pass 2 tur 3 (doc-integrity) `done`:** otomatik §2 (markdown fence+newline) yeşil.
  Manuel: ROADMAP-IPHONE.md 40+ `dosya:satır` ref'i bu oturumun kod evolution'ı (tur
  11-17) ile kaydı (spot-check: bir `app.js:688-693` ref'i gerçek ~777-785'e, ~90 satır
  şaşırıyor). Tam re-number oransız + satır no'ları her düzenlemede tekrar çürer →
  durable çözüm: belge başına *anlık-görüntü disclaimer notu* (ref'ler 29 Aralık
  snapshot; kesin satır yerine sembol grep'leyin — semboller kararlı).
- **Pass 2 tur 4 (regression-coverage) `done`:** `audit` §4'ün `required` listesi
  sadece 8 test dosyasını bekliyordu; bu oturumda eklenen 7 bekçi (auth-session,
  frontend-xss, listener-leaks, macro-engine, network-protocol, path-traversal,
  sse-resources) DIŞIDA → silinirlerse yakalanmazlardı. `required` 8→15'e çıkarıldı
  (break-test doğruladı: dosya taşı → `✗ EKSİK` FAIL, restore → PASS). Audit 19→26 kontrol.
- **Pass 2 tur 5 (parser-fuzz) `done`:** mDNS parser sağlam (per-call `seenPtr` döngü
  algılaması + `jumps>16`/bounds + `_onMessage` try/catch → kesilmiş paket zarif).
  **Bulgu:** `ircc()` satır 217 `IRCC[codeOrName] || codeOrName` — tur-5 guard'ı
  execute default dalında ama `case 'ircc'/'raw-ircc'` (params.name/code, istemci-
  kontrollü) guard'ı atlıyor → `ircc('toString')` kalıt fonksiyonu SOAP XML'e
  sokuyordu (break-test: fix öncesi `✖`, sonrası `✔`). Düzeltme: ircc içinde
  `Object.hasOwn`. Test 79→81.
- **Pass 2 tur 6 (data-resilience) `done`:** store.js atomik yazma + üst-seviye şema
  guard + `.bad` karantina sağlam. **Bulgu:** şema guard YÜZEYSEL — `{"tvs":"x"}` gibi
  geçerli-JSON-iç-bozuk dosya (üst-seviye object, iç dizi string) guard'dan geçip
  karantinaya alınmıyordu → server'da `db.tvs.find` TypeError → kalıcı bozuk (canlı
  doğrulandı: `.bad:false`). Düzeltme: `_deepShapeOk` (defaultValue'daki her dizi-alan
  parsed'da dizi olmalı; şemayı hardcode etmez, tvs+macros ortak). Break-test: disable→
  `✖`, restore→`✔`. Test 81→82.
- **Pass 2 tur 7 (api-blackbox) `done`:** readBody sağlam (1MB limit + destroy +
  boş→{} + bozuk JSON→400), router fallback 404, CORS preflight var. **Bulgu:** PUT
  `/api/tvs/:id` update port/simplePort'u ham `parseInt` ile kabul ediyordu (ADD
  `coercePort`/`coerceStr` ile 400 dönerdi) → `port:"abc"`=NaN, 99999/-5 sessizce
  kaydedilip TV bozuk portla kalıcı bozuluyordu + name/psk nesne→"[object Object]".
  Düzeltme: UPDATE artık coercePort/coerceStr + doğrula-önce-sonra-uygula (kısmi
  değişim yok). Break-test: parseInt'e revert→`✖`, coercePort→`✔`. Test 82→83.
- **Pass 2 tur 8 (concurrency-race) `done` — TEMİZ (0 bulgu):** TAZE gözle tüm
  eşzamanlılık yüzeyleri denetlendi; pass-1 guard'ları hold. Doğrulanan 8 yüzey:
  (1) `addTv` — `pendingIpAdds` senkron check-and-add (await'den ÖNCE) + `finally`
  ile her çıkışta serbest bırakma; (2) `loginAttempts` — kritik bölüm get→increment→set
  senkron (arada await yok) → race-free; (3) SSE boyut-kontrol→`sseClients.add` atomik
  (writeHead/write/add senkron) + `for…of` gövdesinde `delete` = JS Set iterasyonu
  güvenli; (4) `scanRunning`/`mdnsRunning` senkron check-and-set + finally/catch reset;
  (5) `Store.save` tamamen senkron (writeFileSync→chmodSync→renameSync), tek-proses
  atomik (sabit `.tmp` adı tek-proses güvenli); (6) `db.nextId++` tek senkron ifade;
  (7) `getBravia` conn-oluşturma senkron (çift Bravia/leak yok); (8) `refreshState`/
  `dispatch`/notify mutasyonları senkron (corrupt yok). Kalan teorik race'ler —
  `refreshState` thundering-herd (eşzamanlı /state → çift getState) ve PUT-vs-addTv
  lost-update — tek-kullanıcı LAN'da erişilemez, corrupt değil, deterministik
  break-test ile kanıtlanamaz → kabul edilebilir (not düşüldü). Mevcut bekçiler hold:
  `test/api-input` race (3 paralel→tek kayıt) + sıralı re-add 200 (finally-release'ı
  da break-test eder: delete yoksa re-add 409 döner) + `test/sse-resources` (limit→503).
  Kapsam-dışı gözlem: `store.load` `nextId`'yi tip-doğrulamlıyor — current app her
  zaman kaydettiği için erişilemez (ileriye dönük data-resilience notu).
- **Pass 2 tur 9 (crash-surface) `done`:** async/sync yol korumaları sağlam —
  `handle`/`handleLogin`/`rediscoverSweep` `.catch`'li, `onRequest` senkron-throw
  safety-net'li (try/catch + 500), shutdown defensive, timer'lar (SSE heartbeat,
  rediscover) unref + defensive, parser'lar önceki turlarda sıkılaştırılmış.
  **Bulgu:** proses-seviyesi `uncaughtException`/`unhandledRejection` yakalayıcısı
  YOKtu → beklenmedik bir throw (timer/event-callback/denetim-dışı yol) hard-crash
  yapıyor, graceful cleanup (SSE end, conn dispose, saveDb) ÇALIŞMIYOR → SSE
  istemcileri asılı kalıyor, son DB yazısı kayboluyor, TV soketleri sızıyor.
  Düzeltme: `shutdown(signal, exitCode=0)` + iki proses handler'ı → '[fatal]' log +
  graceful shutdown + exit(1) (systemd/Docker `on-failure` restart tetiklenir).
  Test `test/crash-surface` (`node -e` wrapper: server.js'i yükle + kasten
  throw/rejection fırlat). Break-test: handler'ları devre-dışı bırak → test 1+2 `✖`
  (hard crash, '[fatal]' yok), test 3 (SIGTERM exit 0) PASS; restore → 3/3 `✔`.
  audit §4 `required` 15→16. Test 83→86.
- **Pass 2 tur 10 (prototype-injection) `done` — TEMİZ (0 bulgu):** TAZE gözle tüm
  proto-zehirleme yüzeyleri denetlendi; tur-5/5·p2 guard'ları hold. Doğrulanan:
  (1) `ircc()` (bravia.js:222) + execute default (592) — ikisi de `Object.hasOwn(IRCC, …)`
  ile korulu; prototype-üyesi (`toString`/`constructor`/`valueOf` gibi) → hasOwn false →
  ham kod/geçersiz, kalıt fonksiyonu SIZMAZ. 592'deki guard ayrıca downstream
  `SIMPLE_IR[action]` erişimini de korur (action='toString' → hasOwn false → SIMPLE_IR'a
  hiç ulaşmaz). (2) `Object.assign(tv, upd)` (server.js:800) — `upd` anahtarları LITERAL
  (name/psk/ip/port/simplePort), kullanıcı-kontrollü değil. (3) kullanıcı verisi
  (body/params/src/json/steps) hiçbir nesneye spread/assign EDİLMİYOR (grep: YOK).
  (4) dinamik `params[key]`/`body[key]` erişimi YOK (yalnızca `params.length` + sayısal
  indeks + TV-yanıtı dizi parsing). (5) JSON.parse çıktıları: body→özel anahtarlar,
  TV yanıtı→`Array.isArray` guard (tur 13), store→`_deepShapeOk` (tur 6). (6) macro
  saklama (885) literal anahtarlar; params yalnız özel anahtarlarla okunur. (7)
  `constructor` eşleşmeleri class-syntax (benign). Zehirleme vektörü YOK → temiz tur.
  Bekçi hold: `test/bravia-execute` (IRCC prototype-chain). Not: §3 katalog sırası
  izlendi — tur 11 = `auth-session` (context-özetindeki "11 resource-exhaustion"
  katalogla çelişiyordu; siklik denetim 1→18 katalog sırasını yürür).
- **Pass 2 tur 11 (auth-session) `done`:** cookie bayrakları (Secure/HttpOnly/
  SameSite/Max-Age) her iki dalda testli (HTTP+TLS), `timingSafeEq` standart
  pattern (length-check + timingSafeEqual; uzunluk sızıntısı LAN'da önemsiz +
  rate-limit'li), cookie parsing sağlam (trim + `startsWith('pin=')` + URIError
  guard tur-5), authGate kapsamı doğru (OPTIONS verisiz-204 + /api/login kasıtlı
  dışarıda), X-Pin lowercased/array-safe. **Bulgu:** PIN rate-limit'i
  (`loginAttempts`) YALNIZCA `/api/login`'deydi (handleLogin). PIN ayrıca HER uca
  X-Pin header / pin cookie ile gönderilebiliyor; `authGate`→`checkAuth` orada
  rate-limit'lemiyordu → saldırgan yanlış X-Pin'i `/api/health`'e göndererek 8-
  deneme kilidini BYPASS edip sınırsız PIN denemesi yapabiliyordu. Düzeltme:
  `checkAuth`→`evaluateAuth` ({ok, hadCredential}) + authGate yanlış-credential'i
  (hadCredential && !ok) PAYLAŞILAN sayaca işler + blok kontrolü (429);
  credential-sız istekler (sayfa yüklemesi) cezalandırılmaz; geçerli kimlik sayacı
  sıfırlar. Break-test: rate-limit bloğu kapatılınca test 1+5 `✖` (9. yanlış 401,
  429 değil), restore → 5/5 `✔`. auth-crash (7 bozuk cookie, seri <8 → 401) +
  auth-session (7/7) regresyon YOK. audit §4 `required` 16→17. Test 86→91.
- **Pass 2 tur 12 (resource-exhaustion) `done`:** Pass-1 tur-12 fix'leri hold + testli:
  SSE backpressure (`writableLength`>1MB→drop), `SSE_MAX_CLIENTS` (503), server
  timeout'ları (requestTimeout 30s / headersTimeout 60s / keepAliveTimeout 5s —
  requestTimeout yalnız istek-ALMAYA ilişir, SSE akışını bozmaz). HTTP gövdelerinin
  TAMAMI `readBody` (1MB limit) üzerinden; notify soket yolu while-döngü trim'i ile
  sınırlı. **Bulgu:** `Bravia.simpleRequest` yanıt tamponu (buf) SINIRSIZ birikiyordu
  — `finish` yalnız 0x0a/end/error/timeout'ta çağlırdı. Kötü niyetli/bozuk TV (veya
  20060 portunu taklit eden LAN saldırganı) 0x0a'sız veriyi SÜREKLİ akıtırsa: idle
  timeout her veride sıfırlanır + 0x0a yok → buf sınırsız büyür (bellek tükenmesi) +
  her concat O(n) (karesel CPU). Düzeltme: `SIMPLE_MAX_RESPONSE_BYTES` (64KB ≈ 2700
  mesaj — meşru yanıt için cömert) tavanı; aşılınca soket kes + finish. Break-test:
  tavan kapatılınca test 1 `✖` (6sn race → HUNG), test 2 (meşru yanıt) PASS; restore
  → 2/2 `✔`. Gözlem (fix edilmedi): `server.maxConnections` yok → bağlantı-spam fd
  tükenmesi mümkün, ama timeout'lar süreyi sınırlar + LAN-only düşük risk. audit §4
  `required` 17→18. Test 91→93.
- **Pass 2 tur 13 (network-protocol) `done`:** Pass-1 tur-13 fix'leri hold + testli:
  getState REST `Array.isArray` guard'ları (5 erişim: power/vol/inputs/content/info),
  rest() JSON.parse try/catch + `json.error` Array.isArray guard, apps (552-553)
  guard'lı. Taze göz doğrulandı: simple-mode getState (`params` her zaman string —
  parseSimple `slice().toString('ascii')`), detect (her dal try/catch + safe
  `result[0].status`), `_onNotify` (params string + specific fourcc + `type!=='N'`
  erken dönüş), notify soket (while-trim bounded + retry timer duplicate-guard +
  keepAlive 10s), fetchTimeout/_simpleSocket bounded. **Bulgu:** `rest()` yanıtı
  `res.text()` ile SINIRSIZ okunuyordu; fetchTimeout yalnız EKSİK yanıtı keser,
  TAMAMLANMIŞ dev yanıtı sınırlamaz → kötü niyetli/bozuk TV (veya REST'i taklit
  eden cihaz) ~600MB'lık tam yanıt gönderirse bellek tükenirdi (konuk cihazda OOM).
  Düzeltme: `readBodyBounded` (2MB tavan — meşru Sony REST yanıtları <100KB);
  aşım → iptal + BraviaError; abort/okuma hatası → '' (zarif davranış korundu);
  null-body → res.text() fallback. Normal (<2MB) yanıtta res.text ile birebir
  (9/9 REST-yolu regresyonu PASS — getState/bravia-execute). Break-test: tavan
  kapatılınca cap testi `✖` (3MB okunur, throw yok), diğer 3 PASS; restore → 4/4.
  Test 93→94.
- **Pass 2 tur 14 (macro-engine) `done` — TEMİZ (0 bulgu):** Pass-1 tur-14 fix'leri
  hold + testli (`test/macro-engine` 4: geçerli kabul / bozuk adım→400 / sınırsız+
  negatif delayMs→400). TAZE göz doğrulandı: `validateMacroSteps` (steps dizi + ≤32 +
  her adım nesne + action string + delayMs 0–60000); `runMacro` try/catch (yüklenmiş/
  bozuk makroda `for…of` throw'u yakalanır → macro-failed + /run 502) + `sleep(min
  (delayMs,60000))` clamp (NaN/negatif → anında, kilit yok); makro yükleme `_deepShapeOk`
  (macros dizi). `execute` + semantik action'lar undefined/malformed params'da CRASH
  ETMEZ: `power(!!on)`, `volume(String(set))`→TV reddeder, `input(parseInt||1 +
  INPUT_TYPES[type] guard→'unsupported')`, `scene/launchApp` zarif, `ircc` hasOwn.
  POST /api/macros steps doğrular + name truthy; POST /run `tvId→findTv→400` +
  runMacro hatası→502; makro-recursion YOK (action'lar TV komutu); eşzamanlı makro
  → state corrupt yok (fire-and-forget dispatch, tur 8). Gözlem (kosmetik, fix
  edilmedi): macro name `String(body.name).slice(0,64)` nesne adında "[object
  Object]" yapar (TV ucu coerceStr 400 dönerdi) — zararsız (app.js hep string
  gönderir + frontend textContent render → XSS yok). 3. temiz tur (tur 8, 10, 14).
- **Pass 2 tur 15 (frontend-xss) `done` — 🟡 1 bulgu (minor, defense-in-depth):**
  Pass-1 tur-15 fix'leri (err.message + tarama hatası → textContent) hold; `test/frontend-xss`
  (3 test) yeşil. TAZE göz tüm innerHTML şablonlarını taradı: toast (46), app.title,
  macro name (346), scan name/ip (535-6), err.message (323/508), TV name (177/660/714)
  — hepsi textContent/güvenli DOM API; index.html inline-handler taraması temiz (sadece
  `<script src>`). **Bulgu:** app-button innerHTML'i `st.glyph` (=app.title'ın 1. harfi)
  + `st.bg` interpol ediyordu — ikisi de TV-kontrollü app.title/app.icon'dan (appStyle
  fallback) türeyir. Tek karakter bugün XSS oluşturmaz (`<` yalnız literal) ama latent
  sink + "dinamik veri textContent" disiplinine aykırı; test 42'nin untrusted listesi
  (name/title/ip/model/uri) `.glyph`/`.bg`'yi kaçırmıştı. **Fix:** app-button tamamen
  DOM API (icon.textContent=glyph + style.background=bg + nameEl.textContent=title).
  **Regresyon:** `test/frontend-xss`'e st.glyph/st.bg vektörü (4. test). **Break-test:**
  revert → 4. test `✖ fail 1` → restore → 4/4 + `node --check` OK. §4'te `frontend-xss.test.js`
  zaten required (yeni dosya yok → audit 29 kontrol sabit). Şiddet 🟡 (exploit değil;
  defense-in-depth + disiplin tutarlılığı).
- **Pass 2 tur 16 (path-traversal) `done` — TEMİZ (0 bulgu):** Pass-1 tur-16 fix'i
  (`PUBLIC_DIR + path.sep` containment) hold. TAZE göz + CANLI PROB (13 vektör) doğruladı:
  savunma 3 katman — (1) BİRİNCİL: `STATIC_FILES` strict allowlist (9 dosya; exact
  case-sensitive `Set.has(u.pathname)`) → traversal/allowlist-dışı yol asla tam eşleşmez
  → statik blok çalışmaz → 404 (`/server.js`, `/../data/tvs.json` erişilemez); (2) URL-
  parser dot-segment normalizasyonu (`/../etc`→`/etc`, `/%2e%2e`→`..` (decode edilerek), `//etc`→
  authority trick) — ama normalize sonucu yine allowlist'te olmalı; (3) defense-in-depth
  containment `full.startsWith(PUBLIC_DIR + path.sep)` (prefix-override fix hold).
  `public/` repo-kontrollü + symlink YOK (`ls` doğruladı). CANLI PROB sonuç: `/`,
  `/app.js`, `/index.html`, `/manifest.json`→200; `/../server.js`, `/../data/tvs.json`,
  `/%2e%2e/%2e%2e/etc/passwd`, `/..%2f..%2fetc`, `/app.js/../../server.js`, `/....//`,
  `/server.js`→404 (body'de hassas veri YOK); güvenli alias `/%2e%2e/%2e%2e/app.js`→200
  (normalize→`/app.js`, public asset — escape değil). `test/path-traversal` (3 test,
  8+ vektör) hold; prob script'i geçiciydi (silindi, stray süreç 0). 4. temiz tur (8, 10, 14, 16).
- **Pass 2 tur 17 (listener-leaks) `done` — TEMİZ (0 bulgu):** Pass-1 tur-17 fix'i
  (`startMdns` try/catch → senkron throw'da `mdnsRunning` reset + yarım `browser.stop()`)
  hold. TAZE göz lifecycle'ı doğruladı: `shutdown` (server.js 1116) SSE end+clear +
  conn dispose+clear + saveDb + `server.close(cb→exit)` + 2sn unref backstop (test 58:
  <4sn exit ✓); `MdnsBrowser.stop()` (discovery.js 254) `_stopTimer` clearTimeout +
  `_requery` clearInterval + `_sock.close()` → üçünü de temizler (listener'lar
  socket.close+GC ile gidiyor; tek browser + `mdnsRunning` guard → birikme yok);
  interval'ler (205 heartbeat, 1102 rediscover) unref'd + process.exit'te ölüyor;
  discover iv (245) self-clearing; proses handler'ları bir kez kayıtlı. **YENİ empirical
  prob:** ölü (socket-destroyed) SSE res'e `write()` → sync throw YOK + uncaughtException
  YOK (Node http socket-error handling içsel) → "write to dead SSE connection" crash
  bugı DEĞİL; sseWrite try/catch + `writableLength` backpressure + `req.on('close')`
  removal ekstra güvence. `test/listener-leaks` (2 test: graceful shutdown + SSE havuz
  slot) hold; internals tasarımı gereği kod-incelemesi (dışsal gözlemlenemez). 5. temiz
  tur (tur 8, 10, 14, 16, 17).
- **Pass 2 tur 18 (git-readiness) `done` — 🟡 1 bulgu (minor, latent): SON TUR.**
  Commit-gate doğrulaması: (1) hassas dosya taraması — `.pem`/`.key`/`.p12`/`.env`/
  `.mobileprovision` YOK; `data/`(tvs+macros)+`certs/` gitignored → staged 0; (2) staged
  envanteri — 74 dosya hepsi temiz "A" (NON-A=0: modified/untracked yok); (3) line-ending —
  bu oturuma değen dosyalar CRLF/LF bütünlüğünü KORUMUŞ (server.js/lib/public CRLF,
  test/tools/AUDIT LF; editor tool eol'ü bozmadı); (4) `git add -A` → **zero `warning:`**
  + blob'lar doğru normalize (CRLF dosya→LF storage). **Bulgu:** `.gitattributes` eol=crlf
  listesinde 2 STALE entry (`/package.json`, `/package-lock.json` — aslında LF, npm lock LF
  üretir); 11 gerçek CRLF dosyanın hepsi zaten listeli, bunlar 2 FAZLA → fresh-checkout'ta
  LF→CRLF churn + npm-lock eol savaşı. **Fix:** 2 stale kaldırıldı → liste tam 11 CRLF
  dosyasıyla birebir; package.json/lock `* text=auto`→LF (blob değişmedi, zero-warning hold).
  Bekçi: manuel git-readiness (zero-warning `git add` + status temiz + blob-LF); yeni test
  dosyası yok (§4 sabit → audit 29 kontrol).
- **🏁 PASS 2 TAMAMLANDI: 18/18 tur** (pass 2: 13 bulgu + 5 temiz tur: 8/10/14/16/17).
  Commit kapısı koşulu sağlandı (18/18 + ≥1 temiz tur). **Commit:** `git init -b main &&
  git add -A && git commit -m "initial"` — zero-`warning:` `git add`'de doğrulandı. **Sonraki
  (audit DIŞI):** repo GitHub'a push → ilk CI `xcodebuild` (Swift HİÇ derlenmedi) → Actions
  log'undan hataları okuyup Swift düzelt; sonra iOS sideload araştırması (ROADMAP-IPHONE.md).
- Her tur sonunda: bulgu → §6'ya satır ekle → düzelt → regresyon testi → `npm run gate`.
