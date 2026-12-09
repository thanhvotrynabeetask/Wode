import { describe, expect, it } from 'vitest';
import { LayoutEngine } from './LayoutEngine';
import { ProjectSchema } from '../types/schema';

describe('AIOLayoutEngine', () => {
  it('renders exactly 1 unified lane, preserves group colors and frames, and connects sequentially L->R in a straight horizontal line', () => {
    const schema: ProjectSchema = {
      version: '1.1.0',
      metadata: { project_name: 'AIO Test', updated_at: '2026-12-07T00:00:00Z' },
      settings: { workspace_path: '', horizontal_spacing: 40 },
      diagram_mode: 'aio',
      aio_lane_title: 'All In One',
      roles: [
        { id: 'grp_blue', name: 'Customer', color: '#3B82F6' },
        { id: 'grp_green', name: 'Backend', color: '#10B981' },
      ],
      node_palette: [
        { base_id: 'tpl_1', role_id: 'grp_blue', title: 'Submit Request', corner_symbol: 'user-action', color: '#3B82F6', node_kind: 'standard' },
        { base_id: 'tpl_2', role_id: 'grp_green', title: 'Process API', corner_symbol: 'bot', color: '#10B981', node_kind: 'standard' },
        { base_id: 'tpl_3', role_id: 'grp_green', title: 'Orders DB', corner_symbol: 'none', color: '#0284C7', node_kind: 'storage' },
      ],
      frames: [
        {
          frame_id: 'f1',
          title: 'Phase 1',
          order: 1,
          nodes: [
            { instance_id: 'n1', base_id: 'tpl_1', title: 'Submit Request', custom_label: null, node_kind: 'standard' },
            { instance_id: 'n2', base_id: 'tpl_2', title: 'Process API', custom_label: 'Long description note that expands node height', node_kind: 'standard' },
          ],
          edges_config: [],
        },
        {
          frame_id: 'f2',
          title: 'Phase 2',
          order: 2,
          nodes: [
            { instance_id: 'n3', base_id: 'tpl_3', title: 'Orders DB', custom_label: null, node_kind: 'storage' },
          ],
          edges_config: [],
        },
      ],
      edges_config: [
        { from_instance: 'n1', to_instance: 'n2', message_label: 'POST /order', flow_type: 'solid', color: '#10B981' },
        // Branching edge should be ignored in AIO mode; only sequential L->R is rendered
        { from_instance: 'n3', to_instance: 'n1', message_label: 'loopback', flow_type: 'dashed' },
      ],
    };

    const layout = LayoutEngine.calculate(schema);

    expect(layout.swimlanes).toHaveLength(1);
    expect(layout.swimlanes[0].isSingleAioLane).toBe(true);
    expect(layout.swimlanes[0].roleName).toBe('All In One');

    expect(layout.frames).toHaveLength(2);
    expect(layout.nodes).toHaveLength(3);

    // Distinct group/kind colors preserved inside the single lane
    expect(layout.nodes[0].color).toBe('#3B82F6');
    expect(layout.nodes[1].color).toBe('#10B981');
    expect(layout.nodes[2].nodeKind).toBe('storage');

    // Strictly left-to-right sequential positions
    expect(layout.nodes[0].x).toBeLessThan(layout.nodes[1].x);
    expect(layout.nodes[1].x).toBeLessThan(layout.nodes[2].x);

    // Strictly 1 straight horizontal sequential path (n1 -> n2 -> n3)
    expect(layout.edges).toHaveLength(2);
    expect(layout.edges[0].fromInstanceId).toBe('n1');
    expect(layout.edges[0].toInstanceId).toBe('n2');
    expect(layout.edges[0].label).toBe('POST /order');
    expect(layout.edges[0].color).toBe('#10B981');
    expect(layout.edges[1].fromInstanceId).toBe('n2');
    expect(layout.edges[1].toInstanceId).toBe('n3');

    for (const edge of layout.edges) {
      expect(edge.points).toHaveLength(2);
      expect(edge.points[0].y).toBe(edge.points[1].y);
      expect(edge.points[0].x).toBeLessThan(edge.points[1].x);
    }
  });
});
