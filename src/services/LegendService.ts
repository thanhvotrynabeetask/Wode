import {
  CornerSymbol,
  DiagramSection,
  EdgeConfig,
  FlowType,
  LegendConfig,
  LegendItem,
  NodeKind,
  NodeTemplate,
} from '../types/schema';

export interface ResolvedDiagramLegend {
  enabled: boolean;
  /** Items currently shown in the 1-row Legend strip on canvas & export */
  visibleItems: LegendItem[];
  /** All items (including hidden auto items) shown inside the Legend editor popover */
  allItems: LegendItem[];
  /** True when the diagram uses symbols/edge styles not yet saved in `diag.legend.items` */
  hasNewDetected: boolean;
}

const SYMBOL_LABELS: Record<Exclude<CornerSymbol, 'none'>, string> = {
  bot: 'AI / Tự động',
  check: 'Cổng duyệt / Kiểm tra',
  'user-action': 'Thao tác người dùng',
  timer: 'Chờ / Hẹn giờ',
};

export const SYMBOL_DEFAULT_COLORS: Record<Exclude<CornerSymbol, 'none'>, string> = {
  bot: '#3B82F6',
  check: '#F59E0B',
  'user-action': '#8B5CF6',
  timer: '#06B6D4',
};

const NODE_KIND_LABELS: Record<Exclude<NodeKind, 'standard'>, string> = {
  storage: 'Kho dữ liệu / Storage',
  mediator: 'Kênh trung gian',
};

function defaultEdgeLabel(flowType: FlowType, color: string | undefined, sampleLabels: string[]): string {
  const upper = (color || '').toUpperCase();
  const concise = sampleLabels.filter((l) => l.length > 0 && l.length <= 22).slice(0, 2);
  if (concise.length > 0) {
    return concise.join(' · ');
  }
  if (flowType === 'dashed') {
    if (upper === '#EF4444' || upper === '#DC2626') return 'Sửa lại / Cảnh báo';
    return 'Luồng phản hồi';
  }
  if (flowType === 'dotted') return 'Thông báo / Bất đồng bộ';
  if (upper === '#10B981' || upper === '#059669') return 'Luồng chính / Duyệt';
  return 'Luồng xử lý';
}

/**
 * Pure deterministic scanner: extracts active visual conventions (edge styles/colors,
 * corner symbols, special node kinds) directly from a diagram's schema.
 */
export function scanDiagramLegend(diag: DiagramSection): LegendItem[] {
  const items: LegendItem[] = [];
  const templateMap = new Map<string, NodeTemplate>(
    (diag.node_palette || []).map((t) => [t.base_id, t])
  );

  // 1. Scan edges grouped by (flow_type, color)
  const allEdges: EdgeConfig[] = [
    ...(diag.edges_config || []),
    ...(diag.frames || []).flatMap((f) => f.edges_config || []),
  ];

  const edgeGroups = new Map<
    string,
    { flowType: FlowType; color: string; labels: Map<string, number> }
  >();

  for (const e of allEdges) {
    const flowType: FlowType = e.flow_type || 'solid';
    const color = (e.color || '').trim().toUpperCase() || 'DEFAULT';
    const key = `edge:${flowType}:${color}`;
    if (!edgeGroups.has(key)) {
      edgeGroups.set(key, { flowType, color, labels: new Map() });
    }
    const lbl = (e.message_label || '').trim();
    if (lbl) {
      const counts = edgeGroups.get(key)!.labels;
      counts.set(lbl, (counts.get(lbl) || 0) + 1);
    }
  }

  edgeGroups.forEach((grp, key) => {
    const topLabels = Array.from(grp.labels.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([lbl]) => lbl);
    items.push({
      id: `leg_${key}`,
      key,
      kind: 'edge',
      flow_type: grp.flowType,
      color: grp.color === 'DEFAULT' ? undefined : grp.color,
      label: defaultEdgeLabel(grp.flowType, grp.color === 'DEFAULT' ? undefined : grp.color, topLabels),
      visible: true,
      source: 'auto',
    });
  });

  // 2. Scan used corner symbols (with dominant node/role color) & special node kinds
  const symbolColors = new Map<Exclude<CornerSymbol, 'none'>, Map<string, number>>();
  const usedKinds = new Set<Exclude<NodeKind, 'standard'>>();
  const roleColorMap = new Map<string, string>(
    (diag.roles || []).map((r) => [r.id, r.color])
  );

  const allNodes = [
    ...(diag.nodes || []),
    ...(diag.frames || []).flatMap((f) => f.nodes || []),
  ];

  for (const n of allNodes) {
    const tpl = templateMap.get(n.base_id);
    const sym = tpl?.corner_symbol || 'none';
    const roleId = tpl?.role_id || n.assigned_role_id || '';
    const resolvedColor = tpl?.color || roleColorMap.get(roleId);

    if (sym !== 'none') {
      if (!symbolColors.has(sym)) symbolColors.set(sym, new Map());
      if (resolvedColor) {
        const counts = symbolColors.get(sym)!;
        counts.set(resolvedColor, (counts.get(resolvedColor) || 0) + 1);
      }
    }
    const kind = tpl?.node_kind || n.node_kind || 'standard';
    if (kind === 'storage' || kind === 'mediator') {
      usedKinds.add(kind);
    }
  }

  symbolColors.forEach((counts, sym) => {
    const topColor = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
    const key = `symbol:${sym}`;
    items.push({
      id: `leg_${key}`,
      key,
      kind: 'symbol',
      symbol: sym,
      color: topColor || SYMBOL_DEFAULT_COLORS[sym],
      label: SYMBOL_LABELS[sym],
      visible: true,
      source: 'auto',
    });
  });

  usedKinds.forEach((kind) => {
    const key = `node:${kind}`;
    items.push({
      id: `leg_${key}`,
      key,
      kind: 'node',
      node_kind: kind,
      color: kind === 'storage' ? '#0284C7' : '#7C3AED',
      label: NODE_KIND_LABELS[kind],
      visible: true,
      source: 'auto',
    });
  });

  return items;
}

/**
 * Merges deterministic auto-scanned legend items with saved manual/AI overrides.
 * User-edited labels, hidden flags, and custom items are never overwritten by auto-scan.
 */
export function resolveDiagramLegend(diag: DiagramSection): ResolvedDiagramLegend {
  const saved: LegendConfig | undefined = diag.legend;
  const enabled = saved?.enabled ?? true;
  const autoItems = scanDiagramLegend(diag);
  const autoKeySet = new Set(autoItems.map((i) => i.key));
  const savedItems = saved?.items || [];

  if (savedItems.length === 0) {
    return {
      enabled,
      visibleItems: autoItems.filter((i) => i.visible),
      allItems: autoItems,
      hasNewDetected: false,
    };
  }

  const autoByKey = new Map<string, LegendItem>();
  autoItems.forEach((item) => autoByKey.set(item.key, item));

  const merged: LegendItem[] = [];
  const includedKeys = new Set<string>();

  // 1. Preserve saved order for items that are manual/custom/AI OR still present in auto-scan
  for (const item of savedItems) {
    const isCustomOrExplicit = item.kind === 'custom' || item.source === 'manual' || item.source === 'ai';
    if (isCustomOrExplicit || autoKeySet.has(item.key)) {
      const autoMatch = autoByKey.get(item.key);
      // Hydrate symbol color from live diagram nodes if the saved item had no explicit color yet
      const hydrated =
        item.kind === 'symbol' && !item.color && autoMatch?.color
          ? { ...item, color: autoMatch.color }
          : item;
      merged.push(hydrated);
      includedKeys.add(item.key);
    }
  }

  // 2. Append newly detected symbols/edge styles not yet in savedItems
  let hasNewDetected = false;
  for (const autoItem of autoItems) {
    if (!includedKeys.has(autoItem.key)) {
      merged.push(autoItem);
      includedKeys.add(autoItem.key);
      hasNewDetected = true;
    }
  }

  return {
    enabled,
    visibleItems: merged.filter((i) => i.visible),
    allItems: merged,
    hasNewDetected,
  };
}
