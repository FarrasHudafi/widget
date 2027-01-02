<div align="center">

<img src="docs/logo.png" alt="Logo Sela Notch" width="88" />

# Sela Notch

**Dynamic Island desktop widget native untuk Windows — cepat, ringan, dan selalu siap di tengah atas layar.**

Dibangun dengan **Tauri v2**, **Rust (Win32 / WinRT / WASAPI / DXGI / DWM)**, **React 19**, **TypeScript**, dan **Tailwind CSS v4**.

![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D4?style=flat-square&logo=windows&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri-v2-24C8D8?style=flat-square&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-Native%20Win32-DEA584?style=flat-square&logo=rust&logoColor=black)
![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white)

</div>

---

## Ringkasan

**Sela Notch** menempel secara otomatis di tengah atas monitor (DPI-aware, transparan, dan tembus klik di area kosong). Saat idle, widget tampil sebagai **kapsul ringkas (`344×38px`)** yang menampilkan lagu yang sedang diputar, cuaca, timer berjalan, progres unduhan Windows, atau pengingat tugas mendekati tenggat. Arahkan kursor ke kapsul untuk membuka panel kontrol secara instan.

---

## Pratinjau Tampilan

<div align="center">

<img src="docs/screenshots/pill-collapsed.png" alt="Sela Notch - Mode Kapsul Ringkas" width="380" />

<sub><i>Mode kapsul ringkas saat idle di tengah atas layar</i></sub>

<br /><br />

<img src="docs/screenshots/ringkasan.png" alt="Sela Notch - Panel Ringkasan" width="460" />

<sub><i><b>Ringkasan</b> — Jam, cuaca live, bar Now Playing, sakelar Mode Fokus, dan kontrol Master Volume Windows</i></sub>

<br /><br />

<table>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="docs/screenshots/sistem.png" alt="Sela Notch - Monitor Sistem" width="400" /><br />
      <sub><b>Sistem</b> — Telemetri CPU, GPU, RAM, Disk, & Jaringan real-time</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="docs/screenshots/cuaca.png" alt="Sela Notch - Cuaca Live" width="400" /><br />
      <sub><b>Cuaca</b> — Data live Open-Meteo, prakiraan 6 jam & 5 hari, cari kota</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="50%">
      <img src="docs/screenshots/kalkulator.png" alt="Sela Notch - Kalkulator" width="400" /><br />
      <sub><b>Kalkulator</b> — Mode Standar & Ilmiah, pratinjau live, & Riwayat</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <img src="docs/screenshots/pengaturan.png" alt="Sela Notch - Pengaturan & Tema" width="400" /><br />
      <sub><b>Pengaturan</b> — 5 tema gelap, mode kaca, & kontrol perilaku notch</sub>
    </td>
  </tr>
</table>

<br />

<img src="docs/screenshots/whatsapp.png" alt="Sela Notch - HP & WhatsApp Linked Device dan Notifikasi Melayang" width="420" />

<sub><i><b>HP & WhatsApp Linked Device</b> — Baca & balas chat langsung beserta kartu notifikasi pesan masuk yang melayang di bawah kapsul</i></sub>

</div>

---

## Fitur Utama

### Kapsul & Aktivitas Live
- **Hover-to-Expand Lock-Free (Win32)**: pemantau kursor native 25ms di thread terpisah sehingga tidak membebani UI dan area luar kapsul tetap tembus klik.
- **Live Activity Pill**: otomatis menampilkan progres file yang sedang diunduh di folder `Downloads` Windows serta pengingat tugas/meeting mendekati tenggat (lengkap dengan tombol **Gabung / Buka / +10m / Selesai**).
- **Notifikasi Melayang di Bawah Kapsul**: kartu notifikasi pesan masuk dan panggilan WhatsApp (suara/video) muncul langsung di bawah kapsul dengan tombol **Balas**, **Tandai dibaca**, **Bisukan**, **Buka WA**, dan **Tolak**.

### 10 Bagian di Dock

| Tab | Fungsi Utama |
| :--- | :--- |
| **Ringkasan** | Jam & tanggal Indonesia, cuaca live, bar *Now Playing* dengan kontrol cepat, sakelar **Mode Fokus**, dan slider **Master Volume Windows (WASAPI)**. |
| **Musik** | Kontrol media asli Windows (**SMTC**: Spotify, Brave, Chrome, Edge, VLC, dll.), pemutar & pencarian **YouTube** bawaan, **lirik sinkron karaoke**, *Live Video Mirror* (**Win32 DWM** / YouTube PiP), dan **jendela Pop-out** terpisah yang bisa digeser. |
| **Timer** | Mode **Timer** (preset cepat + edit durasi), **Stopwatch** (dengan catatan lap), dan **Fokus / Pomodoro** dengan notifikasi nada selesai dan shortcut keyboard (`Space`, `R`, `L`). |
| **Catatan & Tugas** | Workspace terpadu berisi **Catatan**, **Tugas** (dengan pengingat jam & deteksi tautan meeting), **Clipboard**, dan **Memo** — tersimpan otomatis secara lokal. |
| **Sistem** | Telemetri hardware Windows real-time: **CPU** (persentase, nama, thread, suhu), **GPU** (NVIDIA-SMI / DXGI / PDH + VRAM & suhu), **RAM**, **Multi-Disk** switcher, kecepatan **Jaringan** (upload/download), dan **Uptime**. |
| **HP & WhatsApp** | Tautkan WhatsApp HP via **QR Code (Linked Device)**, baca & balas chat langsung, **sinkronisasi mute & arsip 2 arah** dengan HP, opsi bisukan semua notif grup, notifikasi pesan/telepon di bawah kapsul, serta **jendela Pop-out WhatsApp** terpisah. |
| **Bluetooth** | Status perangkat Bluetooth dan pintasan cepat ke *Tambah Perangkat*, *Setelan Bluetooth*, dan *Output Suara* Windows. |
| **Kalkulator** | Mode **Standar** & **Ilmiah** (`()`, `√`, `x²`, `^`, persentase natural), pratinjau hasil real-time, dukungan penuh **keyboard fisik**, klik / `Ctrl+C` untuk salin hasil, dan **Riwayat** tersimpan. |
| **Cuaca** | Data live **Open-Meteo**: kondisi saat ini, peluang hujan, kelembapan, angin, indeks UV, jam terbit/terbenam matahari, saran praktis, prakiraan **6 jam**, prakiraan **5 hari** dengan bar rentang suhu, **pencarian kota seluruh dunia**, **deteksi lokasi otomatis**, kota tersimpan, dan satuan **°C / °F**. |
| **Pengaturan** | 5 tema gelap (**Obsidian**, **Carbon**, **Midnight**, **Emerald**, **Amethyst**), mode kaca transparan, opsi warna adaptif mengikuti cover lagu, pengaturan perilaku hover & notifikasi, reset posisi, dan pintasan sistem Windows. |

---

## Prasyarat

- **Windows 10 / 11** (WebView2 Runtime sudah terpasang secara bawaan di Windows 11).
- **Node.js** `>= 20` (disarankan LTS / terbaru) & `npm`.
- **Rust Toolchain** (`rustup`, `cargo`) + **Visual Studio C++ Build Tools** (untuk kompilasi Tauri/Win32).

---

## Instalasi & Menjalankan

### 1. Pasang Dependensi

```powershell
# Dependensi frontend & Tauri CLI
npm install

# Dependensi worker WhatsApp Linked Device (Baileys)
npm --prefix wa-bridge install
```

### 2. Mode Pengembangan

```powershell
# Jalankan sebagai aplikasi desktop native Windows (Tauri v2 + Vite HMR)
npm run tauri dev

# Atau preview antarmuka saja di browser (http://localhost:1420)
npm run dev
```

### 3. Build Release `.exe` & Installer Windows

```powershell
# Build binary standalone .exe + installer NSIS Windows
npm run tauri build -- --bundles nsis
```

Hasil build akan tersedia di:
- **Standalone `.exe`**: `src-tauri/target/release/sela-notch.exe`
- **Installer Windows (NSIS)**: `src-tauri/target/release/bundle/nsis/Sela Notch_0.1.0_x64-setup.exe`

> **Catatan Distribusi:** Jika memindahkan `sela-notch.exe` ke PC lain untuk uji coba dan ingin fitur **WhatsApp Linked Device** ikut aktif, sertakan folder `wa-bridge/` di direktori yang sama dengan `sela-notch.exe` (dengan Node.js terpasang).

---

## Shortcut Keyboard & Kontrol Cepat

| Area | Shortcut / Aksi | Fungsi |
| :--- | :--- | :--- |
| **System Tray** | Klik kiri ikon tray | Tampilkan / sembunyikan Sela Notch |
| **System Tray** | Klik kanan ikon tray | Toggle Notch, Now Playing, WhatsApp, Reset Posisi, atau Keluar |
| **Timer** | `Space` / `R` / `L` | Mulai-Jeda / Reset / Catat Lap (Stopwatch) |
| **Kalkulator** | `0-9`, `+ - * / % ( ) ^`, `Enter`, `Backspace`, `Esc`, `Ctrl+C` | Ketik hitungan langsung, hitung, hapus, reset, atau salin hasil |
| **Now Playing (Lirik)** | Klik ganda area lirik (mode ringkas) | Kembalikan header & kontrol pemutar musik |

---

## Struktur Proyek

```text
widget/
├── docs/                       # Logo (logo.png) & screenshot tampilan Retina 2x
├── public/logo.svg             # Favicon & logo vektor Sela Notch
├── src/                        # Frontend React 19 + TypeScript + Tailwind v4
│   ├── App.tsx                 # Router jendela (Notch, Now Playing, WhatsApp) + ErrorBoundary
│   ├── index.css               # Token tema, animasi morphing, dan styling WebView2-safe
│   ├── components/
│   │   ├── DynamicNotch.tsx    # Shell kapsul utama, dock 10 tab, & sinkronisasi state
│   │   ├── NowPlayingCard.tsx  # Pemutar musik, lirik sinkron, & live video PiP
│   │   ├── PhoneWidget.tsx     # QR Linked Device, daftar chat, ruang chat, & mute sync
│   │   ├── PhoneNotificationBanner.tsx  # Kartu notifikasi pesan & panggilan di bawah kapsul
│   │   ├── SystemWidget.tsx    # Monitor CPU, GPU, RAM, Disk, Jaringan, & Uptime
│   │   ├── WeatherWidget.tsx   # Cuaca live, prakiraan per jam, 5 hari, & cari kota
│   │   ├── CalculatorWidget.tsx# Kalkulator Standar/Ilmiah + riwayat & parser aman
│   │   ├── TimerWidget.tsx     # Timer, Stopwatch, & Fokus Pomodoro
│   │   ├── TasksNotesWidget.tsx# Catatan, Tugas berpengingat, Clipboard, & Memo
│   │   ├── SettingsWidget.tsx  # Tema warna, perilaku, notifikasi, & kontrol jendela
│   │   └── YouTubeSearchPanel.tsx # Pencarian & pemutar YouTube bawaan
│   ├── lib/                    # IPC Tauri, mesin cuaca, lirik, timer, tema, & bridge YT
│   └── types/                  # Definisi tipe TypeScript bersama
├── src-tauri/                  # Backend Rust Tauri v2 (Win32 / WinRT / COM)
│   ├── tauri.conf.json         # Konfigurasi jendela transparan & bundle
│   ├── capabilities/           # ACL izin jendela (notch, now-playing, whatsapp)
│   └── src/
│       ├── lib.rs              # Registrasi state, worker, & command Tauri
│       ├── tray.rs             # Ikon & menu System Tray Windows
│       └── commands/
│           ├── window.rs       # Hit-test kursor Win32, positioning, & pop-out windows
│           ├── media.rs        # Dedicated MTA thread untuk Windows SMTC & WASAPI
│           ├── whatsapp.rs     # Pengelola proses & event bridge WhatsApp (stdio JSON)
│           ├── system.rs       # Telemetri CPU, GPU, RAM, Disk, PDH, & Jaringan
│           ├── audio.rs        # Enumerasi WASAPI, IPolicyConfig, & volume mixer
│           ├── downloads.rs    # Pemantau folder Downloads aktif secara real-time
│           ├── video_preview.rs# DWM live video thumbnail & resolver YouTube WinHTTP
│           ├── bluetooth.rs    # Manajemen status perangkat Bluetooth
│           └── workspace.rs    # Persistensi lokal catatan, tugas, clipboard, & memo
└── wa-bridge/                  # Worker lokal Node.js untuk WhatsApp Multi-Device
    ├── package.json            # @whiskeysockets/baileys, qrcode, pino
    └── server.mjs              # Protokol stdio JSON-lines (QR, chat, mute sync, call)
```

---

## Privasi & Penyimpanan Data

Seluruh data pengguna disimpan **100% lokal di PC kamu** tanpa server perantara pihak ketiga:
- **Workspace** (catatan, tugas, clipboard, memo): `%APPDATA%\com.orbit.widgets\workspace.json`
- **Sesi & cache WhatsApp Linked Device**: `%APPDATA%\com.orbit.widgets\whatsapp-data\`
- **Preferensi UI** (tema warna, kota cuaca, satuan suhu, riwayat kalkulator, pengaturan notifikasi): `localStorage` lokal WebView2.
- Koneksi internet hanya digunakan langsung ke **Open-Meteo** (cuaca & pencarian kota), **LRCLIB** (lirik lagu), **YouTube** (pencarian/embed), dan server **WhatsApp** resmi (saat fitur WhatsApp ditautkan).
