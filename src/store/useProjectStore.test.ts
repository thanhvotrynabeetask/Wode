import { describe, it, expect, beforeEach } from 'vitest';
import { useProjectStore } from './useProjectStore';
import { LayoutEngine } from '../services/LayoutEngine';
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

  it('preserves diagram-level edges_config and edge_routes when combining multiple diagrams into 1 tab', () => {
    const makeDiagramWithEdges = (name: string): ProjectSchema => ({
      version: '1.1.0',
      metadata: { project_name: name, updated_at: '2026-12-07T00:00:00.000Z' },
      settings: { workspace_path: '', horizontal_spacing: 80 },
      roles: [{ id: 'role_a', name: 'Agent', color: '#3B82F6' }],
      node_palette: [
        { base_id: 'n1', role_id: 'role_a', title: 'Step 1', corner_symbol: 'bot', color: '#3B82F6' },
        { base_id: 'n2', role_id: 'role_a', title: 'Step 2', corner_symbol: 'check', color: '#10B981' },
      ],
      frames: [
        {
          frame_id: 'f1',
          title: 'Stage 1',
          order: 1,
          nodes: [
            { instance_id: 'inst_1', base_id: 'n1', title: 'Step 1', custom_label: null },
            { instance_id: 'inst_2', base_id: 'n2', title: 'Step 2', custom_label: null },
          ],
          edges_config: [],
        },
      ],
      edges_config: [
        { from_instance: 'inst_1', to_instance: 'inst_2', message_label: 'submit', flow_type: 'solid' },
      ],
      edge_routes: {
        'inst_1>inst_2': { sourceAnchor: { side: 'right', ratio: 0.5 }, targetAnchor: { side: 'left', ratio: 0.5 } },
      },
    });

    const items = [
      { schema: makeDiagramWithEdges('Flow 1'), fileName: '1.json' },
      { schema: makeDiagramWithEdges('Flow 2'), fileName: '2.json' },
    ];

    useProjectStore.getState().openSchemasInSingleTab(items, 'new_tab');
    const state = useProjectStore.getState();
    const layout = LayoutEngine.calculate(state.schema);

    expect(state.schema.diagrams).toHaveLength(2);
    expect(state.schema.diagrams![0].edges_config).toHaveLength(1);
    expect(state.schema.diagrams![1].edges_config).toHaveLength(1);
    expect(layout.edges).toHaveLength(2);
    expect(layout.edges.map((e) => e.label)).toEqual(['submit', 'submit']);
  });

  it('preserves custom_y, waypoints, labelPosition, legend, and project_name when opening a multi-diagram workspace in 1 tab', () => {
    const schema: ProjectSchema = {
      version: '1.0',
      active_diagram_id: 'diag_0',
      diagram_mode: 'default',
      metadata: {
        project_name: 'SEO x AlexTeam — High-Level Workflows',
        updated_at: '2026-12-08T00:00:00.000Z',
      },
      settings: { workspace_path: '', horizontal_spacing: 50 },
      roles: [{ id: 'r1', name: 'High-Level Flow', color: '#6366F1', custom_height: 600 }],
      node_palette: [
        { base_id: 'b1', role_id: 'r1', title: 'Branch A', corner_symbol: 'bot', color: '#6366F1' },
        { base_id: 'b2', role_id: 'r1', title: 'Branch B', corner_symbol: 'bot', color: '#6366F1' },
      ],
      frames: [
        {
          frame_id: 'f1',
          title: 'Frame 1',
          order: 1,
          nodes: [
            { instance_id: 'n1', base_id: 'b1', title: 'Branch A', custom_label: null, custom_x: 300, custom_y: 120 },
            { instance_id: 'n2', base_id: 'b2', title: 'Branch B', custom_label: null, custom_x: 300, custom_y: 360 },
          ],
          edges_config: [],
        },
      ],
      edges_config: [
        {
          edge_id: 'e1',
          from_instance: 'n2',
          to_instance: 'n1',
          flow_type: 'dashed',
          message_label: 'feedback',
        },
      ],
      edge_routes: {
        'n2>n1': {
          sourceAnchor: { side: 'top', ratio: 0.5 },
          targetAnchor: { side: 'bottom', ratio: 0.5 },
          waypoints: [
            { x: 420, y: 360 },
            { x: 420, y: 210 },
          ],
          labelPosition: { x: 420, y: 280 },
        },
      },
      legend: {
        enabled: true,
        items: [{ id: 'l1', key: 'edge:dashed', kind: 'edge', flow_type: 'dashed', label: 'Chuyển tiếp', visible: true, source: 'ai' }],
      },
      diagrams: [
        {
          id: 'diag_0',
          title: 'Mega-Workflow',
          order: 1,
          diagram_mode: 'default',
          roles: [{ id: 'r1', name: 'High-Level Flow', color: '#6366F1', custom_height: 600 }],
          node_palette: [
            { base_id: 'b1', role_id: 'r1', title: 'Branch A', corner_symbol: 'bot', color: '#6366F1' },
            { base_id: 'b2', role_id: 'r1', title: 'Branch B', corner_symbol: 'bot', color: '#6366F1' },
          ],
          frames: [
            {
              frame_id: 'f1',
              title: 'Frame 1',
              order: 1,
              nodes: [
                { instance_id: 'n1', base_id: 'b1', title: 'Branch A', custom_label: null, custom_x: 300, custom_y: 120 },
                { instance_id: 'n2', base_id: 'b2', title: 'Branch B', custom_label: null, custom_x: 300, custom_y: 360 },
              ],
              edges_config: [],
            },
          ],
          edges_config: [
            {
              edge_id: 'e1',
              from_instance: 'n2',
              to_instance: 'n1',
              flow_type: 'dashed',
              message_label: 'feedback',
            },
          ],
          edge_routes: {
            'n2>n1': {
              sourceAnchor: { side: 'top', ratio: 0.5 },
              targetAnchor: { side: 'bottom', ratio: 0.5 },
              waypoints: [
                { x: 420, y: 360 },
                { x: 420, y: 210 },
              ],
              labelPosition: { x: 420, y: 280 },
            },
          },
          legend: {
            enabled: true,
            items: [{ id: 'l1', key: 'edge:dashed', kind: 'edge', flow_type: 'dashed', label: 'Chuyển tiếp', visible: true, source: 'ai' }],
          },
        },
        {
          id: 'diag_1',
          title: 'AIO Flow',
          order: 2,
          diagram_mode: 'aio',
          aio_lane_title: 'High-Level Flow',
          roles: [{ id: 'g1', name: 'AI Agent', color: '#8B5CF6' }],
          node_palette: [{ base_id: 'a1', role_id: 'g1', title: 'Step A', corner_symbol: 'bot', color: '#8B5CF6' }],
          frames: [
            {
              frame_id: 'af1',
              title: 'Stage 1',
              order: 1,
              nodes: [{ instance_id: 'an1', base_id: 'a1', title: 'Step A', custom_label: null }],
              edges_config: [],
            },
          ],
          edges_config: [],
        },
      ],
    };

    const originalLayout = LayoutEngine.calculate(schema);
    useProjectStore.getState().openSchemasInSingleTab([{ schema, fileName: 'workflows.json' }], 'new_tab');
    const state = useProjectStore.getState();
    const loadedLayout = LayoutEngine.calculate(state.schema);

    expect(state.schema.metadata.project_name).toBe('SEO x AlexTeam — High-Level Workflows');
    expect(state.schema.legend?.items).toHaveLength(1);
    const loadedN1 = loadedLayout.nodes.find((n) => n.title === 'Branch A')!;
    const loadedN2 = loadedLayout.nodes.find((n) => n.title === 'Branch B')!;
    const origN1 = originalLayout.nodes.find((n) => n.title === 'Branch A')!;
    const origN2 = originalLayout.nodes.find((n) => n.title === 'Branch B')!;

    expect(loadedN1.y).toBe(origN1.y);
    expect(loadedN2.y).toBe(origN2.y);
    expect(loadedN2.y).toBeGreaterThan(loadedN1.y);

    const loadedEdge = loadedLayout.edges.find((e) => e.label === 'feedback')!;
    const origEdge = originalLayout.edges.find((e) => e.label === 'feedback')!;
    expect(loadedEdge.points).toEqual(origEdge.points);
    expect(loadedEdge.labelX).toBe(origEdge.labelX);
    expect(loadedEdge.labelY).toBe(origEdge.labelY);
  });
});
