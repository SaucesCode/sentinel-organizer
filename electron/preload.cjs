const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('sentinelAPI', {
  selectDirectory: () => ipcRenderer.invoke('dialog:select-directory'),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },
  resolveDroppedPath: (droppedPath) => ipcRenderer.invoke('fs:resolve-dropped-path', droppedPath),
  getSystemInfo: () => ipcRenderer.invoke('system:get-info'),
  getQuickFolders: () => ipcRenderer.invoke('system:get-quick-folders'),
  
  // Scan & execute with optional custom rules, recursive subfolder search, and timeline strategies
  scanDirectory: (dirPath, optionsOrRules, legacyDestinationDir) => ipcRenderer.invoke('fs:scan-directory', dirPath, optionsOrRules, legacyDestinationDir),
  executeOrganize: (payload) => ipcRenderer.invoke('fs:execute-organize', payload),
  
  // History & Undo
  getAuditLedger: () => ipcRenderer.invoke('fs:get-audit-ledger'),
  exportAuditLedger: () => ipcRenderer.invoke('fs:export-audit-ledger'),
  clearRevertedSessions: () => ipcRenderer.invoke('fs:clear-reverted-sessions'),
  undoSession: (sessionId) => ipcRenderer.invoke('fs:undo-session', sessionId),
  undoSingleFile: (payload) => ipcRenderer.invoke('fs:undo-single-file', payload),
  
  // Duplicate Hunter
  scanDuplicates: (dirPath) => ipcRenderer.invoke('fs:scan-duplicates', dirPath),
  cancelDuplicateScan: () => ipcRenderer.invoke('fs:cancel-duplicate-scan'),
  onDuplicateProgress: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('duplicates:progress', handler);
    return () => ipcRenderer.removeListener('duplicates:progress', handler);
  },
  resolveDuplicates: (payload) => ipcRenderer.invoke('fs:resolve-duplicates', payload),
  
  // Multi-Profile Templates
  getProfiles: () => ipcRenderer.invoke('profiles:get'),
  saveProfiles: (payload) => ipcRenderer.invoke('profiles:save', payload),
  resetBuiltinProfile: (profileId) => ipcRenderer.invoke('profiles:reset-builtin', profileId),
  
  // Progress listener
  onProgress: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('organize:progress', handler);
    return () => ipcRenderer.removeListener('organize:progress', handler);
  },
  
  openPathInExplorer: (targetPath) => ipcRenderer.invoke('shell:open-path', targetPath),
  setWindowTheme: (isDark) => ipcRenderer.invoke('window:set-theme', isDark),

  // Live Sentinel Watcher (multi-folder + tray)
  startSentinelWatch: (dirPath, options) => ipcRenderer.invoke('sentinel:start-watch', dirPath, options),
  stopSentinelWatch: (dirPath) => ipcRenderer.invoke('sentinel:stop-watch', dirPath),
  getSentinelStatus: () => ipcRenderer.invoke('sentinel:get-status'),
  onSentinelEvent: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('sentinel:event', handler);
    return () => ipcRenderer.removeListener('sentinel:event', handler);
  },
  onNavigateTab: (callback) => {
    const handler = (_event, tab) => callback(tab);
    ipcRenderer.on('app:navigate-tab', handler);
    return () => ipcRenderer.removeListener('app:navigate-tab', handler);
  },

  // Per-Folder Saved Recipes & App Settings
  getRecipes: () => ipcRenderer.invoke('recipes:get'),
  saveRecipe: (recipe) => ipcRenderer.invoke('recipes:save', recipe),
  deleteRecipe: (dirPath) => ipcRenderer.invoke('recipes:delete', dirPath),
  getAppSettings: () => ipcRenderer.invoke('settings:get'),
  saveAppSettings: (settings) => ipcRenderer.invoke('settings:save', settings),

  // Clutter Sweeper (Extracted Archives & Stale Installers)
  scanClutter: (dirPath, options) => ipcRenderer.invoke('fs:scan-clutter', dirPath, options),
  quarantineClutter: (payload) => ipcRenderer.invoke('fs:quarantine-clutter', payload),

  // Empty Folder Janitor
  scanEmptyFolders: (dirPath) => ipcRenderer.invoke('fs:scan-empty-folders', dirPath),
  deleteEmptyFolders: (folderPaths) => ipcRenderer.invoke('fs:delete-empty-folders', folderPaths),

  // Protected & Excluded Subfolders
  getExcludedFolders: () => ipcRenderer.invoke('fs:get-excluded-folders'),
  addExcludedFolder: (payload) => ipcRenderer.invoke('fs:add-excluded-folder', payload),
  removeExcludedFolder: (folderPath) => ipcRenderer.invoke('fs:remove-excluded-folder', folderPath),
});
