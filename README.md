<p align="left">
  <img src="build/icon.png" width="56" height="56" alt="SentinelFS icon" />
</p>

# SentinelFS

An offline Windows desktop file organizer that routes files by **where you downloaded them from**, protects coding projects and portable apps automatically, and lets you undo every move in one click.

[Download for Windows (Latest Release)](https://github.com/SaucesCode/sentinel-organizer/releases/latest) · [User Guide](docs/USER_GUIDE.md) · [Privacy](#privacy) · [Release Notes](https://github.com/SaucesCode/sentinel-organizer/releases) · [MIT License](LICENSE)

---

## Download

Grab the latest pre-built Windows binary from [GitHub Releases](https://github.com/SaucesCode/sentinel-organizer/releases/latest):

| Package | Best For |
| --- | --- |
| **`SentinelFS Setup 1.3.0.exe`** | Standard Windows installation (Start Menu shortcut, in-place upgrades) |
| **`SentinelFS 1.3.0.exe`** | Portable standalone executable — run anywhere without installing |

> **Windows SmartScreen note:** Because SentinelFS is currently an unsigned open-source indie build (code-signing application in progress with [SignPath Foundation](https://signpath.org)), Microsoft Edge may display *"isn't commonly downloaded"* (hover the download → **`…`** → **Keep** → **Show more** → **Keep anyway**) and Windows Defender SmartScreen may prompt on first launch (**More info → Run anyway**). You can also verify downloads against `SHA256SUMS.txt` on the release page or build directly from source below. Packaged builds run **100% offline** with all outbound network requests blocked at the Electron session layer.

---

## Why SentinelFS

Most desktop organizers only look at file extensions, dumping every `.pdf`, `.png`, and `.zip` into generic buckets — or worse, tearing apart local Git repos and portable apps. SentinelFS is built around four practical ideas:

### 1. Download Source Routing (Windows NTFS `Zone.Identifier`)
Every file downloaded through Chrome, Edge, Firefox, Discord, or Gmail on Windows NTFS carries a local Alternate Data Stream (`:Zone.Identifier`) recording its origin URL. SentinelFS reads it **completely offline with no browser extension** and routes files by source:
- `github.com`, `gitlab.com` → `Developer\Downloads`
- `figma.com`, `canva.com`, `dribbble.com` → `Design\Downloads`
- `mail.google.com`, `outlook.live.com` → `Documents\Email Attachments`

When a download comes from a generic CDN (like `googleusercontent.com` or `amazonaws.com`), SentinelFS automatically resolves the human-facing `ReferrerUrl` domain instead. You can add custom `Source URL` rules and test any filename + domain live in **Rules**.

### 2. Per-Folder Recipes & Multi-Folder System Tray Auto-Watch
- Save a dedicated **Recipe** per folder (rule profile, folder structure, date source, subfolder mode, and custom destination) that auto-applies whenever you switch folders.
- Monitor **multiple folders at once** (e.g., `Downloads` + `Desktop`) from the Windows System Tray with quiet batched notifications that jump straight to **History** for 1-click Undo.

### 3. Cleanup Suite: SHA-256 Duplicates + Archives & Installers Sweeper
- **Exact Duplicates:** 2-phase filter (exact byte size → 64 KB partial hash → bounded-concurrency SHA-256) with live progress and cancel support.
- **Archives & Installers Sweeper:** Finds `.zip` / `.7z` / `.rar` / `.tar.gz` archives sitting next to an already-extracted non-empty folder, plus stale `.exe` / `.msi` setup installers older than a chosen threshold (`7d`, `30d`, `90d`, or `All`).
- Nothing is permanently deleted — quarantined items move safely to `_Quarantined_Duplicates` or `_Quarantined_Cleanup` and can be restored anytime from **History**.

### 4. Reversible & Safe by Default
- **Smart Project & App Shield:** Automatically detects and skips coding projects (`package.json`, `.git`, `pyproject.toml`, `Cargo.toml`, `.sln`, `node_modules`, `.venv`, etc.) and unpacked portable applications (`.exe` + runtime `.dll`/`.pak`/`.asar` companions), plus custom excluded folders.
- **Flexible Date & Folder Layouts:** Group by `Category`, `Category \ Month`, `Month \ Category`, `Date Only`, or `Quarter`, using Downloaded/Created date, smart filename date parsing (`YYYY-MM-DD`), or Modified date.
- **Full Audit History & Cross-Drive Undo:** Every move (including cross-drive `EXDEV` transfers) is logged in an atomic local ledger so you can revert a single file or an entire batch session, prune empty folders automatically, or export your log as JSON.
- **Hardened Offline Runtime:** `contextIsolation: true`, `sandbox: true`, strict production CSP (`connect-src 'none'`), zero outbound network access in packaged builds, UNC/symlink/path-traversal guards, and ReDoS-safe rule validation.

---

## Build from Source

Requires **Node.js 18+** and **npm**.

```bash
git clone https://github.com/SaucesCode/sentinel-organizer.git
cd sentinel-organizer
npm install
```

Run in development mode (Vite + Electron):

```bash
npm start
```

Build production bundle and Windows installers (`release/`):

```bash
npm run build
npm run dist
```

---

## Project Structure

```text
sentinel-organizer/
├── build/
│   ├── icon.svg                     # Brand vector mark
│   ├── icon.png                     # 512x512 app icon
│   ├── icon.ico                     # Multi-resolution Windows icon (16–256px)
│   └── tray-icon.png                # 32x32 system tray icon
├── electron/
│   ├── main.cjs                     # Filesystem engine, Zone.Identifier reader, watcher, tray & undo ledger
│   └── preload.cjs                  # Context-isolated IPC bridge (window.sentinelAPI)
├── scripts/
│   └── start-app.mjs                # Dev runner orchestrating Vite + Electron
├── src/
│   ├── components/
│   │   ├── OrganizeView.tsx         # Single-canvas workspace, virtualized table & Options drawer
│   │   ├── DuplicateHunterView.tsx  # Cleanup view: SHA-256 duplicates + archives/installers sweeper
│   │   ├── AuditLedgerView.tsx      # Virtualized move history, JSON export & single/batch undo
│   │   ├── ProfileTemplatesView.tsx # Routing profiles, rule editor & live filename + domain tester
│   │   ├── HelpGuideModal.tsx       # Offline in-app Quick Guide modal (F1)
│   │   └── ConfirmDialog.tsx        # Accessible in-app confirmation modal
│   ├── App.tsx                      # Integrated 44px top bar, watch popover & theme sync
│   ├── main.tsx                     # React entry with error boundary
│   ├── types.ts                     # TypeScript interfaces for IPC & state
│   └── index.css                    # Warm-neutral light / obsidian dark theme tokens
├── docs/
│   └── USER_GUIDE.md                # Full step-by-step user manual
├── LICENSE                          # MIT License
└── package.json
```

---

## Privacy

SentinelFS runs **100% offline** and does not collect, store, sell, or transmit any personal data, usage analytics, crash reports, or telemetry. In packaged builds, all outbound network requests (`http`, `https`, `ws`, `wss`, `ftp`) are explicitly blocked at the Electron session layer with `connect-src 'none'`. User profiles, saved folder recipes, exclusions, and the undo ledger are stored strictly locally in `%APPDATA%\sentinel-fs`.

---

## Code Signing Policy

Free code signing is requested through [SignPath.io](https://signpath.io), with certificates provided by the [SignPath Foundation](https://signpath.org).

- **Committers & Reviewers:** James Patrick De Mesa ([`@SaucesCode`](https://github.com/SaucesCode))
- **Approvers:** James Patrick De Mesa ([`@SaucesCode`](https://github.com/SaucesCode))
- **Build Integrity:** Release binaries are built cleanly from this repository via GitHub Actions (`.github/workflows/build.yml`).

---

## License

[MIT](LICENSE) © 2026 James Patrick De Mesa
