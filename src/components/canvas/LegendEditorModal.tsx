import React, { useState } from 'react';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { LegendSwatch } from './LegendSwatch';
import { FlowType, LegendItem } from '../../types/schema';
import { Eye, EyeOff, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useTranslation } from '../../i18n';

interface LegendEditorModalProps {
  isOpen: boolean;
  diagramTitle: string;
  enabled: boolean;
  items: LegendItem[];
  hasNewDetected: boolean;
  isDark?: boolean;
  onClose: () => void;
  onToggleEnabled: (enabled: boolean) => void;
  onUpdateItem: (key: string, updates: Partial<Omit<LegendItem, 'id' | 'key'>>) => void;
  onAddCustomItem: (item: Omit<LegendItem, 'id' | 'key' | 'source' | 'visible'>) => void;
  onRemoveItem: (key: string) => void;
  onSyncFromDiagram: () => void;
}

const SWATCH_COLORS = ['#10B981', '#EF4444', '#3B82F6', '#F59E0B', '#8B5CF6', '#64748B'];

export const LegendEditorModal: React.FC<LegendEditorModalProps> = ({
  isOpen,
  diagramTitle,
  enabled,
  items,
  hasNewDetected,
  isDark = false,
  onClose,
  onToggleEnabled,
  onUpdateItem,
  onAddCustomItem,
  onRemoveItem,
  onSyncFromDiagram,
}) => {
  const { t } = useTranslation();
  const [newLabel, setNewLabel] = useState('');
  const [newStyle, setNewStyle] = useState<'solid' | 'dashed' | 'dotted' | 'dot'>('solid');
  const [newColor, setNewColor] = useState('#3B82F6');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    onAddCustomItem({
      kind: 'custom',
      label: newLabel.trim(),
      color: newColor,
      flow_type: newStyle === 'dot' ? undefined : (newStyle as FlowType),
    });
    setNewLabel('');
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`${t('canvas.legendEdit')} — ${diagramTitle}`}
      size="lg"
    >
      <div className="space-y-4 text-xs text-gray-700 dark:text-slate-300">
        {/* Top bar: Visibility toggle + Auto-sync */}
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-gray-200 dark:border-slate-800">
          <label className="flex items-center gap-2 cursor-pointer font-medium">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => onToggleEnabled(e.target.checked)}
              className="accent-blue-600 rounded"
            />
            <span>{enabled ? t('canvas.legendShow') : t('canvas.legendHide')}</span>
          </label>

          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw size={13} />}
            onClick={onSyncFromDiagram}
          >
            {t('canvas.legendSync')}
            {hasNewDetected && (
              <span className="ml-1.5 w-2 h-2 rounded-full bg-amber-400 inline-block" />
            )}
          </Button>
        </div>

        {/* Existing auto + custom legend items */}
        <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
          {items.length === 0 ? (
            <p className="text-gray-400 dark:text-slate-500 italic py-4 text-center">
              {t('canvas.legendEmpty')}
            </p>
          ) : (
            items.map((item) => (
              <div
                key={item.key}
                className={`flex items-center gap-2 p-2 rounded-lg border ${
                  item.visible
                    ? 'border-gray-200 dark:border-slate-700 bg-gray-50/70 dark:bg-slate-800/50'
                    : 'border-dashed border-gray-200 dark:border-slate-800 opacity-55'
                }`}
              >
                <div className="w-7 flex items-center justify-center shrink-0">
                  <LegendSwatch item={item} isDark={isDark} />
                </div>

                <input
                  type="text"
                  value={item.label}
                  onChange={(e) => onUpdateItem(item.key, { label: e.target.value })}
                  className="flex-1 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded px-2 py-1 text-xs text-gray-800 dark:text-slate-100 outline-none focus:border-blue-500"
                />

                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded font-mono shrink-0 ${
                    item.source === 'manual'
                      ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300'
                      : item.source === 'ai'
                      ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300'
                      : 'bg-gray-200 text-gray-600 dark:bg-slate-700 dark:text-slate-300'
                  }`}
                >
                  {item.source}
                </span>

                <button
                  type="button"
                  onClick={() => onUpdateItem(item.key, { visible: !item.visible })}
                  className="p-1 rounded hover:bg-gray-200 dark:hover:bg-slate-700 text-gray-500 dark:text-slate-400"
                  title={item.visible ? t('canvas.legendHide') : t('canvas.legendShow')}
                >
                  {item.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>

                {item.kind === 'custom' && (
                  <button
                    type="button"
                    onClick={() => onRemoveItem(item.key)}
                    className="p-1 rounded hover:bg-red-100 dark:hover:bg-red-950/60 text-red-500"
                    title={t('common.delete')}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))
          )}
        </div>

        {/* Add Custom Manual Item */}
        <form
          onSubmit={handleAdd}
          className="pt-3 border-t border-gray-200 dark:border-slate-800 space-y-2.5"
        >
          <div className="font-semibold text-gray-800 dark:text-slate-200 flex items-center gap-1.5">
            <Plus size={13} className="text-blue-500" />
            <span>{t('canvas.legendAddCustom')}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={newStyle}
              onChange={(e) => setNewStyle(e.target.value as typeof newStyle)}
              className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded px-2 py-1.5 text-xs outline-none"
            >
              <option value="solid">{t('canvas.legendSwatchSolid')}</option>
              <option value="dashed">{t('canvas.legendSwatchDashed')}</option>
              <option value="dotted">{t('canvas.legendSwatchDotted')}</option>
              <option value="dot">{t('canvas.legendSwatchDot')}</option>
            </select>

            <div className="flex items-center gap-1">
              {SWATCH_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewColor(c)}
                  className={`w-5 h-5 rounded-full border-2 transition-transform ${
                    newColor === c ? 'border-white scale-110 ring-2 ring-blue-500' : 'border-transparent'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>

            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder={t('canvas.legendLabelPlaceholder')}
              className="flex-1 min-w-[180px] bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
            />

            <Button type="submit" variant="primary" size="sm" icon={<Plus size={13} />}>
              {t('common.add')}
            </Button>
          </div>
        </form>

        <div className="flex justify-end pt-1">
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('common.close')}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
