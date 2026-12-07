import { describe, it, expect } from 'vitest';
import pipelineSample from '../../docs/examples/01-content-production-pipeline-optimized.json';
import { routeEdges, RouterNode, RouteRequest } from './EdgeRouter';
import { LayoutEngine } from './LayoutEngine';
import { ExportService } from './ExportService';
import { ProjectSchema } from '../types/schema';

describe('EdgeRouter cross-lane & multi-port routing', () => {
  it('routes 4-frame audit workflow identically cleanly when listings collapsed or expanded', () => {
    const schema: ProjectSchema = {
      version: '1.1.0',
      metadata: { project_name: 'Audit', updated_at: '2026-12-07T00:00:00Z' },
      settings: { workspace_path: '', horizontal_spacing: 90 },
      roles: [
        { id: 'ai', name: 'Agent AI — audit', color: '#3B82F6' },
        { id: 'rev', name: 'Người duyệt', color: '#F59E0B' },
      ],
      node_palette: [
        { base_id: 'b0', role_id: 'ai', title: 'Bước 0 — bối cảnh', corner_symbol: 'bot', color: '#3B82F6' },
        { base_id: 'rev0', role_id: 'rev', title: 'Duyệt bối cảnh', corner_symbol: 'check', color: '#F59E0B' },
        { base_id: 'g13', role_id: 'ai', title: 'Nhóm 1-3', corner_symbol: 'none', color: '#3B82F6' },
        { base_id: 'g45', role_id: 'ai', title: 'Nhóm 4-5', corner_symbol: 'none', color: '#3B82F6' },
        { base_id: 'pb', role_id: 'ai', title: 'Phase B — khoảng trống', corner_symbol: 'bot', color: '#3B82F6' },
        { base_id: 'pc', role_id: 'ai', title: 'Phase C — kế hoạch', corner_symbol: 'bot', color: '#3B82F6' },
      ],
      frames: [
        {
          frame_id: 'f1',
          title: '01 Bối cảnh',
          order: 1,
          nodes: [
            {
              instance_id: 'n_b0',
              base_id: 'b0',
              title: 'Bước 0 — bối cảnh',
              custom_label: 'Bảng URL + xác nhận bối cảnh cụm',
              column: 0,
              listings: [
                { id: '1', type: 'connector', name: 'GA4' },
                { id: '2', type: 'connector', name: 'GSC' },
                { id: '3', type: 'connector', name: 'Sheets' },
                { id: '4', type: 'tool', name: 'CSV Screaming Frog' },
                { id: '5', type: 'tool', name: 'CSV Semrush' },
              ],
            },
            { instance_id: 'n_rev0', base_id: 'rev0', title: 'Duyệt bối cảnh', custom_label: 'Xác nhận dữ liệu và bối cảnh', column: 0 },
          ],
          edges_config: [
            { from_instance: 'n_b0', to_instance: 'n_rev0', message_label: 'trình duyệt', flow_type: 'solid', color: '#10B981' },
            { from_instance: 'n_rev0', to_instance: 'n_b0', message_label: 'sửa lại', flow_type: 'dashed', color: '#EF4444' },
            { from_instance: 'n_rev0', to_instance: 'n_g13', message_label: 'duyệt', flow_type: 'solid', color: '#10B981' },
            { from_instance: 'n_rev0', to_instance: 'n_g45', message_label: 'duyệt', flow_type: 'solid', color: '#10B981' },
          ],
        },
        {
          frame_id: 'f2',
          title: '02 Phase A — 5 nhóm URL',
          order: 2,
          nodes: [
            { instance_id: 'n_g13', base_id: 'g13', title: 'Nhóm 1-3', custom_label: 'Không liên quan', column: 0 },
            { instance_id: 'n_g45', base_id: 'g45', title: 'Nhóm 4-5', custom_label: 'Under Performance', column: 1 },
          ],
          edges_config: [
            { from_instance: 'n_g13', to_instance: 'n_pb', message_label: 'xong', flow_type: 'solid', color: '#10B981' },
            { from_instance: 'n_g45', to_instance: 'n_pb', message_label: 'xong', flow_type: 'solid', color: '#10B981' },
          ],
        },
        {
          frame_id: 'f3',
          title: '03 Phase B — khoảng trống',
          order: 3,
          nodes: [{ instance_id: 'n_pb', base_id: 'pb', title: 'Phase B', custom_label: 'Topical map', column: 0 }],
          edges_config: [{ from_instance: 'n_pb', to_instance: 'n_pc', message_label: 'xong', flow_type: 'solid', color: '#10B981' }],
        },
        {
          frame_id: 'f4',
          title: '04 Phase C — kế hoạch',
          order: 4,
          nodes: [{ instance_id: 'n_pc', base_id: 'pc', title: 'Phase C', custom_label: 'Hành động', column: 0 }],
          edges_config: [],
        },
      ],
    };

    const multiSchema: ProjectSchema = {
      ...schema,
      diagrams: [
        { id: 'd1', title: 'D1', order: 1, roles: schema.roles, node_palette: schema.node_palette, frames: schema.frames },
        { id: 'd2', title: 'D2', order: 2, roles: schema.roles, node_palette: schema.node_palette, frames: schema.frames },
        { id: 'd3', title: 'D3', order: 3, roles: schema.roles, node_palette: schema.node_palette, frames: schema.frames },
        { id: 'd4', title: 'D4', order: 4, roles: schema.roles, node_palette: schema.node_palette, frames: schema.frames },
        { id: 'd5', title: 'D5', order: 5, roles: schema.roles, node_palette: schema.node_palette, frames: schema.frames },
      ],
      active_diagram_id: 'd5',
    };
    const collapsed = LayoutEngine.calculate(multiSchema, new Set());
    const expanded = LayoutEngine.calculate(multiSchema, new Set(['n_b0']));
    const d5c = collapsed.edges.filter((e) => e.diagramId === 'd5');
    const d5e = expanded.edges.filter((e) => e.diagramId === 'd5');
    const legCollapsed = collapsed.diagramLegends[4];
    const legExpanded = expanded.diagramLegends[4];

    // No edge may ever dip into the Legend box!
    for (const e of d5c) {
      for (const p of e.points) {
        expect(p.y).toBeLessThan(legCollapsed.y);
      }
    }
    for (const e of d5e) {
      for (const p of e.points) {
        expect(p.y).toBeLessThan(legExpanded.y);
      }
    }

    // n_g13>n_pb always arches ABOVE n_g45 in both collapsed and expanded layouts
    const g45Collapsed = collapsed.nodes.find((n) => n.diagramId === 'd5' && n.instanceId === 'n_g45')!;
    const g13ToPbCollapsed = d5c.find((e) => e.fromInstanceId === 'n_g13' && e.toInstanceId === 'n_pb')!;
    expect(Math.min(...g13ToPbCollapsed.points.map((p) => p.y))).toBeLessThan(g45Collapsed.y);

    // n_rev0>n_g45 takes a clean horizontal-then-up path into n_g45.bottom without zig-zag detours
    const revToG45Expanded = d5e.find((e) => e.fromInstanceId === 'n_rev0' && e.toInstanceId === 'n_g45')!;
    expect(revToG45Expanded.points.length).toBeLessThanOrEqual(5);

    // HTML export must render diagram titles, expanded connector/tool listings, legend, and review comments UI
    const html = ExportService.buildHtml(multiSchema, { darkMode: true });
    expect(html).toContain('>D5<');
    expect(html).toContain('GA4');
    expect(html).toContain('CSV Screaming Frog');
    expect(html).toContain('Legend');
    expect(html).toContain('id="comments-rail"');
    expect(html).toContain('id="comments-drawer"');
    expect(html).toContain('id="comment-diagram-select"');
    expect(html).toContain('id="wode-review-comments"');
    expect(html).toContain('data-diagram-id="d5"');
    expect(html).not.toContain('replace(/</script');
  });

  it('smooths off-grid start-port micro-jogs into clean 1-elbow routes', () => {
    const nodes: RouterNode[] = [
      // Height 77 gives centerY 434 (not on 10px grid)
      { id: 'from', x: 200, y: 396, width: 180, height: 77 },
      { id: 'to', x: 500, y: 120, width: 180, height: 76 },
    ];
    const requests: RouteRequest[] = [
      {
        key: 'from>to',
        fromId: 'from',
        toId: 'to',
        labelWidth: 40,
        sourceAnchor: { side: 'right', ratio: 0.5 },
        targetAnchor: { side: 'bottom', ratio: 0.5 },
      },
    ];
    const routed = routeEdges(nodes, requests, { minX: 180, minY: 40, width: 900, height: 520 });
    const pts = routed.get('from>to')!.points;
    // Clean 1-elbow path: exit straight at exact start.y, turn up directly at to.centerX
    expect(pts).toHaveLength(3);
    expect(pts[0].y).toBe(pts[1].y);
    expect(pts[1].x).toBe(pts[2].x);
  });

  it('keeps 01-content-production-pipeline-optimized edges clean above legend even when frame_5 gate is col 0', () => {
    const raw = JSON.parse(JSON.stringify(pipelineSample)) as ProjectSchema;
    const f5 = raw.frames.find((f) => f.frame_id === 'frame_5')!;
    f5.nodes.find((n) => n.instance_id === 's5_r')!.column = 0;
    f5.nodes.find((n) => n.instance_id === 's5_block')!.column = 1;
    const expanded = new Set<string>();
    raw.frames.forEach((f) => f.nodes.forEach((n) => { if (n.listings?.length) expanded.add(n.instance_id); }));
    const layout = LayoutEngine.calculate(raw, expanded);
    const leg = layout.diagramLegends[0];
    const s6Node = layout.nodes.find((n) => n.instanceId === 's6_a')!;
    const gateOut = layout.edges.find((e) => e.fromInstanceId === 's5_r' && e.toInstanceId === 's6_a')!;
    expect(gateOut.points.every((p) => p.y < leg.y)).toBe(true);
    expect(Math.min(...gateOut.points.map((p) => p.y))).toBeGreaterThanOrEqual(s6Node.y - 10);
  });

  it('routes cross-lane edge cleanly into target bottom when left approach has an in-row neighbor and keeps multi-port endpoints apart', () => {
    const nodes: RouterNode[] = [
      // Frame 1 bottom lane
      { id: 'review', x: 210, y: 260, width: 180, height: 76 },
      // Frame 2 top lane (2 columns)
      { id: 'g13', x: 500, y: 80, width: 180, height: 76 },
      { id: 'g45', x: 760, y: 80, width: 180, height: 76 },
      // Frame 3 top lane
      { id: 'phaseB', x: 1052, y: 80, width: 180, height: 76 },
    ];

    const requests: RouteRequest[] = [
      { key: 'review>g13', fromId: 'review', toId: 'g13', labelWidth: 50 },
      { key: 'review>g45', fromId: 'review', toId: 'g45', labelWidth: 50 },
      { key: 'g13>phaseB', fromId: 'g13', toId: 'phaseB', labelWidth: 46 },
      { key: 'g45>phaseB', fromId: 'g45', toId: 'phaseB', labelWidth: 46 },
    ];

    const routed = routeEdges(nodes, requests, { minX: 180, width: 1400, height: 420 });

    const reviewToG45 = routed.get('review>g45')!;
    const g45Node = nodes.find((n) => n.id === 'g45')!;
    const endPt = reviewToG45.points[reviewToG45.points.length - 1];
    // Should enter bottom center of g45 cleanly instead of squeezing between g13 and g45
    expect(endPt.y).toBe(g45Node.y + g45Node.height);
    expect(endPt.x).toBe(Math.round(g45Node.x + g45Node.width / 2));

    // Verify g13>phaseB and g45>phaseB arrive cleanly separated at phaseB.left
    const g13ToB = routed.get('g13>phaseB')!;
    const g45ToB = routed.get('g45>phaseB')!;
    const bEnd1 = g13ToB.points[g13ToB.points.length - 1];
    const bEnd2 = g45ToB.points[g45ToB.points.length - 1];
    expect(Math.abs(bEnd1.y - bEnd2.y)).toBeGreaterThanOrEqual(24);
  });
});
