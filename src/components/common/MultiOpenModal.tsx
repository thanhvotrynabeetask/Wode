import React from 'react';
import { Modal } from './Modal';
import { Button } from './Button';
import { Layers, Columns, PlusSquare, FileText } from 'lucide-react';
import { useTranslation } from '../../i18n';
import { ProjectSchema } from '../../types/schema';

export interface ParsedDiagramItem {
  schema: ProjectSchema;
  fileName: string;
}

interface MultiOpenModalProps {
  isOpen: boolean;
  items: ParsedDiagramItem[];
  onClose: () => void;
  onSeparateTabs: () => void;
  onCombineNewTab: () => void;
  onAppendCurrentTab: () => void;
}

export const MultiOpenModal: React.FC<MultiOpenModalProps> = ({
  isOpen,
  items,
  onClose,
  onSeparateTabs,
  onCombineNewTab,
  onAppendCurrentTab,
}) => {
  const { t } = useTranslation();

  // Total effective diagram count (expands multi-diagram files if single file chosen)
  const effectiveCount =
    items.length === 1 && (items[0].schema.diagrams?.length || 0) > 1
      ? items[0].schema.diagrams!.length
      : items.length;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('canvas.multiOpenTitle', { count: effectiveCount })}
      size="md"
    >
      <div className="space-y-4 text-xs text-gray-700 dark:text-slate-300">
        <p className="text-gray-600 dark:text-slate-400 leading-relaxed">
          {t('canvas.multiOpenDesc')}
        </p>

        {/* Preview list of chosen files */}
        <div className="max-h-32 overflow-y-auto rounded-lg border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800/60 p-2 space-y-1">
          {items.map((item, idx) => (
            <div key={`${item.fileName}_${idx}`} className="flex items-center gap-2 text-[11px]">
              <FileText size={13} className="text-blue-500 shrink-0" />
              <span className="font-semibold text-gray-800 dark:text-slate-100 truncate">
                {item.schema.metadata?.project_name || item.fileName}
              </span>
              <span className="text-gray-400 dark:text-slate-500 truncate ml-auto shrink-0">
                {item.fileName}
              </span>
            </div>
          ))}
        </div>

        {/* 3 Optional Open Modes */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={onSeparateTabs}
            className="w-full text-left p-3 rounded-xl border border-blue-300 dark:border-blue-700 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100/70 dark:hover:bg-blue-900/40 transition-colors flex items-start gap-3"
          >
            <Columns size={18} className="text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-sm text-blue-800 dark:text-blue-200">
                {t('canvas.multiOpenSeparateTabs', { count: effectiveCount })}
              </div>
              <div className="text-[11px] text-blue-700/80 dark:text-blue-300/80 mt-0.5">
                {t('canvas.multiOpenSeparateTabsDesc')}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={onCombineNewTab}
            className="w-full text-left p-3 rounded-xl border border-gray-200 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors flex items-start gap-3"
          >
            <PlusSquare size={18} className="text-indigo-500 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-sm text-gray-800 dark:text-slate-100">
                {t('canvas.multiOpenOneNewTab')}
              </div>
              <div className="text-[11px] text-gray-500 dark:text-slate-400 mt-0.5">
                {t('canvas.multiOpenOneNewTabDesc')}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={onAppendCurrentTab}
            className="w-full text-left p-3 rounded-xl border border-gray-200 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors flex items-start gap-3"
          >
            <Layers size={18} className="text-emerald-500 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-sm text-gray-800 dark:text-slate-100">
                {t('canvas.multiOpenAppendCurrent')}
              </div>
              <div className="text-[11px] text-gray-500 dark:text-slate-400 mt-0.5">
                {t('canvas.multiOpenAppendCurrentDesc')}
              </div>
            </div>
          </button>
        </div>

        <div className="flex justify-end pt-1">
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
