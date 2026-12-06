import React, { useEffect, useState } from 'react';
import {
  X, FolderOpen, Globe, Bookmark, Sparkles, ShieldCheck, Keyboard, RotateCcw
} from 'lucide-react';

interface HelpGuideModalProps {
  open: boolean;
  isDarkMode?: boolean;
  onClose: () => void;
}

type GuideSection = 'basics' | 'rules' | 'automation' | 'safety';

const SECTIONS: Array<{ id: GuideSection; label: string }> = [
  { id: 'basics', label: 'Basics' },
  { id: 'rules', label: 'Rules & Sources' },
  { id: 'automation', label: 'Recipes & Cleanup' },
  { id: 'safety', label: 'Safety & Shortcuts' },
];

export const HelpGuideModal: React.FC<HelpGuideModalProps> = ({
  open,
  isDarkMode = false,
  onClose
}) => {
  const [section, setSection] = useState<GuideSection>('basics');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const borderSoft = isDarkMode ? 'border-[#24272f]' : 'border-[#e8e8e5]';
  const surfaceSub = isDarkMode ? 'bg-[#121418]' : 'bg-[#fafaf9]';
  const textPrimary = isDarkMode ? 'text-[#eceef2]' : 'text-[#171717]';
  const textMuted = isDarkMode ? 'text-[#8b919e]' : 'text-[#6b6b67]';
  const kbdStyle = isDarkMode
    ? 'bg-[#111214] border-[#2d313b] text-[#d5d9e2]'
    : 'bg-[#f4f4f1] border-[#dfdfd9] text-[#262626]';
  const controlBtn = isDarkMode
    ? 'bg-[#1d2027] hover:bg-[#252932] text-[#eceef2] border-[#2d313b]'
    : 'bg-white hover:bg-[#f5f5f3] text-[#262626] border-[#dfdfd9]';

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-guide-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`border rounded-[10px] w-full max-w-xl shadow-2xl overflow-hidden flex flex-col max-h-[82vh] ${
          isDarkMode
            ? 'bg-[#1a1d24] border-[#2d313b] text-[#eceef2]'
            : 'bg-white border-[#e2e2dd] text-[#171717]'
        }`}
      >
        {/* Header */}
        <div className={`px-5 py-3.5 border-b flex items-center justify-between ${borderSoft}`}>
          <div>
            <h2 id="help-guide-title" className="text-[14px] font-semibold tracking-[-0.01em]">
              SentinelFS Quick Guide
            </h2>
            <p className={`text-[11.5px] mt-0.5 ${textMuted}`}>
              Offline reference — preview before moving, undo anything in one click
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className={`p-1 rounded-[5px] transition-colors ${
              isDarkMode ? 'text-[#8b919e] hover:text-white hover:bg-white/[0.06]' : 'text-[#6b6b67] hover:text-[#171717] hover:bg-black/[0.05]'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className={`px-5 py-2 border-b flex items-center gap-1 shrink-0 ${surfaceSub} ${borderSoft}`}>
          {SECTIONS.map(tab => {
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`px-2.5 h-7 rounded-[5px] text-[12px] transition-colors ${
                  active
                    ? isDarkMode ? 'bg-[#22252d] text-white font-medium' : 'bg-white text-[#171717] font-medium shadow-2xs ring-1 ring-black/[0.06]'
                    : `${textMuted} ${isDarkMode ? 'hover:text-[#eceef2]' : 'hover:text-[#171717]'}`
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-[12.5px] leading-relaxed">
          {section === 'basics' && (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-semibold">
                  <FolderOpen className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>1. Choose a folder to preview</span>
                </div>
                <p className={textMuted}>
                  Pick a folder with <strong className={textPrimary}>Choose folder…</strong>, Quick Access, or drag and drop any folder into the window. Scanning is strictly read-only — nothing moves on disk until you confirm.
                </p>
              </div>

              <div className={`pt-3.5 border-t space-y-1.5 ${borderSoft}`}>
                <div className="font-semibold">2. Review destinations &amp; tweak Options</div>
                <p className={textMuted}>
                  Every row shows its exact destination folder. Uncheck any file you want to leave untouched, filter with <strong className={textPrimary}>Ctrl+F</strong>, switch between <strong className={textPrimary}>List</strong> and <strong className={textPrimary}>Folders</strong> views, or open <strong className={textPrimary}>Options</strong> to change the rule profile, date folder format, date source, or custom destination.
                </p>
              </div>

              <div className={`pt-3.5 border-t space-y-1.5 ${borderSoft}`}>
                <div className="flex items-center gap-2 font-semibold">
                  <RotateCcw className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>3. Organize &amp; undo anytime</span>
                </div>
                <p className={textMuted}>
                  Click <strong className={textPrimary}>Organize</strong> to move selected files. Existing filenames are safely auto-renamed (never overwritten), empty subfolders are pruned automatically, and every batch is logged in <strong className={textPrimary}>History</strong> for single-file or full-batch restore.
                </p>
              </div>
            </>
          )}

          {section === 'rules' && (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-semibold">
                  <Globe className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>Download Source Routing (Windows Zone.Identifier)</span>
                </div>
                <p className={textMuted}>
                  Windows NTFS automatically records the origin website of browser downloads locally. SentinelFS reads that metadata completely offline — no browser extension needed — so files from <code className="font-mono text-[11.5px]">github.com</code>, <code className="font-mono text-[11.5px]">figma.com</code>, <code className="font-mono text-[11.5px]">canva.com</code>, or <code className="font-mono text-[11.5px]">mail.google.com</code> route straight to dedicated folders.
                </p>
              </div>

              <div className={`pt-3.5 border-t space-y-2 ${borderSoft}`}>
                <div className="font-semibold">Rule priority order</div>
                <ol className={`space-y-1.5 pl-4 list-decimal ${textMuted}`}>
                  <li>
                    <strong className={textPrimary}>Filename Pattern / Regex</strong> — highest priority (e.g. <code className="font-mono text-[11.5px]">invoice|receipt</code> goes to <code className="font-mono text-[11.5px]">Finance</code> even if downloaded from Gmail).
                  </li>
                  <li>
                    <strong className={textPrimary}>Download Source URL</strong> — matches origin domains (e.g. <code className="font-mono text-[11.5px]">figma.com, canva.com</code> → <code className="font-mono text-[11.5px]">Design\Downloads</code>).
                  </li>
                  <li>
                    <strong className={textPrimary}>File Extension</strong> — matches single or compound extensions like <code className="font-mono text-[11.5px]">.pdf</code> or <code className="font-mono text-[11.5px]">.tar.gz</code>.
                  </li>
                  <li>
                    <strong className={textPrimary}>Extension Fallback</strong> — unmatched files group cleanly under <code className="font-mono text-[11.5px]">Unsorted\&lt;EXT&gt;</code>.
                  </li>
                </ol>
              </div>

              <div className={`pt-3.5 border-t space-y-1.5 ${borderSoft}`}>
                <div className="font-semibold">Live Rule Tester</div>
                <p className={textMuted}>
                  In the <strong className={textPrimary}>Rules</strong> tab, type any filename and optional source domain (like <code className="font-mono text-[11.5px]">Landing-Page.fig</code> + <code className="font-mono text-[11.5px]">figma.com</code>) to see which rule matches immediately.
                </p>
              </div>
            </>
          )}

          {section === 'automation' && (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-semibold">
                  <Bookmark className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>Per-Folder Recipes &amp; Multi-Folder Tray Auto-Watch</span>
                </div>
                <p className={textMuted}>
                  Open <strong className={textPrimary}>Options</strong> and click <strong className={textPrimary}>Save recipe for this folder</strong> to remember its profile, layout, date source, and destination. Turn on <strong className={textPrimary}>Watch this folder</strong> across multiple folders at once (e.g. <code className="font-mono text-[11.5px]">Downloads</code> and <code className="font-mono text-[11.5px]">Desktop</code>) — with <strong className={textPrimary}>Keep watching in system tray</strong> enabled, closing the window keeps Auto-Watch running quietly in the background.
                </p>
              </div>

              <div className={`pt-3.5 border-t space-y-1.5 ${borderSoft}`}>
                <div className="flex items-center gap-2 font-semibold">
                  <Sparkles className="h-4 w-4 text-orange-500 shrink-0" />
                  <span>Cleanup Tab: Exact Duplicates + Archives &amp; Installers</span>
                </div>
                <ul className={`space-y-1.5 pl-4 list-disc ${textMuted}`}>
                  <li>
                    <strong className={textPrimary}>Exact duplicates:</strong> Verifies byte-for-byte matches via SHA-256 and lets you keep the oldest, newest, or path-matched copy.
                  </li>
                  <li>
                    <strong className={textPrimary}>Archives &amp; installers:</strong> Flags <code className="font-mono text-[11.5px]">.zip/.7z/.rar/.tar.gz</code> archives sitting next to an already-extracted folder, plus old <code className="font-mono text-[11.5px]">.exe/.msi</code> installers.
                  </li>
                  <li>
                    <strong className={textPrimary}>Non-destructive quarantine:</strong> Files move to <code className="font-mono text-[11.5px]">_Quarantined_Duplicates</code> or <code className="font-mono text-[11.5px]">_Quarantined_Cleanup</code> and can be restored anytime from <strong className={textPrimary}>History</strong>.
                  </li>
                </ul>
              </div>
            </>
          )}

          {section === 'safety' && (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-semibold">
                  <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Automatic Protection &amp; 100% Offline Guarantee</span>
                </div>
                <p className={textMuted}>
                  SentinelFS automatically skips coding projects (<code className="font-mono text-[11.5px]">.git</code>, <code className="font-mono text-[11.5px]">package.json</code>, <code className="font-mono text-[11.5px]">node_modules</code>, Python venvs, Cargo, etc.), unpacked portable apps, symlinks, UNC shares, and system directories. You can add custom excluded folders anytime from <strong className={textPrimary}>Options → Protected folders</strong>. Packaged builds make zero outbound network requests.
                </p>
              </div>

              <div className={`pt-3.5 border-t space-y-2 ${borderSoft}`}>
                <div className="flex items-center gap-2 font-semibold">
                  <Keyboard className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>Keyboard shortcuts</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { keys: 'Ctrl + O', desc: 'Choose folder' },
                    { keys: 'Ctrl + F', desc: 'Filter files or domains' },
                    { keys: 'F5', desc: 'Rescan current folder' },
                    { keys: 'F1', desc: 'Open this Quick Guide' },
                    { keys: 'Esc', desc: 'Close drawer, popover, or modal' },
                    { keys: 'Right-click row', desc: 'Reveal file in Explorer' },
                  ].map(item => (
                    <div
                      key={item.keys}
                      className={`px-3 py-2 rounded-[6px] border flex items-center justify-between gap-2 ${surfaceSub} ${borderSoft}`}
                    >
                      <span className={`text-[12px] ${textMuted}`}>{item.desc}</span>
                      <kbd className={`px-1.5 py-0.5 rounded-[4px] border font-mono text-[11px] shrink-0 ${kbdStyle}`}>
                        {item.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className={`px-5 py-3 border-t flex items-center justify-between shrink-0 ${surfaceSub} ${borderSoft}`}>
          <span className={`text-[11.5px] ${textMuted}`}>
            Tip: Press <kbd className={`px-1 py-0.5 rounded border font-mono text-[10.5px] ${kbdStyle}`}>F1</kbd> anytime to open this guide
          </span>
          <button
            type="button"
            onClick={onClose}
            className={`h-8 px-4 rounded-[6px] border text-[12px] font-medium transition-colors ${controlBtn}`}
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
