import React from 'react';
import { CornerSymbol, LegendItem } from '../../types/schema';
import { CornerSymbolIcon } from '../common/CornerSymbolIcon';
import { SYMBOL_DEFAULT_COLORS } from '../../services/LegendService';
import { Database, ArrowLeftRight } from 'lucide-react';

interface LegendSwatchProps {
  item: LegendItem;
  isDark?: boolean;
}

export const LegendSwatch: React.FC<LegendSwatchProps> = ({ item, isDark = false }) => {
  if (item.kind === 'edge' || (item.kind === 'custom' && item.flow_type)) {
    const strokeColor = item.color || (isDark ? '#94A3B8' : '#64748B');
    const dash =
      item.flow_type === 'dashed'
        ? '4 2.5'
        : item.flow_type === 'dotted'
        ? '1.5 2'
        : undefined;
    return (
      <svg width="24" height="10" viewBox="0 0 24 10" className="shrink-0">
        <line
          x1="1"
          y1="5"
          x2="18"
          y2="5"
          stroke={strokeColor}
          strokeWidth="2"
          strokeDasharray={dash}
          strokeLinecap="round"
        />
        <polygon points="17,2 23,5 17,8" fill={strokeColor} />
      </svg>
    );
  }

  if (item.kind === 'symbol' && item.symbol && item.symbol !== 'none') {
    const symColor =
      item.color ||
      SYMBOL_DEFAULT_COLORS[item.symbol as Exclude<CornerSymbol, 'none'>] ||
      '#3B82F6';
    return (
      <span
        className="w-[18px] h-[18px] rounded flex items-center justify-center shrink-0 border"
        style={{
          backgroundColor: `${symColor}${isDark ? '2B' : '20'}`,
          borderColor: `${symColor}${isDark ? '66' : '50'}`,
          color: symColor,
        }}
      >
        <CornerSymbolIcon symbol={item.symbol} size={11} />
      </span>
    );
  }

  if (item.kind === 'node') {
    const isStorage = item.node_kind === 'storage';
    const bg = isStorage ? '#0284C7' : '#7C3AED';
    return (
      <span
        className="w-4 h-4 rounded-full text-white flex items-center justify-center shrink-0"
        style={{ backgroundColor: bg }}
      >
        {isStorage ? <Database size={9} /> : <ArrowLeftRight size={9} />}
      </span>
    );
  }

  return (
    <span
      className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/20"
      style={{ backgroundColor: item.color || '#3B82F6' }}
    />
  );
};
