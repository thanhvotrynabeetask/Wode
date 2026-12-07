import React from 'react';
import { LayoutDiagramLegend } from '../../services/LayoutEngine';
import { LegendSwatch } from './LegendSwatch';
import { BookOpen, Edit3, EyeOff, Plus } from 'lucide-react';
import { useTranslation } from '../../i18n';

interface LegendStripRendererProps {
  legends: LayoutDiagramLegend[];
  isDark?: boolean;
  onEditLegend: (diagramId: string) => void;
  onToggleLegend: (diagramId: string, enabled: boolean) => void;
}

export const LegendStripRenderer: React.FC<LegendStripRendererProps> = ({
  legends,
  isDark = false,
  onEditLegend,
  onToggleLegend,
}) => {
  const { t } = useTranslation();

  return (
    <g>
      {legends.map((leg) => {
        const showRow = leg.enabled && leg.visibleItems.length > 0;

        return (
          <foreignObject
            key={`legend_${leg.diagramId}`}
            x={leg.x}
            y={leg.y}
            width={Math.max(400, leg.width)}
            height={leg.height + 6}
            style={{ overflow: 'visible' }}
          >
            <div
              className="flex items-center justify-start h-8 select-none"
              onMouseDown={(e) => e.stopPropagation()}
            >
              {showRow ? (
                <div
                  className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border text-[11px] max-w-full overflow-x-auto no-scrollbar ${
                    isDark
                      ? 'bg-slate-900/90 border-slate-800 text-slate-300'
                      : 'bg-white/95 border-gray-200 text-gray-700 shadow-xs'
                  }`}
                >
                  <span
                    className={`inline-flex items-center gap-1 font-semibold text-[10px] uppercase tracking-wider shrink-0 ${
                      isDark ? 'text-slate-400' : 'text-gray-500'
                    }`}
                  >
                    <BookOpen size={11} className="text-blue-500" />
                    {t('canvas.legendTitle')}
                  </span>

                  <span className={`w-px h-3.5 shrink-0 ${isDark ? 'bg-slate-700' : 'bg-gray-200'}`} />

                  <div className="flex items-center gap-2.5 shrink-0">
                    {leg.visibleItems.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => onEditLegend(leg.diagramId)}
                        className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded transition-colors shrink-0 ${
                          isDark ? 'hover:bg-slate-800' : 'hover:bg-gray-100'
                        }`}
                        title={t('canvas.legendEdit')}
                      >
                        <LegendSwatch item={item} isDark={isDark} />
                        <span className="whitespace-nowrap font-medium">{item.label}</span>
                      </button>
                    ))}
                  </div>

                  <span data-export-ignore="true" className={`w-px h-3.5 shrink-0 ${isDark ? 'bg-slate-700' : 'bg-gray-200'}`} />

                  <button
                    data-export-ignore="true"
                    type="button"
                    onClick={() => onEditLegend(leg.diagramId)}
                    className={`relative inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors shrink-0 ${
                      isDark
                        ? 'text-slate-400 hover:text-blue-300 hover:bg-slate-800'
                        : 'text-gray-500 hover:text-blue-600 hover:bg-gray-100'
                    }`}
                    title={leg.hasNewDetected ? t('canvas.legendNewBadge') : t('canvas.legendEdit')}
                  >
                    <Edit3 size={11} />
                    {leg.hasNewDetected && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                    )}
                  </button>

                  <button
                    data-export-ignore="true"
                    type="button"
                    onClick={() => onToggleLegend(leg.diagramId, false)}
                    className={`inline-flex items-center p-0.5 rounded transition-colors shrink-0 ${
                      isDark
                        ? 'text-slate-500 hover:text-slate-200 hover:bg-slate-800'
                        : 'text-gray-400 hover:text-gray-700 hover:bg-gray-100'
                    }`}
                    title={t('canvas.legendHide')}
                  >
                    <EyeOff size={11} />
                  </button>
                </div>
              ) : (
                <button
                  data-export-ignore="true"
                  type="button"
                  onClick={() => {
                    if (!leg.enabled) {
                      onToggleLegend(leg.diagramId, true);
                    } else {
                      onEditLegend(leg.diagramId);
                    }
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                    isDark
                      ? 'bg-slate-900/70 border-slate-800 text-slate-400 hover:text-blue-300 hover:border-slate-700'
                      : 'bg-white/90 border-gray-200 text-gray-500 hover:text-blue-600 hover:border-gray-300'
                  }`}
                  title={leg.enabled ? t('canvas.legendAddCustom') : t('canvas.legendShow')}
                >
                  <Plus size={11} />
                  <span>{t('canvas.legendTitle')}</span>
                </button>
              )}
            </div>
          </foreignObject>
        );
      })}
    </g>
  );
};
