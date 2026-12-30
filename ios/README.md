# Bravia Remote — native iOS uygulaması (Yol C)

> ⚠️ **Bu klasör ana Node projesinden bağımsızdır.** Kod, derleme ayarı veya
> bağımlılık paylaşmaz. Ana proje (`server.js`, `lib/`, `public/`) buraya
> **gerek duymaz**; bu uygulama TV'ye **doğrudan** bağlanır (sunucusuz).
>
> **Not (güncel — DOĞRULANDI ✅):** Kod **Linux'ta (Pop!_OS) derlendi + iPhone'a kuruldu** —
> macOS gerekmeden, **xtool** (çapraz-platform Xcode alternatifi) + ücretsiz Apple ID ile.
> İlk gerçek derleme 5 Swift derleyici hatası düzeltilerek başarılı oldu (commit `14fc000`);
> app cihazda **uçtan uca doğrulandı**: Bonjour keşfi (NetService/DNS-SD) iki TV'yi listeliyor,
> `detect` + REST komutları çalışıyor. Cihazda teşhis edilen 3 hata düzeltildi (commit `c71bfe7`,
> `1e03c52`) → aşağıdaki **"Keşif + kontrol — cihazda doğrulanan dersler"** bölümü.
> Tam Linux recipe → **"Linux'ta derleme + kurulum (xtool)"** bölümü.

> ## 📲 iPhone'a nasıl kurarım?
>
> **→ [`INSTALL.md`](./INSTALL.md)** — 5 farklı kurulum yolunun karşılaştırması
> (PWA, GitHub Actions ile Mac'siz derleme, AltStore, Xcode, TestFlight),
> hangi hesabın neye imkân verdiğini, 7 gün / 90 gün sınırlarını ve
> sorun giderme tablosunu içerir.
>
> Kısası: **TestFlight ücretli Apple Developer Program ($99/yıl) gerektirir.**
> Ücretsiz hesapla yalnızca Xcode/AltStore üzerinden kurulum yapılır ve imza
> **7 günde bir** yenilenmesi gerekir. Mac'in yoksa
> [`.github/workflows/ios-build.yml`](../.github/workflows/ios-build.yml)
> ile derlemeyi GitHub'ın macOS runner'ında yaptırıp `.ipa`'yı
> AltStore/Sideloadly ile telefona kurabilirsin.

## Ne işe yarar?

`lib/bravia.js`'teki protokol mantığının Swift portu:

| Node (`lib/bravia.js`) | Swift (`BraviaRemote/`) |
|---|---|
| REST JSON-RPC (`POST /sony/*`, `X-Auth-PSK`) | `BraviaClient.rest()` — `URLSession` |
| IRCC-IP SOAP (`POST /sony/ircc`) | `BraviaClient.ircc()` — `URLSession` |
| Simple IP control (TCP 20060, 24 bayt) | `BraviaClient.simple*()` — `Network.framework` (`NWConnection`) |
| `IRCC` / `SIMPLE_IR` kod tabloları | `IRCC.swift` — birebir port |
| `Bravia.detect()` (REST + Simple paralel probe) | `BraviaClient.detect()` — `TaskGroup` |
| `getState()` / `execute()` | aynı API, Swift `async/await` |
| mDNS keşfi (`lib/discovery.js`) | `Discovery.swift` — `NWBrowser` + `NetService` (DNS-SD) |
| `data/tvs.json` kalıcılığı | `TVStore.swift` — Application Support JSON |

## Gereksinimler

- **Mac + Xcode 15+** (koşulsuz)
- **iOS 16+** cihaz veya simülatör (simülatör TV'ye ulaşamaz; gerçek cihaz şart)
- **Apple kimliği**
  - Ücretsiz: Xcode ile cihaza kurulum, imza **7 gün** geçerli
  - Ücretli ($99/yıl): TestFlight / App Store

## Kurulum

```bash
# 1. XcodeGen (projeyi .xcodeproj olarak üretir — elle proje dosyası yazmak yok)
brew install xcodegen

# 2. .xcodeproj üret
cd ios && xcodegen generate && open BraviaRemote.xcodeproj

# 3. Xcode'da:
#    - Signing & Capabilities → Team: Apple Kimliği'ni seç
#    - Bundle Identifier: net.tvremote.braviaremote (çakışırsa değiştir)
#    - Run (▶) → iPhone'unu seç
```

XcodeGen yerine projeyi elle de kurabilirsin: Xcode'da yeni "iOS App" (SwiftUI)
projesi oluştur, sonra `BraviaRemote/*.swift` dosyalarını sürükle ve
`Info.plist`'teki anahtarları ekle.

## Linux'ta derleme + kurulum (xtool — macOS'siz) ✅

Pop!_OS/Ubuntu üzerinde macOS olmadan, ücretsiz Apple ID ile derleyip iPhone'a kurmak mümkün.

### 1. Toolchain
```bash
# xtool 2.0 (AppImage) — NOT: release tag'inde 'v' yok; releases/latest=1.27.0 (SwiftPM-only, .xcodeproj derleyemez)
curl -fL -o ~/.local/bin/xtool https://github.com/xtool-org/xtool/releases/download/2.0.0-beta.6/xtool-x86_64.AppImage
chmod +x ~/.local/bin/xtool
# Swift (swiftly) — NOT: Pop!_OS Swiftly listesinde yok → --platform ubuntu24.04; --assume-yes prompt kilidini acar
swiftly init --platform ubuntu24.04 --assume-yes --quiet-shell-followup
. "$HOME/.local/share/swiftly/env.sh"
```
**libxml2/ICU compat shim:** Pop!_OS 26.04 libxml2 **16** + ICU **78** ship eder; Swift toolchain (Ubuntu 24.04 için derlenmiş) `libxml2.so.2` (2.9.14) + `libicu74` ister. Noble `.deb`'leri `dpkg-deb -x` ile `~/swift-compat-deb`'e aç. Host toolchain komutlarında `LD_LIBRARY_PATH=~/swift-compat-deb/usr/lib/x86_64-linux-gnu` export et.

### 2. Xcode + iOS SDK (~10GB)
```bash
xtool auth                          # Apple ID (2FA)
xtool xcode install ~/Downloads/Xcode_27.3.xip   # Xcode bileşeni + iPhoneOS SDK
xtool xcode status                  # "installed" + SDKs
```

### 3. Derleme + kurulum
```bash
cd ios
# .xcodeproj üret — XcodeGen kaynaktan derlenir (Linux'ta brew yok); libxml2 uyusu için explicit -Xlinker gerekir
LD_LIBRARY_PATH=~/swift-compat-deb/usr/lib/x86_64-linux-gnu xcodegen generate
# Derle + cihazda çalıştır (register + provision + sign + install + run)
LD_LIBRARY_PATH=~/swift-compat-deb/usr/lib/x86_64-linux-gnu xtool dev run --configuration release
```

### Kritik tuzaklar
- **Cihaz kaydı** `xtool dev run`/`install` sırasında olur (targetDevice set) — `xtool dev build --sign` DEĞİL (targetDevice nil → "no devices on this team" 409 hatası).
- **iPhone:** USB + **Trust** + **Developer Mode** (Ayarlar→Gizlilik ve Güvenlik→Geliştirici Mod) + **kilitan çıkık**. Restart/Developer Mode sonrası re-trust; kilitli cihazda USB Restricted Mode data'yı bloklar (usbmuxd **RX transfer stall** → cihaz düşer).
- **Free Apple ID:** profil **7 günde** expire (yeniden `xtool dev run`); eşzamanlı 3 app; ilk açılışta Ayarlar→Genel→VPN ve Cihaz Yönetimi→developer profili **Trust**.
- **xtool 2.0 alt komutları:** `sdk` kaldırıldı→`xcode`; `dev build`/`dev run`; `ds devices`/`teams`; `install`; `launch`.

## Info.plist — zorunlu anahtarlar

iOS 14+ **yerel ağ gizliliği** ve **Bonjour** izinsiz çalışmaz:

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

- `NSBonjourServices` **eksikse `NWBrowser` hiç sonuç dönmez** (sessiz başarısızlık) — en yaygın hata.
- İzin kullanıcı **reddederse** geri kazanılmanın tek yolu: Ayarlar → Gizlilik ve Güvenlik → Yerel Ağ. Uygulama bunu `Discovery.swift` içinde "Ayarları aç" bağlantısıyla yönlendirir.
- `NSAppTransportSecurity → NSAllowsLocalNetworking = true`: TV'ler düz HTTP (80) konuşur; ATS varsayılan olarak engeller.

## Keşif + kontrol — cihazda doğrulanan dersler

App gerçek iPhone'da uçtan uca doğrulandı (iki Sony Bravia TV keşfi + REST komutları).
Bu sırada **cihaz loglarıyla** (`idevicesyslog`) teşhis edilen üç önemli ders:

### 1. DNS-SD çözümü: `NetService`, `NWConnection` değil
`NWBrowser` TV'leri bulur (PTR/SRV) ama sonuç `.service` endpoint gelir. Bu endpoint'i
**`NWConnection` ile çözmek ÇALIŞMAZ** — cihazda doğrulandı: `remoteEndpoint` `.service`'te
kalır (`.hostPort`'a dönmez), TCP connect (`*.local:6466`) timeout olur. Doğru yol:
**`NetService` (DNS-SD)** — `resolve(withTimeout:)` SRV+A'yı çözer, TCP bağlamaz,
`hostName` + `addresses` döner. `addresses` (sockaddr blob) → IPv4: `sa_family` 0. ofsette,
`sin_addr` 4. ofsette (`inet_ntop`). `NetService` instance'ları resolve sırasında **strong
reference** ile tutulmalı + aynı service tekrar çözülmemeli (`resolvingNames` dedupe).

### 2. SimpleIP: continuation sızıntısı (TCPSession dealloc)
`SimpleIPTransport.request` içinde `TCPSession(...).start()` local temporary oluşturur; tüm
closure'lar `[weak self]` yakaladığı için instance `.start()` sonrası **hemen dealloc olur** →
timeout work + state handler `self=nil` → `CheckedContinuation` **hiç resume olmaz** →
`probeSimple`/`detect` sonsuza dek asılı kalır (syslog: *SWIFT TASK CONTINUATION MISUSE*).
Çözüm: aktif oturumlar statik registry'de strong reference (`retainSelf`/`releaseSelf`).

### 3. Hata surface etme: "PSK gerekli" Yanlış pozitif
`getState()` `.rest` sorguları `quietRest` ile sarılı → **tüm hatalar yutulup nil** döner.
Power+volume nil olunca "PSK gerekli" (`needsPsk`) **tahmin** edilirdi; oysa gerçek neden
bağlantı/zaman aşımı olabiliyordu. Düzeltme: power sorgusunun hatası yakalanıp **gerçek
`BraviaError`** fırlatılır.

> **Keşif PSK kullanmaz** — PSK sadece kontrol (`X-Auth-PSK`) içindir. Bir TV'nin taramada
> görünmemesi PSK kaynaklı olamaz: ya o anki DNS-SD çözümü başarısızdır (intermittent
> `-72007`) ya da TV ağda yoktur. Teşhis: `ping` + `curl -X POST .../sony/system` + `arp`.

## TV tarafı hazırlığı (ana projeyle aynı)

`Ayarlar → Ağı ve İnternet → Ev ağı ayarları → IP control`
- Yeni nesil (2019+, örn. ağdaki KD-55X8505C): **REST** yeter, 4 haneli PSK gir.
- Eski nesil: **Simple IP control: AÇIK** (TCP 20060).
- iPhone ve TV **aynı Wi-Fi/VLAN**'da olmalı; router'da "AP/client isolation" kapalı.

## Mac'te derleme — doğrulama kontrol listesi

Bu kod **Linux'ta (xtool) derlendi** (commit `14fc000`) — ilk gerçek derleme 5 hatayı düzeltilerek başarılı oldu; app cihazda çalışıyor. Aşağıdaki liste doğrulama rehberi niteliğinde (cihazda kısmen test edildi):

1. `xcodegen generate` hatasız bitti mi? (`.xcodeproj` oluştu mu?)
2. Signing: Team + Bundle Identifier çakışmadı mı?
3. Cihazda ilk açılışta **"Bravia Remote yerel ağa erişmek istiyor?"** izni çıktı mı? → **İzin ver**.
4. Keşif sekmesi: `NWBrowser` sonuç döndürüyor mu? Dönmmıyorsa `NSBonjourServices` değerlerini kontrol et.
5. Manuel IP ile ekle → "Bağlantıyı test et" → mod (`rest` / `simple`) doğru mu?
6. Güç tuşu: TV standby'dan açılıyor mu?
7. `IRCC.swift` tabloları `lib/bravia.js:21-92` ile **satır satır** karşılaştırıldı mı? (Yanlış kod = yanlış tuş.)
8. iOS 16+ API'leri: `NWConnection`, `NWBrowser` imzaları Xcode sürümüne göre değişebilir — ilk derlemede derleyici hatalarını düzelt.

## Bilinen sınırlar

- **Arka plan:** iOS uygulamaları arka planda askıya alınır; süreli görev (~30 sn)
  sadece "bitişe yakın" işler içindir. Uygulama açıkken çalışır, kapalıyken çalışmaz.
- **Widget / Siri / haptics** bu iskelette yok — Faz 4'te eklenecek.
- Simülatör TV'ye ulaşamaz (sanal ağ); test için **gerçek cihaz** gerekli.
