import {
  DiagramSection,
  EdgeConfig,
  NodeInstance,
  NodeKind,
  NodeTemplate,
  Role,
} from '../types/schema';
import { resolveDiagramLegend } from './LegendService';
import { CANVAS_DEFAULTS } from '../utils/constants';
import { NODE_KIND_META } from '../utils/nodeKind';
import type {
  LayoutDiagramHeader,
  LayoutDiagramLegend,
  LayoutEdge,
  LayoutFrameOverlay,
  LayoutNode,
  LayoutSwimlane,
} from './LayoutEngine';

export interface AIODiagramLayoutOutput {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  swimlane: LayoutSwimlane;
  frames: LayoutFrameOverlay[];
  diagramHeader: LayoutDiagramHeader;
  diagramLegend: LayoutDiagramLegend;
  contentRightX: number;
  nextDiagramTopY: number;
}

/**
 * Dedicated deterministic layout engine for AIO (All-In-One) diagrams.
 *
 * Rules for AIO mode:
 * - Always renders exactly 1 unified lane ("All In One").
 * - All node kinds (standard, storage, mediator) live inside this single lane.
 * - Nodes keep their group colors (from role/group templates) for visual distinction.
 * - Frames wrap sequential segments of nodes left-to-right.
 * - Edges form strictly 1 straight sequential horizontal path from left to right.
 */
export class AIOLayoutEngine {
  public static calculateDiagram(params: {
    diag: DiagramSection;
    activeDiagramId: string;
    currentDiagramTopY: number;
    nodeGapX: number;
    computeNodeHeight: (
      nodeInst: NodeInstance,
      resolvedTitle: string,
      nodeWidth: number,
      hasCornerIcon?: boolean
    ) => number;
    computeNodeWidth: (nodeInst: NodeInstance) => number;
  }): AIODiagramLayoutOutput {
    const {
      diag,
      activeDiagramId,
      currentDiagramTopY,
      nodeGapX,
      computeNodeHeight,
      computeNodeWidth,
    } = params;

    const defaultNodeWidth = CANVAS_DEFAULTS.NODE_WIDTH;
    const laneHeaderWidth = 180;
    const frameGap = 72;
    const startX = laneHeaderWidth + 24;

    const diagRoles = diag.roles || [];
    const diagTemplates = diag.node_palette || [];
    const templateMap = new Map<string, NodeTemplate>(
      diagTemplates.map((t) => [t.base_id, t])
    );
    const roleMap = new Map<string, Role>(diagRoles.map((r) => [r.id, r]));

    const sortedFrames = [...(diag.frames || [])].sort((a, b) => a.order - b.order);
    const standaloneNodes = diag.nodes || [];

    const resolveKind = (n: NodeInstance, tpl?: NodeTemplate): NodeKind =>
      tpl ? tpl.node_kind || 'standard' : n.node_kind || 'standard';

    const resolveGroupAndColor = (
      n: NodeInstance,
      tpl?: NodeTemplate
    ): { roleId: string; color: string } => {
      const kind = resolveKind(n, tpl);
      const isSpecial = kind !== 'standard';
      const candidateRoleId = tpl?.role_id || n.assigned_role_id || diagRoles[0]?.id || 'aio_group';
      const group = roleMap.get(candidateRoleId);
      const color = isSpecial
        ? NODE_KIND_META[kind as 'storage' | 'mediator'].color
        : group?.color || tpl?.color || '#3B82F6';
      return { roleId: candidateRoleId, color };
    };

    const getHeightForNode = (nodeInst: NodeInstance): number => {
      const tpl = templateMap.get(nodeInst.base_id);
      const kind = resolveKind(nodeInst, tpl);
      const isSpecial = kind !== 'standard';
      const cornerSym = tpl?.corner_symbol || 'none';
      const hasCornerIcon = isSpecial || cornerSym !== 'none';
      const resolvedTitle = tpl?.title || nodeInst.title;
      const nodeWidth = computeNodeWidth(nodeInst);
      return computeNodeHeight(nodeInst, resolvedTitle, nodeWidth, hasCornerIcon);
    };

    const totalNodesInDiag =
      standaloneNodes.length + sortedFrames.reduce((sum, f) => sum + f.nodes.length, 0);

    // 1. Diagram Header
    const headerY = currentDiagramTopY;
    const headerHeight = 36;
    const diagramHeader: LayoutDiagramHeader = {
      id: diag.id,
      title: diag.title || `AIO Diagram ${diag.order}`,
      order: diag.order,
      x: 10,
      y: headerY,
      width: 0, // updated at the end by LayoutEngine
      height: headerHeight,
      frameCount: sortedFrames.length,
      nodeCount: totalNodesInDiag,
      isActive: diag.id === activeDiagramId,
      diagramMode: 'aio',
    };

    const laneY = headerY + headerHeight + 16;

    // 2. Single Unified AIO Lane Height (adapts to tallest node across all groups/frames)
    let maxNodeH = CANVAS_DEFAULTS.NODE_HEIGHT;
    standaloneNodes.forEach((n) => {
      const h = getHeightForNode(n);
      if (h > maxNodeH) maxNodeH = h;
    });
    sortedFrames.forEach((frame) => {
      frame.nodes.forEach((n) => {
        const h = getHeightForNode(n);
        if (h > maxNodeH) maxNodeH = h;
      });
    });

    let laneHeight = Math.max(CANVAS_DEFAULTS.LANE_MIN_HEIGHT + 20, maxNodeH + 64);
    if (diag.aio_lane_height !== undefined && diag.aio_lane_height > 0) {
      laneHeight = Math.max(laneHeight, diag.aio_lane_height);
    }

    const laneCenterY = laneY + laneHeight / 2;

    const swimlane: LayoutSwimlane = {
      id: `${diag.id}_aio_lane`,
      diagramId: diag.id,
      roleId: '__aio__',
      roleName: diag.aio_lane_title || 'All In One',
      color: '#6366F1',
      y: laneY,
      height: laneHeight,
      width: 0,
      isSingleAioLane: true,
    };

    // 3. Position Standalone Nodes and Frames strictly sequentially Left -> Right
    const diagNodes: LayoutNode[] = [];
    const frames: LayoutFrameOverlay[] = [];

    let currentFrameX = startX;
    let maxStandaloneRightX = startX;

    if (standaloneNodes.length > 0) {
      let cursorX = startX;
      standaloneNodes.forEach((nodeInst) => {
        const tpl = templateMap.get(nodeInst.base_id);
        const nodeKind = resolveKind(nodeInst, tpl);
        const { roleId, color } = resolveGroupAndColor(nodeInst, tpl);
        const nodeWidth = computeNodeWidth(nodeInst);
        const nodeHeight = getHeightForNode(nodeInst);

        const nodeX = nodeInst.custom_x !== undefined ? nodeInst.custom_x : cursorX;
        const nodeY = Math.round(laneCenterY - nodeHeight / 2);

        diagNodes.push({
          instanceId: nodeInst.instance_id,
          baseId: nodeInst.base_id,
          frameId: '',
          frameTitle: '',
          diagramId: diag.id,
          roleId,
          title: tpl?.title || nodeInst.title,
          customLabel: nodeInst.custom_label,
          cornerSymbol: tpl?.corner_symbol || 'none',
          nodeKind,
          color,
          x: nodeX,
          y: nodeY,
          width: nodeWidth,
          height: nodeHeight,
          laneY,
          laneHeight,
          listings: nodeInst.listings,
        });

        cursorX = Math.max(cursorX, nodeX) + nodeWidth + nodeGapX;
        if (nodeX + nodeWidth > maxStandaloneRightX) {
          maxStandaloneRightX = nodeX + nodeWidth;
        }
      });

      const hasUnpositionedStandalone = standaloneNodes.some((n) => n.custom_x === undefined);
      if (hasUnpositionedStandalone) {
        currentFrameX = maxStandaloneRightX + frameGap;
      }
    }

    let maxFrameRightX = currentFrameX;

    sortedFrames.forEach((frame) => {
      const frameStartX = frame.custom_x !== undefined ? frame.custom_x : currentFrameX;
      let frameContentWidth = 0;

      if (frame.nodes.length === 0) {
        frameContentWidth = defaultNodeWidth + 30;
        currentFrameX = Math.max(currentFrameX, frameStartX + frameContentWidth + frameGap);
      } else {
        let cursorX = frameStartX;
        let maxNodeRightX = frameStartX;

        frame.nodes.forEach((nodeInst) => {
          const tpl = templateMap.get(nodeInst.base_id);
          const nodeKind = resolveKind(nodeInst, tpl);
          const { roleId, color } = resolveGroupAndColor(nodeInst, tpl);
          const nodeWidth = computeNodeWidth(nodeInst);
          const nodeHeight = getHeightForNode(nodeInst);

          const nodeX = nodeInst.custom_x !== undefined ? nodeInst.custom_x : cursorX;
          const nodeY = Math.round(laneCenterY - nodeHeight / 2);

          diagNodes.push({
            instanceId: nodeInst.instance_id,
            baseId: nodeInst.base_id,
            frameId: frame.frame_id,
            frameTitle: frame.title,
            diagramId: diag.id,
            roleId,
            title: tpl?.title || nodeInst.title,
            customLabel: nodeInst.custom_label,
            cornerSymbol: tpl?.corner_symbol || 'none',
            nodeKind,
            color,
            x: nodeX,
            y: nodeY,
            width: nodeWidth,
            height: nodeHeight,
            laneY,
            laneHeight,
            listings: nodeInst.listings,
          });

          cursorX = nodeX + nodeWidth + nodeGapX;
          if (nodeX + nodeWidth > maxNodeRightX) {
            maxNodeRightX = nodeX + nodeWidth;
          }
        });

        const naturalWidth = Math.max(defaultNodeWidth, maxNodeRightX - frameStartX);
        frameContentWidth = frame.custom_width
          ? Math.max(frame.custom_width, naturalWidth)
          : naturalWidth;
        currentFrameX = Math.max(currentFrameX, frameStartX + frameContentWidth + frameGap);
      }

      const calculatedFrameWidth = frame.custom_width
        ? Math.max(120, frame.custom_width)
        : frameContentWidth + 40;

      frames.push({
        diagramId: diag.id,
        frameId: frame.frame_id,
        title: frame.title,
        order: frame.order,
        x: frameStartX - 20,
        y: laneY - 14,
        width: calculatedFrameWidth,
        height: laneHeight + 24,
      });

      if (frameStartX + calculatedFrameWidth > maxFrameRightX) {
        maxFrameRightX = frameStartX + calculatedFrameWidth;
      }
    });

    const contentRightX = Math.max(maxStandaloneRightX, maxFrameRightX);

    // 4. Build Strictly Single Sequential Straight Horizontal Path (Left -> Right)
    const edgeMetaMap = new Map<string, EdgeConfig>();
    (diag.edges_config || []).forEach((e) => {
      edgeMetaMap.set(`${e.from_instance}>${e.to_instance}`, e);
    });
    sortedFrames.forEach((f) => {
      (f.edges_config || []).forEach((e) => {
        const key = `${e.from_instance}>${e.to_instance}`;
        if (!edgeMetaMap.has(key)) {
          edgeMetaMap.set(key, e);
        }
      });
    });

    const orderedLeftToRight = [...diagNodes].sort((a, b) => a.x - b.x);
    const edges: LayoutEdge[] = [];
    const straightY = Math.round(laneCenterY);

    for (let i = 0; i < orderedLeftToRight.length - 1; i++) {
      const fromNode = orderedLeftToRight[i];
      const toNode = orderedLeftToRight[i + 1];

      const startPt = { x: Math.round(fromNode.x + fromNode.width), y: straightY };
      const endPt = { x: Math.round(toNode.x), y: straightY };

      const routeKey = `${fromNode.instanceId}>${toNode.instanceId}`;
      const meta = edgeMetaMap.get(routeKey);

      const isMacro =
        Boolean(fromNode.frameId) &&
        Boolean(toNode.frameId) &&
        fromNode.frameId !== toNode.frameId;

      const defaultLabelX = Math.round((startPt.x + endPt.x) / 2);
      const defaultLabelY = straightY;
      const hasCustomLabelPos = meta?.label_x !== undefined && meta?.label_y !== undefined;

      edges.push({
        id: meta?.edge_id || `aio_seq_${i}_${fromNode.instanceId}_${toNode.instanceId}`,
        fromInstanceId: fromNode.instanceId,
        toInstanceId: toNode.instanceId,
        frameId: fromNode.frameId || undefined,
        diagramId: diag.id,
        routeKey,
        pathD: `M ${startPt.x} ${startPt.y} L ${endPt.x} ${endPt.y}`,
        points: [startPt, endPt],
        isManualRoute: false,
        labelX: hasCustomLabelPos ? meta!.label_x! : defaultLabelX,
        labelY: hasCustomLabelPos ? meta!.label_y! : defaultLabelY,
        labelCustom: hasCustomLabelPos,
        label: meta?.message_label || undefined,
        flowType: meta?.flow_type || 'solid',
        color: meta?.color,
        isMacro,
        sourceAnchor: { side: 'right', ratio: 0.5 },
        targetAnchor: { side: 'left', ratio: 0.5 },
      });
    }

    // 5. Per-diagram Bottom-Left Legend Strip (compatible with v8 LegendService)
    const resolvedLegend = resolveDiagramLegend(diag);
    const diagramLegend: LayoutDiagramLegend = {
      diagramId: diag.id,
      diagramTitle: diag.title || `AIO Diagram ${diag.order}`,
      x: 10,
      y: laneY + laneHeight + 12,
      width: 0, // updated by LayoutEngine
      height: 32,
      enabled: resolvedLegend.enabled,
      visibleItems: resolvedLegend.visibleItems,
      allItems: resolvedLegend.allItems,
      hasNewDetected: resolvedLegend.hasNewDetected,
    };

    const nextDiagramTopY = laneY + laneHeight + 84;

    return {
      nodes: diagNodes,
      edges,
      swimlane,
      frames,
      diagramHeader,
      diagramLegend,
      contentRightX,
      nextDiagramTopY,
    };
  }
}
