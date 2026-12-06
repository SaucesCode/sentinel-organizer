import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  FolderOpen, RefreshCw, ExternalLink, Archive, CheckCircle2,
  AlertCircle, Copy, FolderPlus, Check, Folder, X, ChevronDown, Clock,
  FileArchive, Package, Sparkles
} from 'lucide-react';
import {
  DuplicateGroup, DuplicateProgressData, QuickFolderItem, ClutterItem
} from '../types';
import { ConfirmDialog } from './ConfirmDialog';

type CleanupMode = 'duplicates' | 'clutter';
type ClutterFilter = 'all' | 'extracted-archive' | 'stale-installer';

interface DuplicateHunterViewProps {
  selectedDir: string;
  onSelectDir: (dir: string) => void;
  quickFolders?: QuickFolderItem[];
  recentFolders?: string[];
  isDarkMode?: boolean;
}

export const DuplicateHunterView: React.FC<DuplicateHunterViewProps> = ({
  selectedDir,
  onSelectDir,
  quickFolders = [],
  recentFolders = [],
  isDarkMode = false
}) => {
  const [cleanupMode, setCleanupMode] = useState<CleanupMode>('duplicates');

  // Exact Duplicates state
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [isQuarantining, setIsQuarantining] = useState<boolean>(false);
  const [scanProgress, setScanProgress] = useState<DuplicateProgressData | null>(null);
  const [duplicateGroups, setDuplicateGroups] = useState<DuplicateGroup[]>([]);
  const [scannedRoot, setScannedRoot] = useState<string>('');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [priorityFilter, setPriorityFilter] = useState<string>('');
  const [pendingAllCopyGroupsCount, setPendingAllCopyGroupsCount] = useState<number>(0);

  // Clutter Sweeper (Extracted Archives & Stale Installers) state
  const [isScanningClutter, setIsScanningClutter] = useState<boolean>(false);
  const [isQuarantiningClutter, setIsQuarantiningClutter] = useState<boolean>(false);
  const [clutterItems, setClutterItems] = useState<ClutterItem[]>([]);
  const [clutterScannedRoot, setClutterScannedRoot] = useState<string>('');
  const [selectedClutterPaths, setSelectedClutterPaths] = useState<Set<string>>(new Set());
  const [clutterFilter, setClutterFilter] = useState<ClutterFilter>('all');
  const [minInstallerAgeDays, setMinInstallerAgeDays] = useState<number>(30);

  // Shared UI state
  const [quarantineResult, setQuarantineResult] = useState<{ quarantineDir: string; count: number } | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [addressInput, setAddressInput] = useState<string>(selectedDir);
  const [showFolderMenu, setShowFolderMenu] = useState<boolean>(false);

  const folderMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setAddressInput(selectedDir);
    if (
      !isScanning &&
      !isQuarantining &&
      scannedRoot &&
      selectedDir.toLowerCase() !== scannedRoot.toLowerCase()
    ) {
      setDuplicateGroups([]);
      setSelectedPaths(new Set());
      setScannedRoot('');
      setQuarantineResult(null);
      setStatusMessage(null);
    }
    if (
      !isScanningClutter &&
      !isQuarantiningClutter &&
      clutterScannedRoot &&
      selectedDir.toLowerCase() !== clutterScannedRoot.toLowerCase()
    ) {
      setClutterItems([]);
      setSelectedClutterPaths(new Set());
      setClutterScannedRoot('');
    }
  }, [selectedDir, isScanning, isQuarantining, scannedRoot, isScanningClutter, isQuarantiningClutter, clutterScannedRoot]);

  useEffect(() => {
    if (!showFolderMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (folderMenuRef.current && !folderMenuRef.current.contains(e.target as Node)) {
        setShowFolderMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowFolderMenu(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showFolderMenu]);

  useEffect(() => {
    if (!window.sentinelAPI?.onDuplicateProgress) return;
    return window.sentinelAPI.onDuplicateProgress((data) => {
      setScanProgress(data);
    });
  }, []);

  const formatDateSafe = (ms: number): string => {
    if (!Number.isFinite(ms)) return '—';
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? '—' : d.toISOString().slice(0, 10);
  };

  const formatSize = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  const runActiveScan = (dir: string, mode = cleanupMode, ageDays = minInstallerAgeDays) => {
    if (mode === 'clutter') {
      handleScanClutter(dir, ageDays);
    } else {
      handleScan(dir);
    }
  };

  const handleBrowseFolder = async () => {
    setShowFolderMenu(false);
    try {
      if (!window.sentinelAPI?.selectDirectory) return;
      const dir = await window.sentinelAPI.selectDirectory();
      if (dir) {
        onSelectDir(dir);
        runActiveScan(dir);
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Error selecting folder.' });
    }
  };

  const handleSelectAndScan = (dir: string) => {
    setShowFolderMenu(false);
    if (!dir.trim()) return;
    onSelectDir(dir.trim());
    runActiveScan(dir.trim());
  };

  const handleCancelScan = async () => {
    try {
      await window.sentinelAPI?.cancelDuplicateScan?.();
    } catch {}
  };

  const handleScan = async (dirToScan = selectedDir) => {
    if (!dirToScan) return;
    setIsScanning(true);
    setScanProgress({ phase: 'indexing', current: 0, total: 0, percentage: 0, currentFile: 'Scanning folders...' });
    setStatusMessage(null);
    setQuarantineResult(null);
    setSelectedPaths(new Set());

    try {
      const res = await window.sentinelAPI.scanDuplicates(dirToScan);
      if (res.cancelled) {
        setStatusMessage({ type: 'info', text: 'Duplicate scan canceled.' });
        return;
      }
      setScannedRoot(res.scannedRoot || dirToScan);
      setDuplicateGroups(res.duplicates);
      const depthNote = res.truncatedDirsCount && res.truncatedDirsCount > 0
        ? ` (${res.truncatedDirsCount} folder(s) deeper than 12 levels skipped)`
        : '';
      if (res.duplicates.length === 0) {
        setStatusMessage({ type: 'info', text: `No exact byte-for-byte duplicate files found.${depthNote}` });
      } else {
        const preSelected = new Set<string>();
        for (const group of res.duplicates) {
          const sorted = [...group.files].sort((a, b) => a.mtimeMs - b.mtimeMs);
          for (let i = 1; i < sorted.length; i++) {
            preSelected.add(sorted[i].path);
          }
        }
        setSelectedPaths(preSelected);
        if (depthNote) {
          setStatusMessage({ type: 'info', text: `Scan complete${depthNote}.` });
        }
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Duplicate scan failed.' });
      setDuplicateGroups([]);
    } finally {
      setIsScanning(false);
      setScanProgress(null);
    }
  };

  const handleScanClutter = async (dirToScan = selectedDir, ageDays = minInstallerAgeDays) => {
    if (!dirToScan || !window.sentinelAPI?.scanClutter) return;
    setIsScanningClutter(true);
    setStatusMessage(null);
    setQuarantineResult(null);
    setSelectedClutterPaths(new Set());

    try {
      const res = await window.sentinelAPI.scanClutter(dirToScan, { minInstallerAgeDays: ageDays });
      setClutterScannedRoot(res.scannedRoot || dirToScan);
      setClutterItems(res.items);
      if (res.items.length === 0) {
        setStatusMessage({
          type: 'info',
          text: `No already-extracted archives or installers older than ${ageDays} day${ageDays === 1 ? '' : 's'} found.`
        });
      } else {
        setSelectedClutterPaths(new Set(res.items.map(i => i.path)));
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Clutter scan failed.' });
      setClutterItems([]);
    } finally {
      setIsScanningClutter(false);
    }
  };

  const toggleSelectPath = (path: string) => {
    setSelectedPaths(prev => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const selectStrategy = (strategy: 'keep-oldest' | 'keep-newest') => {
    const next = new Set<string>();
    for (const group of duplicateGroups) {
      const sorted = [...group.files].sort((a, b) =>
        strategy === 'keep-oldest' ? a.mtimeMs - b.mtimeMs : b.mtimeMs - a.mtimeMs
      );
      for (let i = 1; i < sorted.length; i++) {
        next.add(sorted[i].path);
      }
    }
    setSelectedPaths(next);
  };

  const keepOnlyThis = (group: DuplicateGroup, keepFilePath: string) => {
    setSelectedPaths(prev => {
      const next = new Set(prev);
      for (const f of group.files) {
        if (f.path === keepFilePath) next.delete(f.path);
        else next.add(f.path);
      }
      return next;
    });
  };

  const applyPriorityFolder = (keyword: string) => {
    if (!keyword.trim()) return;
    const lowerKw = keyword.trim().toLowerCase();
    const next = new Set<string>();

    for (const group of duplicateGroups) {
      const preferred = group.files.filter(f => f.path.toLowerCase().includes(lowerKw));
      if (preferred.length > 0) {
        const keeper = preferred[0].path;
        for (const f of group.files) {
          if (f.path !== keeper) next.add(f.path);
        }
      } else {
        const sorted = [...group.files].sort((a, b) => a.mtimeMs - b.mtimeMs);
        for (let i = 1; i < sorted.length; i++) next.add(sorted[i].path);
      }
    }
    setSelectedPaths(next);
    setStatusMessage({
      type: 'info',
      text: `Kept copies matching "${keyword.trim()}".`
    });
  };

  const executeQuarantine = async () => {
    if (isQuarantining) return;
    const activeTarget = scannedRoot || selectedDir;
    setIsQuarantining(true);
    try {
      const res = await window.sentinelAPI.resolveDuplicates({
        filesToQuarantine: Array.from(selectedPaths),
        targetDir: activeTarget
      });

      const quarantinedCount = res.results.filter(r => r.status === 'QUARANTINED').length;
      setQuarantineResult({
        quarantineDir: res.quarantineDir,
        count: quarantinedCount
      });

      setStatusMessage({
        type: 'success',
        text: `Moved ${quarantinedCount} duplicate ${quarantinedCount === 1 ? 'copy' : 'copies'} to _Quarantined_Duplicates.`
      });

      await handleScan(activeTarget);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Quarantine operation failed.' });
    } finally {
      setIsQuarantining(false);
    }
  };

  const handleQuarantine = async () => {
    if (isQuarantining || isScanning) return;
    if (selectedPaths.size === 0) {
      setStatusMessage({ type: 'error', text: 'No duplicate copies selected.' });
      return;
    }

    const fullySelectedGroups = duplicateGroups.filter(
      g => g.files.length > 0 && g.files.every(f => selectedPaths.has(f.path))
    );
    if (fullySelectedGroups.length > 0) {
      setPendingAllCopyGroupsCount(fullySelectedGroups.length);
      return;
    }

    await executeQuarantine();
  };

  const toggleClutterPath = (filePath: string) => {
    setSelectedClutterPaths(prev => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };

  const handleQuarantineClutter = async () => {
    if (isQuarantiningClutter || isScanningClutter || selectedClutterPaths.size === 0) return;
    if (!window.sentinelAPI?.quarantineClutter) return;
    const activeTarget = clutterScannedRoot || selectedDir;
    setIsQuarantiningClutter(true);
    try {
      const res = await window.sentinelAPI.quarantineClutter({
        filesToQuarantine: Array.from(selectedClutterPaths),
        targetDir: activeTarget
      });
      const movedCount = res.results.filter(r => r.status === 'QUARANTINED').length;
      setQuarantineResult({
        quarantineDir: res.quarantineDir,
        count: movedCount
      });
      setStatusMessage({
        type: 'success',
        text: `Moved ${movedCount} ${movedCount === 1 ? 'item' : 'items'} to _Quarantined_Cleanup (reversible in History).`
      });
      await handleScanClutter(activeTarget, minInstallerAgeDays);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Cleanup quarantine failed.' });
    } finally {
      setIsQuarantiningClutter(false);
    }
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
      const rawPath =
        window.sentinelAPI?.getPathForFile?.(file) ||
        (file as unknown as { path?: string }).path ||
        '';
      if (!rawPath) {
        setStatusMessage({ type: 'error', text: 'Could not read the dropped folder path.' });
        return;
      }
      try {
        const resolved = window.sentinelAPI?.resolveDroppedPath
          ? await window.sentinelAPI.resolveDroppedPath(rawPath)
          : { path: rawPath, resolvedFromFile: false };
        onSelectDir(resolved.path);
        runActiveScan(resolved.path);
      } catch (err: any) {
        setStatusMessage({ type: 'error', text: err.message || 'Could not open dropped folder.' });
      }
    }
  };

  const sortedGroups = useMemo(() => {
    return [...duplicateGroups].sort((a, b) => {
      const wasteA = a.size * (a.files.length - 1);
      const wasteB = b.size * (b.files.length - 1);
      if (wasteB !== wasteA) return wasteB - wasteA;
      return b.size - a.size;
    });
  }, [duplicateGroups]);

  const { totalWastedBytes, selectedBytes } = useMemo(() => {
    let wasted = 0;
    let selBytes = 0;
    for (const g of duplicateGroups) {
      wasted += g.size * (g.files.length - 1);
      for (const f of g.files) {
        if (selectedPaths.has(f.path)) selBytes += g.size;
      }
    }
    return { totalWastedBytes: wasted, selectedBytes: selBytes };
  }, [duplicateGroups, selectedPaths]);

  const {
    visibleClutterItems,
    extractedArchiveCount,
    staleInstallerCount,
    totalClutterBytes,
    selectedClutterBytes
  } = useMemo(() => {
    let archCount = 0;
    let instCount = 0;
    let totalBytes = 0;
    let selBytes = 0;
    for (const item of clutterItems) {
      totalBytes += item.sizeBytes;
      if (item.kind === 'extracted-archive') archCount++;
      else instCount++;
      if (selectedClutterPaths.has(item.path)) selBytes += item.sizeBytes;
    }
    const visible = clutterFilter === 'all'
      ? clutterItems
      : clutterItems.filter(i => i.kind === clutterFilter);
    return {
      visibleClutterItems: visible,
      extractedArchiveCount: archCount,
      staleInstallerCount: instCount,
      totalClutterBytes: totalBytes,
      selectedClutterBytes: selBytes
    };
  }, [clutterItems, clutterFilter, selectedClutterPaths]);

  const allVisibleClutterSelected = visibleClutterItems.length > 0 && visibleClutterItems.every(i => selectedClutterPaths.has(i.path));

  const toggleAllVisibleClutter = () => {
    setSelectedClutterPaths(prev => {
      const next = new Set(prev);
      if (allVisibleClutterSelected) {
        for (const item of visibleClutterItems) next.delete(item.path);
      } else {
        for (const item of visibleClutterItems) next.add(item.path);
      }
      return next;
    });
  };

  const folderDisplayName = selectedDir
    ? selectedDir.split(/[/\\]/).filter(Boolean).pop() || selectedDir
    : '';
  const quickLowerSet = new Set(quickFolders.map(q => q.path.toLowerCase()));
  const customRecents = recentFolders.filter(p => !quickLowerSet.has(p.toLowerCase())).slice(0, 4);

  const isBusy = isScanning || isQuarantining || isScanningClutter || isQuarantiningClutter;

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

  return (
    <div
      className="flex flex-col h-full w-full relative select-none overflow-hidden"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragOver && (
        <div className={`absolute inset-3 z-50 border-2 border-dashed rounded-[10px] flex flex-col items-center justify-center p-6 text-center pointer-events-none ${
          isDarkMode
            ? 'bg-[#16181c]/95 border-blue-500 text-white'
            : 'bg-white/95 border-blue-600 text-[#171717]'
        }`}>
          <FolderPlus className="h-8 w-8 text-blue-600 dark:text-blue-400 mb-2.5 stroke-[1.6]" />
          <p className="text-[14px] font-semibold">
            {cleanupMode === 'clutter' ? 'Drop folder to sweep archives & installers' : 'Drop folder to scan for duplicates'}
          </p>
          <p className={`text-[12px] mt-1 ${textMuted}`}>
            {cleanupMode === 'clutter'
              ? 'Finds already-extracted archives and unused setup installers for safe quarantine'
              : 'SHA-256 verification matches only 100% identical files'}
          </p>
        </div>
      )}

      {!selectedDir ? (
        <div className="flex-1 flex flex-col items-center justify-center p-10">
          <div className="w-full max-w-lg text-center space-y-6">
            <div className="flex justify-center">
              <div className={`inline-flex items-center rounded-[7px] p-0.5 border ${
                isDarkMode ? 'bg-[#121418] border-[#24272f]' : 'bg-[#f3f3f1] border-[#e6e6e3]'
              }`}>
                <button
                  onClick={() => setCleanupMode('duplicates')}
                  className={`px-3 h-7 rounded-[5px] text-[12px] font-medium transition-colors ${
                    cleanupMode === 'duplicates'
                      ? isDarkMode ? 'bg-[#20232a] text-white' : 'bg-white text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : textMuted
                  }`}
                >
                  Exact duplicates
                </button>
                <button
                  onClick={() => setCleanupMode('clutter')}
                  className={`px-3 h-7 rounded-[5px] text-[12px] font-medium transition-colors ${
                    cleanupMode === 'clutter'
                      ? isDarkMode ? 'bg-[#20232a] text-white' : 'bg-white text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : textMuted
                  }`}
                >
                  Archives &amp; installers
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <h1 className={`text-[22px] font-semibold tracking-[-0.02em] ${textPrimary}`}>
                {cleanupMode === 'clutter' ? 'Sweep extracted archives & old installers' : 'Find duplicate files'}
              </h1>
              <p className={`text-[13px] leading-relaxed ${textMuted}`}>
                {cleanupMode === 'clutter'
                  ? 'Spot zip files already extracted next to their folder and unused setup installers — quarantined safely with 1-click undo.'
                  : 'Detect byte-for-byte identical copies with SHA-256 hashing. Selected copies move safely to a quarantine folder instead of being deleted.'}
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
                      onClick={() => handleSelectAndScan(qf.path)}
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
                        onClick={() => handleSelectAndScan(dir)}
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
        <>
          {/* Single Clean Header */}
          <div className={`px-5 py-3 border-b flex items-center justify-between gap-4 shrink-0 ${borderSoft}`}>
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative" ref={folderMenuRef}>
                <button
                  onClick={() => !isBusy && setShowFolderMenu(v => !v)}
                  disabled={isBusy}
                  title={selectedDir}
                  className={`flex items-center gap-2 px-2.5 py-1.5 -ml-2.5 rounded-[7px] transition-colors disabled:opacity-50 ${
                    isDarkMode ? 'hover:bg-white/[0.06]' : 'hover:bg-black/[0.04]'
                  }`}
                >
                  <Folder className="h-4 w-4 text-amber-500 shrink-0" />
                  <span className={`text-[15px] font-semibold tracking-[-0.015em] truncate max-w-[220px] ${textPrimary}`}>
                    {folderDisplayName}
                  </span>
                  <ChevronDown className={`h-3.5 w-3.5 ${textMuted} shrink-0`} />
                </button>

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
                        onKeyDown={(e) => e.key === 'Enter' && handleSelectAndScan(addressInput)}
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
                            onClick={() => handleSelectAndScan(qf.path)}
                            className={`w-full h-7.5 px-2 rounded-[5px] text-[12px] flex items-center gap-2 transition-colors ${
                              qf.path.toLowerCase() === selectedDir.toLowerCase()
                                ? isDarkMode ? 'bg-white/[0.08] font-medium' : 'bg-black/[0.05] font-medium'
                                : isDarkMode ? 'hover:bg-white/[0.05]' : 'hover:bg-black/[0.04]'
                            }`}
                          >
                            <Folder className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                            <span className="truncate">{qf.label}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {customRecents.length > 0 && (
                      <div className={`pt-2 border-t space-y-0.5 ${borderSoft}`}>
                        <div className={`px-2 py-1 text-[11px] font-medium ${textMuted}`}>Recent</div>
                        {customRecents.map(dir => {
                          const name = dir.split(/[/\\]/).filter(Boolean).pop() || dir;
                          return (
                            <button
                              key={dir}
                              onClick={() => handleSelectAndScan(dir)}
                              title={dir}
                              className={`w-full h-7.5 px-2 rounded-[5px] text-[12px] flex items-center gap-2 transition-colors ${
                                isDarkMode ? 'hover:bg-white/[0.05]' : 'hover:bg-black/[0.04]'
                              }`}
                            >
                              <Clock className={`h-3.5 w-3.5 shrink-0 ${textMuted}`} />
                              <span className="truncate">{name}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {window.sentinelAPI?.openPathInExplorer && (
                      <div className={`pt-2 border-t flex items-center justify-between ${borderSoft}`}>
                        <button
                          onClick={() => {
                            setShowFolderMenu(false);
                            window.sentinelAPI.openPathInExplorer(selectedDir);
                          }}
                          className={`text-[11.5px] px-2 py-1 rounded-[5px] inline-flex items-center gap-1.5 transition-colors ${
                            isDarkMode ? 'text-[#a1a7b3] hover:text-white hover:bg-white/[0.05]' : 'text-[#52524e] hover:text-[#171717] hover:bg-black/[0.04]'
                          }`}
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>Open in Explorer</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Clean Mode Switch */}
              <div className={`flex items-center rounded-[7px] p-0.5 border shrink-0 ${
                isDarkMode ? 'bg-[#121418] border-[#24272f]' : 'bg-[#f3f3f1] border-[#e6e6e3]'
              }`}>
                <button
                  onClick={() => {
                    setCleanupMode('duplicates');
                    setStatusMessage(null);
                  }}
                  className={`px-2.5 h-6.5 rounded-[5px] text-[12px] font-medium transition-colors ${
                    cleanupMode === 'duplicates'
                      ? isDarkMode ? 'bg-[#20232a] text-white' : 'bg-white text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : textMuted
                  }`}
                >
                  Exact duplicates
                </button>
                <button
                  onClick={() => {
                    setCleanupMode('clutter');
                    setStatusMessage(null);
                  }}
                  className={`px-2.5 h-6.5 rounded-[5px] text-[12px] font-medium transition-colors ${
                    cleanupMode === 'clutter'
                      ? isDarkMode ? 'bg-[#20232a] text-white' : 'bg-white text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : textMuted
                  }`}
                >
                  Archives &amp; installers
                </button>
              </div>

              {cleanupMode === 'duplicates' && duplicateGroups.length > 0 && (
                <span className={`hidden lg:inline text-[12px] tabular-nums truncate ${textMuted}`}>
                  {duplicateGroups.length} {duplicateGroups.length === 1 ? 'group' : 'groups'} · {formatSize(totalWastedBytes)} reclaimable
                </span>
              )}
              {cleanupMode === 'clutter' && clutterItems.length > 0 && (
                <span className={`hidden lg:inline text-[12px] tabular-nums truncate ${textMuted}`}>
                  {clutterItems.length} {clutterItems.length === 1 ? 'item' : 'items'} · {formatSize(totalClutterBytes)} reclaimable
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {cleanupMode === 'clutter' && (
                <select
                  value={minInstallerAgeDays}
                  disabled={isScanningClutter || isQuarantiningClutter}
                  onChange={(e) => {
                    const nextAge = Number(e.target.value);
                    setMinInstallerAgeDays(nextAge);
                    if (clutterScannedRoot) {
                      handleScanClutter(selectedDir, nextAge);
                    }
                  }}
                  title="Minimum age for flagging unused setup installers"
                  className={`h-8 px-2.5 rounded-[6px] border text-[12px] focus:outline-none disabled:opacity-40 ${inputStyle}`}
                >
                  <option value={7}>Installers 7+ days</option>
                  <option value={30}>Installers 30+ days</option>
                  <option value={90}>Installers 90+ days</option>
                  <option value={0}>All installers</option>
                </select>
              )}

              {cleanupMode === 'duplicates' ? (
                isScanning ? (
                  <button
                    onClick={handleCancelScan}
                    className="h-8 px-3.5 rounded-[6px] border border-amber-500/60 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Cancel scan</span>
                  </button>
                ) : (
                  <button
                    onClick={() => handleScan(selectedDir)}
                    disabled={isQuarantining}
                    className={`h-8 px-3.5 rounded-[6px] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-40 ${
                      duplicateGroups.length === 0
                        ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-[0_1px_2px_rgba(37,99,235,0.25)]'
                        : `border ${controlBtn}`
                    }`}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>{duplicateGroups.length === 0 ? 'Scan duplicates' : 'Rescan'}</span>
                  </button>
                )
              ) : (
                <button
                  onClick={() => handleScanClutter(selectedDir, minInstallerAgeDays)}
                  disabled={isScanningClutter || isQuarantiningClutter}
                  className={`h-8 px-3.5 rounded-[6px] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-40 ${
                    clutterItems.length === 0
                      ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-[0_1px_2px_rgba(37,99,235,0.25)]'
                      : `border ${controlBtn}`
                  }`}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isScanningClutter ? 'animate-spin' : ''}`} />
                  <span>{isScanningClutter ? 'Scanning…' : clutterItems.length === 0 ? 'Scan clutter' : 'Rescan'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Sub-strip: Duplicates Auto-Select OR Clutter Filter */}
          {cleanupMode === 'duplicates' && duplicateGroups.length > 0 && (
            <div className={`px-5 py-2 border-b flex flex-wrap items-center justify-between gap-3 shrink-0 ${surfaceSub} ${borderSoft}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-[12px] ${textMuted}`}>Auto-select:</span>
                <button
                  onClick={() => selectStrategy('keep-oldest')}
                  className={`h-7 px-2.5 rounded-[6px] border text-[12px] font-medium transition-colors ${controlBtn}`}
                >
                  Keep oldest
                </button>
                <button
                  onClick={() => selectStrategy('keep-newest')}
                  className={`h-7 px-2.5 rounded-[6px] border text-[12px] font-medium transition-colors ${controlBtn}`}
                >
                  Keep newest
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  placeholder="Keep path matching…"
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && applyPriorityFolder(priorityFilter)}
                  className={`h-7 w-48 px-2.5 rounded-[6px] border text-[12px] font-mono focus:outline-none ${inputStyle}`}
                />
                <button
                  onClick={() => applyPriorityFolder(priorityFilter)}
                  disabled={!priorityFilter.trim()}
                  className={`h-7 px-2.5 rounded-[6px] border text-[12px] font-medium disabled:opacity-40 transition-colors ${controlBtn}`}
                >
                  Apply
                </button>
              </div>
            </div>
          )}

          {cleanupMode === 'clutter' && clutterItems.length > 0 && (
            <div className={`px-5 py-2 border-b flex flex-wrap items-center justify-between gap-3 shrink-0 ${surfaceSub} ${borderSoft}`}>
              <div className="flex items-center gap-1">
                {([
                  { id: 'all', label: 'All', count: clutterItems.length },
                  { id: 'extracted-archive', label: 'Extracted archives', count: extractedArchiveCount },
                  { id: 'stale-installer', label: 'Stale installers', count: staleInstallerCount },
                ] as const).map(tab => {
                  const active = clutterFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setClutterFilter(tab.id)}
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

              <button
                onClick={toggleAllVisibleClutter}
                className={`text-[11.5px] ${textMuted} ${isDarkMode ? 'hover:text-white' : 'hover:text-[#171717]'}`}
              >
                {allVisibleClutterSelected ? 'Deselect all' : 'Select all'}
              </button>
            </div>
          )}

          {/* Live Scan Progress Strip (Duplicates) */}
          {cleanupMode === 'duplicates' && isScanning && scanProgress && (
            <div className={`px-5 py-2 border-b flex items-center gap-3 text-[12px] shrink-0 ${
              isDarkMode ? 'bg-blue-950/30 border-blue-900/50 text-blue-200' : 'bg-blue-50/80 border-blue-200/70 text-blue-900'
            }`}>
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="font-medium shrink-0">
                {scanProgress.phase === 'indexing'
                  ? `Indexing (${scanProgress.current.toLocaleString()} files)`
                  : scanProgress.phase === 'partial'
                    ? `Quick-filtering (${scanProgress.current}/${scanProgress.total})`
                    : `Verifying SHA-256 (${scanProgress.current}/${scanProgress.total})`}
              </span>
              <span className={`truncate font-mono text-[11.5px] ${textMuted}`}>
                {scanProgress.currentFile}
              </span>
              {scanProgress.phase !== 'indexing' && (
                <>
                  <div className="w-36 h-1.5 bg-blue-200 dark:bg-blue-900 rounded-full overflow-hidden shrink-0 ml-auto">
                    <div className="bg-blue-600 h-full transition-all" style={{ width: `${scanProgress.percentage}%` }} />
                  </div>
                  <span className="tabular-nums font-mono text-[11.5px] shrink-0">{scanProgress.percentage}%</span>
                </>
              )}
            </div>
          )}

          {/* Quiet Status Notification */}
          {(statusMessage || quarantineResult) && (
            <div className={`px-5 py-2 border-b flex items-center justify-between gap-3 text-[12px] shrink-0 ${
              statusMessage?.type === 'error'
                ? isDarkMode ? 'bg-rose-950/35 border-rose-900/50 text-rose-200' : 'bg-rose-50 border-rose-200/80 text-rose-900'
                : statusMessage?.type === 'success'
                  ? isDarkMode ? 'bg-emerald-950/35 border-emerald-900/50 text-emerald-200' : 'bg-emerald-50 border-emerald-200/80 text-emerald-900'
                  : isDarkMode ? 'bg-blue-950/25 border-blue-900/40 text-blue-200' : 'bg-blue-50/80 border-blue-200/70 text-blue-900'
            }`}>
              <div className="flex items-center gap-2 truncate">
                {statusMessage?.type === 'error' ? (
                  <AlertCircle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
                <span className="truncate">{statusMessage?.text}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {quarantineResult && window.sentinelAPI?.openPathInExplorer && (
                  <button
                    onClick={() => window.sentinelAPI.openPathInExplorer(quarantineResult.quarantineDir)}
                    className={`h-6.5 px-2.5 rounded-[5px] border text-[11.5px] font-medium inline-flex items-center gap-1.5 ${controlBtn}`}
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Open quarantine folder</span>
                  </button>
                )}
                <button
                  onClick={() => {
                    setStatusMessage(null);
                    setQuarantineResult(null);
                  }}
                  className="opacity-65 hover:opacity-100 p-0.5"
                  aria-label="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Main Results Canvas */}
          {cleanupMode === 'duplicates' ? (
            <>
              <div className="flex-1 min-h-0 overflow-y-auto">
                {duplicateGroups.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center p-10 text-center">
                    <Copy className={`h-8 w-8 mb-3 stroke-[1.4] ${isDarkMode ? 'text-[#363b47]' : 'text-[#cfcfc9]'}`} />
                    <p className={`text-[14px] font-medium ${textPrimary}`}>
                      {isScanning ? 'Calculating SHA-256 checksums…' : 'Ready to scan for duplicates'}
                    </p>
                    <p className={`text-[12.5px] mt-1 max-w-sm ${textMuted}`}>
                      {isScanning
                        ? 'Comparing file sizes first, then verifying exact contents.'
                        : `Click "Scan duplicates" to inspect ${folderDisplayName} and its subfolders.`}
                    </p>
                  </div>
                ) : (
                  <div className={`divide-y ${isDarkMode ? 'divide-[#24272f]' : 'divide-[#e8e8e5]'}`}>
                    {sortedGroups.map((group, idx) => {
                      const groupWasted = group.size * (group.files.length - 1);
                      return (
                        <div key={group.hash}>
                          <div className={`px-5 h-9 flex items-center justify-between text-[12px] ${surfaceSub}`}>
                            <div className="flex items-center gap-2 min-w-0">
                              <span className={`font-medium ${textPrimary}`}>Group {idx + 1}</span>
                              <span className={textMuted}>·</span>
                              <span className={`tabular-nums ${textMuted}`}>
                                {group.files.length} identical copies ({formatSize(group.size)} each)
                              </span>
                              <span className={textMuted}>·</span>
                              <span className="tabular-nums font-medium text-rose-600 dark:text-rose-400">
                                {formatSize(groupWasted)} reclaimable
                              </span>
                            </div>
                            <span className={`font-mono text-[11px] shrink-0 ${textMuted}`} title={group.hash}>
                              {group.hash.slice(0, 12)}
                            </span>
                          </div>

                          <div className={`divide-y ${isDarkMode ? 'divide-[#1e2128]' : 'divide-[#f1f1ee]'}`}>
                            {group.files.map(file => {
                              const isSelected = selectedPaths.has(file.path);
                              return (
                                <div
                                  key={file.path}
                                  onClick={() => toggleSelectPath(file.path)}
                                  className={`group px-5 h-10 flex items-center justify-between gap-4 text-[12.5px] cursor-default transition-colors ${
                                    isSelected
                                      ? isDarkMode ? 'bg-rose-500/[0.06] hover:bg-rose-500/[0.1]' : 'bg-rose-50/50 hover:bg-rose-50/80'
                                      : isDarkMode ? 'hover:bg-white/[0.03]' : 'hover:bg-black/[0.025]'
                                  }`}
                                >
                                  <div className="flex items-center gap-3 min-w-0 flex-1">
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      onChange={() => toggleSelectPath(file.path)}
                                      onClick={(e) => e.stopPropagation()}
                                      className="rounded-[3px] border-neutral-300 text-rose-600 focus:ring-0 h-3.5 w-3.5 shrink-0 cursor-pointer"
                                    />
                                    <span className={`font-medium truncate shrink-0 max-w-[260px] ${
                                      isSelected ? `line-through ${textMuted}` : textPrimary
                                    }`}>
                                      {file.name}
                                    </span>
                                    <span className={`font-mono text-[11.5px] truncate ${textMuted}`} title={file.path}>
                                      {file.path}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-2.5 shrink-0 text-[11.5px]" onClick={(e) => e.stopPropagation()}>
                                    <span className={`tabular-nums ${textMuted}`}>
                                      {formatDateSafe(file.mtimeMs)}
                                    </span>
                                    <button
                                      onClick={() => keepOnlyThis(group, file.path)}
                                      className={`opacity-0 group-hover:opacity-100 focus:opacity-100 h-6.5 px-2 rounded-[5px] border text-[11px] font-medium inline-flex items-center gap-1 transition-opacity ${controlBtn}`}
                                      title="Keep only this copy and mark all other copies in this group for quarantine"
                                    >
                                      <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                      <span>Keep only this</span>
                                    </button>
                                    {window.sentinelAPI?.openPathInExplorer && (
                                      <button
                                        onClick={() => window.sentinelAPI.openPathInExplorer(file.path)}
                                        className={`opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-[5px] transition-opacity ${
                                          isDarkMode ? 'text-[#8b919e] hover:text-white hover:bg-white/[0.06]' : 'text-[#6b6b67] hover:text-[#171717] hover:bg-black/[0.05]'
                                        }`}
                                        title="Reveal in Explorer"
                                      >
                                        <ExternalLink className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                    <span className={`w-20 text-center py-0.5 rounded-[5px] text-[11px] font-medium ${
                                      isSelected
                                        ? isDarkMode ? 'bg-rose-500/15 text-rose-300' : 'bg-rose-100/80 text-rose-700'
                                        : isDarkMode ? 'bg-white/[0.06] text-[#a1a7b3]' : 'bg-black/[0.05] text-[#52524e]'
                                    }`}>
                                      {isSelected ? 'Quarantine' : 'Keep'}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {duplicateGroups.length > 0 && (
                <div className={`px-5 h-13 border-t flex items-center justify-between gap-4 shrink-0 ${surfaceSub} ${borderSoft}`}>
                  <div className={`text-[12.5px] tabular-nums ${textMuted}`}>
                    <strong className={`font-medium ${textPrimary}`}>{selectedPaths.size.toLocaleString()}</strong>{' '}
                    {selectedPaths.size === 1 ? 'copy' : 'copies'} marked for quarantine
                    {selectedBytes > 0 ? ` · Reclaim ${formatSize(selectedBytes)}` : ''}
                  </div>

                  <button
                    onClick={handleQuarantine}
                    disabled={isQuarantining || isScanning || selectedPaths.size === 0}
                    className="h-8 px-4 rounded-[6px] bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white font-medium text-[12.5px] inline-flex items-center gap-1.5 transition-all disabled:opacity-40 disabled:pointer-events-none tabular-nums shadow-[0_1px_2px_rgba(225,29,72,0.25)]"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    <span>
                      {isQuarantining
                        ? 'Quarantining…'
                        : `Quarantine ${selectedPaths.size > 0 ? `${selectedPaths.size.toLocaleString()} ${selectedPaths.size === 1 ? 'file' : 'files'}` : ''}`}
                    </span>
                  </button>
                </div>
              )}
            </>
          ) : (
            /* Archives & Stale Installers Sweeper Mode */
            <>
              <div className="flex-1 min-h-0 overflow-y-auto">
                {visibleClutterItems.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center p-10 text-center">
                    <Sparkles className={`h-8 w-8 mb-3 stroke-[1.4] ${isDarkMode ? 'text-[#363b47]' : 'text-[#cfcfc9]'}`} />
                    <p className={`text-[14px] font-medium ${textPrimary}`}>
                      {isScanningClutter
                        ? 'Checking archives & setup installers…'
                        : clutterItems.length === 0
                          ? 'Sweep already-extracted archives & old installers'
                          : 'No items in this category'}
                    </p>
                    <p className={`text-[12.5px] mt-1 max-w-md ${textMuted}`}>
                      {isScanningClutter
                        ? 'Inspecting sibling folders and skipping protected projects & portable apps.'
                        : `Click "Scan clutter" to find redundant .zip/.7z archives and unused installers in ${folderDisplayName}.`}
                    </p>
                  </div>
                ) : (
                  <div className={`divide-y ${isDarkMode ? 'divide-[#1e2128]' : 'divide-[#f1f1ee]'}`}>
                    {visibleClutterItems.map(item => {
                      const isSelected = selectedClutterPaths.has(item.path);
                      const isArchive = item.kind === 'extracted-archive';
                      return (
                        <div
                          key={item.id}
                          onClick={() => toggleClutterPath(item.path)}
                          className={`group px-5 py-2.5 flex items-center justify-between gap-4 text-[12.5px] cursor-default transition-colors ${
                            isSelected
                              ? isDarkMode ? 'bg-rose-500/[0.06] hover:bg-rose-500/[0.1]' : 'bg-rose-50/50 hover:bg-rose-50/80'
                              : isDarkMode ? 'hover:bg-white/[0.03]' : 'hover:bg-black/[0.025]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleClutterPath(item.path)}
                              onClick={(e) => e.stopPropagation()}
                              className="rounded-[3px] border-neutral-300 text-rose-600 focus:ring-0 h-3.5 w-3.5 shrink-0 cursor-pointer"
                            />
                            {isArchive ? (
                              <FileArchive className="h-4 w-4 text-orange-500/90 shrink-0" />
                            ) : (
                              <Package className="h-4 w-4 text-blue-500/90 shrink-0" />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className={`font-medium truncate ${textPrimary}`} title={item.path}>
                                  {item.name}
                                </span>
                                <span className={`text-[11px] px-1.5 py-0.5 rounded-[4px] shrink-0 ${
                                  isArchive
                                    ? isDarkMode ? 'bg-orange-500/15 text-orange-300' : 'bg-orange-50 text-orange-800'
                                    : isDarkMode ? 'bg-blue-500/15 text-blue-300' : 'bg-blue-50 text-blue-700'
                                }`}>
                                  {isArchive ? 'Extracted archive' : 'Stale installer'}
                                </span>
                              </div>
                              <div className={`text-[11.5px] truncate mt-0.5 ${textMuted}`}>
                                {item.reason}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0 text-[12px]" onClick={(e) => e.stopPropagation()}>
                            <span className={`tabular-nums font-medium ${textPrimary}`}>
                              {formatSize(item.sizeBytes)}
                            </span>
                            {window.sentinelAPI?.openPathInExplorer && (
                              <button
                                onClick={() => window.sentinelAPI.openPathInExplorer(item.path)}
                                className={`opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-[5px] transition-opacity ${
                                  isDarkMode ? 'text-[#8b919e] hover:text-white hover:bg-white/[0.06]' : 'text-[#6b6b67] hover:text-[#171717] hover:bg-black/[0.05]'
                                }`}
                                title="Reveal in Explorer"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <span className={`w-20 text-center py-0.5 rounded-[5px] text-[11px] font-medium ${
                              isSelected
                                ? isDarkMode ? 'bg-rose-500/15 text-rose-300' : 'bg-rose-100/80 text-rose-700'
                                : isDarkMode ? 'bg-white/[0.06] text-[#a1a7b3]' : 'bg-black/[0.05] text-[#52524e]'
                            }`}>
                              {isSelected ? 'Quarantine' : 'Keep'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {clutterItems.length > 0 && (
                <div className={`px-5 h-13 border-t flex items-center justify-between gap-4 shrink-0 ${surfaceSub} ${borderSoft}`}>
                  <div className={`text-[12.5px] tabular-nums ${textMuted}`}>
                    <strong className={`font-medium ${textPrimary}`}>{selectedClutterPaths.size.toLocaleString()}</strong>{' '}
                    {selectedClutterPaths.size === 1 ? 'file' : 'files'} selected
                    {selectedClutterBytes > 0 ? ` · Reclaim ${formatSize(selectedClutterBytes)}` : ''}
                  </div>

                  <button
                    onClick={handleQuarantineClutter}
                    disabled={isQuarantiningClutter || isScanningClutter || selectedClutterPaths.size === 0}
                    className="h-8 px-4 rounded-[6px] bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white font-medium text-[12.5px] inline-flex items-center gap-1.5 transition-all disabled:opacity-40 disabled:pointer-events-none tabular-nums shadow-[0_1px_2px_rgba(225,29,72,0.25)]"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    <span>
                      {isQuarantiningClutter
                        ? 'Quarantining…'
                        : `Quarantine ${selectedClutterPaths.size > 0 ? `${selectedClutterPaths.size.toLocaleString()} ${selectedClutterPaths.size === 1 ? 'file' : 'files'}` : ''}`}
                    </span>
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      <ConfirmDialog
        open={pendingAllCopyGroupsCount > 0}
        title="Quarantine all copies?"
        message={`${pendingAllCopyGroupsCount} duplicate group(s) have every copy selected for quarantine, so no copy will remain in place (you can still restore them from History). Continue anyway?`}
        confirmLabel="Quarantine anyway"
        tone="warning"
        isDarkMode={isDarkMode}
        onConfirm={() => {
          setPendingAllCopyGroupsCount(0);
          executeQuarantine();
        }}
        onCancel={() => setPendingAllCopyGroupsCount(0)}
      />
    </div>
  );
};
