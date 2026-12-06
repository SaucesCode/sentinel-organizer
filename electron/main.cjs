const { app, BrowserWindow, ipcMain, dialog, shell, session, Tray, Menu, nativeImage, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const fsPromises = require('fs').promises;
const crypto = require('crypto');
const os = require('os');

let mainWindow = null;
let appTray = null;
let isQuitting = false;

// Enforce single-instance lock to prevent concurrent ledger/file race conditions
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });
}

function getUserDataPath() {
  try {
    return app.getPath('userData');
  } catch {
    return path.join(os.homedir(), '.sentinel-fs');
  }
}

function getLedgerFile() {
  return path.join(getUserDataPath(), 'audit_ledger.json');
}

function getProfilesFile() {
  return path.join(getUserDataPath(), 'profiles.json');
}

function getExcludedFoldersFile() {
  return path.join(getUserDataPath(), 'excluded_folders.json');
}

function getRecipesFile() {
  return path.join(getUserDataPath(), 'folder_recipes.json');
}

function getSettingsFile() {
  return path.join(getUserDataPath(), 'app_settings.json');
}

const QUARANTINE_DIR_NAME = '_Quarantined_Duplicates';
const CLEANUP_QUARANTINE_DIR_NAME = '_Quarantined_Cleanup';
const PROFILES_SCHEMA_VERSION = 2;
const DUPLICATE_SCAN_MAX_DEPTH = 12;
const PARTIAL_HASH_CHUNK = 64 * 1024;
const LEDGER_FLUSH_INTERVAL = 25;

// Writes JSON via unique temp file + rename so a crash mid-write never corrupts the file.
function writeJsonAtomic(file, data, { pretty = true } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const serialized = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  try {
    fs.writeFileSync(tmp, serialized, 'utf-8');
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

// Async atomic JSON write (compact by default for high-volume files like audit_ledger.json).
async function writeJsonAtomicAsync(file, data, { pretty = false } = {}) {
  await fsPromises.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const serialized = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  try {
    await fsPromises.writeFile(tmp, serialized, 'utf-8');
    await fsPromises.rename(tmp, file);
  } catch (err) {
    await fsPromises.unlink(tmp).catch(() => {});
    throw err;
  }
}

// True when `child` is strictly inside `parent` (case-insensitive on Windows).
function isPathInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isSamePath(a, b) {
  return path.relative(path.resolve(a), path.resolve(b)) === '';
}

// Returns a path that does not exist yet by appending " (n)" or " (label n)" before the extension.
// When `collisionCounters` is supplied (during batch operations), jumps straight to the next free index in O(1).
function getAvailablePath(desiredPath, label = '', collisionCounters = null) {
  const dir = path.dirname(desiredPath);
  const ext = path.extname(desiredPath);
  const base = path.basename(desiredPath, ext);
  const counterKey = collisionCounters
    ? `${dir.toLowerCase()}|${base.toLowerCase()}|${ext.toLowerCase()}|${label}`
    : null;

  let startN = 1;
  if (counterKey && collisionCounters.has(counterKey)) {
    startN = collisionCounters.get(counterKey);
  } else if (!fs.existsSync(desiredPath)) {
    if (counterKey) collisionCounters.set(counterKey, 1);
    return desiredPath;
  }

  for (let n = startN; n < 1000000; n++) {
    const suffix = label ? (n === 1 ? ` (${label})` : ` (${label} ${n})`) : ` (${n})`;
    const candidate = path.join(dir, `${base}${suffix}${ext}`);
    if (!fs.existsSync(candidate)) {
      if (counterKey) collisionCounters.set(counterKey, n + 1);
      return candidate;
    }
  }
  const fallback = path.join(dir, `${base} (${label ? label + ' ' : ''}${Date.now()}_${crypto.randomBytes(2).toString('hex')})${ext}`);
  if (!fs.existsSync(fallback)) return fallback;
  throw new Error(`No free filename available for ${path.basename(desiredPath)}`);
}

// fs.rename silently replaces an existing destination on Windows, so always resolve a free name first.
// Falls back to atomic copy + verify + unlink when moving across drives/volumes (EXDEV).
async function moveFileSafely(src, desiredDest, label = '', batchContext = null) {
  const destDir = path.dirname(desiredDest);
  const destDirKey = destDir.toLowerCase();
  if (!batchContext || !batchContext.createdDirs.has(destDirKey)) {
    await fsPromises.mkdir(destDir, { recursive: true });
    if (batchContext) batchContext.createdDirs.add(destDirKey);
  }
  const counters = batchContext ? batchContext.counters : null;
  const dest = getAvailablePath(desiredDest, label, counters);
  try {
    await fsPromises.rename(src, dest);
    return dest;
  } catch (err) {
    if (!err || err.code !== 'EXDEV') throw err;

    const srcStat = await fsPromises.lstat(src);
    if (srcStat.isSymbolicLink() || !srcStat.isFile()) {
      throw new Error('Cross-drive transfer blocked for non-regular file.');
    }

    const tmpDest = path.join(
      destDir,
      `.sentinel_xfer_${process.pid}_${crypto.randomBytes(6).toString('hex')}.tmp`
    );
    let finalDest = null;

    try {
      await fsPromises.copyFile(src, tmpDest, fs.constants.COPYFILE_EXCL);
      const tmpStat = await fsPromises.lstat(tmpDest);
      if (tmpStat.size !== srcStat.size) {
        throw new Error('Cross-drive copy verification failed (byte size mismatch).');
      }
      await fsPromises.utimes(tmpDest, srcStat.atime, srcStat.mtime).catch(() => {});

      finalDest = getAvailablePath(desiredDest, label, counters);
      await fsPromises.rename(tmpDest, finalDest);
    } catch (copyErr) {
      await fsPromises.unlink(tmpDest).catch(() => {});
      throw copyErr;
    }

    try {
      await fsPromises.unlink(src);
    } catch (unlinkErr) {
      // Source could not be removed (e.g., locked); roll back the copied destination so no duplicate is left behind.
      if (finalDest) {
        await fsPromises.unlink(finalDest).catch(() => {});
      }
      throw unlinkErr;
    }

    return finalDest;
  }
}

function newSessionId() {
  return `sess_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

// Built-in Organization Templates
const BUILTIN_PROFILES = [
  {
    id: 'general',
    name: 'General Purpose',
    description: 'All-around organization for personal files, downloads, and mixed folders',
    isBuiltin: true,
    rules: [
      { id: 'gen-inv', name: 'Invoices & Receipts', type: 'regex', pattern: 'invoice|receipt|bill|statement|tax|payslip', targetFolder: 'Finance', enabled: true },
      { id: 'gen-screen', name: 'Screenshots', type: 'regex', pattern: 'screenshot|screen|scrn|capture|snip', targetFolder: 'Screenshots', enabled: true },
      { id: 'gen-backup', name: 'Backups', type: 'regex', pattern: 'backup|bak|snapshot|archive', targetFolder: 'Backups', enabled: true },
      { id: 'gen-temp', name: 'Temporary Files', type: 'regex', pattern: 'temp|tmp|draft|wip|scratch', targetFolder: 'Temporary', enabled: true },
      { id: 'gen-src-code', name: 'GitHub & Code Hosts', type: 'source', pattern: 'github.com, gitlab.com, bitbucket.org', targetFolder: 'Developer/Downloads', enabled: true },
      { id: 'gen-src-design', name: 'Figma & Canva Assets', type: 'source', pattern: 'figma.com, canva.com, dribbble.com, behance.net', targetFolder: 'Design/Downloads', enabled: true },
      { id: 'gen-src-mail', name: 'Email Attachments', type: 'source', pattern: 'mail.google.com, outlook.live.com, outlook.office.com, mail.yahoo.com', targetFolder: 'Documents/Email Attachments', enabled: true },
      { id: 'gen-pdf', name: 'PDF Documents', type: 'extension', pattern: '.pdf', targetFolder: 'Documents/PDF', enabled: true },
      { id: 'gen-word', name: 'Word Documents', type: 'extension', pattern: '.doc,.docx', targetFolder: 'Documents/Word', enabled: true },
      { id: 'gen-excel', name: 'Spreadsheets', type: 'extension', pattern: '.xlsx,.xls,.csv', targetFolder: 'Documents/Spreadsheets', enabled: true },
      { id: 'gen-ppt', name: 'Presentations', type: 'extension', pattern: '.pptx,.ppt,.key', targetFolder: 'Documents/Presentations', enabled: true },
      { id: 'gen-text', name: 'Notes & Text', type: 'extension', pattern: '.txt,.rtf,.md', targetFolder: 'Documents/Notes', enabled: true },
      { id: 'gen-img', name: 'Images & Photos', type: 'extension', pattern: '.jpg,.jpeg,.png,.gif,.webp,.svg', targetFolder: 'Media/Images', enabled: true },
      { id: 'gen-video', name: 'Videos', type: 'extension', pattern: '.mp4,.mkv,.avi,.mov,.webm', targetFolder: 'Media/Videos', enabled: true },
      { id: 'gen-audio', name: 'Audio', type: 'extension', pattern: '.mp3,.wav,.flac,.aac,.m4a', targetFolder: 'Media/Audio', enabled: true },
      { id: 'gen-arch', name: 'Compressed Archives', type: 'extension', pattern: '.zip,.rar,.tar,.gz,.7z', targetFolder: 'Archives', enabled: true },
      { id: 'gen-exe', name: 'Software Installers', type: 'extension', pattern: '.exe,.msi,.bat,.cmd,.ps1', targetFolder: 'Installers', enabled: true },
      { id: 'gen-code', name: 'Code Files', type: 'extension', pattern: '.py,.js,.ts,.html,.css,.json', targetFolder: 'Developer', enabled: true },
    ]
  },
  {
    id: 'developer',
    name: 'Developer Workspace',
    description: 'Separates source code, web components, configuration, dependencies, and logs',
    isBuiltin: true,
    rules: [
      { id: 'dev-src-git', name: 'GitHub & Package Hosts', type: 'source', pattern: 'github.com, gitlab.com, npmjs.com, pypi.org', targetFolder: 'packages/downloads', enabled: true },
      { id: 'dev-src', name: 'Backend Code', type: 'extension', pattern: '.py,.go,.rs,.java,.cpp,.c,.cs,.rb,.php', targetFolder: 'src/backend', enabled: true },
      { id: 'dev-ui', name: 'Frontend & Web', type: 'extension', pattern: '.ts,.tsx,.js,.jsx,.vue,.svelte,.html,.css,.scss', targetFolder: 'src/frontend', enabled: true },
      { id: 'dev-cfg', name: 'Configs & Environment', type: 'extension', pattern: '.json,.yaml,.yml,.toml,.xml,.ini,.conf', targetFolder: 'config', enabled: true },
      { id: 'dev-sql', name: 'Database & SQL Dumps', type: 'extension', pattern: '.sql,.sqlite,.db,.prisma', targetFolder: 'database', enabled: true },
      { id: 'dev-log', name: 'Logs & Traces', type: 'extension', pattern: '.log,.out,.trace', targetFolder: 'logs', enabled: true },
      { id: 'dev-script', name: 'Shell & Automation', type: 'extension', pattern: '.sh,.bash,.zsh,.ps1,.bat,.cmd', targetFolder: 'scripts', enabled: true },
      { id: 'dev-bundle', name: 'Packages & Archives', type: 'extension', pattern: '.zip,.tar.gz,.tgz,.tar', targetFolder: 'packages', enabled: true },
      { id: 'dev-doc', name: 'Documentation', type: 'extension', pattern: '.md,.markdown,.pdf,.txt', targetFolder: 'docs', enabled: true },
    ]
  },
  {
    id: 'media',
    name: 'Media & Creator Studio',
    description: 'High-res photography, raw camera formats, video footage, audio stems, and design assets',
    isBuiltin: true,
    rules: [
      { id: 'med-src-design', name: 'Design & Stock Downloads', type: 'source', pattern: 'figma.com, canva.com, unsplash.com, pexels.com, shutterstock.com', targetFolder: 'Design/Downloads', enabled: true },
      { id: 'med-raw', name: 'RAW Photography', type: 'extension', pattern: '.raw,.cr2,.nef,.arw,.dng,.orf', targetFolder: 'Footage/RAW', enabled: true },
      { id: 'med-video', name: 'Video Footage', type: 'extension', pattern: '.mp4,.mov,.mkv,.avi,.m4v,.prproj,.drp', targetFolder: 'Footage/Video', enabled: true },
      { id: 'med-audio', name: 'Audio Stems & Sound', type: 'extension', pattern: '.wav,.aif,.aiff,.flac,.mp3,.mid', targetFolder: 'Audio/Stems', enabled: true },
      { id: 'med-design', name: 'Vector & Project Design', type: 'extension', pattern: '.psd,.ai,.fig,.svg,.eps,.xd', targetFolder: 'Design/Projects', enabled: true },
      { id: 'med-photo', name: 'Exports & Photos', type: 'extension', pattern: '.jpg,.jpeg,.png,.webp,.tiff', targetFolder: 'Photos/Exports', enabled: true },
      { id: 'med-3d', name: '3D Models & Assets', type: 'extension', pattern: '.blend,.obj,.fbx,.stl,.gltf', targetFolder: '3D/Assets', enabled: true },
    ]
  },
  {
    id: 'office',
    name: 'Office & Finance',
    description: 'Designed for administrative work: receipts, contracts, tax files, and presentations',
    isBuiltin: true,
    rules: [
      { id: 'off-inv', name: 'Invoices & Receipts', type: 'regex', pattern: 'invoice|receipt|bill|statement|tax|payslip', targetFolder: 'Financial/Invoices', enabled: true },
      { id: 'off-legal', name: 'Contracts & Agreements', type: 'regex', pattern: 'contract|agreement|nda|terms|policy', targetFolder: 'Legal/Contracts', enabled: true },
      { id: 'off-src-mail', name: 'Email & Cloud Attachments', type: 'source', pattern: 'mail.google.com, outlook.live.com, outlook.office.com, drive.google.com, dropbox.com', targetFolder: 'Inbox/Attachments', enabled: true },
      { id: 'off-sheet', name: 'Spreadsheets', type: 'extension', pattern: '.xlsx,.xls,.csv,.tsv', targetFolder: 'Spreadsheets', enabled: true },
      { id: 'off-pdf', name: 'PDF Reports', type: 'extension', pattern: '.pdf', targetFolder: 'Reports/PDF', enabled: true },
      { id: 'off-word', name: 'Word Documents', type: 'extension', pattern: '.docx,.doc', targetFolder: 'Documents/Word', enabled: true },
      { id: 'off-deck', name: 'Slide Decks', type: 'extension', pattern: '.pptx,.ppt,.key', targetFolder: 'Presentations', enabled: true },
    ]
  },
  {
    id: 'desktop_clean',
    name: 'Desktop & Downloads Cleaner',
    description: 'Rapidly declutters screenshots, downloads, setup installers, and stale drafts',
    isBuiltin: true,
    rules: [
      { id: 'clean-snip', name: 'Screenshots', type: 'regex', pattern: 'screenshot|screen|scrn|capture|snip', targetFolder: 'Screenshots', enabled: true },
      { id: 'clean-src-shared', name: 'Chat & Email Downloads', type: 'source', pattern: 'discord.com, slack.com, mail.google.com, teams.microsoft.com', targetFolder: 'Shared Downloads', enabled: true },
      { id: 'clean-inst', name: 'Software Installers', type: 'extension', pattern: '.exe,.msi,.dmg,.pkg,.apk', targetFolder: 'Installers', enabled: true },
      { id: 'clean-zip', name: 'Downloaded Archives', type: 'extension', pattern: '.zip,.rar,.tar,.gz,.7z', targetFolder: 'Archives', enabled: true },
      { id: 'clean-draft', name: 'Drafts & Scratch', type: 'regex', pattern: 'draft|wip|temp|tmp|scratch', targetFolder: 'Drafts', enabled: true },
      { id: 'clean-docs', name: 'Documents', type: 'extension', pattern: '.pdf,.docx,.xlsx,.pptx,.txt', targetFolder: 'Documents', enabled: true },
      { id: 'clean-pics', name: 'Images', type: 'extension', pattern: '.jpg,.jpeg,.png,.gif,.webp', targetFolder: 'Images', enabled: true },
    ]
  }
];

// Rejects UNC network shares (\\server\share) and malformed strings to prevent NTLM hash leaks or path abuse
function isUncOrInvalidPath(testPath) {
  if (!testPath || typeof testPath !== 'string') return true;
  if (testPath.includes('\0')) return true;
  const trimmed = testPath.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) return true;
  return false;
}

let _protectedConfigCache = null;

function getProtectedConfig() {
  if (_protectedConfigCache) return _protectedConfigCache;

  const selfFiles = new Set(
    [process.execPath, process.env.PORTABLE_EXECUTABLE_FILE]
      .filter(Boolean)
      .map(p => path.resolve(p).toLowerCase())
  );

  const selfDirs = [
    getUserDataPath(),
    process.resourcesPath,
    (() => { try { return app.getAppPath(); } catch { return null; } })()
  ].filter(Boolean).map(p => path.resolve(p).toLowerCase());

  const home = path.resolve(os.homedir());
  const homeLower = home.toLowerCase();
  const usersParentLower = path.dirname(home).toLowerCase();
  const appDataRoaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const appDataLocal = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');

  const systemPaths = [
    (process.env.SystemRoot || 'c:\\windows').toLowerCase(),
    (process.env['ProgramFiles'] || 'c:\\program files').toLowerCase(),
    (process.env['ProgramFiles(x86)'] || 'c:\\program files (x86)').toLowerCase(),
    (process.env.ProgramData || 'c:\\programdata').toLowerCase(),
    'c:\\recovery',
    path.resolve(appDataRoaming).toLowerCase(),
    path.resolve(appDataLocal).toLowerCase(),
    path.resolve(appDataRoaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup').toLowerCase(),
    path.resolve(home, '.ssh').toLowerCase(),
    path.resolve(home, '.gnupg').toLowerCase(),
    path.resolve(home, '.aws').toLowerCase(),
    path.resolve(home, '.kube').toLowerCase(),
    path.resolve(home, '.azure').toLowerCase(),
  ];

  // Exact-match roots (protects C:\Users and C:\Users\<user> itself without blocking Downloads/Desktop/Documents)
  const exactProtectedPaths = new Set([homeLower, usersParentLower]);

  const forbiddenSegments = new Set([
    '.git', '.svn', '.hg', '.ssh',
    '$recycle.bin', 'system volume information',
    'node_modules',
    QUARANTINE_DIR_NAME.toLowerCase(),
    CLEANUP_QUARANTINE_DIR_NAME.toLowerCase()
  ]);

  const forbiddenBasenames = new Set([
    '.env',
    'ntuser.dat', 'pagefile.sys', 'hiberfil.sys', 'swapfile.sys',
    'desktop.ini', 'thumbs.db'
  ]);

  _protectedConfigCache = {
    selfFiles,
    selfDirs,
    systemPaths,
    exactProtectedPaths,
    forbiddenSegments,
    forbiddenBasenames
  };
  return _protectedConfigCache;
}

// Protects Sentinel's own executable, portable .exe wrapper, ASAR bundle, and userData directory from self-modification
function isAppSelfPath(testPath) {
  if (!testPath || typeof testPath !== 'string') return true;
  const normalized = path.resolve(testPath).toLowerCase();
  const { selfFiles, selfDirs } = getProtectedConfig();

  if (selfFiles.has(normalized)) return true;

  for (const dir of selfDirs) {
    if (normalized === dir || normalized.startsWith(dir + path.sep)) {
      return true;
    }
  }
  return false;
}

function isProtectedSystemPath(testPath, options = {}) {
  if (isUncOrInvalidPath(testPath)) return true;
  if (isAppSelfPath(testPath)) return true;

  const normalized = path.resolve(testPath).toLowerCase();
  if (/^[a-z]:\\?$/i.test(normalized)) return true;

  const { systemPaths, exactProtectedPaths, forbiddenSegments, forbiddenBasenames } = getProtectedConfig();
  const allowQuarantine = Boolean(options && options.allowQuarantine);

  if (exactProtectedPaths.has(normalized)) return true;

  for (const sysPath of systemPaths) {
    if (normalized === sysPath || normalized.startsWith(sysPath + path.sep)) {
      return true;
    }
  }

  // Check every path segment so subpaths inside .git, node_modules, etc. cannot bypass protection
  const segments = normalized.split(/[\\/]+/).filter(Boolean);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (
      allowQuarantine &&
      (seg === QUARANTINE_DIR_NAME.toLowerCase() || seg === CLEANUP_QUARANTINE_DIR_NAME.toLowerCase())
    ) {
      continue;
    }
    if (forbiddenSegments.has(seg)) return true;
  }

  const base = segments.length > 0 ? segments[segments.length - 1] : '';
  if (forbiddenBasenames.has(base) || base.startsWith('.env.') || base.startsWith('ntuser.dat')) {
    return true;
  }

  return false;
}

function isPathExcluded(testPath, excludedLowerSet) {
  if (!excludedLowerSet || excludedLowerSet.size === 0 || !testPath) return false;
  const lower = path.resolve(testPath).toLowerCase();
  if (excludedLowerSet.has(lower)) return true;
  for (const ex of excludedLowerSet) {
    if (lower.startsWith(ex + path.sep)) return true;
  }
  return false;
}

async function assertValidDestinationDir(destinationDir, excludedLowerSet) {
  if (isUncOrInvalidPath(destinationDir) || isProtectedSystemPath(destinationDir)) {
    throw new Error('Destination folder is protected or invalid.');
  }
  if (!fs.existsSync(destinationDir)) {
    throw new Error('Selected destination folder does not exist or is unavailable.');
  }
  const destStat = await fsPromises.lstat(destinationDir);
  if (destStat.isSymbolicLink() || !destStat.isDirectory()) {
    throw new Error('Destination path must be a standard local folder (not a file or symbolic link).');
  }
  if (isPathExcluded(destinationDir, excludedLowerSet)) {
    throw new Error('Destination folder is inside your Excluded / Protected Folders list.');
  }
  return path.resolve(destinationDir);
}

const WIN_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

// Strictly sanitizes any relative target folder path to prevent directory traversal ("..") or illegal Windows path segments
function sanitizeRelativeSubfolder(subfolder) {
  if (!subfolder || typeof subfolder !== 'string') return '';
  const cleaned = subfolder
    .replace(/\0/g, '')
    .replace(/^[a-zA-Z]:/, '') // strip drive letters
    .replace(/\\/g, '/');

  const safeSegments = [];
  for (const rawSeg of cleaned.split('/')) {
    const seg = rawSeg.trim().replace(/[<>:"|?*]/g, '_').replace(/\.+$/, '');
    if (!seg || seg === '.' || seg === '..') continue;
    if (WIN_RESERVED_NAMES.test(seg)) continue;
    safeSegments.push(seg);
  }
  return safeSegments.length > 0 ? path.join(...safeSegments) : '';
}

function assertTrustedSender(event) {
  if (!mainWindow || mainWindow.isDestroyed() || !event || event.sender !== mainWindow.webContents) {
    throw new Error('Unauthorized IPC sender blocked.');
  }
}

function loadExcludedFolders() {
  try {
    const file = getExcludedFoldersFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (Array.isArray(parsed)) {
        return parsed.filter(p => typeof p === 'string' && !isUncOrInvalidPath(p)).map(p => path.resolve(p));
      }
    }
  } catch (err) {
    console.error('Error loading excluded folders:', err);
  }
  return [];
}

function saveExcludedFolders(folderList) {
  try {
    const unique = Array.from(
      new Map(
        folderList
          .filter(p => typeof p === 'string' && !isUncOrInvalidPath(p))
          .map(p => {
            const resolved = path.resolve(p);
            return [resolved.toLowerCase(), resolved];
          })
      ).values()
    );
    writeJsonAtomic(getExcludedFoldersFile(), unique);
    return unique;
  } catch (err) {
    console.error('Error saving excluded folders:', err);
    return [];
  }
}

// Smart Project & Application Folder Detector:
// Prevents Sentinel from reaching inside intact coding projects, version-controlled repos,
// game engine workspaces, or unpacked/portable applications (.exe + runtime companions).
const PROJECT_MANIFEST_MARKERS = new Map([
  ['package.json', 'Node.js / Web Project'],
  ['pnpm-lock.yaml', 'Node.js / Web Project'],
  ['yarn.lock', 'Node.js / Web Project'],
  ['bun.lockb', 'Bun / Web Project'],
  ['deno.json', 'Deno Project'],
  ['cargo.toml', 'Rust Project'],
  ['go.mod', 'Go Project'],
  ['pyproject.toml', 'Python Project'],
  ['pipfile', 'Python Project'],
  ['pyvenv.cfg', 'Python Virtual Environment'],
  ['manage.py', 'Django Project'],
  ['pom.xml', 'Java Maven Project'],
  ['build.gradle', 'Gradle / Android Project'],
  ['build.gradle.kts', 'Gradle / Kotlin Project'],
  ['composer.json', 'PHP Composer Project'],
  ['cmakelists.txt', 'C/C++ CMake Project'],
  ['makefile', 'Build Project'],
  ['gemfile', 'Ruby Project'],
  ['project.godot', 'Godot Engine Project'],
]);

const VCS_AND_IDE_DIRS = new Map([
  ['.git', 'Git Repository'],
  ['.svn', 'Subversion Repository'],
  ['.hg', 'Mercurial Repository'],
  ['.idea', 'JetBrains IDE Project'],
  ['.vs', 'Visual Studio Project'],
  ['node_modules', 'Node.js Dependencies'],
  ['venv', 'Python Virtual Environment'],
  ['.venv', 'Python Virtual Environment'],
]);

async function detectProtectedSubfolder(subDirPath, excludedLowerSet) {
  const resolved = path.resolve(subDirPath);

  if (isPathExcluded(resolved, excludedLowerSet)) {
    return { protected: true, reason: 'Excluded by User', autoDetected: false };
  }

  let entries;
  try {
    entries = await fsPromises.readdir(resolved, { withFileTypes: true });
    let hasExe = false;
    let hasAppRuntimeCompanion = false;
    let hasResourcesDir = false;
    let hasLocalesDir = false;
    let hasUnityAssets = false;
    let hasUnitySettings = false;

    for (const entry of entries) {
      const lowerName = entry.name.toLowerCase();

      if (entry.isDirectory()) {
        if (VCS_AND_IDE_DIRS.has(lowerName)) {
          return { protected: true, reason: VCS_AND_IDE_DIRS.get(lowerName), autoDetected: true };
        }
        if (lowerName === 'resources') hasResourcesDir = true;
        if (lowerName === 'locales') hasLocalesDir = true;
        if (lowerName === '_internal' || lowerName === 'monobleedingedge' || lowerName.endsWith('_data')) {
          hasAppRuntimeCompanion = true;
        }
        if (lowerName === 'assets') hasUnityAssets = true;
        if (lowerName === 'projectsettings') hasUnitySettings = true;
        if (lowerName.endsWith('.xcodeproj') || lowerName.endsWith('.xcworkspace')) {
          return { protected: true, reason: 'Xcode Project', autoDetected: true };
        }
      } else if (entry.isFile()) {
        if (lowerName === '.git') {
          return { protected: true, reason: 'Git Worktree / Submodule', autoDetected: true };
        }
        if (PROJECT_MANIFEST_MARKERS.has(lowerName)) {
          return { protected: true, reason: PROJECT_MANIFEST_MARKERS.get(lowerName), autoDetected: true };
        }
        if (
          lowerName.endsWith('.sln') ||
          lowerName.endsWith('.csproj') ||
          lowerName.endsWith('.vcxproj') ||
          lowerName.endsWith('.fsproj') ||
          lowerName.endsWith('.uproject')
        ) {
          return { protected: true, reason: 'IDE / Engine Project', autoDetected: true };
        }

        const ext = path.extname(lowerName);
        if (ext === '.exe') hasExe = true;
        if (
          ext === '.dll' ||
          ext === '.pak' ||
          ext === '.asar' ||
          ext === '.pyd' ||
          ext === '.winmd' ||
          lowerName === 'unins000.dat'
        ) {
          hasAppRuntimeCompanion = true;
        }
      }
    }

    if (hasUnityAssets && hasUnitySettings) {
      return { protected: true, reason: 'Unity Game Project', autoDetected: true };
    }
    if (hasExe && (hasAppRuntimeCompanion || (hasResourcesDir && hasLocalesDir))) {
      return { protected: true, reason: 'Portable / Unpacked Application', autoDetected: true };
    }
  } catch {
    // Unreadable folders are treated as protected so Sentinel never modifies them
    return { protected: true, reason: 'Restricted Access Folder', autoDetected: true };
  }

  return { protected: false, entries };
}

// Cheap pre-filter: hashes the first and last 64 KB. Only used to narrow candidates,
// never to decide that two files are identical. Returns null if the file can't be read.
async function getPartialFileHash(filePath, size) {
  let handle;
  try {
    handle = await fsPromises.open(filePath, 'r');
    const hash = crypto.createHash('sha256');
    const head = Buffer.alloc(Math.min(PARTIAL_HASH_CHUNK, size));
    const { bytesRead: headRead } = await handle.read(head, 0, head.length, 0);
    hash.update(head.subarray(0, headRead));
    if (size > PARTIAL_HASH_CHUNK) {
      const tailLen = Math.min(PARTIAL_HASH_CHUNK, size - PARTIAL_HASH_CHUNK);
      const tail = Buffer.alloc(tailLen);
      const { bytesRead: tailRead } = await handle.read(tail, 0, tailLen, size - tailLen);
      hash.update(tail.subarray(0, tailRead));
    }
    return hash.digest('hex');
  } catch {
    return null;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

function safeIsoDate(ms, fallbackMs = Date.now()) {
  const n = Number(ms);
  const d = new Date(Number.isFinite(n) && n > -8.64e15 && n < 8.64e15 ? n : fallbackMs);
  return Number.isNaN(d.getTime()) ? new Date(fallbackMs).toISOString() : d.toISOString();
}

// Full-content SHA-256. Returns null if the file can't be read or the scan is canceled,
// so unreadable files are excluded instead of being given a placeholder hash that could collide.
function getFullFileHash(filePath, scanToken = null) {
  return new Promise((resolve) => {
    if (scanToken && scanToken.cancelled) return resolve(null);
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      resolve(val);
    };
    stream.on('data', chunk => {
      if (scanToken && scanToken.cancelled) {
        stream.destroy();
        finish(null);
        return;
      }
      hash.update(chunk);
    });
    stream.on('end', () => finish(hash.digest('hex')));
    stream.on('error', () => finish(null));
    stream.on('close', () => finish(null));
  });
}

// Groups files by an async key function with bounded concurrency, keeping only groups with 2+ members.
async function regroup(groups, keyFn, { concurrency = 4, onEach = null, scanToken = null } = {}) {
  const result = [];
  for (const files of groups) {
    if (scanToken && scanToken.cancelled) return result;
    const byKey = new Map();
    const workerCount = Math.min(Math.max(1, concurrency), files.length);
    let nextIdx = 0;

    const worker = async () => {
      while (nextIdx < files.length) {
        if (scanToken && scanToken.cancelled) return;
        const file = files[nextIdx++];
        const key = await keyFn(file);
        if (onEach) onEach(file);
        if (key === null || (scanToken && scanToken.cancelled)) continue;
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push(file);
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    if (scanToken && scanToken.cancelled) return result;

    for (const [key, members] of byKey.entries()) {
      if (members.length > 1) result.push({ key, files: members });
    }
  }
  return result;
}

// Serializes all audit ledger mutations so concurrent Auto-Watch, Organize, Undo, and Quarantine never overwrite each other.
let ledgerMutex = Promise.resolve();
function withLedgerLock(task) {
  const run = ledgerMutex.then(task, task);
  ledgerMutex = run.catch(() => {});
  return run;
}

function loadLedger() {
  try {
    const file = getLedgerFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (parsed && Array.isArray(parsed.sessions)) {
        return parsed;
      }
    }
  } catch (err) {
    console.error('Error reading ledger:', err);
  }
  return { sessions: [] };
}

async function saveLedgerAsync(ledger) {
  const file = getLedgerFile();
  await writeJsonAtomicAsync(file, ledger, { pretty: false });
}

async function upsertLedgerSession(sessionSnapshot) {
  return withLedgerLock(async () => {
    const ledger = loadLedger();
    const idx = ledger.sessions.findIndex(s => s.sessionId === sessionSnapshot.sessionId);
    if (idx >= 0) {
      ledger.sessions[idx] = sessionSnapshot;
    } else {
      ledger.sessions.unshift(sessionSnapshot);
    }
    await saveLedgerAsync(ledger);
  });
}

// Walks strictly upward from startDir toward stopAtRoot, removing only empty unprotected ancestor directories.
async function pruneEmptyAncestors(startDir, stopAtRoot) {
  if (!startDir || !stopAtRoot) return 0;
  const resolvedRoot = path.resolve(stopAtRoot);
  const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
  let curr = path.resolve(startDir);
  let deletedCount = 0;

  while (isPathInside(resolvedRoot, curr)) {
    if (isProtectedSystemPath(curr)) break;
    try {
      const st = await fsPromises.lstat(curr);
      if (st.isSymbolicLink() || !st.isDirectory()) break;
      const check = await detectProtectedSubfolder(curr, excludedLowerSet);
      if (check.protected) break;
      if (check.entries && check.entries.length > 0) break;
      await fsPromises.rmdir(curr);
      deletedCount++;
      const parent = path.dirname(curr);
      if (parent === curr) break;
      curr = parent;
    } catch {
      break;
    }
  }
  return deletedCount;
}

function loadProfilesData() {
  try {
    const file = getProfilesFile();
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (Array.isArray(data.profiles) && data.profiles.length > 0) {
        // Non-destructive one-time upgrade: append new built-in download-source rules without touching user edits
        if ((data.schemaVersion || 1) < PROFILES_SCHEMA_VERSION) {
          let changed = false;
          const builtinById = new Map(BUILTIN_PROFILES.map(bp => [bp.id, bp]));
          for (const profile of data.profiles) {
            const bp = builtinById.get(profile.id);
            if (!bp || !Array.isArray(profile.rules)) continue;
            const existingIds = new Set(profile.rules.map(r => r.id));
            const newSourceRules = bp.rules.filter(r => r.type === 'source' && !existingIds.has(r.id));
            if (newSourceRules.length > 0) {
              // Insert after regex rules and before extension rules
              const firstExtIdx = profile.rules.findIndex(r => r.type === 'extension');
              if (firstExtIdx >= 0) {
                profile.rules.splice(firstExtIdx, 0, ...newSourceRules.map(r => ({ ...r })));
              } else {
                profile.rules.push(...newSourceRules.map(r => ({ ...r })));
              }
              changed = true;
            }
          }
          data.schemaVersion = PROFILES_SCHEMA_VERSION;
          if (changed || !data.schemaVersion) {
            saveProfilesData(data);
          }
        }
        return data;
      }
    }
  } catch (err) {
    console.error('Error reading profiles:', err);
  }
  const initial = { schemaVersion: PROFILES_SCHEMA_VERSION, profiles: BUILTIN_PROFILES, activeProfileId: 'general' };
  saveProfilesData(initial);
  return initial;
}

function saveProfilesData(data) {
  try {
    if (!data || !Array.isArray(data.profiles)) return false;
    // Sanitize all custom rule target folders before persisting
    const sanitizedProfiles = data.profiles.map(profile => ({
      ...profile,
      name: String(profile.name || 'Profile').slice(0, 80),
      description: String(profile.description || '').slice(0, 240),
      rules: Array.isArray(profile.rules)
        ? profile.rules.map(rule => ({
            ...rule,
            name: String(rule.name || 'Rule').slice(0, 80),
            pattern: String(rule.pattern || '').slice(0, 250),
            targetFolder: sanitizeRelativeSubfolder(rule.targetFolder) || 'Unsorted'
          }))
        : []
    }));
    const file = getProfilesFile();
    writeJsonAtomic(file, {
      schemaVersion: PROFILES_SCHEMA_VERSION,
      profiles: sanitizedProfiles,
      activeProfileId: String(data.activeProfileId || 'general')
    });
    return true;
  } catch (err) {
    console.error('Error saving profiles:', err);
    return false;
  }
}

// ============================================================================
// Windows NTFS Zone.Identifier Download-Origin Reader (100% Offline)
// ============================================================================

const GENERIC_CDN_SUFFIXES = [
  'googleusercontent.com',
  'githubusercontent.com',
  'amazonaws.com',
  'cloudfront.net',
  'r2.cloudflarestorage.com',
  'blob.core.windows.net',
  'fbcdn.net',
  'discordapp.net',
  'akamaized.net',
  'fastly.net',
  'cdninstagram.com'
];

function normalizeDomainPattern(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  let cleaned = s.replace(/^https?:\/\//, '').replace(/^www\./, '');
  const slashIdx = cleaned.indexOf('/');
  if (slashIdx !== -1) cleaned = cleaned.slice(0, slashIdx);
  const colonIdx = cleaned.indexOf(':');
  if (colonIdx !== -1) cleaned = cleaned.slice(0, colonIdx);
  return cleaned.replace(/^\.+|\.+$/g, '');
}

function extractDomainFromUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || /^(about|blob|data|file|javascript):/i.test(trimmed)) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const host = (parsed.hostname || '').toLowerCase().replace(/^www\./, '');
    if (!host || host === 'localhost' || host === '127.0.0.1') return '';
    return host;
  } catch {
    return '';
  }
}

function isGenericCdnDomain(domain) {
  if (!domain) return false;
  return GENERIC_CDN_SUFFIXES.some(sfx => domain === sfx || domain.endsWith(`.${sfx}`));
}

async function readDownloadSourceInfo(filePath) {
  if (process.platform !== 'win32') return null;
  let handle = null;
  try {
    handle = await fsPromises.open(`${filePath}:Zone.Identifier`, 'r');
    const buf = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(buf, 0, 4096, 0);
    if (bytesRead <= 0) return null;
    const text = buf.toString('utf8', 0, bytesRead);
    let hostUrl = '';
    let referrerUrl = '';
    for (const rawLine of text.split(/\r?\n/)) {
      const eqIdx = rawLine.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = rawLine.slice(0, eqIdx).trim().toLowerCase();
      const val = rawLine.slice(eqIdx + 1).trim();
      if (key === 'hosturl' && !hostUrl) hostUrl = val;
      else if (key === 'referrerurl' && !referrerUrl) referrerUrl = val;
    }

    const referrerDomain = extractDomainFromUrl(referrerUrl);
    const hostDomain = extractDomainFromUrl(hostUrl);
    const domains = [];
    if (referrerDomain) domains.push(referrerDomain);
    if (hostDomain && hostDomain !== referrerDomain) domains.push(hostDomain);
    if (domains.length === 0) return null;

    // Prefer the human-facing referrer domain when HostUrl is a generic storage/CDN host
    let displayDomain = hostDomain || referrerDomain;
    let displayUrl = hostUrl || referrerUrl;
    if (referrerDomain && (!hostDomain || isGenericCdnDomain(hostDomain))) {
      displayDomain = referrerDomain;
      displayUrl = referrerUrl;
    }

    return {
      sourceDomain: displayDomain,
      sourceUrl: displayUrl,
      domains
    };
  } catch {
    return null;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

function tokenizeFilename(nameWithoutExt) {
  const spaced = nameWithoutExt
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([a-zA-Z])/g, '$1 $2');
  return spaced.toLowerCase().split(/[^a-z0-9]+/i).filter(Boolean);
}

// Structural ReDoS guard: rejects backreferences, adjacent unbounded wildcards,
// nested quantifiers (including {m,n}), and quantified alternations like (a|aa)+.
function isSafeRegexPattern(pattern) {
  if (typeof pattern !== 'string' || pattern.length === 0 || pattern.length > 250) return false;
  if (/\\[1-9]/.test(pattern)) return false; // backreferences
  if (/(\.\*|\.\+)[\s\S]*?(\.\*|\.\+)/.test(pattern)) return false; // multiple unbounded wildcards

  let inCharClass = false;
  let escaped = false;
  const groupStack = []; // each entry: { hasQuantifier: boolean, hasAlternation: boolean }

  const isRepeatingQuantifierAt = (str, idx) => {
    const ch = str[idx];
    if (ch === '+' || ch === '*') return true;
    if (ch === '{') {
      const m = str.slice(idx).match(/^\{(\d+)(,(\d*))?\}/);
      if (!m) return false;
      const min = Number(m[1]);
      const hasComma = Boolean(m[2]);
      const max = m[3] ? Number(m[3]) : Infinity;
      return hasComma ? max > 1 : min > 1;
    }
    return false;
  };

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === '(') {
      groupStack.push({ hasQuantifier: false, hasAlternation: false });
      continue;
    }
    if (ch === '|') {
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1].hasAlternation = true;
      }
      continue;
    }
    if (ch === ')') {
      const grp = groupStack.pop();
      if (!grp) continue;
      const followedByRepeat = isRepeatingQuantifierAt(pattern, i + 1);
      if (followedByRepeat && (grp.hasQuantifier || grp.hasAlternation)) {
        return false;
      }
      if (groupStack.length > 0 && (grp.hasQuantifier || followedByRepeat)) {
        groupStack[groupStack.length - 1].hasQuantifier = true;
      }
      continue;
    }
    if (isRepeatingQuantifierAt(pattern, i)) {
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1].hasQuantifier = true;
      }
    }
  }

  try {
    new RegExp(pattern, 'i');
    return true;
  } catch {
    return false;
  }
}

function compileRules(rules) {
  const regexRules = [];
  const sourceRules = [];
  const extRules = [];

  for (const rule of Array.isArray(rules) ? rules : []) {
    if (!rule || !rule.enabled) continue;
    const safeTarget = sanitizeRelativeSubfolder(rule.targetFolder) || 'Unsorted';
    const pattern = String(rule.pattern || '').trim();
    if (!pattern) continue;

    if (rule.type === 'regex') {
      if (pattern.length > 250) continue;
      const isSimpleKeywordList = /^[\w\s\-|,]+$/i.test(pattern);
      if (isSimpleKeywordList) {
        const rawKeywords = pattern.split(/[|,]/).map(s => s.trim().toLowerCase()).filter(Boolean);
        if (rawKeywords.length === 0) continue;
        const keywordSet = new Set(rawKeywords);
        const boundedRegexes = rawKeywords.map(kw => {
          const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i');
        });
        regexRules.push({
          ruleName: rule.name,
          ruleId: rule.id,
          targetFolder: safeTarget,
          isSimple: true,
          keywordSet,
          boundedRegexes
        });
      } else if (isSafeRegexPattern(pattern)) {
        try {
          regexRules.push({
            ruleName: rule.name,
            ruleId: rule.id,
            targetFolder: safeTarget,
            isSimple: false,
            compiledRegex: new RegExp(pattern, 'i')
          });
        } catch {}
      }
    } else if (rule.type === 'source') {
      const domainPatterns = pattern
        .split(/[|,]/)
        .map(normalizeDomainPattern)
        .filter(Boolean);
      if (domainPatterns.length > 0) {
        sourceRules.push({
          ruleName: rule.name,
          ruleId: rule.id,
          targetFolder: safeTarget,
          domainPatterns
        });
      }
    } else if (rule.type === 'extension') {
      const singleExts = new Set();
      const compoundExts = [];
      for (const raw of pattern.toLowerCase().split(',')) {
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const dotted = trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
        if (dotted.indexOf('.', 1) !== -1) {
          compoundExts.push(dotted);
        } else {
          singleExts.add(dotted);
        }
      }
      if (singleExts.size > 0 || compoundExts.length > 0) {
        extRules.push({
          ruleName: rule.name,
          ruleId: rule.id,
          targetFolder: safeTarget,
          singleExts,
          compoundExts
        });
      }
    }
  }

  return { __compiled: true, regexRules, sourceRules, extRules };
}

function evaluateFileCategory(filename, rulesOrCompiled, sourceInfo = null) {
  const compiled = (rulesOrCompiled && rulesOrCompiled.__compiled)
    ? rulesOrCompiled
    : compileRules(rulesOrCompiled);

  const lowerFilename = filename.toLowerCase();
  const ext = path.extname(lowerFilename);
  const baseName = path.parse(filename).name;

  if (compiled.regexRules.length > 0) {
    let tokens = null;
    const lowerBase = baseName.toLowerCase();
    for (const r of compiled.regexRules) {
      if (r.isSimple) {
        if (tokens === null) tokens = tokenizeFilename(baseName);
        let matched = false;
        for (let i = 0; i < tokens.length; i++) {
          if (r.keywordSet.has(tokens[i])) {
            matched = true;
            break;
          }
        }
        if (!matched) {
          for (let i = 0; i < r.boundedRegexes.length; i++) {
            if (r.boundedRegexes[i].test(lowerBase)) {
              matched = true;
              break;
            }
          }
        }
        if (matched) {
          return { targetFolder: r.targetFolder, ruleName: r.ruleName, ruleId: r.ruleId };
        }
      } else if (r.compiledRegex && (r.compiledRegex.test(baseName) || r.compiledRegex.test(filename))) {
        return { targetFolder: r.targetFolder, ruleName: r.ruleName, ruleId: r.ruleId };
      }
    }
  }

  if (compiled.sourceRules && compiled.sourceRules.length > 0 && sourceInfo && Array.isArray(sourceInfo.domains) && sourceInfo.domains.length > 0) {
    for (const r of compiled.sourceRules) {
      for (let i = 0; i < sourceInfo.domains.length; i++) {
        const d = sourceInfo.domains[i];
        for (let j = 0; j < r.domainPatterns.length; j++) {
          const pat = r.domainPatterns[j];
          if (d === pat || d.endsWith(`.${pat}`)) {
            return { targetFolder: r.targetFolder, ruleName: r.ruleName, ruleId: r.ruleId };
          }
        }
      }
    }
  }

  for (const r of compiled.extRules) {
    if (r.compoundExts.length > 0) {
      for (let i = 0; i < r.compoundExts.length; i++) {
        if (lowerFilename.endsWith(r.compoundExts[i])) {
          return { targetFolder: r.targetFolder, ruleName: r.ruleName, ruleId: r.ruleId };
        }
      }
    }
    if (ext && r.singleExts.has(ext)) {
      return { targetFolder: r.targetFolder, ruleName: r.ruleName, ruleId: r.ruleId };
    }
  }

  const cleanExt = (ext ? ext.slice(1).replace(/[^a-z0-9]/gi, '').toUpperCase() : '') || 'NO_EXT';
  return { targetFolder: path.join('Unsorted', cleanExt), ruleName: 'Extension Fallback', ruleId: 'fallback' };
}

function getAppIconPath() {
  const icoPath = path.join(__dirname, '../build/icon.ico');
  if (fs.existsSync(icoPath)) return icoPath;
  const pngPath = path.join(__dirname, '../build/icon.png');
  if (fs.existsSync(pngPath)) return pngPath;
  return undefined;
}

function createWindow() {
  const isWin = process.platform === 'win32';
  const appIconPath = getAppIconPath();
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 920,
    minHeight: 620,
    ...(appIconPath ? { icon: appIconPath } : {}),
    frame: true,
    titleBarStyle: isWin ? 'hidden' : 'default',
    ...(isWin ? {
      titleBarOverlay: {
        color: '#f7f7f6',
        symbolColor: '#3f3f46',
        height: 44
      }
    } : {}),
    autoHideMenuBar: true,
    backgroundColor: '#f7f7f6',
    title: 'SentinelFS',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      backgroundThrottling: false
    }
  });

  // Block external popups, navigations, and webviews
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (app.isPackaged || !targetUrl.startsWith('http://localhost:5173')) {
      event.preventDefault();
    }
  });
  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  if (app.isPackaged) {
    mainWindow.webContents.on('devtools-opened', () => {
      mainWindow.webContents.closeDevTools();
    });
  }

  const localHtmlPath = path.join(__dirname, '../dist/index.html');
  if (app.isPackaged) {
    // Strictly load bundled read-only ASAR UI in production; never connect to localhost
    mainWindow.loadFile(localHtmlPath);
  } else if (fs.existsSync(localHtmlPath) && process.env.NODE_ENV === 'production') {
    mainWindow.loadFile(localHtmlPath);
  } else {
    mainWindow.loadURL('http://localhost:5173').catch(() => {
      if (fs.existsSync(localHtmlPath)) {
        mainWindow.loadFile(localHtmlPath);
      }
    });
  }

  let trayHintShown = false;
  mainWindow.on('close', (event) => {
    const settings = loadAppSettings();
    if (!isQuitting && settings.minimizeToTray && activeWatchers.size > 0) {
      event.preventDefault();
      mainWindow.hide();
      ensureAppTray();
      if (!trayHintShown && Notification.isSupported()) {
        trayHintShown = true;
        try {
          new Notification({
            title: 'SentinelFS is still watching',
            body: `Monitoring ${activeWatchers.size} folder${activeWatchers.size === 1 ? '' : 's'} in the system tray. Click the tray icon anytime to reopen.`
          }).show();
        } catch {}
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function showMainWindow(targetTab = null) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  }
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    if (targetTab) {
      mainWindow.webContents.send('app:navigate-tab', targetTab);
    }
  }
}

function createTrayIconImage() {
  const trayPath = path.join(__dirname, '../build/tray-icon.png');
  if (fs.existsSync(trayPath)) {
    const img = nativeImage.createFromPath(trayPath);
    if (!img.isEmpty()) return img.resize({ width: 16, height: 16 });
  }
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const inCorner = (x === 0 || x === size - 1) && (y === 0 || y === size - 1);
      if (inCorner) {
        buf[idx] = 0; buf[idx + 1] = 0; buf[idx + 2] = 0; buf[idx + 3] = 0;
        continue;
      }
      const isTopBar = y === 5 && x >= 3 && x <= 12;
      const isHandle = y === 10 && x >= 5 && x <= 10;
      const isBorder = x === 1 || x === size - 2 || y === 1 || y === size - 2;
      if (isTopBar || isHandle) {
        buf[idx] = 255; buf[idx + 1] = 255; buf[idx + 2] = 255; buf[idx + 3] = 255;
      } else if (isBorder) {
        buf[idx] = 29; buf[idx + 1] = 78; buf[idx + 2] = 216; buf[idx + 3] = 255;
      } else {
        buf[idx] = 37; buf[idx + 1] = 99; buf[idx + 2] = 235; buf[idx + 3] = 255;
      }
    }
  }
  return nativeImage.createFromBuffer(buf, { width: size, height: size });
}

function updateTrayMenu() {
  if (!appTray) return;
  const watched = Array.from(activeWatchers.values());
  const totalMoved = watched.reduce((acc, w) => acc + w.filesProcessed, 0);
  appTray.setToolTip(
    watched.length > 0
      ? `SentinelFS — Watching ${watched.length} folder${watched.length === 1 ? '' : 's'} (${totalMoved} moved)`
      : 'SentinelFS — File Organizer'
  );

  const template = [
    { label: 'Open SentinelFS', click: () => showMainWindow() },
    { type: 'separator' },
    {
      label: watched.length > 0
        ? `Watching ${watched.length} folder${watched.length === 1 ? '' : 's'} (${totalMoved} moved)`
        : 'Auto-Watch idle',
      enabled: false
    }
  ];

  for (const w of watched) {
    const folderLabel = path.basename(w.dirPath) || w.dirPath;
    template.push({
      label: `Stop watching "${folderLabel}"`,
      click: () => {
        stopSentinelWatcherForDir(w.dirPath);
        broadcastSentinelEvent({
          type: 'STOPPED',
          watchedDir: w.dirPath,
          timestamp: new Date().toISOString()
        });
      }
    });
  }

  if (watched.length > 1) {
    template.push({
      label: 'Stop all watchers',
      click: () => {
        stopAllSentinelWatchers();
        broadcastSentinelEvent({
          type: 'STOPPED',
          timestamp: new Date().toISOString()
        });
      }
    });
  }

  template.push(
    { type: 'separator' },
    { label: 'View History & Undo', click: () => showMainWindow('ledger') },
    {
      label: 'Quit SentinelFS',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  );

  appTray.setContextMenu(Menu.buildFromTemplate(template));
}

function ensureAppTray() {
  if (appTray) {
    updateTrayMenu();
    return;
  }
  try {
    appTray = new Tray(createTrayIconImage());
    appTray.on('click', () => showMainWindow());
    appTray.on('double-click', () => showMainWindow());
    updateTrayMenu();
  } catch (err) {
    console.warn('Could not initialize system tray:', err);
  }
}

app.whenReady().then(() => {
  // Deny all browser hardware/media/notification permission prompts
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);

  // Enforce strict offline air-gap in packaged builds: block all outbound network requests
  if (app.isPackaged) {
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const url = details.url || '';
      if (/^(https?|wss?|ftp):/i.test(url)) {
        return callback({ cancel: true });
      }
      callback({ cancel: false });
    });

    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none';"
          ]
        }
      });
    });
  }

  createWindow();
  ensureAppTray();
  restoreAutoWatchRecipes().catch(() => {});

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else showMainWindow();
  });
});

app.on('window-all-closed', () => {
  const settings = loadAppSettings();
  if (process.platform !== 'darwin' && (!settings.minimizeToTray || activeWatchers.size === 0 || isQuitting)) {
    app.quit();
  }
});

// ============================================================================
// IPC Handlers
// ============================================================================

ipcMain.handle('dialog:select-directory', async (event) => {
  assertTrustedSender(event);
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'dontAddToRecent'],
    title: 'Select Folder to Organize'
  });
  if (result.canceled || !result.filePaths.length) return null;
  const picked = result.filePaths[0];
  if (isProtectedSystemPath(picked)) {
    throw new Error('This system or application folder is protected and cannot be modified.');
  }
  return picked;
});

ipcMain.handle('fs:resolve-dropped-path', async (event, droppedPath) => {
  assertTrustedSender(event);
  if (isUncOrInvalidPath(droppedPath) || !fs.existsSync(droppedPath)) {
    throw new Error('Dropped item path is invalid or does not exist.');
  }
  const resolved = path.resolve(droppedPath);
  const st = await fsPromises.lstat(resolved);
  if (st.isSymbolicLink()) {
    throw new Error('Symbolic links cannot be opened.');
  }
  let targetDir = resolved;
  let resolvedFromFile = false;
  if (st.isFile()) {
    targetDir = path.dirname(resolved);
    resolvedFromFile = true;
  } else if (!st.isDirectory()) {
    throw new Error('Dropped item is not a folder or file.');
  }
  if (isProtectedSystemPath(targetDir)) {
    throw new Error('This system or application folder is protected and cannot be modified.');
  }
  return { path: targetDir, resolvedFromFile };
});

ipcMain.handle('system:get-info', async (event) => {
  assertTrustedSender(event);
  return {
    osPlatform: process.platform,
    osRelease: os.release(),
    arch: process.arch,
    nodeVersion: process.version,
    isoTimestamp: new Date().toISOString()
  };
});

ipcMain.handle('system:get-quick-folders', async (event) => {
  assertTrustedSender(event);
  const specs = [
    { id: 'downloads', label: 'Downloads', key: 'downloads' },
    { id: 'desktop', label: 'Desktop', key: 'desktop' },
    { id: 'documents', label: 'Documents', key: 'documents' },
    { id: 'pictures', label: 'Pictures', key: 'pictures' },
  ];
  const folders = [];
  for (const spec of specs) {
    try {
      const p = app.getPath(spec.key);
      if (p && !isUncOrInvalidPath(p) && fs.existsSync(p) && !isProtectedSystemPath(p)) {
        folders.push({ id: spec.id, label: spec.label, path: path.resolve(p) });
      }
    } catch {}
  }
  return folders;
});

ipcMain.handle('profiles:get', async (event) => {
  assertTrustedSender(event);
  return loadProfilesData();
});

ipcMain.handle('profiles:save', async (event, data) => {
  assertTrustedSender(event);
  return saveProfilesData(data);
});

ipcMain.handle('profiles:reset-builtin', async (event, profileId) => {
  assertTrustedSender(event);
  const template = BUILTIN_PROFILES.find(p => p.id === profileId);
  if (!template) {
    throw new Error('Built-in profile template not found.');
  }
  const freshTemplate = JSON.parse(JSON.stringify(template));
  const current = loadProfilesData();
  const idx = current.profiles.findIndex(p => p.id === profileId);
  if (idx >= 0) {
    current.profiles[idx] = freshTemplate;
  } else {
    current.profiles.unshift(freshTemplate);
  }
  saveProfilesData(current);
  return loadProfilesData();
});

ipcMain.handle('fs:get-excluded-folders', async (event) => {
  assertTrustedSender(event);
  return loadExcludedFolders();
});

ipcMain.handle('fs:add-excluded-folder', async (event, payload = {}) => {
  assertTrustedSender(event);
  let chosenPath = typeof payload === 'string' ? payload : payload?.folderPath;

  if (!chosenPath) {
    if (!mainWindow) return { added: null, excludedFolders: loadExcludedFolders() };
    const defaultPath = payload?.browseFromDir && !isUncOrInvalidPath(payload.browseFromDir) && fs.existsSync(payload.browseFromDir)
      ? payload.browseFromDir
      : undefined;
    const res = await dialog.showOpenDialog(mainWindow, {
      defaultPath,
      properties: ['openDirectory', 'dontAddToRecent'],
      title: 'Select Subfolder to Protect / Exclude from Sentinel'
    });
    if (res.canceled || !res.filePaths.length) {
      return { added: null, excludedFolders: loadExcludedFolders() };
    }
    chosenPath = res.filePaths[0];
  }

  if (isUncOrInvalidPath(chosenPath) || !fs.existsSync(chosenPath)) {
    throw new Error('Selected folder path is invalid or does not exist.');
  }
  const st = await fsPromises.lstat(chosenPath);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error('Only standard local directories can be added.');
  }

  const resolved = path.resolve(chosenPath);
  const existing = loadExcludedFolders();
  const updated = saveExcludedFolders([...existing, resolved]);
  return { added: resolved, excludedFolders: updated };
});

ipcMain.handle('fs:remove-excluded-folder', async (event, folderPath) => {
  assertTrustedSender(event);
  if (!folderPath || typeof folderPath !== 'string') return loadExcludedFolders();
  const existing = loadExcludedFolders();
  const filtered = existing.filter(p => !isSamePath(p, folderPath));
  return saveExcludedFolders(filtered);
});

const MONTH_RAW_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

// Parses embedded calendar dates from filenames like "Screenshot 2026-11-06.png" or "IMG_20261106_1420.jpg"
function extractDateFromFilename(filename) {
  if (!filename || typeof filename !== 'string') return null;
  const base = path.parse(filename).name;

  // 1. Separated YYYY-MM-DD / YYYY_MM_DD / YYYY.MM.DD
  const sepMatch = base.match(/(?:^|[^0-9])((?:199\d|20\d{2}))[-_.](0[1-9]|1[0-2])[-_.](0[1-9]|[12]\d|3[01])(?:$|[^0-9])/);
  if (sepMatch) {
    const y = Number(sepMatch[1]);
    const m = Number(sepMatch[2]);
    const day = Number(sepMatch[3]);
    const dt = new Date(y, m - 1, day, 12, 0, 0);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === day) {
      return dt.getTime();
    }
  }

  // 2. Compact YYYYMMDD (e.g. IMG_20261106_093000, VID-20261106-WA0001)
  const compactMatch = base.match(/(?:^|[^0-9])((?:199\d|20\d{2}))(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?:$|[^0-9])/);
  if (compactMatch) {
    const y = Number(compactMatch[1]);
    const m = Number(compactMatch[2]);
    const day = Number(compactMatch[3]);
    const dt = new Date(y, m - 1, day, 12, 0, 0);
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === day) {
      return dt.getTime();
    }
  }

  return null;
}

function resolveEffectiveTimestamp(filename, stats, dateSource = 'created') {
  const birthValid = (stats.birthtimeMs && stats.birthtimeMs > 0) ? stats.birthtimeMs : stats.mtimeMs;
  if (dateSource === 'modified') {
    return stats.mtimeMs;
  }
  if (dateSource === 'smart') {
    const parsed = extractDateFromFilename(filename);
    return parsed !== null ? parsed : birthValid;
  }
  // 'created' -> Date Downloaded / Created on this PC
  return birthValid;
}

function computeTargetFolder({ filename, categoryFolder, modifiedMs, strategy = 'category-only' }) {
  const safeCat = sanitizeRelativeSubfolder(categoryFolder) || 'Unsorted';
  const d = new Date(modifiedMs);
  const year = d.getFullYear();
  const monthNum = String(d.getMonth() + 1).padStart(2, '0');
  const monthRaw = MONTH_RAW_NAMES[d.getMonth()] || `${monthNum}`;
  const dayNum = String(d.getDate()).padStart(2, '0');
  const quarter = `Q${Math.floor(d.getMonth() / 3) + 1}`;
  const ymd = `${year}-${monthNum}-${dayNum}`;
  
  // Year included directly in the month or day folder name (no separate year folder)
  const yearMonthFormatted = `${year}-${monthNum} - ${monthRaw}`; // e.g. "2026-11 - November"
  const monthYearFormatted = `${monthRaw} ${year}`; // e.g. "November 2026"
  const yearQuarterFormatted = `${year}-${quarter}`; // e.g. "2026-Q4"

  switch (strategy) {
    case 'category-year-month':
      return path.join(safeCat, yearMonthFormatted);
    case 'category-month-year':
      return path.join(safeCat, monthYearFormatted);
    case 'category-year-quarter':
      return path.join(safeCat, yearQuarterFormatted);
    case 'category-date':
      return path.join(safeCat, `${year}-${monthNum}`);
    case 'category-exact-date':
      return path.join(safeCat, ymd);

    case 'year-month-category':
      return path.join(yearMonthFormatted, safeCat);
    case 'year-quarter-category':
      return path.join(yearQuarterFormatted, safeCat);
    case 'year-month':
      return yearMonthFormatted;
    case 'month-year':
      return monthYearFormatted;
    case 'year-quarter':
      return yearQuarterFormatted;
    case 'exact-date':
      return ymd;

    case 'flatten':
      return '';
    case 'category-only':
    default:
      return safeCat;
  }
}

async function collectFilesRecursive(
  rootDir,
  dir,
  excludedLowerSet,
  protectedOut,
  currentDepth = 0,
  maxDepth = 10,
  preloadedEntries = null,
  resultOut = [],
  metaOut = null
) {
  if (currentDepth > maxDepth) {
    if (metaOut) metaOut.truncatedDirsCount++;
    return resultOut;
  }
  try {
    const entries = preloadedEntries || await fsPromises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue; // Never follow symlinks or NTFS junctions
      const full = path.join(dir, entry.name);
      if (isProtectedSystemPath(full)) continue;

      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === QUARANTINE_DIR_NAME.toLowerCase()) continue;

        const check = await detectProtectedSubfolder(full, excludedLowerSet);
        if (check.protected) {
          protectedOut.push({
            path: full,
            relativePath: path.relative(rootDir, full),
            name: entry.name,
            reason: check.reason || 'Protected Folder',
            autoDetected: !!check.autoDetected
          });
          continue;
        }

        await collectFilesRecursive(
          rootDir,
          full,
          excludedLowerSet,
          protectedOut,
          currentDepth + 1,
          maxDepth,
          check.entries || null,
          resultOut,
          metaOut
        );
      } else if (entry.isFile()) {
        resultOut.push(full);
      }
    }
  } catch {}
  return resultOut;
}

const SCAN_LSTAT_CONCURRENCY = 32;
let activeOrganizeDir = null;

ipcMain.handle('fs:scan-directory', async (event, dirPath, optionsOrRules, legacyDestinationDir) => {
  assertTrustedSender(event);
  if (isUncOrInvalidPath(dirPath) || !fs.existsSync(dirPath)) {
    throw new Error('Directory path does not exist or is invalid.');
  }
  if (isProtectedSystemPath(dirPath)) {
    throw new Error('This system or application folder is protected from modification.');
  }

  const rootStat = await fsPromises.lstat(dirPath);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error('Symbolic links and non-directory paths cannot be scanned.');
  }

  const excludedList = loadExcludedFolders();
  const excludedLowerSet = new Set(excludedList.map(p => p.toLowerCase()));

  // Prevent scanning if the selected root folder itself or any ancestor is user-excluded
  if (isPathExcluded(dirPath, excludedLowerSet)) {
    throw new Error('This folder is currently in your Excluded / Protected Folders list.');
  }

  let rules = null;
  let destinationDir = legacyDestinationDir;
  let includeSubfolders = false;
  let dateStrategy = 'category-only';
  let dateSource = 'created';

  if (Array.isArray(optionsOrRules)) {
    rules = optionsOrRules;
  } else if (optionsOrRules && typeof optionsOrRules === 'object') {
    rules = optionsOrRules.rules;
    destinationDir = optionsOrRules.destinationDir || legacyDestinationDir;
    includeSubfolders = !!optionsOrRules.includeSubfolders;
    dateStrategy = optionsOrRules.dateStrategy || 'category-only';
    dateSource = optionsOrRules.dateSource || 'created';
  }

  if (!Array.isArray(rules) || rules.length === 0) {
    const pData = loadProfilesData();
    const active = pData.profiles.find(p => p.id === pData.activeProfileId) || pData.profiles[0];
    rules = active.rules;
  }

  const baseTarget = destinationDir
    ? await assertValidDestinationDir(destinationDir, excludedLowerSet)
    : path.resolve(dirPath);
  const candidates = [];
  const protectedFolders = [];
  let totalBytes = 0;

  let filePaths = [];
  const scanMeta = { truncatedDirsCount: 0 };
  if (includeSubfolders) {
    filePaths = await collectFilesRecursive(dirPath, dirPath, excludedLowerSet, protectedFolders, 0, 10, null, [], scanMeta);
  } else {
    const entries = await fsPromises.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dirPath, entry.name);
      if (isProtectedSystemPath(full)) continue;
      if (entry.isFile()) {
        filePaths.push(full);
      } else if (entry.isDirectory() && entry.name.toLowerCase() !== QUARANTINE_DIR_NAME.toLowerCase()) {
        // Still inspect top-level subfolders so the UI shows protected project/app folders accurately
        const check = await detectProtectedSubfolder(full, excludedLowerSet);
        if (check.protected) {
          protectedFolders.push({
            path: full,
            relativePath: path.relative(dirPath, full),
            name: entry.name,
            reason: check.reason || 'Protected Folder',
            autoDetected: !!check.autoDetected
          });
        }
      }
    }
  }

  const compiledRules = compileRules(rules);

  // Bounded parallel lstat + NTFS Zone.Identifier origin lookup for 3-5x faster large-folder scans
  const statResults = new Array(filePaths.length).fill(null);
  const sourceResults = new Array(filePaths.length).fill(null);
  let nextStatIdx = 0;
  const statWorkers = Math.min(SCAN_LSTAT_CONCURRENCY, Math.max(1, filePaths.length));
  await Promise.all(
    Array.from({ length: statWorkers }, async () => {
      while (nextStatIdx < filePaths.length) {
        const idx = nextStatIdx++;
        const fp = filePaths[idx];
        try {
          const st = await fsPromises.lstat(fp);
          if (!st.isSymbolicLink() && st.isFile()) {
            statResults[idx] = st;
            sourceResults[idx] = await readDownloadSourceInfo(fp);
          }
        } catch (err) {
          console.warn(`Error reading ${fp}:`, err);
        }
      }
    })
  );

  // Track proposed destinations across the batch so in-batch filename collisions are flagged accurately
  const seenProposedLower = new Set();
  const nowMs = Date.now();

  for (let i = 0; i < filePaths.length; i++) {
    const stats = statResults[i];
    if (!stats) continue;
    const fullPath = filePaths[i];
    const sourceInfo = sourceResults[i];
    try {
      totalBytes += stats.size;
      const filename = path.basename(fullPath);

      const categoryInfo = evaluateFileCategory(filename, compiledRules, sourceInfo);
      const rawEffectiveMs = resolveEffectiveTimestamp(filename, stats, dateSource);
      const effectiveMs = Number.isFinite(rawEffectiveMs) ? rawEffectiveMs : nowMs;
      const rawProposedFolder = computeTargetFolder({
        filename,
        categoryFolder: categoryInfo.targetFolder,
        modifiedMs: effectiveMs,
        strategy: dateStrategy
      });
      const proposedFolder = sanitizeRelativeSubfolder(rawProposedFolder);

      const proposedPath = proposedFolder ? path.join(baseTarget, proposedFolder, filename) : path.join(baseTarget, filename);
      const ageDays = (nowMs - effectiveMs) / (1000 * 60 * 60 * 24);
      const currentSubfolder = path.relative(dirPath, path.dirname(fullPath));
      const isNested = currentSubfolder !== '' && currentSubfolder !== '.';
      const normalizedCurrentSubfolder = isNested ? currentSubfolder.replace(/\\/g, '/') : undefined;
      const alreadyOrganized = isSamePath(fullPath, proposedPath);

      let status = 'loose';
      if (alreadyOrganized) {
        status = 'organized';
      } else if (isNested) {
        status = 'reorganize';
      }

      const d = new Date(effectiveMs);
      const validDate = Number.isNaN(d.getTime()) ? new Date(nowMs) : d;
      const mNum = String(validDate.getMonth() + 1).padStart(2, '0');
      const mRaw = MONTH_RAW_NAMES[validDate.getMonth()] || `${mNum}`;
      const dateGroup = `${validDate.getFullYear()}-${mNum} - ${mRaw}`;
      const birthValid = (stats.birthtimeMs && stats.birthtimeMs > 0) ? stats.birthtimeMs : stats.mtimeMs;

      const proposedLower = path.resolve(proposedPath).toLowerCase();
      const hasCollision = !alreadyOrganized && (seenProposedLower.has(proposedLower) || fs.existsSync(proposedPath));
      seenProposedLower.add(proposedLower);

      candidates.push({
        id: crypto.randomUUID(),
        name: filename,
        originalPath: fullPath,
        sizeBytes: stats.size,
        modifiedIso: safeIsoDate(stats.mtimeMs, nowMs),
        createdIso: safeIsoDate(birthValid, nowMs),
        effectiveDateIso: validDate.toISOString(),
        ageDays: Math.round(ageDays * 10) / 10,
        proposedFolder,
        proposedPath,
        ruleName: categoryInfo.ruleName,
        ruleId: categoryInfo.ruleId,
        selected: !alreadyOrganized,
        collision: hasCollision,
        currentSubfolder: normalizedCurrentSubfolder,
        isNested,
        dateGroup,
        alreadyOrganized,
        status,
        ...(sourceInfo ? { sourceDomain: sourceInfo.sourceDomain, sourceUrl: sourceInfo.sourceUrl } : {})
      });
    } catch (err) {
      console.warn(`Error processing ${fullPath}:`, err);
    }
  }

  return {
    dirPath,
    destinationDir: !isSamePath(baseTarget, dirPath) ? baseTarget : undefined,
    includeSubfolders,
    dateStrategy,
    totalFiles: candidates.length,
    totalBytes,
    candidates,
    protectedFolders,
    truncatedDirsCount: scanMeta.truncatedDirsCount
  };
});

ipcMain.handle('fs:execute-organize', async (event, payload) => {
  assertTrustedSender(event);
  if (activeOrganizeDir !== null) {
    throw new Error('Another organization operation is already in progress. Please wait for it to finish.');
  }
  const { dirPath, destinationDir, candidates, organizeByChronology, dateStrategy, profileName } = payload || {};
  if (!dirPath || isUncOrInvalidPath(dirPath) || !Array.isArray(candidates)) {
    throw new Error('Invalid execute payload');
  }
  if (isProtectedSystemPath(dirPath)) {
    throw new Error('Source directory is protected and cannot be modified.');
  }

  const resolvedSource = path.resolve(dirPath);
  const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
  if (isPathExcluded(resolvedSource, excludedLowerSet)) {
    throw new Error('Source directory is in your Excluded / Protected Folders list.');
  }
  const baseTarget = destinationDir
    ? await assertValidDestinationDir(destinationDir, excludedLowerSet)
    : resolvedSource;

  activeOrganizeDir = resolvedSource;
  try {
    const sessionId = newSessionId();
    const startTimestamp = new Date().toISOString();
    const resolvedDest = !isSamePath(baseTarget, resolvedSource) ? baseTarget : undefined;
    const displayProfile = profileName ? `${profileName} (${dateStrategy || 'Standard'})` : 'Default';

    const records = [];
    let movedCount = 0;
    let errorCount = 0;
    let unflushedCount = 0;
    let lastProgressSent = Date.now();
    const batchContext = { counters: new Map(), createdDirs: new Set() };

    const buildSessionSnapshot = (status, cleanedEmptyCount = 0, completedAtIso = undefined) => ({
      sessionId,
      timestampIso: startTimestamp,
      completedAtIso: completedAtIso || new Date().toISOString(),
      sourceDirectory: resolvedSource,
      destinationDirectory: resolvedDest,
      totalProcessed: candidates.length,
      movedCount,
      errorCount,
      cleanedEmptyCount,
      profileName: displayProfile,
      status,
      records: records.slice()
    });

    for (let i = 0; i < candidates.length; i++) {
      const item = candidates[i];
      if (!item || !item.selected) continue;

      await new Promise(r => setImmediate(r));

      const now = Date.now();
      if (mainWindow && (now - lastProgressSent > 60 || i === candidates.length - 1)) {
        lastProgressSent = now;
        mainWindow.webContents.send('organize:progress', {
          current: i + 1,
          total: candidates.length,
          currentFile: String(item.name || ''),
          percentage: Math.round(((i + 1) / candidates.length) * 100)
        });
      }

      try {
        if (!item.originalPath || isUncOrInvalidPath(item.originalPath)) continue;
        const resolvedSrcFile = path.resolve(item.originalPath);

        // Security check 1: File must strictly reside inside the scanned source directory
        if (!isPathInside(resolvedSource, resolvedSrcFile)) {
          throw new Error('Blocked attempt to move a file outside the selected folder.');
        }
        // Security check 2: Never touch protected system/app files or user-excluded folders
        if (isProtectedSystemPath(resolvedSrcFile)) {
          throw new Error('Protected file skipped.');
        }
        for (const ex of excludedLowerSet) {
          if (resolvedSrcFile.toLowerCase().startsWith(ex + path.sep)) {
            throw new Error('File is inside an excluded protected folder.');
          }
        }
        if (!fs.existsSync(resolvedSrcFile)) continue;

        // Security check 3: Refuse symbolic links / reparse points
        const srcStat = await fsPromises.lstat(resolvedSrcFile);
        if (srcStat.isSymbolicLink() || !srcStat.isFile()) continue;

        const safeFilename = path.basename(resolvedSrcFile);
        const safeSubfolder = sanitizeRelativeSubfolder(item.proposedFolder);

        let targetDir = safeSubfolder ? path.join(baseTarget, safeSubfolder) : baseTarget;
        if (organizeByChronology && !dateStrategy?.includes('year')) {
          const d = new Date(item.modifiedIso);
          const year = d.getUTCFullYear();
          const month = String(d.getUTCMonth() + 1).padStart(2, '0');
          targetDir = path.join(targetDir, `${year}-${month}`);
        }

        const desiredDest = path.join(targetDir, safeFilename);

        // Security check 4: Strictly enforce destination containment within baseTarget
        if (!isPathInside(baseTarget, desiredDest)) {
          throw new Error('Blocked destination path outside target folder.');
        }
        
        // If file is already at destination, no need to move
        if (isSamePath(resolvedSrcFile, desiredDest)) {
          continue;
        }

        const safeDest = await moveFileSafely(resolvedSrcFile, desiredDest, '', batchContext);
        const targetFilename = path.basename(safeDest);

        records.push({
          fileId: item.id || crypto.randomUUID(),
          originalName: safeFilename,
          targetName: targetFilename,
          originalPath: resolvedSrcFile,
          finalPath: safeDest,
          sizeBytes: srcStat.size,
          category: safeSubfolder || 'Root',
          movedAtIso: new Date().toISOString(),
          status: 'SUCCESS'
        });
        movedCount++;
        unflushedCount++;
      } catch (err) {
        console.error(`Error relocating ${item?.name}:`, err);
        errorCount++;
        records.push({
          fileId: item?.id || crypto.randomUUID(),
          originalName: path.basename(String(item?.originalPath || item?.name || 'unknown')),
          originalPath: String(item?.originalPath || ''),
          status: 'FAILED',
          error: err.message
        });
        unflushedCount++;
      }

      if (unflushedCount >= LEDGER_FLUSH_INTERVAL) {
        unflushedCount = 0;
        await upsertLedgerSession(buildSessionSnapshot('IN_PROGRESS'));
      }
    }

    // Auto-clean leftover empty unprotected folders after moving files
    let cleanedEmptyCount = 0;
    if (movedCount > 0) {
      cleanedEmptyCount = await pruneEmptyUnprotectedSubfolders(resolvedSource);
    }

    const sessionData = buildSessionSnapshot(
      errorCount === 0 ? 'COMPLETED' : 'COMPLETED_WITH_WARNINGS',
      cleanedEmptyCount,
      new Date().toISOString()
    );

    await upsertLedgerSession(sessionData);

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }

    return sessionData;
  } finally {
    activeOrganizeDir = null;
  }
});

// Revert entire session (supports retrying remaining files after partial/total failures)
ipcMain.handle('fs:undo-session', async (event, sessionId) => {
  assertTrustedSender(event);
  const initialLedger = await withLedgerLock(async () => loadLedger());
  const initialSession = initialLedger.sessions.find(s => s.sessionId === sessionId);
  if (!initialSession) throw new Error('Session not found in history.');
  if (initialSession.status === 'REVERTED') throw new Error('Session already reverted.');

  const recordsToRevert = initialSession.records
    .filter(r => r.status === 'SUCCESS' && r.finalPath)
    .slice()
    .reverse();

  let restoredCount = 0;
  let failureCount = 0;
  const pendingUpdates = new Map();
  const batchContext = { counters: new Map(), createdDirs: new Set() };

  const flushUndoUpdates = async (finalize = false) => {
    return withLedgerLock(async () => {
      const ledger = loadLedger();
      const session = ledger.sessions.find(s => s.sessionId === sessionId);
      if (!session) return { status: 'REVERTED' };

      if (pendingUpdates.size > 0) {
        for (const rec of session.records) {
          const patch = pendingUpdates.get(rec.fileId);
          if (patch) {
            Object.assign(rec, patch);
          }
        }
        pendingUpdates.clear();
      }

      const remainingSuccess = session.records.filter(r => r.status === 'SUCCESS' && r.finalPath).length;
      const totalReverted = session.records.filter(r => r.status === 'REVERTED').length;

      if (finalize) {
        if (remainingSuccess === 0 && totalReverted > 0) {
          session.status = 'REVERTED';
          session.revertedAtIso = new Date().toISOString();
        } else if (totalReverted > 0) {
          session.status = 'PARTIALLY_REVERTED';
        }
        session.restoredFiles = totalReverted;
      }

      await saveLedgerAsync(ledger);
      return { status: session.status };
    });
  };

  for (const record of recordsToRevert) {
    try {
      if (isProtectedSystemPath(record.finalPath, { allowQuarantine: true }) || isProtectedSystemPath(record.originalPath)) {
        failureCount++;
        pendingUpdates.set(record.fileId, { error: 'Blocked restore involving protected path.' });
        continue;
      }

      if (fs.existsSync(record.finalPath)) {
        const st = await fsPromises.lstat(record.finalPath);
        if (st.isSymbolicLink() || !st.isFile()) {
          failureCount++;
          pendingUpdates.set(record.fileId, { error: 'Blocked restore of symbolic link.' });
          continue;
        }
        const safeDest = await moveFileSafely(record.finalPath, record.originalPath, 'restored', batchContext);
        pendingUpdates.set(record.fileId, { status: 'REVERTED', restoredPath: safeDest, error: undefined });
        restoredCount++;
      } else {
        failureCount++;
        pendingUpdates.set(record.fileId, { error: 'Source file missing at moved destination.' });
      }
    } catch (err) {
      console.error(`Error reverting ${record.finalPath}:`, err);
      failureCount++;
      pendingUpdates.set(record.fileId, { error: err.message });
    }

    if (pendingUpdates.size >= LEDGER_FLUSH_INTERVAL) {
      await flushUndoUpdates(false);
    }
  }

  let cleanedEmptyCount = 0;
  if (restoredCount > 0) {
    if (initialSession.destinationDirectory) {
      cleanedEmptyCount += await pruneEmptyUnprotectedSubfolders(initialSession.destinationDirectory);
    }
    if (initialSession.sourceDirectory) {
      cleanedEmptyCount += await pruneEmptyUnprotectedSubfolders(initialSession.sourceDirectory);
    }
  }

  const finalState = await flushUndoUpdates(true);

  return {
    sessionId,
    restoredCount,
    failureCount,
    cleanedEmptyCount,
    status: finalState.status
  };
});

// Revert a single file
ipcMain.handle('fs:undo-single-file', async (event, payload) => {
  assertTrustedSender(event);
  const { sessionId, fileId } = payload || {};
  const initialLedger = await withLedgerLock(async () => loadLedger());
  const initialSession = initialLedger.sessions.find(s => s.sessionId === sessionId);
  if (!initialSession) throw new Error('Session not found.');

  const record = initialSession.records.find(r => r.fileId === fileId);
  if (!record) throw new Error('File record not found in session.');
  if (record.status === 'REVERTED') throw new Error('File has already been reverted.');
  if (record.status === 'FAILED' || !record.finalPath) {
    throw new Error('Cannot restore a file that failed to move.');
  }

  if (isProtectedSystemPath(record.finalPath, { allowQuarantine: true }) || isProtectedSystemPath(record.originalPath)) {
    throw new Error('Blocked restore involving protected path.');
  }

  if (!fs.existsSync(record.finalPath)) {
    throw new Error('Current file location not found on disk.');
  }

  const st = await fsPromises.lstat(record.finalPath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error('Symbolic links cannot be restored.');
  }

  const movedFromDir = path.dirname(record.finalPath);
  const safeDest = await moveFileSafely(record.finalPath, record.originalPath, 'restored');

  let cleanedEmptyCount = 0;
  const targetRoot = initialSession.destinationDirectory || initialSession.sourceDirectory;
  if (targetRoot) {
    cleanedEmptyCount = await pruneEmptyAncestors(movedFromDir, targetRoot);
  }

  await withLedgerLock(async () => {
    const ledger = loadLedger();
    const session = ledger.sessions.find(s => s.sessionId === sessionId);
    if (!session) return;
    const targetRec = session.records.find(r => r.fileId === fileId);
    if (targetRec) {
      targetRec.status = 'REVERTED';
      targetRec.restoredPath = safeDest;
      delete targetRec.error;
    }

    const remainingSuccess = session.records.filter(r => r.status === 'SUCCESS' && r.finalPath).length;
    const totalReverted = session.records.filter(r => r.status === 'REVERTED').length;
    session.restoredFiles = totalReverted;
    if (remainingSuccess === 0 && totalReverted > 0) {
      session.status = 'REVERTED';
      session.revertedAtIso = new Date().toISOString();
    } else if (totalReverted > 0) {
      session.status = 'PARTIALLY_REVERTED';
    }
    await saveLedgerAsync(ledger);
  });

  return { success: true, restoredPath: safeDest, cleanedEmptyCount };
});

ipcMain.handle('fs:get-audit-ledger', async (event) => {
  assertTrustedSender(event);
  return withLedgerLock(async () => loadLedger());
});

ipcMain.handle('fs:export-audit-ledger', async (event) => {
  assertTrustedSender(event);
  if (!mainWindow || mainWindow.isDestroyed()) {
    return { canceled: true };
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Export SentinelFS Audit Ledger',
    defaultPath: `sentinel_history_${stamp}.json`,
    filters: [{ name: 'JSON Audit Log', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePath) {
    return { canceled: true };
  }
  if (isUncOrInvalidPath(res.filePath) || isProtectedSystemPath(res.filePath)) {
    throw new Error('Cannot export audit log to a protected or invalid path.');
  }
  const ledger = await withLedgerLock(async () => loadLedger());
  await writeJsonAtomicAsync(res.filePath, ledger, { pretty: true });
  return {
    canceled: false,
    filePath: res.filePath,
    sessionsCount: ledger.sessions.length
  };
});

ipcMain.handle('fs:clear-reverted-sessions', async (event) => {
  assertTrustedSender(event);
  return withLedgerLock(async () => {
    const ledger = loadLedger();
    const before = ledger.sessions.length;
    ledger.sessions = ledger.sessions.filter(s => s.status !== 'REVERTED');
    const removedSessions = before - ledger.sessions.length;
    if (removedSessions > 0) {
      await saveLedgerAsync(ledger);
    }
    return {
      removedSessions,
      remainingSessions: ledger.sessions.length
    };
  });
});

let activeDuplicateScanToken = null;

ipcMain.handle('fs:cancel-duplicate-scan', async (event) => {
  assertTrustedSender(event);
  if (activeDuplicateScanToken) {
    activeDuplicateScanToken.cancelled = true;
    return { cancelled: true };
  }
  return { cancelled: false };
});

ipcMain.handle('fs:scan-duplicates', async (event, dirPath) => {
  assertTrustedSender(event);
  if (isUncOrInvalidPath(dirPath) || !fs.existsSync(dirPath)) {
    throw new Error('Directory does not exist or is invalid.');
  }
  if (isProtectedSystemPath(dirPath)) {
    throw new Error('Protected system or application folders cannot be scanned.');
  }

  const rootStat = await fsPromises.lstat(dirPath);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error('Symbolic links and non-directory paths cannot be scanned.');
  }

  const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
  if (isPathExcluded(dirPath, excludedLowerSet)) {
    throw new Error('This folder is currently in your Excluded / Protected Folders list.');
  }

  // Cancel any prior in-flight duplicate scan
  if (activeDuplicateScanToken) {
    activeDuplicateScanToken.cancelled = true;
  }
  const scanToken = { cancelled: false };
  activeDuplicateScanToken = scanToken;

  let lastProgressSent = 0;
  const emitDupProgress = (payload, force = false) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const now = Date.now();
    if (!force && now - lastProgressSent < 80) return;
    lastProgressSent = now;
    mainWindow.webContents.send('duplicates:progress', payload);
  };

  const sizeMap = new Map();
  let filesScanned = 0;
  let truncatedDirsCount = 0;

  async function scanFolderRecursive(currentDir, depth = 0, preloadedEntries = null) {
    if (scanToken.cancelled) return;
    if (depth > DUPLICATE_SCAN_MAX_DEPTH) {
      truncatedDirsCount++;
      return;
    }
    try {
      const entries = preloadedEntries || await fsPromises.readdir(currentDir, { withFileTypes: true });
      for (const entry of entries) {
        if (scanToken.cancelled) return;
        if (entry.isSymbolicLink()) continue;
        const fullPath = path.join(currentDir, entry.name);
        if (isProtectedSystemPath(fullPath)) continue;

        if (entry.isDirectory()) {
          if (entry.name.toLowerCase() === QUARANTINE_DIR_NAME.toLowerCase()) continue;
          // Protect intact apps, games, coding repos, and user-excluded folders from duplicate quarantining
          const check = await detectProtectedSubfolder(fullPath, excludedLowerSet);
          if (check.protected) continue;

          await scanFolderRecursive(fullPath, depth + 1, check.entries || null);
        } else if (entry.isFile()) {
          filesScanned++;
          if (filesScanned % 100 === 0) {
            emitDupProgress({ phase: 'indexing', current: filesScanned, total: 0, percentage: 0, currentFile: entry.name });
            await new Promise(r => setImmediate(r));
          }
          try {
            const stats = await fsPromises.lstat(fullPath);
            if (!stats.isSymbolicLink() && stats.isFile() && stats.size > 0) {
              if (!sizeMap.has(stats.size)) {
                sizeMap.set(stats.size, []);
              }
              sizeMap.get(stats.size).push({
                path: fullPath,
                name: entry.name,
                size: stats.size,
                mtimeMs: Number.isFinite(stats.mtimeMs) ? stats.mtimeMs : Date.now(),
                modifiedIso: safeIsoDate(stats.mtimeMs)
              });
            }
          } catch {}
        }
      }
    } catch {}
  }

  try {
    emitDupProgress({ phase: 'indexing', current: 0, total: 0, percentage: 0, currentFile: 'Scanning folders...' }, true);
    await scanFolderRecursive(dirPath);

    if (scanToken.cancelled) {
      return { scannedRoot: dirPath, duplicateGroupsCount: 0, duplicates: [], cancelled: true, filesScanned, truncatedDirsCount };
    }

    const candidateSizeGroups = [];
    let partialTotal = 0;
    for (const [, files] of sizeMap.entries()) {
      if (files.length > 1) {
        candidateSizeGroups.push(files);
        partialTotal += files.length;
      }
    }

    // Phase 1: Fast partial hash (first 64KB + last 64KB) with bounded concurrency
    let partialDone = 0;
    emitDupProgress({ phase: 'partial', current: 0, total: partialTotal, percentage: 0, currentFile: 'Pre-filtering candidates...' }, true);
    const partialGroups = await regroup(
      candidateSizeGroups,
      async (file) => getPartialFileHash(file.path, file.size),
      {
        concurrency: 6,
        scanToken,
        onEach: (file) => {
          partialDone++;
          emitDupProgress({
            phase: 'partial',
            current: partialDone,
            total: partialTotal,
            percentage: partialTotal > 0 ? Math.round((partialDone / partialTotal) * 50) : 50,
            currentFile: file.name
          });
        }
      }
    );

    if (scanToken.cancelled) {
      return { scannedRoot: dirPath, duplicateGroupsCount: 0, duplicates: [], cancelled: true, filesScanned, truncatedDirsCount };
    }

    // Phase 2: Full SHA-256 on surviving candidates. Guarantees 100% bit-for-bit exact identity.
    const fullCandidates = partialGroups.map(g => g.files);
    const fullTotal = fullCandidates.reduce((acc, grp) => acc + grp.length, 0);
    let fullDone = 0;
    emitDupProgress({ phase: 'full', current: 0, total: fullTotal, percentage: 50, currentFile: 'Verifying SHA-256...' }, true);
    const fullHashGroups = await regroup(
      fullCandidates,
      async (file) => getFullFileHash(file.path, scanToken),
      {
        concurrency: 3,
        scanToken,
        onEach: (file) => {
          fullDone++;
          emitDupProgress({
            phase: 'full',
            current: fullDone,
            total: fullTotal,
            percentage: fullTotal > 0 ? 50 + Math.round((fullDone / fullTotal) * 50) : 100,
            currentFile: file.name
          });
        }
      }
    );

    if (scanToken.cancelled) {
      return { scannedRoot: dirPath, duplicateGroupsCount: 0, duplicates: [], cancelled: true, filesScanned, truncatedDirsCount };
    }

    const duplicates = fullHashGroups.map(g => ({
      hash: g.key,
      size: g.files[0].size,
      files: g.files
    }));

    return {
      scannedRoot: dirPath,
      duplicateGroupsCount: duplicates.length,
      duplicates,
      cancelled: false,
      filesScanned,
      truncatedDirsCount
    };
  } finally {
    if (activeDuplicateScanToken === scanToken) {
      activeDuplicateScanToken = null;
    }
  }
});

ipcMain.handle('fs:resolve-duplicates', async (event, payload) => {
  assertTrustedSender(event);
  const { filesToQuarantine, targetDir } = payload || {};
  if (!targetDir || isUncOrInvalidPath(targetDir) || isProtectedSystemPath(targetDir) || !Array.isArray(filesToQuarantine) || filesToQuarantine.length === 0) {
    throw new Error('Invalid quarantine request');
  }

  const resolvedTargetDir = path.resolve(targetDir);
  const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
  if (isPathExcluded(resolvedTargetDir, excludedLowerSet)) {
    throw new Error('Target directory is in your Excluded / Protected Folders list.');
  }
  const quarantineDir = path.join(resolvedTargetDir, QUARANTINE_DIR_NAME);
  await fsPromises.mkdir(quarantineDir, { recursive: true });

  const sessionId = newSessionId();
  const startTimestamp = new Date().toISOString();
  const records = [];
  const results = [];
  let movedCount = 0;
  let errorCount = 0;
  let unflushedCount = 0;
  const batchContext = { counters: new Map(), createdDirs: new Set([quarantineDir.toLowerCase()]) };

  const buildQuarantineSnapshot = (status) => ({
    sessionId,
    timestampIso: startTimestamp,
    completedAtIso: new Date().toISOString(),
    sourceDirectory: resolvedTargetDir,
    totalProcessed: filesToQuarantine.length,
    movedCount,
    errorCount,
    profileName: 'Duplicate Quarantine',
    status,
    records: records.slice()
  });

  for (const filePath of filesToQuarantine) {
    try {
      if (!filePath || isUncOrInvalidPath(filePath)) continue;
      const resolvedFile = path.resolve(filePath);

      if (!isPathInside(resolvedTargetDir, resolvedFile) || isProtectedSystemPath(resolvedFile) || isPathExcluded(resolvedFile, excludedLowerSet)) {
        results.push({ path: filePath, status: 'SKIPPED', error: 'Protected or out-of-scope file skipped' });
        continue;
      }

      if (!fs.existsSync(resolvedFile)) {
        results.push({ path: filePath, status: 'SKIPPED', error: 'File no longer exists' });
        continue;
      }

      const stats = await fsPromises.lstat(resolvedFile);
      if (stats.isSymbolicLink() || !stats.isFile()) {
        results.push({ path: filePath, status: 'SKIPPED', error: 'Symbolic links skipped' });
        continue;
      }

      const fileId = crypto.randomUUID();
      const filename = path.basename(resolvedFile);
      const desiredDest = path.join(quarantineDir, filename);

      const safeDest = await moveFileSafely(resolvedFile, desiredDest, 'quarantine', batchContext);
      const finalName = path.basename(safeDest);

      const record = {
        fileId,
        originalName: filename,
        targetName: finalName,
        originalPath: resolvedFile,
        finalPath: safeDest,
        sizeBytes: stats.size,
        category: QUARANTINE_DIR_NAME,
        movedAtIso: new Date().toISOString(),
        status: 'SUCCESS'
      };

      records.push(record);
      results.push({ path: resolvedFile, status: 'QUARANTINED', dest: safeDest });
      movedCount++;
      unflushedCount++;
    } catch (err) {
      console.error(`Error quarantining ${filePath}:`, err);
      errorCount++;
      records.push({
        fileId: crypto.randomUUID(),
        originalName: path.basename(String(filePath || 'unknown')),
        originalPath: String(filePath || ''),
        status: 'FAILED',
        error: err.message
      });
      results.push({ path: filePath, status: 'ERROR', error: err.message });
      unflushedCount++;
    }

    if (unflushedCount >= LEDGER_FLUSH_INTERVAL) {
      unflushedCount = 0;
      await upsertLedgerSession(buildQuarantineSnapshot('IN_PROGRESS'));
    }
  }

  if (records.length > 0) {
    await upsertLedgerSession(
      buildQuarantineSnapshot(errorCount === 0 ? 'COMPLETED' : 'COMPLETED_WITH_WARNINGS')
    );
  }

  return { quarantineDir, results, sessionId };
});

ipcMain.handle('shell:open-path', async (event, targetPath) => {
  assertTrustedSender(event);
  if (isUncOrInvalidPath(targetPath)) return false;
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) return false;
  try {
    const st = await fsPromises.lstat(resolved);
    if (!st.isSymbolicLink() && st.isDirectory()) {
      // Safe: verified local directory opens directly inside File Explorer (never executes files)
      const errMsg = await shell.openPath(resolved);
      return !errMsg;
    }
    // Files and symlinks are strictly revealed in their parent folder, never executed
    shell.showItemInFolder(resolved);
    return true;
  } catch {
    return false;
  }
});

// ============================================================================
// Per-Folder Recipes & App Settings Persistence
// ============================================================================

function loadAppSettings() {
  try {
    const file = getSettingsFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
      return {
        minimizeToTray: parsed?.minimizeToTray !== false
      };
    }
  } catch (err) {
    console.warn('Error reading app settings:', err);
  }
  return { minimizeToTray: true };
}

function saveAppSettings(partial) {
  const current = loadAppSettings();
  const next = {
    minimizeToTray: typeof partial?.minimizeToTray === 'boolean' ? partial.minimizeToTray : current.minimizeToTray
  };
  writeJsonAtomic(getSettingsFile(), next);
  return next;
}

function loadRecipes() {
  try {
    const file = getRecipesFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (Array.isArray(parsed)) {
        return parsed.filter(r => r && typeof r.dirPath === 'string' && !isUncOrInvalidPath(r.dirPath));
      }
    }
  } catch (err) {
    console.warn('Error reading folder recipes:', err);
  }
  return [];
}

function saveRecipes(recipes) {
  writeJsonAtomic(getRecipesFile(), recipes);
  return recipes;
}

ipcMain.handle('settings:get', async (event) => {
  assertTrustedSender(event);
  return loadAppSettings();
});

ipcMain.handle('settings:save', async (event, settings) => {
  assertTrustedSender(event);
  return saveAppSettings(settings || {});
});

ipcMain.handle('recipes:get', async (event) => {
  assertTrustedSender(event);
  return loadRecipes();
});

ipcMain.handle('recipes:save', async (event, recipe) => {
  assertTrustedSender(event);
  if (!recipe || isUncOrInvalidPath(recipe.dirPath)) {
    throw new Error('Invalid folder path for recipe.');
  }
  const resolvedDir = path.resolve(recipe.dirPath);
  if (isProtectedSystemPath(resolvedDir)) {
    throw new Error('Protected system folders cannot store recipes.');
  }
  const resolvedDest = recipe.destinationDir && !isUncOrInvalidPath(recipe.destinationDir)
    ? path.resolve(recipe.destinationDir)
    : '';
  const normalized = {
    dirPath: resolvedDir,
    profileId: String(recipe.profileId || 'general'),
    dateStrategy: String(recipe.dateStrategy || 'category-year-month'),
    dateSource: String(recipe.dateSource || 'created'),
    includeSubfolders: recipe.includeSubfolders !== false,
    destinationDir: resolvedDest,
    autoWatch: !!recipe.autoWatch,
    updatedAt: new Date().toISOString()
  };
  const existing = loadRecipes().filter(r => r.dirPath.toLowerCase() !== resolvedDir.toLowerCase());
  const next = [normalized, ...existing];
  return saveRecipes(next);
});

ipcMain.handle('recipes:delete', async (event, dirPath) => {
  assertTrustedSender(event);
  if (!dirPath || isUncOrInvalidPath(dirPath)) return loadRecipes();
  const targetLower = path.resolve(dirPath).toLowerCase();
  const next = loadRecipes().filter(r => r.dirPath.toLowerCase() !== targetLower);
  return saveRecipes(next);
});

// ============================================================================
// Autonomous Multi-Folder Live Sentinel Watcher & Tray Notifications
// ============================================================================

const activeWatchers = new Map();
const pendingNotifications = new Map(); // dirKey -> { folderName, count, timer }

const IGNORED_WATCH_EXTENSIONS = new Set([
  '.tmp', '.crdownload', '.part', '.download', '.swp', '.lock', '.partial', '.aria2'
]);

function broadcastSentinelEvent(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('sentinel:event', payload);
  }
  updateTrayMenu();
}

function getSentinelStatusSnapshot() {
  const watchedFolders = [];
  let totalProcessed = 0;
  let latestEventTime = undefined;

  for (const entry of activeWatchers.values()) {
    totalProcessed += entry.filesProcessed;
    if (entry.lastEventTime && (!latestEventTime || entry.lastEventTime > latestEventTime)) {
      latestEventTime = entry.lastEventTime;
    }
    watchedFolders.push({
      dirPath: entry.dirPath,
      destinationDir: entry.destinationDir,
      profileId: entry.profileId,
      profileName: entry.profileName,
      dateStrategy: entry.dateStrategy,
      dateSource: entry.dateSource,
      filesProcessed: entry.filesProcessed,
      lastEventTime: entry.lastEventTime
    });
  }

  const first = watchedFolders[0] || null;
  return {
    isWatching: watchedFolders.length > 0,
    watchedDir: first ? first.dirPath : null,
    destinationDir: first ? first.destinationDir : null,
    filesProcessed: totalProcessed,
    lastEventTime: latestEventTime,
    watchedFolders,
    minimizeToTray: loadAppSettings().minimizeToTray
  };
}

function queueTrayNotification(dirPath, filename) {
  if (!Notification.isSupported()) return;
  const windowHidden = !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || mainWindow.isMinimized();
  if (!windowHidden) return;

  const key = path.resolve(dirPath).toLowerCase();
  const folderName = path.basename(dirPath) || dirPath;
  const prev = pendingNotifications.get(key);
  if (prev) {
    clearTimeout(prev.timer);
    prev.count += 1;
    prev.lastFile = filename;
  }
  const bucket = prev || { folderName, count: 1, lastFile: filename, timer: null };
  bucket.timer = setTimeout(() => {
    pendingNotifications.delete(key);
    try {
      const body = bucket.count === 1
        ? `Moved "${bucket.lastFile}" in ${bucket.folderName}. Click to view or undo.`
        : `Organized ${bucket.count} files in ${bucket.folderName}. Click to view or undo.`;
      const notif = new Notification({ title: 'SentinelFS Auto-Watch', body });
      notif.on('click', () => showMainWindow('ledger'));
      notif.show();
    } catch {}
  }, 1800);
  pendingNotifications.set(key, bucket);
}

// Waits until a file's size & mtime stabilize across two consecutive checks and it can be opened,
// preventing partial moves of active downloads while still allowing legitimate 0-byte files.
async function checkFileReady(filePath, maxTries = 6, delayMs = 800) {
  let prevSize = -1;
  let prevMtime = -1;
  for (let i = 0; i < maxTries; i++) {
    try {
      if (!fs.existsSync(filePath)) return false;
      const stats = await fsPromises.lstat(filePath);
      if (stats.isSymbolicLink() || !stats.isFile()) return false;

      if (prevSize === stats.size && prevMtime === stats.mtimeMs) {
        const handle = await fsPromises.open(filePath, 'r');
        await handle.close();
        return true;
      }

      prevSize = stats.size;
      prevMtime = stats.mtimeMs;
      await new Promise(r => setTimeout(r, delayMs));
    } catch {
      prevSize = -1;
      prevMtime = -1;
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
  return false;
}

function stopSentinelWatcherForDir(dirPath) {
  if (!dirPath) return;
  const key = path.resolve(dirPath).toLowerCase();
  const entry = activeWatchers.get(key);
  if (!entry) return;
  try { entry.watcher.close(); } catch {}
  for (const timer of entry.timers.values()) {
    clearTimeout(timer);
  }
  entry.timers.clear();
  activeWatchers.delete(key);
  updateTrayMenu();
}

function stopAllSentinelWatchers() {
  for (const entry of activeWatchers.values()) {
    try { entry.watcher.close(); } catch {}
    for (const timer of entry.timers.values()) {
      clearTimeout(timer);
    }
    entry.timers.clear();
  }
  activeWatchers.clear();
  for (const bucket of pendingNotifications.values()) {
    clearTimeout(bucket.timer);
  }
  pendingNotifications.clear();
  updateTrayMenu();
}

app.on('before-quit', () => {
  isQuitting = true;
  stopAllSentinelWatchers();
  if (appTray) {
    try { appTray.destroy(); } catch {}
    appTray = null;
  }
});

async function processIncomingFile(watcherKey, rawFilename) {
  const entry = activeWatchers.get(watcherKey);
  if (!entry) return;
  if (activeOrganizeDir && (isSamePath(activeOrganizeDir, entry.dirPath) || isPathInside(activeOrganizeDir, entry.dirPath))) {
    return;
  }
  const filename = path.basename(String(rawFilename || ''));
  if (!filename) return;

  const watchedDir = entry.dirPath;
  const fullPath = path.join(watchedDir, filename);

  if (!fs.existsSync(fullPath)) return;
  if (isProtectedSystemPath(fullPath)) return;

  try {
    const stats = await fsPromises.lstat(fullPath);
    if (stats.isSymbolicLink() || !stats.isFile()) return;

    const ext = path.extname(filename).toLowerCase();
    if (IGNORED_WATCH_EXTENSIONS.has(ext) || filename.startsWith('~$') || filename.startsWith('.')) {
      return;
    }

    const isReady = await checkFileReady(fullPath, 6, 800);
    if (!isReady || !fs.existsSync(fullPath)) return;
    if (!activeWatchers.has(watcherKey)) return;

    // Re-stat after stability wait so size, timestamps, and Zone.Identifier reflect the finished download
    const finalStats = await fsPromises.lstat(fullPath);
    if (finalStats.isSymbolicLink() || !finalStats.isFile()) return;

    const pData = loadProfilesData();
    const targetProfile =
      pData.profiles.find(p => p.id === entry.profileId) ||
      pData.profiles.find(p => p.id === pData.activeProfileId) ||
      pData.profiles[0];
    entry.profileName = targetProfile.name;

    const sourceInfo = await readDownloadSourceInfo(fullPath);
    const categoryInfo = evaluateFileCategory(filename, targetProfile.rules, sourceInfo);

    let baseTarget = watchedDir;
    if (entry.destinationDir) {
      const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
      baseTarget = await assertValidDestinationDir(entry.destinationDir, excludedLowerSet);
    }

    const effectiveMs = resolveEffectiveTimestamp(filename, finalStats, entry.dateSource || 'created');
    const rawProposed = computeTargetFolder({
      filename,
      categoryFolder: categoryInfo.targetFolder,
      modifiedMs: effectiveMs,
      strategy: entry.dateStrategy || (entry.organizeByChronology ? 'category-date' : 'category-only')
    });
    const proposedFolder = sanitizeRelativeSubfolder(rawProposed);

    const targetDir = proposedFolder ? path.join(baseTarget, proposedFolder) : baseTarget;
    const desiredDest = path.join(targetDir, filename);

    if (!isPathInside(baseTarget, desiredDest)) return;
    if (isSamePath(fullPath, desiredDest)) return;

    const safeDest = await moveFileSafely(fullPath, desiredDest);
    const targetFilename = path.basename(safeDest);

    const sessionId = newSessionId();
    const record = {
      fileId: crypto.randomUUID(),
      originalName: filename,
      targetName: targetFilename,
      originalPath: fullPath,
      finalPath: safeDest,
      sizeBytes: finalStats.size,
      category: proposedFolder || categoryInfo.targetFolder,
      movedAtIso: new Date().toISOString(),
      status: 'SUCCESS'
    };

    const sessionData = {
      sessionId,
      timestampIso: new Date().toISOString(),
      completedAtIso: new Date().toISOString(),
      sourceDirectory: watchedDir,
      destinationDirectory: !isSamePath(baseTarget, watchedDir) ? baseTarget : undefined,
      totalProcessed: 1,
      movedCount: 1,
      errorCount: 0,
      profileName: `Auto-Watch (${targetProfile.name})`,
      status: 'COMPLETED',
      records: [record]
    };

    await upsertLedgerSession(sessionData);

    entry.filesProcessed++;
    entry.lastEventTime = new Date().toISOString();

    queueTrayNotification(watchedDir, filename);
    broadcastSentinelEvent({
      type: 'ORGANIZED',
      watchedDir,
      file: filename,
      sourcePath: fullPath,
      targetPath: safeDest,
      category: proposedFolder || categoryInfo.targetFolder,
      timestamp: entry.lastEventTime
    });
  } catch (err) {
    console.error('Sentinel auto-move error for', filename, err);
    broadcastSentinelEvent({
      type: 'ERROR',
      watchedDir,
      file: filename,
      message: err.message,
      timestamp: new Date().toISOString()
    });
  }
}

async function startWatcherForDir(dirPath, options = {}) {
  if (isUncOrInvalidPath(dirPath) || !fs.existsSync(dirPath)) {
    throw new Error('Directory to watch does not exist');
  }
  if (isProtectedSystemPath(dirPath)) {
    throw new Error('Protected system folders cannot be monitored.');
  }
  const watchStat = await fsPromises.lstat(dirPath);
  if (watchStat.isSymbolicLink() || !watchStat.isDirectory()) {
    throw new Error('Symbolic links and non-directory paths cannot be monitored.');
  }
  const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
  if (isPathExcluded(dirPath, excludedLowerSet)) {
    throw new Error('This folder is currently in your Excluded / Protected Folders list.');
  }
  const validatedDest = options?.destinationDir
    ? await assertValidDestinationDir(options.destinationDir, excludedLowerSet)
    : null;

  const resolvedDir = path.resolve(dirPath);
  const key = resolvedDir.toLowerCase();

  // Replace existing watcher on the same folder cleanly without disturbing other watched folders
  stopSentinelWatcherForDir(resolvedDir);

  const pData = loadProfilesData();
  const profileId = options.profileId || pData.activeProfileId || 'general';
  const matchedProfile = pData.profiles.find(p => p.id === profileId) || pData.profiles[0];

  const entry = {
    dirPath: resolvedDir,
    destinationDir: validatedDest,
    profileId: matchedProfile.id,
    profileName: matchedProfile.name,
    dateStrategy: options.dateStrategy || (options.organizeByChronology ? 'category-date' : 'category-year-month'),
    dateSource: options.dateSource || 'created',
    organizeByChronology: !!options.organizeByChronology,
    filesProcessed: 0,
    lastEventTime: new Date().toISOString(),
    timers: new Map(),
    watcher: null
  };

  entry.watcher = fs.watch(resolvedDir, { recursive: false }, (_eventType, filename) => {
    if (!filename) return;
    if (activeOrganizeDir && (isSamePath(activeOrganizeDir, resolvedDir) || isPathInside(activeOrganizeDir, resolvedDir))) {
      return;
    }
    if (filename.includes(path.sep) || filename.includes('/')) return;

    if (entry.timers.has(filename)) {
      clearTimeout(entry.timers.get(filename));
    }

    const timer = setTimeout(() => {
      entry.timers.delete(filename);
      processIncomingFile(key, filename);
    }, 1500);

    entry.timers.set(filename, timer);
  });

  entry.watcher.on('error', (err) => {
    console.error('Sentinel watcher error:', err);
    stopSentinelWatcherForDir(resolvedDir);
    broadcastSentinelEvent({
      type: 'ERROR',
      watchedDir: resolvedDir,
      file: path.basename(resolvedDir) || 'Auto-Watch',
      message: `Folder monitoring stopped: ${err.message}`,
      timestamp: new Date().toISOString()
    });
  });

  activeWatchers.set(key, entry);
  ensureAppTray();
  broadcastSentinelEvent({
    type: 'STARTED',
    watchedDir: resolvedDir,
    sourcePath: resolvedDir,
    timestamp: new Date().toISOString()
  });

  return entry;
}

async function restoreAutoWatchRecipes() {
  const recipes = loadRecipes();
  for (const r of recipes) {
    if (!r.autoWatch) continue;
    try {
      await startWatcherForDir(r.dirPath, {
        destinationDir: r.destinationDir || undefined,
        profileId: r.profileId,
        dateStrategy: r.dateStrategy,
        dateSource: r.dateSource
      });
    } catch (err) {
      console.warn(`Skipped auto-watch restore for ${r.dirPath}:`, err.message);
    }
  }
}

ipcMain.handle('sentinel:start-watch', async (event, dirPath, options = {}) => {
  assertTrustedSender(event);
  const entry = await startWatcherForDir(dirPath, options);
  // If a recipe exists for this folder, keep its autoWatch flag in sync
  const recipes = loadRecipes();
  const idx = recipes.findIndex(r => r.dirPath.toLowerCase() === entry.dirPath.toLowerCase());
  if (idx >= 0 && !recipes[idx].autoWatch) {
    recipes[idx] = { ...recipes[idx], autoWatch: true, updatedAt: new Date().toISOString() };
    saveRecipes(recipes);
  }
  const snap = getSentinelStatusSnapshot();
  return { success: true, watchedDir: entry.dirPath, watchedFolders: snap.watchedFolders };
});

ipcMain.handle('sentinel:stop-watch', async (event, dirPath = null) => {
  assertTrustedSender(event);
  if (dirPath && !isUncOrInvalidPath(dirPath)) {
    const resolved = path.resolve(dirPath);
    stopSentinelWatcherForDir(resolved);
    const recipes = loadRecipes();
    const idx = recipes.findIndex(r => r.dirPath.toLowerCase() === resolved.toLowerCase());
    if (idx >= 0 && recipes[idx].autoWatch) {
      recipes[idx] = { ...recipes[idx], autoWatch: false, updatedAt: new Date().toISOString() };
      saveRecipes(recipes);
    }
    broadcastSentinelEvent({
      type: 'STOPPED',
      watchedDir: resolved,
      timestamp: new Date().toISOString()
    });
  } else {
    stopAllSentinelWatchers();
    const recipes = loadRecipes();
    let changed = false;
    for (let i = 0; i < recipes.length; i++) {
      if (recipes[i].autoWatch) {
        recipes[i] = { ...recipes[i], autoWatch: false, updatedAt: new Date().toISOString() };
        changed = true;
      }
    }
    if (changed) saveRecipes(recipes);
    broadcastSentinelEvent({
      type: 'STOPPED',
      timestamp: new Date().toISOString()
    });
  }
  const snap = getSentinelStatusSnapshot();
  return { success: true, watchedFolders: snap.watchedFolders };
});

ipcMain.handle('sentinel:get-status', async (event) => {
  assertTrustedSender(event);
  return getSentinelStatusSnapshot();
});

// ============================================================================
// Downloads Dead-Weight Sweeper (Already-Extracted Archives & Stale Installers)
// ============================================================================

const ARCHIVE_COMPOUND_EXTS = ['.tar.gz', '.tar.bz2', '.tar.xz', '.tar.zst'];
const ARCHIVE_SINGLE_EXTS = new Set(['.zip', '.rar', '.7z', '.tar', '.tgz', '.gz', '.bz2', '.xz']);
const INSTALLER_EXTS = new Set(['.exe', '.msi', '.msix', '.appx', '.dmg', '.pkg', '.deb', '.appimage']);
const PORTABLE_APP_COMPANION_EXTS = new Set(['.dll', '.pak', '.asar', '.pyd', '.winmd']);

function getArchiveStem(filename) {
  const lower = filename.toLowerCase();
  for (const ext of ARCHIVE_COMPOUND_EXTS) {
    if (lower.endsWith(ext) && filename.length > ext.length) {
      return filename.slice(0, -ext.length);
    }
  }
  const ext = path.extname(lower);
  if (ARCHIVE_SINGLE_EXTS.has(ext) && filename.length > ext.length) {
    return filename.slice(0, -ext.length);
  }
  return null;
}

ipcMain.handle('fs:scan-clutter', async (event, dirPath, options = {}) => {
  assertTrustedSender(event);
  if (isUncOrInvalidPath(dirPath) || !fs.existsSync(dirPath)) {
    throw new Error('Directory path does not exist or is invalid.');
  }
  if (isProtectedSystemPath(dirPath)) {
    throw new Error('This system or application folder is protected.');
  }
  const rootStat = await fsPromises.lstat(dirPath);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error('Symbolic links and non-directory paths cannot be scanned.');
  }

  const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
  if (isPathExcluded(dirPath, excludedLowerSet)) {
    throw new Error('This folder is currently in your Excluded / Protected Folders list.');
  }

  const minInstallerAgeDays = Number.isFinite(Number(options?.minInstallerAgeDays))
    ? Math.max(0, Number(options.minInstallerAgeDays))
    : 30;
  const resolvedRoot = path.resolve(dirPath);
  const items = [];
  const dirEntryCountCache = new Map();
  const scanMeta = { truncatedDirsCount: 0 };
  const nowMs = Date.now();
  const MAX_DEPTH = 8;

  async function countRealItems(folderPath) {
    const key = folderPath.toLowerCase();
    if (dirEntryCountCache.has(key)) return dirEntryCountCache.get(key);
    try {
      const subEntries = await fsPromises.readdir(folderPath, { withFileTypes: true });
      const count = subEntries.filter(e => !e.name.startsWith('.') && e.name.toLowerCase() !== 'desktop.ini' && e.name.toLowerCase() !== 'thumbs.db').length;
      dirEntryCountCache.set(key, count);
      return count;
    } catch {
      dirEntryCountCache.set(key, 0);
      return 0;
    }
  }

  const stack = [{ currDir: resolvedRoot, depth: 0 }];
  while (stack.length > 0) {
    const { currDir, depth } = stack.pop();
    let entries;
    try {
      entries = await fsPromises.readdir(currDir, { withFileTypes: true });
    } catch {
      continue;
    }

    const siblingDirMap = new Map();
    let hasPortableAppCompanions = false;
    let hasResources = false;
    let hasLocales = false;

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const lower = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        if (lower === QUARANTINE_DIR_NAME.toLowerCase() || lower === CLEANUP_QUARANTINE_DIR_NAME.toLowerCase()) continue;
        siblingDirMap.set(lower, entry.name);
        if (lower === 'resources') hasResources = true;
        if (lower === 'locales') hasLocales = true;
      } else if (entry.isFile()) {
        const ext = path.extname(lower);
        if (PORTABLE_APP_COMPANION_EXTS.has(ext) || lower === 'unins000.dat') {
          hasPortableAppCompanions = true;
        }
      }
    }

    const isPortableAppDir = hasPortableAppCompanions || (hasResources && hasLocales);

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(currDir, entry.name);
      if (isProtectedSystemPath(fullPath)) continue;

      if (entry.isDirectory()) {
        const lower = entry.name.toLowerCase();
        if (lower === QUARANTINE_DIR_NAME.toLowerCase() || lower === CLEANUP_QUARANTINE_DIR_NAME.toLowerCase()) continue;
        if (depth >= MAX_DEPTH) {
          scanMeta.truncatedDirsCount++;
          continue;
        }
        const prot = await detectProtectedSubfolder(fullPath, excludedLowerSet);
        if (prot.protected) continue;
        stack.push({ currDir: fullPath, depth: depth + 1 });
        continue;
      }

      if (!entry.isFile()) continue;

      const archiveStem = getArchiveStem(entry.name);
      const ext = path.extname(entry.name).toLowerCase();
      const isInstaller = INSTALLER_EXTS.has(ext) && !isPortableAppDir;

      if (!archiveStem && !isInstaller) continue;

      let stats;
      try {
        stats = await fsPromises.lstat(fullPath);
        if (stats.isSymbolicLink() || !stats.isFile()) continue;
      } catch {
        continue;
      }

      const birthValid = (stats.birthtimeMs && stats.birthtimeMs > 0) ? stats.birthtimeMs : stats.mtimeMs;
      const freshestMs = Math.max(birthValid, stats.mtimeMs || 0);
      const ageDays = Math.max(0, Math.floor((nowMs - freshestMs) / (1000 * 60 * 60 * 24)));

      if (archiveStem) {
        // Match exact stem or stem without trailing duplicate copy suffix like " (1)"
        const normalizedStem = archiveStem.trim().toLowerCase();
        const strippedStem = normalizedStem.replace(/\s*\(\d+\)$/, '').trim();
        const matchedFolderName =
          siblingDirMap.get(normalizedStem) ||
          (strippedStem && strippedStem !== normalizedStem ? siblingDirMap.get(strippedStem) : undefined);

        if (matchedFolderName) {
          const matchedPath = path.join(currDir, matchedFolderName);
          const itemCount = await countRealItems(matchedPath);
          if (itemCount > 0) {
            items.push({
              id: crypto.randomUUID(),
              kind: 'extracted-archive',
              name: entry.name,
              path: fullPath,
              sizeBytes: stats.size,
              modifiedIso: safeIsoDate(stats.mtimeMs, nowMs),
              ageDays,
              reason: `Extracted folder "${matchedFolderName}\\" already exists (${itemCount} ${itemCount === 1 ? 'item' : 'items'})`,
              matchedFolderName,
              matchedFolderItems: itemCount
            });
          }
        }
      } else if (isInstaller && ageDays >= minInstallerAgeDays) {
        items.push({
          id: crypto.randomUUID(),
          kind: 'stale-installer',
          name: entry.name,
          path: fullPath,
          sizeBytes: stats.size,
          modifiedIso: safeIsoDate(stats.mtimeMs, nowMs),
          ageDays,
          reason: ageDays === 0 ? 'Installer downloaded today' : `Unused installer · ${ageDays} ${ageDays === 1 ? 'day' : 'days'} old`
        });
      }
    }
  }

  items.sort((a, b) => b.sizeBytes - a.sizeBytes);

  let totalReclaimableBytes = 0;
  let extractedArchiveCount = 0;
  let staleInstallerCount = 0;
  for (const item of items) {
    totalReclaimableBytes += item.sizeBytes;
    if (item.kind === 'extracted-archive') extractedArchiveCount++;
    else staleInstallerCount++;
  }

  return {
    scannedRoot: resolvedRoot,
    minInstallerAgeDays,
    items,
    totalReclaimableBytes,
    extractedArchiveCount,
    staleInstallerCount,
    truncatedDirsCount: scanMeta.truncatedDirsCount
  };
});

ipcMain.handle('fs:quarantine-clutter', async (event, payload) => {
  assertTrustedSender(event);
  const { filesToQuarantine, targetDir } = payload || {};
  if (!targetDir || isUncOrInvalidPath(targetDir) || isProtectedSystemPath(targetDir) || !Array.isArray(filesToQuarantine) || filesToQuarantine.length === 0) {
    throw new Error('Invalid cleanup quarantine request');
  }

  const resolvedTargetDir = path.resolve(targetDir);
  const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
  if (isPathExcluded(resolvedTargetDir, excludedLowerSet)) {
    throw new Error('Target directory is in your Excluded / Protected Folders list.');
  }
  const quarantineDir = path.join(resolvedTargetDir, CLEANUP_QUARANTINE_DIR_NAME);
  await fsPromises.mkdir(quarantineDir, { recursive: true });

  const sessionId = newSessionId();
  const startTimestamp = new Date().toISOString();
  const records = [];
  const results = [];
  let movedCount = 0;
  let errorCount = 0;
  let unflushedCount = 0;
  const batchContext = { counters: new Map(), createdDirs: new Set([quarantineDir.toLowerCase()]) };

  const buildSnapshot = (status) => ({
    sessionId,
    timestampIso: startTimestamp,
    completedAtIso: new Date().toISOString(),
    sourceDirectory: resolvedTargetDir,
    totalProcessed: filesToQuarantine.length,
    movedCount,
    errorCount,
    profileName: 'Clutter Sweeper Quarantine',
    status,
    records: records.slice()
  });

  for (const filePath of filesToQuarantine) {
    try {
      if (!filePath || isUncOrInvalidPath(filePath)) continue;
      const resolvedFile = path.resolve(filePath);
      if (!isPathInside(resolvedTargetDir, resolvedFile) || isProtectedSystemPath(resolvedFile) || isPathExcluded(resolvedFile, excludedLowerSet)) {
        results.push({ path: filePath, status: 'SKIPPED', error: 'Protected or out-of-scope file skipped' });
        continue;
      }
      if (!fs.existsSync(resolvedFile)) {
        results.push({ path: filePath, status: 'SKIPPED', error: 'File no longer exists' });
        continue;
      }
      const stats = await fsPromises.lstat(resolvedFile);
      if (stats.isSymbolicLink() || !stats.isFile()) {
        results.push({ path: filePath, status: 'SKIPPED', error: 'Symbolic links skipped' });
        continue;
      }

      const filename = path.basename(resolvedFile);
      const desiredDest = path.join(quarantineDir, filename);
      const safeDest = await moveFileSafely(resolvedFile, desiredDest, 'cleanup', batchContext);
      const finalName = path.basename(safeDest);

      records.push({
        fileId: crypto.randomUUID(),
        originalName: filename,
        targetName: finalName,
        originalPath: resolvedFile,
        finalPath: safeDest,
        sizeBytes: stats.size,
        category: CLEANUP_QUARANTINE_DIR_NAME,
        movedAtIso: new Date().toISOString(),
        status: 'SUCCESS'
      });
      results.push({ path: resolvedFile, status: 'QUARANTINED', dest: safeDest });
      movedCount++;
      unflushedCount++;
    } catch (err) {
      errorCount++;
      records.push({
        fileId: crypto.randomUUID(),
        originalName: path.basename(String(filePath || 'unknown')),
        originalPath: String(filePath || ''),
        status: 'FAILED',
        error: err.message
      });
      results.push({ path: filePath, status: 'ERROR', error: err.message });
      unflushedCount++;
    }

    if (unflushedCount >= LEDGER_FLUSH_INTERVAL) {
      unflushedCount = 0;
      await upsertLedgerSession(buildSnapshot('IN_PROGRESS'));
    }
  }

  if (records.length > 0) {
    await upsertLedgerSession(
      buildSnapshot(errorCount === 0 ? 'COMPLETED' : 'COMPLETED_WITH_WARNINGS')
    );
  }

  return { quarantineDir, results, sessionId };
});

// ============================================================================
// Empty Folder Janitor & Automatic Post-Move / Post-Undo Cleanup
// ============================================================================

async function findEmptyUnprotectedSubfolders(dirPath) {
  if (isUncOrInvalidPath(dirPath) || !fs.existsSync(dirPath) || isProtectedSystemPath(dirPath)) {
    return [];
  }
  const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
  const emptyFolders = [];

  async function checkEmptyDir(curr, preloadedEntries = null) {
    try {
      const entries = preloadedEntries || await fsPromises.readdir(curr, { withFileTypes: true });
      let hasFiles = false;
      let hasValidSubdirs = false;

      for (const entry of entries) {
        if (entry.isSymbolicLink()) {
          hasFiles = true; // Never delete directories containing symlinks
          continue;
        }
        const full = path.join(curr, entry.name);
        if (isProtectedSystemPath(full)) {
          hasValidSubdirs = true;
          continue;
        }

        if (entry.isFile()) {
          hasFiles = true;
        } else if (entry.isDirectory()) {
          if (entry.name.toLowerCase() === QUARANTINE_DIR_NAME.toLowerCase()) {
            hasValidSubdirs = true;
            continue;
          }
          const check = await detectProtectedSubfolder(full, excludedLowerSet);
          if (check.protected) {
            // Never step into or delete folders inside intact projects/apps or excluded dirs
            hasValidSubdirs = true;
            continue;
          }
          const subEmpty = await checkEmptyDir(full, check.entries || null);
          if (!subEmpty) {
            hasValidSubdirs = true;
          }
        }
      }

      if (!hasFiles && !hasValidSubdirs && !isSamePath(curr, dirPath)) {
        emptyFolders.push({
          path: curr,
          relativePath: path.relative(dirPath, curr),
          name: path.basename(curr)
        });
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  await checkEmptyDir(dirPath);
  return emptyFolders;
}

async function pruneEmptyUnprotectedSubfolders(dirPath) {
  try {
    const emptyList = await findEmptyUnprotectedSubfolders(dirPath);
    if (!emptyList.length) return 0;

    const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
    const sorted = emptyList.map(e => e.path).sort((a, b) => b.length - a.length);
    let deletedCount = 0;

    for (const fPath of sorted) {
      if (isProtectedSystemPath(fPath) || isSamePath(fPath, dirPath)) continue;
      try {
        if (fs.existsSync(fPath)) {
          const st = await fsPromises.lstat(fPath);
          if (st.isSymbolicLink() || !st.isDirectory()) continue;
          const check = await detectProtectedSubfolder(fPath, excludedLowerSet);
          if (check.protected) continue;

          await fsPromises.rmdir(fPath);
          deletedCount++;
        }
      } catch {}
    }
    return deletedCount;
  } catch {
    return 0;
  }
}

ipcMain.handle('fs:scan-empty-folders', async (event, dirPath) => {
  assertTrustedSender(event);
  if (isUncOrInvalidPath(dirPath) || !fs.existsSync(dirPath)) {
    throw new Error('Directory does not exist');
  }
  if (isProtectedSystemPath(dirPath)) {
    throw new Error('Protected system folders cannot be modified.');
  }
  const st = await fsPromises.lstat(dirPath);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error('Symbolic links and non-directory paths cannot be scanned.');
  }
  const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
  if (isPathExcluded(dirPath, excludedLowerSet)) {
    throw new Error('This folder is currently in your Excluded / Protected Folders list.');
  }
  return findEmptyUnprotectedSubfolders(dirPath);
});

ipcMain.handle('fs:delete-empty-folders', async (event, folderPaths) => {
  assertTrustedSender(event);
  if (!Array.isArray(folderPaths)) return { deletedCount: 0 };
  let deletedCount = 0;

  const excludedLowerSet = new Set(loadExcludedFolders().map(p => p.toLowerCase()));
  const sorted = [...folderPaths].filter(p => typeof p === 'string').sort((a, b) => b.length - a.length);

  for (const fPath of sorted) {
    if (isProtectedSystemPath(fPath)) continue;
    try {
      if (fs.existsSync(fPath)) {
        const st = await fsPromises.lstat(fPath);
        if (st.isSymbolicLink() || !st.isDirectory()) continue;
        const check = await detectProtectedSubfolder(fPath, excludedLowerSet);
        if (check.protected) continue;

        await fsPromises.rmdir(fPath);
        deletedCount++;
      }
    } catch (err) {
      console.warn(`Could not delete folder ${fPath}:`, err);
    }
  }

  return { deletedCount };
});

ipcMain.handle('window:set-theme', (event, isDark) => {
  assertTrustedSender(event);
  if (mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.setTitleBarOverlay === 'function') {
    try {
      mainWindow.setTitleBarOverlay({
        color: isDark ? '#111214' : '#f7f7f6',
        symbolColor: isDark ? '#d4d7de' : '#3f3f46',
        height: 44
      });
    } catch {}
  }
  return true;
});
