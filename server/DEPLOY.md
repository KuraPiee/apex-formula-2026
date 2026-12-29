# Apex Formula 2026 — Çok Oyunculu Sunucu Yayınlama (Deploy) Rehberi

Bu rehber, Colyseus tabanlı **Apex Formula 2026** çok oyunculu / Host & Co-op sunucusunu yerel ortamda çalıştırmayı ve internette (Render, Railway, Fly.io veya Docker) yayınlamayı adım adım anlatır.

---

## 1. Yerel Geliştirme (Localhost)

Proje kök dizininden:

```bash
npm run dev:server
```

Sunucu varsayılan olarak **`http://localhost:2567`** (WebSocket: **`ws://localhost:2567`**) adresinde başlar.

### Faydalı Uç Noktalar
- **Sağlık kontrolü:** `GET /health` → `{ status: "ok", uptimeSec, rooms }`
- **Oda kodu ile oda bulma:** `GET /api/rooms/:code` (ör. `GET /api/rooms/AF7K2P`) → `{ roomId, roomCode, phase, players, maxPlayers }`
- **WebSocket:** `ws://localhost:2567`

İstemcide `ÇOK OYUNCULU` sekmesinde sunucu adresi varsayılan olarak `ws://localhost:2567` gelir.

---

## 2. Ortam Değişkenleri (Environment Variables)

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `PORT` | `2567` | HTTP ve WebSocket dinleme portu |
| `CORS_ORIGIN` | `*` | İzin verilen istemci origin'leri (virgülle ayırabilirsiniz, ör. `https://oyun.com,https://www.oyun.com`) |

---

## 3. Docker ile Çalıştırma

`server/` klasöründe:

```bash
cd server
docker build -t apex-formula-server .
docker run -d -p 2567:2567 --name apex-server apex-formula-server
```

Kontrol:

```bash
curl http://localhost:2567/health
```

> **Not:** `server/Dockerfile`, sunucunun `@apex/shared` paketine çalışma zamanı bağımlılığı olmadığı için doğrudan `server/` klasörü bağlamıyla (context) çalışır.

---

## 4. Ücretsiz / Hızlı Bulut Dağıtımı

### A. Render.com
1. Render'da **New → Web Service** seçin ve GitHub reponuzu bağlayın.
2. **Root Directory:** `server`
3. **Runtime:** `Docker` (veya Node: Build `npm install && npm run build`, Start `npm start`)
4. **Health Check Path:** `/health`
5. Ortam değişkenleri: `PORT=2567`, isteğe bağlı `CORS_ORIGIN=https://istemci-adresiniz.com`
6. Deploy sonrası verilen `https://apex-server-xxxx.onrender.com` adresini istemcide **`wss://apex-server-xxxx.onrender.com`** olarak girin.

### B. Railway.app
1. **New Project → Deploy from GitHub Repo** seçin.
2. Ayarlardan **Root Directory** olarak `server` tanımlayın.
3. Railway `Dockerfile`'ı otomatik algılar ve `PORT` değişkenini kendisi atar.
4. Oluşan domain'i istemcide **`wss://<railway-domain>`** olarak kullanın.

### C. Fly.io
`server/` dizininde:

```bash
fly launch --no-deploy
fly deploy
```

Health check ve WebSocket trafiği `PORT` üzerinden otomatik yönlendirilir.

---

## 5. Arkadaşlarınla Oynamak (Host & Co-op)

1. Sunucunun çalıştığından emin olun (yerelde `npm run dev:server` veya bulutta `wss://...`).
2. Host oyuncu `ÇOK OYUNCULU` sekmesinde **Sunucu Adresi**ni girip **ODA KUR (HOST CO-OP)** butonuna basar.
3. Oluşan **6 haneli Oda Kodu**nu (ör. `AF7K2P`) arkadaşına gönderir.
4. Arkadaş oyuncu aynı sunucu adresine **KODLA KATIL** alanından bu kodu yazıp odaya katılır.
5. Host pist, hava durumu, araç sınıfı ve tur sayısını belirleyip **YARIŞI BAŞLAT** butonuna basınca tüm oyuncular eş zamanlı olarak piste çıkar.

> **Not (Yerel Ağ / LAN):** Aynı Wi-Fi ağındaki arkadaşlarınla oynamak için sunucu adresi olarak bilgisayarının yerel IP'sini (`ws://192.168.1.XX:2567`) kullanabilirsin. Windows Güvenlik Duvarında TCP `2567` portuna izin vermeyi unutma.

---

## 6. Bağlantı Sorunları ve Çözümler
- **Sunucuya bağlanılamıyor:** `npm run dev:server` çalışıyor mu? `http://localhost:2567/health` adresinden doğrulayın.
- **HTTPS istemciden `ws://` hatası:** Siteniz `https://` ile yayınlandıysa sunucu adresi de mutlaka **`wss://`** olmalıdır.
- **Oda bulunamadı (404):** Kod 6 karakterli büyük harf olmalıdır ve oda hâlâ açık olmalıdır (`finished` sonrasında veya herkes çıkınca oda otomatik kapatılır).
- **Kısa süreli kopma:** Sunucu, beklenmedik bağlantı kopmalarında oyuncunun koltuğunu **20 saniye** boyunca `allowReconnection` ile saklar.
