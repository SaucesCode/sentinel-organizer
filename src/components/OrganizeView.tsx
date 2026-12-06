import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  FolderOpen, Search, AlertCircle, ArrowRight,
  Undo2, ExternalLink, RefreshCw, CheckCircle2,
  FileText, FileSpreadsheet, FileImage, FileVideo, FileAudio, FileArchive, FileCode, File,
  Radio, FolderTree, List, Trash2, ChevronRight, ChevronDown,
  FolderPlus, Folder, X, ShieldCheck, Plus, SlidersHorizontal,
  ArrowUp, ArrowDown, Clock, Globe, Bookmark
} from 'lucide-react';
import {
  FileCandidate, ProgressData, OrganizeSession,
  OrganizeRule, OrganizeProfile, SentinelWatchStatus, EmptyFolderItem,
  DateStrategy, DateSource, ProtectedFolderItem, QuickFolderItem, FolderRecipe
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';

type SortField = 'name' | 'target' | 'date' | 'size';

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const TABLE_ROW_HEIGHT = 40;
const TABLE_OVERSCAN = 12;

const STRATEGY_LABELS: Record<DateStrategy, string> = {
  'category-year-month': 'Category / YYYY-MM',
  'category-month-year': 'Category / Month YYYY',
  'category-date': 'Category / YYYY-MM',
  'category-exact-date': 'Category / Exact date',
  'category-year-quarter': 'Category / Quarter',
  'year-month-category': 'YYYY-MM / Category',
  'year-quarter-category': 'Quarter / Category',
  'year-month': 'YYYY-MM only',
  'month-year': 'Month YYYY only',
  'exact-date': 'Exact date only',
  'year-quarter': 'Quarter only',
  'category-only': 'Category only',
  'flatten': 'Flatten to root',
};

interface OrganizeViewProps {
  selectedDir: string;
  onSelectDir: (dir: string) => void;
  profiles: OrganizeProfile[];
  activeProfileId: string;
  onSelectProfile: (id: string) => void;
  activeRules: OrganizeRule[];
  activeProfileName: string;
  onUndoClick: (sessionId: string) => void;
  quickFolders?: QuickFolderItem[];
  recentFolders?: string[];
  refreshKey?: number;
  isActive?: boolean;
  isDarkMode?: boolean;
}

const getFileIcon = (filename: string) => {
  const ext = filename.includes('.') ? filename.split('.').pop()?.toLowerCase() || '' : '';
  const base = 'h-4 w-4 shrink-0 stroke-[1.7]';
  if (ext === 'pdf') return <FileText className={`${base} text-rose-500/90`} />;
  if (['doc', 'docx', 'rtf', 'txt', 'md'].includes(ext)) return <FileText className={`${base} text-blue-500/90`} />;
  if (['xls', 'xlsx', 'csv'].includes(ext)) return <FileSpreadsheet className={`${base} text-emerald-600/90 dark:text-emerald-400/90`} />;
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'ico'].includes(ext)) return <FileImage className={`${base} text-violet-500/90`} />;
  if (['mp4', 'mkv', 'avi', 'mov', 'webm'].includes(ext)) return <FileVideo className={`${base} text-pink-500/90`} />;
  if (['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg'].includes(ext)) return <FileAudio className={`${base} text-amber-500/90`} />;
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return <FileArchive className={`${base} text-orange-500/90`} />;
  if (['js', 'ts', 'tsx', 'jsx', 'py', 'json', 'html', 'css', 'sql', 'yaml', 'yml', 'xml', 'sh', 'ps1'].includes(ext)) {
    return <FileCode className={`${base} text-cyan-600/90 dark:text-cyan-400/90`} />;
  }
  return <File className={`${base} text-[#8b919e]`} />;
};

const formatSize = (bytes: number): string => {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
};

export const OrganizeView: React.FC<OrganizeViewProps> = ({
  selectedDir,
  onSelectDir,
  profiles,
  activeProfileId,
  onSelectProfile,
  activeRules,
  activeProfileName,
  onUndoClick,
  quickFolders = [],
  recentFolders = [],
  refreshKey = 0,
  isActive = true,
  isDarkMode = false
}) => {
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [candidates, setCandidates] = useState<FileCandidate[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'needs-action' | 'organized'>('all');

  const [dateStrategy, setDateStrategy] = useState<DateStrategy>('category-year-month');
  const [dateSource, setDateSource] = useState<DateSource>('created');
  const [includeSubfolders, setIncludeSubfolders] = useState<boolean>(true);
  const [destinationDir, setDestinationDir] = useState<string>('');

  const [viewMode, setViewMode] = useState<'table' | 'tree'>('table');
  const [groupBy, setGroupBy] = useState<'folder' | 'category' | 'date'>('folder');
  const [expandedTreeFolders, setExpandedTreeFolders] = useState<Set<string>>(new Set());

  const [showOptions, setShowOptions] = useState<boolean>(false);
  const [showFolderMenu, setShowFolderMenu] = useState<boolean>(false);
  const folderMenuRef = useRef<HTMLDivElement | null>(null);

  const [sentinelStatus, setSentinelStatus] = useState<SentinelWatchStatus>({
    isWatching: false,
    watchedDir: null,
    destinationDir: null,
    filesProcessed: 0,
    watchedFolders: [],
    minimizeToTray: true
  });
  const [recipes, setRecipes] = useState<FolderRecipe[]>([]);
  const [minimizeToTray, setMinimizeToTray] = useState<boolean>(true);
  const lastAppliedRecipeDirRef = useRef<string>('');

  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  const [showJanitorModal, setShowJanitorModal] = useState<boolean>(false);
  const [emptyFolders, setEmptyFolders] = useState<EmptyFolderItem[]>([]);
  const [isScanningEmpty, setIsScanningEmpty] = useState<boolean>(false);
  const [isPurgingEmpty, setIsPurgingEmpty] = useState<boolean>(false);

  const [protectedFolders, setProtectedFolders] = useState<ProtectedFolderItem[]>([]);
  const [excludedFolders, setExcludedFolders] = useState<string[]>([]);
  const [showProtectedModal, setShowProtectedModal] = useState<boolean>(false);

  const [addressInput, setAddressInput] = useState<string>(selectedDir);
  useEffect(() => {
    setAddressInput(selectedDir);
    setShowFolderMenu(false);
  }, [selectedDir]);

  // Close folder switcher popover on outside click
  useEffect(() => {
    if (!showFolderMenu) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (folderMenuRef.current && !folderMenuRef.current.contains(e.target as Node)) {
        setShowFolderMenu(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [showFolderMenu]);

  const scanSeqRef = useRef<number>(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const [tableScrollTop, setTableScrollTop] = useState<number>(0);
  const [tableViewportHeight, setTableViewportHeight] = useState<number>(600);
  const scrollRafRef = useRef<number | null>(null);

  useEffect(() => {
    const el = tableContainerRef.current;
    if (!el || viewMode !== 'table') return;
    if (el.clientHeight > 0) setTableViewportHeight(el.clientHeight);
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        if (el.clientHeight > 0) setTableViewportHeight(el.clientHeight);
      });
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, [viewMode, selectedDir]);

  const handleTableScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      setTableScrollTop(nextTop);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    setTableScrollTop(0);
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollTop = 0;
    }
  }, [selectedDir, statusFilter, searchQuery, sortField, sortDir, viewMode]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'date' || field === 'size' ? 'desc' : 'asc');
    }
  };

  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [progress, setProgress] = useState<ProgressData | null>(null);
  const [lastSession, setLastSession] = useState<OrganizeSession | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [pendingExecuteSummary, setPendingExecuteSummary] = useState<{
    fileCount: number;
    folderCount: number;
    bytes: number;
    collisionCount: number;
    destinationLabel: string;
  } | null>(null);

  const latestWatchRefreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    let unProg: (() => void) | undefined;
    let unSent: (() => void) | undefined;

    if (window.sentinelAPI?.onProgress) {
      unProg = window.sentinelAPI.onProgress((data) => {
        setProgress(data);
      });
    }

    if (window.sentinelAPI?.onSentinelEvent) {
      unSent = window.sentinelAPI.onSentinelEvent((evt) => {
        if (evt.type === 'ORGANIZED') {
          setStatusMessage({
            type: 'success',
            text: `Auto-Watch moved "${evt.file}" to ${evt.category}`
          });
          latestWatchRefreshRef.current();
        } else if (evt.type === 'ERROR') {
          setStatusMessage({
            type: 'error',
            text: `Auto-Watch error for "${evt.file || 'file'}": ${evt.message || 'Unknown error'}`
          });
        }
        window.sentinelAPI?.getSentinelStatus?.().then(s => s && setSentinelStatus(s)).catch(() => {});
      });
    }

    if (window.sentinelAPI?.getSentinelStatus) {
      window.sentinelAPI.getSentinelStatus().then(status => {
        if (status) setSentinelStatus(status);
      }).catch(() => {});
    }

    if (window.sentinelAPI?.getExcludedFolders) {
      window.sentinelAPI.getExcludedFolders().then(list => {
        if (Array.isArray(list)) setExcludedFolders(list);
      }).catch(() => {});
    }

    if (window.sentinelAPI?.getRecipes) {
      window.sentinelAPI.getRecipes().then(list => {
        if (Array.isArray(list)) setRecipes(list);
      }).catch(() => {});
    }

    if (window.sentinelAPI?.getAppSettings) {
      window.sentinelAPI.getAppSettings().then(s => {
        if (s && typeof s.minimizeToTray === 'boolean') setMinimizeToTray(s.minimizeToTray);
      }).catch(() => {});
    }

    return () => {
      if (unProg) unProg();
      if (unSent) unSent();
    };
  }, []);

  const handleBrowseFolder = async () => {
    try {
      if (!window.sentinelAPI?.selectDirectory) return;
      const dir = await window.sentinelAPI.selectDirectory();
      if (dir) {
        setShowFolderMenu(false);
        if (dir === selectedDir) {
          handleScan(dir);
        } else {
          onSelectDir(dir);
        }
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to select directory.' });
    }
  };

  const commitAddressBar = () => {
    const trimmed = addressInput.trim();
    if (!trimmed) return;
    setShowFolderMenu(false);
    if (trimmed === selectedDir) {
      handleScan(trimmed);
    } else {
      onSelectDir(trimmed);
    }
  };

  const handleBrowseDestination = async () => {
    try {
      if (!window.sentinelAPI?.selectDirectory) return;
      const dir = await window.sentinelAPI.selectDirectory();
      if (dir) {
        setDestinationDir(dir);
        if (selectedDir) {
          handleScan(selectedDir, dir);
        }
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to select target folder.' });
    }
  };

  const handleScan = async (
    dirToScan = selectedDir,
    targetLibrary = destinationDir,
    recursive = includeSubfolders,
    strat = dateStrategy,
    src = dateSource
  ) => {
    if (!dirToScan) return;
    const seq = ++scanSeqRef.current;
    setIsScanning(true);
    setStatusMessage(null);
    try {
      const result = await window.sentinelAPI.scanDirectory(dirToScan, {
        rules: activeRules,
        destinationDir: targetLibrary || undefined,
        includeSubfolders: recursive,
        dateStrategy: strat,
        dateSource: src
      });
      if (seq !== scanSeqRef.current) return;
      setCandidates(result.candidates);
      setProtectedFolders(result.protectedFolders || []);

      const allGroups = new Set(result.candidates.map(c => (c.proposedFolder || 'Root Folder').replace(/\//g, '\\')));
      setExpandedTreeFolders(allGroups);

      if (result.candidates.length === 0) {
        const protCount = result.protectedFolders?.length || 0;
        const depthNote = result.truncatedDirsCount && result.truncatedDirsCount > 0
          ? ` (${result.truncatedDirsCount} deeply nested folder(s) skipped)`
          : '';
        setStatusMessage({
          type: 'info',
          text: protCount > 0
            ? `Nothing to move — ${protCount} project/app folder${protCount > 1 ? 's are' : ' is'} safely protected.${depthNote}`
            : `This folder is empty.${depthNote}`
        });
      } else if (result.truncatedDirsCount && result.truncatedDirsCount > 0) {
        setStatusMessage({
          type: 'info',
          text: `${result.truncatedDirsCount} folder(s) deeper than 10 levels were skipped.`
        });
      }
    } catch (err: any) {
      if (seq !== scanSeqRef.current) return;
      setStatusMessage({ type: 'error', text: err.message || 'Error scanning directory.' });
      setCandidates([]);
      setProtectedFolders([]);
    } finally {
      if (seq === scanSeqRef.current) {
        setIsScanning(false);
      }
    }
  };

  latestWatchRefreshRef.current = () => {
    if (selectedDir) {
      handleScan(selectedDir, destinationDir, includeSubfolders, dateStrategy, dateSource);
    }
  };

  const shortcutHandlersRef = useRef({
    browse: () => {},
    refresh: () => {},
    closeModals: () => false as boolean
  });
  shortcutHandlersRef.current = {
    browse: () => { if (!isExecuting) handleBrowseFolder(); },
    refresh: () => {
      if (selectedDir && !isScanning && !isExecuting) {
        handleScan(selectedDir, destinationDir, includeSubfolders, dateStrategy, dateSource);
      }
    },
    closeModals: () => {
      if (showFolderMenu) { setShowFolderMenu(false); return true; }
      if (showJanitorModal) { setShowJanitorModal(false); return true; }
      if (showProtectedModal) { setShowProtectedModal(false); return true; }
      if (showOptions) { setShowOptions(false); return true; }
      return false;
    }
  };

  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (shortcutHandlersRef.current.closeModals()) e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        shortcutHandlersRef.current.browse();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'F5') {
        e.preventDefault();
        shortcutHandlersRef.current.refresh();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive]);

  // Auto-apply a folder's saved recipe whenever the user switches into that folder
  useEffect(() => {
    if (!selectedDir) {
      lastAppliedRecipeDirRef.current = '';
      return;
    }
    const lowerDir = selectedDir.toLowerCase();
    if (lastAppliedRecipeDirRef.current === lowerDir) return;
    const saved = recipes.find(r => r.dirPath.toLowerCase() === lowerDir);
    lastAppliedRecipeDirRef.current = lowerDir;
    if (saved) {
      if (saved.profileId && saved.profileId !== activeProfileId && profiles.some(p => p.id === saved.profileId)) {
        onSelectProfile(saved.profileId);
      }
      setDateStrategy(saved.dateStrategy);
      setDateSource(saved.dateSource);
      setIncludeSubfolders(saved.includeSubfolders);
      setDestinationDir(saved.destinationDir || '');
    }
  }, [selectedDir, recipes, profiles]);

  useEffect(() => {
    if (selectedDir) {
      handleScan(selectedDir, destinationDir, includeSubfolders, dateStrategy, dateSource);
    }
  }, [selectedDir, activeRules, includeSubfolders, dateStrategy, dateSource, destinationDir, refreshKey]);

  const currentFolderRecipe = useMemo(
    () => selectedDir ? recipes.find(r => r.dirPath.toLowerCase() === selectedDir.toLowerCase()) || null : null,
    [recipes, selectedDir]
  );

  const isCurrentDirWatched = useMemo(() => {
    if (!selectedDir) return false;
    const lower = selectedDir.toLowerCase();
    if (sentinelStatus.watchedFolders && sentinelStatus.watchedFolders.length > 0) {
      return sentinelStatus.watchedFolders.some(w => w.dirPath.toLowerCase() === lower);
    }
    return Boolean(sentinelStatus.isWatching && sentinelStatus.watchedDir && sentinelStatus.watchedDir.toLowerCase() === lower);
  }, [sentinelStatus, selectedDir]);

  const watchedDirLowerSet = useMemo(() => {
    const s = new Set<string>();
    for (const w of sentinelStatus.watchedFolders || []) s.add(w.dirPath.toLowerCase());
    if (sentinelStatus.isWatching && sentinelStatus.watchedDir) s.add(sentinelStatus.watchedDir.toLowerCase());
    return s;
  }, [sentinelStatus]);

  const recipeDirLowerSet = useMemo(() => {
    return new Set(recipes.map(r => r.dirPath.toLowerCase()));
  }, [recipes]);

  const handleSaveRecipe = async () => {
    if (!selectedDir || !window.sentinelAPI?.saveRecipe) return;
    try {
      const updated = await window.sentinelAPI.saveRecipe({
        dirPath: selectedDir,
        profileId: activeProfileId,
        dateStrategy,
        dateSource,
        includeSubfolders,
        destinationDir,
        autoWatch: isCurrentDirWatched
      });
      setRecipes(updated);
      setStatusMessage({ type: 'success', text: `Saved recipe for ${folderDisplayName}.` });
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Could not save folder recipe.' });
    }
  };

  const handleDeleteRecipe = async () => {
    if (!selectedDir || !window.sentinelAPI?.deleteRecipe) return;
    try {
      const updated = await window.sentinelAPI.deleteRecipe(selectedDir);
      setRecipes(updated);
      setStatusMessage({ type: 'info', text: `Removed saved recipe for ${folderDisplayName}.` });
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Could not remove folder recipe.' });
    }
  };

  const handleToggleMinimizeToTray = async (checked: boolean) => {
    setMinimizeToTray(checked);
    try {
      await window.sentinelAPI?.saveAppSettings?.({ minimizeToTray: checked });
    } catch {}
  };

  const toggleSentinelWatch = async () => {
    if (!selectedDir) return;
    try {
      if (isCurrentDirWatched) {
        await window.sentinelAPI.stopSentinelWatch(selectedDir);
        const status = await window.sentinelAPI.getSentinelStatus();
        setSentinelStatus(status);
        setStatusMessage({ type: 'info', text: `Auto-Watch stopped for ${folderDisplayName}.` });
      } else {
        await window.sentinelAPI.startSentinelWatch(selectedDir, {
          destinationDir: destinationDir || undefined,
          profileId: activeProfileId,
          dateStrategy,
          dateSource
        });
        const status = await window.sentinelAPI.getSentinelStatus();
        setSentinelStatus(status);
        if (window.sentinelAPI?.getRecipes) {
          const r = await window.sentinelAPI.getRecipes();
          if (Array.isArray(r)) setRecipes(r);
        }
        setStatusMessage({ type: 'success', text: `Auto-Watch active on ${folderDisplayName}` });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Auto-Watch toggle failed.' });
    }
  };

  const handleExecute = () => {
    const selectedFiles = candidates.filter(c => c.selected);
    if (!selectedFiles.length) return;
    const folderSet = new Set<string>();
    let bytes = 0;
    let collisionCount = 0;
    for (let i = 0; i < selectedFiles.length; i++) {
      const f = selectedFiles[i];
      folderSet.add((f.proposedFolder || 'Root').replace(/\//g, '\\'));
      bytes += f.sizeBytes;
      if (f.collision) collisionCount++;
    }
    const targetName = (destinationDir || selectedDir).split(/[/\\]/).filter(Boolean).pop() || (destinationDir || selectedDir);
    setPendingExecuteSummary({
      fileCount: selectedFiles.length,
      folderCount: folderSet.size,
      bytes,
      collisionCount,
      destinationLabel: destinationDir ? `${targetName} (external)` : `${targetName} (in-place)`
    });
  };

  const confirmExecute = async () => {
    setPendingExecuteSummary(null);
    const selectedFiles = candidates.filter(c => c.selected);
    if (!selectedFiles.length) return;

    setIsExecuting(true);
    setProgress({ current: 0, total: selectedFiles.length, currentFile: 'Moving files...', percentage: 0 });

    try {
      const session = await window.sentinelAPI.executeOrganize({
        dirPath: selectedDir,
        destinationDir: destinationDir || undefined,
        candidates: selectedFiles,
        organizeByChronology: false,
        dateStrategy,
        profileName: activeProfileName
      });

      setIsExecuting(false);
      setProgress(null);
      setLastSession(session);
      const cleanedNote = session.cleanedEmptyCount && session.cleanedEmptyCount > 0
        ? `, removed ${session.cleanedEmptyCount} empty subfolder${session.cleanedEmptyCount > 1 ? 's' : ''}`
        : '';
      setStatusMessage({
        type: 'success',
        text: `Moved ${session.movedCount} file${session.movedCount === 1 ? '' : 's'}${cleanedNote}.`
      });

      setTimeout(() => {
        handleScan(selectedDir, destinationDir, includeSubfolders, dateStrategy, dateSource);
      }, 100);
    } catch (err: any) {
      setIsExecuting(false);
      setProgress(null);
      setStatusMessage({ type: 'error', text: err.message || 'Execution error.' });
    }
  };

  const handleSelectNeedsAction = () => {
    setCandidates(prev => prev.map(c => ({
      ...c,
      selected: c.status !== 'organized' && !c.alreadyOrganized
    })));
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDragOver(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      const rawPath = window.sentinelAPI?.getPathForFile?.(file) || (file as unknown as { path?: string }).path || '';
      if (!rawPath) {
        setStatusMessage({ type: 'error', text: 'Could not read the dropped folder path.' });
        return;
      }
      try {
        const resolved = window.sentinelAPI?.resolveDroppedPath
          ? await window.sentinelAPI.resolveDroppedPath(rawPath)
          : { path: rawPath, resolvedFromFile: false };
        if (resolved.path === selectedDir) {
          handleScan(resolved.path);
        } else {
          onSelectDir(resolved.path);
        }
      } catch (err: any) {
        setStatusMessage({ type: 'error', text: err.message || 'Could not open dropped folder.' });
      }
    }
  };

  const handleOpenJanitor = async () => {
    if (!selectedDir) return;
    setShowJanitorModal(true);
    setIsScanningEmpty(true);
    try {
      const empty = await window.sentinelAPI.scanEmptyFolders(selectedDir);
      setEmptyFolders(empty);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to scan empty folders.' });
    } finally {
      setIsScanningEmpty(false);
    }
  };

  const handlePurgeEmptyFolders = async () => {
    if (!emptyFolders.length) return;
    setIsPurgingEmpty(true);
    try {
      const res = await window.sentinelAPI.deleteEmptyFolders(emptyFolders.map(f => f.path));
      setShowJanitorModal(false);
      setEmptyFolders([]);
      setStatusMessage({ type: 'success', text: `Removed ${res.deletedCount} empty subfolder${res.deletedCount === 1 ? '' : 's'}.` });
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to delete empty folders.' });
    } finally {
      setIsPurgingEmpty(false);
    }
  };

  const handleOpenProtectedModal = async () => {
    try {
      if (window.sentinelAPI?.getExcludedFolders) {
        const list = await window.sentinelAPI.getExcludedFolders();
        setExcludedFolders(list || []);
      }
    } catch {}
    setShowProtectedModal(true);
  };

  const handleAddExcludedFolder = async () => {
    try {
      if (!window.sentinelAPI?.addExcludedFolder) return;
      const res = await window.sentinelAPI.addExcludedFolder({ browseFromDir: selectedDir || undefined });
      if (res?.excludedFolders) {
        setExcludedFolders(res.excludedFolders);
        if (res.added && selectedDir) {
          handleScan(selectedDir, destinationDir, includeSubfolders, dateStrategy, dateSource);
        }
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Could not exclude folder.' });
    }
  };

  const handleRemoveExcludedFolder = async (folderPath: string) => {
    try {
      if (!window.sentinelAPI?.removeExcludedFolder) return;
      const updated = await window.sentinelAPI.removeExcludedFolder(folderPath);
      setExcludedFolders(updated || []);
      if (selectedDir) {
        handleScan(selectedDir, destinationDir, includeSubfolders, dateStrategy, dateSource);
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Could not remove exclusion.' });
    }
  };

  const getCandidateGroupKey = (c: FileCandidate, mode: 'folder' | 'category' | 'date'): string => {
    if (mode === 'date') return c.dateGroup || 'Unspecified';
    if (mode === 'category') return c.ruleName || c.proposedFolder.split('/')[0]?.split('\\')[0] || 'Unfiled';
    return (c.proposedFolder || 'Root Folder').replace(/\//g, '\\');
  };

  const toggleSelectAll = (select: boolean) => {
    const visibleIds = new Set(filteredCandidates.map(c => c.id));
    setCandidates(prev => prev.map(c => visibleIds.has(c.id) ? { ...c, selected: select } : c));
  };

  const toggleCandidate = (id: string) => {
    setCandidates(prev => prev.map(c => c.id === id ? { ...c, selected: !c.selected } : c));
  };

  const toggleFolderSelection = (groupKey: string, selectAll: boolean) => {
    setCandidates(prev => prev.map(c =>
      getCandidateGroupKey(c, groupBy) === groupKey ? { ...c, selected: selectAll } : c
    ));
  };

  const toggleTreeFolderExpand = (folder: string) => {
    setExpandedTreeFolders(prev => {
      const next = new Set(prev);
      if (next.has(folder)) next.delete(folder);
      else next.add(folder);
      return next;
    });
  };

  const { organizedCount, needsActionCount, selectedCount, selectedBytes } = useMemo(() => {
    let organized = 0;
    let needsAction = 0;
    let selected = 0;
    let bytes = 0;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (c.selected) {
        selected++;
        bytes += c.sizeBytes;
      }
      if (c.status === 'organized' || c.alreadyOrganized) {
        organized++;
      } else {
        needsAction++;
      }
    }
    return { organizedCount: organized, needsActionCount: needsAction, selectedCount: selected, selectedBytes: bytes };
  }, [candidates]);

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return candidates.filter(c => {
      if (statusFilter === 'needs-action' && (c.status === 'organized' || c.alreadyOrganized)) return false;
      if (statusFilter === 'organized' && c.status !== 'organized' && !c.alreadyOrganized) return false;
      if (q) {
        return (
          c.name.toLowerCase().includes(q) ||
          c.proposedFolder.toLowerCase().includes(q) ||
          (c.ruleName && c.ruleName.toLowerCase().includes(q)) ||
          (c.currentSubfolder && c.currentSubfolder.toLowerCase().includes(q)) ||
          (c.sourceDomain && c.sourceDomain.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [candidates, statusFilter, searchQuery]);

  const sortedCandidates = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filteredCandidates].sort((a, b) => {
      let cmp = 0;
      switch (sortField) {
        case 'name':
          cmp = naturalCollator.compare(a.name, b.name);
          break;
        case 'target':
          cmp = naturalCollator.compare(a.proposedFolder || '', b.proposedFolder || '');
          break;
        case 'date': {
          const dA = a.effectiveDateIso || a.createdIso || a.modifiedIso || '';
          const dB = b.effectiveDateIso || b.createdIso || b.modifiedIso || '';
          cmp = dA < dB ? -1 : dA > dB ? 1 : 0;
          break;
        }
        case 'size':
          cmp = a.sizeBytes - b.sizeBytes;
          break;
      }
      if (cmp === 0) return naturalCollator.compare(a.name, b.name);
      return cmp * dir;
    });
  }, [filteredCandidates, sortField, sortDir]);

  const allVisibleSelected = useMemo(
    () => sortedCandidates.length > 0 && sortedCandidates.every(c => c.selected),
    [sortedCandidates]
  );

  const virtualWindow = useMemo(() => {
    const total = sortedCandidates.length;
    if (viewMode !== 'table' || total === 0) {
      return { topPad: 0, bottomPad: 0, rows: [] as FileCandidate[] };
    }
    const visibleCount = Math.ceil(tableViewportHeight / TABLE_ROW_HEIGHT);
    const start = Math.max(0, Math.floor(tableScrollTop / TABLE_ROW_HEIGHT) - TABLE_OVERSCAN);
    const end = Math.min(total, start + visibleCount + TABLE_OVERSCAN * 2);
    return {
      topPad: start * TABLE_ROW_HEIGHT,
      bottomPad: Math.max(0, (total - end) * TABLE_ROW_HEIGHT),
      rows: sortedCandidates.slice(start, end)
    };
  }, [sortedCandidates, viewMode, tableScrollTop, tableViewportHeight]);

  const groupedCandidates = useMemo(() => {
    if (viewMode !== 'tree') return [];
    const map = new Map<string, { folder: string; items: FileCandidate[]; size: number; selectedCount: number }>();
    for (let i = 0; i < sortedCandidates.length; i++) {
      const c = sortedCandidates[i];
      const key = getCandidateGroupKey(c, groupBy);
      let grp = map.get(key);
      if (!grp) {
        grp = { folder: key, items: [], size: 0, selectedCount: 0 };
        map.set(key, grp);
      }
      grp.items.push(c);
      grp.size += c.sizeBytes;
      if (c.selected) grp.selectedCount++;
    }
    return Array.from(map.values()).map(g => ({
      folder: g.folder,
      items: g.items,
      size: g.size,
      allSelected: g.items.length > 0 && g.selectedCount === g.items.length
    }));
  }, [sortedCandidates, groupBy, viewMode]);

  const folderDisplayName = selectedDir
    ? selectedDir.split(/[/\\]/).filter(Boolean).pop() || selectedDir
    : '';
  const quickLowerSet = new Set(quickFolders.map(q => q.path.toLowerCase()));
  const customRecents = recentFolders.filter(p => !quickLowerSet.has(p.toLowerCase())).slice(0, 4);

  const borderSoft = isDarkMode ? 'border-[#24272f]' : 'border-[#e8e8e5]';
  const surfaceSub = isDarkMode ? 'bg-[#121418]' : 'bg-[#fafaf9]';
  const textPrimary = isDarkMode ? 'text-[#eceef2]' : 'text-[#171717]';
  const textMuted = isDarkMode ? 'text-[#8b919e]' : 'text-[#6b6b67]';
  const controlBtn = isDarkMode
    ? 'bg-[#1d2027] hover:bg-[#252932] text-[#eceef2] border-[#2d313b]'
    : 'bg-white hover:bg-[#f5f5f3] text-[#262626] border-[#dfdfd9] shadow-[0_1px_1px_rgba(0,0,0,0.03)]';
  const inputStyle = isDarkMode
    ? 'bg-[#111214] border-[#2b2f38] text-[#eceef2] placeholder-[#686e7a] focus:border-blue-500'
    : 'bg-white border-[#dfdfd9] text-[#171717] placeholder-[#969690] focus:border-blue-600';

  const hasCustomOptions = isCurrentDirWatched || Boolean(currentFolderRecipe) || !!destinationDir || !includeSubfolders;

  return (
    <div
      className="flex flex-col h-full w-full relative select-none overflow-hidden"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Clean Drag Overlay */}
      {isDragOver && (
        <div className={`absolute inset-3 z-50 border-2 border-dashed rounded-[10px] flex flex-col items-center justify-center p-6 text-center pointer-events-none ${
          isDarkMode
            ? 'bg-[#16181c]/95 border-blue-500 text-white'
            : 'bg-white/95 border-blue-600 text-[#171717]'
        }`}>
          <FolderPlus className="h-8 w-8 text-blue-600 dark:text-blue-400 mb-2.5 stroke-[1.6]" />
          <p className="text-[14px] font-semibold">Drop folder to preview</p>
          <p className={`text-[12px] mt-1 ${textMuted}`}>Nothing moves until you review and confirm</p>
        </div>
      )}

      {/* ================================================================ */}
      {/* EMPTY STATE: Calm, Uncluttered First-Run Workspace               */}
      {/* ================================================================ */}
      {!selectedDir ? (
        <div className="flex-1 flex flex-col items-center justify-center p-10">
          <div className="w-full max-w-lg text-center space-y-6">
            <div className="space-y-2">
              <h1 className={`text-[22px] font-semibold tracking-[-0.02em] ${textPrimary}`}>
                Choose a folder to organize
              </h1>
              <p className={`text-[13px] leading-relaxed ${textMuted}`}>
                Preview where every file will go before anything changes on disk. Every move is reversible.
              </p>
            </div>

            <div className="flex items-center justify-center gap-3">
              <button
                onClick={handleBrowseFolder}
                className="h-9 px-5 rounded-[7px] bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white text-[13px] font-medium inline-flex items-center gap-2 transition-all shadow-[0_1px_2px_rgba(37,99,235,0.25)]"
              >
                <FolderOpen className="h-4 w-4" />
                <span>Choose folder…</span>
              </button>
              <span className={`text-[12px] ${textMuted}`}>or drop one anywhere</span>
            </div>

            {quickFolders.length > 0 && (
              <div className={`pt-6 border-t ${borderSoft} space-y-2.5`}>
                <p className={`text-[11.5px] font-medium ${textMuted}`}>Quick access</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {quickFolders.map(qf => (
                    <button
                      key={qf.id}
                      onClick={() => onSelectDir(qf.path)}
                      title={qf.path}
                      className={`h-8 px-3.5 rounded-[7px] border text-[12.5px] font-medium inline-flex items-center gap-2 transition-colors active:scale-[0.99] ${controlBtn}`}
                    >
                      <Folder className="h-3.5 w-3.5 text-amber-500" />
                      <span>{qf.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {customRecents.length > 0 && (
              <div className="space-y-1.5">
                <p className={`text-[11.5px] font-medium ${textMuted}`}>Recent</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {customRecents.map(dir => {
                    const name = dir.split(/[/\\]/).filter(Boolean).pop() || dir;
                    return (
                      <button
                        key={dir}
                        onClick={() => onSelectDir(dir)}
                        title={dir}
                        className={`h-7 px-2.5 rounded-[6px] text-[12px] inline-flex items-center gap-1.5 transition-colors ${
                          isDarkMode
                            ? 'text-[#a1a7b3] hover:text-white hover:bg-white/[0.06]'
                            : 'text-[#52524e] hover:text-[#171717] hover:bg-black/[0.05]'
                        }`}
                      >
                        <Clock className="h-3 w-3 opacity-60" />
                        <span>{name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ================================================================ */
        /* ACTIVE FOLDER WORKBENCH: One Header + Clean Table + Action Bar   */
        /* ================================================================ */
        <>
          {/* Single Clean Folder Header */}
          <div className={`px-5 py-3 border-b flex items-center justify-between gap-4 shrink-0 ${borderSoft}`}>
            {/* Left: Folder Switcher + Quiet Active Config Summary */}
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative" ref={folderMenuRef}>
                <button
                  onClick={() => !isExecuting && setShowFolderMenu(v => !v)}
                  disabled={isExecuting}
                  title={selectedDir}
                  className={`flex items-center gap-2 px-2.5 py-1.5 -ml-2.5 rounded-[7px] transition-colors disabled:opacity-50 ${
                    isDarkMode ? 'hover:bg-white/[0.06]' : 'hover:bg-black/[0.04]'
                  }`}
                >
                  <Folder className="h-4 w-4 text-amber-500 shrink-0" />
                  <span className={`text-[15px] font-semibold tracking-[-0.015em] truncate max-w-[260px] ${textPrimary}`}>
                    {folderDisplayName}
                  </span>
                  <ChevronDown className={`h-3.5 w-3.5 ${textMuted} shrink-0`} />
                </button>

                {/* Folder Switcher Popover */}
                {showFolderMenu && (
                  <div className={`absolute left-0 top-full mt-1.5 w-[340px] rounded-[8px] border shadow-xl z-40 p-2.5 space-y-2.5 ${
                    isDarkMode
                      ? 'bg-[#1a1d24] border-[#2d313b] text-[#eceef2]'
                      : 'bg-white border-[#e2e2dd] text-[#171717]'
                  }`}>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={addressInput}
                        onChange={(e) => setAddressInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && commitAddressBar()}
                        placeholder="Paste folder path and press Enter..."
                        className={`flex-1 h-8 px-2.5 rounded-[6px] border text-[12px] font-mono focus:outline-none ${inputStyle}`}
                      />
                      <button
                        onClick={handleBrowseFolder}
                        className={`h-8 px-2.5 rounded-[6px] border text-[12px] font-medium shrink-0 ${controlBtn}`}
                      >
                        Browse…
                      </button>
                    </div>

                    {quickFolders.length > 0 && (
                      <div className="space-y-0.5">
                        <div className={`px-2 py-1 text-[11px] font-medium ${textMuted}`}>Quick access</div>
                        {quickFolders.map(qf => (
                          <button
                            key={qf.id}
                            onClick={() => {
                              setShowFolderMenu(false);
                              if (qf.path === selectedDir) handleScan(qf.path);
                              else onSelectDir(qf.path);
                            }}
                            className={`w-full px-2 h-7.5 rounded-[5px] text-[12.5px] flex items-center justify-between transition-colors ${
                              qf.path.toLowerCase() === selectedDir.toLowerCase()
                                ? isDarkMode ? 'bg-blue-500/15 text-blue-300 font-medium' : 'bg-blue-50 text-blue-700 font-medium'
                                : isDarkMode ? 'hover:bg-white/[0.05]' : 'hover:bg-black/[0.04]'
                            }`}
                          >
                            <span className="flex items-center gap-2 truncate">
                              <Folder className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                              <span className="truncate">{qf.label}</span>
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              {watchedDirLowerSet.has(qf.path.toLowerCase()) && (
                                <Radio className="h-3 w-3 text-emerald-500" />
                              )}
                              {recipeDirLowerSet.has(qf.path.toLowerCase()) && (
                                <Bookmark className="h-3 w-3 text-blue-500" />
                              )}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {customRecents.length > 0 && (
                      <div className={`pt-1.5 border-t ${borderSoft} space-y-0.5`}>
                        <div className={`px-2 py-1 text-[11px] font-medium ${textMuted}`}>Recent</div>
                        {customRecents.map(dir => {
                          const name = dir.split(/[/\\]/).filter(Boolean).pop() || dir;
                          return (
                            <button
                              key={dir}
                              onClick={() => {
                                setShowFolderMenu(false);
                                if (dir === selectedDir) handleScan(dir);
                                else onSelectDir(dir);
                              }}
                              title={dir}
                              className={`w-full px-2 h-7 rounded-[5px] text-[12px] flex items-center gap-2 truncate transition-colors ${
                                isDarkMode ? 'hover:bg-white/[0.05]' : 'hover:bg-black/[0.04]'
                              }`}
                            >
                              <Clock className={`h-3 w-3 shrink-0 ${textMuted}`} />
                              <span className="truncate">{name}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className={`pt-2 border-t ${borderSoft} flex items-center justify-between gap-2`}>
                      <button
                        onClick={() => {
                          setShowFolderMenu(false);
                          window.sentinelAPI?.openPathInExplorer?.(selectedDir);
                        }}
                        className={`h-7 px-2 rounded-[5px] text-[11.5px] inline-flex items-center gap-1.5 transition-colors ${
                          isDarkMode ? 'text-[#a1a7b3] hover:bg-white/[0.05]' : 'text-[#52524e] hover:bg-black/[0.04]'
                        }`}
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>Open in Explorer</span>
                      </button>
                      <button
                        onClick={() => {
                          setShowFolderMenu(false);
                          handleScan(selectedDir, destinationDir, includeSubfolders, dateStrategy, dateSource);
                        }}
                        className={`h-7 px-2 rounded-[5px] text-[11.5px] inline-flex items-center gap-1.5 transition-colors ${
                          isDarkMode ? 'text-[#a1a7b3] hover:bg-white/[0.05]' : 'text-[#52524e] hover:bg-black/[0.04]'
                        }`}
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Rescan</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Quiet clickable summary of current settings */}
              <button
                onClick={() => setShowOptions(v => !v)}
                className={`hidden md:inline-flex items-center gap-1.5 text-[12px] truncate max-w-[340px] transition-colors ${textMuted} ${
                  isDarkMode ? 'hover:text-[#eceef2]' : 'hover:text-[#171717]'
                }`}
                title="Click to adjust sorting profile, folder structure, destination, or tools"
              >
                <span className="truncate">
                  {activeProfileName} · {STRATEGY_LABELS[dateStrategy]} · {destinationDir ? `To ${destinationDir.split(/[/\\]/).pop()}` : 'In-place'}
                </span>
              </button>
            </div>

            {/* Right: Filter + View Mode + Options Toggle */}
            <div className="flex items-center gap-2 shrink-0">
              <div className="relative w-44">
                <Search className={`h-3.5 w-3.5 absolute left-2.5 top-2 ${textMuted}`} />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="Filter… (Ctrl+F)"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className={`w-full h-7.5 pl-8 pr-6 rounded-[6px] border text-[12px] focus:outline-none ${inputStyle}`}
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className={`absolute right-2 top-2 ${textMuted} hover:text-current`}
                    aria-label="Clear filter"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className={`flex items-center rounded-[6px] p-0.5 border ${
                isDarkMode ? 'bg-[#111214] border-[#262930]' : 'bg-[#f2f2ef] border-[#e5e5e1]'
              }`}>
                <button
                  onClick={() => setViewMode('table')}
                  className={`h-6.5 px-2.5 rounded-[5px] text-[11.5px] flex items-center gap-1.5 transition-colors ${
                    viewMode === 'table'
                      ? isDarkMode ? 'bg-[#22252d] text-white font-medium' : 'bg-white text-[#171717] font-medium shadow-2xs'
                      : textMuted
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                  <span>List</span>
                </button>
                <button
                  onClick={() => setViewMode('tree')}
                  className={`h-6.5 px-2.5 rounded-[5px] text-[11.5px] flex items-center gap-1.5 transition-colors ${
                    viewMode === 'tree'
                      ? isDarkMode ? 'bg-[#22252d] text-white font-medium' : 'bg-white text-[#171717] font-medium shadow-2xs'
                      : textMuted
                  }`}
                >
                  <FolderTree className="h-3.5 w-3.5" />
                  <span>Folders</span>
                </button>
              </div>

              <button
                onClick={() => setShowOptions(v => !v)}
                className={`relative h-7.5 px-3 rounded-[6px] border text-[12px] font-medium flex items-center gap-1.5 transition-colors ${
                  showOptions
                    ? isDarkMode
                      ? 'bg-[#232732] border-blue-500/50 text-white'
                      : 'bg-blue-50 border-blue-300 text-blue-700'
                    : controlBtn
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Options</span>
                {hasCustomOptions && !showOptions && (
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
                )}
              </button>
            </div>
          </div>

          {/* Inline Notification Strip (only shown when there is an actual message) */}
          {statusMessage && !isExecuting && (
            <div className={`px-5 py-1.5 border-b flex items-center justify-between text-[12px] shrink-0 ${
              statusMessage.type === 'error'
                ? isDarkMode ? 'bg-rose-950/35 border-rose-900/50 text-rose-200' : 'bg-rose-50 border-rose-200 text-rose-800'
                : statusMessage.type === 'success'
                  ? isDarkMode ? 'bg-emerald-950/30 border-emerald-900/50 text-emerald-200' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : isDarkMode ? 'bg-[#121418] border-[#24272f] text-[#a1a7b3]' : 'bg-[#fafaf9] border-[#e8e8e5] text-[#52524e]'
            }`}>
              <div className="flex items-center gap-2 truncate">
                {statusMessage.type === 'error' ? (
                  <AlertCircle className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
                <span className="truncate">{statusMessage.text}</span>
              </div>
              <div className="flex items-center gap-3 shrink-0 ml-4">
                {lastSession && statusMessage.type === 'success' && (
                  <button
                    onClick={() => onUndoClick(lastSession.sessionId)}
                    className="text-[11.5px] font-medium underline underline-offset-2 hover:opacity-80 inline-flex items-center gap-1"
                  >
                    <Undo2 className="h-3 w-3" />
                    Undo in History
                  </button>
                )}
                <button
                  onClick={() => setStatusMessage(null)}
                  className="opacity-60 hover:opacity-100"
                  aria-label="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Main Area: Single Clean Canvas + Collapsible Options Drawer */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* Left/Main Content Column */}
            <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
              {/* Quiet Status Filter Strip */}
              <div className={`px-5 h-9 border-b flex items-center justify-between text-[12px] shrink-0 ${surfaceSub} ${borderSoft}`}>
                <div className="flex items-center gap-1">
                  {([
                    { id: 'all', label: 'All', count: candidates.length },
                    { id: 'needs-action', label: 'To move', count: needsActionCount },
                    { id: 'organized', label: 'Already sorted', count: organizedCount },
                  ] as const).map(tab => {
                    const active = statusFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        onClick={() => setStatusFilter(tab.id)}
                        className={`px-2.5 h-6.5 rounded-[5px] text-[12px] inline-flex items-center gap-1.5 transition-colors tabular-nums ${
                          active
                            ? isDarkMode ? 'bg-[#22252d] text-white font-medium' : 'bg-white text-[#171717] font-medium shadow-2xs ring-1 ring-black/[0.06]'
                            : `${textMuted} ${isDarkMode ? 'hover:text-[#eceef2]' : 'hover:text-[#171717]'}`
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span className="text-[11px] opacity-65">{tab.count}</span>
                      </button>
                    );
                  })}
                </div>

                <div className={`flex items-center gap-3 text-[11.5px] ${textMuted}`}>
                  {needsActionCount > 0 && (
                    <button
                      onClick={handleSelectNeedsAction}
                      className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                    >
                      Select unorganized
                    </button>
                  )}
                  <button
                    onClick={() => toggleSelectAll(!allVisibleSelected)}
                    className={isDarkMode ? 'hover:text-white' : 'hover:text-[#171717]'}
                  >
                    {allVisibleSelected ? 'Deselect all' : 'Select all'}
                  </button>
                </div>
              </div>

              {/* File Preview Area */}
              <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
                {isScanning && (
                  <div className={`absolute inset-0 z-20 flex items-center justify-center backdrop-blur-[1px] ${
                    isDarkMode ? 'bg-[#16181c]/75' : 'bg-white/80'
                  }`}>
                    <div className={`px-4 py-2.5 rounded-[8px] border shadow-sm flex items-center gap-2.5 text-[12.5px] font-medium ${
                      isDarkMode ? 'bg-[#1a1d24] border-[#2d313b] text-[#eceef2]' : 'bg-white border-[#e2e2dd] text-[#171717]'
                    }`}>
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
                      <span>Scanning folder…</span>
                    </div>
                  </div>
                )}

                {viewMode === 'table' ? (
                  <div
                    ref={tableContainerRef}
                    onScroll={handleTableScroll}
                    className="flex-1 overflow-auto"
                  >
                    {filteredCandidates.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center p-10 text-center">
                        <p className={`text-[13px] font-medium ${textPrimary}`}>
                          {candidates.length === 0 ? 'No loose files found' : 'No files match this filter'}
                        </p>
                        <p className={`text-[12px] mt-1 ${textMuted}`}>
                          {candidates.length === 0
                            ? 'Everything in this folder is empty or protected.'
                            : 'Try clearing the search box or switching the filter above.'}
                        </p>
                        {(searchQuery || statusFilter !== 'all') && (
                          <button
                            onClick={() => {
                              setSearchQuery('');
                              setStatusFilter('all');
                            }}
                            className={`mt-3 h-7.5 px-3 rounded-[6px] border text-[12px] font-medium ${controlBtn}`}
                          >
                            Reset filters
                          </button>
                        )}
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse select-none">
                        <thead className={`sticky top-0 z-10 h-8 border-b text-[11.5px] font-medium ${
                          isDarkMode ? 'bg-[#16181c] border-[#24272f] text-[#8b919e]' : 'bg-white border-[#e8e8e5] text-[#6b6b67]'
                        }`}>
                          <tr>
                            <th className="w-11 pl-5 pr-2">
                              <input
                                type="checkbox"
                                checked={allVisibleSelected}
                                onChange={(e) => toggleSelectAll(e.target.checked)}
                                aria-label="Select all visible files"
                                className="rounded-[3px] border-neutral-300 text-blue-600 h-3.5 w-3.5"
                              />
                            </th>
                            <th onClick={() => handleSort('name')} className="px-3 cursor-pointer hover:text-current">
                              <span className="inline-flex items-center gap-1">
                                File
                                {sortField === 'name' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-blue-500" /> : <ArrowDown className="h-3 w-3 text-blue-500" />)}
                              </span>
                            </th>
                            <th onClick={() => handleSort('target')} className="px-3 cursor-pointer hover:text-current">
                              <span className="inline-flex items-center gap-1">
                                Destination
                                {sortField === 'target' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-blue-500" /> : <ArrowDown className="h-3 w-3 text-blue-500" />)}
                              </span>
                            </th>
                            <th onClick={() => handleSort('date')} className="px-3 w-28 text-right cursor-pointer hover:text-current">
                              <span className="inline-flex items-center justify-end gap-1">
                                {sortField === 'date' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-blue-500" /> : <ArrowDown className="h-3 w-3 text-blue-500" />)}
                                Date
                              </span>
                            </th>
                            <th onClick={() => handleSort('size')} className="px-3 w-24 text-right cursor-pointer hover:text-current">
                              <span className="inline-flex items-center justify-end gap-1">
                                {sortField === 'size' && (sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-blue-500" /> : <ArrowDown className="h-3 w-3 text-blue-500" />)}
                                Size
                              </span>
                            </th>
                            <th className="w-10 pr-4" />
                          </tr>
                        </thead>
                        <tbody className={`divide-y text-[12.5px] ${
                          isDarkMode ? 'divide-[#1f2229] text-[#eceef2]' : 'divide-[#f0f0ed] text-[#171717]'
                        }`}>
                          {virtualWindow.topPad > 0 && (
                            <tr aria-hidden="true" className="border-0">
                              <td colSpan={6} style={{ height: virtualWindow.topPad, padding: 0, border: 0 }} />
                            </tr>
                          )}
                          {virtualWindow.rows.map(c => {
                            const isInPlace = c.status === 'organized' || c.alreadyOrganized;
                            const targetDisplay = (c.proposedFolder || 'Root').replace(/\//g, '\\');

                            return (
                              <tr
                                key={c.id}
                                onClick={() => toggleCandidate(c.id)}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  window.sentinelAPI?.openPathInExplorer?.(c.originalPath);
                                }}
                                className={`group h-[40px] cursor-default transition-colors ${
                                  c.selected
                                    ? isDarkMode ? 'bg-blue-500/[0.07] hover:bg-blue-500/[0.11]' : 'bg-blue-50/50 hover:bg-blue-50/80'
                                    : isDarkMode ? 'hover:bg-white/[0.03] opacity-60' : 'hover:bg-black/[0.02] opacity-60'
                                }`}
                              >
                                <td className="pl-5 pr-2" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="checkbox"
                                    checked={c.selected}
                                    onChange={() => toggleCandidate(c.id)}
                                    aria-label={`Select ${c.name}`}
                                    className="rounded-[3px] border-neutral-300 text-blue-600 h-3.5 w-3.5"
                                  />
                                </td>
                                <td className="px-3 max-w-[320px]">
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    {getFileIcon(c.name)}
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span className="truncate font-medium" title={c.name}>{c.name}</span>
                                        {c.collision && (
                                          <span className={`text-[10px] px-1.5 py-0.5 leading-none rounded-[4px] shrink-0 font-medium ${
                                            isDarkMode ? 'bg-amber-500/15 text-amber-300' : 'bg-amber-100 text-amber-800'
                                          }`}>
                                            Auto-rename
                                          </span>
                                        )}
                                      </div>
                                      {(c.sourceDomain || (c.isNested && c.currentSubfolder)) && (
                                        <div className={`flex items-center gap-2 text-[11px] truncate leading-tight ${textMuted}`}>
                                          {c.sourceDomain && (
                                            <span
                                              className="inline-flex items-center gap-1 text-blue-600/90 dark:text-blue-400/90 shrink-0"
                                              title={c.sourceUrl ? `Downloaded from ${c.sourceUrl}` : `Downloaded from ${c.sourceDomain}`}
                                            >
                                              <Globe className="h-2.5 w-2.5 shrink-0" />
                                              <span>{c.sourceDomain}</span>
                                            </span>
                                          )}
                                          {c.isNested && c.currentSubfolder && (
                                            <span className="font-mono truncate">
                                              {c.sourceDomain ? '· ' : ''}from {c.currentSubfolder.replace(/\//g, '\\')}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td
                                  className="px-3 max-w-[300px]"
                                  title={`${targetDisplay} · Matched rule: ${c.ruleName}`}
                                >
                                  {isInPlace ? (
                                    <span className={`inline-flex items-center gap-1.5 text-[12px] ${
                                      isDarkMode ? 'text-emerald-400/90' : 'text-emerald-700'
                                    }`}>
                                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                      <span className="truncate font-mono text-[11.5px]">{targetDisplay}</span>
                                    </span>
                                  ) : (
                                    <div className={`flex items-center gap-1.5 truncate font-mono text-[11.5px] ${
                                      isDarkMode ? 'text-[#c2c7d1]' : 'text-[#3f3f3c]'
                                    }`}>
                                      <ArrowRight className={`h-3 w-3 shrink-0 ${textMuted}`} />
                                      <span className="truncate">{targetDisplay}</span>
                                    </div>
                                  )}
                                </td>
                                <td className={`px-3 text-right tabular-nums text-[12px] ${textMuted}`}>
                                  {(c.effectiveDateIso || c.createdIso || c.modifiedIso).slice(0, 10)}
                                </td>
                                <td className={`px-3 text-right tabular-nums text-[12px] ${textMuted}`}>
                                  {formatSize(c.sizeBytes)}
                                </td>
                                <td className="pr-4 text-right" onClick={(e) => e.stopPropagation()}>
                                  {window.sentinelAPI?.openPathInExplorer && (
                                    <button
                                      onClick={() => window.sentinelAPI.openPathInExplorer(c.originalPath)}
                                      className={`p-1 rounded-[4px] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity ${
                                        isDarkMode ? 'text-[#8b919e] hover:text-white hover:bg-white/[0.08]' : 'text-[#8a8a85] hover:text-[#171717] hover:bg-black/[0.06]'
                                      }`}
                                      title="Reveal in File Explorer"
                                      aria-label={`Reveal ${c.name} in Explorer`}
                                    >
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                          {virtualWindow.bottomPad > 0 && (
                            <tr aria-hidden="true" className="border-0">
                              <td colSpan={6} style={{ height: virtualWindow.bottomPad, padding: 0, border: 0 }} />
                            </tr>
                          )}
                        </tbody>
                      </table>
                    )}
                  </div>
                ) : (
                  /* Clean Grouped Folders View */
                  <div className="flex-1 overflow-y-auto">
                    <div className={`px-5 py-2 border-b flex items-center gap-2 text-[11.5px] ${borderSoft} ${surfaceSub}`}>
                      <span className={textMuted}>Group by:</span>
                      {(['folder', 'category', 'date'] as const).map(mode => (
                        <button
                          key={mode}
                          onClick={() => setGroupBy(mode)}
                          className={`px-2 py-0.5 rounded-[5px] capitalize transition-colors ${
                            groupBy === mode
                              ? 'bg-blue-600 text-white font-medium'
                              : `${textMuted} ${isDarkMode ? 'hover:bg-white/[0.06]' : 'hover:bg-black/[0.05]'}`
                          }`}
                        >
                          {mode === 'folder' ? 'Target folder' : mode}
                        </button>
                      ))}
                    </div>

                    <div className={`divide-y ${isDarkMode ? 'divide-[#22252c]' : 'divide-[#ededeb]'}`}>
                      {groupedCandidates.map(grp => {
                        const isExpanded = expandedTreeFolders.has(grp.folder);
                        return (
                          <div key={grp.folder}>
                            <div className={`h-10 px-5 flex items-center justify-between transition-colors ${
                              isDarkMode ? 'bg-[#14161b] hover:bg-[#1a1d24]' : 'bg-[#fafaf9] hover:bg-[#f4f4f1]'
                            }`}>
                              <div className="flex items-center gap-2.5 min-w-0">
                                <button
                                  onClick={() => toggleTreeFolderExpand(grp.folder)}
                                  className={textMuted}
                                  aria-label={isExpanded ? 'Collapse folder' : 'Expand folder'}
                                >
                                  {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                                </button>
                                <input
                                  type="checkbox"
                                  checked={grp.allSelected}
                                  onChange={(e) => toggleFolderSelection(grp.folder, e.target.checked)}
                                  className="rounded-[3px] border-neutral-300 text-blue-600 h-3.5 w-3.5"
                                />
                                <Folder className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                                <span className={`text-[12.5px] font-medium truncate font-mono ${textPrimary}`}>
                                  {grp.folder}
                                </span>
                                <span className={`text-[11.5px] tabular-nums ${textMuted}`}>
                                  {grp.items.length}
                                </span>
                              </div>
                              <span className={`text-[11.5px] tabular-nums ${textMuted}`}>
                                {formatSize(grp.size)}
                              </span>
                            </div>

                            {isExpanded && (
                              <div className={`divide-y ${isDarkMode ? 'divide-[#1f2229]' : 'divide-[#f2f2ef]'}`}>
                                {grp.items.map(file => (
                                  <div
                                    key={file.id}
                                    onClick={() => toggleCandidate(file.id)}
                                    className={`group h-9 pl-12 pr-5 flex items-center justify-between text-[12.5px] cursor-default transition-colors ${
                                      file.selected
                                        ? isDarkMode ? 'hover:bg-white/[0.03]' : 'hover:bg-black/[0.02]'
                                        : 'opacity-55 hover:opacity-85'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0 pr-4">
                                      <input
                                        type="checkbox"
                                        checked={file.selected}
                                        onChange={() => toggleCandidate(file.id)}
                                        onClick={(e) => e.stopPropagation()}
                                        className="rounded-[3px] border-neutral-300 text-blue-600 h-3.5 w-3.5"
                                      />
                                      {getFileIcon(file.name)}
                                      <span className="truncate" title={file.name}>{file.name}</span>
                                    </div>
                                    <div className={`flex items-center gap-3 shrink-0 text-[12px] tabular-nums ${textMuted}`}>
                                      <span>{(file.effectiveDateIso || file.createdIso || file.modifiedIso).slice(0, 10)}</span>
                                      <span className="w-16 text-right">{formatSize(file.sizeBytes)}</span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Collapsible Right-Side Options Drawer (Clean Progressive Disclosure) */}
            {showOptions && (
              <aside className={`w-[300px] shrink-0 border-l overflow-y-auto p-4 space-y-5 ${surfaceSub} ${borderSoft}`}>
                <div className="flex items-center justify-between">
                  <span className={`text-[13px] font-semibold ${textPrimary}`}>Organization options</span>
                  <button
                    onClick={() => setShowOptions(false)}
                    className={`p-1 rounded-[5px] ${textMuted} ${isDarkMode ? 'hover:bg-white/[0.06]' : 'hover:bg-black/[0.05]'}`}
                    aria-label="Close options"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Group 1: Sorting Rules */}
                <div className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label className={`block text-[11.5px] font-medium ${textMuted}`}>Rule profile</label>
                    <select
                      value={activeProfileId}
                      disabled={isExecuting}
                      onChange={(e) => onSelectProfile(e.target.value)}
                      className={`w-full h-8 px-2.5 rounded-[6px] border text-[12.5px] focus:outline-none disabled:opacity-50 ${inputStyle}`}
                    >
                      {profiles.map(p => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className={`block text-[11.5px] font-medium ${textMuted}`}>Folder structure</label>
                    <select
                      value={dateStrategy}
                      disabled={isExecuting}
                      onChange={(e) => setDateStrategy(e.target.value as DateStrategy)}
                      className={`w-full h-8 px-2.5 rounded-[6px] border text-[12.5px] focus:outline-none disabled:opacity-50 ${inputStyle}`}
                    >
                      <optgroup label="Category first">
                        <option value="category-year-month">Category \ YYYY-MM - Month</option>
                        <option value="category-month-year">Category \ Month YYYY</option>
                        <option value="category-date">Category \ YYYY-MM</option>
                        <option value="category-exact-date">Category \ YYYY-MM-DD</option>
                        <option value="category-year-quarter">Category \ YYYY-Quarter</option>
                      </optgroup>
                      <optgroup label="Date first">
                        <option value="year-month-category">YYYY-MM - Month \ Category</option>
                        <option value="year-quarter-category">YYYY-Quarter \ Category</option>
                        <option value="year-month">YYYY-MM - Month</option>
                        <option value="month-year">Month YYYY</option>
                        <option value="exact-date">YYYY-MM-DD</option>
                        <option value="year-quarter">YYYY-Quarter</option>
                      </optgroup>
                      <optgroup label="Simple">
                        <option value="category-only">Category only</option>
                        <option value="flatten">Flatten all to root</option>
                      </optgroup>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className={`block text-[11.5px] font-medium ${textMuted}`}>Date source</label>
                    <select
                      value={dateSource}
                      disabled={isExecuting}
                      onChange={(e) => setDateSource(e.target.value as DateSource)}
                      className={`w-full h-8 px-2.5 rounded-[6px] border text-[12.5px] focus:outline-none disabled:opacity-50 ${inputStyle}`}
                    >
                      <option value="created">Date created / downloaded</option>
                      <option value="smart">Smart (filename date → created)</option>
                      <option value="modified">Date modified</option>
                    </select>
                  </div>

                  <label className={`flex items-center justify-between pt-1 cursor-pointer ${isExecuting ? 'opacity-50' : ''}`}>
                    <span className={`text-[12.5px] ${textPrimary}`}>Include subfolders</span>
                    <input
                      type="checkbox"
                      disabled={isExecuting}
                      checked={includeSubfolders}
                      onChange={(e) => setIncludeSubfolders(e.target.checked)}
                      className="rounded-[3px] border-neutral-300 text-blue-600 h-4 w-4"
                    />
                  </label>

                  <div className="space-y-1.5">
                    <label className={`block text-[11.5px] font-medium ${textMuted}`}>Destination</label>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={handleBrowseDestination}
                        disabled={isExecuting}
                        className={`flex-1 h-8 px-2.5 rounded-[6px] border text-[12px] flex items-center gap-2 truncate disabled:opacity-50 ${controlBtn}`}
                      >
                        <FolderPlus className={`h-3.5 w-3.5 shrink-0 ${textMuted}`} />
                        <span className="truncate">
                          {destinationDir ? destinationDir.split(/[/\\]/).pop() : 'Organize in-place'}
                        </span>
                      </button>
                      {destinationDir && (
                        <button
                          onClick={() => {
                            setDestinationDir('');
                          }}
                          disabled={isExecuting}
                          className={`h-8 w-8 rounded-[6px] border flex items-center justify-center shrink-0 ${controlBtn}`}
                          title="Reset to in-place"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Per-Folder Saved Recipe */}
                  <div className={`pt-2 border-t ${borderSoft}`}>
                    {currentFolderRecipe ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-blue-600 dark:text-blue-400">
                          <Bookmark className="h-3 w-3" />
                          <span>Recipe saved</span>
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={handleSaveRecipe}
                            disabled={isExecuting}
                            className={`h-6.5 px-2 rounded-[5px] border text-[11px] font-medium ${controlBtn}`}
                          >
                            Update
                          </button>
                          <button
                            onClick={handleDeleteRecipe}
                            disabled={isExecuting}
                            className={`h-6.5 px-2 rounded-[5px] text-[11px] ${textMuted} hover:text-rose-500`}
                          >
                            Forget
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        onClick={handleSaveRecipe}
                        disabled={isExecuting}
                        className={`w-full h-8 px-2.5 rounded-[6px] border text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 ${controlBtn}`}
                      >
                        <Bookmark className="h-3.5 w-3.5 text-blue-500" />
                        <span>Save recipe for this folder</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Group 2: Folder Tools */}
                <div className={`pt-4 border-t ${borderSoft} space-y-2`}>
                  <div className={`text-[11.5px] font-medium mb-2 ${textMuted}`}>Folder tools</div>

                  <button
                    onClick={toggleSentinelWatch}
                    disabled={isExecuting}
                    className={`w-full h-8.5 px-3 rounded-[6px] border text-[12px] font-medium flex items-center justify-between transition-colors disabled:opacity-50 ${
                      isCurrentDirWatched
                        ? isDarkMode
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : controlBtn
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Radio className={`h-3.5 w-3.5 ${isCurrentDirWatched ? 'animate-pulse' : textMuted}`} />
                      <span>{isCurrentDirWatched ? 'Watching this folder' : 'Watch this folder'}</span>
                    </span>
                    <span className="text-[11px] opacity-75">
                      {isCurrentDirWatched ? 'Stop' : 'Off'}
                    </span>
                  </button>

                  <label className="flex items-center justify-between py-1 px-0.5 cursor-pointer">
                    <span className={`text-[11.5px] ${textMuted}`}>Keep watching in system tray</span>
                    <input
                      type="checkbox"
                      checked={minimizeToTray}
                      onChange={(e) => handleToggleMinimizeToTray(e.target.checked)}
                      className="rounded-[3px] border-neutral-300 text-blue-600 h-3.5 w-3.5"
                    />
                  </label>

                  <button
                    onClick={handleOpenProtectedModal}
                    className={`w-full h-8.5 px-3 rounded-[6px] border text-[12px] font-medium flex items-center justify-between transition-colors ${controlBtn}`}
                  >
                    <span className="flex items-center gap-2">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Protected folders</span>
                    </span>
                    <span className={`text-[11.5px] tabular-nums ${textMuted}`}>
                      {protectedFolders.length}
                    </span>
                  </button>

                  <button
                    onClick={handleOpenJanitor}
                    disabled={isExecuting}
                    className={`w-full h-8.5 px-3 rounded-[6px] border text-[12px] font-medium flex items-center justify-between transition-colors disabled:opacity-50 ${controlBtn}`}
                  >
                    <span className="flex items-center gap-2">
                      <Trash2 className={`h-3.5 w-3.5 ${textMuted}`} />
                      <span>Clean empty folders</span>
                    </span>
                  </button>
                </div>
              </aside>
            )}
          </div>

          {/* Sticky Bottom Action Bar (Single Clear Call-to-Action) */}
          <div className={`px-5 h-13 border-t flex items-center justify-between gap-4 shrink-0 ${surfaceSub} ${borderSoft}`}>
            {isExecuting && progress ? (
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-blue-600 shrink-0" />
                <span className={`text-[12.5px] truncate ${textPrimary}`}>{progress.currentFile}</span>
                <div className="w-44 h-1.5 bg-neutral-200 dark:bg-neutral-800 rounded-full overflow-hidden shrink-0 ml-auto">
                  <div className="bg-blue-600 h-full transition-all" style={{ width: `${progress.percentage}%` }} />
                </div>
                <span className={`text-[12px] font-mono tabular-nums shrink-0 ${textMuted}`}>
                  {progress.percentage}%
                </span>
              </div>
            ) : (
              <>
                <div className={`flex items-center gap-3 text-[12.5px] tabular-nums min-w-0 ${textMuted}`}>
                  <span>
                    <strong className={`font-medium ${textPrimary}`}>{selectedCount.toLocaleString()}</strong> of {candidates.length.toLocaleString()} selected
                    {selectedCount > 0 ? ` · ${formatSize(selectedBytes)}` : ''}
                  </span>
                  {protectedFolders.length > 0 && (
                    <button
                      onClick={handleOpenProtectedModal}
                      className="text-[12px] text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 shrink-0"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>{protectedFolders.length} protected</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {lastSession && (
                    <button
                      onClick={() => onUndoClick(lastSession.sessionId)}
                      className={`h-8 px-3 rounded-[6px] border text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors ${controlBtn}`}
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      <span>Undo last</span>
                    </button>
                  )}
                  <button
                    onClick={handleExecute}
                    disabled={isExecuting || selectedCount === 0}
                    className="h-8 px-4 rounded-[6px] bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white font-medium text-[12.5px] inline-flex items-center gap-1.5 transition-all disabled:opacity-40 disabled:pointer-events-none tabular-nums shadow-[0_1px_2px_rgba(37,99,235,0.25)]"
                  >
                    <span>Organize {selectedCount > 0 ? `${selectedCount.toLocaleString()} file${selectedCount === 1 ? '' : 's'}` : ''}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {/* Empty Folder Janitor Dialog */}
      {showJanitorModal && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setShowJanitorModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`border rounded-[10px] w-full max-w-md shadow-xl overflow-hidden ${
              isDarkMode ? 'bg-[#1a1d24] border-[#2d313b] text-[#eceef2]' : 'bg-white border-[#e2e2dd] text-[#171717]'
            }`}
          >
            <div className={`px-4 py-3 border-b flex items-center justify-between ${borderSoft}`}>
              <h3 className="text-[13px] font-semibold">Clean empty folders</h3>
              <button onClick={() => setShowJanitorModal(false)} className={textMuted}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4">
              {isScanningEmpty ? (
                <div className={`py-6 text-center text-[12.5px] ${textMuted}`}>Scanning for empty subfolders…</div>
              ) : emptyFolders.length === 0 ? (
                <div className="py-6 text-center text-[12.5px] text-emerald-600 dark:text-emerald-400 font-medium">
                  No empty subfolders found.
                </div>
              ) : (
                <>
                  <p className={`text-[12.5px] mb-2.5 ${textMuted}`}>
                    Found <strong className={textPrimary}>{emptyFolders.length}</strong> empty subfolder{emptyFolders.length === 1 ? '' : 's'} safe to remove:
                  </p>
                  <div className={`max-h-48 overflow-y-auto border rounded-[6px] p-2.5 space-y-1 font-mono text-[11.5px] ${surfaceSub} ${borderSoft}`}>
                    {emptyFolders.map(f => (
                      <div key={f.path} className={`truncate ${textPrimary}`}>\{f.relativePath}</div>
                    ))}
                  </div>
                </>
              )}
              <div className={`flex items-center justify-end gap-2 mt-4 pt-3 border-t ${borderSoft}`}>
                <button
                  onClick={() => setShowJanitorModal(false)}
                  className={`h-8 px-3 rounded-[6px] border text-[12px] ${controlBtn}`}
                >
                  Close
                </button>
                {emptyFolders.length > 0 && (
                  <button
                    onClick={handlePurgeEmptyFolders}
                    disabled={isPurgingEmpty}
                    className="h-8 px-3.5 rounded-[6px] bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-medium"
                  >
                    {isPurgingEmpty ? 'Removing…' : `Remove ${emptyFolders.length}`}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Protected & Excluded Folders Dialog */}
      {showProtectedModal && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setShowProtectedModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`border rounded-[10px] w-full max-w-lg shadow-xl overflow-hidden ${
              isDarkMode ? 'bg-[#1a1d24] border-[#2d313b] text-[#eceef2]' : 'bg-white border-[#e2e2dd] text-[#171717]'
            }`}
          >
            <div className={`px-4 py-3 border-b flex items-center justify-between ${borderSoft}`}>
              <h3 className="text-[13px] font-semibold">Protected &amp; excluded folders</h3>
              <button onClick={() => setShowProtectedModal(false)} className={textMuted}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto">
              <div>
                <p className={`text-[12px] font-medium mb-1 ${textPrimary}`}>
                  Auto-protected in current folder ({protectedFolders.length})
                </p>
                <p className={`text-[11.5px] mb-2 ${textMuted}`}>
                  Intact coding projects, Git repositories, games, and portable apps are automatically left untouched.
                </p>
                {protectedFolders.length === 0 ? (
                  <div className={`py-3 px-3 rounded-[6px] border text-[12px] ${surfaceSub} ${borderSoft} ${textMuted}`}>
                    No project or app folders detected here.
                  </div>
                ) : (
                  <div className={`max-h-40 overflow-y-auto border rounded-[6px] divide-y ${surfaceSub} ${borderSoft} ${isDarkMode ? 'divide-[#22252c]' : 'divide-[#ededeb]'}`}>
                    {protectedFolders.map(pf => (
                      <div key={pf.path} className="px-3 py-2 flex items-center justify-between gap-2 text-[12px]">
                        <span className="font-mono truncate" title={pf.path}>\{pf.relativePath}</span>
                        <span className={`text-[11px] shrink-0 ${textMuted}`}>{pf.reason}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className={`pt-3 border-t ${borderSoft}`}>
                <div className="flex items-center justify-between mb-2">
                  <span className={`text-[12px] font-medium ${textPrimary}`}>
                    Manually excluded ({excludedFolders.length})
                  </span>
                  <button
                    onClick={handleAddExcludedFolder}
                    className="h-7 px-2.5 rounded-[6px] bg-blue-600 hover:bg-blue-700 text-white text-[11.5px] font-medium inline-flex items-center gap-1"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add folder…</span>
                  </button>
                </div>
                {excludedFolders.length === 0 ? (
                  <div className={`py-3 px-3 rounded-[6px] border text-[12px] ${surfaceSub} ${borderSoft} ${textMuted}`}>
                    No custom excluded folders added.
                  </div>
                ) : (
                  <div className={`max-h-36 overflow-y-auto border rounded-[6px] divide-y ${surfaceSub} ${borderSoft} ${isDarkMode ? 'divide-[#22252c]' : 'divide-[#ededeb]'}`}>
                    {excludedFolders.map(folderPath => (
                      <div key={folderPath} className="px-3 py-2 flex items-center justify-between gap-2 text-[12px]">
                        <span className="font-mono truncate" title={folderPath}>{folderPath}</span>
                        <button
                          onClick={() => handleRemoveExcludedFolder(folderPath)}
                          className="text-[11.5px] text-rose-600 dark:text-rose-400 hover:underline shrink-0"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className={`flex justify-end pt-2 border-t ${borderSoft}`}>
                <button
                  onClick={() => setShowProtectedModal(false)}
                  className={`h-8 px-3.5 rounded-[6px] border text-[12px] font-medium ${controlBtn}`}
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingExecuteSummary !== null}
        title="Confirm organization"
        message={
          pendingExecuteSummary
            ? `Move ${pendingExecuteSummary.fileCount.toLocaleString()} selected file${pendingExecuteSummary.fileCount === 1 ? '' : 's'} (${formatSize(pendingExecuteSummary.bytes)}) into ${pendingExecuteSummary.folderCount.toLocaleString()} target folder${pendingExecuteSummary.folderCount === 1 ? '' : 's'} inside ${pendingExecuteSummary.destinationLabel}?${
                pendingExecuteSummary.collisionCount > 0
                  ? ` ${pendingExecuteSummary.collisionCount} colliding file(s) will be safely auto-renamed.`
                  : ''
              } Every move is logged for 1-click undo.`
            : ''
        }
        confirmLabel={pendingExecuteSummary ? `Move ${pendingExecuteSummary.fileCount.toLocaleString()} file${pendingExecuteSummary.fileCount === 1 ? '' : 's'}` : 'Organize'}
        tone="info"
        isDarkMode={isDarkMode}
        onConfirm={confirmExecute}
        onCancel={() => setPendingExecuteSummary(null)}
      />
    </div>
  );
};
