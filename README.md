# Sentinel Organizer (`sentinel-fs`)

A native desktop file organizer and SHA-256 duplicate finder built with **Electron**, **React**, **TypeScript**, and **Tailwind CSS**. Sentinel helps you organize cluttered folders (like `Downloads`, `Desktop`, or project directories) into clean, predictable folder structures with full undo capability.

---

## Key Features

- **Download Source Routing (Windows NTFS `Zone.Identifier`)**
  - Automatically reads Windows NTFS download-origin metadata (**100% offline, no browser extension**) to route files by *where they came from* — e.g. `github.com` → `Developer/Downloads`, `figma.com`/`canva.com` → `Design/Downloads`, `mail.google.com`/`outlook.*` → `Documents/Email Attachments` — with customizable `Source URL` rules and a live filename + domain tester.
- **Per-Folder Saved Recipes & Multi-Folder System Tray Auto-Watch**
  - Save each folder's own profile, structure, date source, and destination as a reusable **Recipe** that auto-applies whenever you switch folders.
  - Monitor **multiple folders simultaneously** in the Windows System Tray with batched notifications and 1-click Undo in History.
- **Flexible Folder Structure Strategies**
  - **Category Only:** `Documents/`, `Images/`, `Archives/`, etc.
  - **Category + Month (`YYYY-MM - Month`):** `Documents/2026-11 - November/`
  - **Category + Month (`Month YYYY`):** `Documents/November 2026/`
  - **Category + Date (`YYYY-MM-DD`):** `Documents/2026-11-06/`
  - **Date Only (`YYYY-MM - Month`, `Month YYYY`, `YYYY-MM`, `YYYY-MM-DD`, or `YYYY-QN`):** Group strictly by when files were created or modified so you can find files by memory of when you downloaded or worked on them.
- **Smart Project & Application Folder Protection**
  - Automatically detects and shields intact coding projects (`package.json`, `.git`, `pyproject.toml`, `.sln`, `Cargo.toml`, virtualenvs, `node_modules`, etc.), games, and unpacked portable apps (`.exe` + runtime files) so Sentinel never rips internal project files apart—plus support for pinning custom excluded folders.
- **Accurate Date Source Modes**
  - Choose between **Downloaded / Created** (Windows `birthtime`, default so older files downloaded today go into *this* month's folder), **Smart (Filename → Created)** (parses `YYYY-MM-DD` / `YYYYMMDD` dates from screenshots, invoices, and camera filenames), or **Date Modified**.
- **1-Click Quick Access & Explorer Workflow**
  - Switch folders via the integrated **Folder Switcher** (`Downloads`, `Desktop`, `Documents`, `Pictures`, Recent Folders, or drag-and-drop), sort preview columns (`File`, `Destination`, `Date`, `Size`), toggle `List` / `Folders` views, and reveal any file in Windows File Explorer.
- **Re-Organize Subfolders & Auto-Clean Empty Folders**
  - Toggle **Include subfolders** inside the collapsible **Options** drawer to switch between Category-based and Date-based folder layouts at any time; leftover empty folders are automatically pruned after organizing or undoing.
- **Cleanup Suite: 2-Phase SHA-256 Duplicate Finder + Archives & Installers Sweeper**
  - **Exact Duplicates:** Groups files by byte size first, then computes bounded-concurrency `SHA-256` hashes with live progress and cancel support.
  - **Archives & Installers Sweeper:** Automatically spots already-extracted archives (e.g. `dataset.zip` sitting next to a non-empty `dataset/` folder) and unused setup installers (`.exe`, `.msi`, etc.) while shielding portable apps and coding projects. All quarantined files are logged in History for 1-click Undo.
- **Complete Audit History & Instant Undo**
  - Every file move is logged in a local transaction ledger with virtualized browsing, JSON export, and cleanup of restored sessions. Restore a **single file** via search or revert an **entire batch session** (including cross-drive moves) back to its original paths.
- **Customizable Routing Profiles & Background Auto-Watch**
  - Switch between built-in profiles (*General Purpose*, *Software Developer*, *Media & Creative Studio*, *Business & Finance*, *Desktop Declutter*), edit rules with a live filename tester, reset built-in defaults, or watch a folder in real time.
- **100% Offline & Hardened Safety Guarantees**
  - Runs 100% offline in packaged builds (`asar: true`, Electron `sandbox: true`, strict CSP, zero outbound network connections).
  - Blocks symlinks/NTFS junctions, UNC network paths, path traversal, and OS/application directories, and never overwrites or executes user files.

---

## Tech Stack

- **Desktop Runtime:** Electron 33 (Main + Preload IPC bridge with `contextIsolation`)
- **Frontend:** React 18, TypeScript, Tailwind CSS, Lucide Icons
- **Build Tooling:** Vite 5, `electron-builder`

---

## Getting Started

### Prerequisites

- **Node.js** 18+ and **npm**

### Installation

```bash
git clone https://github.com/SaucesCode/sentinel-organizer.git
cd sentinel-organizer
npm install
```

### Run in Development Mode

Starts the Vite dev server and launches the native Electron desktop window:

```bash
npm start
```

### Build for Production

Compile TypeScript, bundle the frontend with Vite, and package the Windows desktop executable:

```bash
npm run build
npm run dist
```

---

## Project Structure

```text
sentinel-organizer/
├── electron/
│   ├── main.cjs          # Electron main process, filesystem engine, SHA-256 scanner & undo ledger
│   └── preload.cjs       # Context-isolated IPC bridge (window.sentinelAPI)
├── scripts/
│   └── start-app.mjs     # Dev runner orchestrating Vite + Electron
├── src/
│   ├── components/
│   │   ├── OrganizeView.tsx         # Single-canvas file organizer, virtualized table & Options drawer
│   │   ├── DuplicateHunterView.tsx  # 2-phase SHA-256 duplicate scanner & quarantine manager
│   │   ├── AuditLedgerView.tsx      # Virtualized move history, JSON export & single/batch undo
│   │   ├── ProfileTemplatesView.tsx # Custom & preset routing profiles, rule editor & filename tester
│   │   └── ConfirmDialog.tsx        # Accessible in-app confirmation modal
│   ├── App.tsx           # Integrated 44px top bar, tab shell & theme sync
│   ├── main.tsx          # React root with error boundary
│   ├── types.ts          # TypeScript interfaces for IPC & state
│   └── index.css         # Theme tokens, focus states, scrollbars & drag-region styles
└── package.json
```

---

## License

MIT
