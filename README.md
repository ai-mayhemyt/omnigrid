<p align="center">
  <img src="public/omnigrid-logo.png" alt="OmniGrid Logo" width="128" />
</p>

<h1 align="center">OmniGrid Media Platform</h1>

<p align="center">
  A unified, self-hosted streaming hub for Cinema, TV Shows, YouTube, Shorts &amp; TikTok, Photo Galleries, Live TV (IPTV + EPG), Hi-Fi Music, Internet Radio, Comics, Books, and Audiobooks — built to run on anything from an <strong>AMD Athlon 3000G</strong> mini-PC to full home servers.
</p>

---

## What OmniGrid Is

OmniGrid brings your local media libraries, **MediaGrabber** downloads, **Navidrome** radio stations, and **IPTV** streams into a single responsive web app and installable **Progressive Web App (PWA)** for desktop, iOS/iPadOS, and Android.

### Core Modules
- **Cinema (Movies & TV Shows)**:
  - Jellyfin-style detail pages with cast, ratings, genres, trailers/related titles, and **Skip Intro** support for TV series.
  - Switchable **Poster (2:3)** and **Landscape (16:9)** card layouts, plus **ClearLogo** overlays in the upper **Suggestions** showcase and detail modals.
  - Built-in **Metadata Editor** (`Edit Metadata`) to customize titles, overviews, genres, cast, ratings, posters, 16:9 backdrops, and transparent logos per item (saved persistently on the server).
- **YouTube, Shorts/TikTok & Gallery**:
  - Horizontal **16:9** previews for standard YouTube videos and channels.
  - Dedicated **Shorts & Gallery** feed with vertical **9:16** snap-scroll playback (TikTok/Shorts style) and an interactive photo/media **Gallery** lightbox synced with MediaGrabber (`/api/bridge/gallery`) and `OMNIGRID_GALLERY_DIR`.
- **Live TV & EPG**:
  - M3U/M3U8 playlist parser and XMLTV EPG program guide.
  - Smart multi-mode stream engine (**Auto**, **Proxy**, **FFmpeg HLS**, **Direct**) with native Safari/iOS HLS priority and automatic stall recovery.
  - One-click EPG **Program Reminders** wired to browser notifications.
- **Music & LRCLIB Synced Lyrics**:
  - Artist/Album pages, persistent audio dock, and a Spotify-style full-screen player with real-time **LRCLIB** karaoke-style synced lyrics.
- **Internet Radio & CarPlay**:
  - Built-in Radio Manager with full station editing (Name, Stream URL, custom Logo URL/upload, Tags), delete/restore presets, and **MediaGrabber / Navidrome DB** sync.
  - Dynamic **ICY metadata** lookup so live song/album cover art appears automatically while keeping your custom station logo.
  - Browser `MediaSession` metadata & transport hooks for **Apple CarPlay**, **Android Auto**, and lock-screen controls.
- **Comics, Books & Audiobooks**:
  - Built-in reader and playback support for `.cbz`/`.cbr`, `.epub`/`.pdf`, and `.m4b` audiobooks.
- **Admin Dashboard & Plugins**:
  - Manage multi-folder library paths, hardware transcoding, metadata providers, active streams, and extensible plugins from the UI.

---

## Architecture & Project Handoff

OmniGrid runs as a single Node.js + Express server (`server.ts`) that serves the REST/streaming API, FFmpeg transcoding pipeline, and compiled Vite React SPA (`dist/`).

### Tech Stack
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, `lucide-react`, `motion`, `hls.js`, `jszip`, `vite-plugin-pwa` (Workbox service worker + Web App Manifest).
- **Backend**: Node.js, Express 4, `tsx`, `music-metadata`, `ffmpeg` / `ffprobe` (optional but recommended for live transcoding & IPTV HLS remuxing).
- **Persistent Storage** (stored **outside** the git repository so `git pull` never wipes settings):
  - Linux: `~/.omnigrid/` (or `$OMNIGRID_DATA_DIR`)
  - Windows: `%APPDATA%\OmniGrid\`
  - Files: `omnigrid-config.json` (directories, radio stations, hardware transcoding, plugin toggles, MediaGrabber bridge config) and `metadata-cache.json` (auto-fetched + user-edited metadata/artwork).

### Repository Map
| Path | Purpose |
| --- | --- |
| `server.ts` | Express API, local multi-folder scanner, FFmpeg HLS/transcode pipeline, Live TV proxy & FFmpeg HLS remuxer, metadata scraper/editor, MediaGrabber & Navidrome radio CRUD |
| `src/App.tsx` | Main application shell, sidebar & mobile bottom navigation, notification center, global audio playback, and modal orchestration |
| `src/components/HomeHub.tsx` | Unified Home dashboard (`My Media`, `Continue Watching`, `Shorts & Gallery` rail, and `16:9` ClearLogo `Suggested For You`) |
| `src/components/CinemaView.tsx` | Movies & TV Shows library, `Suggestions` showcase rail, `Poster (2:3)` / `Landscape (16:9)` switcher |
| `src/components/ShortsView.tsx` | Vertical `9:16` Shorts/TikTok snap-scroll player + MediaGrabber Gallery grid & lightbox |
| `src/components/LiveTvView.tsx` | Live TV channels, XMLTV EPG grid, EPG reminders, and Auto/Proxy/FFmpeg HLS/Direct playback |
| `src/components/RadioView.tsx` | Radio station browser, Create/Edit Station modal, Logo uploader, Navidrome/MediaGrabber sync, dynamic ICY album art |
| `src/components/MusicView.tsx` | Music library, Album views, and `SpotifyFullPlayerModal.tsx` with LRCLIB lyrics |
| `src/components/MetadataEditorModal.tsx` | Jellyfin-style per-item metadata and artwork (`posterUrl`, `backdropUrl`, `logoUrl`) editor |
| `src/components/AdminDashboardView.tsx` | Server diagnostics, plugin management, library rescans, and transcoding controls |
| `src/components/SettingsView.tsx` | Multi-folder library paths, MediaGrabber bridge pairing, PWA install, and notification settings |
| `src/hooks/usePWAInstall.ts` | Install prompt detection & iOS Safari installation guidance |
| `src/hooks/useNotifications.ts` | Opt-in Web Notifications for new media scans and Live TV EPG reminders |
| `src/services/bridge.ts` | Typed client API helpers for server config, radio CRUD, metadata edits, and MediaGrabber sync |
| `scripts/` | 24/7 background launchers & systemd installer (`install-service.sh`, `start-background.sh`, `start-background.ps1`) |
| `public/` | OmniGrid SVG/PNG logos, `apple-touch-icon.png`, and PWA maskable/any icons |

---

## Supported Formats, Metadata Providers & Plugins

- **Video**: `.mp4`, `.mkv`, `.avi`, `.mov`, `.webm`, `.m4v`, `.ts`, `.m2ts`, `.flv` (Direct Play when codec-compatible, otherwise Direct Stream Remux or FFmpeg HLS fMP4 transcoding).
- **Audio & Playlists**: `.mp3`, `.flac`, `.m4a`, `.aac`, `.ogg`, `.opus`, `.wav`, `.m4b`, `.m3u`, `.m3u8`.
- **Images & Gallery**: `.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`, `.avif`.
- **Comics & Books**: `.cbz`, `.cbr`, `.epub`, `.pdf`.
- **Built-in Metadata & Lyrics Providers**:
  - **TMDB** (`TMDB_API_KEY` optional — full posters, 16:9 backdrops, ClearLogos, cast, overviews)
  - **Fanart.tv** (transparent ClearLogos & studio branding)
  - **TVMaze** (TV series episodes, air dates, descriptions)
  - **iTunes Search & MusicBrainz** (music album art, movie/podcast metadata, no API key required)
  - **LRCLIB** (time-synced `.lrc` lyrics for music tracks)
  - **Open Library** & **AniList** (books, comics, and anime metadata)
  - **Custom Plugins** configurable via the **Admin Dashboard**.

---

## Hardware Transcoding & Codec Support

OmniGrid detects available encoders automatically and lets you tune hardware acceleration in **Admin Dashboard** / **Settings**:

| Hardware / Profile | Encoder | OS / Device Notes |
| --- | --- | --- |
| **AMD Athlon 3000G (Vega 3)** / Ryzen APU (Linux) | `h264_vaapi` | Uses `/dev/dri/renderD128` via Mesa VA-API (`vainfo`). Zero-copy scale + `nv12` upload for smooth low-CPU 1080p transcoding. |
| **AMD Radeon / APU** (Windows) | `h264_amf` | Uses AMD Advanced Media Framework for hardware H.264 encoding. |
| **NVIDIA GeForce / Quadro** | `h264_nvenc` | CUDA / NVENC low-latency preset. |
| **Intel Quick Sync** | `h264_qsv` | Intel iGPU QSV acceleration. |
| **Apple Silicon / macOS** | `h264_videotoolbox` | Hardware VideoToolbox encoding. |
| **Software Fallback** | `libx264` | Universal CPU transcoding (`veryfast`, AAC audio) when no GPU encoder is present. |

### Playback Modes
1. **Direct Play**: Streams compatible `.mp4`/`.webm`/audio natively via HTTP `206 Partial Content` range requests.
2. **Direct Stream (Remux)**: Repackages `.mkv`/`.ts` streams without re-encoding video when codecs are browser-safe.
3. **FFmpeg HLS Transcode**: Segments incompatible HEVC/AC3/DTS/MKV or tricky IPTV streams into browser- & Safari-friendly HLS playlists (`/api/livetv/hls/playlist.m3u8` & video HLS routes).

---

## MediaGrabber & Navidrome Integration

Pair your **MediaGrabber** server in **Settings** (`Server URL` + `Bearer Token`, or `MEDIAGRABBER_URL` / `MEDIAGRABBER_TOKEN` in `.env`):
- **Gallery Sync**: Pulls downloaded TikTok, Instagram, and image collections via `/api/bridge/gallery` alongside any local `OMNIGRID_GALLERY_DIR` folders.
- **Radio Manager & Navidrome Sync**: Imports/exports stations between OmniGrid's persistent `omnigrid-config.json` and MediaGrabber's Navidrome-backed radio manager (`/api/omnigrid/radio` and `/api/server/radio`), while keeping live **ICY** song artwork intact.
- **Remote Grab**: Trigger YouTube, Shorts, TikTok, or audio downloads directly from OmniGrid's **Remote Grab** tab.

---

## Mobile PWA, Notifications & Touch Support

- **Installable PWA**: Served with a complete Web App Manifest (`dist/manifest.webmanifest`), maskable + standard `192x192`/`512x512` icons, Apple touch icon, and Workbox service worker (`registerType: 'autoUpdate'`) that caches the app shell while keeping `/api/*` media streams network-only.
  - **Android / Desktop Chrome / Edge**: Click **Install App** in the sidebar, Settings, or browser address bar.
  - **iPhone / iPad (Safari)**: Tap **Share → Add to Home Screen**.
- **Web Notifications**: Opt-in alerts via the header bell icon or **Settings** for new library items discovered during rescans and **Live TV EPG program reminders**.
- **Mobile Navigation**: Fixed bottom navigation bar (`Home`, `Cinema`, `Shorts`, `Live TV`, `Music`, `More`) with `>= 48px` touch targets and safe-area padding; the persistent audio dock automatically docks cleanly above the mobile tab bar.

---

## Installation & Running 24/7

### Prerequisites
- **Node.js 20+** and **npm**
- **FFmpeg & FFprobe** (recommended for transcoding, MKV/HEVC playback, and Live TV HLS fallback)

### Linux (Ubuntu / Debian — Including AMD Athlon 3000G)

1. **Install Node.js, FFmpeg, and AMD VA-API drivers (for Athlon 3000G / Vega iGPU):**
   ```bash
   sudo apt update
   sudo apt install -y ffmpeg mesa-va-drivers vainfo
   # Verify VA-API works on /dev/dri/renderD128:
   vainfo
   # Ensure your user can access the GPU render node:
   sudo usermod -aG render,video "$USER"
   ```

2. **Clone (or update) and build OmniGrid:**
   ```bash
   git clone https://github.com/ai-mayhemyt/mediagrabber.git
   cd mediagrabber
   git pull && npm install && npm run build
   ```

3. **Run in production on port `8080`:**
   ```bash
   PORT=8080 npm start
   ```

4. **Keep running 24/7 after closing SSH (Recommended: `systemd` service):**
   ```bash
   sudo PORT=8080 bash scripts/install-service.sh
   ```
   Or start/stop as a background process without root:
   ```bash
   PORT=8080 npm run start:bg
   npm run stop:bg
   ```
   Check logs anytime with `journalctl -u omnigrid -f`.

### Windows 10 / 11

1. **Install [Node.js LTS](https://nodejs.org/) and [FFmpeg](https://ffmpeg.org/download.html)** (add `ffmpeg\bin` to your system `PATH`).
2. **Install dependencies and build:**
   ```powershell
   git pull
   npm install
   npm run build
   ```
3. **Run in foreground or 24/7 hidden background process (port `8080`):**
   ```powershell
   # Foreground:
   $env:PORT=8080; npm start

   # Background (persists after closing terminal):
   powershell -ExecutionPolicy Bypass -File scripts\start-background.ps1 -Port 8080

   # Stop background process:
   powershell -ExecutionPolicy Bypass -File scripts\stop-background.ps1
   ```

---

## Environment Variables (`.env`)

Copy `.env.example` to `.env` if you want to pre-seed server settings (all library folders, Live TV URLs, and hardware transcoding options can also be configured directly in the UI and are saved in `omnigrid-config.json`):

| Variable | Description | Default |
| --- | --- | --- |
| `PORT` | HTTP server port (`npm start` uses `8080`; `npm run dev` uses `3000`) | `8080` (prod) / `3000` (dev) |
| `OMNIGRID_DATA_DIR` | Persistent directory for `omnigrid-config.json` and `metadata-cache.json` | `~/.omnigrid` / `%APPDATA%\OmniGrid` |
| `MEDIAGRABBER_URL` | Optional MediaGrabber companion server URL | — |
| `MEDIAGRABBER_TOKEN` | Bearer token (`mg_...`) for MediaGrabber bridge endpoints | — |
| `FFMPEG_PATH` / `FFPROBE_PATH` | Custom paths to `ffmpeg` and `ffprobe` binaries | Auto-detected from `PATH` |
| `TMDB_API_KEY` / `OMDB_API_KEY` | Optional API keys for enriched movie/TV metadata & artwork | — |
| `OMNIGRID_MOVIES_DIR` | Default Movies folder path | — |
| `OMNIGRID_TV_DIR` | Default TV Shows folder path | — |
| `OMNIGRID_YOUTUBE_DIR` | Default YouTube downloads folder path | — |
| `OMNIGRID_GALLERY_DIR` | Default Shorts / TikTok / Gallery folder path | — |
| `OMNIGRID_MUSIC_DIR` | Default Music library folder path | — |
| `OMNIGRID_COMICS_DIR` | Default Comics (`.cbz`/`.cbr`) folder path | — |
| `OMNIGRID_BOOKS_DIR` | Default Books (`.epub`/`.pdf`) folder path | — |
| `OMNIGRID_AUDIOBOOKS_DIR` | Default Audiobooks (`.m4b`) folder path | — |
| `OMNIGRID_LIVETV_M3U` | Default Live TV M3U playlist URL | — |
| `OMNIGRID_LIVETV_EPG` | Default XMLTV EPG guide URL | — |
