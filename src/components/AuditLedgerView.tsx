import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  History, Undo2, CheckCircle2, AlertTriangle,
  ChevronDown, ChevronRight, Download, Search, FileText,
  RotateCcw, Folder, Trash2, ExternalLink, X
} from 'lucide-react';
import { AuditLedger, OrganizeSession, LedgerRecord } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

const LEDGER_ROW_HEIGHT = 42;
const LEDGER_OVERSCAN = 10;
const SESSION_PREVIEW_LIMIT = 200;

interface AuditLedgerViewProps {
  onSessionReverted?: (sessionId: string) => void;
  isDarkMode?: boolean;
}

export const AuditLedgerView: React.FC<AuditLedgerViewProps> = ({
  onSessionReverted,
  isDarkMode = false
}) => {
  const [ledger, setLedger] = useState<AuditLedger | null>(null);
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const [revertingFileId, setRevertingFileId] = useState<string | null>(null);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [showAllSessionRecords, setShowAllSessionRecords] = useState<Set<string>>(new Set());
  const [fileSearchQuery, setFileSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'files' | 'sessions'>('files');
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [pendingUndoSession, setPendingUndoSession] = useState<OrganizeSession | null>(null);
  const [confirmClearReverted, setConfirmClearReverted] = useState<boolean>(false);

  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState<number>(0);
  const [viewportHeight, setViewportHeight] = useState<number>(600);
  const scrollRafRef = useRef<number | null>(null);

  useEffect(() => {
    const el = tableContainerRef.current;
    if (!el || viewMode !== 'files') return;
    if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
      });
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, [viewMode]);

  const handleTableScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      setScrollTop(nextTop);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  useEffect(() => {
    setScrollTop(0);
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollTop = 0;
    }
  }, [fileSearchQuery, viewMode]);

  const fetchLedger = async () => {
    try {
      if (window.sentinelAPI?.getAuditLedger) {
        const data = await window.sentinelAPI.getAuditLedger();
        setLedger(data);
      }
    } catch (err: any) {
      console.error('Failed to load history:', err);
    }
  };

  useEffect(() => {
    fetchLedger();
  }, []);

  const handleUndoSession = (session: OrganizeSession) => {
    if (session.status === 'REVERTED') return;
    setPendingUndoSession(session);
  };

  const confirmUndoSession = async () => {
    const session = pendingUndoSession;
    if (!session || session.status === 'REVERTED') return;
    setPendingUndoSession(null);

    setRevertingId(session.sessionId);
    setStatusMessage(null);
    try {
      const res = await window.sentinelAPI.undoSession(session.sessionId);
      const emptyNote = res.cleanedEmptyCount
        ? ` (cleaned ${res.cleanedEmptyCount} empty subfolder${res.cleanedEmptyCount > 1 ? 's' : ''})`
        : '';
      if (res.failureCount > 0) {
        setStatusMessage({
          type: 'error',
          text: res.restoredCount > 0
            ? `Restored ${res.restoredCount} file(s)${emptyNote}, but ${res.failureCount} failed to restore. Close any open apps using them and retry.`
            : `Could not restore ${res.failureCount} file(s) (missing, locked, or moved). You can retry once resolved.`
        });
      } else {
        setStatusMessage({
          type: 'success',
          text: `Restored ${res.restoredCount} files back to their original locations${emptyNote}.`
        });
      }
      if (onSessionReverted) onSessionReverted(session.sessionId);
      await fetchLedger();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Restore failed.' });
    } finally {
      setRevertingId(null);
    }
  };

  const handleUndoSingleFile = async (sessionId: string, record: LedgerRecord) => {
    if (record.status === 'REVERTED') return;
    setRevertingFileId(record.fileId);
    setStatusMessage(null);
    try {
      const res = await window.sentinelAPI.undoSingleFile({ sessionId, fileId: record.fileId });
      const emptyNote = res.cleanedEmptyCount
        ? ` (cleaned ${res.cleanedEmptyCount} empty subfolder${res.cleanedEmptyCount > 1 ? 's' : ''})`
        : '';
      setStatusMessage({
        type: 'success',
        text: `Restored "${record.originalName}" back to its original location${emptyNote}.`
      });
      if (onSessionReverted) onSessionReverted(sessionId);
      await fetchLedger();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'File restore failed.' });
    } finally {
      setRevertingFileId(null);
    }
  };

  const exportAuditLogJson = async () => {
    if (!ledger) return;
    try {
      if (window.sentinelAPI?.exportAuditLedger) {
        const res = await window.sentinelAPI.exportAuditLedger();
        if (!res.canceled && res.filePath) {
          setStatusMessage({
            type: 'success',
            text: `Exported ${res.sessionsCount ?? sessions.length} session(s) to ${res.filePath}`
          });
        }
        return;
      }
      const blob = new Blob([JSON.stringify(ledger, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sentinel_history_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to export audit ledger.' });
    }
  };

  const handleConfirmClearReverted = async () => {
    setConfirmClearReverted(false);
    try {
      if (!window.sentinelAPI?.clearRevertedSessions) return;
      const res = await window.sentinelAPI.clearRevertedSessions();
      setStatusMessage({
        type: 'success',
        text: `Cleared ${res.removedSessions} restored session(s) from history.`
      });
      await fetchLedger();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to clear restored history.' });
    }
  };

  const sessions = ledger?.sessions || [];
  const revertedSessionsCount = useMemo(
    () => sessions.filter(s => s.status === 'REVERTED').length,
    [sessions]
  );

  const allHistoricalFiles = useMemo(() => {
    const list: Array<{ record: LedgerRecord; session: OrganizeSession }> = [];
    for (const session of sessions) {
      for (const record of session.records) {
        list.push({ record, session });
      }
    }
    return list;
  }, [sessions]);

  const filteredFiles = useMemo(() => {
    if (!fileSearchQuery.trim()) return allHistoricalFiles;
    const q = fileSearchQuery.toLowerCase();
    return allHistoricalFiles.filter(({ record, session }) => {
      const matchName = record.originalName.toLowerCase().includes(q) ||
        (record.targetName && record.targetName.toLowerCase().includes(q));
      const matchPath = record.originalPath.toLowerCase().includes(q) ||
        (record.finalPath && record.finalPath.toLowerCase().includes(q));
      const matchCat = record.category && record.category.toLowerCase().includes(q);
      const matchSession = session.sessionId.toLowerCase().includes(q);
      return matchName || matchPath || matchCat || matchSession;
    });
  }, [allHistoricalFiles, fileSearchQuery]);

  const filteredSessions = useMemo(() => {
    if (!fileSearchQuery.trim()) return sessions;
    const q = fileSearchQuery.toLowerCase();
    return sessions.filter(session => {
      if (session.sessionId.toLowerCase().includes(q)) return true;
      if (session.sourceDirectory.toLowerCase().includes(q)) return true;
      if (session.profileName && session.profileName.toLowerCase().includes(q)) return true;
      if (session.status.toLowerCase().includes(q)) return true;
      return session.records.some(r =>
        r.originalName.toLowerCase().includes(q) ||
        (r.targetName && r.targetName.toLowerCase().includes(q)) ||
        (r.category && r.category.toLowerCase().includes(q))
      );
    });
  }, [sessions, fileSearchQuery]);

  const virtualWindow = useMemo(() => {
    const total = filteredFiles.length;
    if (viewMode !== 'files' || total === 0) {
      return { topPad: 0, bottomPad: 0, rows: [] as Array<{ record: LedgerRecord; session: OrganizeSession }> };
    }
    const visibleCount = Math.ceil(viewportHeight / LEDGER_ROW_HEIGHT);
    const start = Math.max(0, Math.floor(scrollTop / LEDGER_ROW_HEIGHT) - LEDGER_OVERSCAN);
    const end = Math.min(total, start + visibleCount + LEDGER_OVERSCAN * 2);
    return {
      topPad: start * LEDGER_ROW_HEIGHT,
      bottomPad: Math.max(0, (total - end) * LEDGER_ROW_HEIGHT),
      rows: filteredFiles.slice(start, end)
    };
  }, [filteredFiles, viewMode, scrollTop, viewportHeight]);

  const formatStatusLabel = (status: string) => {
    if (status === 'REVERTED') return 'Restored';
    if (status === 'PARTIALLY_REVERTED') return 'Partially restored';
    if (status === 'COMPLETED_WITH_WARNINGS') return 'Completed with warnings';
    if (status === 'IN_PROGRESS') return 'In progress';
    return 'Completed';
  };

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
    <div className="flex flex-col h-full select-none overflow-hidden">
      {/* Single Clean Header */}
      <div className={`px-5 py-3 border-b flex items-center justify-between gap-4 shrink-0 ${borderSoft}`}>
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <div className={`flex items-center rounded-[7px] p-0.5 border shrink-0 ${
            isDarkMode ? 'bg-[#121418] border-[#24272f]' : 'bg-[#f3f3f1] border-[#e6e6e3]'
          }`}>
            <button
              onClick={() => setViewMode('files')}
              className={`px-3 h-7 rounded-[5px] text-[12px] font-medium transition-colors tabular-nums ${
                viewMode === 'files'
                  ? isDarkMode ? 'bg-[#20232a] text-white' : 'bg-white text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : textMuted
              }`}
            >
              Moved files ({filteredFiles.length.toLocaleString()})
            </button>
            <button
              onClick={() => setViewMode('sessions')}
              className={`px-3 h-7 rounded-[5px] text-[12px] font-medium transition-colors tabular-nums ${
                viewMode === 'sessions'
                  ? isDarkMode ? 'bg-[#20232a] text-white' : 'bg-white text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                  : textMuted
              }`}
            >
              Sessions ({filteredSessions.length.toLocaleString()})
            </button>
          </div>

          <div className="relative flex-1 max-w-sm">
            <Search className={`h-3.5 w-3.5 absolute left-2.5 top-2.5 ${textMuted}`} />
            <input
              type="text"
              placeholder="Filter by file, folder, or session…"
              value={fileSearchQuery}
              onChange={(e) => setFileSearchQuery(e.target.value)}
              className={`w-full h-8 border rounded-[6px] pl-8 pr-7 text-[12px] focus:outline-none ${inputStyle}`}
            />
            {fileSearchQuery && (
              <button
                onClick={() => setFileSearchQuery('')}
                className={`absolute right-2 top-2 ${textMuted} hover:opacity-100`}
                aria-label="Clear filter"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {revertedSessionsCount > 0 && (
            <button
              onClick={() => setConfirmClearReverted(true)}
              className={`h-8 px-3 rounded-[6px] text-[12px] font-medium transition-colors inline-flex items-center gap-1.5 border ${controlBtn}`}
              title="Remove already-restored sessions to keep history compact"
            >
              <Trash2 className="h-3.5 w-3.5 opacity-70" />
              <span>Clear restored ({revertedSessionsCount})</span>
            </button>
          )}

          <button
            onClick={exportAuditLogJson}
            disabled={sessions.length === 0}
            className={`h-8 px-3 rounded-[6px] text-[12px] font-medium transition-colors inline-flex items-center gap-1.5 border disabled:opacity-40 ${controlBtn}`}
          >
            <Download className="h-3.5 w-3.5 opacity-75" />
            <span>Export JSON</span>
          </button>
        </div>
      </div>

      {/* Inline Status Strip */}
      {statusMessage && (
        <div className={`px-5 py-2 border-b flex items-center justify-between gap-3 text-[12px] shrink-0 ${
          statusMessage.type === 'success'
            ? isDarkMode ? 'bg-emerald-950/35 border-emerald-900/50 text-emerald-200' : 'bg-emerald-50 border-emerald-200/80 text-emerald-900'
            : isDarkMode ? 'bg-rose-950/35 border-rose-900/50 text-rose-200' : 'bg-rose-50 border-rose-200/80 text-rose-900'
        }`}>
          <div className="flex items-center gap-2 truncate">
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
            )}
            <span className="truncate">{statusMessage.text}</span>
          </div>
          <button
            onClick={() => setStatusMessage(null)}
            className="opacity-65 hover:opacity-100 p-0.5 shrink-0"
            aria-label="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {viewMode === 'files' ? (
          <div
            ref={tableContainerRef}
            onScroll={handleTableScroll}
            className="flex-1 overflow-y-auto"
          >
            {filteredFiles.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center p-10 text-center">
                <History className={`h-8 w-8 mb-3 stroke-[1.4] ${isDarkMode ? 'text-[#363b47]' : 'text-[#cfcfc9]'}`} />
                <p className={`text-[14px] font-medium ${textPrimary}`}>
                  {fileSearchQuery ? `No files matching "${fileSearchQuery}"` : 'No history yet'}
                </p>
                <p className={`text-[12.5px] mt-1 max-w-sm ${textMuted}`}>
                  Every file SentinelFS moves is recorded here so you can undo individual files or an entire batch anytime.
                </p>
              </div>
            ) : (
              <table className="w-full text-left border-collapse table-fixed">
                <thead className={`sticky top-0 z-10 border-b text-[11.5px] font-medium select-none ${surfaceSub} ${borderSoft} ${textMuted}`}>
                  <tr>
                    <th className="py-2 pl-5 pr-3 font-medium w-[38%]">File</th>
                    <th className="py-2 px-3 font-medium w-[32%]">Destination</th>
                    <th className="py-2 px-3 font-medium w-[14%]">When</th>
                    <th className="py-2 pl-3 pr-5 font-medium text-right w-[16%]">Action</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${isDarkMode ? 'divide-[#1e2128]' : 'divide-[#f1f1ee]'}`}>
                  {virtualWindow.topPad > 0 && (
                    <tr aria-hidden="true" className="border-0">
                      <td colSpan={4} style={{ height: virtualWindow.topPad, padding: 0, border: 0 }} />
                    </tr>
                  )}
                  {virtualWindow.rows.map(({ record, session }) => {
                    const isFailed = record.status === 'FAILED' || !record.finalPath;
                    const isReverted = !isFailed && (record.status === 'REVERTED' || session.status === 'REVERTED');
                    const isReverting = revertingFileId === record.fileId;

                    return (
                      <tr
                        key={`${session.sessionId}:${record.fileId}`}
                        className={`group h-[42px] transition-colors ${
                          isDarkMode ? 'hover:bg-white/[0.03]' : 'hover:bg-black/[0.02]'
                        }`}
                      >
                        <td className="pl-5 pr-3 py-1">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <FileText className={`h-3.5 w-3.5 shrink-0 ${isFailed ? 'text-rose-500' : textMuted}`} />
                            <div className="min-w-0">
                              <div className={`text-[12.5px] font-medium truncate ${textPrimary}`} title={record.originalName}>
                                {record.originalName}
                              </div>
                              <div className={`text-[11px] font-mono truncate ${textMuted}`} title={record.originalPath}>
                                {record.originalPath}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-1">
                          {isFailed ? (
                            <span
                              className="inline-flex items-center gap-1.5 text-[12px] text-rose-600 dark:text-rose-400 truncate max-w-full"
                              title={record.error || 'Move failed'}
                            >
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{record.error || 'Move failed'}</span>
                            </span>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1.5 text-[12px] truncate max-w-full ${
                                isReverted ? textMuted : 'text-blue-600 dark:text-blue-400'
                              }`}
                              title={record.finalPath}
                            >
                              <Folder className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                              <span className="truncate font-mono text-[11.5px]">
                                {record.category || 'Root'}\{record.targetName || record.originalName}
                              </span>
                            </span>
                          )}
                        </td>
                        <td className={`px-3 py-1 text-[11.5px] tabular-nums whitespace-nowrap ${textMuted}`}>
                          {session.timestampIso.slice(0, 16).replace('T', ' ')}
                        </td>
                        <td className="pl-3 pr-5 py-1 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {!isFailed && window.sentinelAPI?.openPathInExplorer && (
                              <button
                                onClick={() => window.sentinelAPI.openPathInExplorer(isReverted ? record.originalPath : (record.finalPath || record.originalPath))}
                                className={`opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-[5px] transition-opacity ${
                                  isDarkMode ? 'text-[#8b919e] hover:text-white hover:bg-white/[0.06]' : 'text-[#6b6b67] hover:text-[#171717] hover:bg-black/[0.05]'
                                }`}
                                title={isReverted ? 'Reveal restored file in Explorer' : 'Reveal moved file in Explorer'}
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {isFailed ? (
                              <span className="text-[11.5px] text-rose-600 dark:text-rose-400 font-medium">
                                Failed
                              </span>
                            ) : !isReverted ? (
                              <button
                                onClick={() => handleUndoSingleFile(session.sessionId, record)}
                                disabled={isReverting}
                                className={`h-6.5 px-2.5 rounded-[5px] text-[11.5px] font-medium transition-colors inline-flex items-center gap-1 border disabled:opacity-40 ${controlBtn}`}
                                title="Restore this file back to its original path"
                              >
                                <RotateCcw className={`h-3 w-3 ${isReverting ? 'animate-spin' : ''}`} />
                                <span>Restore</span>
                              </button>
                            ) : (
                              <span className={`text-[11.5px] ${textMuted}`}>
                                Restored
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {virtualWindow.bottomPad > 0 && (
                    <tr aria-hidden="true" className="border-0">
                      <td colSpan={4} style={{ height: virtualWindow.bottomPad, padding: 0, border: 0 }} />
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <div className={`flex-1 overflow-y-auto divide-y ${isDarkMode ? 'divide-[#24272f]' : 'divide-[#e8e8e5]'}`}>
            {filteredSessions.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center p-10 text-center">
                <History className={`h-8 w-8 mb-3 stroke-[1.4] ${isDarkMode ? 'text-[#363b47]' : 'text-[#cfcfc9]'}`} />
                <p className={`text-[14px] font-medium ${textPrimary}`}>
                  {fileSearchQuery ? `No sessions matching "${fileSearchQuery}"` : 'No batch sessions yet'}
                </p>
              </div>
            ) : (
              filteredSessions.map(session => {
                const isExpanded = expandedSessionId === session.sessionId;
                const isReverted = session.status === 'REVERTED';
                const isPartialOrWarn = session.status === 'PARTIALLY_REVERTED' || session.status === 'COMPLETED_WITH_WARNINGS' || session.status === 'IN_PROGRESS';
                const isReverting = revertingId === session.sessionId;
                const revertibleCount = session.records.filter(r => r.status === 'SUCCESS' && r.finalPath).length;
                const dirName = session.sourceDirectory.split(/[/\\]/).filter(Boolean).pop() || session.sourceDirectory;

                return (
                  <div key={session.sessionId} className="flex flex-col">
                    <div className={`px-5 py-3 flex items-center justify-between gap-4 transition-colors ${
                      isDarkMode ? 'hover:bg-white/[0.025]' : 'hover:bg-black/[0.02]'
                    }`}>
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          onClick={() => setExpandedSessionId(isExpanded ? null : session.sessionId)}
                          className={`p-1 rounded-[5px] transition-colors ${
                            isDarkMode ? 'text-[#8b919e] hover:text-white hover:bg-white/[0.06]' : 'text-[#6b6b67] hover:text-[#171717] hover:bg-black/[0.05]'
                          }`}
                          aria-label={isExpanded ? 'Collapse session' : 'Expand session'}
                        >
                          {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`text-[13px] font-semibold ${textPrimary}`}>{dirName}</span>
                            <span className={`px-2 py-0.5 rounded-[5px] text-[11px] font-medium ${
                              isReverted
                                ? isDarkMode ? 'bg-white/[0.06] text-[#8b919e]' : 'bg-black/[0.05] text-[#6b6b67]'
                                : isPartialOrWarn
                                  ? isDarkMode ? 'bg-amber-500/15 text-amber-300' : 'bg-amber-100/80 text-amber-800'
                                  : isDarkMode ? 'bg-blue-500/15 text-blue-300' : 'bg-blue-50 text-blue-700'
                            }`}>
                              {formatStatusLabel(session.status)}
                            </span>
                            {session.profileName && (
                              <span className={`text-[12px] ${textMuted}`}>· {session.profileName}</span>
                            )}
                            <span className={`text-[11.5px] tabular-nums ${textMuted}`}>
                              · {session.timestampIso.slice(0, 16).replace('T', ' ')}
                            </span>
                          </div>
                          <div className={`text-[11.5px] font-mono truncate mt-0.5 ${textMuted}`} title={session.sourceDirectory}>
                            {session.sourceDirectory} · {session.movedCount.toLocaleString()} {session.movedCount === 1 ? 'file' : 'files'} moved
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {!isReverted && revertibleCount > 0 ? (
                          <button
                            onClick={() => handleUndoSession(session)}
                            disabled={isReverting}
                            className="h-8 px-3.5 bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white rounded-[6px] text-[12px] font-medium transition-all inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Undo2 className={`h-3.5 w-3.5 ${isReverting ? 'animate-spin' : ''}`} />
                            <span>
                              {isReverting
                                ? 'Restoring…'
                                : session.status === 'PARTIALLY_REVERTED'
                                  ? `Retry remaining (${revertibleCount})`
                                  : 'Undo batch'}
                            </span>
                          </button>
                        ) : (
                          <span className={`text-[12px] ${textMuted}`}>
                            {isReverted ? 'Restored' : 'Nothing to restore'}
                          </span>
                        )}
                      </div>
                    </div>

                    {isExpanded && (() => {
                      const showAll = showAllSessionRecords.has(session.sessionId);
                      const visibleRecords = showAll ? session.records : session.records.slice(0, SESSION_PREVIEW_LIMIT);
                      const hiddenCount = session.records.length - visibleRecords.length;
                      return (
                        <div className={`px-12 py-2 border-t max-h-60 overflow-y-auto divide-y ${surfaceSub} ${borderSoft} ${
                          isDarkMode ? 'divide-[#1e2128]' : 'divide-[#ededeb]'
                        }`}>
                          {visibleRecords.map((r, i) => (
                            <div key={r.fileId || i} className="py-1.5 flex items-center justify-between text-[12px] gap-4">
                              <div className="truncate flex-1 flex items-center gap-2 min-w-0">
                                <FileText className={`h-3.5 w-3.5 shrink-0 ${textMuted}`} />
                                <span className={`font-medium truncate ${textPrimary}`}>{r.originalName}</span>
                                <span className={textMuted}>→</span>
                                {r.status === 'FAILED' ? (
                                  <span className="font-mono text-[11.5px] text-rose-600 dark:text-rose-400 truncate">
                                    {r.error || 'Move failed'}
                                  </span>
                                ) : (
                                  <span className="font-mono text-[11.5px] text-blue-600 dark:text-blue-400 truncate">
                                    {r.category || 'Root'}\{r.targetName || r.originalName}
                                  </span>
                                )}
                              </div>
                              <span className={`text-[11px] shrink-0 font-medium ${
                                r.status === 'REVERTED'
                                  ? textMuted
                                  : r.status === 'FAILED'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                              }`}>
                                {r.status === 'REVERTED' ? 'Restored' : r.status === 'FAILED' ? 'Failed' : 'Moved'}
                              </span>
                            </div>
                          ))}
                          {hiddenCount > 0 && (
                            <div className="pt-2 pb-1 text-center">
                              <button
                                onClick={() => setShowAllSessionRecords(prev => {
                                  const next = new Set(prev);
                                  next.add(session.sessionId);
                                  return next;
                                })}
                                className="text-[11.5px] text-blue-600 dark:text-blue-400 hover:underline font-medium"
                              >
                                Show all {session.records.length.toLocaleString()} records ({hiddenCount.toLocaleString()} more)
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={pendingUndoSession !== null}
        title="Undo batch organization"
        message={
          pendingUndoSession
            ? `Restore all remaining moved files from session ${pendingUndoSession.sessionId} (${pendingUndoSession.movedCount} moved) back to their original locations?`
            : ''
        }
        confirmLabel="Restore files"
        tone="danger"
        isDarkMode={isDarkMode}
        onConfirm={confirmUndoSession}
        onCancel={() => setPendingUndoSession(null)}
      />
      <ConfirmDialog
        open={confirmClearReverted}
        title="Clear restored history"
        message={`Remove ${revertedSessionsCount} already-restored session(s) from history? Active sessions that can still be undone will not be affected.`}
        confirmLabel="Clear restored"
        tone="warning"
        isDarkMode={isDarkMode}
        onConfirm={handleConfirmClearReverted}
        onCancel={() => setConfirmClearReverted(false)}
      />
    </div>
  );
};
