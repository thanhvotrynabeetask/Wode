#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import path from 'path';
import { DiagramManager } from './diagramManager.js';
import { DiagramEngine } from './engine.js';
import { AIODiagramManager } from './aioManager.js';
import { AIODiagramEngine } from './aioEngine.js';
import { LiveSyncServer } from './liveSync.js';
import { DEFAULT_ROLE_COLORS, DEFAULT_WS_PORT } from './constants.js';

// Start LiveSync WebSocket Server for auto-syncing with Wode Web App
const wsPort = process.env.WODE_WS_PORT ? parseInt(process.env.WODE_WS_PORT, 10) : DEFAULT_WS_PORT;
LiveSyncServer.start(wsPort);

const server = new McpServer({
  name: 'wode-mcp-server',
  version: '1.1.0',
});

// ---------------------------------------------------------------------------
// TOOL 1: wode_create_diagram
// ---------------------------------------------------------------------------
server.tool(
  'wode_create_diagram',
  'Tạo một sơ đồ quy trình dạng phân làn (Swimlane Workflow Diagram) hoàn chỉnh cho Wode trong 1 bước. Tự động liên kết các node, tính spacing, kiểm tra xung đột hình học (cắt dây/đè nhãn/sai cột) và xuất JSON + HTML. Quy tắc vàng: (1) Node xuất sang frame kế tiếp PHẢI ở cột ngoài cùng bên phải của frame hiện tại; (2) Luồng phụ (như Chặn YMYL) đi thuận từ trái sang phải (col 0 -> col 1), không nối tam giác đi lùi col 1 -> col 0 khi col 0 nối sang frame sau.',
  {
    projectName: z.string().describe('Tên sơ đồ quy trình (ví dụ: "Quy trình Đặt hàng và Thanh toán TMĐT")'),
    filePath: z.string().optional().describe('Đường dẫn lưu file JSON (mặc định: ./<projectName>.json)'),
    exportHtml: z.boolean().optional().default(true).describe('Có xuất kèm file .html xem offline ngay trong trình duyệt không (mặc định: true)'),
    darkMode: z.boolean().optional().default(true).describe('Sử dụng giao diện Dark Mode phát sáng (Luminous Glow) cho HTML (mặc định: true)'),
    roles: z
      .array(
        z.object({
          name: z.string().describe('Tên vai trò / làn bơi (ví dụ: "Khách hàng", "Frontend", "Backend API", "Cơ sở dữ liệu", "Cổng thanh toán")'),
          color: z.string().optional().describe('Mã màu Hex cho làn (ví dụ: "#3B82F6", "#10B981", "#8B5CF6")'),
          id: z.string().optional().describe('Mã định danh tuỳ chọn cho role'),
        })
      )
      .describe('Danh sách các Swimlane (Role/Actors tham gia quy trình)'),
    frames: z
      .array(
        z.object({
          title: z.string().describe('Tiêu đề phân đoạn / giai đoạn (ví dụ: "Giai đoạn 1: Đặt hàng", "Giai đoạn 2: Xử lý thanh toán")'),
          id: z.string().optional().describe('ID phân đoạn (tuỳ chọn)'),
          order: z.number().optional().describe('Thứ tự hiển thị (1, 2, 3...)'),
          nextFrameTarget: z.string().optional().describe('Frame ID hoặc tiêu đề của frame tiếp theo nếu rẽ nhánh'),
        })
      )
      .describe('Danh sách các phân đoạn (Frames) của quy trình theo thứ tự thời gian'),
    nodes: z
      .array(
        z.object({
          frame: z.string().describe('Tiêu đề hoặc ID của Frame chứa node này'),
          role: z.string().describe('Tên hoặc ID của Role/Swimlane sở hữu node này'),
          title: z.string().describe('Tiêu đề ngắn gọn của nhiệm vụ / bước xử lý, tối đa 35 ký tự (ví dụ: "Nhập thông tin giao hàng")'),
          customLabel: z.string().optional().describe('Mô tả chi tiết nội dung hoặc payload của bước này'),
          column: z
            .number()
            .optional()
            .describe(
              'Chỉ số cột (0, 1, 2...) trong frame. Node ở các làn khác nhau có cùng column sẽ xếp thẳng đứng. QUAN TRỌNG: nếu frame có nhánh rẽ >= 2 cột, node xuất luồng sang frame kế tiếp PHẢI nằm ở cột lớn nhất bên phải.'
            ),
          cornerSymbol: z
            .enum(['user-action', 'bot', 'check', 'timer', 'none'])
            .optional()
            .default('user-action')
            .describe('Biểu tượng góc phân loại tác vụ'),
          nodeKind: z
            .enum(['standard', 'storage', 'mediator'])
            .optional()
            .default('standard')
            .describe('Loại node: "standard" (nghiệp vụ thường), "storage" (database/kho chứa), "mediator" (kênh trung gian)'),
          listings: z
            .array(
              z.object({
                id: z.string().default(() => `item_${Date.now()}`),
                type: z.enum(['skill', 'ai_model', 'ai_agent', 'connector', 'tool', 'custom']),
                name: z.string(),
                description: z.string().optional(),
              })
            )
            .optional()
            .describe('Danh sách kỹ năng, AI agent, model hoặc connector gắn với bước này'),
        })
      )
      .describe('Danh sách các nhiệm vụ / Node trong từng phân đoạn'),
    edges: z
      .array(
        z.object({
          from: z.string().describe('Tiêu đề hoặc ID của node nguồn'),
          to: z.string().describe('Tiêu đề hoặc ID của node đích'),
          label: z.string().optional().describe('Nhãn thông điệp / dữ liệu truyền đi, chỉ 2-3 từ (ví dụ: "Gửi duyệt", "200 OK", "POST /orders")'),
          flowType: z.enum(['solid', 'dashed', 'dotted']).optional().default('solid').describe('Kiểu nét vẽ: solid (liền), dashed (đứt), dotted (chấm)'),
          color: z.string().optional().describe('Màu sắc riêng cho đường nối (mã hex)'),
        })
      )
      .describe('Danh sách các đường nối / luồng trao đổi thông điệp giữa các node'),
    horizontalSpacing: z
      .number()
      .optional()
      .describe(
        'Khoảng cách ngang giữa các cột (pixel). Bỏ trống để Wode tự chọn (110px nếu có nhánh rẽ/nhiều cột, 80px nếu có luồng 2 chiều, 64px mặc định). Không đặt < 80px khi frame có >= 2 cột.'
      ),
    legend: z
      .array(
        z.object({
          kind: z.enum(['edge', 'symbol', 'node', 'custom']).describe('Loại ký hiệu: edge (nét mũi tên), symbol (icon góc node), node (loại node đặc biệt), custom (chú thích tùy chỉnh)'),
          label: z.string().describe('Ý nghĩa hiển thị của ký hiệu (ví dụ: "Luồng duyệt chính", "Vòng lặp trả lại", "AI xử lý tự động")'),
          color: z.string().optional().describe('Mã màu hex đại diện (nếu có)'),
          flowType: z.enum(['solid', 'dashed', 'dotted']).optional().describe('Kiểu nét vẽ nếu kind=edge'),
          symbol: z.enum(['user-action', 'bot', 'check', 'timer']).optional().describe('Icon góc nếu kind=corner_symbol'),
          nodeKind: z.enum(['storage', 'mediator']).optional().describe('Loại node đặc biệt nếu kind=node_kind'),
          visible: z.boolean().optional().default(true).describe('Có hiển thị mục này trong legend không'),
        })
      )
      .optional()
      .describe(
        'Danh sách chú giải (Legend) tùy chọn để giải thích ngữ nghĩa ký hiệu. Nếu bỏ trống, Wode sẽ tự động quét (Auto-Scan) tất cả nét mũi tên, icon góc và loại node đặc biệt đang dùng.'
      ),
  },
  async (args) => {
    try {
      const result = await DiagramManager.createDiagram(args as any);
      return {
        content: [
          {
            type: 'text',
            text: result.summary,
          },
        ],
      };
    } catch (err: any) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Lỗi khi tạo sơ đồ: ${err.message}` }],
      };
    }
  }
);

// ---------------------------------------------------------------------------
// TOOL 2: wode_get_diagram
// ---------------------------------------------------------------------------
server.tool(
  'wode_get_diagram',
  'Đọc và phân tích thông tin chi tiết một sơ đồ Wode từ file (.json hoặc .html) hoặc từ sơ đồ đang hoạt động trong bộ nhớ.',
  {
    filePath: z.string().optional().describe('Đường dẫn tới file .json hoặc .html. Nếu bỏ trống sẽ lấy sơ đồ đang mở trong bộ nhớ.'),
    returnFullSchema: z.boolean().optional().default(false).describe('Có trả về toàn bộ cấu trúc JSON raw không (mặc định: false - trả về bản tóm tắt)'),
  },
  async ({ filePath, returnFullSchema }) => {
    try {
      const result = await DiagramManager.loadDiagram(filePath);
      const text = returnFullSchema
        ? JSON.stringify(result.schema, null, 2)
        : result.summary;

      return {
        content: [{ type: 'text', text }],
      };
    } catch (err: any) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Lỗi khi đọc sơ đồ: ${err.message}` }],
      };
    }
  }
);

// ---------------------------------------------------------------------------
// TOOL 3: wode_list_diagrams
// ---------------------------------------------------------------------------
server.tool(
  'wode_list_diagrams',
  'Quét thư mục (mặc định thư mục làm việc hiện tại) để liệt kê tất cả các file sơ đồ Wode (.json và .html) cùng thống kê cơ bản.',
  {
    directory: z.string().optional().default('.').describe('Đường dẫn thư mục cần quét (mặc định: ".")'),
  },
  async ({ directory }) => {
    try {
      const list = await DiagramManager.listDiagrams(directory);
      if (list.length === 0) {
        return {
          content: [{ type: 'text', text: `Không tìm thấy file sơ đồ Wode (.json / .html) nào trong thư mục: ${path.resolve(directory)}` }],
        };
      }

      const formatted = list
        .map(
          (d, i) =>
            `${i + 1}. [${d.type.toUpperCase()}] "${d.projectName}"\n   - File: ${d.fileName}\n   - Làn bơi: ${d.rolesCount} | Giai đoạn: ${d.framesCount} | Nodes: ${d.nodesCount}\n   - Cập nhật: ${d.updatedAt || 'N/A'}`
        )
        .join('\n\n');

      return {
        content: [
          {
            type: 'text',
            text: `Tìm thấy ${list.length} sơ đồ trong "${path.resolve(directory)}":\n\n${formatted}`,
          },
        ],
      };
    } catch (err: any) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Lỗi khi quét thư mục: ${err.message}` }],
      };
    }
  }
);

// ---------------------------------------------------------------------------
// TOOL 4: wode_add_role
// ---------------------------------------------------------------------------
server.tool(
  'wode_add_role',
  'Thêm một làn bơi (Swimlane / Role) mới vào sơ đồ hiện tại.',
  {
    name: z.string().describe('Tên vai trò / làn bơi (ví dụ: "AI Orchestrator", "Kế toán", "Microservice X")'),
    color: z.string().optional().describe('Mã màu Hex cho làn (tuỳ chọn)'),
    filePath: z.string().optional().describe('Đường dẫn file sơ đồ cần chỉnh sửa'),
  },
  async ({ name, color, filePath }) => {
    try {
      const msg = await DiagramManager.addRole(name, color, filePath);
      return { content: [{ type: 'text', text: msg }] };
    } catch (err: any) {
      return { isError: true, content: [{ type: 'text', text: err.message }] };
    }
  }
);

// ---------------------------------------------------------------------------
// TOOL 5: wode_add_frame
// ---------------------------------------------------------------------------
server.tool(
  'wode_add_frame',
  'Thêm một phân đoạn / giai đoạn (Frame) mới vào sơ đồ hiện tại.',
  {
    title: z.string().describe('Tiêu đề phân đoạn (ví dụ: "Giai đoạn 3: Đối soát và Hóa đơn")'),
    order: z.number().optional().describe('Thứ tự sắp xếp (1, 2, 3...)'),
    nextFrameTarget: z.string().optional().describe('Mục tiêu rẽ nhánh sang frame kế tiếp'),
    filePath: z.string().optional().describe('Đường dẫn file sơ đồ cần chỉnh sửa'),
  },
  async ({ title, order, nextFrameTarget, filePath }) => {
    try {
      const msg = await DiagramManager.addFrame(title, order, nextFrameTarget, filePath);
      return { content: [{ type: 'text', text: msg }] };
    } catch (err: any) {
      return { isError: true, content: [{ type: 'text', text: err.message }] };
    }
  }
);

// ---------------------------------------------------------------------------
// TOOL 6: wode_add_node
// ---------------------------------------------------------------------------
server.tool(
  'wode_add_node',
  'Thêm một nhiệm vụ / node mới vào một phân đoạn và làn bơi cụ thể.',
  {
    frame: z.string().describe('Tiêu đề hoặc ID của Frame'),
    role: z.string().describe('Tên hoặc ID của Role / Làn bơi'),
    title: z.string().describe('Tiêu đề nhiệm vụ, tối đa 35 ký tự'),
    customLabel: z.string().optional().describe('Mô tả chi tiết / ghi chú cho nhiệm vụ'),
    column: z.number().optional().describe('Chỉ số cột (0, 1, 2...) trong frame để căn thẳng đứng với node ở làn khác'),
    cornerSymbol: z.enum(['user-action', 'bot', 'check', 'timer', 'none']).optional().default('user-action'),
    nodeKind: z.enum(['standard', 'storage', 'mediator']).optional().default('standard'),
    filePath: z.string().optional(),
  },
  async (args) => {
    try {
      const msg = await DiagramManager.addNode(args as any);
      return { content: [{ type: 'text', text: msg }] };
    } catch (err: any) {
      return { isError: true, content: [{ type: 'text', text: err.message }] };
    }
  }
);

// ---------------------------------------------------------------------------
// TOOL 7: wode_connect_nodes
// ---------------------------------------------------------------------------
server.tool(
  'wode_connect_nodes',
  'Tạo một đường nối (Edge/Flow) từ một node sang node khác với nhãn thông điệp và kiểu nét vẽ.',
  {
    from: z.string().describe('Tiêu đề hoặc ID của node nguồn'),
    to: z.string().describe('Tiêu đề hoặc ID của node đích'),
    label: z.string().optional().describe('Nhãn thông điệp / payload truyền qua luồng, chỉ 2-3 từ (ví dụ: "Gửi duyệt")'),
    flowType: z.enum(['solid', 'dashed', 'dotted']).optional().default('solid'),
    color: z.string().optional().describe('Mã màu Hex cho dây nối'),
    filePath: z.string().optional(),
  },
  async (args) => {
    try {
      const msg = await DiagramManager.connectNodes(args);
      return { content: [{ type: 'text', text: msg }] };
    } catch (err: any) {
      return { isError: true, content: [{ type: 'text', text: err.message }] };
    }
  }
);

// ---------------------------------------------------------------------------
// TOOL 8: wode_update_node
// ---------------------------------------------------------------------------
server.tool(
  'wode_update_node',
  'Cập nhật thông tin của một node đang có trong sơ đồ (đổi tên, sửa mô tả, chuyển làn, chuyển frame).',
  {
    node: z.string().describe('Tiêu đề hoặc ID của node cần sửa'),
    newTitle: z.string().optional().describe('Tiêu đề mới'),
    customLabel: z.string().optional().describe('Mô tả / ghi chú mới'),
    role: z.string().optional().describe('Chuyển sang Role / Làn bơi khác'),
    frame: z.string().optional().describe('Chuyển sang Frame / Phân đoạn khác'),
    nodeKind: z.enum(['standard', 'storage', 'mediator']).optional(),
    filePath: z.string().optional(),
  },
  async (args) => {
    try {
      const msg = await DiagramManager.updateNode(args);
      return { content: [{ type: 'text', text: msg }] };
    } catch (err: any) {
      return { isError: true, content: [{ type: 'text', text: err.message }] };
    }
  }
);

// ---------------------------------------------------------------------------
// TOOL 9: wode_delete_node
// ---------------------------------------------------------------------------
server.tool(
  'wode_delete_node',
  'Xóa một node khỏi sơ đồ cùng với tất cả các đường nối (edges) liên quan tới node đó.',
  {
    node: z.string().describe('Tiêu đề hoặc ID của node cần xóa'),
    filePath: z.string().optional(),
  },
  async ({ node, filePath }) => {
    try {
      const msg = await DiagramManager.deleteNode(node, filePath);
      return { content: [{ type: 'text', text: msg }] };
    } catch (err: any) {
      return { isError: true, content: [{ type: 'text', text: err.message }] };
    }
  }
);

// ---------------------------------------------------------------------------
// TOOL 10: wode_export_html
// ---------------------------------------------------------------------------
server.tool(
  'wode_export_html',
  'Xuất sơ đồ ra file HTML độc lập 100% offline. File này có thể mở trực tiếp trong bất kỳ trình duyệt nào mà không cần server, có đầy đủ SVG rendering và nhúng sẵn dữ liệu JSON gốc.',
  {
    jsonFilePath: z.string().optional().describe('Đường dẫn file .json nguồn (nếu bỏ trống dùng sơ đồ hiện tại)'),
    htmlFilePath: z.string().optional().describe('Đường dẫn lưu file .html (mặc định cùng tên với file .json)'),
    darkMode: z.boolean().optional().default(true).describe('Bật giao diện tối Dark Mode có hiệu ứng Glow'),
  },
  async ({ jsonFilePath, htmlFilePath, darkMode }) => {
    try {
      const { schema } = await DiagramManager.loadDiagram(jsonFilePath);
      const htmlContent =
        schema.diagram_mode === 'aio'
          ? AIODiagramEngine.generateHtml(schema, { darkMode })
          : DiagramEngine.generateHtml(schema, { darkMode });
      const targetPath = htmlFilePath || (jsonFilePath ? jsonFilePath.replace(/\.json$/i, '') + '.html' : `${schema.metadata.project_name || 'diagram'}.html`);
      const fs = await import('fs/promises');
      await fs.writeFile(targetPath, htmlContent, 'utf8');

      return {
        content: [
          {
            type: 'text',
            text: `✅ Đã xuất sơ đồ thành file HTML offline thành công:\n${path.resolve(targetPath)}`,
          },
        ],
      };
    } catch (err: any) {
      return { isError: true, content: [{ type: 'text', text: err.message }] };
    }
  }
);

// ---------------------------------------------------------------------------
// TOOL 11: wode_validate_diagram
// ---------------------------------------------------------------------------
server.tool(
  'wode_validate_diagram',
  'Kiểm tra tính toàn vẹn cú pháp JSON, logic liên kết, hình học bố cục (đè nhãn, cắt chéo dây, xuyên node) và topology luồng (node xuất frame sai cột, luồng đi lùi gây xung đột) của sơ đồ Wode.',
  {
    filePath: z.string().describe('Đường dẫn file .json hoặc .html cần kiểm tra'),
  },
  async ({ filePath }) => {
    try {
      const fs = await import('fs/promises');
      const content = await fs.readFile(filePath, 'utf8');
      let jsonText = content;
      if (filePath.endsWith('.html') || content.includes('id="workflow-source-data"')) {
        const match = content.match(/<script\s+id="workflow-source-data"[^>]*>([\s\S]*?)<\/script>/i);
        if (match && match[1]) jsonText = match[1].trim();
      }

      const res = DiagramManager.validateJsonText(jsonText);
      if (!res.isValid) {
        return {
          content: [{ type: 'text', text: `❌ Sơ đồ không hợp lệ:\n- Lỗi: ${res.error}` }],
        };
      }

      const warningText =
        res.warnings && res.warnings.length > 0
          ? `\nCảnh báo:\n${res.warnings.map((w) => `  ⚠️ ${w}`).join('\n')}`
          : '\nKhông có cảnh báo nào.';

      return {
        content: [{ type: 'text', text: `✅ Sơ đồ hoàn toàn hợp lệ!${warningText}` }],
      };
    } catch (err: any) {
      return { isError: true, content: [{ type: 'text', text: err.message }] };
    }
  }
);

// ---------------------------------------------------------------------------
// TOOL 12: wode_create_aio_diagram (Dedicated AIO Mode - 1 Lane, Sequential L->R)
// ---------------------------------------------------------------------------
server.tool(
  'wode_create_aio_diagram',
  'Tạo sơ đồ quy trình chế độ AIO (All-In-One): Duy nhất 1 làn chứa mọi loại node, các node phân nhóm bằng màu sắc, hỗ trợ Frame tùy chọn, và đường đi chỉ có 1 đường thẳng tuần tự từ trái sang phải. Dùng tool này khi người dùng chỉ định vẽ sơ đồ AIO (thay vì sơ đồ Default đa làn).',
  {
    projectName: z.string().describe('Tên sơ đồ quy trình AIO (ví dụ: "Pipeline Xử Lý Đơn Hàng AIO")'),
    laneTitle: z.string().optional().default('All In One').describe('Tên hiển thị cho 1 làn duy nhất (mặc định: "All In One")'),
    filePath: z.string().optional().describe('Đường dẫn lưu file JSON (mặc định: ./<projectName>.json)'),
    exportHtml: z.boolean().optional().default(true).describe('Có xuất kèm file .html xem offline ngay trong trình duyệt không (mặc định: true)'),
    darkMode: z.boolean().optional().default(true).describe('Sử dụng giao diện Dark Mode phát sáng (mặc định: true)'),
    groups: z
      .array(
        z.object({
          name: z.string().describe('Tên nhóm màu phân biệt (ví dụ: "Khách hàng", "Backend", "AI Agent")'),
          color: z.string().optional().describe('Mã màu Hex cho nhóm (ví dụ: "#3B82F6", "#10B981", "#8B5CF6")'),
          id: z.string().optional().describe('ID nhóm tùy chọn'),
        })
      )
      .optional()
      .describe('Danh sách các nhóm màu để phân biệt node trong cùng 1 làn duy nhất'),
    frames: z
      .array(
        z.object({
          title: z.string().describe('Tiêu đề phân đoạn / giai đoạn (tùy chọn)'),
          id: z.string().optional(),
          order: z.number().optional(),
        })
      )
      .optional()
      .describe('Danh sách các phân đoạn (Frames) tuần tự trái -> phải (tùy chọn)'),
    nodes: z
      .array(
        z.object({
          frame: z.string().optional().describe('Tiêu đề hoặc ID của Frame chứa node này (nếu có dùng Frame)'),
          group: z.string().optional().describe('Tên hoặc ID của nhóm màu để tô màu phân biệt cho node'),
          title: z.string().describe('Tiêu đề ngắn gọn của bước xử lý'),
          customLabel: z.string().optional().describe('Mô tả chi tiết nội dung bước này'),
          cornerSymbol: z.enum(['user-action', 'bot', 'check', 'timer', 'none']).optional().default('user-action'),
          nodeKind: z.enum(['standard', 'storage', 'mediator']).optional().default('standard'),
          listings: z
            .array(
              z.object({
                id: z.string().default(() => `item_${Date.now()}`),
                type: z.enum(['skill', 'ai_model', 'ai_agent', 'connector', 'tool', 'custom']),
                name: z.string(),
                description: z.string().optional(),
              })
            )
            .optional(),
        })
      )
      .describe('Danh sách các node theo đúng thứ tự tuần tự từ trái sang phải'),
    edges: z
      .array(
        z.object({
          from: z.string().describe('Tiêu đề hoặc ID node nguồn (bước trước)'),
          to: z.string().describe('Tiêu đề hoặc ID node đích (bước kế tiếp)'),
          label: z.string().optional().describe('Nhãn thông điệp trên đoạn nối'),
          flowType: z.enum(['solid', 'dashed', 'dotted']).optional().default('solid'),
          color: z.string().optional().describe('Màu sắc riêng cho đoạn nối (mã hex)'),
        })
      )
      .optional()
      .describe('Tùy chọn gắn nhãn/màu/kiểu nét cho các đoạn nối tuần tự trái -> phải'),
    horizontalSpacing: z.number().optional().default(40).describe('Khoảng cách ngang giữa các node (pixel, mặc định: 40)'),
  },
  async (args) => {
    try {
      const result = await AIODiagramManager.createAioDiagram(args as any);
      return {
        content: [{ type: 'text', text: result.summary }],
      };
    } catch (err: any) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Lỗi khi tạo sơ đồ AIO: ${err.message}` }],
      };
    }
  }
);

// ---------------------------------------------------------------------------
// RESOURCE: Schema Reference (Default & AIO)
// ---------------------------------------------------------------------------
server.resource(
  'schema-reference',
  'wode://schema-reference',
  async () => ({
    contents: [
      {
        uri: 'wode://schema-reference',
        mimeType: 'text/markdown',
        text: `# Hướng Dẫn Cấu Trúc Sơ Đồ Wode (Swimlane Diagram)

## 1. Thành Phần Cốt Lõi:
1. **Roles (Làn bơi / Swimlanes)**: Đại diện cho các Actor / Service / Hệ thống (vd: Khách hàng, Web Frontend, API Backend, DB, Payment Gateway). Mỗi Role có màu riêng.
2. **Frames (Phân đoạn / Giai đoạn)**: Đại diện cho các bước thời gian (vd: Giai đoạn 1: Đặt hàng, Giai đoạn 2: Xử lý thanh toán). Cắt ngang qua các Swimlane.
3. **Nodes (Nhiệm vụ / Bước xử lý)**: Nằm bên trong 1 Frame và thuộc 1 Role. Có title ngắn và custom_label mô tả chi tiết.
4. **Edges (Đường nối / Flows)**: Luồng dữ liệu giữa các Node (từ node này sang node khác), có kèm message_label (tên API, payload, sự kiện) và kiểu nét (solid, dashed, dotted).

## 2. Quy Tắc Thiết Kế Sơ Đồ Không Chồng Chéo:
- Đặt tên Role ngắn gọn theo thực thể chịu trách nhiệm (vd: "Agent AI", "Người duyệt", "Hệ thống").
- Đặt tên Node động từ + danh từ, tối đa 35 ký tự. Ghi rõ tool/connector ở \`listings\` đúng theo từng quy trình (không trộn tool của quy trình khác).
- Nhãn Edge chỉ 2–3 từ (vd: "Gửi duyệt", "Sửa lại", "Duyệt", "Rủi ro YMYL").
- **Chuyển làn cùng bước (Vertical)**: Xếp 2 node cùng \`column\` (ví dụ \`column: 0\`) để dây đi thẳng đứng.
- **Bước kế tiếp cùng làn hoặc rẽ nhánh (Left-to-Right)**: Tăng \`column\` sang phải (\`col 0 -> col 1\`).
- **Quy tắc Exit Node Rightmost**: Khi Frame có >= 2 cột, node nối sang Frame tiếp theo BẮT BUỘC đặt ở cột lớn nhất bên phải (ví dụ \`Cổng duyệt\` ở \`col 1\`, không đặt \`Cổng duyệt\` ở \`col 0\` rồi để \`Chặn YMYL\` ở \`col 1\` nối ngược về \`col 0\`).
- **Spacing**: Để trống \`horizontalSpacing\` để Wode tự tối ưu (110px cho frame nhiều cột, 80px cho luồng 2 chiều).
- **Tự kiểm tra**: Nếu \`wode_create_diagram\` trả về cảnh báo \`⚠️\`, hãy sửa lại \`column\` / thứ tự node rồi gọi lại trước khi kết thúc.
`,
      },
    ],
  })
);

// ---------------------------------------------------------------------------
// RESOURCE: AIO Schema Reference
// ---------------------------------------------------------------------------
server.resource(
  'aio-reference',
  'wode://aio-reference',
  async () => ({
    contents: [
      {
        uri: 'wode://aio-reference',
        mimeType: 'text/markdown',
        text: `# Hướng Dẫn Cấu Trúc Sơ Đồ Wode — Chế Độ AIO (All-In-One)

## 1. Đặc Điểm Cốt Lõi:
- **Duy nhất 1 làn (Single Unified Lane)**: Toàn bộ sơ đồ chỉ có 1 làn (\`All In One\`), chứa tất cả mọi loại node (\`standard\`, \`storage\`, \`mediator\`).
- **Phân nhóm bằng màu sắc (Groups)**: Các nhóm màu (\`groups\`) chỉ dùng để tô màu phân biệt giữa các node, KHÔNG tách thành nhiều làn bơi.
- **Frame tùy chọn**: Có thể đặt Frame bao bọc các giai đoạn từ trái sang phải.
- **1 đường thẳng tuần tự từ trái sang phải**: Các node xếp nối tiếp nhau trên 1 trục ngang duy nhất; đường nối đi thẳng tuần tự \`Node[0] → Node[1] → Node[2] → ...\`.

## 2. Tool sử dụng:
- Dùng \`wode_create_aio_diagram\` (thay vì \`wode_create_diagram\` của chế độ Default).
- Tham khảo chi tiết tại file \`mcp-server/instructions-aio.md\`.
`,
      },
    ],
  })
);

// ---------------------------------------------------------------------------
// PROMPT: wode-diagram (Reusable workflow prompt for MCP clients like DeepSeek)
// ---------------------------------------------------------------------------
server.prompt(
  'wode-diagram',
  'Quy trình chuẩn để AI Agent vẽ sơ đồ Wode từ bảng Excel / đặc tả mà không bị cắt dây hay đè nhãn.',
  {
    targetSpec: z.string().describe('Dòng workflow trong bảng hoặc mô tả quy trình cần vẽ'),
  },
  async ({ targetSpec }) => ({
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: `Hãy vẽ sơ đồ Wode cho: ${targetSpec}

Tuân thủ bắt buộc:
1. Cô lập đúng 1 workflow: chỉ dùng đúng Input, Các bước chính, Điểm cần duyệt, Output và Connector phụ thuộc của dòng/đặc tả này (không trộn connector từ dòng khác).
2. Thiết kế Left-to-Right & Exit Node Rightmost:
   - Cùng bước khác làn -> đặt cùng column (nối dọc).
   - Cùng làn hoặc nhánh rẽ -> tăng column (0 -> 1).
   - Khi frame có >= 2 cột, node xuất luồng sang frame tiếp theo (ví dụ Cổng duyệt) PHẢI ở column lớn nhất bên phải; nhánh chặn/xử lý phụ nằm ở column bên trái và hội tụ về Cổng duyệt.
3. Tiêu đề node <= 35 ký tự, nhãn edge 2-3 từ ("Gửi duyệt", "Sửa lại", "Duyệt", "Rủi ro YMYL", "Đã xử lý"). Bỏ trống horizontalSpacing để Wode tự chọn.
4. Gọi wode_create_diagram; nếu kết quả có cảnh báo ⚠️ thì tự sửa column/edge và chạy lại cho tới khi đạt 0 xung đột.`,
        },
      },
    ],
  })
);

// Connect via Stdio
async function run() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('Wode MCP Server running on stdio');
}

run().catch((error) => {
  console.error('Fatal error in main():', error);
  process.exit(1);
});
