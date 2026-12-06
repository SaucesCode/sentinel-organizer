import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'info';
  isDarkMode?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  isDarkMode = false,
  onConfirm,
  onCancel
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  const confirmBtnClass =
    tone === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : tone === 'warning'
        ? 'bg-amber-600 hover:bg-amber-700 text-white'
        : 'bg-blue-600 hover:bg-blue-700 text-white';

  const iconColor =
    tone === 'danger'
      ? 'text-rose-600 dark:text-rose-400'
      : tone === 'warning'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-blue-600 dark:text-blue-400';

  const borderSoft = isDarkMode ? 'border-[#24272f]' : 'border-[#e8e8e5]';
  const textMuted = isDarkMode ? 'text-[#8b919e]' : 'text-[#6b6b67]';

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`border rounded-[10px] w-full max-w-md shadow-xl overflow-hidden ${
          isDarkMode
            ? 'bg-[#1a1d24] border-[#2d313b] text-[#eceef2]'
            : 'bg-white border-[#e2e2dd] text-[#171717]'
        }`}
      >
        <div className={`px-4 py-3 border-b flex items-center justify-between ${borderSoft}`}>
          <div className="flex items-center gap-2">
            <AlertTriangle className={`h-4 w-4 shrink-0 ${iconColor}`} />
            <h3 id="confirm-dialog-title" className="text-[13px] font-semibold">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className={`p-1 rounded-[5px] transition-colors ${
              isDarkMode ? 'text-[#8b919e] hover:text-white hover:bg-white/[0.06]' : 'text-[#6b6b67] hover:text-[#171717] hover:bg-black/[0.04]'
            }`}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4">
          <p className={`text-[12.5px] leading-relaxed ${textMuted}`}>
            {message}
          </p>

          <div className={`flex items-center justify-end gap-2 mt-4 pt-3 border-t ${borderSoft}`}>
            <button
              type="button"
              onClick={onCancel}
              className={`h-8 px-3.5 rounded-[6px] border text-[12px] font-medium transition-colors ${
                isDarkMode
                  ? 'bg-[#1d2027] hover:bg-[#252932] text-[#eceef2] border-[#2d313b]'
                  : 'bg-white hover:bg-[#f5f5f3] text-[#262626] border-[#dfdfd9]'
              }`}
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              className={`h-8 px-3.5 rounded-[6px] text-[12px] font-medium transition-colors active:scale-[0.99] ${confirmBtnClass}`}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
