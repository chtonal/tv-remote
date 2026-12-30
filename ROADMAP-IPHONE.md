# 📱 Bravia Remote — Analiz + iPhone Yol Haritası

> Bu doküman 3 bölümden oluşur: **(1)** mevcut uygulamanın teknik analizi, **(2)** kod ve UI geliştirme alanları (bulgular, dosya:satır referanslı), **(3)** uygulamayı iPhone'a kurup aynı ağdaki TV'leri kontrol etmek için faz faz yol haritası.
>
> Tüm bulgular bu depoda **canlı olarak doğrulanmıştır** (sunucu çalıştırıldı, ağdaki gerçek TV'ye REST isteği atıldı). Tarih: 29 Aralık 2026.
>
> **Not (pass 2 · tur 3 doc-integrity):** Bu belge bir analiz *anlık görüntüsüdür*;
> `dosya:satır` referansları 29 Aralık 2026'daki kod durumunu yansıtır. Kod sonrasında
> sertleştirme düzeltmeleriyle (tur 11-17) evolution geçtiği için bazı satır numaraları
> kaymış olabilir (ör. `reloadTvs` dinleyicileri). Kesin satıra güvenmek yerine anılan
> **fonksiyon/sembol adını grep'leyerek** bulun — semboller satır numaralarından kararlıdır.

---
---

## 0. Uygulama durumu — Yol A/B **uygulandı**, Yol C **iskelet hazır**

> Bu bölüm 29 Aralık 2026'da eklenmiştir. Aşağıdaki maddelerin **tamamı kodda
> uygulandı ve canlı olarak doğrulandı** (bkz. §4.7'deki doğrulama komutları).

### ✅ Yapılanlar — Yol A (PWA) ve Faz 1

| Değişiklik | Dosya | Durum |
|---|---|---|
| Sıfır bağımlılık PNG ikon üreticisi (Node `zlib` + kendi PNG encoder'ı, SDF + 3×3 sürelendirme) | `tools/make-icons.js` | ✅ 180/192/512/maskable üretildi, piksel düzeyinde doğrulandı |
| PWA manifesti | `public/manifest.json` | ✅ `standalone`, ikonlar, `theme_color` |
| iOS meta etiketleri (`apple-touch-icon`, `-capable`, `-status-bar-style=black-translucent`, `-title`) | `public/index.html` | ✅ head'e eklendi |
| Statik allowlist düzeltmesi (**P2-17**) | `server.js` (`STATIC_FILES`) | ✅ 5 PWA dosyası da 200 + doğru MIME |
| Safe-area, `100dvh`, `-webkit-` prefix, 44 pt dokunma hedefi, yatay düzen, `prefers-reduced-motion`, `:focus-visible` | `public/style.css` | ✅ dosya sonuna blok |
| Son seçilen TV `localStorage`'da (**3.6**) | `public/app.js` (`LAST_TV_KEY`, `pickInitialTv`) | ✅ |
| Pano fallback + dürüst hata mesajı (**3.7**) | `public/app.js` (`legacyCopy`, `copyText`) | ✅ |
| `visibilitychange` → SSE yeniden bağlanma + durum tazeleme (**3.6**) | `public/app.js` (`let es`, `connectSse`) | ✅ |
| VoiceOver etiketleri (**3.8**) | `public/index.html` (`aria-label`) | ✅ ikon butonları + renk tuşları |
| PIN kapısı (UI) | `public/index.html` (`#pinGate`), `public/app.js` (`showPinGate`, `submitPin`) | ✅ |

### ✅ Yapılanlar — P0/P1/P2 kod bulguları

| Bulgu | Çözüm | Doğrulama |
|---|---|---|
| **P0-1** model adı boş (`lib/bravia.js:427`) | `i.model \|\| i.productName`, `i.name \|\| i.deviceName` | ✅ `GET /api/tvs/7/state` → `model: "KD-55X8505C BRAVIA"` (önce `""`) |
| **P0-2** PIN modu kullanılamaz | `POST /api/login` + `/api/logout` + `crypto.timingSafeEqual` + IP başına rate limit (8 deneme → 5 dk) + UI PIN ekranı | ✅ 401 → 401(hatalı) → 200+cookie → 200(cookie) → 200(logout) → 401; 9 denemede 429 |
| **P1-3** `scanSubnet`'in ölü `timeoutMs` parametresi | `probeIp(ip, '', timeoutMs)` ile geçiriliyor; varsayılan 1800'e sabitlendi (mevcut davranış korunur) | ✅ kod incelemesi |
| **P1-6** `power` toggle'ı yanlış optimistic state | Bilinen durum çevriliyor, bilinmiyorsa tahmin edilmiyor | ✅ kod incelemesi |
| **P1-7** `ACTIONS`'ta yinelenen `input` + gizli IN tuşu hatası | `inputKey` aksiyonu eklendi; `input` params'sizse IRCC tuşuna düşüyor | ✅ `/api/actions` → 61 aksiyon, yinelenen anahtar **YOK** |
| **P2-12** bozuk JSON'da sunucu çöküyordu | `Store.load` SyntaxError'da `.bad` yedeği alır, varsayılana düşer | ✅ kod incelemesi |
| **P2-13** graceful shutdown yoktu | `SIGINT/SIGTERM` → SSE + TV soketleri kapatılır, `saveDb()`, `server.close()` | ✅ `kill -TERM` → "SIGTERM alındı" → temiz çıkış |
| **P2-18** `/api/discover` yetkisiz tetiklenebilir | PIN açıldığında kapı arkasına alındı + login rate limit | ✅ |

### ✅ Yapılanlar — Yol B (kalıcı çalıştırma)

`deploy/tvremote.service` (systemd, `Restart=always`, `KillSignal=SIGTERM`,
`ProtectSystem=strict`), `deploy/Dockerfile` (**`--network host` şart** uyarısıyla),
`deploy/README.md` (systemd/Docker/avahi `.local`/güvenlik duvarı/yedekleme adımları).

### ✅ Yapılanlar — Yol C (native iOS, `ios/` alt klasörü)

Ana projeden **tamamen ayrık** `ios/` klasörü: XcodeGen `project.yml`,
`Info.plist` (yerel ağ izni + `NSBonjourServices` + ATS `NSAllowsLocalNetworking`),
16 Swift dosyası (~1.750 satır): `BraviaClient` (REST + SOAP IRCC + `detect` +
`getState`), `SimpleIP` (24 bayt protokol + `NWConnection` oturum makinesi),
`IRCC`/`SimpleIR` tabloları, `Discovery` (`NWBrowser`), `TVStore`, SwiftUI
arayüz (`ContentView`, `RemoteView`, `AddTVView`, `EditTVView`).

> ✅ **Kod Linux'ta (Pop!_OS) derlendi + iPhone'a kuruldu** (xtool + ücretsiz Apple ID, macOS'siz).
> İlk gerçek derleme 5 Swift hatası düzeltilerek başarılı (commit `14fc000`); app cihazda çalışıyor.
> Tam Linux recipe → `ios/README.md` "Linux'ta derleme + kurulum (xtool)" + Faz 3.5 aşağıda.
> Bilinerek yapılan tek değişiklik: IRCC/SIMPLE_IR tabloları **elle yazılmadı**,
> `tools/emit-ircc-swift.js` ile `lib/bravia.js`'ten üretiliyor (drift koruması,
> `npm run verify` ile kontrol edilir).

### ✅ Yapılanlar — iPhone kurulum yolları + CI (2. oturum)

| Değişiklik | Dosya | Durum |
|---|---|---|
| **Kurulum rehberi** — 5 yolun doğrulanmış karşılaştırması (PWA / GitHub Actions / AltStore / Xcode / TestFlight), hesap sınırları, sorun giderme tablosu, kaynakça | `ios/INSTALL.md` | ✅ Apple + GitHub + AltStore resmî sayfalarından doğrulandı |
| **Mac'siz derleme CI'ı** — `build-unsigned` job'ı her push'ta imzasız `.ipa` üretir (public repoda ücretsiz); `testflight` job'ı secrets ile imzalar + ASC'ye yükler | `.github/workflows/ios-build.yml` | ✅ YAML doğrulandı (2 job, 15 adım) |
| Yeniden kullanılabilir derleme betiği (`--unsigned` / `--signed`) | `ios/scripts/build-ipa.sh` | ✅ çalıştırılabilir |
| **P2-14 birim testler** — 23 test, `node:test` ile **sıfır bağımlılık**; IRCC/SIMPLE_IR tablo bütünlüğü, ACTIONS dispatch kapsamı, Store atomiklik + bozuk JSON kurtarma, `candidateIps` alt ağ enumerasyonu | `test/{tables,store,discovery}.test.js`, `package.json` (`npm test`) | ✅ 23/23 geçti |
| **P1-4 alt ağ taraması düzeltmesi** — `docker0` (172.17.0.1/**16**) artık hariç; `/25–/28` doğru bloktarana enumerasyon; yorum-kod çelişkisi giderildi | `lib/discovery.js` | ✅ canlı doğrulandı: `getLanSubnets()` 2 → **1** subnet |

**Önemli bulgu (testlerin yakaladığı şey):** Bu makinede `docker0` arayüzü
`172.17.0.1/16` olarak `os.networkInterfaces()`'e geliyordu ve
`getLanSubnets()` bunu include edip 65534 adreslik ağın **sadece 254'ünü**
taramış. Düzeltmeden sonra yalnızca gerçek LAN (`203.0.113.0/24`) taranıyor.
Bu, yol haritasındaki "Docker bridge mode keşfi bozar" notunun **kod
seviyesindeki karşılığıdır** — `--network host` yine şart, ama artık
yanlış subnet taraması da yok.

**Doğrulama:** `npm test` → 23/23 · `npm run verify` → ikonlar + Swift
tabloları drift yok · canlı sunucu → `/api/health` 200 (v1.1.0, 2 TV),
`/api/actions` 61 aksiyon, `/api/discover/ip` gerçek TV'yi buluyor
(`{"ok":true,"detected":{"mode":"rest","needsPsk":false,"power":false}}`).

> **Testlerin düzelttiği bir yanılgı:** İlk sürümde `IRCC.inputKey`
> bekleniyordu ve test başarısız oldu. İncelenince kodun **doğru** olduğu
> görüldü — `Bravia.inputKey()` (`lib/bravia.js:531`) REST modunda
> `ircc('input')`'e, simple modda `SIMPLE_IR.input`'a delege ediyor.
> Test gerçek sözleşmeye göre düzeltildi (`inputKey` switch'te olmalı +
> delegasyonun hedefleri var olmalı). Yani hata kodda değil, iddiadaydı.

### ✅ Yapılanlar — P1-8 IRCC kodları resmî kaynaklarla doğrulandı (3. oturum)

**Sonuç: 114/114 kod doğrulandı, sıfır hata.** İki bağımsız otoritatif kaynak bulundu:

| Kaynak | Nereden | Ne doğrular |
|---|---|---|
| **Sony resmî belgesi** | `pro-bravia.sony.net/remote-display-control/simple-ip-control/` → "IR Commands" tablosu | `SIMPLE_IR` — **57/57 birebir** |
| **Gerçek TV** | `POST /sony/system` → `getRemoteControllerInfo` (KD-55X8505C, **117 komut**) | `IRCC` — **57/57 birebir** |

Kilit bulgu: Sony'nin IRCC-IP dokümanı şu notu düşüyor —
*"Key and IRCC code: the following information can also be obtained by calling
`getRemoteControllerInfo` via the REST API."* Yani model-özel IRCC listesi
**TV'ye komut göndermeden**, salt-okunur bir REST çağrısıyla alınabiliyor.
Bu, P1-8'in "TV'ye komut göndermek gerekir" engelini kaldırıyor.

**Üretilen araçlar:**

| Dosya | Ne yapar |
|---|---|
| `tools/verify-ircc.js` | Her iki tabloyu referanslarla karşılaştırır; hatalıda exit 1 (CI'a uygun) |
| `tools/refresh-ircc-reference.js` | Referansı gerçek TV'den tazeler (`npm run ircc:refresh`) |
| `tools/reference/sony-simple-ip-ircc.json` | Sony resmî Simple IP tablosu (57 kod) — depoya gömülü |
| `tools/reference/tv-remote-controller-info.json` | Gerçek TV'nin 117 komutu — depoya gömülü |
| `test/ircc-reference.test.js` | 4 test; referans yoksa `skip` olur, `npm test` patlamaz |

**Yol haritasındaki iki şüphe çözüldü:**

1. **"`next` ile `wide` aynı tuş numarasını (0x39) kullanıyor"** → **YANLIŞ ALARM.**
   Kodlar 13 baytlık `[tip][kategori][komut][03]` yapısında; ikisi farklı
   *kategori* baytına sahip (`next`=`97`, `wide`=`a4`). Üstelik **ikisi de
   Sony'nin kendi tablosunda **resmî olarak var** (`Next`, `Wide`).
2. **"powerOff, demo, actionmenu, androidmenu doğrulanmalı"** → hepsi TV'den
   doğrulandı: `PowerOff`, `DemoSurround`, `ActionMenu`, `AndroidMenu` birebir eşleşti.

**Önemli yan bulgu — Sony'nin kendi tablosunda kod çakışmaları VAR:**
`Num12` == `Enter`, `Audio` == `MediaAudioTrack`, `Input` == `TvInput`,
`PowerOff` == `Sleep`, `PicOff` == `PictureOff`. Yani aynı base64 kodun
birden çok isimle çıkması **normal**. Bu, `tables.test.js`'teki "ayni kod iki
farkli tusada eslesmesin" testinin kapsamını sınırlar: o test yalnızca *bizim*
tablomuz için geçerlidir; Sony'ye alias eklerken çakışma normaldir. (Bu,
`ircc-reference.test.js` içindeki bir testle belgelendi.)

**Doğrulama:** `npm run ircc:verify` → 114/114 · `npm test` → **27/27** ·
`npm run verify` → ikonlar + Swift tabloları + IRCC zinciri tamam ·
`npm run ircc:refresh` gerçek TV'le uçtan uca test edildi (117 komut).

### ✅ Yapılanlar — P1-5 mDNS keşfi + P2-15/P2-16 (4. oturum)

**P1-5 beklandandan çok daha ciddiydi.** Yol haritası "eşleşme kırılgan"
demişti; gerçek durum **mDNS keşfinin komple çalışmamasıydı**. Üç ayrı hata:

| # | Hata | Etki | Kanıt |
|---|------|------|-------|
| 1 | `parseDnsName` `end` değerini yalnızca pointer dalında güncelliyordu → **düz isimlerde başlangıç ofsetini döndürüyordu** | `parseMdnsMessage` tüm kayıtları yanlış konumdan okur, `RangeError` fırlatır | test: `offset 12 → 12` (30 olmalıydı) |
| 2 | `_onMessage` bunu `try/catch` ile **sessizce yutuyordu** | Her paket düşer, keşif hiç sonuç üretmez | `lib/discovery.js:152` |
| 3 | **Zincirleme pointer** ikinci pointer'da `break` ediyordu | İsimler kırpılır: `"KD-55X8505C._androidtvremote2._tcp.local"` yerine sadece `"KD-55X8505C"` | gerçek paket hex'i |

**3. hata en kritik olanı ve hex incelemeden çıkmıyordu.** Gerçek TV paketinin
yapısı: instance adı `KD-55X8505C` **+ pointer→servis tipi**, SRV adı da
**pointer→instance**. Yani iki seviye zincirleme. Eski kod ikinci pointer'da
durduğu için SRV adı `"KD-55X8505C"` çıkıyordu, A adı `"Android"` — hiçbiri
eşleşmiyordu.

**Ayrıca sıra bağımlılığı:** A kaydı SRV'den önce gelirse kayboluyordu.
Artık `ptrInstances` + `aRecords` tamponları iki yönlü eşleştiriyor.

**Canlı doğrulama (bu oturumda, gerçek ağda):**
```text
ÖNCE :  bulunan TV: 0   (tüm paketler RangeError ile sessizce düşüyordu)
SONRA :  bulunan TV: 1
         {"ip":"203.0.113.90","via":"mdns",
          "serviceType":"_androidtvremote2._tcp","port":6466}
```
TV'nin kendi yayını: `KD-55X8505C._androidtvremote2._tcp.local` →
`Android.local:6466` → `203.0.113.90`.

**P2-15 — PSK dosya izinleri:** `data/tvs.json` **664** (world-readable) iken
düz metin PSK içeriyordu. `Store.save()` artık `0o600` dosya + `0o700` dizin
uyguluyor (rename'den ÖNCE, böylece atomik pencerede açık kalmıyor).
Mevcut dosyalar da chmod'landı. Doğrulandı: save sonrası 600/700 korunuyor.

**P2-16 — CORS:** `TV_REMOTE_CORS_ORIGIN` ile **opt-in** (varsayılan kapalı,
güvenli). Preflight `authGate`'ten ÖNCE cevaplanıyor — yoksa PIN açıkken
tarayıcı 401 alıp asla ilerlemez. Doğrulandı:
```text
kapalı (varsayılan): 0 Access-Control başlığı
açıkken GET       : Access-Control-Allow-Origin: *  +  Vary: Origin
açıkken OPTIONS   : 204 + Allow-Methods/Headers/Max-Age  (401 değil ✓)
```

**Test sayısı: 27 → 42.** Yeni `test/mdns.test.js` (14 test) sentetik mDNS
paketleri kurar — gerçek ağ gerekmez. Zincirleme pointer testi **gerçek TV
paketinin hex'inden birebir** türetildi.

> **Yöntem notu:** Bu oturumda üç bulgu da test yazarken ortaya çıktı, kodu
> okuyarak değil. İki iddiam da yanlıştı (`IRCC.inputKey` beklemek, ve test
> byte düzenini yanlış kurmak). Her seferinde amprik doğrulama
> (hex dökümü, canlı ağ) gerçeği gösterdi.

### ✅ Yapılanlar — Faz 2.5 otomatik TV yeniden keşfi (5. oturum)

"Yedek TV" (203.0.113.18) erişilemez sorununun doğrudan çözümü. Artık sunucu
çevrimdışı görünen TV'leri periyodik olarak LAN'de arar ve **bulursa IP'yi
kendisi düzeltir**.

**Kimlik mekanizması — PSK yetmez, MAC/serial şart.** İlk sürümde PSK
kabulünü yedek olarak kullanmıştım; canlı test bunun **tehlikeli** olduğunu
gösterdi:

> Aynı PSK'yi (0000) kullanan iki Bravia TV'de, kimliği kayıtlı olmayan
> "Yedek TV" **başka bir TV'yi yakaladı** (`via: "psk"`) ve kayıtlar
> yer değiştirecekti.

Bu yedek kaldırıldı. Şimdi kural net:

| Durum | Davranış |
|---|---|
| MAC/serial kayıtlı + eşleşiyor | ✅ IP güncellenir (`via: mac` / `via: serial`) |
| MAC/serial kayıtlı + eşleşmiyor | ❌ Dokunulmaz (`reason: no-match`) |
| Kimlik yok | ❌ Dokunulmaz (`reason: no-identity` + kullanıcıya ipucu) |
| Birden çok aday | ❌ Dokunulmaz (`rediscover-ambiguous` olayı) |

Kimlik otomatik toplanır: `getState()` artık `macAddr`/`serial` döndürüyor
(`lib/bravia.js`), `refreshState()` bunları TV kaydına yazıyor. Yani TV bir
kez başarılı bağlanınca parmak izi kalıcılaşır.

**Canlı doğrulama (iki uçtan uca test):**
```text
POZITIF: Test TV IP'si bilerek .90 -> .99 yapildi
         -> rediscover: {"changed":1,"via":"mac","oldIp":".99","ip":".90"}
         -> IP kendiliğinden düzeldi ✓

GUVENLIK: Test TV'nin kimliği bilerek bozuldu (DE:AD:BE:EF:00:00)
         -> rediscover: {"changed":0}  her iki IP yerinde ✓
         -> "Yedek TV" artik baska bir TV'yi KAPMIYOR ✓
```

**Eklenenler:** `POST /api/tvs/rediscover` (elle tetikleme), 10 dakikalık
periyodik sweeper (`TV_REDISCOVER=0` ile kapat, `TV_REDISCOVER_INTERVAL_MS`
ile ayarla), 4 yeni SSE olayı (`tv-ip-changed`, `rediscover-start/done/
ambiguous`), arayüzde "🔁 Yeniden Keşfet" butonu ve toast bildirimleri.

> **Not:** "Yedek TV" hâlâ çözülemedi — çünkü hiç bağlanamadığı için parmak
> izi yok. Onun için iki yol var: bir kez elle bağlan (IP'yi bulup doğrula)
> ya da router'dan DHCP rezervasyonu ver (Faz 0 önerisi).

### ✅ Yapılanlar — Faz 2.4 yerel TLS (6. oturum, opt-in)

Sunucu artık `certs/fullchain.pem` + `certs/privkey.pem` varsa **https**,
yoksa **http** çalıştırıyor. Tamamen opt-in: sertifika yoksa davranış
değişmez (mevcut HTTP PWA yer imleri bozulmaz).

**Neden "zorunlu" değil — önce gerekliliği ölçtüm:**
- Projede **service worker yok** → PWA offline/instal için HTTPS şart değil
- Tek güvenli-bağlam bağımlılığı `navigator.clipboard`; `app.js:116` zaten
  `window.isSecureContext` kontrolüyle fallback'e düşüyor

Yani TLS şu an *polish*: tarayıcıda "güvenli" rozeti, ileride service
worker eklenirse önkoşul, ve LAN dışına açmada zorunluluk.

**Uygulama:** `onRequest()` çıkarıldı, sunucu koşullu kuruluyor
(`require('https').createServer(tlsOptions, onRequest)`), `lanUrls()`
şemayı `TLS_ENABLED`'e göre seçiyor. Yollar `TV_TLS_CERT`/`TV_TLS_KEY`
ile override edilebilir.

**Sertifika üretimi — iki yol:**

| | mkcert (önerilen) | `scripts/make-selfsigned-cert.sh` |
|---|---|---|
| CA | yerel CA, OS zincirine eklenir | self-signed |
| Tarayıcı | gerçek "güvenli", uyarı yok | uyarı olabilir |
| iPhone | profil kur → bitti | profil kur + **Certificate Trust Settings'te "tam güven" aç** |
| Bağımlılık | `mkcert` (bu makinede **yok**) | `openssl` 3.5.5 (var) |

Script SAN'e `localhost`, `127.0.0.1`, `::1` ve **otomatik olarak makinenin
aktif IPv4'lerini** ekliyor; `--days` ile süre ayarlanıyor (varsayılan 825 —
Apple ~1350 gün sınırının altında).

**Canlı doğrulama:**
```text
sertifika VAR  -> log: https://127.0.0.1:7669 ...  (3 adres)
                  https /api/health -> 200 ✓
                  http  -> 000 (reddedildi) ✓
sertifika YOK  -> log: http://127.0.0.1:7669 ...   (geri dönüş) ✓
                  http  /api/health -> 200 ✓
```

**Güvenlik — `.gitignore` boşluğu kapatıldı.** `certs/`, `*.pem`, `*.key`,
`*.p12`, `*.mobileprovision` ve iOS çıktıları (`*.xcodeproj`, `*.ipa`,
`*.dSYM*`) artık ignore'da. Özel anahtar commit'e gitmez; `privkey.pem`
0600 üretiliyor. Repoda izlenmesi gereken meşru `.pem` olmadığı doğrulandı.

> Test sertifikaları sonradan **silindi** — bu makinede sunucu yine HTTP
> çalışsın diye. Kendininkini `scripts/make-selfsigned-cert.sh` ile üret.

### ✅ Yapılanlar — Pre-commit denetimi (7. oturum)

`git init` öncesi yapılan sistematik denetim. **Beş gerçek hata** bulundu ve
düzeltildi; hepsi commit sonrası pahalı olacak türden.

**1 — Hassas veri sızıntısı (KRİTİK).** `README.md` ve `ROADMAP-IPHONE.md`
içinde gerçek ev ağı verileri vardı: TVnin MAC adresi (OUI kismi dahil), TV **seri**
numarası, sunucu IP'si, iki TV IP'si, alt ağ — **24 yerde**. Public repoya
atılınca bunlar git geçmişinde **kalıcı** olur (sonradan silmek history
yazmakını gerektirir). Tümü RFC 5737 **TEST-NET-3** (`203.0.113.0/24`)
aralığına ve sahte MAC/seriye taşındı. Bu aralik hiçbir zaman atanmaz,
routable değildir.

Aynı tarama 6 dosyada daha gercek alt ag onekini buldu (`test/*.js`, `lib/discovery.js`,
`tools/refresh-ircc-reference.js`, `ios/INSTALL.md`, `public/index.html`) →
31 daha değişiklik. **Bunlar test verisiydi ve düzeltme 4 testi kırdı:**
`test/mdns.test.js` IP'yi hem *string* hem *byte dizisi* (`[203,0,113,90]`)
kullanıyordu; ilk sanitize sadece string'i değiştirdiği için paket ile
beklenen değer uyuşmaz oldu. Byte dizileri de düzeltildi → 42/42 geri geldi.

**2 — CI sessizce çalışmayacaktı (KRİTİK).** `init.defaultBranch` ayarlı
değil ve git 2.53 hâlâ `master` üretiyor; workflow ise yalnızca
`branches: [main]` dinliyordu. → `[main, master]` yapıldı.

**3 — Bundle ID uyuşmazlığı.** `project.yml` ile workflow'daki fastlane
farklı bir ters-küme-ad alanı kullanıyordu (`net.*` vs `com.*`). TestFlight
yüklemesi başarısız olurdu. Her ikisi de `project.yml`'deki değerle
(`net.tvremote.braviaremote`) hizalandı; `ios/INSTALL.md` de dahil.

**4 — `.gitignore` boşlukları.** `certs/`, `*.pem`, `*.key`, `*.p12`,
`*.mobileprovision` ve iOS çıktıları yoktu → özel anahtar commit'e gidebilirdi.

**5 — `.gitattributes` yoktu.** 11 dosya CRLF, diğerleri LF. Git her
checkout'ta "CRLF will be replaced by LF" uyarısı üretip satır sonlarını
değiştirme riski vardı. Tam kapsamlı `.gitattributes` yazıldı; **doğrulama:
uyarı 0, `git status` temiz (dirty 0)**.

**Doğrulananlar:**

| Kontrol | Sonuç |
|---|---|
| Gerçek ev verisi (commit edileceklerde) | **0 eşleşme** |
| `data/` ignore | ✓ (tek ignore edilen) |
| Track edilen dosya | 58 |
| Taze klon simülasyonu (`node_modules`+`data` yok) | **42/42 test** |
| Taze ortamda sunucu | `/api/health` 200, `tvs: 0` |
| Workflow YAML | geçerli, 2 job, `push: [main, master]` |
| `project.yml` YAML | geçerli, target + bundle ID doğru |
| Executable bit'ler | her iki `.sh` `775` |
| `package-lock.json` track'ta | ✓ (CI yeniden üretilebilir) |

> **Not:** `data/tvs.json` hâlâ gerçek IP/MAC/PSK içeriyor — ama `data/`
> ignore edildiği için commit'e girmez. Bu doğru ve istenen davranış.

### ✅ Yapılanlar — İkinci denetim geçişi (8. oturum)

Kullanıcı haklı: "hatalar bulduysan başka hatalarda olabilir." Farklı
kategorilere bakıldı ve **dört yeni sorun** bulundu.

**6 — LICENSE dosyası yoktu.** `README.md` "MIT lisanslıdır" diyordu,
`package.json` `license: MIT` içeriyordu, ama lisansin kendisi yoktu.
Public repo için hukuki belirsizlik. MIT metni eklendi.

**7 — README bu oturumun hiçbir özelliğini içermiyordu.** Sayım:
`rediscover` 0, `Yeniden Keşfet` 0, `npm test` 0, `tv-ip-changed` 0,
`make-selfsigned` 0 kez geçiyordu. Eklenenler: 5 eksik env değişkeni
(`HOST`, `TV_REDISCOVER`, `TV_REDISCOVER_INTERVAL_MS`,
`TV_REMOTE_CORS_ORIGIN`, `TV_TLS_CERT/KEY`), `/api/tvs/rediscover` API
satırı, genişletilmiş SSE olay listesi, `test/`+`scripts/`+`tools/reference/`
proje yapısı, 3 eksik npm komutu, güncel sorun giderme satırı ve
"Mac şart değil" CI notu.

**8 — `.gitattributes` deseni yanlış eşleşiyordu (kendim yaptım).** Birinci
geçişte yazdığım `README.md text eol=crlf` kuralı, gitattributes
sözdizimi gereği **her derinlikte** eşleşti — yani `deploy/README.md` ve
`ios/README.md` (bunlar LF) de yakalanıp ters yönde uyarı üretiyordu:
`LF will be replaced by CRLF`. `git check-attr` ile teşhis edildi;
desenler kökle çapalanarak (`/README.md`) düzeltildi. Doğrulama:
```text
önce: deploy/README.md: eol: crlf   <- YANLIŞ
sonra: deploy/README.md: eol: unspecified (LF)  ✓
        README.md:       eol: crlf              ✓
uyarı: 3 -> 0        dirty: 0        tracked: 59
```

**9 — Yanlış alarm (kod hatası değil).** `NSBonjourServices` sadece
`_ip-control._tcp` içeriyormuş gibi göründü; okuyunca üç servis tipi de
(`_ip-control`, `_androidtvremote2`, `_sony`) Info.plist, `Discovery.swift`
ve `lib/discovery.js` arasında **tutarlı** çıktı. Şüphe boşa gitti.

**Bu turda doğrulanıp sorun çıkmayanlar:** git kimliği ayarlı (`commit`
çalışır) · büyük dosya yok · toplam 608K · `NSLocalNetworkUsageDescription`
var · 9 env değişkeninin tamamı belgelendi · versiyonlar tutarlı
(Node 1.1.0 / iOS 1.0.0 — ilk sürüm).

### ✅ Yapılanlar — iOS cihazda doğrulanan keşif + kontrol (9. oturum)

Native iOS app (Yol C) **gerçek iPhone'da uçtan uca doğrulandı**: Bonjour keşfi iki TV'yi
de listeliyor, `detect` modu doğru buluyor, REST komutları TV'ye ulaşıyor. Bu sırada üç
gerçek hata **cihaz loglarıyla** (`idevicesyslog`) teşhis edilip düzeltildi:

| # | Sorun | Kök neden | Düzeltme |
|---|-------|-----------|----------|
| 1 | Keşif TV'yi buluyor ama **IP çözülemiyordu** | `NWBrowser` `.service` endpoint veriyor; `NWConnection` ile çözünce `remoteEndpoint` **`.service`'te kalıyor** (`.hostPort`'a dönmüyor) + TCP connect timeout. Cihazda doğrulandı (`status=satisfied, state=ready` ama host yok). | **`NetService` (DNS-SD)** — TCP bağlamaz, SRV+A'yı çözüp `hostName`+`addresses` döner; `addressesToIPv4` (sockaddr_in family@0/sin_addr@4 + `inet_ntop`); strong ref (`resolvingServices`) + dedupe (`resolvingNames`). |
| 2 | `detect`/`probeSimple` **sonsuza dek asılı** | `SimpleIP.swift`'de `TCPSession` local temporary + tüm closure'lar `[weak self]` → `.start()` sonrası **hemen dealloc** → `continuation` hiç resume olmadı (*SWIFT TASK CONTINUATION MISUSE*). | Statik registry `retainSelf`/`releaseSelf` — continuation her yolda tam resume. |
| 3 | **"PSK gerekli" yanlış pozitif** | `getState()` `.rest` sorguları `quietRest` ile sarılı → hatalar **yutulup nil**; power+volume nil olunca "PSK gerekli" **tahmin** ediliyordu (gerçek neden: bağlantı/timeout). | Power sorgusunun hatası yakalanıp **gerçek `BraviaError`** (auth/offline/timeout) fırlatılıyor. |

**Ayrıca:** `detect()` hard-timeout race (`withTaskGroup`: probe vs `Task.sleep`) — probe'lar
asılı kalırsa detect bloklanmasın; `timeoutMs` 1800→5000 (TV HTTP yanıtı 1.8s'yi aşabiliyordu).

**Cihazda doğrulanan sonuç (IP'ler TEST-NET-3 — gerçek ağ maskeleme):**
```text
REGISTER TV: 203.0.113.247 name=KDL-43W805C → detect OK (rest), komut çalışıyor
REGISTER TV: 203.0.113.90  name=KD-55X8505C → detect OK (rest)
```
> **Not — keşif PSK kullanmaz:** mDNS/Bonjour keşfi PSK ile ilgili değildir; PSK sadece
> **kontrol** (`X-Auth-PSK`) içindir. Bir TV'nin taramada görünmemesi PSK kaynaklı OLAMAZ;
> ya o anki DNS-SD çözümü başarısızdır (intermittent `-72007`) ya da TV ağda yoktur
> (ARP `<incomplete>`). Teşhis: `ping` + `curl /sony/system` + ARP tablosu. (Bu oturumda
> KD-55X8505C'nin "control edilememesi" aslında TV'nin ağda olmamasıymış — app bug'ı değil.)

> **Yöntem notu:** Üç hata da cihaz loglarıyla teşhis edildi — kodu okuyarak değil.
> "PSK gerekli" bir red herring'di; curl+ping+ARP TV'nin ağda olmadığını gösterdi.

### ⏳ Yapılmayanlar (bilinçli olarak ertelendi)

- Faz 2.4 yerel TLS (mkcert), Faz 2.5 otomatik TV yeniden bulma,
  Faz 4 (widget/Siri/haptics).
- **Swift kodu Linux'ta derlendi + cihazda çalışıyor** ✅ — xtool (Pop!_OS) + ücretsiz Apple ID,
  macOS'siz. İlk gerçek derleme 5 Swift hatası düzeltilerek başarılı (commit `14fc000`);
  Discovery service resolution ilavesi (commit `e6ad9d6`). 16 dosya statik incelenip
  derleyici yapıları düzeltilmişti (commit `e83fab3`), protokol sadakati `lib/bravia.js` ile
  çapraz-doğrulandı. Sideload/dağıtım + 7-gün sınırı + TrollStore/SideStore/UDID → **Faz 3.5**.

> **Kapatılanlar bu oturumda:** P1-5 (mDNS — üç ayrı hata, canlı doğrulandı),
> P2-15 (dosya izinleri 600/700), P2-16 (CORS opt-in).
> Önceki oturumlarda: P1-4, P1-8, P2-14, P2-17, P0-1, P0-2, P1-3, P1-6,
> P1-7, P2-12, P2-13, P2-18.

---

## 1. Mevcut Durum Analizi

### 1.1 Mimari

Tek süreçli, **sıfır bağımlılıklı** Node.js (≥18) uygulaması. İstemci–sunucu modeli: tarayıcı sadece bir "kumanda görünümü", tüm ağ işi sunucuda.

```
iPhone/PC tarayıcı  ──HTTP + SSE──▶  server.js (Node)  ──REST/SOAP/TCP──▶  Sony Bravia TV
        (public/)                      ├─ lib/bravia.js   protokol katmanı
                                       ├─ lib/discovery.js mDNS + alt ağ taraması
                                       └─ lib/store.js     data/*.json kalıcılık
```

| Dosya | Satır | Rol |
|---|---|---|
| `server.js` | 612 | HTTP router (elle yazılmış regex), TV kayıt defteri, makro motoru, SSE yayın, 3 sn TTL durum önbelleği, optimistic state |
| `lib/bravia.js` | 617 | 3 resmî Sony arayüzü: REST (JSON-RPC `/sony/*` + `X-Auth-PSK`), IRCC-IP (SOAP `/sony/ircc`), Simple IP control (TCP 20060, 24 bayt) + IRCC/SIMPLE_IR kod tabloları + `ACTIONS` etiketleri |
| `lib/discovery.js` | 299 | El yazımı mDNS (PTR/SRV/A/Aaaa çözümleyici, `_ip-control._tcp`, `_androidtvremote2._tcp`, `_sony._tcp`) + /24 alt ağ taraması (48'lik partiler) |
| `lib/store.js` | 32 | Atomik JSON yazımı (`*.tmp` + `rename`) |
| `public/app.js` | 799 | Vanilla JS SPA: kumanda, TV ekle/düzenle, tarama, uygulamalar, makrolar, SSE, klavye kısayolları |
| `public/index.html` | 330 | Tek sayfa iskelet + 2 modal |
| `public/style.css` | 409 | Koyu tema, `@media 1080px/720px` duyarlı düzen |
| `data/tvs.json`, `data/macros.json` | — | Çalışma zamanı verisi (`.gitignore`'da) |

**Güçlü yanları:** sıfır bağımlılık (npm install gerekmiyor), 3 protokolün otomatik algılanması, PSK algılama/uyarı akışı, SSE ile canlı durum, makro motoru, Türkçe arayüz, mobil için zaten kısmi optimize edilmiş CSS.

### 1.2 Canlı doğrulama sonuçları (bu oturumda ölçüldü)

```text
$ PORT=8099 node server.js        → ayağa kalktı, 2 kayıtlı TV
GET /api/health                   → 200 {"ok":true,"version":"1.0.0","pinRequired":false,
                                     "urls":["http://127.0.0.1:8099","http://203.0.113.182:8099",…],"tvs":2}
GET /api/tvs/7/state              → 200 {"mode":"rest","online":true,"power":false, 7 giriş listesi}
GET /api/tvs/7/apps               → 200 uygulama listesi (YouTube, Play Store, …)
GET /manifest.json                → 404   ⚠ (route tanımlı ama dosya yok)
TV 203.0.113.90  REST :80        → 200  {"result":[{"status":"standby"}]}
                        getSystemInformation → model "KD-55X8505C", name "BRAVIA", region XEU, lang tur
                        TCP 20060             → KAPALI (Simple IP control devre dışı)
TV 203.0.113.18 ("Yedek TV")       → ERİŞİLEMEDİ (IP değişmiş veya TV kapalı olabilir)
```

**Çıkarımlar:**
1. Uygulama **gerçekten çalışıyor** ve ağdaki Sony **KD-55X8505C** (2019, Android TV) ile REST API üzerinden iletişim kurabiliyor.
2. Bu TV'de **Simple IP control kapalı**, sadece REST açık → `mode: "rest"` doğru algılanmış. 20060 portuna ait tüm kod yolları bu TV için devre dışı (sorun değil, yedek yol var).
3. **İkinci kayıtlı TV çevrimdışı** → IP değişimi senaryosu gerçek ve şu anda yaşanıyor. "Ağda Tara" akışı tam da bunun için var; Faz 2'de otomatik yeniden bulma eklemek mantıklı.
---

## 2. Geliştirme Alanları — Kod (bulgular dosya:satır referanslı)

Öncelik: **P0** = erişimi/çalışmayı bozar · **P1** = doğruluk/güvenilirlik · **P2** = hijyen/bakım.

### P0-1 · TV model adı hep boş dönüyor — `lib/bravia.js:427`

```js
state.model = [i.productName, i.deviceName].filter(Boolean).join(' ');
```

Ağdaki TV'nin `getSystemInformation` yanıtında bu anahtarlar **yok**; gelen alanlar `product`, `name`, `model`:

```json
{"product":"TV","region":"XEU","language":"tur","model":"KD-55X8505C","serial":"1234567",
 "macAddr":"02:11:22:33:44:55","name":"BRAVIA","generation":"3.9.0","area":"TUR","cid":"2B64…"}
```

**Kanıt:** `GET /api/tvs/7/state` → `"model": ""`. Bu yüzden UI'daki `#modelLabel` pill'i (`index.html:72`) hiç görünmüyor.

**Düzeltme:**
```js
state.model = [i.model || i.productName, i.name || i.deviceName].filter(Boolean).join(' ');
```

### P0-2 · PIN modu kullanılamaz durumda — `server.js:314-332` + `public/app.js`

`checkAuth()` yalnızca cookie (`pin=…`) veya `x-pin` header'ı kabul ediyor, ama:

| Kontrol | Sonuç |
|---|---|
| `grep -rn 'x-pin\|pin=\|needsPin' public/` | **boş** → istemci hiç PIN göndermiyor |
| `grep -n 'login\|Set-Cookie' server.js` | **boş** → oturum açma route'u yok |
| `authGate` → `401 {needsPin:true}` | `app.js:27-32` bu alanı okumuyor, kullanıcıya göstermiyor |

Yani `TV_REMOTE_PIN=1234 node server.js` dendiğinde **arayüz kilitli kalır ve kurtarma yolu yoktur**. iPhone'a açarken bu ciddi: ev ağındaki herkes kumandayı kullanabilir.

**Çözüm:** `POST /api/login` + `Set-Cookie: pin=…; HttpOnly; SameSite=Strict` + `app.js`'de PIN ekranı; `crypto.timingSafeEqual` ile karşılaştır (şu an `===`, timing saldırısına açık).

### P1-3 · `scanSubnet`'in `timeoutMs` parametresi ölü — `lib/discovery.js:268`

```js
async function scanSubnet({ onProgress, limit = 254, timeoutMs = 900 } = {}) { … }
```
`timeoutMs` alınıyor ama `probeIp(ip)` çağrılarına **hiç geçirilmiyor** (satır 275 ve 285) → her IP varsayılan **1800 ms** ile denenir. `limit` de dışarıdan ayarlanamıyor (`server.js:187` sadece `onProgress` veriyor). 254 IP × yavaş ağ = uzun tarama.

### P1-4 · Alt ağ taraması mantığı hatalı — `lib/discovery.js:193-242`

- `getLanSubnets`: `prefix < 16 || prefix > 28` → atla; hemen ardından `prefix > 24` → atla. pratikte **yalnızca /16…/24** taranıyor; /25–/28 gibi dar ağlar (bazı AP'ler, guest VLAN, Docker köprü ağları) **tamamen atlanıyor**. Yorum satırı ("yalnızca /24 ve daha dar ağlar") koddaki davranışla çelişiyor.
- `candidateIps`: `/16` gibi geniş ağda bile `ipParts.slice(0,3)` + `1..254` üretiyor → **sadece ilk /24 taranır**, kalan 240+ hosts hiç denenmez. Çok VLAN'lı ev ağıнда TV kaçırılır.

### P1-5 · mDNS PTR/SRV eşleşmesi kırılgan — `lib/discovery.js:92-98, 150-178`

```js
if (type === 12) { // PTR
  try { const parsed = parseDnsName(buf, offset - rdlen); inst = parsed.name; } catch {}
```
`offset - rdlen` rdata'nın başlangıcına tekabül etmiyor (offset zaten rdata'nın **sonundan** sonra ilerledi) → compression pointer içeren çok kayıtlı paketlerde instance adı yanlış/boş çıkabilir. Ayrıca `_emit()` yalnızca **SRV + A eşleşmesi** varsa çalışır; TV sadece PTR + A gönderirse (SRV yok) **hiç bulunamaz**.

### P1-6 · `power` optimistic state toggle'ı yanlış — `server.js:104`

```js
if (action === 'power') cur.state.power = params && params.on === false ? false : true;
```
`power` bir **toggle**'dır (`bravia.js:534` → `this.power(params.on !== false)`). UI doğru kararı veriyor (`app.js:780-784`: açıkken `powerOff` gönderiyor) ama doğrudan API/makro ile `{action:"power"}` gelirse cache her zaman `true` olur → 5 sn'lik poll'e kadar yanlış gösterim.

### P1-7 · `ACTIONS` tablosunda yinelenen anahtar — `lib/bravia.js:602` ve `:611`

İkisi de `key: 'input'` ("Giriş Seç" ve "Input Düğmesi"). Makro adım seçicisinde (`app.js:289-294`) iki aynı `<option value="input">` görünür; ikincisi `params.type` olmadan `execute()`'a girip **sessizce `hdmi:1`**'e düşer.

### P1-8 · IRCC kod tabloları doğrulanmalı — `lib/bravia.js:21-92`

- `next: 'AAAAAgAAAJcAAAA9Aw=='` (`:65`) ile `wide: 'AAAAAgAAAKQAAAA9Aw=='` (`:57`) aynı tuş numarasını (`0x39`) kullanıyor → en az biri yanlış olabilir.
- `powerOff`, `demo`, `actionmenu`, `androidmenu` gibi kodların tamamı Sony'nin resmî IRCC tablosuyla (`pro-bravia.sony.net`) tek tek karşılaştırılmalı. Yanlış kod = tuş ya hiç çalışmaz ya da **başka bir tuşa** basar.

### P2 · Hijyen / bakım

| # | Konum | Bulgu |
|---|---|---|
| P2-9 | `lib/bravia.js:281-287` | `_simpleCmd` içinde `simpleAnswer()` zaten `F` hatasında throw ediyor; ardından aynı `/^F+$/` kontrolü tekrarlanıyor → ölü kod |
| P2-10 | `public/app.js:64` & `:69` | `APP_STYLE` içinde `'apple tv'` anahtarı iki kez tanımlı |
| P2-11 | `public/style.css:118` | `#scanList .add-scan` seçicisi yetim — HTML'de böyle bir element yok |
| P2-12 | `lib/store.js:14-22` | Bozuk JSON'da `throw` → **sunucu açılışta çöker**. `data/tvs.json` bozulursa uygulama hiç başlamaz. Yut + `.bad` yedeği al |
| P2-13 | `server.js` sonu | `SIGINT/SIGTERM` dinleyicisi yok → açık notify TCP soketleri ve `sseClients` temizlenmiyor; systemd/Docker restart'ta 5 sn'lik notify retry'e takılıyor |
| P2-14 | `package.json` | Tek script `start`; test/lint/CI yok. En azından saf fonksiyonlar (`simpleMsg`, `parseSimple`, `parseDnsName`, `encodeDnsName`) için `node:test` ile birim testler (bağımlılık eklemeden) |
| P2-15 | `data/tvs.json` | PSK'ler düz metin; `data/` gitignore'da ama dosya izinleri açık. `chmod 600` + opsiyonel şifreleme |
| P2-16 | `server.js` router | CORS header yok → API'yi başka origin'den (Home Assistant vb.) çağıramazsın. Native app için sorun değil |
| P2-17 | `server.js:352` | Statik allowlist çok dar: `/manifest.json`'e izin veriyor ama **ikon PNG'lerine (`/apple-touch-icon.png`, `/icon-192.png`) izin vermiyor** → PWA ikonları 404 olur (Faz 1'de düzeltilecek) |
| P2-18 | `server.js:550` | `/api/discover` için rate limit/yetki yok → ağdaki herkes 254 IP'lik taramayı tetikleyebilir. PIN açıldığında çözülür |
4. **`/manifest.json` 404** → iPhone'da "Ana Ekrana Ekle" şu an ikon/ad/standalone sinyali alamıyor (Bölüm 3.1).
---

## 3. Geliştirme Alanları — UI (özellikle iPhone/mobil)

Kod tabanı tarandı (`grep -rn 'safe-area|manifest|serviceWorker|apple-touch|pwa|wakeLock' public/`) ve canlı sunucuda doğrulandı.

### 3.1 iOS "uygulama gibi" davranış için altyapı yok — **en kritik bulgu**

| Kontrol | Durum | Kanıt |
|---|---|---|
| `public/manifest.json` | **yok** | `GET /manifest.json` → **404** (route `server.js:352`'de izinli ama dosya yok) |
| `<link rel="manifest">` | **yok** | `index.html:3-10` head bölümünde sadece icon + css |
| `apple-touch-icon` | **yok** | `index.html`'de hiç geçmiyor; kökte `apple-touch-icon*.png` de yok |
| `apple-mobile-web-app-capable` | **yok** | standalone mod açılmıyor → Safari chrome (adres çubuğu) görünür |
| `apple-mobile-web-app-status-bar-style` | **yok** | standalone'da durum çubuğu açık kalır, koyu tema ile zıt |
| `apple-mobile-web-app-title` | **yok** | ikon adı `<title>`dan alınır ("Bravia Remote") |
| Service worker | **yok** | çevrimdışı kabuk / anında açılış yok |

Sonuç: iPhone'da **Paylaş → Ana Ekrana Ekle** yapıldığında ikon = ekran görüntüsü, görünüm = Safari sekmesi. "Uygulama kurmuş gibi" hissettirmez.

> ⚠️ **Önemli kısıt:** Service Worker **yalnızca güvenli bağlamda (HTTPS/localhost)** kaydedilebilir. `http://192.168.x.x:7669` üzerinde SW, Wake Lock ve `navigator.clipboard` **çalışmaz**. Plan buna göre yapılmalı (Faz 1.6).

### 3.2 Güvenli alan (notch / home indicator) yok

`index.html:5` → `viewport-fit=cover` **var**, ama CSS'te `env(safe-area-inset-*)` **hiç geçmiyor**. Standalone modda:
- Sticky `.topbar` (`style.css:42-49`, `position: sticky` `:48`) çentiğin (notch/Dynamic Island) altına girer.
- `#toasts` (`style.css:299`, `bottom: 18px`) home indicator'ın altına gömülür.
- `.modal-backdrop` (`style.css:314`) kenarlarda kesilir.

### 3.3 `100vh` iOS dinamik viewport sorunu

`style.css:35` → `min-height: 100vh` (`body` bloğu `:30-36`). iOS Safari'de `vh` adres çubuğu katlandığında da tam ekran sayar → içerik alt bar'ın altına taşar. `100dvh` (Safari 15.4+) veya `-webkit-fill-available` gerekir. Aynı şekilde `.tv-modal { max-height: 88vh }` (`:325`) ve `.scan-list { max-height: 42vh }` (`:338`).

### 3.4 Prefix eksikleri (eski Safari/iOS)

- `backdrop-filter: blur(...)` (topbar `style.css:46`, modal `:315`) → `-webkit-backdrop-filter` yok. Eski Safari'de blur hiç uygulanmaz.
- `user-select: none` **sadece** `.rbtn`'de (`:171`, taban blok `:166-172`); `.btn`, `.input-btn`, `.app-btn`, `.tab`, `.mtab`'de yok → iOS'ta uzun basmada metin seçimi/büyüteci çıkabilir.
- `-webkit-touch-callout: none` hiç yok → uzun basmada iOS çağrı menüsü.
- `-webkit-tap-highlight-color` sadece `.rbtn`'de.

### 3.5 Dokunma hedefleri HIG'in (44×44 pt) altında

| Eleman | CSS | Hesaplanan yükseklik |
|---|---|---|
| `.rbtn.t` (transport ⏮⏪▶⏸⏹⏩⏭) | `style.css:216` `font-size:15px; padding:9px 0` | ~38 px |
| `.rbtn.small` (OPT/IN/AU) | `:176` `font-size:11.5px` + taban `.rbtn` padding `:168` `11px 10px` | ~38 px |
| `.rbtn.color` | `:201` `height:40px` | 40 px |
| `.tab` | `:226-229` `padding:13px 10px` | ~42 px |
| `.mtab` | `:330-333` `padding:8px 6px` | ~34 px |

iPhone'da (390-430 pt genişlik) yanlış dokunuş riski yüksek. `min-height/min-width: 44px` + padding artırımı gerekir.

### 3.6 Durum yönetimi / iOS arka plan davranışı

- `app.js:739` → `setInterval(..., 5000)` `!document.hidden` koşullu. iOS'ta sekme/uygulama arka plana alınınca timer **dondurulur**, SSE bağlantısı kopar; geri dönünce `es.onerror` (`:694`) boş bir fonksiyon → yeniden bağlama/başlatma yok. Dönüşte `visibilitychange` ile `refreshLive()` + gerekirse `es.close()` + yeniden bağlanma şart.
- **Son seçilen TV hatırlanmıyor:** `app.js:647` → `if (!state.current && state.tvs.length) state.current = state.tvs[0];`. Sayfa her yeniden yüklendiğinde (iOS standalone uygulamalar bellekten atılabilir) **ilk TV'ye döner**. `localStorage`'e yazılmalı.
- **Wake Lock yok:** kumanda kullanırken ekran sönerek kullanıcıyı komutun ortasından çıkarır. (Not: Wake Lock güvenli bağlam gerektirir → LAN HTTP'de çalışmaz; sayfa etkileşimde tutmak için başka yol gerekir.)

### 3.7 Pano (clipboard) sessizce başarısız oluyor

`app.js:727`:
```js
el.addEventListener('click', () => { navigator.clipboard && navigator.clipboard.writeText(lan); toast('Adres kopyalandı', 'ok'); });
```
`navigator.clipboard` **yalnızca güvenli bağlamda** tanımlı. `http://203.0.113.182:7669` üzerinde `navigator.clipboard === undefined` → `&&` kısa devre yapar, **hiçbir şey kopyalanmaz**, ama kullanıcıya yine de **"Adres kopyalandı"** toast'ı gösterilir. Yani UI yanlış bilgi veriyor. `document.execCommand('copy')` fallback'i + dürüst hata mesajı gerekir.

### 3.8 Erişilebilirlik (VoiceOver)

- `aria-label` sadece `#tvSelect`'te (`index.html:24`). İkon butonlarında (`btnProbe`, `btnEditTv`, `btnDelTv`, `btnScan`) yalnızca `title` var → VoiceOver bağlamsız okur.
- Renk tuşları (`red/green/yellow/blue`, `index.html:142-145`) **içeriksiz** → ekran okuyucu "buton" der, hangi tuş olduğu belirsiz.
- `prefers-reduced-motion` hiç işlenmiyor (`toast-in`, `transition` animasyonları var).
- `:focus-visible` stili yok → Bluetooth klavye/switch erişilebilirliği zayıf.

### 3.9 Küçük UX fırsatları

- **Gerçek uygulama ikonları kullanılmıyor:** TV `getApplicationList` yanıtında `icon` URL'leri döndürüyor (canlı doğrulandı: `http://203.0.113.90/DIAL/icon/<pkg>.png`). `app.js:75-86` bunu sadece renk/slug tahmini için kullanıyor, **görseli göstermiyor**. `<img>` etiketi CORS'a tabi olmadığından TV'nin kendi ikonları doğrudan çizilebilir — mevcut harf/renk jeneriğinden çok daha iyi görünür.
- `confirm()` (`app.js:628`) iOS'ta çalışır ama stil tutarsız; özel dialog daha iyi.
- Yatay yönlendirme için ayrı düzen yok (`@media (orientation: landscape)` hiç yok); iPhone yatayda kumanda sıkışır.
- `theme-color` (`index.html:6`) iOS Safari'de desteklenmez → `apple-mobile-web-app-status-bar-style` gerekir.
---

## 4. iPhone Yol Haritası

### 4.0 Önce netleştirme: iPhone'da ne **yapılamaz**?

Bu uygulamanın mimarisi **istemci–sunucu**: mDNS keşfi, alt ağ taraması, TCP 20060 soketleri, SOAP/REST çağrıları, kalıcı durum önbelleği — hepsi **sunucuda** çalışıyor. iPhone tarafında üç sert kısıt var:

| Kısıt | Açıklama |
|---|---|
| ❌ **iPhone'da Node.js sunucusu çalıştırılamaz** | App Store'da Node runtime yok; iSH/a-Shell gibi emülatörler çok yavaş ve UDP multicast/5353 desteği güvenilir değil. Projenin "sıfır bağımlılık" ilkesiyle de çelişir. |
| ❌ **iOS arka plan kısıtı** | Bir iOS uygulaması arka plana alındığında askıya alınır; dinleyen soket tutamaz. Yani "iPhone'a kur, o keşfetsin/komut göndersin" ancak **uygulama açıkken** çalışır. |
| ❌ **Tarayıcıdan doğrudan TV'ye REST çağrısı yapılamaz** | Sony TV'ler CORS header'ı döndürmez ve `X-Auth-PSK` özel bir header olduğu için preflight tetiklenir → tarayıcı bloklar. `mode: 'no-cors'` ile özel header gönderilemez. Yani "saf web, sunucusuz" çözümü **çalışmaz**. |

**Bundan çıkan 4 gerçekçi yol:**

| # | Yol | Sunucu gerekir? | Efor | Apple hesabı | mDNS keşfi | Not |
|---|---|---|---|---|---|---|
| **A** | **PWA — "Ana Ekrana Ekle"** (mevcut mimari korunur) | ✅ Evet (PC/Pi/NAS) | 🟢 2-4 saat | Gerekmez | ✅ Sunucuda | **Önerilen ilk adım** |
| **B** | Sunucuyu 7/24 açık bir host'a taş + `.local` adı | ✅ Evet | 🟡 0.5-1 gün | Gerekmez | ✅ | A'nın doğal devamı |
| **C** | **Native iOS uygulaması** (SwiftUI; iPhone doğrudan TV'ye bağlanır) | ❌ Hayır | 🔴 3-5 gün | Mac + Xcode + Apple ID (ücretsiz = 7 gün imza) | ✅ `NWBrowser` | Gerçek uygulama; widget/Siri/haptics |
| **D** | **iOS Shortcuts** (sunucusuz, hızlı kazanım) | ❌ Hayır | 🟢 20 dk | Gerekmez | ❌ (sabit IP) | Shortcuts CORS'a tabi değil → TV'ye doğrudan HTTP atabilir |

> **Önerilen sıra: D (hemen, 20 dk) → A (bu hafta) → B (kalıcılık) → C (istersen, gerçek app).**

---

### Faz 0 · Ön koşullar ve ağ doğrulamas  *(~30 dk, kod yok)*

Bu faz atlanırsa hiçbir yazılım çözümü çalışmaz. Canlı testte "Yedek TV" (203.0.113.18) erişilemez çıktı → IP değişimi somut bir örnek.

- [ ] **TV ayarı:** `Ayarlar → Ağı ve İnternet → Ev ağı ayarları → IP kontrol`.
      Bu TV'de (KD-55X8505C) ölçülen durum: **REST açık, TCP 20060 kapalı** → REST yeterli. Eski nesil TV'ler için "Simple IP control: AÇIK" + PSK gerekir.
- [ ] **PSK:** `Kimlik doğrulama: Normal` + 4 haneli anahtar (projede `0000` kayıtlı ve çalışıyor).
- [ ] **Statik IP / DHCP rezervasyonu:** Her iki TV'ye de router'dan sabit IP ver. (Şu an `.90` çalışıyor, `.18` çalışmıyor.)
- [ ] **Ağ eşleşmesi:** iPhone **aynı SSID/VLAN**'da olmalı. Router'da **"AP / Client Isolation" KAPALI** olmalı. Guest ağ ≠ ev ağı (çapraz VLAN engeli).
- [ ] **Sunucu host'u seç:** Bu PC (`203.0.113.182`) ya da 7/24 açık bir cihaz (Raspberry Pi, NAS, Docker host). **PC kapalıyken iPhone kumanda edemez.**
- [ ] **Güvenlik duvarı:** Sunucu makinesinde `7669/tcp` LAN'a açık.
      - Windows: ilk çalıştırmada Node.js'e "Özel ağlarda" izin ver (`start.bat` notu var).
      - Linux: `sudo ufw allow 7669/tcp` veya `firewall-cmd --add-port=7669/tcp --permanent`.
      - macOS: ilk açılışta gelen izin penceresi.
- [ ] **Hızlı doğrulama:** iPhone Safari'de `http://203.0.113.182:7669` açılıyor mu? Açılıyorsa Faz A'ya geç.

> 💡 **Faz 0.5 — 20 dakikalık hızlı kazanım (Yol D):** iPhone'da **Kısayolar** → yeni Kısayol → "URL içeriğini al" →
> `POST http://203.0.113.90/sony/system`, header'lar `Content-Type: application/json` + `X-Auth-PSK: 0000`, gövde:
> ```json
> {"method":"setPowerStatus","id":1,"params":[{"status":true}],"version":"1.0"}
> ```
>
> Kısayola "Ana Ekrana Ekle" de. Sunucu olmadan tek dokunuşla TV açma. Aynı yöntemle `getPowerStatus`, `setAudioVolume` ve IRCC `X_SendIRCC` (SOAP) isteği de yapılabilir — çünkü **Shortcuts, tarayıcı gibi CORS'a tabi değildir**.

---

### Faz 1 · PWA — iPhone'da "Ana Ekrana Ekle"  *(Yol A · 2-4 saat · Apple hesabı gerekmez)*

Amaç: Aynı mimari (sunucu + tarayıcı) korunur, ama iPhone'da **ikonu, adı ve standalone görünümü** olan bir uygulama gibi açılır. Mevcut mimariye dokunmaz, geri dönüşü kolay.

> ⚠️ **Faz 1'de Service Worker YOK.** SW yalnızca HTTPS/localhost'ta kaydedilebilir; LAN üzerindeki `http://192.168.x.x:7669` için kaydedilemez. Aynı şekilde Wake Lock da güvenli bağlam ister. Bunlar Faz 2.4'teki yerel TLS ile opsiyonel olarak eklenir.

#### 1.1 · `public/manifest.json` (yeni dosya)

```json
{
  "name": "Bravia Remote",
  "short_name": "Bravia",
  "description": "Yerel ağdaki Sony Bravia TV'leri için self-hosted kumanda",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "orientation": "any",
  "background_color": "#0b0e13",
  "theme_color": "#0b0e13",
  "icons": [
    { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" },
    { "src": "/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```

#### 1.2 · `public/index.html` — `<head>` içine (satır 9'dan sonra)

```html
<link rel="manifest" href="/manifest.json" />
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<meta name="apple-mobile-web-app-title" content="Bravia" />
```

> iOS'ta `apple-touch-icon` **manifest'ten daha güvenilirdir**; ikisi birlikte kullanılmalı.

#### 1.3 · İkon PNG'leri üret (çalışma zamanı bağımlılığı değil, build adımı)

`public/icon.svg` zaten var; PNG türevleri üretilecek. Pop!_OS/Ubuntu:

```bash
sudo apt install librsvg2-bin
cd /home/cihat/projects/tv-remote/public
rsvg-convert -w 180 -h 180 icon.svg -o apple-touch-icon.png
rsvg-convert -w 192 -h 192 icon.svg -o icon-192.png
rsvg-convert -w 512 -h 512 icon.svg -o icon-512.png
# maskable: iOS/Android maskeyi kendi uygular → kenarlarda güvenli boşluk (icon %80'yi kaplasın)
rsvg-convert -w 512 -h 512 --page-height 512 --page-width 512 icon.svg -o icon-maskable-512.png
```

> **Dikkat:** `icon.svg`'de `rx="14"` yuvarlak köşe var. iOS `apple-touch-icon`'a **kendi maskesini** uygular; önceden yuvarlatılmış ikon biraz "içe içe" görünür. Tercihen `apple-touch-icon.png` için **köşesiz (rx=0), tam kare** bir varyant üret. Alternatif: ImageMagick (`convert -background none icon.svg -resize 180x180 apple-touch-icon.png`).

#### 1.4 · `server.js` — statik allowlist'i genişlet  *(P2-17'nin çözümü)*

`server.js:352` şu an sadece `/style.css`, `/app.js`, `/icon.svg`, `/manifest.json` prefixesine izin veriyor → **yeni PNG'ler 404 döner**. Minimal ve güvenli değişiklik:

```js
// server.js — MIME tablosunun hemen altına
const STATIC_FILES = new Set([
  '/index.html', '/style.css', '/app.js', '/icon.svg',
  '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png',
  '/manifest.json'
]);
```

```js
// server.js:352 — mevcut koşulu bununla değiştir
if (req.method === 'GET' && (p === '/' || STATIC_FILES.has(p))) {
```

`MIME` tablosunda `.png` (`image/png`) ve `.json` (`application/json`) **zaten var** → ek düzen gerekmez. `path.normalize` + `startsWith(PUBLIC_DIR)` koruması da yerinde kalır.
#### 1.5 · `public/style.css` — iOS düzeltmeleri

Dosya sonuna ekle (mevcut `@media` bloklarını **ezmemesi** için sonda olmalı):

```css
/* ── iOS / PWA: güvenli alan, dinamik viewport, dokunma hedefleri ── */
:root {
  --sat: env(safe-area-inset-top, 0px);
  --sab: env(safe-area-inset-bottom, 0px);
  --sal: env(safe-area-inset-left, 0px);
  --sar: env(safe-area-inset-right, 0px);
}

body { min-height: 100dvh; }                       /* 100vh iOS'ta taşır */

.topbar {
  padding-top: calc(12px + var(--sat));
  padding-left: calc(18px + var(--sal));
  padding-right: calc(18px + var(--sar));
  -webkit-backdrop-filter: blur(10px);              /* eski Safari için prefix */
}
.modal-backdrop {
  padding: calc(18px + var(--sat)) calc(18px + var(--sar)) calc(18px + var(--sab)) calc(18px + var(--sal));
  -webkit-backdrop-filter: blur(4px);
}
#toasts { bottom: calc(18px + var(--sab)); }        /* home indicator'ın altına gitmesin */

.tv-modal { max-height: 88dvh; -webkit-overflow-scrolling: touch; }
.scan-list { max-height: 42dvh; }

/* Uzun basmada iOS seçim/çağrı menüsü çıkmasın */
button, .rbtn, .btn, .input-btn, .app-btn, .tab, .mtab, .macro-builder summary {
  user-select: none; -webkit-user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
}

/* Dokunma hedefi ≥ 44pt (Apple HIG) */
@media (max-width: 720px) {
  .rbtn, .btn, .input-btn, .app-btn, .tab, .mtab { min-height: 44px; }
  .rbtn.color { height: 44px; }
  .rbtn.small { font-size: 12.5px; }
}

/* Yatay iPhone: kumanda sıkışmasın */
@media (orientation: landscape) and (max-height: 520px) {
  .remote-grid { grid-template-columns: 1fr 1fr; }
  .dpad-cluster { grid-column: auto; order: 0; }
  .dpad { grid-template-columns: repeat(3, 56px); grid-template-rows: repeat(3, 46px); }
  .power-row .btn-power { width: 64px; height: 64px; }
  main { padding-bottom: calc(12px + var(--sab)); }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }
}
```

#### 1.6 · `public/app.js` — iOS davranış düzeltmeleri

**(a) Son seçilen TV'yi hatırla** — `reloadTvs()` (`app.js:647`) ve `tvSelect` change handler'ı (`app.js:773`):

```js
const LAST_TV_KEY = 'tvremote:lastTv';

// reloadTvs() içinde, mevcut satırın yerine:
if (!state.current && state.tvs.length) {
  const lastId = parseInt(localStorage.getItem(LAST_TV_KEY), 10);
  state.current = state.tvs.find((t) => t.id === lastId) || state.tvs[0];
}

// tvSelect 'change' içinde, state.current atandıktan sonra:
if (state.current) localStorage.setItem(LAST_TV_KEY, String(state.current.id));
```

**(b) Pano fallback + dürüst geri bildirim** — `app.js:727`:

```js
function legacyCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fallback'e düş */ }
  }
  return legacyCopy(text);
}

// init() içindeki lanLink click handler'ı:
el.addEventListener('click', async () => {
  const ok = await copyText(lan);
  toast(ok ? 'Adres kopyalandı' : `Kopyalanamadı — adres: ${lan}`, ok ? 'ok' : 'err');
});
```

**(c) Arka plandan dönüşte SSE + durum tazeleme** — `connectSse()` (`app.js:670`) ve `init()` sonu:

```js
let es = null;                                   // modül düzeyinde tut

function connectSse() {
  if (es) { try { es.close(); } catch {} es = null; }
  es = new EventSource('/api/events');
  /* … mevcut addEventListener'lar aynen … */
  es.onerror = () => { /* EventSource otomatik yeniden bağlanır */ };
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  connectSse();                                  // iOS bağlantıyı düşürmüş olabilir
  if (state.current) refreshLive();              // bayat state'i hemen yenile
});
```

**(d) Erişilebilirlik etiketleri** — `index.html`'deki ikon butonlarına `aria-label`, renk tuşlarına metin:

```html
<button class="icon-btn" id="btnProbe" title="Durumu yenile" aria-label="Durumu yenile">…</button>
<button class="rbtn color red" data-action="red" title="Kırmızı" aria-label="Kırmızı tuş"></button>
```

#### 1.7 · iPhone'da kurulum (kullanıcı adımları)

1. Sunucuyu başlat: `node server.js` → konsolda `http://203.0.113.182:7669` görün.
2. iPhone'da **Safari** ile `http://203.0.113.182:7669` adresini aç (aynı Wi-Fi'da).
3. **Paylaş** (↑) → **"Ana Ekrana Ekle"** → adı "Bravia" olarak bırak → **Ekle**.
4. Ana ekrandan aç: adres çubuğu olmadan (standalone), koyu durum çubuğu ve TV ikonu ile açılmalı.

> İlk denemede ikon ekran görüntüsü ise: Safari **Geliştirici Ayarları → Önbelleği temizle** ya da sunucuyu yeniden başlatıp `Cache-Control: no-cache` ile tekrar dene (statik yanıtlarda zaten `no-cache` var, `server.js:358`).

#### 1.8 · Faz 1 kabul kriterleri

- [ ] `GET /manifest.json` → 200 JSON, `GET /apple-touch-icon.png` → 200 `image/png`
- [ ] Ana ekrandaki ikon = `icon.svg` türevi (ekran görüntüsü değil), ad = "Bravia"
- [ ] Uygulama standalone açılıyor (Safari adres çubuğu yok)
- [ ] Notch/Dynamic Island altında topbar kesiliyor değil; toast'lar home indicator'ın üstünde
- [ ] Tüm tuşlar ≥ 44 pt; yanlış tuşa basmıyorsun
- [ ] Uygulamayı arka plana al → 1 dk bekle → dön: durum bayat değil, son seçilen TV korunuyor
- [ ] `lanLink`'e dokununca "kopyalandı" **gerçekten** kopyalıyor (yapıştırmayla doğrula)
- [ ] VoiceOver ile ikon butonları anlamlı okunuyor
---

### Faz 2 · Sunucuyu kalıcılaştır — "her zaman açık"  *(Yol B · 0.5-1 gün)*

Faz 1'i iPhone'da kullanabilmek için sunucunun **7/24 açık** olması gerekir. Bu PC kapalıyken kumanda çalışmaz.

#### 2.1 · Host seçimi

| Host | Artı | Eksi |
|---|---|---|
| **Raspberry Pi 4/5 (önerilen)** | ~3 W, sessiz, 7/24, Linux | Satın alma; Node kurulumu |
| **Mevcut NAS / Synology / QNAP** | Zaten açık, Docker var | Bazı modellerde Node yok, container kısıtları |
| **Bu PC (pop-os)** | Ek donanım yok | PC kapalıyken/uykuya dalınca kumanda yok |
| **Ev sunucusu / mini PC** | Tam performans | Maliyet |

> ⚠️ **Docker notu:** `lib/discovery.js`, `os.networkInterfaces()` ile **sunucunun kendi alt ağlarını** tarar. Bridge'li Docker container'ı kendi sanal ağını (172.17.0.0/16) görür → **TV'leri bulamaz**. Container kullanacaksan `--network host` şart. (Bu makinede zaten `172.17.0.1` arayüzü görünüyor — `/api/health` çıktısından doğrulandı.)

#### 2.2 · systemd servisi (Linux/Raspberry Pi)

```ini
# /etc/systemd/system/tvremote.service
[Unit]
Description=TvRemote - Sony Bravia web kumandasi
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=cihat
WorkingDirectory=/home/cihat/tv-remote
Environment=PORT=7669
# Environment=TV_REMOTE_PIN=1234
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now tvremote
journalctl -u tvremote -f          # log akışı
```

> `Restart=always` gerçek anlam kazanması için önce **P2-13** (SIGTERM'de soketleri kapat) ve **P2-12** (bozuk JSON'da çökme) düzeltilmeli.

#### 2.3 · Kalıcı adres — iPhone'da IP hatırlamamak

1. **Router'dan DHCP rezervasyonu:** sunucu makinesine sabit IP (örn. `203.0.113.10`).
2. **mDNS/Bonjour adı:** `http://tvremote.local:7669` → iPhone Safari `.local` adlarını çözer, IP değişse bile çalışır.
   - Linux/Raspberry Pi: `sudo apt install avahi-daemon` kur, sonra `sudo avahi-publish-service -p 7669 TvRemote _http._tcp` (kalıcılık için systemd birimi).
   - macOS: `dns-sd -R TvRemote _http._tcp 7669 .` veya Sistem Ayarları → Paylaşım → Bilgisayar adı.
   - **Sıfır bağımlılık alternatifi:** `lib/mdns-announce.js` (~80 satır) — mevcut `encodeDnsName()` (`lib/discovery.js:17`) yeniden kullanılarak `_tvremote._tcp` için mini bir cevaplayıcı; projenin "npm install yok" ruhuna uygun.
3. **PIN akışını düzelt (P0-2)** — kalıcı sunucu + açık port = ev ağındaki herkes kumanda edebilir. `TV_REMOTE_PIN` set edilmeden Faz 2'yi bitirme.

#### 2.4 · Opsiyonel: yerel HTTPS (mkcert)

Gerektiğinde **yalnızca** şunlar için: Service Worker (çevrimdışı kabuk), Wake Lock (ekran açık tut), `navigator.clipboard`.

```bash
mkcert -install
mkcert tvremote.local 203.0.113.10
# server.js: https.createServer({ key, cert }) …
```
iOS'ta kök sertifikaya güvenmek için: profili cihaza gönder (Mail → Ayarlar → Profil) + **Ayarlar → Genel → About → Certificate Trust Settings**'te anahtarı aç. Küçük bir sürtünme; sadece gerçekten gerekiyorsa yap.

#### 2.5 · Otomatik TV yeniden bulma (canlıda yaşanan sorun için)

Şu an "Yedek TV" (203.0.113.18) erişilemez; kullanıcı elle "Ağda Tara" demek zorunda. Öneri:

```js
// server.js — 10 dakikada bir, çevrimdışı görünen TV'leri sessizce yeniden tara
setInterval(async () => {
  for (const tv of db.tvs) {
    const c = stateCache.get(tv.id);
    if (c && c.state && c.state.online !== false) continue;
    const found = await scanSubnet({ limit: 254 });
    const hit = found.find((f) => f.ip !== tv.ip && !db.tvs.some((t) => t.ip === f.ip));
    if (hit) {
      const oldIp = tv.ip;
      tv.ip = hit.ip; saveDb();
      const b = conn.get(tv.id); if (b) b.dispose(); conn.delete(tv.id);
      stateCache.delete(tv.id);
      sse('tv-ip-changed', { tvId: tv.id, oldIp, ip: tv.ip });
    }
  }
}, 600000).unref();
```

UI tarafında `tv-ip-changed` olayını dinleyip *"Test TV'nin IP'si değişti: 203.0.113.90 → 203.0.113.91"* toast'ı göstermek gerekir (`app.js:688-693`'teki `reloadTvs` dinleyicilerinin yanına).
---

### Faz 3 · Native iOS uygulaması  *(Yol C · 3-5 gün · Mac + Xcode + Apple ID)*

Sunucu tamamen kalkar: **iPhone doğrudan TV'ye bağlanır.** Widget, Siri, haptics ve arka plan bildirimi mümkün olur.

#### 3.1 · Teknik eşleşme — `lib/bravia.js` Swift'e taşınır

| Mevcut yetenek (`lib/bravia.js`) | iOS karşılığı |
|---|---|
| REST JSON-RPC (`POST /sony/system`, `X-Auth-PSK` header) | `URLSession` + JSON `httpBody` |
| IRCC-IP SOAP (`POST /sony/ircc`, `SOAPACTION` header) | `URLSession` (aynı header'lar) |
| Simple IP control (TCP 20060, 24 bayt `*S…\n`) | `Network.framework` → `NWConnection` (ham TCP) |
| mDNS keşfi (`_ip-control._tcp`, `_androidtvremote2._tcp`, `_sony._tcp`) | `NWBrowser` (Bonjour) + **`NetService` (DNS-SD)** — `.service` endpoint IP çözümü için (bkz. 9. oturum) |
| `IRCC` / `SIMPLE_IR` kod tabloları (`:21-92`) | Swift dictionary/enum — **birebir taşınabilir** |
| `Bravia.detect()` (REST + Simple paralel probe) | `TaskGroup` ile aynı mantık |
| `getState()` (Promise.allSettled deseni) | `async let` / `TaskGroup` |

İşin ~%70'i mevcut protokol mantığının çevirisi olur; asıl yeni iş UI (SwiftUI) ve keşif ekranı.

#### 3.2 · Info.plist — zorunlu anahtarlar (iOS 14+ yerel ağ gizliliği)

```xml
<key>NSLocalNetworkUsageDescription</key>
<string>Yerel ağdaki televizyonları bulmak ve komut göndermek için yerel ağınıza erişir.</string>
<key>NSBonjourServices</key>
<array>
  <string>_ip-control._tcp</string>
  <string>_androidtvremote2._tcp</string>
  <string>_sony._tcp</string>
</array>
```

- **İzin reddedilirse** geri kazanılmanın tek yolu: Ayarlar → Gizlilik ve Güvenlik → Yerel Ağ. Uygulamaya "Ayarları aç" yönlendirmesi (`UIApplication.openSettingsURLString`) koy.
- `NSBonjourServices` eksikse `NWBrowser` **hiç sonuç dönmez** (sessiz başarısızlık) — en yaygın kurulum hatası.
- Ek entitlement/lisans gerekmez: işlemler düz TCP/HTTP.

#### 3.3 · Dağıtım yolları

| Yöntem | Maliyet | Süre sınırı | Kimin için |
|---|---|---|---|
| **Ücretsiz Apple ID + Xcode (cihaza doğrudan kur)** | ₺0 | **7 günde bir** yeniden imzala | Kendi iPhone'unda denemek |
| **Ücretli hesap ($99/yıl) + TestFlight** | $99/yıl | 90 gün (otomatik hatırlatma) | Aile/arkadaşla paylaşım |
| App Store | $99/yıl + inceleme | Süresiz | Yayın hedefi |

**Gerekli: Mac + Xcode.** Mac yoksa alternatifler: kiralık bulut macOS (GitHub Actions macOS runner, MacStadium, Scaleway) veya Capacitor + CI (EAS / Xcode Cloud). Hepsinde sonunda Apple kimliği gerekir.

> **Not:** Ücretsiz hesapla TestFlight/App Store kapalıdır; sadece Xcode üzerinden kendi cihazına kurulum (7 gün) mümkündür.

#### 3.4 · Faz 3'e ne zaman geçmeli?

Faz 1+2'nin **yetersiz** kaldığı durumlar:
- Sunucu olmadan (yalnızca iPhone + TV) çalışsın istiyorsan.
- **Widget** (ana ekran/kilit ekranında TV durumu) veya **Siri "TV'yi aç"** istiyorsan.
- Arka planda bildirim (TV açık mı?) istiyorsan.
- **Haptics** (titreşimli tuş geri bildirimi) istiyorsan — iOS Safari'de `navigator.vibrate` **yok** (Android'e özel).

> **Ara yol:** Capacitor ile mevcut PWA'yı WKWebView'e sar → ~1 günde `.ipa`. Ama sunucu yine gerekir; widget/Siri/haptics ekleyemezsin. "Gerçek uygulama" hedefliyorsan doğrudan SwiftUI daha doğru.

#### 3.5 · Cihaza kurma (sideload) — Mac'siz derleme + imzalama

`.ipa` üretmek için yerel Mac gerekmez: **GitHub Actions macOS runner** (`ios-build.yml`
→ `build-unsigned` job; **public repoda Actions ücretsiz**) imzasız `.ipa` derler. Asıl
adım **imzalama + iPhone'a kurulum** — Apple kimliği + bir araç gerekir:

| Yöntem | Maliyet | Süre sınırı | Doğrulama durumu |
|---|---|---|---|
| Ücretsiz Apple ID + imza aracı (xtool / AltStore / SideStore) | ₺0 | 7 gün (yeniden imzala), eşzamanlı 3 app | ✅ 7 gün/3-app sınırı bilinen gerçek. ✅ **xtool Linux'ta ÇALIŞIR (DOĞRULANDI)**: `github.com/xtool-org/xtool` (20.2k★, docs xtool.sh) = Linux/WSL/macOS çapraz-platform Xcode alternatifi; "Sign and install iOS apps" + `xtool install` (ipa→cihaz) + `auth` (Apple ID) + `sdk` (Darwin SDK); xtool 2.0 (beta) Xcode projelerini derler. (AltStore/Sideloadly Win/macOS; SideStore ilk kurulum OS'ü belirsiz) |
| SideStore (imzayı otomatik yeniler) | ₺0 | 7 gün (kendi kendine yeniler) | ✅ sidestore.io: "no computer after the initial install" — **ilk kurulum bilgisayar ister**; Pop!_OS'ten ilk kurulum ⚠️ doğrulanmadı |
| UDID sertifika servisi (Signulous, KravaSign, ...) | ~$7-20/yıl | 1 yıl | ✅ var; `.p12`+`.mobileprovision` → CI `.ipa`'sını imzala. Cihaz UDID'ini 3. tarafa verirsin (gizlilik) |
| TrollStore (CoreTrust açığı) | ₺0 | süresiz | ❌ **yalnızca iOS 14.0-17.0** → **iOS 27.2.1'te çalışmaz** (bu senaryo için elendi) |
| Ücretli Apple Developer ($99/yıl) | $99/yıl | TestFlight 90 gün / Ad-Hoc 1 yıl | ✅ en temiz; TestFlight + App Store erişimi |

> **iOS 27.2.1 + Pop!_OS (Linux) + ücretsiz senaryosu:** TrollStore elendi (17.0 üstü).
> **xtool Linux'ta ÇALIŞIR — DOĞRULANDI** (`github.com/xtool-org/xtool`, 20.2k★): Linux/WSL/macOS
> çapraz-platform Xcode alternatifi; "Sign and install iOS apps" + `xtool install` (ipa→cihaz) +
> `auth` (Apple ID) + `sdk` (Darwin SDK); xtool 2.0 (beta) Xcode projelerini derler. Yani **Pop!_OS'te
> xtool ile imzala + USB'den kur** mümkün. Pratik yol: **(a) xtool'u Pop!_OS'te kur** —
> `xtool setup`→`sdk`→`auth`→build→`xtool install`→`launch` (ayrıntılar: xtool.sh first-app tutorial);
> **(b)** SideStore ilk kurulum OS'ü belirsiz (alternatif: bir Win/macOS ile ilk kurulum, sonrası
> SideStore otomatik yeniler); **(c)** UDID servisi (~$7-20/yıl, 1 yıl, OS-bağımsız). CI imzasız
> `.ipa`'yı public repoda ücretsiz üretir; xtool ile lokal derleyip imzalamak da seçenek.
>
> **✅ DOĞRULANDI (bu oturumda, Pop!_OS 26.04):** xtool 2.0.0-beta.6 + Swift 6.4.4 (swiftly,
> `--platform ubuntu24.04`) + XcodeGen (kaynaktan derlendi) + libxml2/ICU compat shim ile
> `.xcodeproj` derlendi; `xtool auth` + `xtool xcode install Xcode.xip` (iOS SDK) + `xtool dev run`
> ile free Apple ID imzalama + iPhone'a kurulum + developer-profile trust **başarılı** (app çalışıyor).
> Tam recipe + tuzaklar (cihaz kaydı `dev run`'da, USB/Trust/Developer Mode, 7-gün, RX stall) →
> **`ios/README.md` → "Linux'ta derleme + kurulum (xtool)"**. Derleme: commit `14fc000`.

---

### Faz 4 · iOS'a özel iyileştirmeler  *(opsiyonel)*

| Özellik | Yol A (PWA) | Yol C (native) | Not |
|---|---|---|---|
| Ana ekran ikonu + standalone | ✅ Faz 1 | ✅ | — |
| Kilit ekranı / ana ekran **widget** | ❌ | ✅ WidgetKit | Sunucu API'sini okur veya doğrudan TV'ye REST çeker |
| **Siri / "Hey Siri"** komutu | 🟡 Kısayollar (sunucu API'sine HTTP) | ✅ App Intents | En pratigi: Kısayol → "TV'yi aç" → sunucunun `POST /api/tvs/7/command` ucuna istek |
| **Haptics** (tuşta titreşim) | ❌ (`navigator.vibrate` iOS'ta yok) | ✅ `UIImpactFeedbackGenerator` | PWA'da alternatif: kısa `AudioContext` "tık" sesi |
| **Wake Lock** (ekran açık kalsın) | 🟡 yalnızca HTTPS | ✅ | LAN HTTP'de çalışmaz → Faz 2.4 gerekir |
| Ekranı açık tutma (HTTP'de) | 🟡 `<video>` hilesi / kullanıcı etkileşimi | ✅ | Kaba ama işe yarar |
| **Apple Watch** uygulaması | ❌ | ✅ watchOS target | — |
| Focus / otomasyon ("eve dönüşte TV'yi aç") | 🟡 Kısayollar otomasyonu | ✅ | Sunucusuz da yapılabilir |
| Çevrimdışı kabuk (SW) | 🟡 yalnızca HTTPS | ✅ | — |
| Push bildirimi | 🟡 iOS 16.4+ web push (HTTPS şart) | ✅ APNs | — |
---

### 4.5 Önerilen sıralama ve zaman çizelgesi

| Sıra | İş | Efor | Sonuç |
|---|---|---|---|
| **0** | Faz 0 — ağ/TV ön koşulları + DHCP rezervasyonu | 30 dk | iPhone Safari'de `http://203.0.113.182:7669` **zaten çalışıyor** (kod değişikliği yok) |
| **0.5** | Faz 0.5 — iOS Kısayollar ile sunucusuz TV açma | 20 dk | Ana ekranda tek dokunuşluk "TV'yi aç" |
| **1** | Faz 1 — PWA (manifest + apple meta + iOS CSS/JS düzeltmeleri) + P0-1, P0-2, P2-17 | 2-4 saat | **iPhone'da gerçek uygulama gibi** ikon/standalone/koyu çubuk |
| **2** | Faz 2 — kalıcı host (Pi/NAS) + systemd + `.local` adı + PIN akışı + otomatik yeniden keşif | 0.5-1 gün | PC kapalıyken de çalışır, adres hatırlanmaz, güvenli |
| **3** | (İsteğe bağlı) Faz 3 — native SwiftUI uygulaması | 3-5 gün + Mac | Sunucusuz, widget/Siri/haptics'li gerçek app |
| **4** | (İsteğe bağlı) Faz 4 — widget, Siri, haptics, watch | Değişken | iOS'a özel ekstralar |
| **Paralel** | P1-3…P1-8 ve P2 maddeleri (tarama, mDNS, IRCC tablosu, testler) | 1-2 gün | Keşif güvenilirliği + bakım |

**Toplam "uygulama gibi" süresi: ~1 gün** (Faz 0 + 0.5 + 1 + 2). Native app ise buna 3-5 gün + Mac/Apple hesabı eklenir.

### 4.6 Riskler, kısıtlar ve dikkat edilecekler

| Risk / kısıt | Etki | Azaltma |
|---|---|---|
| **iOS Safari arka planda SSE/timer'ı durdurur** | Dönünce bayat durum | Faz 1.6(c): `visibilitychange` → yeniden bağlan + `refreshLive()` |
| **Standalone web app bellekten atılabilir** | Sayfa yeniden yüklenir | Faz 1.6(a): `localStorage` ile son TV; sunucu state'i zaten kalıcı (`data/tvs.json`) |
| **HTTP (LAN) → SW, Wake Lock, clipboard çalışmaz** | Özellik kısıtı | Clipboard fallback (1.6b); Wake Lock/SW için Faz 2.4 (mkcert) |
| **TV'nin IP'si DHCP ile değişir** | "Çevrimdışı" | DHCP rezervasyonu (Faz 0) + otomatik yeniden keşif (Faz 2.5) |
| **Router AP/client isolation** | iPhone ↔ TV engeli | Router ayarını kapat (Faz 0) |
| **`NSBonjourServices` eksik (native)** | Keşif sessizce boş döner | Info.plist kontrol listesi (Faz 3.2) |
| **Yerel ağ izni reddedildi (native)** | Uygulama TV'yi göremez | Ayarlar yönlendirmesi + ilk açılışta açıklama ekranı |
| **Ücretsiz Apple ID ile 7 gün imza** | Her hafta yeniden kurulum | $99/yıl hesap veya Xcode ile otomatik yeniden imzala |
| **IRCC kodları doğrulanmamış (P1-8)** | Tuşlar çalışmaz/yanlış tuş | Resmi Sony tablosuyla karşılaştır + birim test |
| **PIN akışı bozuk (P0-2)** | Ev ağındaki herkes kumanda edebilir | Faz 1'de `POST /api/login` + UI PIN ekranı |
| **`/api/discover` yetkisiz tetiklenebilir (P2-18)** | 254 IP taraması / yavaşlama | PIN + basit rate limit |

### 4.7 Faz 1 sonrası hızlı doğrulama komutları

```bash
cd /home/cihat/projects/tv-remote
PORT=7669 node server.js &
sleep 1
# PWA dosyaları gerçekten sunuluyor mu?
curl -s -o /dev/null -w 'manifest      %{http_code} %{content_type}\n' http://127.0.0.1:7669/manifest.json
curl -s -o /dev/null -w 'apple-icon    %{http_code} %{content_type}\n' http://127.0.0.1:7669/apple-touch-icon.png
curl -s -o /dev/null -w 'icon-192      %{http_code} %{content_type}\n' http://127.0.0.1:7669/icon-192.png
curl -s -o /dev/null -w 'icon-512      %{http_code} %{content_type}\n' http://127.0.0.1:7669/icon-512.png
curl -s -o /dev/null -w 'maskable      %{http_code} %{content_type}\n' http://127.0.0.1:7669/icon-maskable-512.png
# head etiketleri eklendi mi?
curl -s http://127.0.0.1:7669/ | grep -E 'manifest|apple-touch-icon|apple-mobile-web-app'
# TV hâlâ erişilebilir mi?
curl -s http://127.0.0.1:7669/api/tvs/7/state | head -c 200
```

Beklenen: beş dosya da **200**, `grep` en az 5 satır döndürür, `/api/tvs/7/state` `"online":true` verir.

---

## 5. Özet

**Uygulama sağlıklı ve çalışıyor.** Sıfır bağımlılık, 3 resmî Sony arayüzünün otomatik algılanması, SSE canlı durum, makro motoru ve Türkçe mobil-uyumlu arayüz güçlü yanları. Bu analizde ağdaki **Sony KD-55X8505C**'ye canlı REST isteği atıldı; `/api/tvs/7/state` ve `/api/tvs/7/apps` doğru veri döndürdü.

**iPhone için kritik mimari gerçeği:** iPhone'da bu sunucu çalıştırılamaz (Node runtime yok + iOS arka plan kısıtı) ve tarayıcı Sony TV'ye doğrudan REST çağrısı yapamaz (CORS + `X-Auth-PSK` preflight). Dolayısıyla ya **sunucuyu evde açık tutup iPhone'u PWA/native istemci olarak kullanacaksın** (Yol A/B), ya da **tüm protokol mantığını Swift'e taşıyıp sunucusuz native app yapacaksın** (Yol C).

**En kısa yol:** Faz 0 (ağ) → Faz 0.5 (Kısayollar, 20 dk) → **Faz 1 (PWA, 2-4 saat)** → Faz 2 (kalıcı host, 0.5-1 gün). Böyle bir günde iPhone'da ana ekranda ikonu olan, standalone açılan, koyu temalı, güvenli alan uyumlu bir "TV kumandası" uygulamasına sahip olursun.

**Önce düzeltilmesi gereken 3 kod bulgusu (Faz 1 ile birlikte):**
1. **P0-1** `lib/bravia.js:427` — model adı hep boş (`model`/`name` alanlarını kullan).
2. **P0-2** `server.js:314-332` + `public/app.js` — PIN modu kullanılamaz (login route + UI ekranı yok).
3. **P2-17** `server.js:352` — statik allowlist PWA ikonlarını 404'e düşürüyor.
