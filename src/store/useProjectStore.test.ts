import { describe, it, expect, beforeEach } from 'vitest';
import { useProjectStore } from './useProjectStore';
import { ProjectSchema } from '../types/schema';

function makeSampleSchema(name: string, stepTitle: string): ProjectSchema {
  return {
    version: '1.1.0',
    metadata: { project_name: name, updated_at: '2026-12-07T00:00:00.000Z' },
    settings: { workspace_path: '', horizontal_spacing: 80 },
    roles: [{ id: 'role_a', name: 'Agent', color: '#3B82F6' }],
    node_palette: [
      { base_id: 'n1', role_id: 'role_a', title: stepTitle, corner_symbol: 'bot', color: '#3B82F6' },
    ],
    frames: [
      {
        frame_id: 'f1',
        title: 'Stage 1',
        order: 1,
        nodes: [{ instance_id: 'inst_1', base_id: 'n1', title: stepTitle, custom_label: null }],
        edges_config: [],
      },
    ],
  };
}

describe('useProjectStore multi-diagram & multi-tab open', () => {
  beforeEach(() => {
    useProjectStore.setState({
      tabs: [
        {
          id: 'tab_default',
          title: 'Workspace 1',
          type: 'user',
          schema: {
            version: '1.1.0',
            metadata: { project_name: 'Untitled Project', updated_at: '2026-12-07T00:00:00.000Z' },
            settings: { workspace_path: '', horizontal_spacing: 40 },
            roles: [],
            node_palette: [],
            frames: [],
            nodes: [],
            edges_config: [],
            diagrams: [{ id: 'diag_1', title: 'Diagram 1', order: 1, frames: [], nodes: [], edges_config: [], edge_routes: {} }],
            active_diagram_id: 'diag_1',
          },
          past: [],
          future: [],
          isDirty: false,
          currentFilePath: null,
        },
      ],
      activeTabId: 'tab_default',
      isDirty: false,
      past: [],
      future: [],
      currentFilePath: null,
      schema: {
        version: '1.1.0',
        metadata: { project_name: 'Untitled Project', updated_at: '2026-12-07T00:00:00.000Z' },
        settings: { workspace_path: '', horizontal_spacing: 40 },
        roles: [],
        node_palette: [],
        frames: [],
        nodes: [],
        edges_config: [],
        diagrams: [{ id: 'diag_1', title: 'Diagram 1', order: 1, frames: [], nodes: [], edges_config: [], edge_routes: {} }],
        active_diagram_id: 'diag_1',
      },
    });
  });

  it('opens multiple schemas into separate tabs, reusing blank initial tab', () => {
    const items = [
      { schema: makeSampleSchema('Flow 01', 'Step 1'), fileName: '01.json' },
      { schema: makeSampleSchema('Flow 02', 'Step 2'), fileName: '02.json' },
      { schema: makeSampleSchema('Flow 03', 'Step 3'), fileName: '03.json' },
    ];
    const res = useProjectStore.getState().openSchemasInSeparateTabs(items);

    const state = useProjectStore.getState();
    expect(res.openedCount).toBe(3);
    expect(state.tabs.length).toBe(3);
    expect(state.tabs.map((t) => t.title)).toEqual(['Flow 01', 'Flow 02', 'Flow 03']);
    expect(state.activeTabId).toBe(state.tabs[0].id);
  });

  it('combines multiple schemas into 1 tab and can split them out to separate tabs later', () => {
    const items = [
      { schema: makeSampleSchema('Flow A', 'Task A'), fileName: 'a.json' },
      { schema: makeSampleSchema('Flow B', 'Task B'), fileName: 'b.json' },
      { schema: makeSampleSchema('Flow C', 'Task C'), fileName: 'c.json' },
    ];
    const combined = useProjectStore.getState().openSchemasInSingleTab(items, 'new_tab');
    expect(combined.addedCount).toBe(3);

    let state = useProjectStore.getState();
    expect(state.tabs.length).toBe(1);
    expect(state.schema.diagrams?.length).toBe(3);
    expect(state.schema.diagrams?.map((d) => d.title)).toEqual(['Flow A', 'Flow B', 'Flow C']);

    // Ensure remapped instance IDs are distinct across stacked diagrams
    const instIds = state.schema.diagrams!.flatMap((d) => d.frames.flatMap((f) => f.nodes.map((n) => n.instance_id)));
    expect(new Set(instIds).size).toBe(3);

    // Split Flow B out to its own tab
    const diagB = state.schema.diagrams![1].id;
    const splitTabId = useProjectStore.getState().splitDiagramToTab(diagB);
    expect(splitTabId).toBeTruthy();

    state = useProjectStore.getState();
    expect(state.tabs.length).toBe(2);
    expect(state.activeTabId).toBe(splitTabId);
    expect(state.schema.metadata.project_name).toBe('Flow B');

    // Switch back to combined tab (which still has Flow A and Flow C) and split all
    useProjectStore.getState().switchTab(state.tabs[0].id);
    const splitCount = useProjectStore.getState().splitAllDiagramsToTabs();
    expect(splitCount).toBe(2);
    expect(useProjectStore.getState().tabs.length).toBe(3);
  });
});
