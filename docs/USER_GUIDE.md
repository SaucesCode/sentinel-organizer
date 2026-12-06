# SentinelFS User Guide

A practical manual for organizing folders, routing downloads by origin website, running background Auto-Watch, cleaning duplicate or stale files, and undoing changes in **SentinelFS**.

---

## Table of Contents

1. [Installation & First Launch](#1-installation--first-launch)
2. [Organizing Your First Folder](#2-organizing-your-first-folder)
3. [Download Source Routing (`Zone.Identifier`)](#3-download-source-routing-zoneidentifier)
4. [Customizing Rules & Profiles](#4-customizing-rules--profiles)
5. [Per-Folder Recipes & Multi-Folder Auto-Watch](#5-per-folder-recipes--multi-folder-auto-watch)
6. [Cleanup: Exact Duplicates & Archives/Installers Sweeper](#6-cleanup-exact-duplicates--archivesinstallers-sweeper)
7. [History & 1-Click Undo](#7-history--1-click-undo)
8. [Protected & Excluded Folders](#8-protected--excluded-folders)
9. [Keyboard Shortcuts](#9-keyboard-shortcuts)
10. [FAQ & Troubleshooting](#10-faq--troubleshooting)

---

## 1. Installation & First Launch

Download the latest release from [GitHub Releases](https://github.com/SaucesCode/sentinel-organizer/releases/latest):

- **`SentinelFS Setup 1.3.0.exe`** — Installs SentinelFS for your Windows account and adds a Start Menu shortcut. Running a newer installer upgrades in place while preserving your profiles, recipes, exclusions, and undo history.
- **`SentinelFS 1.3.0.exe`** — Portable build. Double-click to run directly with no installation.

### Windows SmartScreen Prompt
Because SentinelFS is an unsigned open-source release, Windows Defender SmartScreen may show **"Windows protected your PC"** the first time you open it:
1. Click **More info**.
2. Click **Run anyway**.

Packaged builds are **100% offline** — Electron blocks all outbound HTTP/HTTPS/WebSocket/FTP connections at the session layer.

---

## 2. Organizing Your First Folder

SentinelFS always **previews first** and never touches your files until you confirm.

1. **Select a folder** on the **Organize** tab using:
   - **Choose folder…** (`Ctrl+O`)
   - **Quick access** buttons (`Downloads`, `Desktop`, `Documents`, `Pictures`)
   - **Drag and drop** any folder directly onto the window
   - Clicking the active folder name in the top-left opens the **Folder Switcher**, where you can also paste a path and press `Enter`.
2. **Review the preview table:**
   - Each row shows the file name, detected download origin (e.g. `figma.com`, `github.com`, `mail.google.com`), target destination folder, date, and size.
   - Use **All / To move / Already sorted** to filter by status, or press `Ctrl+F` to search by filename, target folder, rule name, or download domain.
   - Switch between **List** (sortable table) and **Folders** (grouped tree by target folder, category, or date).
   - Uncheck any file you want to skip. Right-click any row (or click the hover Explorer icon) to reveal the file in Windows File Explorer.
3. **Adjust sorting options (optional):**
   - Click **Options** on the right side of the header to open the collapsible drawer:
     - **Rule profile** — Switch between *General Purpose*, *Developer Workspace*, *Media & Creator Studio*, *Office & Finance*, *Desktop & Downloads Cleaner*, or your custom profiles.
     - **Folder structure** — Choose `Category \ YYYY-MM - Month`, `Category \ Month YYYY`, `YYYY-MM - Month \ Category`, `Category only`, `Date only`, `Quarter`, or `Flatten all to root`.
     - **Date source** — Choose **Date created / downloaded** (best for `Downloads`), **Smart (filename date → created)** (parses `YYYY-MM-DD` / `YYYYMMDD` from screenshots & invoices), or **Date modified**.
     - **Include subfolders** — Re-organizes files inside nested non-protected subfolders and automatically prunes empty folders left behind.
     - **Destination** — Keep **Organize in-place** or route files into a separate library folder (including across drives).
4. **Click `Organize N files`** in the bottom bar and confirm.
   - Existing destination files are **never overwritten** — SentinelFS safely auto-renames collisions (flagged with an `Auto-rename` badge in preview).

---

## 3. Download Source Routing (`Zone.Identifier`)

When you download a file on Windows NTFS using Chrome, Edge, Firefox, Discord, or Slack, Windows stores a local Alternate Data Stream (`:Zone.Identifier`) containing the source URL (`ReferrerUrl` and `HostUrl`).

SentinelFS reads this stream locally (**100% offline, no browser extension required**):
- Files from **`github.com`** / **`gitlab.com`** route to `Developer\Downloads`.
- Files from **`figma.com`** / **`canva.com`** / **`dribbble.com`** route to `Design\Downloads`.
- Attachments from **`mail.google.com`** / **`outlook.live.com`** route to `Documents\Email Attachments`.
- When a file is hosted on a generic CDN (like `googleusercontent.com` or `amazonaws.com`), SentinelFS resolves the human-facing `ReferrerUrl` domain instead.

> **Note:** Local files created on your PC (or copied from FAT32/exFAT USB drives) don't carry a `Zone.Identifier` stream, so they fall through normally to filename pattern and extension rules.

---

## 4. Customizing Rules & Profiles

Open the **Rules** tab to customize how SentinelFS classifies files.

### Rule Priority Order
When evaluating a file, enabled rules run in this exact order:
1. **Filename Pattern / Regex** — e.g. `invoice|receipt|tax` → `Finance`. Takes top priority so an invoice downloaded from Gmail still lands in `Finance`.
2. **Download Source URL** — matches origin domains (e.g. `notion.so, linear.app` or `github.com`). Subdomains match automatically (`objects.github.com` matches `github.com`).
3. **File Extension** — comma-separated extensions, including compound extensions like `.tar.gz` (e.g. `.cr2, .nef, .arw`).
4. **Extension Fallback** — unmatched files go into `Unsorted\<EXT>`.

### Adding, Editing & Testing Rules
- Click **Add rule** to create a rule, or hover any row to **Edit** or **Delete** it.
- Use the **Test filename** bar at the top of the rules table: type a filename (e.g. `Landing-Page-v3.fig`) and an optional domain (e.g. `figma.com`) to highlight the winning rule and destination live.
- Click **New profile** to clone and customize a profile, or **Reset defaults** on any built-in profile to restore its original rules.

---

## 5. Per-Folder Recipes & Multi-Folder Auto-Watch

### Saving a Folder Recipe
Different folders usually need different layouts (e.g. `Downloads` by Category + Month, `Desktop` as Category Only).
1. Open the folder in **Organize** and configure your profile, structure, date source, and destination in **Options**.
2. Click **Save recipe for this folder**.
3. Whenever you switch back to that folder, SentinelFS automatically loads its saved recipe. Click **Update** or **Forget** in **Options** anytime.

### Multi-Folder System Tray Auto-Watch
1. Open **Options → Folder tools** and click **Watch this folder**.
2. Switch to another folder and turn on **Watch this folder** there too — SentinelFS monitors **multiple folders simultaneously**, each using its own saved profile and strategy.
3. Keep **Keep watching in system tray** checked so clicking the window's close (`×`) button minimizes SentinelFS to the Windows System Tray instead of stopping Auto-Watch.
   - **Top bar pill (`Watching · N`):** Click to see all active watched folders, jump to any folder, or stop individual watchers.
   - **Tray icon:** Click to reopen SentinelFS, or right-click to stop watchers, jump to **History**, or **Quit SentinelFS**.
   - **Batched notifications:** When SentinelFS moves incoming downloads in the background, a single grouped Windows toast appears — click it to open **History** for 1-click Undo.

---

## 6. Cleanup: Exact Duplicates & Archives/Installers Sweeper

Open the **Cleanup** tab and switch between two non-destructive cleanup tools:

### Exact Duplicates
- Scans the selected folder and subfolders using a 2-phase SHA-256 pipeline (exact byte size → 64 KB partial hash → full SHA-256) so only **100% byte-identical files** are grouped.
- Use **Keep oldest**, **Keep newest**, **Keep path matching…**, or hover any row and click **Keep only this** to decide which copy remains.
- Click **Quarantine** to move redundant copies safely into `_Quarantined_Duplicates` (never permanently deleted).

### Archives & Installers Sweeper
Finds the two biggest Downloads space-wasters:
- **Already-extracted archives:** Flags `.zip`, `.rar`, `.7z`, `.tar.gz`, etc. sitting next to a non-empty extracted folder with the same name (including copy suffixes like `archive (1).zip`).
- **Stale installers:** Flags `.exe`, `.msi`, `.msix`, `.dmg`, etc. older than your chosen threshold (`7+`, `30+`, `90+` days, or `All installers`), while **shielding portable apps** (`.exe` files sitting next to `.dll`/`.pak`/`.asar` runtimes).
- Click **Quarantine** to move selected items safely into `_Quarantined_Cleanup`.

---

## 7. History & 1-Click Undo

Every manual organize run, Auto-Watch move, Duplicate quarantine, and Cleanup quarantine is recorded in a local transaction log (`audit_ledger.json`).

- **Moved files view:** Search across all past moves by filename, path, or session ID, reveal files in Explorer, or click **Restore** on any individual file.
- **Sessions view:** Expand a batch to inspect every file inside it, or click **Undo batch** to move all files back to their original paths (including across drives) and clean up empty subfolders.
- **Partial restore retry:** If a file was open in another app during undo, close that app and click **Retry remaining**.
- **Maintenance:** Click **Clear restored** to prune already-undone sessions, or **Export JSON** to save a copy of your audit log.

---

## 8. Protected & Excluded Folders

SentinelFS automatically shields sensitive or structured directories from being scanned or reorganized:
- **Coding projects & repos:** Folders containing `.git`, `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `.sln`, `CMakeLists.txt`, `node_modules`, `venv`/`.venv`, etc.
- **Portable apps & games:** Folders containing `.exe` alongside `.dll`, `.pak`, `.asar`, `resources/`, `locales/`, or Unity data folders.
- **System & credential paths:** Windows system directories, `Program Files`, `AppData`, `.ssh`, `.aws`, `.kube`, `.env`, symlinks, and UNC network shares.

To pin your own folders as untouchable, open **Options → Protected folders** (or click **`N protected`** in the bottom bar) and click **Add folder…**.

---

## 9. Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl + O` | Choose a folder to organize |
| `Ctrl + F` | Focus file / domain filter |
| `F5` | Rescan current folder |
| `F1` | Open / close the in-app Quick Guide |
| `Esc` | Close open popover, Options drawer, or modal |
| Right-click row | Reveal file in Windows File Explorer |

---

## 10. FAQ & Troubleshooting

**Does SentinelFS ever delete my files?**
No. Organizing moves files with automatic collision renaming, and both Cleanup tools move files into `_Quarantined_Duplicates` or `_Quarantined_Cleanup` with full History undo. The only deletions SentinelFS ever performs are empty subfolders (after organizing/undoing, or when you explicitly confirm **Clean empty folders**).

**Where are my profiles, recipes, and undo history stored?**
Locally in `%APPDATA%\sentinel-fs\` (`profiles.json`, `folder_recipes.json`, `excluded_folders.json`, `app_settings.json`, `audit_ledger.json`). Nothing is ever uploaded.

**Why didn't a file show a download-source domain?**
Only files downloaded by browsers/apps on Windows NTFS carry a `:Zone.Identifier` stream. Locally created files, extracted files from inside a `.zip`, or files copied from FAT32/exFAT drives won't have one and are sorted normally by filename pattern or extension.

**A file failed to move or restore — what should I do?**
It is usually locked by another open app (like Word, Excel, or a PDF viewer). Close the app holding the file and click **Rescan** or **Retry remaining** in **History**.
