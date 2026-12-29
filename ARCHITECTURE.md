# Apex Formula 2026 — Mimari ve Klasör Yapısı

Bu belge, Chrome üzerinde çalışan gerçekçi 3D açık tekerlekli yarış simülatörü **Apex Formula 2026**'nın tam mimarisini, 7 fazlı yol haritasını, performans stratejisini ve kurgusal şampiyona tasarımını tanımlar. Gerçek bir motor sporları organizasyonunun adı, logosu, takımları, pilotları veya sponsorları kullanılmaz.

## 1. Teknoloji Yığını

| Katman | Teknoloji | Görev |
| --- | --- | --- |
| İstemci / Derleme | Vite + TypeScript (strict) | Modüler, hızlı geliştirme ve üretim paketi |
| 3D Render | Three.js (WebGL2, ACESFilmic) | PBR malzeme, gölge, HDRI, post-processing, instancing, LOD |
| Fizik Motoru | Rapier3D (`@dimforge/rapier3d-compat`, WASM) | **60 Hz sabit adımlı** deterministik fizik (istemci + sunucu ortak) |
| Çok Oyunculu | Colyseus (Node.js) — Faz 6 | Sunucu otoriteli 20 araçlık odalar, tahmin + düzeltme + interpolasyon |
| Arayüz | Semantik HTML / CSS | Sıfır çerçeve yüküyle yüksek yenilemeli telemetri, HUD, lobi |
| Test | Vitest | Headless Node.js üzerinde deterministik fizik birim ve entegrasyon testleri |

## 2. Çekirdek Mimari Prensipleri

1. **Ortak Deterministik Fizik (`shared/`)**: Tüm araç fiziği, Pacejka lastik modeli, aktif aerodinamik, güç aktarma organları, ERS ve süspansiyon kodları DOM veya Three.js bağımlılığı olmadan `@apex/shared` paketinde yaşar. Aynı kod hem tarayıcıda hem Faz 6 Colyseus sunucusunda çalışır.
2. **60 Hz Sabit Adım Akümülatörü (`FIXED_DT = 1 / 60`)**: Render hızı 30/60/120/144 Hz ne olursa olsun fizik adımı sabittir. Büyük kare gecikmeleri (`dt > 0.1 s`) sarmal çöküşünü (spiral of death) önlemek için sınırlandırılır.
3. **Sürüş Fiziği — Raycast Süspansiyon**: Her araç için 4 tekerlek bağlantı noktasından aşağı yönlü Rapier `castRayAndGetNormal` ışını atılır (kendi şasi collider'ı hariç). Yay/amortisör (asimetrik basma/açılma) ve viraj denge çubuğu (ARB) kuvvetleri hesaplanarak normal yük bulunur.
4. **2026 Teknik Kuralları**:
   - **Minimum Kütle**: 768 kg.
   - **Hibrit Güç Ünitesi**: İçten yanmalı motor (~400 kW) + MGU-K (350 kW, MGU-H yok), 4.0 MJ batarya.
   - **8 İleri + Geri + Boş Vites**, ayarlanabilir fren dengesi (%50 – %65 ön).
   - **Aktif Aerodinamik (DRS yok)**:
     - **Viraj Modu (Z-Mode)**: Yüksek yere basma kuvveti, yüksek sürükleme.
     - **Düzlük Modu (X-Mode)**: Ön ve arka kanat açıklığı düzleşir, düşük sürükleme ve azaltılmış yere basma.
     - **Güvenlik Kuralı**: Fren basıncı (> %15), yüksek direksiyon açısı (> %35) veya düşük hız (< 100 km/s) durumunda otomatik Viraj Moduna döner.
   - **Overtake (Geçiş) Modu**: Standart MGU-K çıkışı 290 km/s üzerinde doğrusal olarak 355 km/s'de 0 kW'a iner; Geçiş Modu 350 kW gücü 337 km/s'ye kadar sürdürür ve ek enerji payı (+0.5 MJ) sağlar.
5. **Güvenli Çapraz Tarayıcı Girdi Katmanı**: Klavye (hız duyarlı yumuşatma), Gamepad API oyun kolu ve direksiyon seti modu (ayarlanabilir dönüş açısı, ölü bölge, pedal eksen tersleme).

## 3. Monorepo Klasör Yapısı (Faz 1 – Faz 7)

```text
apex-formula-2026/
├── package.json                       # npm workspaces kök tanımı
├── tsconfig.base.json                 # Katı (strict) TypeScript ayarları
├── ARCHITECTURE.md                    # Mimari ve yol haritası (bu belge)
├── CREDITS.md                         # Lisans ve dış asset referans defteri
├── shared/                            # İstemci + Sunucu ortak deterministik çekirdek
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts                   # Dışa aktarımlar
│       ├── math/
│       │   └── vec3.ts                # Saf 3D vektör/kuaterniyon matematiği
│       ├── data/
│       │   ├── carSpec2026.ts         # 2026 araç, süspansiyon, Pacejka, aero, güç ünitesi sabitleri
│       │   ├── teams.ts               # 10 kurgusal takım, 20 kurgusal pilot, renk paletleri
│       │   └── circuits/              # (Faz 2) Pist ayar dosyaları (yükseklik, eğim, pit yolu)
│       ├── physics/
│       │   ├── types.ts               # CarInput, WheelState, AeroMode, ErsMode, CarTelemetry
│       │   ├── pacejka.ts             # Pacejka Magic Formula + sürtünme elipsi
│       │   ├── aerodynamics.ts        # Aktif aero (Viraj/Düzlük) + güvenlik dönüşü
│       │   ├── powertrain.ts          # 8 vites, ICE + MGU-K, ERS rejenerasyon ve Geçiş Modu
│       │   ├── assists.ts             # Aç/kapa ABS ve Çekiş Kontrolü (TC)
│       │   ├── suspension.ts          # Yay, asimetrik amortisör ve ARB
│       │   ├── vehicleController.ts   # 60 Hz Rapier3D araç kontrolcüsü
│       │   └── __tests__/             # Vitest deterministik fizik testleri
│       ├── track/                     # (Faz 2) GeoJSON -> Spline, kerb, bariyer, pit üretici
│       ├── race/                      # (Faz 3-4) Tur/sektör, ceza, güvenlik aracı, pit/lastik stratejisi
│       └── net/                       # (Faz 6) Ortak ağ paket şemaları ve snapshot tipleri
├── client/                            # Vite + Three.js + HTML/CSS istemci
│   ├── index.html
│   ├── vite.config.ts
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── main.ts                    # Uygulama başlatıcı, 60 Hz döngü, bağlayıcılar
│       ├── styles/
│       │   └── hud.css                # Motorsport telemetri ve ayar arayüzü stilleri
│       ├── input/
│       │   ├── keyBindings.ts         # Klavye tuş atamaları ve Türkçe açıklamaları
│       │   └── inputManager.ts        # Klavye + Gamepad + Direksiyon yöneticisi
│       ├── render/
│       │   ├── sceneManager.ts        # Three.js sahne, ışık, gölge, kalite ön ayarları
│       │   ├── proceduralCarMesh.ts   # Animasyonlu aktif aero kanatlı 2026 araç modeli
│       │   ├── testProvingGround.ts   # Faz 1 test pisti (1.2 km düzlük, viraj, skidpad, tümsekler)
│       │   ├── cameraController.ts    # T-Cam, Kokpit, Takip (Faz 7'de TV eklenecek)
│       │   ├── trackRenderer.ts       # (Faz 2) Spline pist, kerb, run-off, bariyer, garaj
│       │   ├── effects/               # (Faz 5) Lastik dumanı, kıvılcım, lastik izi, yağmur, bloom
│       │   └── environment/           # (Faz 5) HDRI, instanced seyirci, ağaç, şehir çevresi
│       ├── audio/                     # (Faz 7) Devre göre motor, lastik, rüzgar, telsiz
│       ├── net/                       # (Faz 6) Colyseus istemci, tahmin, interpolasyon
│       └── ui/
│           └── drivingHud.ts          # Türkçe sürüş HUD, telemetri ve ayar çekmecesi
└── server/                            # (Faz 6) Colyseus + Rapier3D sunucu
    ├── package.json
    ├── tsconfig.json
    └── src/
        └── index.ts                   # Faz 6 giriş noktası iskeleti
```

## 4. Performans Stratejisi (Orta Seviye Laptopta 60 FPS Hedefi)

- **Kalite Ön Ayarları (`Düşük / Orta / Yüksek`)**: Piksel oranı (`devicePixelRatio`), gölge haritası çözünürlüğü (kapalı / 1024 / 2048), kenar yumuşatma (FXAA/MSAA) ve çizim mesafesi tek panelden değiştirilebilir.
- **Instancing**: Bariyer direkleri, tribün seyircileri, ağaçlar, aydınlatma direkleri ve fren tabelaları `THREE.InstancedMesh` ile tek draw-call olarak çizilir.
- **LOD (Level of Detail)**: Uzak araçlar ve çevre yapıları mesafeye göre basitleştirilmiş geometriye geçer.
- **Sıkıştırma (Faz 5)**: Dış GLB/GLTF modeller `Draco`, dokular `KTX2` (Basis Universal) ile sıkıştırılarak VRAM ve yükleme süresi düşürülür.

## 5. Kurgusal Takımlar (Yasal Uyumluluk)

Gerçek seri, takım, pilot veya sponsor adı kullanılmaz. Tüm araç renk şemaları, numaralar ve pilot isimleri tamamen kurgusaldır (`shared/src/data/teams.ts`):

1. **Kızıl Oklar Racing** (`KOR`) — Kerem Demir / Emre Yılmazer
2. **Borealis GP** (`BOR`) — Mika Lindholm / Soren Halvorsen
3. **Alabaster Motorsport** (`ALA`) — Matteo Conti / Lucas Moreau
4. **Solstice Engineering** (`SOL`) — David Bennett / Arda Kaya
5. **Obsidian Apex Team** (`OBS`) — Kenji Takahashi / Liam Foster
6. **Valerian Scuderia** (`VAL`) — Diego Navarro / Hugo Martin
7. **Meridian Grand Prix** (`MER`) — Noah Lindqvist / Caner Aydın
8. **Cobalt Dynamics** (`COB`) — Tomasz Nowak / Victor Silva
9. **Stratos Racing Works** (`STR`) — Jonas Weber / Yiğit Aksoy
10. **Aurelia Competition** (`AUR`) — Antoine Bernard / Samet Çelik

## 6. Faz Durumu

- **Faz 1 — Sürüş & 2026 Fiziği**: Uygulamada (bu iterasyon).
- **Faz 2 — GeoJSON Pist Sistemi**: Planlandı (`github.com/bacinger/f1-circuits` verisi, önce 1 kusursuz pist).
- **Faz 3 — Yarış & AI**: Planlandı.
- **Faz 4 — Pit & Strateji**: Planlandı.
- **Faz 5 — Görsellik & Atmosfer**: Planlandı.
- **Faz 6 — Online (Colyseus, 20 araç)**: Planlandı.
- **Faz 7 — Ses, Gelişmiş Arayüz & Replay**: Planlandı.
