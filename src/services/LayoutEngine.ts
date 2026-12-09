import {
  ProjectSchema,
  Role,
  NodeTemplate,
  FlowType,
  CornerSymbol,
  NodeKind,
  NodeListingItem,
  NodeBorderAnchor,
  DiagramSection,
  NodeInstance,
  EdgeConfig,
  LegendItem,
  DiagramMode,
} from '../types/schema';
import { resolveDiagramLegend } from './LegendService';
import { AIOLayoutEngine } from './AIOLayoutEngine';
import { CANVAS_DEFAULTS } from '../utils/constants';
import { NODE_KIND_META } from '../utils/nodeKind';
import {
  Point,
  pointsToPath,
  routeEdges,
  RouteRequest,
  anchorToPoint,
  pointToBorderAnchor,
  pointToBorderSide,
  getNodeSidePort,
  getNodePortForEdge,
  buildOrthogonalConnector,
  buildManualPoints,
  extractWaypoints,
} from './EdgeRouter';
import { wrapTextToLines, labelPillSize } from './textMetrics';

export type { Point } from './EdgeRouter';
export {
  anchorToPoint,
  pointToBorderAnchor,
  pointToBorderSide,
  getNodeSidePort,
  getNodePortForEdge,
  buildOrthogonalConnector,
  buildManualPoints,
  extractWaypoints,
};

// ---------------------------------------------------------------------------
// Layout tuning (see DESIGN_SYSTEM.md — spacing grid is a multiple of 8).
// ---------------------------------------------------------------------------
/** Font sizes used for node text wrap estimation (px). */
const NODE_TITLE_FONT = 12;
const NODE_LABEL_FONT = 11;
/** Total horizontal padding inside a node card (content width = width - this). */
const NODE_H_PADDING = 16;
/** Vertical gap between two adjacent swimlanes so bidirectional arrows have room (spec A: 110-120px). */
const SWIMLANE_GAP = 112;
/** Stage frame padding (spec B: 20-24px) + title badge height reserved above the top node. */
const FRAME_PADDING_X = 20;
const FRAME_PADDING_TOP = 20;
const FRAME_PADDING_BOTTOM = 24;
const FRAME_BADGE_HEIGHT = 24;
/** Minimum horizontal offset separating the two axes of a bidirectional edge pair. */
const BIDIRECTIONAL_MIN_AXIS_OFFSET = 48;

export interface LayoutDiagramHeader {
  id: string;
  title: string;
  order: number;
  x: number;
  y: number;
  width: number;
  height: number;
  frameCount: number;
  nodeCount: number;
  isActive: boolean;
  diagramMode?: DiagramMode;
}

export interface LayoutNode {
  instanceId: string;
  baseId: string;
  frameId: string;
  frameTitle: string;
  diagramId?: string;
  roleId: string;
  title: string;
  customLabel: string | null;
  cornerSymbol: CornerSymbol;
  nodeKind: NodeKind;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  laneY: number;
  laneHeight: number;
  /** Expandable list of items (skills, AI models, agents, connectors, tools) */
  listings?: NodeListingItem[];
}

export interface LayoutEdge {
  id: string;
  fromInstanceId: string;
  toInstanceId: string;
  frameId?: string;
  diagramId?: string;
  /** Key used to persist a manual route for this edge: `${from}>${to}`. */
  routeKey: string;
  pathD: string;
  /** Orthogonal polyline the path is drawn from (first/last point are the node ports). */
  points: Point[];
  isManualRoute: boolean;
  labelX: number;
  labelY: number;
  labelCustom?: boolean;
  label?: string;
  flowType: FlowType;
  color?: string;
  isMacro: boolean;
  sourceAnchor?: NodeBorderAnchor;
  targetAnchor?: NodeBorderAnchor;
}

export interface LayoutSwimlane {
  id?: string;
  diagramId?: string;
  roleId: string;
  roleName: string;
  color: string;
  y: number;
  height: number;
  width: number;
  isEmptyPlaceholder?: boolean;
  isSingleAioLane?: boolean;
}

export interface LayoutFrameOverlay {
  diagramId?: string;
  frameId: string;
  title: string;
  order: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutDiagramLegend {
  diagramId: string;
  diagramTitle: string;
  x: number;
  y: number;
  width: number;
  height: number;
  enabled: boolean;
  visibleItems: LegendItem[];
  allItems: LegendItem[];
  hasNewDetected: boolean;
}

export interface LayoutResult {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  swimlanes: LayoutSwimlane[];
  frames: LayoutFrameOverlay[];
  diagramHeaders: LayoutDiagramHeader[];
  diagramLegends: LayoutDiagramLegend[];
  canvasWidth: number;
  canvasHeight: number;
}

interface RawEdgeSpec {
  id: string;
  fromInstanceId: string;
  toInstanceId: string;
  frameId?: string;
  label?: string;
  flowType: FlowType;
  color?: string;
  curvatureOffset?: number;
  isMacro: boolean;
  sourceAnchor?: NodeBorderAnchor;
  targetAnchor?: NodeBorderAnchor;
  labelX?: number;
  labelY?: number;
}

function getDiagramList(schema: ProjectSchema): DiagramSection[] {
  if (schema.diagrams && schema.diagrams.length > 0) {
    const activeId = schema.active_diagram_id || schema.diagrams[0].id;
    return schema.diagrams.map((diag) => {
      if (diag.id === activeId) {
        return {
          ...diag,
          ...(schema.diagram_mode ? { diagram_mode: schema.diagram_mode } : {}),
          ...(schema.aio_lane_title !== undefined ? { aio_lane_title: schema.aio_lane_title } : {}),
          ...(schema.aio_lane_height !== undefined ? { aio_lane_height: schema.aio_lane_height } : {}),
          roles: schema.roles || [],
          node_palette: schema.node_palette || [],
          frames: schema.frames || [],
          nodes: schema.nodes || diag.nodes || [],
          edges_config: schema.edges_config || diag.edges_config || [],
          edge_routes: schema.edge_routes || diag.edge_routes || {},
          legend: schema.legend ?? diag.legend,
        };
      }
      return {
        ...diag,
        roles: diag.roles || [],
        node_palette: diag.node_palette || [],
        frames: diag.frames || [],
        nodes: diag.nodes || [],
        edges_config: diag.edges_config || [],
        edge_routes: diag.edge_routes || {},
        legend: diag.legend,
      };
    });
  }
  return [
    {
      id: schema.active_diagram_id || 'diag_1',
      title: schema.metadata?.project_name || 'Diagram 1',
      order: 1,
      diagram_mode: schema.diagram_mode,
      aio_lane_title: schema.aio_lane_title,
      aio_lane_height: schema.aio_lane_height,
      roles: schema.roles || [],
      node_palette: schema.node_palette || [],
      frames: schema.frames || [],
      nodes: schema.nodes || [],
      edges_config: schema.edges_config || [],
      edge_routes: schema.edge_routes,
      legend: schema.legend,
    },
  ];
}

export class LayoutEngine {
  public static calculate(schema: ProjectSchema, expandedListings: Set<string> = new Set()): LayoutResult {
    const defaultNodeWidth = CANVAS_DEFAULTS.NODE_WIDTH;
    const laneHeaderWidth = 180;
    // Stage gap must clear the frame's own 20px padding on both sides plus the
    // label pills that straddle stage boundaries (spec A/B): with 36px the stage
    // frames overlapped and inter-stage message pills collided.
    const frameGap = 112;
    const nodeGapX = schema.settings.horizontal_spacing !== undefined ? schema.settings.horizontal_spacing : 40;
    const startX = laneHeaderWidth + 24;

    // Dynamic node height helper — wraps text by card width, not by character count.
    const computeNodeHeight = (
      nodeInst: typeof schema.frames[0]['nodes'][0],
      resolvedTitle: string,
      nodeWidth: number,
      hasCornerIcon = true
    ): number => {
      const customLabel = nodeInst.custom_label || '';
      const hasListings = Boolean(nodeInst.listings && nodeInst.listings.length > 0);
      const rightControlsW = (hasCornerIcon ? 22 : 0) + (hasListings ? 20 : 0);
      const titleContentWidth = Math.max(40, nodeWidth - NODE_H_PADDING - rightControlsW);
      const labelContentWidth = Math.max(40, nodeWidth - NODE_H_PADDING);

      // Bold title and Vietnamese diacritics render slightly wider than base 12px/11px
      const titleLines = wrapTextToLines(resolvedTitle, titleContentWidth, NODE_TITLE_FONT * 1.12);
      const labelLines = customLabel
        ? wrapTextToLines(customLabel, labelContentWidth, NODE_LABEL_FONT * 1.12)
        : [];

      const PAD_V = 14;
      const TITLE_LINE_HEIGHT = 17;
      const LABEL_LINE_HEIGHT = 16;
      const BLOCK_GAP = 6;

      const titleBlock = Math.max(1, Math.min(2, titleLines.length)) * TITLE_LINE_HEIGHT;
      // Without a note the renderer still reserves one hint line.
      const labelBlock = labelLines.length > 0 ? BLOCK_GAP + labelLines.length * LABEL_LINE_HEIGHT : 16;

      let height = PAD_V + titleBlock + labelBlock;

      if (hasListings) {
        if (expandedListings.has(nodeInst.instance_id)) {
          height += nodeInst.listings!.length * 20 + 14;
        } else {
          // Collapsed "N items" badge rendered at bottom of card
          height += 16;
        }
      }
      if (nodeInst.custom_height !== undefined && nodeInst.custom_height > 0) {
        return Math.max(height, nodeInst.custom_height);
      }
      return Math.max(height, CANVAS_DEFAULTS.NODE_HEIGHT);
    };

    // Node width helper
    const computeNodeWidth = (nodeInst: typeof schema.frames[0]['nodes'][0]): number => {
      if (nodeInst.custom_width !== undefined && nodeInst.custom_width > 0) {
        return nodeInst.custom_width;
      }
      return defaultNodeWidth;
    };

    const diagrams = getDiagramList(schema).sort((a, b) => a.order - b.order);
    const activeDiagramId = schema.active_diagram_id || diagrams[0].id;

    const layoutNodes: LayoutNode[] = [];
    const layoutEdges: LayoutEdge[] = [];
    const swimlanes: LayoutSwimlane[] = [];
    const frameOverlays: LayoutFrameOverlay[] = [];
    const diagramHeaders: LayoutDiagramHeader[] = [];
    const diagramLegends: LayoutDiagramLegend[] = [];

    let currentDiagramTopY = 24;
    let maxContentWidthAcrossAll = 1100;

    diagrams.forEach((diag) => {
      if ((diag.diagram_mode || 'default') === 'aio') {
        const aioOut = AIOLayoutEngine.calculateDiagram({
          diag,
          activeDiagramId,
          currentDiagramTopY,
          nodeGapX,
          computeNodeHeight,
          computeNodeWidth,
        });
        diagramHeaders.push(aioOut.diagramHeader);
        swimlanes.push(aioOut.swimlane);
        frameOverlays.push(...aioOut.frames);
        layoutNodes.push(...aioOut.nodes);
        layoutEdges.push(...aioOut.edges);
        diagramLegends.push(aioOut.diagramLegend);
        if (aioOut.contentRightX > maxContentWidthAcrossAll) {
          maxContentWidthAcrossAll = aioOut.contentRightX;
        }
        currentDiagramTopY = aioOut.nextDiagramTopY;
        return;
      }

      const diagRoles = diag.roles || [];
      const diagTemplates = diag.node_palette || [];
      const templateMap = new Map<string, NodeTemplate>(
        diagTemplates.map((t) => [t.base_id, t])
      );
      const roleMap = new Map<string, Role>(diagRoles.map((r) => [r.id, r]));
      const fallbackRoleId = diagRoles[0]?.id ?? 'default_role';

      const resolveKind = (n: typeof schema.frames[0]['nodes'][0], tpl?: NodeTemplate): NodeKind =>
        tpl ? tpl.node_kind || 'standard' : n.node_kind || 'standard';

      const resolveRoleId = (n: typeof schema.frames[0]['nodes'][0], tpl?: NodeTemplate): string => {
        const kind = resolveKind(n, tpl);
        const candidate =
          kind === 'standard'
            ? tpl?.role_id || n.assigned_role_id
            : n.assigned_role_id || tpl?.role_id;
        return candidate && roleMap.has(candidate) ? candidate : fallbackRoleId;
      };

      const totalNodesInDiag =
        (diag.nodes?.length || 0) + diag.frames.reduce((sum, f) => sum + f.nodes.length, 0);

      // 1. Diagram Header
      const headerY = currentDiagramTopY;
      const headerHeight = 36;
      diagramHeaders.push({
        id: diag.id,
        title: diag.title || `Sơ đồ ${diag.order}`,
        order: diag.order,
        x: 10,
        y: headerY,
        width: 0, // updated at the end
        height: headerHeight,
        frameCount: diag.frames.length,
        nodeCount: totalNodesInDiag,
        isActive: diag.id === activeDiagramId,
      });

      let currentLaneY = headerY + headerHeight + 16;
      const diagramSwimlanesStartY = currentLaneY;

      // 2. Dynamic Swimlane Heights for this Diagram
      const roleYMap = new Map<string, { y: number; height: number }>();
      if (diagRoles.length === 0) {
        // Visual placeholder swimlane so the diagram has spacious, clickable canvas area
        const emptyLaneHeight = 120;
        swimlanes.push({
          id: `${diag.id}_empty_lane`,
          diagramId: diag.id,
          roleId: '__empty__',
          roleName: 'Chưa có làn bơi (Swimlane)',
          color: '#94A3B8',
          y: currentLaneY,
          height: emptyLaneHeight,
          width: 0,
          isEmptyPlaceholder: true,
        });
        currentLaneY += emptyLaneHeight;
      } else {
        const roleMaxHeightMap = new Map<string, number>();
        diagRoles.forEach((r) => roleMaxHeightMap.set(r.id, CANVAS_DEFAULTS.NODE_HEIGHT));

        if (diag.nodes && diag.nodes.length > 0) {
          diag.nodes.forEach((n) => {
            const tpl = templateMap.get(n.base_id);
            const roleId = resolveRoleId(n, tpl);
            const h = computeNodeHeight(n, tpl?.title || n.title, computeNodeWidth(n));
            const curMax = roleMaxHeightMap.get(roleId) || CANVAS_DEFAULTS.NODE_HEIGHT;
            if (h > curMax) roleMaxHeightMap.set(roleId, h);
          });
        }

        diag.frames.forEach((frame) => {
          frame.nodes.forEach((n) => {
            const tpl = templateMap.get(n.base_id);
            const roleId = resolveRoleId(n, tpl);
            const h = computeNodeHeight(n, tpl?.title || n.title, computeNodeWidth(n));
            const curMax = roleMaxHeightMap.get(roleId) || CANVAS_DEFAULTS.NODE_HEIGHT;
            if (h > curMax) roleMaxHeightMap.set(roleId, h);
          });
        });

        diagRoles.forEach((role, rIdx) => {
          const maxNodeH = roleMaxHeightMap.get(role.id) || CANVAS_DEFAULTS.NODE_HEIGHT;
          let laneHeight = Math.max(CANVAS_DEFAULTS.LANE_MIN_HEIGHT, maxNodeH + SWIMLANE_GAP);
          if (role.custom_height !== undefined && role.custom_height > 0) {
            laneHeight = Math.max(laneHeight, role.custom_height);
          }
          roleYMap.set(role.id, { y: currentLaneY, height: laneHeight });
          swimlanes.push({
            id: `${diag.id}_${role.id}_${rIdx}`,
            diagramId: diag.id,
            roleId: role.id,
            roleName: role.name,
            color: role.color,
            y: currentLaneY,
            height: laneHeight,
            width: 0,
          });
          currentLaneY += laneHeight;
        });
      }

      // 3. Position Frames and Nodes along X-axis
      let currentFrameX = startX;
      const nodePositionMap = new Map<string, LayoutNode>();

      // 3a. Position Standalone Nodes (Nodes not in any frame)
      let maxStandaloneRightX = startX;
      if (diag.nodes && diag.nodes.length > 0) {
        diag.nodes.forEach((nodeInst, nIdx) => {
          const tpl = templateMap.get(nodeInst.base_id);
          const nodeKind = resolveKind(nodeInst, tpl);
          const isSpecial = nodeKind !== 'standard';

          const roleId = resolveRoleId(nodeInst, tpl);
          const role = roleMap.get(roleId);
          const laneInfo = roleYMap.get(roleId) || { y: diagramSwimlanesStartY, height: 130 };

          const nodeWidth = computeNodeWidth(nodeInst);
          const nodeHeight = computeNodeHeight(nodeInst, tpl?.title || nodeInst.title, nodeWidth);

          const defaultX = startX + nIdx * (nodeWidth + nodeGapX);
          const nodeX = nodeInst.custom_x !== undefined ? nodeInst.custom_x : defaultX;

          let nodeY = laneInfo.y + (laneInfo.height - nodeHeight) / 2;
          if (!isSpecial && nodeInst.custom_y !== undefined) {
            const minY = laneInfo.y + 4;
            const maxY = laneInfo.y + laneInfo.height - nodeHeight - 4;
            if (nodeInst.custom_y >= minY && nodeInst.custom_y <= maxY) {
              nodeY = nodeInst.custom_y;
            }
          }

          const layoutNode: LayoutNode = {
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
            color: isSpecial ? NODE_KIND_META[nodeKind as 'storage' | 'mediator'].color : role?.color || '#3B82F6',
            x: nodeX,
            y: nodeY,
            width: nodeWidth,
            height: nodeHeight,
            laneY: laneInfo.y,
            laneHeight: laneInfo.height,
            listings: nodeInst.listings,
          };

          layoutNodes.push(layoutNode);
          nodePositionMap.set(nodeInst.instance_id, layoutNode);

          if (nodeX + nodeWidth > maxStandaloneRightX) {
            maxStandaloneRightX = nodeX + nodeWidth;
          }
        });
      }

      // If standalone nodes exist without custom_x, frame sequence starts after them
      const hasUnpositionedStandalone = (diag.nodes || []).some((n) => n.custom_x === undefined);
      if (hasUnpositionedStandalone && diag.nodes && diag.nodes.length > 0) {
        currentFrameX = maxStandaloneRightX + frameGap;
      }

      let maxFrameRightX = currentFrameX;

      const roleIndexMap = new Map<string, number>();
      (diag.roles || []).forEach((r, idx) => {
        roleIndexMap.set(r.id, idx);
        roleIndexMap.set(r.name.toLowerCase(), idx);
      });

      const computeFrameAutoColumns = (
        frameNodes: NodeInstance[],
        frameEdges: EdgeConfig[]
      ): Map<string, number> => {
        const nodeMap = new Map<string, { roleId: string; laneIndex: number; column?: number }>();
        frameNodes.forEach((n) => {
          const tpl = templateMap.get(n.base_id);
          const roleId = resolveRoleId(n, tpl);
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
      };

      diag.frames.forEach((frame) => {
        const frameStartX = frame.custom_x !== undefined ? frame.custom_x : currentFrameX;
        let frameContentWidth = 0;
        let frameMinX = Infinity;
        let frameMaxX = -Infinity;
        let frameMinY = Infinity;
        let frameMaxY = -Infinity;

        if (frame.nodes.length === 0) {
          frameContentWidth = defaultNodeWidth + 30;
          currentFrameX = Math.max(currentFrameX, frameStartX + frameContentWidth + frameGap);
        } else {
          let maxNodeRightX = frameStartX;
          const autoColMap = computeFrameAutoColumns(frame.nodes, frame.edges_config || []);

          frame.nodes.forEach((nodeInst, nIdx) => {
            const tpl = templateMap.get(nodeInst.base_id);
            const nodeKind = resolveKind(nodeInst, tpl);
            const isSpecial = nodeKind !== 'standard';

            const roleId = resolveRoleId(nodeInst, tpl);
            const role = roleMap.get(roleId);
            const laneInfo = roleYMap.get(roleId) || { y: diagramSwimlanesStartY, height: 130 };

            const nodeWidth = computeNodeWidth(nodeInst);
            const nodeHeight = computeNodeHeight(nodeInst, tpl?.title || nodeInst.title, nodeWidth);

            const col = nodeInst.column !== undefined ? nodeInst.column : (autoColMap.get(nodeInst.instance_id) ?? nIdx);
            const defaultX = frameStartX + col * (nodeWidth + nodeGapX);
            const nodeX = nodeInst.custom_x !== undefined ? nodeInst.custom_x : defaultX;

            let nodeY = laneInfo.y + (laneInfo.height - nodeHeight) / 2;
            if (!isSpecial && nodeInst.custom_y !== undefined) {
              const minY = laneInfo.y + 4;
              const maxY = laneInfo.y + laneInfo.height - nodeHeight - 4;
              if (nodeInst.custom_y >= minY && nodeInst.custom_y <= maxY) {
                nodeY = nodeInst.custom_y;
              }
            }

            const layoutNode: LayoutNode = {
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
              color: isSpecial ? NODE_KIND_META[nodeKind as 'storage' | 'mediator'].color : role?.color || '#3B82F6',
              x: nodeX,
              y: nodeY,
              width: nodeWidth,
              height: nodeHeight,
              laneY: laneInfo.y,
              laneHeight: laneInfo.height,
              listings: nodeInst.listings,
            };

            layoutNodes.push(layoutNode);
            nodePositionMap.set(nodeInst.instance_id, layoutNode);

            if (nodeX + nodeWidth > maxNodeRightX) {
              maxNodeRightX = nodeX + nodeWidth;
            }
            frameMinX = Math.min(frameMinX, nodeX);
            frameMaxX = Math.max(frameMaxX, nodeX + nodeWidth);
            frameMinY = Math.min(frameMinY, nodeY);
            frameMaxY = Math.max(frameMaxY, nodeY + nodeHeight);
          });

          const maxCol = Math.max(0, ...Array.from(autoColMap.values()));
          const naturalWidth = Math.max(
            (maxCol + 1) * defaultNodeWidth + maxCol * nodeGapX,
            maxNodeRightX - frameStartX
          );
          frameContentWidth = frame.custom_width ? Math.max(frame.custom_width, naturalWidth) : naturalWidth;
          currentFrameX = Math.max(currentFrameX, frameStartX + frameContentWidth + frameGap);
        }

        const calculatedFrameWidth = frame.custom_width ? Math.max(120, frame.custom_width) : frameContentWidth + 30;
        const hasNodes = frame.nodes.length > 0;
        const overlayX = hasNodes ? frameMinX - FRAME_PADDING_X : frameStartX - 15;
        const overlayY = hasNodes ? frameMinY - FRAME_BADGE_HEIGHT - FRAME_PADDING_TOP : diagramSwimlanesStartY - 14;
        const overlayW = hasNodes ? frameMaxX - frameMinX + FRAME_PADDING_X * 2 : calculatedFrameWidth;
        const overlayH = hasNodes
          ? frameMaxY - frameMinY + FRAME_BADGE_HEIGHT + FRAME_PADDING_TOP + FRAME_PADDING_BOTTOM
          : currentLaneY - diagramSwimlanesStartY + 24;
        frameOverlays.push({
          diagramId: diag.id,
          frameId: frame.frame_id,
          title: frame.title,
          order: frame.order,
          x: overlayX,
          y: overlayY,
          width: overlayW,
          height: overlayH,
        });

        if (frameStartX + calculatedFrameWidth > maxFrameRightX) {
          maxFrameRightX = frameStartX + calculatedFrameWidth;
        }
      });

      const diagramContentRightX = Math.max(maxStandaloneRightX, maxFrameRightX);
      if (diagramContentRightX > maxContentWidthAcrossAll) {
        maxContentWidthAcrossAll = diagramContentRightX;
      }

      // 4. Collect and Route Edges for this Diagram
      const rawEdges: RawEdgeSpec[] = [];

      // 4a. Diagram-level explicit edges (independent of frames)
      if (diag.edges_config && diag.edges_config.length > 0) {
        diag.edges_config.forEach((edgeConf, eIdx) => {
          rawEdges.push({
            id: edgeConf.edge_id || `edge_diag_${eIdx}`,
            fromInstanceId: edgeConf.from_instance,
            toInstanceId: edgeConf.to_instance,
            frameId: '',
            label: edgeConf.message_label,
            flowType: edgeConf.flow_type || 'solid',
            color: edgeConf.color,
            curvatureOffset: edgeConf.curvature_offset,
            isMacro: false,
            sourceAnchor: edgeConf.source_anchor,
            targetAnchor: edgeConf.target_anchor,
            labelX: edgeConf.label_x,
            labelY: edgeConf.label_y,
          });
        });
      } else {
        // Fallback: check if legacy frame-level edges exist
        let hasFrameEdges = false;
        diag.frames.forEach((frame) => {
          if (frame.edges_config && frame.edges_config.length > 0) {
            hasFrameEdges = true;
            frame.edges_config.forEach((edgeConf, eIdx) => {
              rawEdges.push({
                id: edgeConf.edge_id || `edge_${frame.frame_id}_${eIdx}`,
                fromInstanceId: edgeConf.from_instance,
                toInstanceId: edgeConf.to_instance,
                frameId: frame.frame_id,
                label: edgeConf.message_label,
                flowType: edgeConf.flow_type || 'solid',
                color: edgeConf.color,
                curvatureOffset: edgeConf.curvature_offset,
                isMacro: false,
                sourceAnchor: edgeConf.source_anchor,
                targetAnchor: edgeConf.target_anchor,
                labelX: edgeConf.label_x,
                labelY: edgeConf.label_y,
              });
            });
          }
        });

        // Only if NO explicit edges exist at all, generate auto sequential edges
        if (!hasFrameEdges) {
          if (diag.frames.length === 0 && diag.nodes && diag.nodes.length >= 2) {
            // Auto sequential edge connection when no frames and no custom edges defined
            for (let i = 0; i < diag.nodes.length - 1; i++) {
              rawEdges.push({
                id: `auto_standalone_${i}`,
                fromInstanceId: diag.nodes[i].instance_id,
                toInstanceId: diag.nodes[i + 1].instance_id,
                frameId: '',
                label: undefined,
                flowType: 'solid',
                isMacro: false,
              });
            }
          } else if (diag.frames.length > 0) {
            diag.frames.forEach((frame) => {
              if (frame.nodes.length < 2) return;
              for (let i = 0; i < frame.nodes.length - 1; i++) {
                rawEdges.push({
                  id: `auto_${frame.frame_id}_${i}`,
                  fromInstanceId: frame.nodes[i].instance_id,
                  toInstanceId: frame.nodes[i + 1].instance_id,
                  frameId: frame.frame_id,
                  label: undefined,
                  flowType: 'solid',
                  isMacro: false,
                });
              }
            });

            // Inter-Frame Macro-flow
            diag.frames.forEach((frame, idx) => {
              if (frame.nodes.length === 0) return;
              const lastNodeInCurrentFrame = frame.nodes[frame.nodes.length - 1];

              let targetFrame: typeof diag.frames[0] | undefined;
              if (frame.next_frame_target) {
                targetFrame = diag.frames.find((f) => f.frame_id === frame.next_frame_target);
              } else if (idx < diag.frames.length - 1) {
                targetFrame = diag.frames[idx + 1];
              }

              if (targetFrame && targetFrame.nodes.length > 0) {
                const firstNodeInTargetFrame = targetFrame.nodes[0];
                rawEdges.push({
                  id: `macro_${frame.frame_id}_to_${targetFrame.frame_id}`,
                  fromInstanceId: lastNodeInCurrentFrame.instance_id,
                  toInstanceId: firstNodeInTargetFrame.instance_id,
                  label: undefined,
                  flowType: 'solid',
                  isMacro: true,
                });
              }
            });
          }
        }
      }

      const seenRouteKeys = new Set<string>();
      const uniqueEdges = rawEdges.filter((e) => {
        const key = `${e.fromInstanceId}>${e.toInstanceId}`;
        if (e.fromInstanceId === e.toInstanceId || seenRouteKeys.has(key)) return false;
        if (!nodePositionMap.has(e.fromInstanceId) || !nodePositionMap.has(e.toInstanceId)) return false;
        seenRouteKeys.add(key);
        return true;
      });

      const diagRoutes =
        diag.edge_routes ||
        (diag.id === activeDiagramId ? schema.edge_routes : undefined) ||
        {};
      const requests: RouteRequest[] = uniqueEdges.map((e) => {
        const key = `${e.fromInstanceId}>${e.toInstanceId}`;
        const routeOverride = diagRoutes[key];
        return {
          key,
          fromId: e.fromInstanceId,
          toId: e.toInstanceId,
          labelWidth: e.label ? e.label.length * 7 + 16 : 0,
          waypoints: routeOverride?.waypoints,
          sourceAnchor: routeOverride?.sourceAnchor || e.sourceAnchor,
          targetAnchor: routeOverride?.targetAnchor || e.targetAnchor,
        };
      });

      const diagNodes = Array.from(nodePositionMap.values());
      const routed = routeEdges(
        diagNodes.map((n) => ({
          id: n.instanceId,
          x: n.x,
          y: n.y,
          width: n.width,
          height: n.height,
        })),
        requests,
        {
          minX: laneHeaderWidth + 10,
          minY: diagramSwimlanesStartY,
          width: Math.max(1200, diagramContentRightX + 120),
          height: currentLaneY - 4,
        }
      );

      // Bidirectional axis separation (spec A): when a pair A→B / B→A connects the
      // same two nodes, the two routes are split onto two offset axes so their paths
      // and label pills never collide. This runs after routing so it overrides any
      // overlapping straight-line result.
      const bidirectionalKeys = new Set<string>();
      {
        const pairMap = new Map<string, string[]>(); // unordered key -> route keys
        for (const e of uniqueEdges) {
          const key = `${e.fromInstanceId}>${e.toInstanceId}`;
          if (!routed.has(key)) continue;
          const [a, b] = [e.fromInstanceId, e.toInstanceId].slice().sort();
          const pairKey = `${a}|${b}`;
          if (!pairMap.has(pairKey)) pairMap.set(pairKey, []);
          pairMap.get(pairKey)!.push(key);
        }

        for (const keys of pairMap.values()) {
          if (keys.length !== 2) continue;
          keys.forEach((k) => bidirectionalKeys.add(k));

          const specs = keys
            .map((k) => uniqueEdges.find((e) => `${e.fromInstanceId}>${e.toInstanceId}` === k))
            .filter((e): e is RawEdgeSpec => Boolean(e));

          const fwdLabelW = specs[0].label ? labelPillSize(specs[0].label).width : 0;
          const revLabelW = specs[1].label ? labelPillSize(specs[1].label).width : 0;
          // Keep both pills clear of each other and of the opposite axis, while
          // staying close to the node edge. (sum of the two pill widths) / 4
          // leaves >= 12px between pills; the spec's 48px floor is the minimum.
          const axisOffset = Math.max(
            BIDIRECTIONAL_MIN_AXIS_OFFSET,
            Math.ceil((fwdLabelW + revLabelW) / 4) + 8
          );

          const fromNode = nodePositionMap.get(specs[0].fromInstanceId)!;
          const toNode = nodePositionMap.get(specs[0].toInstanceId)!;
          const dx = toNode.x + toNode.width / 2 - (fromNode.x + fromNode.width / 2);
          const dy = toNode.y + toNode.height / 2 - (fromNode.y + fromNode.height / 2);

          const verticallyStacked = Math.abs(dx) <= 48 && Math.abs(dy) >= 40;
          const horizontallyAligned = Math.abs(dy) <= 40 && Math.abs(dx) >= 40;
          if (!verticallyStacked && !horizontallyAligned) continue;

          for (const spec of specs) {
            const key = `${spec.fromInstanceId}>${spec.toInstanceId}`;
            const route = routed.get(key);
            if (!route) continue;
            const from = nodePositionMap.get(spec.fromInstanceId)!;
            const to = nodePositionMap.get(spec.toInstanceId)!;

            if (verticallyStacked) {
              const top = from.y < to.y ? from : to;
              const bottom = from.y < to.y ? to : from;
              const midX = (top.x + top.width / 2 + bottom.x + bottom.width / 2) / 2;
              const topBottomY = top.y + top.height;
              const bottomTopY = bottom.y;
              const isDown = from.instanceId === top.instanceId;
              const axisX = Math.round(isDown ? midX - axisOffset : midX + axisOffset);
              const overlapLeft = Math.max(top.x, bottom.x);
              const overlapRight = Math.min(top.x + top.width, bottom.x + bottom.width);
              const portX = Math.max(overlapLeft + 16, Math.min(overlapRight - 16, axisX));
              const startY = isDown ? topBottomY : bottomTopY;
              const endY = isDown ? bottomTopY : topBottomY;

              if (Math.abs(portX - axisX) <= 1 || bottomTopY - topBottomY < 32) {
                route.points = [
                  { x: portX, y: startY },
                  { x: portX, y: endY },
                ];
              } else {
                const startStubY = isDown ? topBottomY + 14 : bottomTopY - 14;
                const endStubY = isDown ? bottomTopY - 14 : topBottomY + 14;
                route.points = [
                  { x: portX, y: startY },
                  { x: portX, y: startStubY },
                  { x: axisX, y: startStubY },
                  { x: axisX, y: endStubY },
                  { x: portX, y: endStubY },
                  { x: portX, y: endY },
                ];
              }
              route.labelX = axisX;
              route.labelY = Math.round((topBottomY + bottomTopY) / 2);
              route.isManual = false;
            } else {
              const leftNode = from.x < to.x ? from : to;
              const rightNode = from.x < to.x ? to : from;
              const midY = Math.round((leftNode.y + leftNode.height / 2 + (rightNode.y + rightNode.height / 2)) / 2);
              const leftRightX = leftNode.x + leftNode.width;
              const rightLeftX = rightNode.x;
              const isForward = from.instanceId === leftNode.instanceId;
              const axisY = Math.round(isForward ? midY - axisOffset : midY + axisOffset);
              const overlapTop = Math.max(leftNode.y, rightNode.y);
              const overlapBottom = Math.min(leftNode.y + leftNode.height, rightNode.y + rightNode.height);
              const portY = Math.max(overlapTop + 12, Math.min(overlapBottom - 12, axisY));
              const startX = isForward ? leftRightX : rightLeftX;
              const endX = isForward ? rightLeftX : leftRightX;

              if (Math.abs(portY - axisY) <= 1 || rightLeftX - leftRightX < 32) {
                route.points = [
                  { x: startX, y: portY },
                  { x: endX, y: portY },
                ];
              } else {
                const startStubX = isForward ? leftRightX + 14 : rightLeftX - 14;
                const endStubX = isForward ? rightLeftX - 14 : leftRightX + 14;
                route.points = [
                  { x: startX, y: portY },
                  { x: startStubX, y: portY },
                  { x: startStubX, y: axisY },
                  { x: endStubX, y: axisY },
                  { x: endStubX, y: portY },
                  { x: endX, y: portY },
                ];
              }
              route.labelX = Math.round((leftRightX + rightLeftX) / 2);
              route.labelY = axisY;
              route.isManual = false;
            }
          }
        }
      }

      uniqueEdges.forEach((edgeSpec) => {
        const routeKey = `${edgeSpec.fromInstanceId}>${edgeSpec.toInstanceId}`;
        const route = routed.get(routeKey);
        if (!route) return;
        const routeOverride = diagRoutes[routeKey];
        const hasCustomLabelPos = edgeSpec.labelX !== undefined && edgeSpec.labelY !== undefined;
        const customLabelX = hasCustomLabelPos
          ? edgeSpec.labelX!
          : routeOverride?.labelPosition?.x !== undefined
          ? routeOverride.labelPosition.x
          : route.labelX;
        const customLabelY = hasCustomLabelPos
          ? edgeSpec.labelY!
          : routeOverride?.labelPosition?.y !== undefined
          ? routeOverride.labelPosition.y
          : route.labelY;

        layoutEdges.push({
          id: edgeSpec.id,
          fromInstanceId: edgeSpec.fromInstanceId,
          toInstanceId: edgeSpec.toInstanceId,
          frameId: edgeSpec.frameId,
          diagramId: diag.id,
          routeKey,
          pathD: pointsToPath(route.points),
          points: route.points,
          isManualRoute: route.isManual,
          labelX: customLabelX,
          labelY: customLabelY,
          labelCustom: hasCustomLabelPos || Boolean(routeOverride?.labelPosition),
          label: edgeSpec.label,
          flowType: edgeSpec.flowType,
          color: edgeSpec.color,
          isMacro: edgeSpec.isMacro,
          sourceAnchor: routeOverride?.sourceAnchor || edgeSpec.sourceAnchor,
          targetAnchor: routeOverride?.targetAnchor || edgeSpec.targetAnchor,
        });
      });

      // Label anti-collision pass: keep every pill on its own path but slide it
      // along that path until it clears other pills, node bodies and the paths of
      // other edges (spec A: no pill may touch another pill or a foreign path).
      this.separateEdgeLabels(diag.id, layoutNodes, layoutEdges, bidirectionalKeys);

      // Per-diagram Legend row anchored at the bottom-left right underneath this diagram
      const resolvedLegend = resolveDiagramLegend(diag);
      diagramLegends.push({
        diagramId: diag.id,
        diagramTitle: diag.title || `Diagram ${diag.order}`,
        x: 10,
        y: currentLaneY + 10,
        width: 0, // updated after totalWidth is known
        height: 32,
        enabled: resolvedLegend.enabled,
        visibleItems: resolvedLegend.visibleItems,
        allItems: resolvedLegend.allItems,
        hasNewDetected: resolvedLegend.hasNewDetected,
      });

      // Vertical gap before next diagram below (room for this diagram's bottom-left Legend strip)
      currentDiagramTopY = currentLaneY + 84;
    });

    const totalWidth = Math.max(1200, maxContentWidthAcrossAll + 120);

    // Update widths for all swimlanes, diagram headers, and diagram legends
    swimlanes.forEach((lane) => {
      lane.width = totalWidth;
    });
    diagramHeaders.forEach((dh) => {
      dh.width = totalWidth - 20;
    });
    diagramLegends.forEach((dl) => {
      dl.width = totalWidth - 20;
    });

    const totalHeight = currentDiagramTopY + 40;

    return {
      nodes: layoutNodes,
      edges: layoutEdges,
      swimlanes,
      frames: frameOverlays,
      diagramHeaders,
      diagramLegends,
      canvasWidth: totalWidth,
      canvasHeight: totalHeight,
    };
  }

  /**
   * Deterministic label de-collision (spec A). Bidirectional axis labels stay
   * fixed on their axis; every other pill is slid along its own polyline to the
   * nearest point that clears node bodies, already-placed pills (6px margin) and
   * the paths of other edges. Falls back to its routed position when no candidate
   * is free, so output stays stable.
   */
  private static separateEdgeLabels(
    diagramId: string,
    nodes: LayoutNode[],
    edges: LayoutEdge[],
    fixedRouteKeys: Set<string>
  ): void {
    interface Box {
      x: number;
      y: number;
      w: number;
      h: number;
    }
    const marks = edges.filter(
      (e) => e.diagramId === diagramId && e.label && e.label.length > 0 && e.points.length >= 2
    );
    if (marks.length === 0) return;

    const nodeBoxes: Box[] = nodes
      .filter((n) => n.diagramId === diagramId)
      .map((n) => ({ x: n.x, y: n.y, w: n.width, h: n.height }));

    const pillAt = (x: number, y: number, w: number): Box => ({ x: x - w / 2, y: y - 10, w, h: 20 });
    const hits = (a: Box, b: Box, m = 0): boolean =>
      a.x < b.x + b.w + m && a.x + a.w + m > b.x && a.y < b.y + b.h + m && a.y + a.h + m > b.y;

    // Axis-aligned segment vs box (all routed segments are orthogonal).
    // Bounds are inclusive so a path grazing the pill's bbox counts as a cut.
    const crosses = (a: Point, b: Point, r: Box): boolean => {
      if (Math.abs(a.y - b.y) < 0.01) {
        return a.y >= r.y && a.y <= r.y + r.h && Math.max(a.x, b.x) >= r.x && Math.min(a.x, b.x) <= r.x + r.w;
      }
      return a.x >= r.x && a.x <= r.x + r.w && Math.max(a.y, b.y) >= r.y && Math.min(a.y, b.y) <= r.y + r.h;
    };

    const isClear = (self: LayoutEdge, candidate: Box): boolean => {
      if (nodeBoxes.some((n) => hits(candidate, n, 2))) return false;
      if (placed.some((p) => hits(candidate, p, 6))) return false;
      for (const other of marks) {
        if (other === self) continue;
        for (let i = 0; i < other.points.length - 1; i++) {
          if (crosses(other.points[i], other.points[i + 1], candidate)) return false;
        }
      }
      return true;
    };

    const placed: Box[] = [];

    // Fixed bidirectional-axis labels claim their spot first.
    for (const e of marks) {
      if (!fixedRouteKeys.has(e.routeKey)) continue;
      const w = labelPillSize(e.label!).width;
      placed.push(pillAt(e.labelX, e.labelY, w));
    }

    const movable = marks
      .filter((e) => !fixedRouteKeys.has(e.routeKey))
      .sort((a, b) => labelPillSize(b.label!).width - labelPillSize(a.label!).width);

    for (const e of movable) {
      const width = labelPillSize(e.label!).width;
      const candidates: { x: number; y: number; distance: number }[] = [];
      for (let i = 0; i < e.points.length - 1; i++) {
        const a = e.points[i];
        const b = e.points[i + 1];
        const horizontal = Math.abs(a.y - b.y) < 0.01;
        const len = horizontal ? Math.abs(b.x - a.x) : Math.abs(b.y - a.y);
        if (len < 24) continue;
        for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) {
          const bx = horizontal ? a.x + (b.x - a.x) * t : a.x;
          const by = horizontal ? a.y : a.y + (b.y - a.y) * t;
          // On the line first, then progressively further to either side so a
          // congested stretch still gets a legible, collision-free pill.
          for (const offset of [0, 14, 22, 30, 40]) {
            for (const sign of offset === 0 ? [1] : [1, -1]) {
              const x = horizontal ? bx : bx + offset * sign;
              const y = horizontal ? by + offset * sign : by;
              candidates.push({
                x: Math.round(x),
                y: Math.round(y),
                distance: Math.hypot(x - e.labelX, y - e.labelY),
              });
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
}
