import fs from 'fs/promises';
import path from 'path';
import {
  ProjectSchema,
  Role,
  NodeTemplate,
  Frame,
  NodeInstance,
  EdgeConfig,
  CornerSymbol,
  NodeKind,
  NodeListingItem,
} from './types.js';
import { APP_VERSION, DEFAULT_ROLE_COLORS } from './constants.js';
import { AIODiagramEngine } from './aioEngine.js';
import { DiagramManager } from './diagramManager.js';
import { LiveSyncServer } from './liveSync.js';

export interface CreateAioDiagramInput {
  projectName: string;
  laneTitle?: string;
  filePath?: string;
  exportHtml?: boolean;
  darkMode?: boolean;
  groups?: Array<{ id?: string; name: string; color?: string }>;
  frames?: Array<{ id?: string; title: string; order?: number }>;
  nodes: Array<{
    id?: string;
    frame?: string;
    group?: string;
    title: string;
    customLabel?: string;
    cornerSymbol?: CornerSymbol;
    nodeKind?: NodeKind;
    listings?: NodeListingItem[];
  }>;
  edges?: Array<{
    from: string;
    to: string;
    label?: string;
    flowType?: 'solid' | 'dashed' | 'dotted';
    color?: string;
  }>;
  horizontalSpacing?: number;
}

/**
 * Dedicated manager for AIO (All-In-One) diagrams in MCP Server.
 * Completely separate from Default DiagramManager to ensure zero interference.
 */
export class AIODiagramManager {
  public static async createAioDiagram(input: CreateAioDiagramInput): Promise<{
    schema: ProjectSchema;
    jsonPath: string;
    htmlPath?: string;
    summary: string;
  }> {
    const timestamp = new Date().toISOString();
    const laneTitle = input.laneTitle?.trim() || 'All In One';

    // 1. Build Color Groups (stored in roles for color-coding, NOT separate lanes on canvas)
    const roles: Role[] = [];
    const groupNameToId = new Map<string, string>();

    (input.groups || []).forEach((g, idx) => {
      const groupId =
        g.id ||
        `group_${idx + 1}_${g.name.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 16)}`;
      const color = g.color || DEFAULT_ROLE_COLORS[idx % DEFAULT_ROLE_COLORS.length];
      roles.push({ id: groupId, name: g.name, color });
      groupNameToId.set(g.name.toLowerCase(), groupId);
      groupNameToId.set(groupId.toLowerCase(), groupId);
    });

    if (roles.length === 0) {
      roles.push({ id: 'group_default', name: 'Nhóm chung', color: '#3B82F6' });
      groupNameToId.set('nhóm chung', 'group_default');
      groupNameToId.set('group_default', 'group_default');
    }

    // 2. Build Optional Frames
    const frames: Frame[] = [];
    const frameNameToId = new Map<string, string>();

    (input.frames || []).forEach((f, idx) => {
      const frameId = f.id || `frame_${idx + 1}`;
      const order = f.order ?? idx + 1;
      frames.push({
        frame_id: frameId,
        title: f.title,
        order,
        nodes: [],
        edges_config: [],
        next_frame_target: null,
      });
      frameNameToId.set(f.title.toLowerCase(), frameId);
      frameNameToId.set(frameId.toLowerCase(), frameId);
    });

    // 3. Build Ordered Nodes (Left -> Right) & Palette Templates
    const nodePalette: NodeTemplate[] = [];
    const standaloneNodes: NodeInstance[] = [];
    const orderedInstanceIds: string[] = [];
    const nodeNameToInstanceId = new Map<string, string>();

    input.nodes.forEach((n, idx) => {
      const matchedGroupId =
        (n.group ? groupNameToId.get(n.group.toLowerCase()) : undefined) || roles[0].id;
      const groupObj = roles.find((r) => r.id === matchedGroupId) || roles[0];

      const baseId = `node_${idx + 1}`;
      const instanceId = n.id || `inst_${idx + 1}_${Date.now() % 100000}`;

      nodePalette.push({
        base_id: baseId,
        role_id: matchedGroupId,
        title: n.title,
        corner_symbol: n.cornerSymbol || 'user-action',
        color: groupObj.color,
        node_kind: n.nodeKind || 'standard',
      });

      const instance: NodeInstance = {
        instance_id: instanceId,
        base_id: baseId,
        title: n.title,
        custom_label: n.customLabel || null,
        node_kind: n.nodeKind || 'standard',
        assigned_role_id: matchedGroupId,
        listings: n.listings || [],
      };

      if (frames.length > 0) {
        const matchedFrameId = n.frame
          ? frameNameToId.get(n.frame.toLowerCase()) || frames[0].frame_id
          : frames[0].frame_id;
        const targetFrame = frames.find((f) => f.frame_id === matchedFrameId) || frames[0];
        targetFrame.nodes.push(instance);
      } else {
        standaloneNodes.push(instance);
      }

      orderedInstanceIds.push(instanceId);
      nodeNameToInstanceId.set(n.title.toLowerCase(), instanceId);
      nodeNameToInstanceId.set(instanceId.toLowerCase(), instanceId);
    });

    // 4. Build Strictly Sequential Left-to-Right Edges (preserving any custom labels/colors/styles)
    const inputEdgeMeta = new Map<string, { label?: string; flowType?: 'solid' | 'dashed' | 'dotted'; color?: string }>();
    (input.edges || []).forEach((e) => {
      const fromId = nodeNameToInstanceId.get(e.from.toLowerCase()) || e.from;
      const toId = nodeNameToInstanceId.get(e.to.toLowerCase()) || e.to;
      inputEdgeMeta.set(`${fromId}>${toId}`, {
        label: e.label,
        flowType: e.flowType,
        color: e.color,
      });
    });

    const edgesConfig: EdgeConfig[] = [];
    for (let i = 0; i < orderedInstanceIds.length - 1; i++) {
      const fromId = orderedInstanceIds[i];
      const toId = orderedInstanceIds[i + 1];
      const meta = inputEdgeMeta.get(`${fromId}>${toId}`);
      edgesConfig.push({
        edge_id: `edge_aio_${i + 1}_${Date.now() % 100000}`,
        from_instance: fromId,
        to_instance: toId,
        message_label: meta?.label || '',
        flow_type: meta?.flowType || 'solid',
        color: meta?.color,
      });
    }

    // 5. Assemble AIO Schema
    const schema: ProjectSchema = {
      version: APP_VERSION,
      metadata: {
        project_name: input.projectName,
        updated_at: timestamp,
      },
      settings: {
        workspace_path: '',
        horizontal_spacing: input.horizontalSpacing ?? 40,
      },
      diagram_mode: 'aio',
      aio_lane_title: laneTitle,
      roles,
      node_palette: nodePalette,
      frames,
      nodes: standaloneNodes,
      edges_config: edgesConfig,
      diagrams: [
        {
          id: 'diag_1',
          title: input.projectName,
          order: 1,
          diagram_mode: 'aio',
          aio_lane_title: laneTitle,
          roles,
          node_palette: nodePalette,
          frames,
          nodes: standaloneNodes,
          edges_config: edgesConfig,
        },
      ],
      active_diagram_id: 'diag_1',
    };

    // 6. Save JSON & HTML
    const baseName = input.projectName.replace(/[/\\?%*:|"<>]/g, '_') || 'aio_diagram';
    const targetJsonPath = input.filePath || `${baseName}.json`;

    await fs.writeFile(targetJsonPath, JSON.stringify(schema, null, 2), 'utf8');
    const jsonPath = path.resolve(targetJsonPath);
    DiagramManager.setActiveState(schema, jsonPath);

    let htmlPath: string | undefined;
    if (input.exportHtml !== false) {
      const htmlContent = AIODiagramEngine.generateHtml(schema, { darkMode: input.darkMode });
      const targetHtmlPath = targetJsonPath.replace(/\.json$/i, '') + '.html';
      await fs.writeFile(targetHtmlPath, htmlContent, 'utf8');
      htmlPath = path.resolve(targetHtmlPath);
    }

    // 7. Broadcast LiveSync to Wode Web App
    LiveSyncServer.broadcastSchema(schema, `Tạo mới sơ đồ AIO: "${input.projectName}"`);

    const summary = `✅ Đã tạo thành công sơ đồ Wode AIO (All-In-One) "${input.projectName}":
- Chế độ: AIO (1 Làn duy nhất: "${laneTitle}", đường thẳng tuần tự trái → phải)
- Nhóm màu phân biệt: ${roles.length} (${roles.map((r) => r.name).join(', ')})
- Frames (Phân đoạn): ${frames.length}
- Nodes (Nhiệm vụ): ${orderedInstanceIds.length}
- Edges (Đoạn nối tuần tự): ${edgesConfig.length}
- File JSON: ${jsonPath}
${htmlPath ? `- File HTML Viewer (Offline): ${htmlPath}` : ''}`;

    return { schema, jsonPath, htmlPath, summary };
  }
}
