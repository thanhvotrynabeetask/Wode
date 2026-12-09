import { ProjectSchema, Role, NodeInstance, EdgeConfig } from './types.js';
import { CANVAS_DEFAULTS } from './constants.js';

export interface AIOLayoutNode {
  instanceId: string;
  baseId: string;
  frameId: string;
  frameTitle: string;
  roleId: string;
  groupName: string;
  color: string;
  title: string;
  customLabel: string | null;
  nodeKind: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AIOLayoutFrame {
  frameId: string;
  title: string;
  order: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AIOLayoutEdge {
  fromInstanceId: string;
  toInstanceId: string;
  fromNode: AIOLayoutNode;
  toNode: AIOLayoutNode;
  label: string;
  flowType: string;
  color?: string;
  pathD: string;
  labelX: number;
  labelY: number;
  isMacro: boolean;
}

export interface AIODiagramLayout {
  width: number;
  height: number;
  lane: {
    title: string;
    y: number;
    height: number;
    width: number;
  };
  frames: AIOLayoutFrame[];
  nodes: AIOLayoutNode[];
  edges: AIOLayoutEdge[];
}

/**
 * Dedicated AIO (All-In-One) Diagram Engine for MCP Server.
 * Completely independent from Default DiagramEngine:
 * - Always renders exactly 1 unified lane.
 * - Places all nodes (standard, storage, mediator) sequentially left-to-right.
 * - Preserves group colors on each node.
 * - Connects nodes with strictly 1 straight horizontal sequential path left-to-right.
 */
export class AIODiagramEngine {
  public static calculate(schema: ProjectSchema): AIODiagramLayout {
    const roles = schema.roles || [];
    const frames = [...(schema.frames || [])].sort((a, b) => a.order - b.order);
    const standaloneNodes = schema.nodes || [];
    const spacing = schema.settings?.horizontal_spacing ?? CANVAS_DEFAULTS.DEFAULT_HORIZONTAL_SPACING;
    const frameGap = 36;

    const roleMap = new Map<string, Role>();
    roles.forEach((r) => roleMap.set(r.id, r));

    const templateMap = new Map(
      (schema.node_palette || []).map((t) => [t.base_id, t])
    );

    const getNodeHeight = (n: NodeInstance): number => {
      if (n.custom_height) return n.custom_height;
      return n.custom_label ? 74 : CANVAS_DEFAULTS.NODE_MIN_HEIGHT;
    };

    const getNodeWidth = (n: NodeInstance): number => {
      return n.custom_width || CANVAS_DEFAULTS.NODE_WIDTH;
    };

    let maxNodeHeight = CANVAS_DEFAULTS.NODE_MIN_HEIGHT;
    standaloneNodes.forEach((n) => {
      const h = getNodeHeight(n);
      if (h > maxNodeHeight) maxNodeHeight = h;
    });
    frames.forEach((f) => {
      (f.nodes || []).forEach((n) => {
        const h = getNodeHeight(n);
        if (h > maxNodeHeight) maxNodeHeight = h;
      });
    });

    const laneHeight = Math.max(
      CANVAS_DEFAULTS.SWIMLANE_MIN_HEIGHT,
      maxNodeHeight + 60,
      schema.aio_lane_height || 0
    );
    const laneY = 0;
    const laneCenterY = laneY + laneHeight / 2;

    const resolveGroup = (node: NodeInstance) => {
      const tpl = templateMap.get(node.base_id);
      const roleId = tpl?.role_id || node.assigned_role_id || roles[0]?.id || 'aio_group';
      const role = roleMap.get(roleId);
      const kind = node.node_kind || tpl?.node_kind || 'standard';
      const color =
        kind === 'storage'
          ? '#0284C7'
          : kind === 'mediator'
          ? '#7C3AED'
          : role?.color || tpl?.color || '#3B82F6';
      return {
        roleId,
        groupName: role?.name || 'General',
        color,
        kind,
      };
    };

    let currentX = CANVAS_DEFAULTS.START_X;
    const layoutNodes: AIOLayoutNode[] = [];
    const layoutFrames: AIOLayoutFrame[] = [];

    // 1. Standalone nodes (if any)
    if (standaloneNodes.length > 0) {
      standaloneNodes.forEach((node) => {
        const w = getNodeWidth(node);
        const h = getNodeHeight(node);
        const grp = resolveGroup(node);
        const nodeX = node.custom_x !== undefined ? node.custom_x : currentX;
        const nodeY = Math.round(laneCenterY - h / 2);

        layoutNodes.push({
          instanceId: node.instance_id,
          baseId: node.base_id,
          frameId: '',
          frameTitle: '',
          roleId: grp.roleId,
          groupName: grp.groupName,
          color: grp.color,
          title: node.title,
          customLabel: node.custom_label,
          nodeKind: grp.kind,
          x: nodeX,
          y: nodeY,
          width: w,
          height: h,
        });

        currentX = Math.max(currentX, nodeX) + w + spacing;
      });

      if (frames.length > 0) {
        currentX += frameGap;
      }
    }

    // 2. Frames and their sequential nodes
    frames.forEach((frame) => {
      const frameStartX = currentX;
      const frameNodes = frame.nodes || [];
      let frameWidth = 140;

      if (frameNodes.length === 0) {
        currentX += frameWidth + frameGap;
      } else {
        let cursorX = frameStartX;
        let maxNodeRightX = frameStartX;

        frameNodes.forEach((node) => {
          const w = getNodeWidth(node);
          const h = getNodeHeight(node);
          const grp = resolveGroup(node);
          const nodeX = node.custom_x !== undefined ? node.custom_x : cursorX;
          const nodeY = Math.round(laneCenterY - h / 2);

          layoutNodes.push({
            instanceId: node.instance_id,
            baseId: node.base_id,
            frameId: frame.frame_id,
            frameTitle: frame.title,
            roleId: grp.roleId,
            groupName: grp.groupName,
            color: grp.color,
            title: node.title,
            customLabel: node.custom_label,
            nodeKind: grp.kind,
            x: nodeX,
            y: nodeY,
            width: w,
            height: h,
          });

          cursorX = nodeX + w + spacing;
          if (nodeX + w > maxNodeRightX) maxNodeRightX = nodeX + w;
        });

        frameWidth = Math.max(140, maxNodeRightX - frameStartX + CANVAS_DEFAULTS.FRAME_PADDING_HORIZONTAL * 2);
        currentX = maxNodeRightX + CANVAS_DEFAULTS.FRAME_PADDING_HORIZONTAL + frameGap;
      }

      layoutFrames.push({
        frameId: frame.frame_id,
        title: frame.title,
        order: frame.order,
        x: frameStartX - CANVAS_DEFAULTS.FRAME_PADDING_HORIZONTAL,
        y: 10,
        width: frameWidth,
        height: laneHeight - 20,
      });
    });

    const totalWidth = Math.max(currentX + 100, 1200);
    const totalHeight = Math.max(laneHeight, 260);

    // 3. Collect edge metadata for sequential links
    const edgeMetaMap = new Map<string, EdgeConfig>();
    (schema.edges_config || []).forEach((e) => {
      edgeMetaMap.set(`${e.from_instance}>${e.to_instance}`, e);
    });
    frames.forEach((f) => {
      (f.edges_config || []).forEach((e) => {
        const k = `${e.from_instance}>${e.to_instance}`;
        if (!edgeMetaMap.has(k)) edgeMetaMap.set(k, e);
      });
    });

    // 4. Strictly 1 straight horizontal sequential path Left -> Right
    const orderedLeftToRight = [...layoutNodes].sort((a, b) => a.x - b.x);
    const layoutEdges: AIOLayoutEdge[] = [];
    const straightY = Math.round(laneCenterY);

    for (let i = 0; i < orderedLeftToRight.length - 1; i++) {
      const fromNode = orderedLeftToRight[i];
      const toNode = orderedLeftToRight[i + 1];
      const startX = Math.round(fromNode.x + fromNode.width);
      const endX = Math.round(toNode.x);
      const meta = edgeMetaMap.get(`${fromNode.instanceId}>${toNode.instanceId}`);
      const isMacro =
        Boolean(fromNode.frameId) &&
        Boolean(toNode.frameId) &&
        fromNode.frameId !== toNode.frameId;

      layoutEdges.push({
        fromInstanceId: fromNode.instanceId,
        toInstanceId: toNode.instanceId,
        fromNode,
        toNode,
        label: meta?.message_label || '',
        flowType: meta?.flow_type || 'solid',
        color: meta?.color,
        pathD: `M ${startX} ${straightY} L ${endX} ${straightY}`,
        labelX: Math.round((startX + endX) / 2),
        labelY: straightY,
        isMacro,
      });
    }

    return {
      width: totalWidth,
      height: totalHeight,
      lane: {
        title: schema.aio_lane_title || 'All In One',
        y: laneY,
        height: laneHeight,
        width: totalWidth,
      },
      frames: layoutFrames,
      nodes: layoutNodes,
      edges: layoutEdges,
    };
  }

  public static generateHtml(schema: ProjectSchema, options: { darkMode?: boolean } = {}): string {
    const layout = this.calculate(schema);
    const projectName = schema.metadata.project_name || 'AIO Workflow Diagram';
    const jsonSource = JSON.stringify(schema, null, 2);
    const isDark = options.darkMode !== false;

    const palette = isDark
      ? {
          laneBg: '#0F172A',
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
          badgeText: '#A5B4FC',
        }
      : {
          laneBg: '#FFFFFF',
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

    const lane = layout.lane;
    const laneSvg = `
        <g>
          <rect x="0" y="${lane.y}" width="${lane.width}" height="${lane.height}" fill="${palette.laneBg}" />
          <line x1="0" y1="${lane.y + lane.height}" x2="${lane.width}" y2="${lane.y + lane.height}" stroke="${palette.laneBorder}" stroke-width="1" />
          <rect x="10" y="${lane.y + 12}" width="150" height="${lane.height - 24}" rx="8" fill="${palette.cardBg}" stroke="${palette.cardBorder}" stroke-width="1.5" />
          <rect x="10" y="${lane.y + 12}" width="6" height="${lane.height - 24}" rx="3" fill="#6366F1" />
          <text x="26" y="${lane.y + lane.height / 2}" font-size="13" font-weight="700" fill="${palette.textFill}" font-family="system-ui, sans-serif">${this.escapeXml(lane.title)}</text>
          <rect x="26" y="${lane.y + lane.height / 2 + 10}" width="74" height="16" rx="8" fill="#6366F1" fill-opacity="${isDark ? 0.28 : 0.14}" />
          <text x="63" y="${lane.y + lane.height / 2 + 21}" text-anchor="middle" font-size="9" font-weight="700" fill="${palette.badgeText}" font-family="system-ui, sans-serif">AIO • 1 LANE</text>
        </g>`;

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

        return `
        <g transform="translate(${n.x}, ${n.y})">
          <rect x="0" y="0" width="${n.width}" height="${n.height}" rx="8" fill="${palette.nodeBg}" stroke="${palette.nodeBorder}" stroke-width="1.5" ${glowFilter} />
          <rect x="0" y="0" width="5" height="${n.height}" rx="2" fill="${n.color}" />
          <text x="16" y="24" font-size="13" font-weight="700" fill="${palette.nodeTitle}" font-family="system-ui, sans-serif">${this.escapeXml(n.title)}</text>
          ${
            n.customLabel
              ? `<text x="16" y="44" font-size="11" fill="${palette.nodeLabel}" font-family="system-ui, sans-serif">${this.escapeXml(n.customLabel)}</text>`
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
  <title>${this.escapeXml(projectName)} — Wode AIO Diagram</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: ${palette.bodyBg}; color: ${palette.headerText}; overflow: hidden; height: 100vh; display: flex; flex-direction: column; }
    header { background: ${palette.headerBg}; border-bottom: 1px solid ${palette.headerBorder}; padding: 12px 24px; display: flex; align-items: center; justify-content: space-between; height: 52px; }
    .title { font-weight: 700; font-size: 16px; color: ${palette.headerText}; display: flex; align-items: center; gap: 8px; }
    .badge { background: ${palette.badgeBg}; color: ${palette.badgeText}; font-size: 11px; padding: 3px 10px; border-radius: 9999px; font-weight: 600; }
    .controls { display: flex; gap: 8px; }
    .btn { background: ${palette.cardBg}; border: 1px solid ${palette.cardBorder}; color: ${palette.headerText}; padding: 6px 14px; border-radius: 6px; font-size: 12px; cursor: pointer; font-weight: 600; }
    .btn:hover { opacity: 0.9; }
    main { flex: 1; overflow: auto; padding: 24px; position: relative; }
    .canvas-container { background: ${palette.cardBgMain}; border-radius: 12px; border: 1px solid ${palette.cardBorderMain}; display: inline-block; min-width: 100%; min-height: 100%; padding: 20px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); }
    svg { display: block; overflow: visible; }
  </style>
</head>
<body>
  <header>
    <div class="title">
      <span>📐 ${this.escapeXml(projectName)}</span>
      <span class="badge">Wode AIO Viewer (1 Lane)</span>
      <span class="badge">${isDark ? 'Dark Mode' : 'Light Mode'}</span>
    </div>
    <div class="controls">
      <button class="btn" onclick="window.print()">In / Xuất PDF</button>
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
        ${laneSvg}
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
      navigator.clipboard.writeText(data).then(() => alert('Đã sao chép toàn bộ JSON Wode AIO vào bộ nhớ tạm!'));
    }
  </script>
</body>
</html>`;
  }

  private static escapeXml(unsafe: string): string {
    return unsafe.replace(/[<>&'"]/g, (c) => {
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
