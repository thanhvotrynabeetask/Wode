import { ProjectSchema, Role, NodeInstance, EdgeConfig } from './types.js';
import { CANVAS_DEFAULTS } from './constants.js';

// --- Deterministic text measurement (no DOM) â€” mirrors src/services/textMetrics.ts ---
function charWidth(ch: string, fontSize: number): number {
  const code = ch.codePointAt(0)!;
  if (ch === ' ' || ch === '\u00A0') return fontSize * 0.32;
  if ('ilIjJ!.:;,\'|()[]'.includes(ch)) return fontSize * 0.3;
  if ('mwMW@'.includes(ch)) return fontSize * 0.82;
  if (code >= 0x2e80 && code <= 0x9fff) return fontSize;
  if (code >= 0xac00 && code <= 0xd7af) return fontSize;
  if (/[A-Z0-9]/.test(ch)) return fontSize * 0.62;
  if (/[a-z]/.test(ch)) return fontSize * 0.52;
  return fontSize * 0.5;
}
function textWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch, fontSize);
  return w;
}
function wrapLines(text: string, maxWidth: number, fontSize: number): string[] {
  const out: string[] = [];
  for (const para of String(text ?? '').split('\n')) {
    if (para.length === 0) {
      out.push('');
      continue;
    }
    const words = para.split(' ');
    let line = '';
    for (const word of words) {
      const cand = line.length === 0 ? word : `${line} ${word}`;
      if (line.length > 0 && textWidth(cand, fontSize) > maxWidth) {
        out.push(line);
        line = word;
      } else {
        line = cand;
      }
      while (line.length > 0 && textWidth(line, fontSize) > maxWidth) {
        let cut = line.length - 1;
        while (cut > 0 && textWidth(line.slice(0, cut), fontSize) > maxWidth) cut--;
        if (cut <= 0) cut = 1;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    if (line.length > 0) out.push(line);
  }
  return out;
}

const NODE_TITLE_FONT = 13;
const NODE_LABEL_FONT = 11;
const NODE_H_PADDING = 16;
const SWIMLANE_GAP = 112; // spec: 110-120px between swimlanes
const FRAME_PADDING_X = 20;
const FRAME_PADDING_TOP = 20;
const FRAME_PADDING_BOTTOM = 24;
const FRAME_BADGE_HEIGHT = 24;
const BIDIRECTIONAL_MIN_AXIS_OFFSET = 48;
/** Minimum gap between two stage frames so pills that straddle stages never overlap. */
const MIN_STAGE_GAP = 112;

/** Pill box for an edge message label (same formula as the SVG renderer). */
function pillSize(text: string): { width: number; height: number } {
  return { width: Math.max(48, Math.round(text.length * 7.5 + 24)), height: 22 };
}

/** Samples a cubic BÃ©zier into a polyline so the geometric validator can reason about it. */
function sampleCubic(
  p0: LayoutPoint,
  cp1: LayoutPoint,
  cp2: LayoutPoint,
  p1: LayoutPoint,
  steps = 12
): LayoutPoint[] {
  const pts: LayoutPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    pts.push({
      x: u * u * u * p0.x + 3 * u * u * t * cp1.x + 3 * u * t * t * cp2.x + t * t * t * p1.x,
      y: u * u * u * p0.y + 3 * u * u * t * cp1.y + 3 * u * t * t * cp2.y + t * t * t * p1.y,
    });
  }
  return pts;
}

/** Height of a node card from its wrapped title + note (spec C). */
function computeNodeHeight(node: NodeInstance, width: number): number {
  const title = node.title || '';
  const label = node.custom_label || '';
  const contentWidth = Math.max(40, width - NODE_H_PADDING);
  const titleLines = wrapLines(title, contentWidth, NODE_TITLE_FONT);
  const labelLines = label ? wrapLines(label, contentWidth, NODE_LABEL_FONT) : [];
  const height =
    16 + Math.max(1, titleLines.length) * 17 + (labelLines.length > 0 ? 4 + labelLines.length * 14 : 14);
  return node.custom_height || Math.max(height, CANVAS_DEFAULTS.NODE_MIN_HEIGHT);
}

export interface LayoutPoint {
  x: number;
  y: number;
}

export interface LayoutNode {
  instanceId: string;
  baseId: string;
  frameId: string;
  frameTitle: string;
  roleId: string;
  roleName: string;
  color: string;
  title: string;
  customLabel: string | null;
  nodeKind: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutSwimlane {
  roleId: string;
  roleName: string;
  color: string;
  y: number;
  height: number;
  width: number;
}

export interface LayoutFrame {
  frameId: string;
  title: string;
  order: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutEdge {
  fromInstanceId: string;
  toInstanceId: string;
  fromNode: LayoutNode;
  toNode: LayoutNode;
  label: string;
  flowType: string;
  color?: string;
  pathD: string;
  /** Polyline (curves sampled) used by the geometric validator and label fitting. */
  points: LayoutPoint[];
  labelX: number;
  labelY: number;
  isMacro: boolean;
  /** True when the edge is half of an Aâ†’B / Bâ†’A pair split onto two axes. */
  isBidirectionalAxis?: boolean;
}

export interface DiagramLayout {
  width: number;
  height: number;
  swimlanes: LayoutSwimlane[];
  frames: LayoutFrame[];
  nodes: LayoutNode[];
  edges: LayoutEdge[];
}

export class DiagramEngine {
  public static calculate(schema: ProjectSchema): DiagramLayout {
    const roles = schema.roles || [];
    const frames = [...(schema.frames || [])].sort((a, b) => a.order - b.order);
    const spacing = schema.settings?.horizontal_spacing ?? CANVAS_DEFAULTS.DEFAULT_HORIZONTAL_SPACING;

    // Map roleId -> role
    const roleMap = new Map<string, Role>();
    roles.forEach((r) => roleMap.set(r.id, r));

    // Calculate swimlane vertical heights and positions
    const swimlanes: LayoutSwimlane[] = [];
    let currentY = 0;

    // Calculate dynamic height for each role based on its nodes
    roles.forEach((role) => {
      let maxNodeHeight = CANVAS_DEFAULTS.NODE_MIN_HEIGHT;
      frames.forEach((f) => {
        (f.nodes || []).forEach((n) => {
          const roleId = n.assigned_role_id || this.getRoleForNode(n, schema);
          if (roleId === role.id) {
            const w = n.custom_width || CANVAS_DEFAULTS.NODE_WIDTH;
            const h = computeNodeHeight(n, w);
            if (h > maxNodeHeight) maxNodeHeight = h;
          }
        });
      });

      const laneHeight = role.custom_height || Math.max(CANVAS_DEFAULTS.SWIMLANE_MIN_HEIGHT, maxNodeHeight + SWIMLANE_GAP);
      swimlanes.push({
        roleId: role.id,
        roleName: role.name,
        color: role.color,
        y: currentY,
        height: laneHeight,
        width: 1000, // Will update at the end
      });
      currentY += laneHeight;
    });

    const totalHeight = Math.max(currentY, 400);

    // Position frames and nodes horizontally with intelligent auto-column alignment
    let currentX = CANVAS_DEFAULTS.START_X;
    const layoutNodes: LayoutNode[] = [];
    const layoutFrames: LayoutFrame[] = [];

    // Role index lookup to detect lane order and intermediate obstructions
    const roleIndexMap = new Map<string, number>();
    roles.forEach((r, idx) => {
      roleIndexMap.set(r.id, idx);
      roleIndexMap.set(r.name.toLowerCase(), idx);
    });

    frames.forEach((frame) => {
      const frameStartX = currentX;
      let frameWidth = 100;
      const frameNodes = frame.nodes || [];

      if (frameNodes.length === 0) {
        frameWidth = 140;
        currentX += frameWidth + spacing;
      } else {
        // Calculate auto-columns for nodes in this frame:
        // Consecutive nodes in DIFFERENT lanes align vertically in the same column unless obstructed
        const autoColMap = this.computeAutoColumns(frameNodes, frame.edges_config || [], roleIndexMap, schema);

        frameNodes.forEach((node) => {
          const roleId = node.assigned_role_id || this.getRoleForNode(node, schema);
          const lane = swimlanes.find((l) => l.roleId === roleId) || swimlanes[0];
          const nodeWidth = node.custom_width || CANVAS_DEFAULTS.NODE_WIDTH;
          const nodeHeight = computeNodeHeight(node, nodeWidth);

          const col = node.column !== undefined ? node.column : (autoColMap.get(node.instance_id) ?? 0);
          const defaultX = frameStartX + col * (nodeWidth + spacing);
          const nodeX = node.custom_x !== undefined ? node.custom_x : defaultX;
          const laneY = lane ? lane.y : 0;
          const laneH = lane ? lane.height : CANVAS_DEFAULTS.SWIMLANE_MIN_HEIGHT;
          const nodeY = node.custom_y !== undefined ? node.custom_y : laneY + (laneH - nodeHeight) / 2;

          const role = roleMap.get(roleId);

          layoutNodes.push({
            instanceId: node.instance_id,
            baseId: node.base_id,
            frameId: frame.frame_id,
            frameTitle: frame.title,
            roleId: roleId,
            roleName: role?.name || 'ChÆ°a gÃ¡n',
            color: role?.color || '#3B82F6',
            title: node.title,
            customLabel: node.custom_label,
            nodeKind: node.node_kind || 'standard',
            x: nodeX,
            y: nodeY,
            width: nodeWidth,
            height: nodeHeight,
          });
        });

        const frameNodeLayouts = layoutNodes.filter((n) => n.frameId === frame.frame_id);
        if (frameNodeLayouts.length > 0) {
          const minX = Math.min(...frameNodeLayouts.map((n) => n.x));
          const maxX = Math.max(...frameNodeLayouts.map((n) => n.x + n.width));
          frameWidth = Math.max(140, maxX - minX + CANVAS_DEFAULTS.FRAME_PADDING_HORIZONTAL * 2);
          currentX = maxX + CANVAS_DEFAULTS.FRAME_PADDING_HORIZONTAL;
        }
      }

      // Stage frame hugs its nodes' bounding box (spec B).
      const frameNodesLayout = layoutNodes.filter((n) => n.frameId === frame.frame_id);
      let frameX = frameStartX - CANVAS_DEFAULTS.FRAME_PADDING_HORIZONTAL;
      let frameY = 10;
      let frameW = Math.max(frameWidth, currentX - frameStartX + CANVAS_DEFAULTS.FRAME_PADDING_HORIZONTAL);
      let frameH = totalHeight - 20;
      if (frameNodesLayout.length > 0) {
        const minX = Math.min(...frameNodesLayout.map((n) => n.x));
        const maxX = Math.max(...frameNodesLayout.map((n) => n.x + n.width));
        const minY = Math.min(...frameNodesLayout.map((n) => n.y));
        const maxY = Math.max(...frameNodesLayout.map((n) => n.y + n.height));
        frameX = minX - FRAME_PADDING_X;
        frameY = minY - FRAME_BADGE_HEIGHT - FRAME_PADDING_TOP;
        frameW = maxX - minX + FRAME_PADDING_X * 2;
        frameH = maxY - minY + FRAME_BADGE_HEIGHT + FRAME_PADDING_TOP + FRAME_PADDING_BOTTOM;
      }

      layoutFrames.push({
        frameId: frame.frame_id,
        title: frame.title,
        order: frame.order,
        x: frameX,
        y: frameY,
        width: frameW,
        height: frameH,
      });

      currentX += Math.max(spacing, MIN_STAGE_GAP);
    });

    const totalWidth = Math.max(currentX + 100, 1200);
    swimlanes.forEach((lane) => (lane.width = totalWidth));

    // Build edges with smart vertical alignment and non-overlapping loopbacks
    const layoutEdges: LayoutEdge[] = [];
    const nodeMap = new Map<string, LayoutNode>();
    layoutNodes.forEach((n) => nodeMap.set(n.instanceId, n));

    // Index all forward edges to identify bidirectional return pairs
    const allEdgePairs = new Set<string>();
    const edgeLabelWidth = new Map<string, number>();
    frames.forEach((frame) => {
      (frame.edges_config || []).forEach((edge) => {
        const key = `${edge.from_instance}>${edge.to_instance}`;
        allEdgePairs.add(key);
        edgeLabelWidth.set(key, edge.message_label ? pillSize(edge.message_label).width : 0);
      });
    });

    frames.forEach((frame) => {
      (frame.edges_config || []).forEach((edge) => {
        const fromNode = nodeMap.get(edge.from_instance);
        const toNode = nodeMap.get(edge.to_instance);
        if (!fromNode || !toNode) return;

        const isMacro = fromNode.frameId !== toNode.frameId;
        const fromCenterX = fromNode.x + fromNode.width / 2;
        const toCenterX = toNode.x + toNode.width / 2;
        const fromCenterY = fromNode.y + fromNode.height / 2;
        const toCenterY = toNode.y + toNode.height / 2;
        const isVerticallyAligned = Math.abs(fromCenterX - toCenterX) <= 24;

        // Bidirectional pair: split onto two offset axes (spec A).
        const hasReverse = allEdgePairs.has(`${edge.to_instance}>${edge.from_instance}`);
        const verticallyStacked = Math.abs(fromCenterX - toCenterX) <= 48 && Math.abs(toCenterY - fromCenterY) >= 40;
        const horizontallyAligned = Math.abs(toCenterY - fromCenterY) <= 40 && Math.abs(toCenterX - fromCenterX) >= 40;
        const fwdW = edgeLabelWidth.get(`${edge.from_instance}>${edge.to_instance}`) || 0;
        const revW = edgeLabelWidth.get(`${edge.to_instance}>${edge.from_instance}`) || 0;
        // Both pills must stay >= 12px apart and clear of the opposite axis.
        const axisOffset = Math.max(
          BIDIRECTIONAL_MIN_AXIS_OFFSET,
          Math.ceil((fwdW + revW) / 4) + 8
        );

        let pathD: string;
        let labelX: number;
        let labelY: number;
        let pts: LayoutPoint[];

        if (hasReverse && verticallyStacked) {
          // Downward edge on the left axis, upward edge on the right axis.
          const top = fromNode.y < toNode.y ? fromNode : toNode;
          const bottom = fromNode.y < toNode.y ? toNode : fromNode;
          const midX = Math.round(top.x + top.width / 2 + (bottom.x + bottom.width / 2)) / 2;
          const cMidX = Math.round(midX);
          const topBottomY = top.y + top.height;
          const bottomTopY = bottom.y;
          const isDown = fromNode.instanceId === top.instanceId;
          const axisX = isDown ? midX - axisOffset : midX + axisOffset;

          pts = isDown
            ? [
                { x: cMidX, y: topBottomY },
                { x: axisX, y: topBottomY },
                { x: axisX, y: bottomTopY },
                { x: cMidX, y: bottomTopY },
              ]
            : [
                { x: cMidX, y: bottomTopY },
                { x: axisX, y: bottomTopY },
                { x: axisX, y: topBottomY },
                { x: cMidX, y: topBottomY },
              ];
          pathD = `M ${pts.map((p) => `${p.x} ${p.y}`).join(' L ')}`;
          labelX = Math.round(axisX);
          labelY = Math.round((topBottomY + bottomTopY) / 2);
        } else if (hasReverse && horizontallyAligned) {
          const leftNode = fromNode.x < toNode.x ? fromNode : toNode;
          const rightNode = fromNode.x < toNode.x ? toNode : fromNode;
          const midY = Math.round((leftNode.y + leftNode.height / 2 + (rightNode.y + rightNode.height / 2)) / 2);
          const leftRightX = leftNode.x + leftNode.width;
          const rightLeftX = rightNode.x;
          const isForward = fromNode.instanceId === leftNode.instanceId;
          const axisY = isForward ? midY - axisOffset : midY + axisOffset;

          pts = isForward
            ? [
                { x: leftRightX, y: midY },
                { x: leftRightX, y: axisY },
                { x: rightLeftX, y: axisY },
                { x: rightLeftX, y: midY },
              ]
            : [
                { x: rightLeftX, y: midY },
                { x: rightLeftX, y: axisY },
                { x: leftRightX, y: axisY },
                { x: leftRightX, y: midY },
              ];
          pathD = `M ${pts.map((p) => `${p.x} ${p.y}`).join(' L ')}`;
          labelX = Math.round((leftRightX + rightLeftX) / 2);
          labelY = Math.round(axisY);
        } else if (isVerticallyAligned && toNode.y > fromNode.y) {
          // Direct straight vertical flow: top to bottom
          const alignX = Math.round((fromCenterX + toCenterX) / 2);
          const startY = fromNode.y + fromNode.height;
          const endY = toNode.y;
          pts = [
            { x: alignX, y: startY },
            { x: alignX, y: endY },
          ];
          pathD = `M ${alignX} ${startY} L ${alignX} ${endY}`;
          labelX = alignX;
          labelY = Math.round((startY + endY) / 2);
        } else if (isVerticallyAligned && toNode.y < fromNode.y) {
          // Direct straight vertical flow: bottom to top
          const alignX = Math.round((fromCenterX + toCenterX) / 2);
          const startY = fromNode.y;
          const endY = toNode.y + toNode.height;
          pts = [
            { x: alignX, y: startY },
            { x: alignX, y: endY },
          ];
          pathD = `M ${alignX} ${startY} L ${alignX} ${endY}`;
          labelX = alignX;
          labelY = Math.round((startY + endY) / 2);
        } else if (toNode.x < fromNode.x && edge.flow_type === 'dashed') {
          // Backward / loopback flow (e.g. reject, sá»­a code): arch upward
          const sourcePoint = { x: fromNode.x + fromNode.width / 2, y: fromNode.y };
          const targetPoint = { x: toNode.x + toNode.width / 2, y: toNode.y };
          const archHeight = Math.max(35, Math.abs(targetPoint.x - sourcePoint.x) * 0.15);
          const cp1 = { x: sourcePoint.x - 20, y: sourcePoint.y - archHeight };
          const cp2 = { x: targetPoint.x + 20, y: targetPoint.y - archHeight };

          pts = sampleCubic(sourcePoint, cp1, cp2, targetPoint);
          pathD = `M ${sourcePoint.x} ${sourcePoint.y} C ${cp1.x} ${cp1.y}, ${cp2.x} ${cp2.y}, ${targetPoint.x} ${targetPoint.y}`;
          labelX = Math.round((sourcePoint.x + targetPoint.x) / 2);
          labelY = Math.round((cp1.y + cp2.y) / 2 - 8);
        } else {
          // Standard forward flow: orthogonal Z. Turn vertical right after the
          // source port so the run never sweeps through a node that sits between
          // the two stages (the old straight BÃ©zier did exactly that).
          const sourcePoint = { x: fromNode.x + fromNode.width, y: fromCenterY };
          const targetPoint = { x: toNode.x, y: toCenterY };
          if (Math.abs(sourcePoint.y - targetPoint.y) < 1) {
            pts = [sourcePoint, targetPoint];
          } else {
            const channelX = Math.round(sourcePoint.x + 20);
            pts = [
              sourcePoint,
              { x: channelX, y: sourcePoint.y },
              { x: channelX, y: targetPoint.y },
              targetPoint,
            ];
          }
          pathD = `M ${pts.map((p) => `${p.x} ${p.y}`).join(' L ')}`;
          labelX = Math.round((sourcePoint.x + targetPoint.x) / 2);
          labelY = Math.round((sourcePoint.y + targetPoint.y) / 2);
        }

        layoutEdges.push({
          fromInstanceId: edge.from_instance,
          toInstanceId: edge.to_instance,
          fromNode,
          toNode,
          label: edge.message_label,
          flowType: edge.flow_type || 'solid',
          color: edge.color,
          pathD,
          points: pts,
          labelX,
          labelY,
          isMacro,
          isBidirectionalAxis: hasReverse && (verticallyStacked || horizontallyAligned),
        });
      });
    });

    // Keep every pill on its own path while clearing other pills, nodes and paths.
    this.separateEdgeLabels(layoutEdges, layoutNodes);

    return {
      width: totalWidth,
      height: totalHeight,
      swimlanes,
      frames: layoutFrames,
      nodes: layoutNodes,
      edges: layoutEdges,
    };
  }

  /**
   * Computes optimal column positions (0, 1, 2...) for nodes in a frame:
   * - Sequential nodes in DIFFERENT lanes align vertically in the same column unless an intermediate lane is blocked.
   * - Consecutive nodes in the SAME lane advance to the next column.
   */
  private static computeAutoColumns(
    frameNodes: NodeInstance[],
    frameEdges: EdgeConfig[],
    roleIndexMap: Map<string, number>,
    schema: ProjectSchema
  ): Map<string, number> {
    const nodeMap = new Map<string, { roleId: string; laneIndex: number; column?: number }>();
    frameNodes.forEach((n) => {
      const roleId = n.assigned_role_id || this.getRoleForNode(n, schema);
      nodeMap.set(n.instance_id, {
        roleId,
        laneIndex: roleIndexMap.get(roleId) ?? roleIndexMap.get(roleId.toLowerCase()) ?? 0,
        column: n.column,
      });
    });

    const inEdges = new Map<string, string[]>();
    frameNodes.forEach((n) => inEdges.set(n.instance_id, []));

    (frameEdges || []).forEach((e) => {
      if (inEdges.has(e.to_instance) && nodeMap.has(e.from_instance)) {
        if (e.flow_type !== 'dashed') {
          inEdges.get(e.to_instance)!.push(e.from_instance);
        }
      }
    });

    const columnMap = new Map<string, number>();
    const columns: Map<string, string>[] = [];

    function getCol(cIdx: number) {
      while (columns.length <= cIdx) columns.push(new Map());
      return columns[cIdx];
    }

    function isPathObstructed(colIdx: number, laneA: number, laneB: number): boolean {
      const minLane = Math.min(laneA, laneB);
      const maxLane = Math.max(laneA, laneB);
      const colRoles = getCol(colIdx);
      for (const instId of colRoles.values()) {
        const node = nodeMap.get(instId);
        if (node && node.laneIndex > minLane && node.laneIndex < maxLane) {
          return true;
        }
      }
      return false;
    }

    frameNodes.forEach((n) => {
      if (n.column !== undefined) {
        columnMap.set(n.instance_id, n.column);
        const colMap = getCol(n.column);
        const roleId = nodeMap.get(n.instance_id)?.roleId || '';
        colMap.set(roleId, n.instance_id);
        return;
      }

      const nInfo = nodeMap.get(n.instance_id)!;
      const roleId = nInfo.roleId;
      const myLane = nInfo.laneIndex;
      const preds = inEdges.get(n.instance_id) || [];

      let minCol = 0;
      let preferredCol = -1;

      preds.forEach((pId) => {
        if (columnMap.has(pId)) {
          const pCol = columnMap.get(pId)!;
          const pNode = nodeMap.get(pId)!;
          if (pNode.roleId === roleId) {
            minCol = Math.max(minCol, pCol + 1);
          } else {
            minCol = Math.max(minCol, pCol);
            if (!isPathObstructed(pCol, pNode.laneIndex, myLane)) {
              preferredCol = pCol;
            } else {
              minCol = Math.max(minCol, pCol + 1);
            }
          }
        }
      });

      let placedCol = -1;
      if (preferredCol >= minCol && !getCol(preferredCol).has(roleId)) {
        placedCol = preferredCol;
      } else {
        let c = minCol;
        while (getCol(c).has(roleId)) c++;
        placedCol = c;
      }

      columnMap.set(n.instance_id, placedCol);
      getCol(placedCol).set(roleId, n.instance_id);
    });

    return columnMap;
  }

  private static getRoleForNode(node: NodeInstance, schema: ProjectSchema): string {
    const template = (schema.node_palette || []).find((p) => p.base_id === node.base_id);
    return template?.role_id || (schema.roles?.[0]?.id ?? '');
  }

  public static generateHtml(schema: ProjectSchema, options: { darkMode?: boolean } = {}): string {
    const layout = this.calculate(schema);
    const projectName = schema.metadata.project_name || 'Workflow Diagram';
    const jsonSource = JSON.stringify(schema, null, 2);
    const isDark = options.darkMode !== false;

    const palette = isDark
      ? {
          laneEven: '#0F172A',
          laneOdd: '#131D31',
          laneBorder: '#1E293B',
          cardBg: '#1E293B',
          cardBorder: '#334155',
          textFill: '#F1F5F9',
          nodeBg: '#1E293B',
          nodeBorder: '#334155',
          nodeTitle: '#F1F5F9',
          nodeLabel: '#94A3B8',
          edgeColor: '#94A3B8',
          edgeMacroColor: '#818CF8',
          edgeLabelBg: '#1E293B',
          edgeLabelText: '#F1F5F9',
          frameFill: 'rgba(100, 116, 139, 0.08)',
          frameStroke: '#475569',
          frameLabelBg: '#475569',
          frameLabelText: '#FFFFFF',
          bodyBg: '#0B0F17',
          headerBg: '#0F172A',
          headerBorder: '#1E293B',
          headerText: '#F1F5F9',
          cardBgMain: '#0F172A',
          cardBorderMain: '#1E293B',
          badgeBg: '#1E293B',
          badgeText: '#818CF8',
        }
      : {
          laneEven: '#FFFFFF',
          laneOdd: '#F8FAFC',
          laneBorder: '#E2E8F0',
          cardBg: '#FFFFFF',
          cardBorder: '#E2E8F0',
          textFill: '#334155',
          nodeBg: '#FFFFFF',
          nodeBorder: '#CBD5E1',
          nodeTitle: '#1E293B',
          nodeLabel: '#64748B',
          edgeColor: '#64748B',
          edgeMacroColor: '#6366F1',
          edgeLabelBg: '#FFFFFF',
          edgeLabelText: '#475569',
          frameFill: 'rgba(100, 116, 139, 0.04)',
          frameStroke: '#94A3B8',
          frameLabelBg: '#475569',
          frameLabelText: '#FFFFFF',
          bodyBg: '#F1F5F9',
          headerBg: '#FFFFFF',
          headerBorder: '#E2E8F0',
          headerText: '#1E293B',
          cardBgMain: '#FFFFFF',
          cardBorderMain: '#E2E8F0',
          badgeBg: '#EEF2FF',
          badgeText: '#4F46E5',
        };

    const lanesSvg = layout.swimlanes
      .map((lane, idx) => {
        const bgFill = idx % 2 === 0 ? palette.laneEven : palette.laneOdd;
        return `
        <g>
          <rect x="0" y="${lane.y}" width="${lane.width}" height="${lane.height}" fill="${bgFill}" />
          <line x1="0" y1="${lane.y + lane.height}" x2="${lane.width}" y2="${lane.y + lane.height}" stroke="${palette.laneBorder}" stroke-width="1" />
          <rect x="10" y="${lane.y + 12}" width="150" height="${lane.height - 24}" rx="8" fill="${palette.cardBg}" stroke="${palette.cardBorder}" stroke-width="1.5" />
          <rect x="10" y="${lane.y + 12}" width="6" height="${lane.height - 24}" rx="3" fill="${lane.color}" />
          <text x="26" y="${lane.y + lane.height / 2 + 5}" font-size="13" font-weight="700" fill="${palette.textFill}" font-family="system-ui, sans-serif">${this.escapeXml(lane.roleName)}</text>
        </g>`;
      })
      .join('\n');

    const framesSvg = layout.frames
      .map(
        (f) => `
        <g>
          <rect x="${f.x}" y="${f.y}" width="${f.width}" height="${f.height}" rx="12" fill="${palette.frameFill}" stroke="${palette.frameStroke}" stroke-width="1" stroke-dasharray="6 4" />
          <g transform="translate(${f.x + 12}, ${f.y - 12})">
            <rect x="0" y="0" width="${Math.max(90, f.title.length * 8 + 36)}" height="24" rx="12" fill="${palette.frameLabelBg}" />
            <text x="12" y="16" font-size="11" font-weight="700" fill="${palette.frameLabelText}" font-family="system-ui, sans-serif">#${f.order} ${this.escapeXml(f.title)}</text>
          </g>
        </g>`
      )
      .join('\n');

    const edgesSvg = layout.edges
      .map((e) => {
        const strokeColor = e.color || (e.isMacro ? palette.edgeMacroColor : palette.edgeColor);
        const strokeWidth = e.isMacro ? 2.5 : 2;
        let dash = '';
        if (e.flowType === 'dashed') dash = 'stroke-dasharray="6 4"';
        else if (e.flowType === 'dotted') dash = 'stroke-dasharray="2 3"';

        const glowAttr = isDark ? `filter="drop-shadow(0 0 4px ${strokeColor}88)"` : '';
        const marker = e.isMacro ? 'url(#arrow-macro)' : 'url(#arrow-normal)';

        const labelMarkup = e.label
          ? (() => {
              const labelWidth = Math.max(48, Math.round(e.label.length * 7.5 + 24));
              return `
          <g transform="translate(${e.labelX}, ${e.labelY})">
            <rect x="${-labelWidth / 2}" y="-11" width="${labelWidth}" height="22" rx="11" fill="${palette.edgeLabelBg}" stroke="${strokeColor}" stroke-width="1.5" />
            <text x="0" y="4" text-anchor="middle" font-size="11" font-weight="600" fill="${palette.edgeLabelText}" font-family="system-ui, sans-serif">${this.escapeXml(e.label)}</text>
          </g>`;
            })()
          : '';

        return `
        <g>
          <path d="${e.pathD}" fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}" ${dash} ${glowAttr} marker-end="${marker}" stroke-linecap="round" />
          ${labelMarkup}
        </g>`;
      })
      .join('\n');

    const nodesSvg = layout.nodes
      .map((n) => {
        const glowFilter = isDark
          ? `filter="drop-shadow(0 0 8px ${n.color}66)"`
          : `filter="drop-shadow(0 2px 4px rgba(0,0,0,0.08))"`;

        const titleLines = wrapLines(n.title, n.width - NODE_H_PADDING, NODE_TITLE_FONT);
        const titleSpans = titleLines
          .map((l, i) => `<tspan x="16"${i > 0 ? ' dy="17"' : ''}>${this.escapeXml(l)}</tspan>`)
          .join('');
        const labelLines = n.customLabel ? wrapLines(n.customLabel, n.width - NODE_H_PADDING, NODE_LABEL_FONT) : [];
        const labelY = 24 + (titleLines.length - 1) * 17 + 16;
        const labelSpans = labelLines
          .map((l, i) => `<tspan x="16"${i > 0 ? ' dy="14"' : ''}>${this.escapeXml(l)}</tspan>`)
          .join('');

        return `
        <g transform="translate(${n.x}, ${n.y})">
          <rect x="0" y="0" width="${n.width}" height="${n.height}" rx="8" fill="${palette.nodeBg}" stroke="${palette.nodeBorder}" stroke-width="1.5" ${glowFilter} />
          <rect x="0" y="0" width="5" height="${n.height}" rx="2" fill="${n.color}" />
          <text x="16" y="24" font-size="13" font-weight="700" fill="${palette.nodeTitle}" font-family="system-ui, sans-serif">${titleSpans}</text>
          ${
            labelLines.length > 0
              ? `<text x="16" y="${labelY}" font-size="11" fill="${palette.nodeLabel}" font-family="system-ui, sans-serif">${labelSpans}</text>`
              : ''
          }
        </g>`;
      })
      .join('\n');

    return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${this.escapeXml(projectName)} â€” Wode Diagram</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: ${palette.bodyBg}; color: ${palette.headerText}; overflow: hidden; height: 100vh; display: flex; flex-direction: column; }
    header { background: ${palette.headerBg}; border-bottom: 1px solid ${palette.headerBorder}; padding: 10px 16px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; min-height: 52px; line-height: 1.4; }
    .title { font-weight: 700; font-size: 16px; color: ${palette.headerText}; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; }
    .badge { background: ${palette.badgeBg}; color: ${palette.badgeText}; font-size: 11px; padding: 3px 10px; border-radius: 9999px; font-weight: 600; white-space: nowrap; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; margin-left: auto; }
    .btn { background: ${palette.cardBg}; border: 1px solid ${palette.cardBorder}; color: ${palette.headerText}; padding: 6px 14px; border-radius: 6px; font-size: 12px; cursor: pointer; font-weight: 600; white-space: nowrap; }
    .btn:hover { opacity: 0.9; }
    main { flex: 1; overflow: auto; padding: 24px; position: relative; }
    .canvas-container { background: ${palette.cardBgMain}; border-radius: 12px; border: 1px solid ${palette.cardBorderMain}; display: inline-block; min-width: 100%; min-height: 100%; padding: 20px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); }
    svg { display: block; overflow: visible; }
    @media (max-width: 640px) {
      header { padding: 8px 12px; }
      .title { font-size: 14px; }
    }
  </style>
</head>
<body>
  <header>
    <div class="title">
      <span>ðŸ“ ${this.escapeXml(projectName)}</span>
      <span class="badge">Wode Swimlane Viewer</span>
      <span class="badge">${isDark ? 'Dark Mode' : 'Light Mode'}</span>
    </div>
    <div class="controls">
      <button class="btn" onclick="window.print()">In / Xuáº¥t PDF</button>
      <button class="btn" onclick="copyJsonSource()">Copy JSON</button>
    </div>
  </header>
  <main>
    <div class="canvas-container">
      <svg width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <marker id="arrow-normal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="${palette.edgeColor}" />
          </marker>
          <marker id="arrow-macro" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1 L 9 5 L 0 9 z" fill="${palette.edgeMacroColor}" />
          </marker>
        </defs>
        ${lanesSvg}
        ${framesSvg}
        ${edgesSvg}
        ${nodesSvg}
      </svg>
    </div>
  </main>
  <script id="workflow-source-data" type="application/json">
${jsonSource}
  </script>
  <script>
    function copyJsonSource() {
      const data = document.getElementById('workflow-source-data').textContent.trim();
      navigator.clipboard.writeText(data).then(() => alert('ÄÃ£ sao chÃ©p toÃ n bá»™ JSON Wode vÃ o bá»™ nhá»› táº¡m!'));
    }
  </script>
</body>
</html>`;
  }

  /**
   * Deterministic label de-collision (spec A): bidirectional axis labels stay
   * pinned; every other pill slides along its own path (with a small
   * perpendicular search) until it clears node bodies, other pills and foreign
   * paths. Falls back to the routed spot when nothing is free.
   */
  private static separateEdgeLabels(edges: LayoutEdge[], nodes: LayoutNode[]): void {
    interface Box {
      x: number;
      y: number;
      w: number;
      h: number;
    }
    const marks = edges.filter((e) => e.label && e.points.length >= 2);
    if (marks.length === 0) return;

    const nodeBoxes: Box[] = nodes.map((n) => ({ x: n.x, y: n.y, w: n.width, h: n.height }));
    const pillAt = (x: number, y: number, w: number): Box => ({ x: x - w / 2, y: y - 11, w, h: 22 });
    const hits = (a: Box, b: Box, m = 0): boolean =>
      a.x < b.x + b.w + m && a.x + a.w + m > b.x && a.y < b.y + b.h + m && a.y + a.h + m > b.y;

    const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
      (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const onSeg = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
      Math.min(ax, bx) <= cx && cx <= Math.max(ax, bx) && Math.min(ay, by) <= cy && cy <= Math.max(ay, by);
    const segXSeg = (
      ax: number, ay: number, bx: number, by: number,
      cx: number, cy: number, dx: number, dy: number
    ): boolean => {
      const o1 = orient(ax, ay, bx, by, cx, cy);
      const o2 = orient(ax, ay, bx, by, dx, dy);
      const o3 = orient(cx, cy, dx, dy, ax, ay);
      const o4 = orient(cx, cy, dx, dy, bx, by);
      if (o1 * o2 < 0 && o3 * o4 < 0) return true;
      if (o1 === 0 && onSeg(ax, ay, bx, by, cx, cy)) return true;
      if (o2 === 0 && onSeg(ax, ay, bx, by, dx, dy)) return true;
      if (o3 === 0 && onSeg(cx, cy, dx, dy, ax, ay)) return true;
      if (o4 === 0 && onSeg(cx, cy, dx, dy, bx, by)) return true;
      return false;
    };
    const segHitsBox = (a: LayoutPoint, b: LayoutPoint, r: Box): boolean => {
      if (a.x > r.x && a.x < r.x + r.w && a.y > r.y && a.y < r.y + r.h) return true;
      if (b.x > r.x && b.x < r.x + r.w && b.y > r.y && b.y < r.y + r.h) return true;
      const x2 = r.x + r.w;
      const y2 = r.y + r.h;
      return (
        segXSeg(a.x, a.y, b.x, b.y, r.x, r.y, x2, r.y) ||
        segXSeg(a.x, a.y, b.x, b.y, x2, r.y, x2, y2) ||
        segXSeg(a.x, a.y, b.x, b.y, x2, y2, r.x, y2) ||
        segXSeg(a.x, a.y, b.x, b.y, r.x, y2, r.x, r.y)
      );
    };

    const placed: Box[] = [];
    for (const e of marks) {
      if (!e.isBidirectionalAxis) continue;
      const w = pillSize(e.label).width;
      placed.push(pillAt(e.labelX, e.labelY, w));
    }

    const isClear = (self: LayoutEdge, cand: Box): boolean => {
      if (nodeBoxes.some((n) => hits(cand, n, 2))) return false;
      if (placed.some((p) => hits(cand, p, 6))) return false;
      for (const other of edges) {
        if (other === self) continue;
        for (let i = 0; i < other.points.length - 1; i++) {
          if (segHitsBox(other.points[i], other.points[i + 1], cand)) return false;
        }
      }
      return true;
    };

    const movable = marks
      .filter((e) => !e.isBidirectionalAxis)
      .sort((a, b) => pillSize(b.label).width - pillSize(a.label).width);

    for (const e of movable) {
      const width = pillSize(e.label).width;
      const candidates: { x: number; y: number; distance: number }[] = [];
      for (let i = 0; i < e.points.length - 1; i++) {
        const a = e.points[i];
        const b = e.points[i + 1];
        const horizontal = Math.abs(a.y - b.y) < 0.01;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < 24) continue;
        for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) {
          const bx = a.x + (b.x - a.x) * t;
          const by = a.y + (b.y - a.y) * t;
          for (const offset of [0, 14, 22, 30, 40]) {
            for (const sign of offset === 0 ? [1] : [1, -1]) {
              const x = horizontal ? bx : bx + offset * sign;
              const y = horizontal ? by + offset * sign : by;
              candidates.push({ x: Math.round(x), y: Math.round(y), distance: Math.hypot(x - e.labelX, y - e.labelY) });
            }
          }
        }
      }
      candidates.sort((p, q) => p.distance - q.distance);
      const free = candidates.find((c) => isClear(e, pillAt(c.x, c.y, width)));
      if (free) {
        e.labelX = free.x;
        e.labelY = free.y;
      }
      placed.push(pillAt(e.labelX, e.labelY, width));
    }
  }

  private static escapeXml(unsafe: string): string {    return unsafe.replace(/[<>&'"]/g, (c) => {
      switch (c) {
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '&':
          return '&amp;';
        case '\'':
          return '&apos;';
        case '"':
          return '&quot;';
        default:
          return c;
      }
    });
  }
}
