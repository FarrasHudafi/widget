# Orbit Notch (Tauri v2 + Rust + React)

Widget desktop **Dynamic Notch** untuk Windows yang menempel di tengah atas layar. Secara default tampil sebagai **pill ringkas**, lalu **otomatis membuka panel Ringkasan** saat di-hover.

## Fitur Utama

- **Hover-to-Expand Top Notch** (`src-tauri/src/commands/window.rs`, `src/components/DynamicNotch.tsx`):
  - Otomatis menempel di posisi tengah atas monitor (`y = 0`) mengikuti DPI/resolusi layar.
  - Mode tertutup: pill ringkas (`224×34px`) dengan ikon ungu dan equalizer musik animasi sehingga tidak menghalangi tab browser.
  - Mode terbuka (saat di-hover): panel **Ringkasan** dengan jam & tanggal Indonesia real-time, cuaca, bar musik *Now Playing*, toggle **Fokus**, slider **Volume**, tombol Pin/Privasi/Transparansi, dan dock 10 tab (*Ringkasan, Musik, Timer, Tugas, Catatan/Clipboard/Snippets, Rak Cepat, Bluetooth, Output Audio, Cuaca, Pengaturan*).
- **System Tray** (`src-tauri/src/tray.rs`) untuk tampilkan/sembunyikan notch, reset posisi tengah atas, atau keluar aplikasi.
- **Penyimpanan Lokal** (`src-tauri/src/commands/workspace.rs`) menyimpan tugas, catatan, clipboard, snippets, dan memo ke `workspace.json` di `app_data_dir`.

## Menjalankan Project

```powershell
# Preview di browser (http://localhost:1420)
npm run dev

# Jalankan sebagai Dynamic Notch native di desktop Windows (Tauri v2)
npm run tauri dev

# Build installer Windows (.exe / .msi)
npm run tauri build
```
