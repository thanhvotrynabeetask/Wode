import { describe, it, expect } from 'vitest';
import { LayoutEngine } from './LayoutEngine';
import { toValidatorModel } from './layoutValidationBridge';
import { validateLayout, detectEdgeConflicts, LayoutModel, ValidationViolation, ValidatorNode, ValidatorEdge, ValidatorFrame } from './layoutValidator';
import { ProjectSchema } from '../types/schema';
import { DiagramEngine } from '../../mcp-server/src/engine';
import type { ProjectSchema as McpSchema } from '../../mcp-server/src/types';

/**
 * Fixture modelled on the real SEO content pipeline (the JSON that produced the
 * broken export): 8 stages, 2 swimlanes, a bidirectional pair in every stage,
 * an inter-stage "duyệt" edge, and a 3-node branch in stages 5 and 8.
 */
function buildFixtureSchema(): ProjectSchema {
  const roles = [
    { id: 'agent', name: 'Agent AI', color: '#3B82F6' },
    { id: 'reviewer', name: 'Người duyệt', color: '#F59E0B' },
  ];

  const node_palette: ProjectSchema['node_palette'] = [];
  const frames: ProjectSchema['frames'] = [];

  const addNode = (frameId: string, key: string, roleId: string, title: string, column: number): string => {
    const baseId = `tpl_${frameId}_${key}`;
    const instanceId = `${frameId}_${key}`;
    node_palette.push({
      base_id: baseId,
      role_id: roleId,
      title,
      corner_symbol: roleId === 'agent' ? 'bot' : 'check',
      color: roleId === 'agent' ? '#3B82F6' : '#F59E0B',
      node_kind: 'standard',
    });
    frames[frames.length - 1].nodes.push({
      instance_id: instanceId,
      base_id: baseId,
      title,
      custom_label: null,
      column,
    });
    return instanceId;
  };

  for (let i = 1; i <= 8; i++) {
    frames.push({
      frame_id: `frame_${i}`,
      title: `Giai đoạn ${i}`,
      order: i,
      nodes: [],
      edges_config: [],
    });

    addNode(`frame_${i}`, 'a', 'agent', `Bước ${i}`, 0);
    addNode(`frame_${i}`, 'b', 'reviewer', `Cổng duyệt ${i}`, 0);

    if (i === 5 || i === 8) {
      addNode(`frame_${i}`, 'c', 'reviewer', `Chặn YMYL ${i}`, 1);
    }
  }

  frames.forEach((frame, idx) => {
    const i = idx + 1;
    const a = `frame_${i}_a`;
    const b = `frame_${i}_b`;
    frame.edges_config.push(
      { from_instance: a, to_instance: b, message_label: 'trình duyệt', flow_type: 'solid' },
      { from_instance: b, to_instance: a, message_label: 'sửa lại', flow_type: 'dashed' }
    );
    if (i === 5 || i === 8) {
      const c = `frame_${i}_c`;
      frame.edges_config.push(
        { from_instance: a, to_instance: c, message_label: 'rủi ro YMYL', flow_type: 'dashed' },
        { from_instance: c, to_instance: b, message_label: 'xử lý', flow_type: 'dashed' }
      );
    }
    if (i < 8) {
      frame.edges_config.push({
        from_instance: b,
        to_instance: `frame_${i + 1}_a`,
        message_label: 'duyệt',
        flow_type: 'solid',
      });
    }
  });

  return {
    version: '1.1.0',
    metadata: { project_name: 'Validator fixture', updated_at: '2026-12-04T00:00:00.000Z' },
    settings: { workspace_path: '', horizontal_spacing: 130 },
    roles,
    node_palette,
    frames,
    edge_routes: {},
  };
}

function violationsSummary(violations: ValidationViolation[]): string {
  if (violations.length === 0) return 'no violations';
  return violations.map((v) => `[rule ${v.rule}] ${v.message}`).join('\n  ');
}

/** Maps the MCP server's HTML layout into the validator's canonical model. */
function mcpToModel(layout: ReturnType<typeof DiagramEngine.calculate>): LayoutModel {
  const pill = (text: string) => ({ width: Math.max(48, Math.round(text.length * 7.5 + 24)), height: 22 });
  const nodes: ValidatorNode[] = layout.nodes.map((n) => ({
    id: n.instanceId,
    x: n.x,
    y: n.y,
    width: n.width,
    height: n.height,
    title: n.title,
  }));
  const edges: ValidatorEdge[] = layout.edges.map((e, i) => ({
    id: `e${i}`,
    fromId: e.fromInstanceId,
    toId: e.toInstanceId,
    points: e.points,
    labelBounds: e.label
      ? {
          x: e.labelX - pill(e.label).width / 2,
          y: e.labelY - pill(e.label).height / 2,
          width: pill(e.label).width,
          height: pill(e.label).height,
        }
      : undefined,
  }));
  const frames: ValidatorFrame[] = layout.frames.map((f) => ({
    id: f.frameId,
    x: f.x,
    y: f.y,
    width: f.width,
    height: f.height,
    nodeIds: layout.nodes.filter((n) => n.frameId === f.frameId).map((n) => n.instanceId),
  }));
  return { nodes, edges, frames, horizontalPadding: 16, titleFontSize: 13 };
}

describe('layout validator — 8-stage / 2-swimlane fixture', () => {
  it('passes all five rules on the real LayoutEngine output', () => {
    const schema = buildFixtureSchema();
    const layout = LayoutEngine.calculate(schema);
    const model = toValidatorModel(layout);

    expect(model.frames!.length).toBe(8);
    expect(layout.nodes.length).toBeGreaterThanOrEqual(16);

    const report = validateLayout(model);
    expect(report.ok, `expected 0 violations, got:\n${violationsSummary(report.violations)}`).toBe(true);
  });

  it('passes all five rules on the MCP HTML engine output', () => {
    const schema = buildFixtureSchema() as unknown as McpSchema;
    const layout = DiagramEngine.calculate(schema);
    const model = mcpToModel(layout);

    expect(model.frames!.length).toBe(8);
    const report = validateLayout(model);
    expect(report.ok, `expected 0 violations, got:\n${violationsSummary(report.violations)}`).toBe(true);
  });
});

describe('layout validator — catches real violations', () => {
  it('rule 1: flags two label pills closer than the safe margin', () => {
    const model: LayoutModel = {
      nodes: [],
      edges: [
        {
          id: 'e1',
          fromId: 'n1',
          toId: 'n2',
          points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
          labelBounds: { x: 0, y: 0, width: 40, height: 20 },
        },
        {
          id: 'e2',
          fromId: 'n3',
          toId: 'n4',
          points: [{ x: 0, y: 60 }, { x: 100, y: 60 }],
          labelBounds: { x: 43, y: 0, width: 40, height: 20 },
        },
      ],
    };
    const report = validateLayout(model);
    expect(report.ok).toBe(false);
    expect(report.violations.some((v) => v.rule === 1)).toBe(true);
  });

  it('rule 2: flags a path that pierces an intermediate node', () => {
    const model: LayoutModel = {
      nodes: [
        { id: 'n1', x: 0, y: 0, width: 40, height: 40, title: 'A' },
        { id: 'n2', x: 200, y: 0, width: 40, height: 40, title: 'B' },
        { id: 'blocker', x: 90, y: 0, width: 40, height: 40, title: 'X' },
      ],
      edges: [
        {
          id: 'e1',
          fromId: 'n1',
          toId: 'n2',
          points: [{ x: 40, y: 20 }, { x: 200, y: 20 }],
        },
      ],
    };
    const report = validateLayout(model);
    expect(report.ok).toBe(false);
    expect(report.violations.some((v) => v.rule === 2 && v.ids.includes('blocker'))).toBe(true);
  });

  it('rule 4: flags a stage frame whose bottom is too far from the lowest node', () => {
    const model: LayoutModel = {
      nodes: [{ id: 'n1', x: 0, y: 0, width: 40, height: 40, title: 'A' }],
      edges: [],
      frames: [{ id: 'f1', x: 0, y: -40, width: 80, height: 200, nodeIds: ['n1'] }],
    };
    const report = validateLayout(model);
    expect(report.ok).toBe(false);
    expect(report.violations.some((v) => v.rule === 4)).toBe(true);
  });

  it('rule 5: flags a node too narrow for its (unbreakable) heading', () => {
    const model: LayoutModel = {
      nodes: [{ id: 'n1', x: 0, y: 0, width: 60, height: 40, title: 'A_really_long_unbreakable_token' }],
      edges: [],
    };
    const report = validateLayout(model);
    expect(report.ok).toBe(false);
    expect(report.violations.some((v) => v.rule === 5)).toBe(true);
  });

  it('rule 6 (advisory): flags crossing and collinearly overlapping edges', () => {
    const conflicts = detectEdgeConflicts([
      { id: 'e1', fromId: 'a', toId: 'b', points: [{ x: 0, y: 50 }, { x: 100, y: 50 }] },
      { id: 'e2', fromId: 'c', toId: 'd', points: [{ x: 50, y: 0 }, { x: 50, y: 100 }] },
      { id: 'e3', fromId: 'e', toId: 'f', points: [{ x: 20, y: 50 }, { x: 80, y: 50 }] },
    ]);
    expect(conflicts.length).toBeGreaterThanOrEqual(2);
    expect(conflicts.every((c) => c.rule === 6)).toBe(true);
  });
});

describe('optimized left-to-right pipeline — zero edge conflicts', () => {
  it('passes all 5 geometric rules, 0 edge conflicts, and 0 MCP audit warnings', () => {
    const roles = [
      { id: 'agent', name: 'Agent AI — /viet', color: '#3B82F6' },
      { id: 'reviewer', name: 'Người duyệt', color: '#F59E0B' },
    ];
    const node_palette: ProjectSchema['node_palette'] = [];
    const frames: ProjectSchema['frames'] = [];

    const addNode = (frameId: string, key: string, roleId: string, title: string, column: number): string => {
      const baseId = `tpl_${frameId}_${key}`;
      const instanceId = `${frameId}_${key}`;
      node_palette.push({
        base_id: baseId,
        role_id: roleId,
        title,
        corner_symbol: roleId === 'agent' ? 'bot' : 'check',
        color: roleId === 'agent' ? '#3B82F6' : '#F59E0B',
        node_kind: 'standard',
      });
      frames[frames.length - 1].nodes.push({
        instance_id: instanceId,
        base_id: baseId,
        title,
        custom_label: null,
        column,
        assigned_role_id: roleId,
      });
      return instanceId;
    };

    for (let i = 1; i <= 8; i++) {
      frames.push({
        frame_id: `frame_${i}`,
        title: `0${i} Stage`,
        order: i,
        nodes: [],
        edges_config: [],
      });
      addNode(`frame_${i}`, 'a', 'agent', `0${i} Bước`, 0);
      if (i === 5 || i === 8) {
        addNode(`frame_${i}`, 'block', 'reviewer', `Chặn YMYL 0${i}`, 0);
        addNode(`frame_${i}`, 'b', 'reviewer', `Cổng duyệt 0${i}`, 1);
      } else {
        addNode(`frame_${i}`, 'b', 'reviewer', `Cổng duyệt 0${i}`, 0);
      }
    }

    frames.forEach((frame, idx) => {
      const i = idx + 1;
      const a = `frame_${i}_a`;
      const b = `frame_${i}_b`;
      if (i === 5 || i === 8) {
        const block = `frame_${i}_block`;
        frame.edges_config.push(
          { from_instance: a, to_instance: b, message_label: 'An toàn', flow_type: 'solid' },
          { from_instance: a, to_instance: block, message_label: 'Rủi ro YMYL', flow_type: 'dashed' },
          { from_instance: block, to_instance: a, message_label: 'Sửa lại', flow_type: 'dashed' },
          { from_instance: block, to_instance: b, message_label: 'Đã xử lý', flow_type: 'solid' }
        );
      } else {
        frame.edges_config.push(
          { from_instance: a, to_instance: b, message_label: 'Gửi duyệt', flow_type: 'solid' },
          { from_instance: b, to_instance: a, message_label: 'Sửa lại', flow_type: 'dashed' }
        );
      }
      if (i < 8) {
        frame.edges_config.push({
          from_instance: b,
          to_instance: `frame_${i + 1}_a`,
          message_label: 'Duyệt',
          flow_type: 'solid',
        });
      }
    });

    const schema: ProjectSchema = {
      version: '1.1.0',
      metadata: { project_name: 'Optimized pipeline', updated_at: '2026-12-07T00:00:00.000Z' },
      settings: { workspace_path: '', horizontal_spacing: 110 },
      roles,
      node_palette,
      frames,
      edge_routes: {},
    };

    const webLayout = LayoutEngine.calculate(schema);
    const webModel = toValidatorModel(webLayout);
    const webReport = validateLayout(webModel);
    expect(webReport.ok, violationsSummary(webReport.violations)).toBe(true);
    expect(detectEdgeConflicts(webModel.edges)).toEqual([]);

    // Bidirectional vertical edges must be pure 2-point vertical lines (perpendicular arrowheads, never running along node borders)
    const f1BidirectDown = webLayout.edges.find((e) => e.fromInstanceId === 'frame_1_a' && e.toInstanceId === 'frame_1_b')!;
    const f1BidirectUp = webLayout.edges.find((e) => e.fromInstanceId === 'frame_1_b' && e.toInstanceId === 'frame_1_a')!;
    expect(f1BidirectDown.points.length).toBe(2);
    expect(f1BidirectDown.points[0].x).toBe(f1BidirectDown.points[1].x);
    expect(f1BidirectUp.points.length).toBe(2);
    expect(f1BidirectUp.points[0].x).toBe(f1BidirectUp.points[1].x);

    // Inter-frame edge must route cleanly inside the corridor between frames (not hug borders)
    const f1 = webLayout.frames.find((f) => f.frameId === 'frame_1')!;
    const f2 = webLayout.frames.find((f) => f.frameId === 'frame_2')!;
    const f1ToF2 = webLayout.edges.find((e) => e.fromInstanceId === 'frame_1_b' && e.toInstanceId === 'frame_2_a')!;
    expect(f1ToF2.points.length).toBe(4);
    const corridorX = f1ToF2.points[1].x;
    expect(corridorX).toBeGreaterThan(f1.x + f1.width + 16);
    expect(corridorX).toBeLessThan(f2.x - 16);

    const mcpSchema = schema as unknown as McpSchema;
    const mcpLayout = DiagramEngine.calculate(mcpSchema);
    const mcpModel = mcpToModel(mcpLayout);
    const mcpReport = validateLayout(mcpModel);
    expect(mcpReport.ok, violationsSummary(mcpReport.violations)).toBe(true);
    expect(detectEdgeConflicts(mcpModel.edges)).toEqual([]);
    expect(DiagramEngine.auditSchema(mcpSchema).warnings).toEqual([]);
  });

  it('legacy 3-node frame pattern routes with 0 edge conflicts and centered inter-frame corridors', () => {
    const schema = buildFixtureSchema();
    const webLayout = LayoutEngine.calculate(schema);
    const webModel = toValidatorModel(webLayout);
    const report = validateLayout(webModel);
    expect(report.ok, violationsSummary(report.violations)).toBe(true);
    expect(detectEdgeConflicts(webModel.edges)).toEqual([]);

    // Frame 4 -> Frame 5 inter-frame edge must sit centered in the corridor (not hug frame 5 border)
    const f4 = webLayout.frames.find((f) => f.frameId === 'frame_4')!;
    const f5 = webLayout.frames.find((f) => f.frameId === 'frame_5')!;
    const f4ToF5 = webLayout.edges.find((e) => e.fromInstanceId === 'frame_4_b' && e.toInstanceId === 'frame_5_a')!;
    expect(f4ToF5.points.length).toBe(4);
    expect(f4ToF5.points[1].x).toBeGreaterThan(f4.x + f4.width + 16);
    expect(f4ToF5.points[1].x).toBeLessThan(f5.x - 16);
  });
});
