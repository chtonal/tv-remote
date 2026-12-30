# TvRemote — kalıcı çalıştırma (Yol B)

Bu klasör, sunucuyu **7/24 açık** tutmak için hazır artefaktlardır. Ana proje
(`server.js`, `lib/`, `public/`) değişmeden kullanılır.

## 1) systemd (Linux / Raspberry Pi — önerilen)

```bash
# 1. Repoyu kopyala
sudo mkdir -p /opt/tvremote && sudo cp -r server.js lib public package.json /opt/tvremote/
sudo mkdir -p /opt/tvremote/data && sudo cp data/*.json /opt/tvremote/data/ 2>/dev/null || true

# 2. Servis birimini kur
sudo cp deploy/tvremote.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tvremote

# 3. Doğrula
systemctl status tvremote --no-pager
journalctl -u tvremote -f
curl -s http://127.0.0.1:7669/api/health
```

> `User=` ve `WorkingDirectory=` değerlerini kendi kullanıcı_yoluna göre düzenle.
> PIN istiyorsan birim içindeki `Environment=TV_REMOTE_PIN=` satırını aç.

## 2) Docker

```bash
docker build -f deploy/Dockerfile -t tvremote .
docker run -d --name tvremote --restart unless-stopped \
  --network host \
  -v "$PWD/data:/app/data" \
  -e PORT=7669 \
  tvremote
```

> ⚠️ **`--network host` şart.** Bridge modda container kendi sanal ağını
> (172.17.0.0/16) görür; `lib/discovery.js` `os.networkInterfaces()` ile
> **container'ın** alt ağlarını tarar → TV'leri bulamaz. Host network'te
> makinenin gerçek LAN arayüzleri görünür.

## 3) Kalıcı adres — `http://tvremote.local:7669`

iPhone Safari `.local` (Bonjour/mDNS) adlarını çözer, böylece IP'yi hatırlamana
gerek kalmaz.

```bash
# Linux — hostname'i tvremote yap, avahi otomatik çözümsün
sudo hostnamectl set-hostname tvremote
sudo apt install avahi-daemon && sudo systemctl enable --now avahi-daemon

# macOS — Sistem Ayarları → Paylaşım → Bilgisayar adı: tvremote
# veya elle yayın:
dns-sd -R TvRemote _http._tcp 7669 .
```

Ayrıca router'dan bu makineye **DHCP rezervasyonu** ver (opsiyonel ama önerilir).

## 4) Güvenlik duvarı

```bash
# Ubuntu/Pop!_OS
sudo ufw allow 7669/tcp
# firewalld
sudo firewall-cmd --permanent --add-port=7669/tcp && sudo firewall-cmd --reload
```

## 5) Yedekleme

Tek klasör: `data/` (`tvs.json` + `macros.json`). Bunu yedekle; geri kalan her
şey koddan gelir.

```bash
tar czf tvremote-backup-$(date +%F).tar.gz data/
```
