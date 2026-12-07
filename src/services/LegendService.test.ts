import { describe, it, expect, beforeEach } from 'vitest';
import { scanDiagramLegend, resolveDiagramLegend } from './LegendService';
import { LayoutEngine } from './LayoutEngine';
import { useProjectStore } from '../store/useProjectStore';
import { DiagramSection, ProjectSchema } from '../types/schema';

function makeDiagram(): DiagramSection {
  return {
    id: 'diag_1',
    title: 'Pipeline',
    order: 1,
    roles: [
      { id: 'r_ai', name: 'AI Agent', color: '#3B82F6' },
      { id: 'r_rev', name: 'Reviewer', color: '#F59E0B' },
    ],
    node_palette: [
      { base_id: 'tpl_bot', role_id: 'r_ai', title: 'Draft', corner_symbol: 'bot', color: '#3B82F6' },
      { base_id: 'tpl_gate', role_id: 'r_rev', title: 'Gate', corner_symbol: 'check', color: '#F59E0B' },
      {
        base_id: 'tpl_db',
        role_id: 'r_ai',
        title: 'Store',
        corner_symbol: 'none',
        color: '#0284C7',
        node_kind: 'storage',
      },
    ],
    frames: [
      {
        frame_id: 'f1',
        title: 'Stage 1',
        order: 1,
        nodes: [
          { instance_id: 'n1', base_id: 'tpl_bot', title: 'Draft', custom_label: null },
          { instance_id: 'n2', base_id: 'tpl_gate', title: 'Gate', custom_label: null },
          { instance_id: 'n3', base_id: 'tpl_db', title: 'Store', custom_label: null },
        ],
        edges_config: [
          {
            edge_id: 'e1',
            from_instance: 'n1',
            to_instance: 'n2',
            message_label: 'Gửi duyệt',
            flow_type: 'solid',
            color: '#10B981',
          },
          {
            edge_id: 'e2',
            from_instance: 'n2',
            to_instance: 'n1',
            message_label: 'Sửa lại',
            flow_type: 'dashed',
            color: '#EF4444',
          },
        ],
      },
    ],
  };
}

describe('LegendService', () => {
  it('deterministically scans edge styles, corner symbols, and special node kinds', () => {
    const items = scanDiagramLegend(makeDiagram());
    const keys = items.map((i) => i.key);

    expect(keys).toContain('edge:solid:#10B981');
    expect(keys).toContain('edge:dashed:#EF4444');
    expect(keys).toContain('symbol:bot');
    expect(keys).toContain('symbol:check');
    expect(keys).toContain('node:storage');
    expect(items.find((i) => i.key === 'edge:solid:#10B981')?.label).toBe('Gửi duyệt');
    expect(items.find((i) => i.key === 'edge:dashed:#EF4444')?.label).toBe('Sửa lại');
    expect(items.find((i) => i.key === 'symbol:bot')?.color).toBe('#3B82F6');
    expect(items.find((i) => i.key === 'symbol:check')?.color).toBe('#F59E0B');
  });

  it('preserves manual/AI overrides & custom items while detecting new symbols and pruning stale auto items', () => {
    const diag = makeDiagram();
    // Add a manual override, an AI item, a custom item, and a stale auto item
    diag.legend = {
      enabled: true,
      items: [
        {
          id: 'leg_solid',
          key: 'edge:solid:#10B981',
          kind: 'edge',
          flow_type: 'solid',
          color: '#10B981',
          label: 'Custom Approved Flow',
          visible: true,
          source: 'manual',
        },
        {
          id: 'leg_stale_auto',
          key: 'symbol:timer',
          kind: 'symbol',
          symbol: 'timer',
          label: 'Chờ / Hẹn giờ',
          visible: true,
          source: 'auto',
        },
        {
          id: 'leg_custom',
          key: 'custom:sla',
          kind: 'custom',
          label: 'SLA < 2h',
          color: '#8B5CF6',
          visible: true,
          source: 'manual',
        },
      ],
    };

    const resolved = resolveDiagramLegend(diag);
    expect(resolved.enabled).toBe(true);
    // Manual override kept
    expect(resolved.allItems.find((i) => i.key === 'edge:solid:#10B981')?.label).toBe(
      'Custom Approved Flow'
    );
    // Custom item kept
    expect(resolved.allItems.find((i) => i.key === 'custom:sla')).toBeDefined();
    // Stale auto item pruned because no node uses timer
    expect(resolved.allItems.find((i) => i.key === 'symbol:timer')).toBeUndefined();
    // Newly detected items (dashed red edge, bot, check, storage) flagged & appended
    expect(resolved.hasNewDetected).toBe(true);
    expect(resolved.allItems.some((i) => i.key === 'symbol:bot')).toBe(true);
  });

  it('produces per-diagram bottom-left legend boxes for multiple stacked workflows in LayoutEngine', () => {
    const d1 = makeDiagram();
    const d2 = { ...makeDiagram(), id: 'diag_2', title: 'Pipeline 2', order: 2 };
    const schema: ProjectSchema = {
      version: '1.1.0',
      metadata: { project_name: 'Multi', updated_at: '2026-12-07T00:00:00.000Z' },
      settings: { workspace_path: '', horizontal_spacing: 80 },
      roles: d1.roles!,
      node_palette: d1.node_palette!,
      frames: d1.frames,
      diagrams: [d1, d2],
      active_diagram_id: 'diag_1',
    };

    const layout = LayoutEngine.calculate(schema);
    expect(layout.diagramLegends).toHaveLength(2);
    expect(layout.diagramLegends[0].diagramId).toBe('diag_1');
    expect(layout.diagramLegends[0].x).toBe(10);
    expect(layout.diagramLegends[1].diagramId).toBe('diag_2');
    expect(layout.diagramLegends[1].x).toBe(10);
    expect(layout.diagramLegends[1].y).toBeGreaterThan(layout.diagramLegends[0].y);
  });
});

describe('useProjectStore legend actions', () => {
  beforeEach(() => {
    const diag = makeDiagram();
    const initialSchema: ProjectSchema = {
      version: '1.1.0',
      metadata: { project_name: 'Test Tab', updated_at: '2026-12-07T00:00:00.000Z' },
      settings: { workspace_path: '', horizontal_spacing: 80 },
      roles: diag.roles!,
      node_palette: diag.node_palette!,
      frames: diag.frames,
      diagrams: [diag],
      active_diagram_id: 'diag_1',
    };
    useProjectStore.setState({
      tabs: [
        {
          id: 'tab_default',
          title: 'Test Tab',
          type: 'user',
          schema: initialSchema,
          past: [],
          future: [],
          isDirty: false,
          currentFilePath: null,
        },
      ],
      activeTabId: 'tab_default',
      schema: initialSchema,
      past: [],
      future: [],
      isDirty: false,
      currentFilePath: null,
    });
  });

  it('supports updating labels, adding/removing custom items, toggling visibility, and syncing', () => {
    const store = useProjectStore.getState();

    store.updateDiagramLegendItem('diag_1', 'symbol:bot', { label: 'LLM Worker' });
    let diag = useProjectStore.getState().schema.diagrams![0];
    let resolved = resolveDiagramLegend(diag);
    const botItem = resolved.allItems.find((i) => i.key === 'symbol:bot');
    expect(botItem?.label).toBe('LLM Worker');
    expect(botItem?.source).toBe('manual');

    store.addCustomLegendItem('diag_1', {
      kind: 'custom',
      label: 'Ưu tiên cao',
      color: '#F59E0B',
    });
    diag = useProjectStore.getState().schema.diagrams![0];
    resolved = resolveDiagramLegend(diag);
    const customItem = resolved.allItems.find((i) => i.label === 'Ưu tiên cao');
    expect(customItem).toBeDefined();

    store.syncDiagramLegend('diag_1');
    diag = useProjectStore.getState().schema.diagrams![0];
    resolved = resolveDiagramLegend(diag);
    expect(resolved.hasNewDetected).toBe(false);
    expect(resolved.allItems.find((i) => i.key === 'symbol:bot')?.label).toBe('LLM Worker');

    store.removeLegendItem('diag_1', customItem!.key);
    diag = useProjectStore.getState().schema.diagrams![0];
    resolved = resolveDiagramLegend(diag);
    expect(resolved.allItems.find((i) => i.label === 'Ưu tiên cao')).toBeUndefined();

    store.toggleDiagramLegend('diag_1', false);
    diag = useProjectStore.getState().schema.diagrams![0];
    resolved = resolveDiagramLegend(diag);
    expect(resolved.enabled).toBe(false);
  });
});
