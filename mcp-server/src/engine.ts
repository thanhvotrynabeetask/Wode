import {
  ProjectSchema,
  Role,
  NodeInstance,
  EdgeConfig,
  CornerSymbol,
  FlowType,
  LegendConfig,
  LegendItem,
  NodeKind,
} from './types.js';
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

    const usedVerticalChannels: Array<{ x: number; yMin: number; yMax: number }> = [];
    const hitsNodeH = (y: number, x1: number, x2: number, ignoreA: string, ignoreB: string): boolean => {
      const lo = Math.min(x1, x2);
      const hi = Math.max(x1, x2);
      return layoutNodes.some(
        (n) =>
          n.instanceId !== ignoreA &&
          n.instanceId !== ignoreB &&
          y >= n.y - 2 &&
          y <= n.y + n.height + 2 &&
          hi >= n.x - 2 &&
          lo <= n.x + n.width + 2
      );
    };
    const hitsNodeV = (x: number, y1: number, y2: number, ignoreA: string, ignoreB: string): boolean => {
      const lo = Math.min(y1, y2);
      const hi = Math.max(y1, y2);
      return layoutNodes.some(
        (n) =>
          n.instanceId !== ignoreA &&
          n.instanceId !== ignoreB &&
          x >= n.x - 2 &&
          x <= n.x + n.width + 2 &&
          hi >= n.y - 2 &&
          lo <= n.y + n.height + 2
      );
    };
    const pickChannelX = (
      sx: number,
      sy: number,
      tx: number,
      ty: number,
      fromId: string,
      toId: string
    ): number => {
      const yMin = Math.min(sy, ty);
      const yMax = Math.max(sy, ty);
      const minX = Math.round(sx + 14);
      const maxX = Math.round(tx - 14);
      if (maxX <= minX) return Math.round((sx + tx) / 2);

      const candidates: number[] = [];
      for (const off of [20, 36, 52, 68, 84]) {
        candidates.push(Math.round(sx + off));
        candidates.push(Math.round(tx - off));
      }
      candidates.push(Math.round((sx + tx) / 2));

      const unique = Array.from(new Set(candidates)).filter((c) => c >= minX && c <= maxX);
      const isFree = (cx: number, checkChannelGap: boolean): boolean => {
        if (hitsNodeV(cx, sy, ty, fromId, toId)) return false;
        if (hitsNodeH(sy, sx, cx, fromId, toId)) return false;
        if (hitsNodeH(ty, cx, tx, fromId, toId)) return false;
        if (checkChannelGap) {
          const overlapsChannel = usedVerticalChannels.some(
            (ch) => Math.abs(ch.x - cx) < 14 && ch.yMin <= yMax && ch.yMax >= yMin
          );
          if (overlapsChannel) return false;
        }
        return true;
      };

      const best = unique.find((c) => isFree(c, true)) ?? unique.find((c) => isFree(c, false)) ?? Math.round(sx + 20);
      usedVerticalChannels.push({ x: best, yMin, yMax });
      return best;
    };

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
          const midX = (top.x + top.width / 2 + bottom.x + bottom.width / 2) / 2;
          const topBottomY = top.y + top.height;
          const bottomTopY = bottom.y;
          const isDown = fromNode.instanceId === top.instanceId;
          const axisX = Math.round(isDown ? midX - axisOffset : midX + axisOffset);
          const overlapLeft = Math.max(top.x, bottom.x);
          const overlapRight = Math.min(top.x + top.width, bottom.x + bottom.width);
          const portX = Math.max(overlapLeft + 16, Math.min(overlapRight - 16, axisX));
          const startY = isDown ? topBottomY : bottomTopY;
          const endY = isDown ? bottomTopY : topBottomY;

          if (Math.abs(portX - axisX) <= 1 || bottomTopY - topBottomY < 32) {
            pts = [
              { x: portX, y: startY },
              { x: portX, y: endY },
            ];
          } else {
            const startStubY = isDown ? topBottomY + 14 : bottomTopY - 14;
            const endStubY = isDown ? bottomTopY - 14 : topBottomY + 14;
            pts = [
              { x: portX, y: startY },
              { x: portX, y: startStubY },
              { x: axisX, y: startStubY },
              { x: axisX, y: endStubY },
              { x: portX, y: endStubY },
              { x: portX, y: endY },
            ];
          }
          pathD = `M ${pts.map((p) => `${p.x} ${p.y}`).join(' L ')}`;
          labelX = axisX;
          labelY = Math.round((topBottomY + bottomTopY) / 2);
        } else if (hasReverse && horizontallyAligned) {
          const leftNode = fromNode.x < toNode.x ? fromNode : toNode;
          const rightNode = fromNode.x < toNode.x ? toNode : fromNode;
          const midY = Math.round((leftNode.y + leftNode.height / 2 + (rightNode.y + rightNode.height / 2)) / 2);
          const leftRightX = leftNode.x + leftNode.width;
          const rightLeftX = rightNode.x;
          const isForward = fromNode.instanceId === leftNode.instanceId;
          const axisY = Math.round(isForward ? midY - axisOffset : midY + axisOffset);
          const overlapTop = Math.max(leftNode.y, rightNode.y);
          const overlapBottom = Math.min(leftNode.y + leftNode.height, rightNode.y + rightNode.height);
          const portY = Math.max(overlapTop + 12, Math.min(overlapBottom - 12, axisY));
          const startX = isForward ? leftRightX : rightLeftX;
          const endX = isForward ? rightLeftX : leftRightX;

          if (Math.abs(portY - axisY) <= 1 || rightLeftX - leftRightX < 32) {
            pts = [
              { x: startX, y: portY },
              { x: endX, y: portY },
            ];
          } else {
            const startStubX = isForward ? leftRightX + 14 : rightLeftX - 14;
            const endStubX = isForward ? rightLeftX - 14 : leftRightX + 14;
            pts = [
              { x: startX, y: portY },
              { x: startStubX, y: portY },
              { x: startStubX, y: axisY },
              { x: endStubX, y: axisY },
              { x: endStubX, y: portY },
              { x: endX, y: portY },
            ];
          }
          pathD = `M ${pts.map((p) => `${p.x} ${p.y}`).join(' L ')}`;
          labelX = Math.round((leftRightX + rightLeftX) / 2);
          labelY = axisY;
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
          // the two stages (the old straight Bézier did exactly that).
          const sameLaneStraight = Math.abs(fromCenterY - toCenterY) < 1;
          // If multiple edges enter the left side of toNode (or exit right side of fromNode),
          // offset non-straight ports toward their origin/destination lane to prevent collinear overlap.
          const targetIncomingCount = Array.from(allEdgePairs).filter((k) => k.endsWith(`>${edge.to_instance}`)).length;
          const sourceOutgoingCount = Array.from(allEdgePairs).filter((k) => k.startsWith(`${edge.from_instance}>`)).length;

          const sourceY =
            !sameLaneStraight && sourceOutgoingCount > 1
              ? Math.round(fromCenterY + (toCenterY > fromCenterY ? 12 : -12))
              : fromCenterY;
          const targetY =
            !sameLaneStraight && targetIncomingCount > 1
              ? Math.round(toCenterY + (fromCenterY < toCenterY ? -14 : 14))
              : toCenterY;

          const sourcePoint = { x: fromNode.x + fromNode.width, y: sourceY };
          const targetPoint = { x: toNode.x, y: targetY };
          if (Math.abs(sourcePoint.y - targetPoint.y) < 1) {
            pts = [sourcePoint, targetPoint];
          } else {
            const channelX = pickChannelX(
              sourcePoint.x,
              sourcePoint.y,
              targetPoint.x,
              targetPoint.y,
              fromNode.instanceId,
              toNode.instanceId
            );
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

    const legendSvgResult = this.buildLegendSvg(schema, layout.height, palette, isDark);
    const totalSvgWidth = Math.max(layout.width, legendSvgResult.width);
    const totalSvgHeight = layout.height + legendSvgResult.extraHeight;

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
      <svg width="${totalSvgWidth}" height="${totalSvgHeight}" viewBox="0 0 ${totalSvgWidth} ${totalSvgHeight}" xmlns="http://www.w3.org/2000/svg">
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
        ${legendSvgResult.svg}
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

  private static resolveLegendItems(schema: ProjectSchema): LegendItem[] {
    const saved: LegendConfig | undefined = schema.legend ?? schema.diagrams?.[0]?.legend;
    if (saved?.enabled === false) return [];

    const symbolLabels: Record<Exclude<CornerSymbol, 'none'>, string> = {
      bot: 'AI / Tự động',
      check: 'Cổng duyệt / Kiểm tra',
      'user-action': 'Thao tác người dùng',
      timer: 'Chờ / Hẹn giờ',
    };
    const nodeKindLabels: Record<Exclude<NodeKind, 'standard'>, string> = {
      storage: 'Kho dữ liệu / Storage',
      mediator: 'Kênh trung gian',
    };

    const autoItems: LegendItem[] = [];
    const tplMap = new Map((schema.node_palette || []).map((t) => [t.base_id, t]));
    const allEdges = (schema.frames || []).flatMap((f) => f.edges_config || []);
    const edgeGroups = new Map<string, { flowType: FlowType; color: string; labels: Map<string, number> }>();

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
        .map(([lbl]) => lbl)
        .filter((l) => l.length > 0 && l.length <= 22)
        .slice(0, 2);
      const col = grp.color === 'DEFAULT' ? undefined : grp.color;
      const upper = (col || '').toUpperCase();
      let label = topLabels.join(' · ');
      if (!label) {
        if (grp.flowType === 'dashed') {
          label = upper === '#EF4444' || upper === '#DC2626' ? 'Sửa lại / Cảnh báo' : 'Luồng phản hồi';
        } else if (grp.flowType === 'dotted') {
          label = 'Thông báo / Bất đồng bộ';
        } else {
          label = upper === '#10B981' || upper === '#059669' ? 'Luồng chính / Duyệt' : 'Luồng xử lý';
        }
      }
      autoItems.push({
        id: `leg_${key}`,
        key,
        kind: 'edge',
        flow_type: grp.flowType,
        ...(col ? { color: col } : {}),
        label,
        visible: true,
        source: 'auto',
      });
    });

    const symbolDefaultColors: Record<Exclude<CornerSymbol, 'none'>, string> = {
      bot: '#3B82F6',
      check: '#F59E0B',
      'user-action': '#8B5CF6',
      timer: '#06B6D4',
    };
    const roleColorMap = new Map((schema.roles || []).map((r) => [r.id, r.color]));
    const symbolColors = new Map<Exclude<CornerSymbol, 'none'>, Map<string, number>>();
    const usedKinds = new Set<Exclude<NodeKind, 'standard'>>();
    for (const f of schema.frames || []) {
      for (const n of f.nodes || []) {
        const tpl = tplMap.get(n.base_id);
        const sym = tpl?.corner_symbol || 'none';
        const resolvedColor = tpl?.color || roleColorMap.get(tpl?.role_id || n.assigned_role_id || '');
        if (sym !== 'none') {
          if (!symbolColors.has(sym)) symbolColors.set(sym, new Map());
          if (resolvedColor) {
            const counts = symbolColors.get(sym)!;
            counts.set(resolvedColor, (counts.get(resolvedColor) || 0) + 1);
          }
        }
        const kind = tpl?.node_kind || n.node_kind || 'standard';
        if (kind === 'storage' || kind === 'mediator') usedKinds.add(kind);
      }
    }

    symbolColors.forEach((counts, sym) => {
      const topColor = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
      const key = `symbol:${sym}`;
      autoItems.push({
        id: `leg_${key}`,
        key,
        kind: 'symbol',
        symbol: sym,
        color: topColor || symbolDefaultColors[sym],
        label: symbolLabels[sym],
        visible: true,
        source: 'auto',
      });
    });

    usedKinds.forEach((kind) => {
      const key = `node:${kind}`;
      autoItems.push({
        id: `leg_${key}`,
        key,
        kind: 'node',
        node_kind: kind,
        color: kind === 'storage' ? '#0284C7' : '#7C3AED',
        label: nodeKindLabels[kind],
        visible: true,
        source: 'auto',
      });
    });

    const savedItems = saved?.items || [];
    if (savedItems.length === 0) return autoItems.filter((i) => i.visible);

    const autoKeySet = new Set(autoItems.map((i) => i.key));
    const merged: LegendItem[] = [];
    const included = new Set<string>();
    for (const item of savedItems) {
      const explicit = item.kind === 'custom' || item.source === 'manual' || item.source === 'ai';
      if (explicit || autoKeySet.has(item.key)) {
        merged.push(item);
        included.add(item.key);
      }
    }
    for (const autoItem of autoItems) {
      if (!included.has(autoItem.key)) merged.push(autoItem);
    }
    return merged.filter((i) => i.visible);
  }

  private static buildLegendSvg(
    schema: ProjectSchema,
    baseHeight: number,
    palette: { cardBg: string; cardBorder: string; textFill: string; nodeLabel: string; edgeColor: string },
    isDark: boolean
  ): { svg: string; width: number; extraHeight: number } {
    const items = this.resolveLegendItems(schema);
    if (items.length === 0) return { svg: '', width: 0, extraHeight: 0 };

    const barX = 10;
    const barY = baseHeight + 10;
    const barHeight = 32;
    const titleW = textWidth('Chú giải:', 11) + 16;
    let curX = 12 + titleW;

    const itemChunks: string[] = [];
    for (const item of items) {
      const itemLabel = this.escapeXml(item.label);
      const lblW = textWidth(item.label, 11);
      const swatchW = item.kind === 'edge' ? 24 : 16;
      const itemWidth = swatchW + 6 + lblW + 14;

      let swatchSvg = '';
      const x0 = barX + curX;
      const midY = barY + barHeight / 2;

      if (item.kind === 'edge') {
        const stroke = item.color || palette.edgeColor;
        const dash =
          item.flow_type === 'dashed'
            ? 'stroke-dasharray="4 3"'
            : item.flow_type === 'dotted'
              ? 'stroke-dasharray="1.5 2.5"'
              : '';
        swatchSvg = `<line x1="${x0}" y1="${midY}" x2="${x0 + 18}" y2="${midY}" stroke="${stroke}" stroke-width="2" ${dash} /><polygon points="${x0 + 17},${midY - 3} ${x0 + 23},${midY} ${x0 + 17},${midY + 3}" fill="${stroke}" />`;
      } else if (item.kind === 'symbol') {
        const badgeColor =
          item.color ||
          (item.symbol === 'bot'
            ? '#3B82F6'
            : item.symbol === 'check'
              ? '#F59E0B'
              : item.symbol === 'timer'
                ? '#06B6D4'
                : '#8B5CF6');
        const glyph =
          item.symbol === 'bot' ? 'AI' : item.symbol === 'check' ? '✓' : item.symbol === 'timer' ? '⏱' : '●';
        swatchSvg = `<rect x="${x0 + 1}" y="${midY - 7}" width="14" height="14" rx="4" fill="${badgeColor}28" stroke="${badgeColor}88" stroke-width="1.2" /><text x="${x0 + 8}" y="${midY + 3}" text-anchor="middle" font-size="8" font-weight="700" fill="${badgeColor}" font-family="system-ui, sans-serif">${glyph}</text>`;
      } else if (item.kind === 'node') {
        const nodeCol = item.color || (item.node_kind === 'storage' ? '#0284C7' : '#7C3AED');
        swatchSvg = `<rect x="${x0 + 1}" y="${midY - 6}" width="14" height="12" rx="3" fill="${nodeCol}22" stroke="${nodeCol}" stroke-width="1.4" />`;
      } else {
        const dotCol = item.color || '#64748B';
        swatchSvg = `<circle cx="${x0 + 8}" cy="${midY}" r="5" fill="${dotCol}" />`;
      }

      itemChunks.push(
        `<g>${swatchSvg}<text x="${x0 + swatchW + 6}" y="${midY + 4}" font-size="11" font-weight="500" fill="${palette.textFill}" font-family="system-ui, sans-serif">${itemLabel}</text></g>`
      );
      curX += itemWidth;
    }

    const barWidth = Math.max(180, curX + 4);
    const barFill = isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.95)';
    const svg = `
        <g data-legend-strip="true">
          <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="8" fill="${barFill}" stroke="${palette.cardBorder}" stroke-width="1" />
          <text x="${barX + 12}" y="${barY + 20}" font-size="11" font-weight="700" fill="${palette.nodeLabel}" font-family="system-ui, sans-serif">Chú giải:</text>
          ${itemChunks.join('\n          ')}
        </g>`;

    return { svg, width: barX + barWidth + 16, extraHeight: 52 };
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

  /**
   * Audits geometry (label overlaps, path-vs-node, edge crossings/overlaps) and
   * AI-agent flow topology (exit node column, backward intra-frame edges, spacing).
   */
  public static auditSchema(schema: ProjectSchema): { warnings: string[]; errors: string[] } {
    const layout = this.calculate(schema);
    const warnings: string[] = [];
    const errors: string[] = [];

    interface Box {
      x: number;
      y: number;
      w: number;
      h: number;
    }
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

    const pillBox = (e: LayoutEdge): Box | undefined => {
      if (!e.label) return undefined;
      const s = pillSize(e.label);
      return { x: e.labelX - s.width / 2, y: e.labelY - s.height / 2, w: s.width, h: s.height };
    };

    // 1. Pill overlaps & pill-node overlaps
    for (let i = 0; i < layout.edges.length; i++) {
      const ei = layout.edges[i];
      const bi = pillBox(ei);
      if (bi) {
        for (const n of layout.nodes) {
          if (hits(bi, { x: n.x, y: n.y, w: n.width, h: n.height }, 0)) {
            warnings.push(`Nhãn "${ei.label}" (${ei.fromNode.title} -> ${ei.toNode.title}) đè lên node "${n.title}".`);
          }
        }
        for (let j = i + 1; j < layout.edges.length; j++) {
          const ej = layout.edges[j];
          const bj = pillBox(ej);
          if (bj && hits(bi, bj, 6)) {
            warnings.push(`Nhãn "${ei.label}" đè lên nhãn "${ej.label}".`);
          }
        }
      }
      // Path piercing node
      for (const n of layout.nodes) {
        if (n.instanceId === ei.fromInstanceId || n.instanceId === ei.toInstanceId) continue;
        const nBox: Box = { x: n.x, y: n.y, w: n.width, h: n.height };
        for (let k = 0; k < ei.points.length - 1; k++) {
          if (segHitsBox(ei.points[k], ei.points[k + 1], nBox)) {
            warnings.push(`Đường nối "${ei.fromNode.title} -> ${ei.toNode.title}" xuyên qua node "${n.title}".`);
            break;
          }
        }
      }
    }

    // 2. Edge crossings & collinear overlaps
    const EPS = 0.5;
    for (let i = 0; i < layout.edges.length; i++) {
      const ea = layout.edges[i];
      for (let j = i + 1; j < layout.edges.length; j++) {
        const eb = layout.edges[j];
        let hit = false;
        for (let p = 0; p < ea.points.length - 1 && !hit; p++) {
          const a = ea.points[p];
          const b = ea.points[p + 1];
          for (let q = 0; q < eb.points.length - 1 && !hit; q++) {
            const c = eb.points[q];
            const d = eb.points[q + 1];
            const o1 = orient(a.x, a.y, b.x, b.y, c.x, c.y);
            const o2 = orient(a.x, a.y, b.x, b.y, d.x, d.y);
            const o3 = orient(c.x, c.y, d.x, d.y, a.x, a.y);
            const o4 = orient(c.x, c.y, d.x, d.y, b.x, b.y);
            if (o1 * o2 < 0 && o3 * o4 < 0) {
              warnings.push(
                `Hai luồng cắt chéo nhau: "${ea.fromNode.title} -> ${ea.toNode.title}" (${ea.label || 'không nhãn'}) cắt "${eb.fromNode.title} -> ${eb.toNode.title}" (${eb.label || 'không nhãn'}).`
              );
              hit = true;
            } else {
              const abH = Math.abs(a.y - b.y) <= EPS;
              const cdH = Math.abs(c.y - d.y) <= EPS;
              const abV = Math.abs(a.x - b.x) <= EPS;
              const cdV = Math.abs(c.x - d.x) <= EPS;
              const overlapH =
                abH && cdH && Math.abs(a.y - c.y) <= EPS &&
                Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) - Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) >= 8;
              const overlapV =
                abV && cdV && Math.abs(a.x - c.x) <= EPS &&
                Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) - Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) >= 8;
              if (overlapH || overlapV) {
                warnings.push(
                  `Hai luồng chạy đè lên nhau: "${ea.fromNode.title} -> ${ea.toNode.title}" và "${eb.fromNode.title} -> ${eb.toNode.title}".`
                );
                hit = true;
              }
            }
          }
        }
      }
    }

    // 3. Topology checks per frame
    const nodeLayoutById = new Map<string, LayoutNode>(layout.nodes.map((n) => [n.instanceId, n]));
    const frameNodeCols = new Map<string, number>();
    const frameMaxCol = new Map<string, number>();
    for (const frame of schema.frames || []) {
      const fNodes = layout.nodes.filter((n) => n.frameId === frame.frame_id);
      const uniqueXs = Array.from(new Set(fNodes.map((n) => Math.round(n.x)))).sort((a, b) => a - b);
      fNodes.forEach((n) => {
        const col = Math.max(0, uniqueXs.indexOf(Math.round(n.x)));
        frameNodeCols.set(n.instanceId, col);
        frameMaxCol.set(n.frameId, Math.max(frameMaxCol.get(n.frameId) ?? 0, col));
      });
    }

    const edgeSet = new Set(
      schema.frames.flatMap((f) => (f.edges_config || []).map((e) => `${e.from_instance}>${e.to_instance}`))
    );

    let hasMultiColFrame = false;
    for (const frame of schema.frames || []) {
      const maxCol = frameMaxCol.get(frame.frame_id) ?? 0;
      if (maxCol > 0 || (frame.nodes?.length ?? 0) >= 3) hasMultiColFrame = true;

      for (const n of frame.nodes || []) {
        if ((n.title || '').length > 35) {
          warnings.push(`Tiêu đề node "${n.title}" dài ${n.title.length} ký tự (nên <= 35 ký tự).`);
        }
      }

      for (const e of frame.edges_config || []) {
        const fromL = nodeLayoutById.get(e.from_instance);
        const toL = nodeLayoutById.get(e.to_instance);
        if (!fromL || !toL) continue;
        const fromCol = frameNodeCols.get(e.from_instance) ?? 0;
        const toCol = frameNodeCols.get(e.to_instance) ?? 0;

        if (fromL.frameId !== toL.frameId && maxCol > 0 && fromCol < maxCol) {
          warnings.push(
            `Frame "${frame.title}": Node xuất luồng "${fromL.title}" nằm ở cột ${fromCol} trong khi frame còn cột ${maxCol}. Hãy đặt node nối sang frame tiếp theo ở cột ngoài cùng bên phải (column: ${maxCol}) để tránh cắt dây.`
          );
        }

        const isBidirectional = edgeSet.has(`${e.to_instance}>${e.from_instance}`);
        if (fromL.frameId === toL.frameId && fromCol > toCol && !isBidirectional && e.flow_type !== 'dashed') {
          warnings.push(
            `Frame "${frame.title}": Luồng "${fromL.title} -> ${toL.title}" đi lùi cột (${fromCol} -> ${toCol}). Hãy bố trí thuận từ trái sang phải.`
          );
        }
        if (fromL.frameId === toL.frameId && fromCol > toCol && !isBidirectional && e.flow_type === 'dashed') {
          // Check if there is a forward edge exiting from toCol to another frame — classic triangle conflict
          const targetExitsFrame = (frame.edges_config || []).some((other) => {
            if (other.from_instance !== e.to_instance) return false;
            const otherTo = nodeLayoutById.get(other.to_instance);
            return otherTo && otherTo.frameId !== frame.frame_id;
          });
          if (targetExitsFrame) {
            warnings.push(
              `Frame "${frame.title}": Luồng "${fromL.title} -> ${toL.title}" đi lùi từ cột ${fromCol} về cột ${toCol} (nơi đang xuất ra frame tiếp theo), dễ gây tam giác cắt dây. Hãy đặt bước xử lý ở cột ${toCol} và cổng duyệt cuối ở cột ${fromCol}.`
            );
          }
        }
      }
    }

    const spacing = schema.settings?.horizontal_spacing ?? CANVAS_DEFAULTS.DEFAULT_HORIZONTAL_SPACING;
    if (hasMultiColFrame && spacing < 80) {
      warnings.push(
        `Khoảng cách ngang horizontalSpacing=${spacing}px khá hẹp cho sơ đồ có frame nhiều cột/nhánh rẽ; khuyến nghị >= 100px.`
      );
    }

    return { warnings, errors };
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
