# Lisanslar ve Kaynak Defteri (CREDITS.md)

Bu proje, tüm dış varlıkların lisanslarını şeffaf şekilde takip eder. Gerçek yarış serisi, takım, pilot veya sponsor logoları içermez.

## 1. Şu An Kullanılan Prosedürel / Kodla Üretilmiş Varlıklar (Faz 1)

| Varlık | Tür | Üretici / Dosya | Lisans |
| --- | --- | --- | --- |
| 2026 Açık Tekerlekli Araç Modeli | Prosedürel 3D Mesh | `client/src/render/proceduralCarMesh.ts` | MIT (Proje içi) |
| Test Pisti Asfaltı ve Çizgiler | Prosedürel Canvas Doku | `client/src/render/testProvingGround.ts` | MIT (Proje içi) |
| Fren Mesafe Tabelaları (150/100/50 m) | Prosedürel Canvas Doku | `client/src/render/testProvingGround.ts` | MIT (Proje içi) |
| Kurgusal Takım Renk Şemaları | JSON / TypeScript Verisi | `shared/src/data/teams.ts` | MIT (Proje içi) |

## 2. Aktif Ses Örnekleri (Audio Samples — `client/public/assets/audio/`)

Gerçek kayıtlı motor, lastik ve çarpışma ses örnekleri (`SoundEngine` çoklu RPM çapraz geçiş motoru):

| Dosya | Açıklama | Kaynak / Yazar | Lisans |
| --- | --- | --- | --- |
| `v12_2k.wav` – `v12_10k.wav` | V12 / V10 motor RPM bant döngüleri (`v12d-2..10.wav`) | CryHam / Stunt Rally 3 (`stuntrally/stuntrally3`) | CC-BY 4.0 |
| `v8t_2k.wav` – `v8t_10k.wav` | V6 Turbo Hybrid taban RPM bant döngüleri (`v8f-2..10.wav`) | CryHam / Stunt Rally 3 (`stuntrally/stuntrally3`) | CC-BY 4.0 |
| `ev_motor.wav` | Elektrikli motor / MGU-K ıslığı (`hover_r2.wav`) | JotrainG / CryHam / Stunt Rally 3 | CC0 |
| `turbo_whine.wav` | Turbo / invertör ıslığı (`turbo2.wav`) | CryHam / Stunt Rally 3 | CC0 |
| `tire_squeal.wav` | Lastik kayma döngüsü (`tires_squal_loop.wav`) | audible-edge / OpenGameArt | CC-BY 3.0 |
| `crash_1.wav`, `crash_2.wav`, `crash_heavy.wav` | Çarpışma & metal sürtünme efektleri (`01.wav`, `07.wav`, `scrap.wav`) | Halleck / CryHam / Stunt Rally 3 | CC-BY 4.0 |

## 3. Aktif 3D Araç Modelleri (Kullanıcı Tarafından Sağlanan Sketchfab `.glb` — `client/public/assets/models/`)

Aşağıdaki 5 sıkıştırılmış `.glb` modeli (Draco + WebP optimizasyonu) ilgili araç sınıfı/takım eşleşmelerinde kullanılır; yerel Draco çözücüleri `client/public/draco/` altındadır (`three/examples/jsm/libs/draco/gltf/`, MIT/Apache-2.0):

| Dosya | Eşleşen Sınıf / Takım | Kaynak Arşiv | Durum |
| --- | --- | --- | --- |
| `client/public/assets/models/car_2026_red.glb` | `af26` + `kizil-oklar` (`KOR`) | `f1-ferrari-sf26.zip` (Sketchfab — kullanıcı tarafından sağlandı) | Aktif |
| `client/public/assets/models/car_2026_silver.glb` | `af26` + `borealis` / `obsidian` (`BOR` / `OBS`) | `2026-mercedes-w17 (1).zip` (Sketchfab — kullanıcı tarafından sağlandı) | Aktif |
| `client/public/assets/models/car_2026_navy.glb` | `af26` + `cobalt` / `alabaster` (`COB` / `ALA`) | `2026-redbull-rb22.zip` (Sketchfab — kullanıcı tarafından sağlandı) | Aktif |
| `client/public/assets/models/car_2005_v10.glb` | `classic_v10` (tüm takımlar) | `2005-ferrari-f2005.zip` (Sketchfab — kullanıcı tarafından sağlandı) | Aktif |
| `client/public/assets/models/car_2010_silver.glb` | `classic_v12` (tüm takımlar) | `2010-mercedes-w01.zip` (Sketchfab — kullanıcı tarafından sağlandı) | Aktif |

> Not: Kalan takımlar, `electric_fe` ve `safety_gt` yüksek kaliteli prosedürel 3D gövde modellerini (`proceduralCarMesh.ts`) kullanır. Dış `.glb` modellerinin yeniden dağıtımında ilgili Sketchfab yaratıcısının lisans koşullarına (CC-BY vb.) uyulması gerekir.

## 4. Planlanan Dış Assetler (İndirme ve Yerleştirme Listesi)

Otomatik indirme gerektirmeyen temiz bir başlangıç için Faz 1 tamamen prosedürel modellerle çalışır. Dış modelleri eklemek istediğinizde aşağıdaki kaynaklardan indirip belirtilen klasörlere bırakabilirsiniz; indirdiğinizde lisans bilgisini bu tabloda **Aktif** olarak işaretleyin.

| Kategori | Kaynak | Önerilen Lisans | Örnek Bağlantı | Hedef Dosya Adı | Durum |
| --- | --- | --- | --- | --- | --- |
| Açık Tekerlekli Araç (yüksek detay) | Sketchfab | CC0 veya CC-BY 4.0 | https://sketchfab.com/search?features=downloadable&licenses=cc0&licenses=cc-by&q=open+wheel+race+car&type=models | `client/public/assets/models/car_2026.glb` | Opsiyonel (Şu an prosedürel) |
| Pist Kenarı Objeleri (koniler, bariyer, bayrak, tribün) | Kenney Racing Kit | CC0 | https://kenney.nl/assets/racing-kit | `client/public/assets/models/kenney-racing/` | Faz 2–5 |
| Ağaçlar, Çevre & Araç Props | Quaternius | CC0 | https://quaternius.com/packs/ | `client/public/assets/models/quaternius/` | Faz 5 |
| Düşük Poligon Şehir & Garaj Objeleri | Poly Pizza | CC0 / CC-BY | https://poly.pizza/ | `client/public/assets/models/polypizza/` | Faz 5 |
| HDRI Gökyüzü Ortamları (Gündüz, Bulutlu, Gece) | Poly Haven | CC0 | https://polyhaven.com/hdris | `client/public/assets/hdri/track_day.hdr`, `track_night.hdr` | Faz 5 |
| PBR Asfalt, Çakıl, Çim, Beton Dokuları | ambientCG | CC0 | https://ambientcg.com/list?category=Asphalt,Grass,Gravel,Concrete | `client/public/assets/textures/asphalt/` | Faz 2–5 |
| Pit Ekibi Animasyonları | Mixamo | Adobe Mixamo (Ücretsiz ticari/kişisel kullanım) | https://www.mixamo.com/ | `client/public/assets/animations/pit_crew_*.glb` | Faz 4 |
| Pist Geometrisi (Faz 2) | bacinger/f1-circuits | MIT | https://github.com/bacinger/f1-circuits | `shared/src/data/circuits/geojson/` | Faz 2 |

## 4. Açık Kaynak Yazılım Bağımlılıkları

- **Three.js** — MIT License (https://threejs.org/)
- **Rapier3D (`@dimforge/rapier3d-compat`)** — Apache-2.0 License (https://rapier.rs/)
- **Vite** — MIT License (https://vitejs.dev/)
- **TypeScript** — Apache-2.0 License (https://www.typescriptlang.org/)
- **Vitest** — MIT License (https://vitest.dev/)
