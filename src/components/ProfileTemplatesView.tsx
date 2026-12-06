import React, { useState, useMemo, useEffect } from 'react';
import {
  SlidersHorizontal, Plus, Trash2, CheckCircle2, Folder, Check,
  AlertTriangle, RotateCcw, Pencil, FlaskConical, ArrowRight, X
} from 'lucide-react';
import { OrganizeProfile, OrganizeRule } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface ProfileTemplatesViewProps {
  profiles: OrganizeProfile[];
  activeProfileId: string;
  onUpdateProfiles: (profiles: OrganizeProfile[], activeId: string) => void;
  isDarkMode?: boolean;
}

export const ProfileTemplatesView: React.FC<ProfileTemplatesViewProps> = ({
  profiles,
  activeProfileId,
  onUpdateProfiles,
  isDarkMode = false
}) => {
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(activeProfileId);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showNewTemplateModal, setShowNewTemplateModal] = useState<boolean>(false);
  const [pendingDeleteProfile, setPendingDeleteProfile] = useState<OrganizeProfile | null>(null);
  const [pendingResetProfile, setPendingResetProfile] = useState<OrganizeProfile | null>(null);
  const [newTemplateName, setNewTemplateName] = useState<string>('');
  const [newTemplateDesc, setNewTemplateDesc] = useState<string>('');

  const [showAddRule, setShowAddRule] = useState<boolean>(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleName, setRuleName] = useState<string>('');
  const [ruleType, setRuleType] = useState<'extension' | 'regex' | 'source'>('extension');
  const [rulePattern, setRulePattern] = useState<string>('');
  const [ruleTarget, setRuleTarget] = useState<string>('');
  const [testFilename, setTestFilename] = useState<string>('');
  const [testSourceDomain, setTestSourceDomain] = useState<string>('');

  useEffect(() => {
    if (!showNewTemplateModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowNewTemplateModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showNewTemplateModal]);

  const currentProfile = profiles.find(p => p.id === selectedTemplateId) || profiles[0];

  const makeUniqueId = (prefix: string) =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `${prefix}_${crypto.randomUUID().slice(0, 8)}`
      : `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  const handleSetActive = (id: string) => {
    onUpdateProfiles(profiles, id);
    setStatusMessage({ type: 'success', text: `Active profile set to "${profiles.find(p => p.id === id)?.name}".` });
  };

  const handleCreateTemplate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTemplateName.trim()) return;

    const newProfile: OrganizeProfile = {
      id: makeUniqueId('custom'),
      name: newTemplateName.trim(),
      description: newTemplateDesc.trim() || 'Custom organization profile',
      isBuiltin: false,
      rules: [...(currentProfile?.rules || [])]
    };

    const next = [...profiles, newProfile];
    onUpdateProfiles(next, newProfile.id);
    setSelectedTemplateId(newProfile.id);
    setNewTemplateName('');
    setNewTemplateDesc('');
    setShowNewTemplateModal(false);
    setStatusMessage({ type: 'success', text: `Created profile "${newProfile.name}".` });
  };

  const handleDeleteTemplate = (id: string) => {
    const toDelete = profiles.find(p => p.id === id);
    if (!toDelete) return;
    if (toDelete.isBuiltin) {
      setStatusMessage({ type: 'error', text: 'Built-in profiles cannot be deleted.' });
      return;
    }
    setPendingDeleteProfile(toDelete);
  };

  const confirmDeleteTemplate = () => {
    const toDelete = pendingDeleteProfile;
    if (!toDelete) return;
    setPendingDeleteProfile(null);

    const next = profiles.filter(p => p.id !== toDelete.id);
    if (next.length === 0) return;
    const nextActive = activeProfileId === toDelete.id ? next[0].id : activeProfileId;
    onUpdateProfiles(next, nextActive);
    setSelectedTemplateId(next[0].id);
    setStatusMessage({ type: 'success', text: `Deleted profile "${toDelete.name}".` });
  };

  const confirmResetBuiltinProfile = async () => {
    const toReset = pendingResetProfile;
    if (!toReset) return;
    setPendingResetProfile(null);
    try {
      if (!window.sentinelAPI?.resetBuiltinProfile) return;
      const updated = await window.sentinelAPI.resetBuiltinProfile(toReset.id);
      if (updated?.profiles) {
        onUpdateProfiles(updated.profiles, updated.activeProfileId || activeProfileId);
        setStatusMessage({ type: 'success', text: `Restored default rules for "${toReset.name}".` });
      }
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to restore profile defaults.' });
    }
  };

  const handleToggleRule = (ruleId: string) => {
    if (!currentProfile) return;
    const nextRules = currentProfile.rules.map(r => r.id === ruleId ? { ...r, enabled: !r.enabled } : r);
    const nextProfiles = profiles.map(p => p.id === currentProfile.id ? { ...p, rules: nextRules } : p);
    onUpdateProfiles(nextProfiles, activeProfileId);
  };

  const handleDeleteRule = (ruleId: string) => {
    if (!currentProfile) return;
    const nextRules = currentProfile.rules.filter(r => r.id !== ruleId);
    const nextProfiles = profiles.map(p => p.id === currentProfile.id ? { ...p, rules: nextRules } : p);
    onUpdateProfiles(nextProfiles, activeProfileId);
  };

  const startEditRule = (rule: OrganizeRule) => {
    setEditingRuleId(rule.id);
    setRuleName(rule.name);
    setRuleType(rule.type);
    setRulePattern(rule.pattern);
    setRuleTarget(rule.targetFolder);
    setShowAddRule(true);
  };

  const cancelRuleForm = () => {
    setShowAddRule(false);
    setEditingRuleId(null);
    setRuleName('');
    setRulePattern('');
    setRuleTarget('');
  };

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentProfile) return;
    const cleanName = ruleName.trim();
    const cleanPattern = rulePattern.trim();
    const cleanTarget = ruleTarget.trim();
    if (!cleanName || !cleanPattern || !cleanTarget) {
      setStatusMessage({ type: 'error', text: 'Please fill out all rule fields.' });
      return;
    }

    if (ruleType === 'regex') {
      if (cleanPattern.length > 250) {
        setStatusMessage({ type: 'error', text: 'Regex pattern must be 250 characters or fewer.' });
        return;
      }
      if (!/^[\w\s\-|,]+$/i.test(cleanPattern)) {
        try {
          new RegExp(cleanPattern, 'i');
        } catch (err: any) {
          setStatusMessage({ type: 'error', text: `Invalid regex pattern: ${err.message}` });
          return;
        }
        if (/\\[1-9]/.test(cleanPattern) || /\([^)]*[+*|][^)]*\)[+*]/.test(cleanPattern)) {
          setStatusMessage({ type: 'error', text: 'Pattern rejected for safety (nested quantifiers or backreferences can stall scanning).' });
          return;
        }
      }
    }

    if (editingRuleId) {
      const nextRules = currentProfile.rules.map(r =>
        r.id === editingRuleId
          ? { ...r, name: cleanName, type: ruleType, pattern: cleanPattern, targetFolder: cleanTarget }
          : r
      );
      const nextProfiles = profiles.map(p => p.id === currentProfile.id ? { ...p, rules: nextRules } : p);
      onUpdateProfiles(nextProfiles, activeProfileId);
      cancelRuleForm();
      setStatusMessage({ type: 'success', text: `Updated rule "${cleanName}".` });
      return;
    }

    const newRule: OrganizeRule = {
      id: makeUniqueId('rule'),
      name: cleanName,
      type: ruleType,
      pattern: cleanPattern,
      targetFolder: cleanTarget,
      enabled: true
    };

    const nextRules = [newRule, ...currentProfile.rules];
    const nextProfiles = profiles.map(p => p.id === currentProfile.id ? { ...p, rules: nextRules } : p);
    onUpdateProfiles(nextProfiles, activeProfileId);

    cancelRuleForm();
    setStatusMessage({ type: 'success', text: `Added rule to "${currentProfile.name}".` });
  };

  // Live filename tester matching Sentinel's backend rule evaluation priority
  const testMatch = useMemo(() => {
    const raw = testFilename.trim();
    if (!raw || !currentProfile) return null;
    const lowerFile = raw.toLowerCase();
    const lastDot = raw.lastIndexOf('.');
    const baseName = lastDot > 0 ? raw.slice(0, lastDot) : raw;
    const ext = lastDot > 0 ? lowerFile.slice(lastDot) : '';
    const tokens = baseName
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/([a-zA-Z])([0-9])/g, '$1 $2')
      .replace(/([0-9])([a-zA-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9]+/i)
      .filter(Boolean);
    const lowerBase = baseName.toLowerCase();

    for (const rule of currentProfile.rules) {
      if (!rule.enabled || rule.type !== 'regex') continue;
      const pat = rule.pattern.trim();
      if (!pat) continue;
      if (/^[\w\s\-|,]+$/i.test(pat)) {
        const kws = pat.split(/[|,]/).map(s => s.trim().toLowerCase()).filter(Boolean);
        for (const kw of kws) {
          if (tokens.includes(kw)) return { ruleId: rule.id, ruleName: rule.name, targetFolder: rule.targetFolder };
          const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          if (new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`, 'i').test(lowerBase)) {
            return { ruleId: rule.id, ruleName: rule.name, targetFolder: rule.targetFolder };
          }
        }
      } else {
        try {
          const re = new RegExp(pat, 'i');
          if (re.test(baseName) || re.test(raw)) {
            return { ruleId: rule.id, ruleName: rule.name, targetFolder: rule.targetFolder };
          }
        } catch {}
      }
    }

    for (const rule of currentProfile.rules) {
      if (!rule.enabled || rule.type !== 'source') continue;
      const cleanDomain = testSourceDomain
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/^www\./, '')
        .split('/')[0]
        .split(':')[0]
        .replace(/^\.+|\.+$/g, '');
      if (!cleanDomain) continue;
      const domainPatterns = rule.pattern
        .toLowerCase()
        .split(/[|,]/)
        .map(s => s.trim().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split(':')[0].replace(/^\.+|\.+$/g, ''))
        .filter(Boolean);
      for (const dp of domainPatterns) {
        if (cleanDomain === dp || cleanDomain.endsWith(`.${dp}`)) {
          return { ruleId: rule.id, ruleName: rule.name, targetFolder: rule.targetFolder };
        }
      }
    }

    for (const rule of currentProfile.rules) {
      if (!rule.enabled || rule.type !== 'extension') continue;
      const parts = rule.pattern.toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
      for (const p of parts) {
        const dotted = p.startsWith('.') ? p : `.${p}`;
        if (dotted.indexOf('.', 1) !== -1) {
          if (lowerFile.endsWith(dotted)) return { ruleId: rule.id, ruleName: rule.name, targetFolder: rule.targetFolder };
        } else if (ext && ext === dotted) {
          return { ruleId: rule.id, ruleName: rule.name, targetFolder: rule.targetFolder };
        }
      }
    }

    const cleanExt = (ext ? ext.slice(1).replace(/[^a-z0-9]/gi, '').toUpperCase() : '') || 'NO_EXT';
    return { ruleId: 'fallback', ruleName: 'Extension fallback', targetFolder: `Unsorted\\${cleanExt}` };
  }, [testFilename, testSourceDomain, currentProfile]);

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

  if (!currentProfile) {
    return (
      <div className="flex-1 h-full flex flex-col items-center justify-center p-10 text-center">
        <SlidersHorizontal className={`h-8 w-8 mb-3 stroke-[1.4] ${isDarkMode ? 'text-[#363b47]' : 'text-[#cfcfc9]'}`} />
        <p className={`text-[13px] font-medium ${textPrimary}`}>Loading profiles…</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full select-none overflow-hidden">
      {/* Single Clean Header */}
      <div className={`px-5 py-3 border-b flex items-center justify-between gap-4 shrink-0 ${borderSoft}`}>
        <div className="flex items-center gap-3 min-w-0">
          <h1 className={`text-[15px] font-semibold tracking-[-0.015em] shrink-0 ${textPrimary}`}>
            Sorting rules
          </h1>
          <span className={`text-[12px] truncate ${textMuted}`}>
            Match files by filename pattern, download source URL, or extension
          </span>
        </div>

        <button
          onClick={() => setShowNewTemplateModal(true)}
          className="h-8 px-3.5 bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white font-medium rounded-[6px] text-[12px] transition-all inline-flex items-center gap-1.5 shadow-[0_1px_2px_rgba(37,99,235,0.25)] shrink-0"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New profile</span>
        </button>
      </div>

      {/* Inline Status Notification */}
      {statusMessage && (
        <div className={`px-5 py-2 border-b flex items-center justify-between gap-3 text-[12px] shrink-0 ${
          statusMessage.type === 'success'
            ? isDarkMode ? 'bg-emerald-950/35 border-emerald-900/50 text-emerald-200' : 'bg-emerald-50 border-emerald-200/80 text-emerald-900'
            : isDarkMode ? 'bg-rose-950/35 border-rose-900/50 text-rose-200' : 'bg-rose-50 border-rose-200/80 text-rose-900'
        }`}>
          <div className="flex items-center gap-2 truncate">
            {statusMessage.type === 'error' ? (
              <AlertTriangle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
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

      {/* Master-Detail Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Profile List */}
        <aside className={`w-60 border-r flex flex-col shrink-0 overflow-hidden ${surfaceSub} ${borderSoft}`}>
          <div className={`px-4 py-2.5 text-[11.5px] font-medium ${textMuted}`}>
            Profiles ({profiles.length})
          </div>
          <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1">
            {profiles.map(p => {
              const isSelected = p.id === currentProfile.id;
              const isActive = p.id === activeProfileId;

              return (
                <div
                  key={p.id}
                  onClick={() => setSelectedTemplateId(p.id)}
                  className={`px-3 py-2.5 rounded-[7px] cursor-pointer transition-colors ${
                    isSelected
                      ? isDarkMode
                        ? 'bg-[#20232a] text-white'
                        : 'bg-white text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.05)] ring-1 ring-black/[0.06]'
                      : isDarkMode
                        ? 'text-[#b7bcc8] hover:bg-white/[0.04]'
                        : 'text-[#40403d] hover:bg-black/[0.035]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[12.5px] truncate">{p.name}</span>
                    {isActive ? (
                      <span className={`inline-flex items-center gap-1 text-[10.5px] px-1.5 py-0.5 rounded-[5px] font-medium shrink-0 ${
                        isDarkMode ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-600/10 text-emerald-800'
                      }`}>
                        <Check className="h-2.5 w-2.5" />
                        Active
                      </span>
                    ) : (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSetActive(p.id);
                        }}
                        className={`text-[11px] px-2 py-0.5 rounded-[5px] border shrink-0 transition-colors ${controlBtn}`}
                      >
                        Use
                      </button>
                    )}
                  </div>
                  <p className={`text-[11.5px] mt-1 line-clamp-1 ${textMuted}`}>
                    {p.description}
                  </p>
                  <div className={`mt-1.5 flex items-center justify-between text-[11px] tabular-nums ${textMuted}`}>
                    <span>{p.rules.length} {p.rules.length === 1 ? 'rule' : 'rules'}</span>
                    {!p.isBuiltin && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteTemplate(p.id);
                        }}
                        className="opacity-70 hover:opacity-100 hover:text-rose-500 p-0.5"
                        title="Delete custom profile"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right Rules Detail Pane */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {/* Selected Profile Header */}
          <div className={`px-5 py-3 border-b flex items-center justify-between gap-4 shrink-0 ${borderSoft}`}>
            <div className="min-w-0">
              <div className={`text-[13.5px] font-semibold truncate ${textPrimary}`}>{currentProfile.name}</div>
              <div className={`text-[12px] truncate ${textMuted}`}>{currentProfile.description}</div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {currentProfile.isBuiltin && window.sentinelAPI?.resetBuiltinProfile && (
                <button
                  onClick={() => setPendingResetProfile(currentProfile)}
                  className={`h-8 px-3 border rounded-[6px] text-[12px] font-medium transition-colors inline-flex items-center gap-1.5 ${controlBtn}`}
                  title="Restore this built-in profile back to its original default rules"
                >
                  <RotateCcw className="h-3.5 w-3.5 opacity-75" />
                  <span>Reset defaults</span>
                </button>
              )}
              <button
                onClick={() => {
                  if (showAddRule && !editingRuleId) {
                    cancelRuleForm();
                  } else {
                    setEditingRuleId(null);
                    setRuleName('');
                    setRuleType('extension');
                    setRulePattern('');
                    setRuleTarget('');
                    setShowAddRule(true);
                  }
                }}
                className={`h-8 px-3 border rounded-[6px] text-[12px] font-medium transition-colors inline-flex items-center gap-1.5 ${controlBtn}`}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add rule</span>
              </button>
            </div>
          </div>

          {/* Live Filename Tester Strip */}
          <div className={`px-5 py-2 border-b flex flex-wrap items-center gap-2.5 text-[12px] shrink-0 ${surfaceSub} ${borderSoft}`}>
            <div className={`inline-flex items-center gap-1.5 shrink-0 ${textMuted}`}>
              <FlaskConical className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span>Test filename:</span>
            </div>
            <input
              type="text"
              value={testFilename}
              onChange={(e) => setTestFilename(e.target.value)}
              placeholder="e.g. invoice_2026.pdf or release.tar.gz"
              className={`h-7 w-56 border rounded-[6px] px-2.5 text-[12px] font-mono focus:outline-none ${inputStyle}`}
            />
            <input
              type="text"
              value={testSourceDomain}
              onChange={(e) => setTestSourceDomain(e.target.value)}
              placeholder="from domain (optional, e.g. github.com)"
              className={`h-7 w-56 border rounded-[6px] px-2.5 text-[12px] font-mono focus:outline-none ${inputStyle}`}
            />
            {testMatch && (
              <div className="flex items-center gap-2 min-w-0 text-[12px]">
                <ArrowRight className={`h-3.5 w-3.5 shrink-0 ${textMuted}`} />
                <span className="font-mono font-medium text-emerald-700 dark:text-emerald-400 truncate">
                  {testMatch.targetFolder.replace(/\//g, '\\')}
                </span>
                <span className={`text-[11px] px-2 py-0.5 rounded-[5px] shrink-0 ${
                  testMatch.ruleId === 'fallback'
                    ? isDarkMode ? 'bg-white/[0.06] text-[#8b919e]' : 'bg-black/[0.05] text-[#6b6b67]'
                    : isDarkMode ? 'bg-emerald-500/15 text-emerald-300' : 'bg-emerald-600/10 text-emerald-800'
                }`}>
                  {testMatch.ruleName}
                </span>
              </div>
            )}
          </div>

          {/* Add / Edit Rule Inline Form */}
          {showAddRule && (
            <form onSubmit={handleAddRule} className={`px-5 py-3 border-b space-y-2.5 shrink-0 ${surfaceSub} ${borderSoft}`}>
              <div className="grid grid-cols-4 gap-2">
                <input
                  type="text"
                  placeholder="Rule name (e.g. Raw photos)"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  className={`h-8 border rounded-[6px] px-2.5 text-[12px] focus:outline-none ${inputStyle}`}
                />
                <select
                  value={ruleType}
                  onChange={(e) => setRuleType(e.target.value as 'extension' | 'regex' | 'source')}
                  className={`h-8 border rounded-[6px] px-2.5 text-[12px] focus:outline-none ${inputStyle}`}
                >
                  <option value="extension">File extensions (.ext)</option>
                  <option value="regex">Filename pattern / regex</option>
                  <option value="source">Download source (domain)</option>
                </select>
                <input
                  type="text"
                  placeholder={
                    ruleType === 'source'
                      ? 'Domains (github.com, figma.com)'
                      : ruleType === 'regex'
                        ? 'Keywords or regex (invoice|receipt)'
                        : 'Extensions (.cr2, .nef, .tar.gz)'
                  }
                  value={rulePattern}
                  onChange={(e) => setRulePattern(e.target.value)}
                  className={`h-8 border rounded-[6px] px-2.5 text-[12px] font-mono focus:outline-none ${inputStyle}`}
                />
                <input
                  type="text"
                  placeholder="Destination folder (e.g. Photos\RAW)"
                  value={ruleTarget}
                  onChange={(e) => setRuleTarget(e.target.value)}
                  className={`h-8 border rounded-[6px] px-2.5 text-[12px] focus:outline-none ${inputStyle}`}
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={cancelRuleForm}
                  className={`h-7 px-3 rounded-[6px] text-[12px] ${textMuted} hover:underline`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-7 px-3.5 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-[6px] text-[12px]"
                >
                  {editingRuleId ? 'Update rule' : 'Save rule'}
                </button>
              </div>
            </form>
          )}

          {/* Rules Table */}
          <div className="flex-1 overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className={`sticky top-0 z-10 border-b text-[11.5px] font-medium select-none ${surfaceSub} ${borderSoft} ${textMuted}`}>
                <tr>
                  <th className="py-2 pl-5 pr-2 w-12 font-medium">On</th>
                  <th className="py-2 px-3 font-medium w-44">Rule</th>
                  <th className="py-2 px-3 font-medium w-28">Type</th>
                  <th className="py-2 px-3 font-medium">Pattern</th>
                  <th className="py-2 px-3 font-medium w-48">Destination</th>
                  <th className="py-2 pl-2 pr-5 w-20 text-right font-medium"></th>
                </tr>
              </thead>
              <tbody className={`divide-y text-[12.5px] ${isDarkMode ? 'divide-[#1e2128]' : 'divide-[#f1f1ee]'}`}>
                {currentProfile.rules.map(rule => {
                  const isTestHit = testMatch?.ruleId === rule.id;
                  return (
                    <tr
                      key={rule.id}
                      className={`group transition-colors ${
                        isTestHit
                          ? isDarkMode ? 'bg-emerald-500/[0.12]' : 'bg-emerald-50/90'
                          : isDarkMode ? 'hover:bg-white/[0.03]' : 'hover:bg-black/[0.02]'
                      } ${!rule.enabled ? 'opacity-45' : ''}`}
                    >
                      <td className="py-2.5 pl-5 pr-2">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={() => handleToggleRule(rule.id)}
                          className="h-3.5 w-3.5 rounded-[3px] border-neutral-300 text-blue-600 focus:ring-0 cursor-pointer"
                        />
                      </td>
                      <td className={`py-2.5 px-3 font-medium ${textPrimary}`}>{rule.name}</td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded-[5px] text-[11px] font-medium ${
                          rule.type === 'source'
                            ? isDarkMode ? 'bg-blue-500/15 text-blue-300' : 'bg-blue-50 text-blue-700'
                            : isDarkMode ? 'bg-white/[0.06] text-[#a1a7b3]' : 'bg-black/[0.05] text-[#52524e]'
                        }`}>
                          {rule.type === 'extension' ? 'Extension' : rule.type === 'source' ? 'Source URL' : 'Pattern'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <code className={`font-mono text-[11.5px] break-all ${textMuted}`}>
                          {rule.pattern}
                        </code>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="inline-flex items-center gap-1.5 text-[12px] font-mono text-blue-600 dark:text-blue-400">
                          <Folder className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                          <span>{rule.targetFolder}</span>
                        </span>
                      </td>
                      <td className="py-2.5 pl-2 pr-5 text-right">
                        <div className="inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                          <button
                            onClick={() => startEditRule(rule)}
                            className={`p-1 rounded-[5px] ${
                              isDarkMode ? 'text-[#8b919e] hover:text-white hover:bg-white/[0.06]' : 'text-[#6b6b67] hover:text-[#171717] hover:bg-black/[0.05]'
                            }`}
                            title="Edit rule"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteRule(rule.id)}
                            className={`p-1 rounded-[5px] ${
                              isDarkMode ? 'text-[#8b919e] hover:text-rose-400 hover:bg-white/[0.06]' : 'text-[#6b6b67] hover:text-rose-600 hover:bg-black/[0.05]'
                            }`}
                            title="Delete rule"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Modal for New Profile */}
      {showNewTemplateModal && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setShowNewTemplateModal(false)}
        >
          <form
            onSubmit={handleCreateTemplate}
            onClick={(e) => e.stopPropagation()}
            className={`border rounded-[10px] w-full max-w-sm shadow-xl overflow-hidden ${
              isDarkMode ? 'bg-[#1a1d24] border-[#2d313b] text-[#eceef2]' : 'bg-white border-[#e2e2dd] text-[#171717]'
            }`}
          >
            <div className={`px-4 py-3 border-b flex items-center justify-between ${borderSoft}`}>
              <h3 className="text-[13px] font-semibold">New profile</h3>
              <button
                type="button"
                onClick={() => setShowNewTemplateModal(false)}
                className={`p-1 rounded-[5px] ${textMuted}`}
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className={`block mb-1 text-[12px] font-medium ${textMuted}`}>Profile name</label>
                <input
                  type="text"
                  placeholder="e.g. Photography Studio"
                  value={newTemplateName}
                  onChange={(e) => setNewTemplateName(e.target.value)}
                  className={`w-full h-8 border rounded-[6px] px-2.5 text-[12.5px] focus:outline-none ${inputStyle}`}
                  autoFocus
                />
              </div>
              <div>
                <label className={`block mb-1 text-[12px] font-medium ${textMuted}`}>Description</label>
                <input
                  type="text"
                  placeholder="Brief summary of this profile…"
                  value={newTemplateDesc}
                  onChange={(e) => setNewTemplateDesc(e.target.value)}
                  className={`w-full h-8 border rounded-[6px] px-2.5 text-[12.5px] focus:outline-none ${inputStyle}`}
                />
              </div>
              <div className={`flex justify-end gap-2 pt-3 border-t ${borderSoft}`}>
                <button
                  type="button"
                  onClick={() => setShowNewTemplateModal(false)}
                  className={`h-8 px-3.5 rounded-[6px] border text-[12px] font-medium ${controlBtn}`}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-8 px-3.5 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-[6px] text-[12px]"
                >
                  Create profile
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={pendingDeleteProfile !== null}
        title="Delete custom profile"
        message={
          pendingDeleteProfile
            ? `Permanently delete custom profile "${pendingDeleteProfile.name}" and its ${pendingDeleteProfile.rules.length} rule(s)?`
            : ''
        }
        confirmLabel="Delete profile"
        tone="danger"
        isDarkMode={isDarkMode}
        onConfirm={confirmDeleteTemplate}
        onCancel={() => setPendingDeleteProfile(null)}
      />
      <ConfirmDialog
        open={pendingResetProfile !== null}
        title="Reset built-in profile"
        message={
          pendingResetProfile
            ? `Restore "${pendingResetProfile.name}" back to its factory default rules? Any custom edits made to this built-in profile will be overwritten.`
            : ''
        }
        confirmLabel="Reset defaults"
        tone="warning"
        isDarkMode={isDarkMode}
        onConfirm={confirmResetBuiltinProfile}
        onCancel={() => setPendingResetProfile(null)}
      />
    </div>
  );
};
