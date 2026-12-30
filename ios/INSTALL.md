# iPhone'a Kurulum Rehberi — BraviaRemote

Bu belge, `ios/` altındaki native SwiftUI uygulamasını kendi iPhone'una kurmanın
tüm yollarını karşılaştırır. Araştırma sonuçları Apple'ın ve GitHub'ın kendi
belgelerinden alınmıştır (kaynaklar sonda).

---

## Kısa cevap

**TestFlight, ücretli Apple Developer Program üyelği ($99/yıl) gerektirir.**
Ücretsiz Apple hesabı bu özelliğe sahip değildir — Apple'ın kendi
"Developer account overview" karşılaştırma tablosunda TestFlight, App Store
Connect ve Xcode Cloud satırları yalnızca "Apple Developer Program member"
kolonunda işaretlidir.

Ücretsiz hesabın Xcode ile sınırı şudur (Apple'ın kendi ifadesiyle):

> "Provisioning profiles that enable apps to be installed on a device will
> expire 7 days from issuance. You'll need to rebuild and reinstall your app
> to your device after expiration."
>
> "You can register up to 3 devices, which expire after 7 days. You can install
> up to 3 apps per device."

Yani ücretsiz hesabla: **her 7 günde bir yeniden imzalama**, **cihaz başına 3
uygulama**, **en fazla 3 kayıtlı cihaz**.

Bu projede ayrıca bir kısıt daha var: **bu Linux makinesinde Xcode/Swift
araç zinciri yok** (`xcodebuild`, `swift`, `swiftc`, `xcodegen`, `fastlane`
hepsi YOK). iOS uygulaması burada derlenemez.

---

## Karar tablosu

| # | Yol | Hesap | Süre | Bilgisayar gerekir | Maliyet |
|---|-----|-------|------|--------------------|---------|
| 0 | **PWA** (Add to Home Screen) | yok | sonsuz | hayır | 0 ₺ |
| 1 | **GitHub Actions → .ipa → AltStore/Sideloadly** | ücretsiz | 7 gün (oto-yenile) | Windows **veya** Mac | 0 ₺ |
| 2 | **Xcode + ücretsiz hesap** | ücretsiz | 7 gün | Mac | 0 ₺ |
| 3 | **GitHub Actions → TestFlight** | **ücretli** | 90 gün | **hayır** (CI yapıyor) | $99/yıl |
| 4 | **Xcode + ücretli hesap + TestFlight** | ücretli | 90 gün | Mac | $99/yıl |

**Öneri:** Önce Yol 0'ı (PWA) kullan — hesap, imzalama ve 7 gün sınırı yok,
şu anda zaten çalışıyor. Native uygulamaya geçmek istiyorsan ve elinde
Windows veya Mac varsa Yol 1; hiç bilgisayar istemiyorsan Yol 3.

---

## Ortak ön koşullar (bütün yollar için)

1. **Aynı Wi-Fi.** Uygulama TV'ye yerel ağda doğrudan bağlanır
   (port 80 REST + 20060 Simple IP). Sunucu (`server.js`) gerekmez — ama
   telefon TV ile aynı ağda olmalı. Mobil veri/VPN üzerinden çalışmaz.

2. **Developer Mode açık olmalı** (iOS 16+). Geliştirme sertifikasıyla
   imzalanmış veya sideload edilmiş uygulamalar için zorunludur:
   `Ayarlar → Gizlilik ve Güvenlik → Developer Mode → aç → yeniden başlat`.
   Bu anahtar kapalıyken uygulama ana ekranda görünür ama açılışta çöker.

3. **Yerel ağ izni.** İlk açılışta iOS "BraviaRemote yerel ağdaki
   cihazları bulsun mu?" sorar. **İzin vermezsen** keşif ve bağlantı
   tamamen sessizce başarısız olur. `Info.plist` içinde
   `NSLocalNetworkUsageDescription` ve `NSBonjourServices` tanımlıdır;
   iptirsen `Ayarlar → Gizlilik ve Güvenlik → Yerel Ağ → BraviaRemote`
   üzerinden geri açabilirsin.

---

## Yol 0 — PWA (hesap yok, 2 dakika) ⭐ önce bunu dene

Zaten bu repoda kurulmuş durumda. Native uygulamaya hiç gerek olmadığını
görmek için:

1. Sunucu çalışıyor olsun: `npm start` (port **7669**)
2. iPhone Safari → `http://<sunucu-ip>:7669`
3. Paylaş → **Ana Ekrana Ekle**

Sonuç: tam ekran, kendi simgesi ("Bravia"), safe-area uyumlu, çevrimdışı
cache'lenmiş. Eksiği: arka planda çalışmaz; SSE bağlantısı sekme arkaya
alınınca kopar (bu yüzden `visibilitychange` ile yeniden bağlanma zaten
eklendi).

---

## Yol 1 — GitHub Actions ile Mac'siz .ipa üretimi ⭐ önerilen

**Fikir:** Derlemeyi senin bilgisayarında değil GitHub'ın macOS runner'ında
yap. İndirdiğin `.ipa`'yı telefonuna AltStore veya Sideloadly ile kur.

GitHub'ın kendi belgesine göre macOS runner'lar mevcut (`actions_macos`,
özel repolarda dakika başına $0.062) ve **"Standard GitHub-hosted runners
in public repositories"** ücretsizdir. Yani **public** bir repoya itersen
derleme tamamen bedava.

### Adım 1 — Repoyu GitHub'a taşı

```bash
cd /home/cihat/projects/tv-remote
git init
git add -A
git commit -m "tv-remote 1.1.0: PWA + native iOS app"

# GitHub'da bos bir repo olustur, sonra:
git remote add origin git@github.com:<kullanici>/<repo>.git
git branch -M main
git push -u origin main
```

> Not: Bu dizin şu an **git deposu değil**, o yüzden ilk adım `git init`.
> `.gitignore` zaten `data/psk.json`, `node_modules` ve `ios/build/` gibi
> hassas/üretilmiş dosyaları dışlıyor — `git push` öncesi `git status`
> ile kontrol et, `psk.json` göndermeyenlerde olmasın.

### Adım 2 — Workflow'un çalıştığını doğrula

`.github/workflows/ios-build.yml` eklendi. `push` sonrası **Actions**
sekmesinde "Build unsigned .ipa" job'ı çalışır. Yeşil olursa **Artifacts**
bölümünden `BraviaRemote-unsigned-ipa` indir.

İçindeki `BraviaRemote-unsigned.ipa` **imzasızdır** — tek başına kurulmaz.
Bir sonraki adımda ücretsiz Apple hesabınla imzalanacak.

### Adım 3 — İmzala ve kur (Windows veya Mac gerekir)

**a) AltStore** (altstore.io)
- Bilgisayarına **AltServer** kur: macOS 11+ veya Windows 10+ gerekir
  (resmi Linux sürümü yok).
- AltServer → menü çubuğu / sistem tepsisi → **AltStore**'u iPhone'a kur.
- AltStore içinde "+" → indirdiğin `.ipa`'yı seç → Apple Account ile imzala.
- AltServer aynı Wi-Fi'da kaldığı sürece **7 günlük imzayı otomatik yeniler**;
  elle müdahale gerekmez.

**b) Sideloadly** (sideloadly.io) — Windows ve macOS
- `.ipa`'yı sürükle, ücretsiz Apple Account ile imzala, cihaza kur.
- Otomatik yenileme yok; 7 gün dolunca tekrarlaman gerekir.

### Adım 4 — Cihazda ilk açılış

1. Uygulamayı aç → **Yerel ağ** iznini VER.
2. TV'yi elle ekle: `203.0.113.90`, PSK `0000` (canlı testte doğrulandı).
3. "Ağda ara" da çalışır (mDNS + subnet taraması).

### 7 gün dolarsa

Uygulama "untrusted developer" hatası verir. Çözüm: yenile (AltStore
otomatik yapar) veya `.ipa`'yı yeniden imzala. **Bu, ücretsiz hesabın
bilinen sınırıdır** — Apple bilerek öyle tasarlamış.

---

## Yol 2 — Xcode ile (Mac + ücretsiz hesap)

Elinde Mac varsa en doğrudan yol. Yine 7 gün sınırı geçerli.

```bash
brew install xcodegen
cd ios
xcodegen generate
open BraviaRemote.xcodeproj
```

Xcode'da:
1. **BraviaRemote** target → *Signing & Capabilities* → **Team**: kendi
   Apple Account'unu seç (personal team).
2. **Bundle Identifier** çakışırsa değiştir (örn. `com.<sen>.braviaremote`).
3. Cihazı USB ile bağla, run destination olarak seç, **Run**.
4. İlk seferde Apple geliştirici profiline güvenmelisin:
   `Ayarlar → Genel → VPN ve Cihaz Yönetimi → Geliştirici Uygulamaları → güven`.

> **Simülatör TV'ye ulaşamaz** — simülatör kendi Mac'inin ağını kullanır ve
> mDNS multicast'i TV'nin subnet'ine iletmez. Gerçek cihaz şart.

---

## Yol 3 — GitHub Actions → TestFlight (bilgisayar hiç gerekmez)

Ücretli üyelik varsa en temiz yol: derleme, imzalama ve yükleme tamamen
CI'da olur. Bilgisayarına hiçbir şey kurmazsın.

### Ön koşullar

- **Apple Developer Program** ($99/yıl) — TestFlight ücretsiz hesapta yok.
- Bir **App ID** kayıtlı olmalı: `net.tvremote.braviaremote`
  (App Store Connect'te app oluştururken de açılır).
- Bir **distribution sertifikası** + **provisioning profile**.

### GitHub secrets'larını ayarla

`Repo → Settings → Secrets and variables → Actions`:

| Secret | Nereden |
|--------|---------|
| `APPLE_TEAM_ID` | developer.apple.com → Membership (10 karakter) |
| `APPLE_CERT_BASE64` | `base64 -i dist.p12` (Keychain Access'ten dışa aktar, şifre koy) |
| `APPLE_CERT_PASSWORD` | o `.p12` dışa aktarırken girdiğin şifre |
| `APPLE_PROFILES_BASE64` | `base64 -i profile.mobileprovision` |
| `ASC_KEY_ID` | App Store Connect → Users and Access → Integrations → App Store Connect API |
| `ASC_ISSUER_ID` | aynı sayfada görünen issuer id |
| `ASC_KEY_P8_BASE64` | `base64 -i AuthKey_XXXX.p8` |

Base64 üretme komutu (Mac'te):

```bash
base64 -i dist.p12            | pbcopy   # APPLE_CERT_BASE64
base64 -i profile.mobileprovision | pbcopy # APPLE_PROFILES_BASE64
base64 -i AuthKey_XXXX.p8     | pbcopy   # ASC_KEY_P8_BASE64
```

### Çalıştır

**Actions → iOS build → Run workflow.** İki job sırayla çalışır:
`build-unsigned` (imzasız doğrulama) → `testflight` (imzala + ASC'ye yükle).

Yükleme tamamlandıktan sonra build Apple tarafında **işlenir** (processing)
— bu 5–30 dakika sürebilir. Sonra TestFlight uygulamasından daveti
kabul edip kurarsın.

> Bu yolun avantajı: **build 90 gün geçerli**, imza yenileme derdi yok,
> ve tamamen uzaktan yönetiyorsun. Dezavantajı: $99/yıl.

---

## Yol 4 — Xcode + ücretli hesap + TestFlight

Yol 3'ün elle yapılan hali. Mac'te `Product → Archive` → Organizer →
**Distribute App** → *TestFlight & App Store*. Aynı 90 gün geçerli.
Ekipçe çalışıyorsanız veya App Store'a çıkarmayı düşünüyorsanız bu yol.

---

## Sorun giderme

| Belirti | Sebep | Çözüm |
|---------|-------|-------|
| Uygulama ana ekranda var ama açılmıyor | Developer Mode kapalı | `Ayarlar → Gizlilik ve Güvenlik → Developer Mode` |
| "Untrusted Developer" uyarısı | Geliştirici profiline güvenilmemiş | `Ayarlar → Genel → VPN ve Cihaz Yönetimi` → güven |
| Uygulama 7 günde bir çöküyor | Ücretsiz hesabın imzası doldu | Yeniden imzala / AltStore'a otomatik yenilat |
| Keşif listesi boş | Yerel ağ izni reddedilmiş | `Ayarlar → Gizlilik ve Güvenlik → Yerel Ağ` |
| "TV'ye bağlanılamıyor" | Farklı ağ / VPN / AP izolasyonu | Aynı Wi-Fi; router'da AP isolation kapalı olmalı |
| Simple IP (20060) çalışmıyor | Bu TV'de port kapalı | Normal — canlı testte KD-55X8505C sadece REST (80) yanıtlıyor; uygulama otomatik REST'e düşer |
| PSK hatalı | TV'de gösterilenden farklı | TV: `Ayarlar → Ağ Ev Ağ Kurulumu basit IP denetimi` |
| CI derlemesi imza hatası veriyor | Sertifikata private key eşleşmiyor | `.p12`'i Keychain Access'ten "private key ile" dışa aktar |

---

## Kaynaklar (erişim tarihi 29 Aralık 2026)

- Apple — *Developer account overview* (ücretsiz vs ücretli karşılaştırma
  tablosu, 7 gün / 3 cihaz / 3 uygulama sınırları):
  `developer.apple.com/support/compare-memberships/`
- Apple — *TestFlight*: `developer.apple.com/testflight/`
  (iç testçiler ≤100, dış testçiler ≤10000, cihaz başına ≤30 build)
- AltStore — `altstore.io` ("AltStore Classic requires AltServer to install";
  "AltServer macOS requires macOS 11 or later"; "AltServer Windows requires
  Windows 10 or later")
- GitHub Docs — *About billing for GitHub Actions* (macOS runner SKU
  `actions_macos` = $0.062/dk; "Standard GitHub-hosted runners in public
  repositories" ücretsiz):
  `docs.github.com/en/billing/.../about-billing-for-github-actions`
- fastlane — *gym* action (`--export_method ad-hoc` App Store/TestFlight
  dışı için): `docs.fastlane.tools/actions/gym/`

> **Doğrulanamayan:** Apple'ın Developer Mode doküman sayfasına
> (`developer.apple.com/documentation/xcode/enabling-developer-mode-on-your-device`)
> bu ortamdan erişilemedi (404). iOS 16+ için Developer Mode gerekliliği
> ve `Ayarlar → Gizlilik ve Güvenlik → Developer Mode` yolu yaygın biçimde
> biliniyor, ancak cihazında bir kez sen doğrula.
