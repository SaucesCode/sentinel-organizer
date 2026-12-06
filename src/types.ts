export type DateStrategy = 
  | 'category-only' 
  | 'category-year-month'
  | 'category-month-year'
  | 'category-year-quarter'
  | 'category-date'
  | 'category-exact-date'
  | 'year-month-category'
  | 'year-quarter-category'
  | 'year-month' 
  | 'month-year'
  | 'year-quarter' 
  | 'exact-date' 
  | 'flatten';

export type DateSource = 'created' | 'modified' | 'smart';

export type FileCandidateStatus = 'organized' | 'reorganize' | 'loose';

export interface FileCandidate {
  id: string;
  name: string;
  originalPath: string;
  sizeBytes: number;
  modifiedIso: string;
  createdIso: string;
  effectiveDateIso?: string;
  ageDays: number;
  proposedFolder: string;
  proposedPath: string;
  ruleName: string;
  ruleId: string;
  selected: boolean;
  collision: boolean;
  currentSubfolder?: string;
  isNested?: boolean;
  dateGroup?: string;
  alreadyOrganized?: boolean;
  status?: FileCandidateStatus;
  sourceDomain?: string;
  sourceUrl?: string;
}

export interface ScanOptions {
  rules?: OrganizeRule[];
  destinationDir?: string;
  includeSubfolders?: boolean;
  dateStrategy?: DateStrategy;
  dateSource?: DateSource;
}

export interface ProtectedFolderItem {
  path: string;
  relativePath: string;
  name: string;
  reason: string;
  autoDetected: boolean;
}

export interface ScanResult {
  dirPath: string;
  destinationDir?: string;
  includeSubfolders?: boolean;
  dateStrategy?: DateStrategy;
  totalFiles: number;
  totalBytes: number;
  candidates: FileCandidate[];
  protectedFolders?: ProtectedFolderItem[];
  truncatedDirsCount?: number;
}

export interface OrganizeRule {
  id: string;
  name: string;
  type: 'regex' | 'extension' | 'source';
  pattern: string;
  targetFolder: string;
  enabled: boolean;
}

export interface OrganizeProfile {
  id: string;
  name: string;
  description: string;
  rules: OrganizeRule[];
  isBuiltin?: boolean;
}

export interface LedgerRecord {
  fileId: string;
  originalName: string;
  targetName?: string;
  originalPath: string;
  finalPath?: string;
  sha256?: string;
  sizeBytes?: number;
  category?: string;
  movedAtIso?: string;
  status: 'SUCCESS' | 'FAILED' | 'REVERTED';
  error?: string;
}

export interface OrganizeSession {
  sessionId: string;
  timestampIso: string;
  completedAtIso: string;
  sourceDirectory: string;
  totalProcessed: number;
  movedCount: number;
  errorCount: number;
  cleanedEmptyCount?: number;
  profileName?: string;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'COMPLETED_WITH_WARNINGS' | 'PARTIALLY_REVERTED' | 'REVERTED';
  revertedAtIso?: string;
  restoredFiles?: number;
  records: LedgerRecord[];
}

export interface AuditLedger {
  sessions: OrganizeSession[];
}

export interface DuplicateFile {
  path: string;
  name: string;
  size: number;
  mtimeMs: number;
  modifiedIso: string;
}

export interface DuplicateGroup {
  hash: string;
  size: number;
  files: DuplicateFile[];
}

export interface DuplicateProgressData {
  phase: 'indexing' | 'partial' | 'full';
  current: number;
  total: number;
  percentage: number;
  currentFile: string;
}

export interface ProgressData {
  current: number;
  total: number;
  currentFile: string;
  percentage: number;
}

export interface FolderRecipe {
  dirPath: string;
  profileId: string;
  dateStrategy: DateStrategy;
  dateSource: DateSource;
  includeSubfolders: boolean;
  destinationDir: string;
  autoWatch: boolean;
  updatedAt: string;
}

export interface WatchedFolderInfo {
  dirPath: string;
  destinationDir: string | null;
  profileId: string;
  profileName: string;
  dateStrategy: DateStrategy;
  dateSource: DateSource;
  filesProcessed: number;
  lastEventTime?: string;
}

export interface SentinelWatchStatus {
  isWatching: boolean;
  watchedDir: string | null;
  destinationDir: string | null;
  filesProcessed: number;
  lastEventTime?: string;
  watchedFolders?: WatchedFolderInfo[];
  minimizeToTray?: boolean;
}

export interface SentinelWatchEvent {
  type: 'ORGANIZED' | 'ERROR' | 'STARTED' | 'STOPPED';
  watchedDir?: string;
  file?: string;
  sourcePath?: string;
  targetPath?: string;
  category?: string;
  message?: string;
  timestamp: string;
}

export type ClutterKind = 'extracted-archive' | 'stale-installer';

export interface ClutterItem {
  id: string;
  kind: ClutterKind;
  name: string;
  path: string;
  sizeBytes: number;
  modifiedIso: string;
  ageDays: number;
  reason: string;
  matchedFolderName?: string;
  matchedFolderItems?: number;
}

export interface ClutterScanResult {
  scannedRoot: string;
  minInstallerAgeDays: number;
  items: ClutterItem[];
  totalReclaimableBytes: number;
  extractedArchiveCount: number;
  staleInstallerCount: number;
  truncatedDirsCount?: number;
}

export interface EmptyFolderItem {
  path: string;
  relativePath: string;
  name: string;
}

export interface QuickFolderItem {
  id: string;
  label: string;
  path: string;
}

export interface SystemInfo {
  osPlatform: string;
  osRelease: string;
  arch: string;
  nodeVersion: string;
  isoTimestamp: string;
}

declare global {
  interface Window {
    sentinelAPI: {
      selectDirectory: () => Promise<string | null>;
      getPathForFile?: (file: File) => string;
      resolveDroppedPath?: (droppedPath: string) => Promise<{ path: string; resolvedFromFile: boolean }>;
      getSystemInfo: () => Promise<SystemInfo>;
      getQuickFolders: () => Promise<QuickFolderItem[]>;
      scanDirectory: (dirPath: string, optionsOrRules?: ScanOptions | OrganizeRule[], legacyDestinationDir?: string) => Promise<ScanResult>;
      executeOrganize: (payload: { dirPath: string; destinationDir?: string; candidates: FileCandidate[]; organizeByChronology?: boolean; dateStrategy?: DateStrategy; profileName?: string }) => Promise<OrganizeSession>;
      getAuditLedger: () => Promise<AuditLedger>;
      exportAuditLedger?: () => Promise<{ canceled: boolean; filePath?: string; sessionsCount?: number }>;
      clearRevertedSessions?: () => Promise<{ removedSessions: number; remainingSessions: number }>;
      undoSession: (sessionId: string) => Promise<{ sessionId: string; restoredCount: number; failureCount: number; cleanedEmptyCount?: number; status: string }>;
      undoSingleFile: (payload: { sessionId: string; fileId: string }) => Promise<{ success: boolean; restoredPath: string; cleanedEmptyCount?: number }>;
      scanDuplicates: (dirPath: string) => Promise<{ scannedRoot: string; duplicateGroupsCount: number; duplicates: DuplicateGroup[]; cancelled?: boolean; filesScanned?: number; truncatedDirsCount?: number }>;
      cancelDuplicateScan?: () => Promise<{ cancelled: boolean }>;
      onDuplicateProgress?: (callback: (data: DuplicateProgressData) => void) => () => void;
      resolveDuplicates: (payload: { filesToQuarantine: string[]; targetDir: string }) => Promise<{ quarantineDir: string; results: any[]; sessionId?: string }>;
      getProfiles: () => Promise<{ profiles: OrganizeProfile[]; activeProfileId: string }>;
      saveProfiles: (payload: { profiles: OrganizeProfile[]; activeProfileId: string }) => Promise<boolean>;
      resetBuiltinProfile?: (profileId: string) => Promise<{ profiles: OrganizeProfile[]; activeProfileId: string }>;
      onProgress: (callback: (data: ProgressData) => void) => () => void;
      openPathInExplorer: (targetPath: string) => Promise<boolean>;
      setWindowTheme?: (isDark: boolean) => Promise<boolean>;
      // Live Sentinel Watcher (multi-folder + system tray)
      startSentinelWatch: (dirPath: string, options?: { destinationDir?: string; organizeByChronology?: boolean; dateStrategy?: DateStrategy; dateSource?: DateSource; profileId?: string }) => Promise<{ success: boolean; watchedDir: string; watchedFolders?: WatchedFolderInfo[] }>;
      stopSentinelWatch: (dirPath?: string) => Promise<{ success: boolean; watchedFolders?: WatchedFolderInfo[] }>;
      getSentinelStatus: () => Promise<SentinelWatchStatus>;
      onSentinelEvent: (callback: (event: SentinelWatchEvent) => void) => () => void;
      onNavigateTab?: (callback: (tab: 'organize' | 'duplicates' | 'ledger' | 'profiles') => void) => () => void;
      // Per-Folder Saved Recipes & App Settings
      getRecipes?: () => Promise<FolderRecipe[]>;
      saveRecipe?: (recipe: Omit<FolderRecipe, 'updatedAt'>) => Promise<FolderRecipe[]>;
      deleteRecipe?: (dirPath: string) => Promise<FolderRecipe[]>;
      getAppSettings?: () => Promise<{ minimizeToTray: boolean }>;
      saveAppSettings?: (settings: { minimizeToTray?: boolean }) => Promise<{ minimizeToTray: boolean }>;
      // Clutter Sweeper (Extracted Archives & Stale Installers)
      scanClutter?: (dirPath: string, options?: { minInstallerAgeDays?: number }) => Promise<ClutterScanResult>;
      quarantineClutter?: (payload: { filesToQuarantine: string[]; targetDir: string }) => Promise<{ quarantineDir: string; results: any[]; sessionId?: string }>;
      // Empty Folder Janitor
      scanEmptyFolders: (dirPath: string) => Promise<EmptyFolderItem[]>;
      deleteEmptyFolders: (folderPaths: string[]) => Promise<{ deletedCount: number }>;
      // Protected & Excluded Subfolders
      getExcludedFolders: () => Promise<string[]>;
      addExcludedFolder: (payload?: string | { folderPath?: string; browseFromDir?: string }) => Promise<{ added: string | null; excludedFolders: string[] }>;
      removeExcludedFolder: (folderPath: string) => Promise<string[]>;
    };
  }
}
