import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Sun, Moon, Radio, Folder, X, HelpCircle } from 'lucide-react';
import { OrganizeView } from './components/OrganizeView';
import { DuplicateHunterView } from './components/DuplicateHunterView';
import { AuditLedgerView } from './components/AuditLedgerView';
import { ProfileTemplatesView } from './components/ProfileTemplatesView';
import { HelpGuideModal } from './components/HelpGuideModal';
import { OrganizeProfile, QuickFolderItem, SentinelWatchStatus } from './types';

type TabId = 'organize' | 'duplicates' | 'ledger' | 'profiles';

const NAV_TABS: Array<{ id: TabId; label: string }> = [
  { id: 'organize', label: 'Organize' },
  { id: 'duplicates', label: 'Cleanup' },
  { id: 'ledger', label: 'History' },
  { id: 'profiles', label: 'Rules' },
];

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabId>('organize');
  const [selectedDir, setSelectedDir] = useState<string>('');
  const [quickFolders, setQuickFolders] = useState<QuickFolderItem[]>([]);
  const [recentFolders, setRecentFolders] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('sentinel_recent_dirs');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter((p): p is string => typeof p === 'string' && p.length > 0).slice(0, 5)
        : [];
    } catch {
      return [];
    }
  });

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('sentinel_theme') === 'dark';
  });

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('sentinel_theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('sentinel_theme', 'light');
    }
    if (window.sentinelAPI?.setWindowTheme) {
      window.sentinelAPI.setWindowTheme(isDarkMode).catch(() => {});
    }
  }, [isDarkMode]);

  const toggleTheme = () => setIsDarkMode(prev => !prev);

  const [profiles, setProfiles] = useState<OrganizeProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string>('general');
  const [organizeRefreshKey, setOrganizeRefreshKey] = useState<number>(0);
  const [watchStatus, setWatchStatus] = useState<SentinelWatchStatus | null>(null);
  const [showWatchMenu, setShowWatchMenu] = useState<boolean>(false);
  const [showHelpModal, setShowHelpModal] = useState<boolean>(false);
  const watchMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault();
        setShowHelpModal(v => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!showWatchMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (watchMenuRef.current && !watchMenuRef.current.contains(e.target as Node)) {
        setShowWatchMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowWatchMenu(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showWatchMenu]);

  useEffect(() => {
    const init = async () => {
      try {
        if (window.sentinelAPI?.getProfiles) {
          const pData = await window.sentinelAPI.getProfiles();
          if (pData?.profiles) {
            setProfiles(pData.profiles);
            setActiveProfileId(pData.activeProfileId || 'general');
          }
        }
        if (window.sentinelAPI?.getQuickFolders) {
          const qf = await window.sentinelAPI.getQuickFolders();
          if (Array.isArray(qf)) setQuickFolders(qf);
        }
        if (window.sentinelAPI?.getSentinelStatus) {
          const s = await window.sentinelAPI.getSentinelStatus();
          setWatchStatus(s);
        }
      } catch (err) {
        console.warn('Initialization error:', err);
      }
    };
    init();

    let unEvent: (() => void) | undefined;
    let unNav: (() => void) | undefined;
    if (window.sentinelAPI?.onSentinelEvent) {
      unEvent = window.sentinelAPI.onSentinelEvent(() => {
        window.sentinelAPI?.getSentinelStatus?.().then(setWatchStatus).catch(() => {});
      });
    }
    if (window.sentinelAPI?.onNavigateTab) {
      unNav = window.sentinelAPI.onNavigateTab((tab) => {
        if (tab === 'organize' || tab === 'duplicates' || tab === 'ledger' || tab === 'profiles') {
          setActiveTab(tab);
        }
      });
    }
    return () => {
      if (unEvent) unEvent();
      if (unNav) unNav();
    };
  }, []);

  const handleSelectDirectory = useCallback((dir: string) => {
    setSelectedDir(dir);
    const trimmed = dir.trim();
    if (!trimmed) return;
    setRecentFolders(prev => {
      const next = [trimmed, ...prev.filter(p => p.toLowerCase() !== trimmed.toLowerCase())].slice(0, 5);
      try {
        localStorage.setItem('sentinel_recent_dirs', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const handleUpdateProfiles = useCallback(async (nextProfiles: OrganizeProfile[], nextActiveId: string) => {
    setProfiles(nextProfiles);
    setActiveProfileId(nextActiveId);
    try {
      if (window.sentinelAPI?.saveProfiles) {
        await window.sentinelAPI.saveProfiles({
          profiles: nextProfiles,
          activeProfileId: nextActiveId
        });
      }
    } catch (err) {
      console.error('Failed to save profiles:', err);
    }
  }, []);

  const handleSelectProfile = useCallback((id: string) => {
    setActiveProfileId(id);
    if (window.sentinelAPI?.saveProfiles) {
      window.sentinelAPI.saveProfiles({
        profiles,
        activeProfileId: id
      });
    }
  }, [profiles]);

  const activeProfile = profiles.find(p => p.id === activeProfileId) || profiles[0] || {
    id: 'general',
    name: 'General Purpose',
    description: '',
    rules: []
  };

  const watchedFolders = watchStatus?.watchedFolders || [];

  const handleStopWatchedFolder = async (dirPath?: string) => {
    try {
      await window.sentinelAPI?.stopSentinelWatch?.(dirPath);
      const updated = await window.sentinelAPI?.getSentinelStatus?.();
      if (updated) {
        setWatchStatus(updated);
        if (!updated.isWatching) setShowWatchMenu(false);
      }
    } catch {}
  };

  return (
    <div className={`h-screen w-screen flex flex-col overflow-hidden font-sans select-none antialiased ${
      isDarkMode ? 'bg-[#111214] text-[#eceef2]' : 'bg-[#f7f7f6] text-[#171717]'
    }`}>
      {/* Single Clean Integrated Top Bar (44px) */}
      <header className={`h-11 shrink-0 border-b flex items-center justify-between pl-4 pr-[144px] app-drag-region ${
        isDarkMode
          ? 'bg-[#111214] border-[#22252c]'
          : 'bg-[#f7f7f6] border-[#e6e6e3]'
      }`}>
        {/* Left: Quiet Wordmark + 4 Primary Tabs */}
        <div className="flex items-center gap-6 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="h-[18px] w-[18px] shrink-0"
            >
              <rect x="1" y="1" width="22" height="22" rx="5.5" className="fill-blue-600 dark:fill-blue-500" />
              <path d="M5.5 8.2C5.5 7.26 6.26 6.5 7.2 6.5H10.7C11.35 6.5 11.95 6.84 12.28 7.4L12.72 8.1C12.92 8.43 13.28 8.63 13.67 8.63H16.8C17.74 8.63 18.5 9.39 18.5 10.33V11H5.5V8.2Z" fill="#FFFFFF" fillOpacity="0.34" />
              <rect x="5" y="10.2" width="14" height="8.4" rx="2.1" fill="#FFFFFF" />
              <rect x="9.3" y="13.7" width="5.4" height="1.4" rx="0.7" className="fill-blue-600 dark:fill-blue-600" />
            </svg>
            <span className="font-semibold text-[13px] tracking-[-0.015em]">
              SentinelFS
            </span>
          </div>

          <nav aria-label="Main navigation" className="flex items-center gap-1 app-no-drag">
            {NAV_TABS.map(tab => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3 h-7 rounded-[6px] text-[12.5px] transition-colors ${
                    isActive
                      ? isDarkMode
                        ? 'bg-[#20232a] text-white font-medium'
                        : 'bg-white text-[#171717] font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.06]'
                      : isDarkMode
                        ? 'text-[#8b919e] hover:text-[#eceef2] hover:bg-white/[0.04]'
                        : 'text-[#666662] hover:text-[#171717] hover:bg-black/[0.04]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right: Quiet Live Watch Popover (only when active) + Theme Icon */}
        <div className="flex items-center gap-2 app-no-drag shrink-0">
          {watchStatus?.isWatching && (
            <div className="relative" ref={watchMenuRef}>
              <button
                onClick={() => setShowWatchMenu(v => !v)}
                title="View active Auto-Watch folders"
                className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium flex items-center gap-1.5 transition-colors ${
                  isDarkMode
                    ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/20'
                    : 'bg-emerald-600/10 text-emerald-800 hover:bg-emerald-600/15'
                }`}
              >
                <Radio className="h-3 w-3 animate-pulse" />
                <span className="tabular-nums">
                  {watchedFolders.length > 1
                    ? `Watching ${watchedFolders.length} · ${watchStatus.filesProcessed}`
                    : `Watching · ${watchStatus.filesProcessed}`}
                </span>
              </button>

              {showWatchMenu && (
                <div className={`absolute right-0 top-full mt-1.5 w-[310px] rounded-[8px] border shadow-xl z-50 p-2.5 space-y-2 ${
                  isDarkMode
                    ? 'bg-[#1a1d24] border-[#2d313b] text-[#eceef2]'
                    : 'bg-white border-[#e2e2dd] text-[#171717]'
                }`}>
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[12px] font-semibold">Active Auto-Watch</span>
                    {watchedFolders.length > 1 && (
                      <button
                        onClick={() => handleStopWatchedFolder()}
                        className="text-[11px] text-rose-600 dark:text-rose-400 hover:underline font-medium"
                      >
                        Stop all
                      </button>
                    )}
                  </div>
                  <div className="space-y-1 max-h-56 overflow-y-auto">
                    {watchedFolders.map(w => {
                      const label = w.dirPath.split(/[/\\]/).filter(Boolean).pop() || w.dirPath;
                      return (
                        <div
                          key={w.dirPath}
                          className={`px-2 py-1.5 rounded-[6px] flex items-center justify-between gap-2 text-[12px] ${
                            isDarkMode ? 'bg-white/[0.04]' : 'bg-[#f7f7f6]'
                          }`}
                        >
                          <button
                            onClick={() => {
                              handleSelectDirectory(w.dirPath);
                              setActiveTab('organize');
                              setShowWatchMenu(false);
                            }}
                            title={w.dirPath}
                            className="flex items-center gap-2 min-w-0 flex-1 text-left"
                          >
                            <Folder className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                            <div className="min-w-0">
                              <div className="font-medium truncate">{label}</div>
                              <div className={`text-[10.5px] truncate ${isDarkMode ? 'text-[#8b919e]' : 'text-[#6b6b67]'}`}>
                                {w.profileName} · {w.filesProcessed} moved
                              </div>
                            </div>
                          </button>
                          <button
                            onClick={() => handleStopWatchedFolder(w.dirPath)}
                            title={`Stop watching ${label}`}
                            className={`p-1 rounded-[4px] shrink-0 ${
                              isDarkMode ? 'text-[#8b919e] hover:text-rose-400 hover:bg-white/[0.06]' : 'text-[#6b6b67] hover:text-rose-600 hover:bg-black/[0.05]'
                            }`}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <button
            onClick={() => setShowHelpModal(true)}
            aria-label="Open Quick Guide"
            title="Quick Guide (F1)"
            className={`h-7 w-7 rounded-[6px] flex items-center justify-center transition-colors ${
              isDarkMode
                ? 'text-[#8b919e] hover:text-white hover:bg-white/[0.06]'
                : 'text-[#666662] hover:text-[#171717] hover:bg-black/[0.05]'
            }`}
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={toggleTheme}
            aria-label={isDarkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className={`h-7 w-7 rounded-[6px] flex items-center justify-center transition-colors ${
              isDarkMode
                ? 'text-[#8b919e] hover:text-white hover:bg-white/[0.06]'
                : 'text-[#666662] hover:text-[#171717] hover:bg-black/[0.05]'
            }`}
          >
            {isDarkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
        </div>
      </header>

      {/* Single Calm Workspace Canvas */}
      <main className={`flex-1 min-h-0 flex flex-col overflow-hidden ${
        isDarkMode ? 'bg-[#16181c]' : 'bg-white'
      }`}>
        <div className={activeTab === 'organize' ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}>
          <OrganizeView
            selectedDir={selectedDir}
            onSelectDir={handleSelectDirectory}
            profiles={profiles}
            activeProfileId={activeProfileId}
            onSelectProfile={handleSelectProfile}
            activeRules={activeProfile.rules || []}
            activeProfileName={activeProfile.name}
            onUndoClick={() => setActiveTab('ledger')}
            quickFolders={quickFolders}
            recentFolders={recentFolders}
            refreshKey={organizeRefreshKey}
            isActive={activeTab === 'organize'}
            isDarkMode={isDarkMode}
          />
        </div>

        <div className={activeTab === 'duplicates' ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}>
          <DuplicateHunterView
            selectedDir={selectedDir}
            onSelectDir={handleSelectDirectory}
            quickFolders={quickFolders}
            recentFolders={recentFolders}
            isDarkMode={isDarkMode}
          />
        </div>

        {activeTab === 'ledger' && (
          <AuditLedgerView
            onSessionReverted={() => setOrganizeRefreshKey(k => k + 1)}
            isDarkMode={isDarkMode}
          />
        )}

        {activeTab === 'profiles' && (
          <ProfileTemplatesView
            profiles={profiles}
            activeProfileId={activeProfileId}
            onUpdateProfiles={handleUpdateProfiles}
            isDarkMode={isDarkMode}
          />
        )}
      </main>

      <HelpGuideModal
        open={showHelpModal}
        isDarkMode={isDarkMode}
        onClose={() => setShowHelpModal(false)}
      />
    </div>
  );
};

export default App;
