# PiyikCraft 3D + 2D

Studio video berbasis kode dua mode, ala WahidCraft buatan sendiri.
Mode **3D Sculta**: model dibangun dari kode Sculta-Pipe oleh mesin Sculta
(WASM), dianimasikan dan diterangi Three.js. Mode **2D WahidCraft**: kode
format WahidCraft (`export const config` + `export function draw(ctx, state)`,
state berisi time/width/height/progress/frame/duration/fps/math) digambar
langsung di Canvas 2D, contoh bawaannya Kipas Emas Imlek. Kedua mode berbagi
preview, caption overlay, dan export deterministik Mediabunny + WebCodecs.
Semuanya jalan di browser, tidak ada server; mode 2D bisa dipakai tanpa
menunggu unduhan WASM Sculta.

Fitur: 3 template (Lentera Ramadan, Gembok Cybersecurity, Server Rack),
editor kode, unduh GLB, preview loop seamless play/pause/scrub, rasio
16:9 / 9:16 / 1:1, durasi 5/10/15 detik (config kode 2D bisa menambah pilihan), export
24/30/60 fps di kedua mode (config fps 60 otomatis memilih 60; jumlah
frame export persis durasi x fps), 7 preset gerakan kamera halus (mode 3D)
(Klasik, Push-in Sinematik, Orbit Rendah, Orbit 360, Crane Turun,
Zoom Dramatis, Handheld Halus), latar malam berbintang / transparan alpha /
hijau chroma, export MP4, WebM VP9 alpha, dan PNG sequence ZIP alpha
sampai 4K. Di mode 2D latar transparan mengosongkan canvas sebelum
kode menggambar, jadi kode yang mengecat latarnya sendiri akan menutupi
alpha-nya; latar "Sesuai kode" memakai config.background.

## Struktur

```text
index.html          halaman studio (template 3D + contoh 2D tertanam, UI langsung terisi)
css/app.css         gaya (token desain: meja kerja malam, aksen amber)
js/app.js           logika studio
vendor/             three.js, GLTFLoader, RoomEnvironment, mediabunny (lokal)
vendor/sculta/      edge.mjs + sculta.wasm + lisensi Sculta
_headers            aturan cache/MIME Cloudflare Pages
```

Tidak ada build step dan tidak ada request eksternal. Semua aset disajikan
dari hosting sendiri supaya cache browser bekerja (kunjungan berikutnya
jauh lebih cepat; WASM 1,9 MB hanya diunduh sekali).

## Deploy ke Cloudflare Pages (dari GitHub)

1. Push repo ini ke GitHub.
2. Cloudflare Dashboard → Workers & Pages → Create → Pages →
   Connect to Git → pilih repo ini.
3. Build settings: framework preset **None**, build command **kosong**,
   build output directory **`/`** (root repo).
4. Deploy, lalu di project Pages → Custom domains → tambahkan
   `piyikcraft.anakpiyik.my.id`. Karena domain `anakpiyik.my.id` sudah ada
   di Cloudflare yang sama, record DNS subdomain dibuat otomatis.
5. Setiap push ke branch utama akan deploy ulang otomatis. Kalau mengubah
   file di `css/`, `js/`, atau `vendor/`, naikkan penanda versi `?v=...`
   di `index.html`/`js/app.js` supaya cache lama tidak dipakai
   (file-file itu di-cache immutable 1 tahun lewat `_headers`).

Catatan: export MP4 memakai WebCodecs, jadi browser terbaik adalah
Chrome/Edge versi terbaru. WebM transparan dan PNG sequence juga di
browser yang sama.

## Gerbang PIN (opsional, belum dipasang)

Seperti WahidCraft, studio ini bisa dikasih gerbang PIN. Belum dipasang
karena belum dipilih. Pilihan paling kuat di Cloudflare Pages adalah
Cloudflare Access (login email/OTP) di depan subdomain, atau PIN sederhana
di sisi klien (hanya penghalang kasual, kode tetap bisa dilihat). Putuskan
dulu sebelum dipasang.

## Lisensi

Mesin model [Sculta](https://github.com/wrong-nebula/sculta) berlisensi
**GPL-3.0-or-later**; teks lisensi lengkap ada di `LICENSE-sculta.txt`
(dan `vendor/sculta/LICENSE-sculta.txt`). Karena Sculta dibundel di repo
ini, distribusi publik repo/situs ini tunduk pada GPL: lisensi dan akses
ke kode sumber Sculta harus ikut disertakan. Three.js MIT
(`vendor/LICENSE-three.txt`), Mediabunny MPL-2.0
(`vendor/LICENSE-mediabunny.txt`).
