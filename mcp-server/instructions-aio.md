# Hướng dẫn Thiết kế Sơ đồ Quy trình Wode — Chế độ AIO (All-In-One)

Tài liệu này là quy chuẩn **riêng biệt** dành cho AI Agent khi người dùng chỉ định vẽ sơ đồ loại **AIO (All-In-One)**.
*(Lưu ý: Nếu người dùng yêu cầu vẽ sơ đồ phân làn đa vai trò **Default**, hãy đọc [instructions.md](instructions.md) và dùng tool `wode_create_diagram`.)*

---

## 1. Bản chất của Chế độ AIO (All-In-One)
- **Duy nhất 1 làn (Single Unified Lane):** Toàn bộ sơ đồ chỉ có **1 làn duy nhất** (`All In One`), chứa tất cả mọi loại node (`standard`, `storage`, `mediator`).
- **Phân nhóm bằng màu sắc (Color Groups):** Các node vẫn có thể chia thành nhóm (ví dụ: Khách hàng `#3B82F6`, Hệ thống `#10B981`, AI Agent `#8B5CF6`, Hạ tầng `#F59E0B`), nhưng **không tạo thêm làn mới** — màu sắc chỉ dùng để phân biệt nhóm ngay trên các thẻ node trong cùng 1 làn.
- **Vẫn hỗ trợ Frame (Giai đoạn):** Có thể chia các bước thành các Frame (tùy chọn) bao bọc tuần tự từ trái sang phải, hoặc để không cần Frame.
- **Đường đi duy nhất thẳng hàng tuần tự (1 Straight Sequential Path Left → Right):**
  - Toàn bộ các node được xếp nối tiếp nhau trên **1 trục ngang duy nhất** từ trái sang phải.
  - Đường nối chỉ đi **1 đường thẳng tuyệt đối** từ node trước sang node kế tiếp (`Node 1 → Node 2 → Node 3 → ...`). Không rẽ nhánh, không vòng ngược (loopback).

---

## 2. Khi nào dùng Tool nào?
- **Chế độ AIO:** Luôn gọi tool **`wode_create_aio_diagram`** (dùng engine riêng `AIODiagramEngine` & `AIODiagramManager`, sinh JSON có `"diagram_mode": "aio"`).
- **Chế độ Default (Swimlane):** Gọi tool **`wode_create_diagram`** như quy chuẩn ở `instructions.md`.

---

## 3. Quy tắc Thiết kế Sơ đồ AIO Chuẩn
1. **Nhóm màu (`groups`):**
   - Khai báo danh sách các nhóm màu ngắn gọn với mã Hex rõ nét (ví dụ: Frontend `#3B82F6`, Backend `#10B981`, Database/Storage `#06B6D4`, AI `#8B5CF6`).
2. **Các bước (`nodes`) theo đúng thứ tự trái → phải:**
   - Liệt kê `nodes` theo **đúng trình tự thực thi từ trái sang phải**.
   - Mỗi node chỉ định `group` (tên nhóm màu), `title` (ngắn gọn, động từ + danh từ), `customLabel` (mô tả chi tiết), `cornerSymbol`, `nodeKind` (`standard` | `storage` | `mediator`), và `frame` (nếu có dùng Frame).
3. **Phân đoạn (`frames`) — Tùy chọn:**
   - Nếu quy trình có các giai đoạn rõ ràng (vd: "Giai đoạn 1: Tiếp nhận", "Giai đoạn 2: Xử lý", "Giai đoạn 3: Hoàn tất"), khai báo `frames` và gán `frame` cho từng node theo đúng thứ tự trái → phải.
4. **Nhãn đường nối (`edges` / `stepLabels`) — Tùy chọn:**
   - Đường đi trong AIO luôn tự động nối tuần tự `Node[i] -> Node[i+1]`.
   - Nếu muốn gắn nhãn thông điệp, màu sắc hoặc kiểu nét (`solid`, `dashed`, `dotted`) cho từng đoạn nối giữa bước trước và bước sau, truyền mảng `edges` với `{ from, to, label, flowType, color }`. Chỉ gắn các cặp liên tiếp trên trục trái → phải.

---

## 4. Ví dụ Mẫu Chuẩn Khi Gọi `wode_create_aio_diagram`

```json
{
  "projectName": "Pipeline Xử Lý Đơn Hàng (AIO)",
  "laneTitle": "All In One",
  "groups": [
    { "name": "Khách hàng", "color": "#3B82F6" },
    { "name": "API & Backend", "color": "#10B981" },
    { "name": "AI & Kiểm duyệt", "color": "#8B5CF6" },
    { "name": "Kho & Vận chuyển", "color": "#F59E0B" }
  ],
  "frames": [
    { "title": "Giai đoạn 1: Khởi tạo", "order": 1 },
    { "title": "Giai đoạn 2: Kiểm tra & Lưu", "order": 2 },
    { "title": "Giai đoạn 3: Giao hàng", "order": 3 }
  ],
  "nodes": [
    { "frame": "Giai đoạn 1: Khởi tạo", "group": "Khách hàng", "title": "Đặt hàng", "customLabel": "Gửi giỏ hàng", "cornerSymbol": "user-action" },
    { "frame": "Giai đoạn 1: Khởi tạo", "group": "API & Backend", "title": "Tạo Order API", "customLabel": "POST /orders", "cornerSymbol": "bot" },
    { "frame": "Giai đoạn 2: Kiểm tra & Lưu", "group": "AI & Kiểm duyệt", "title": "AI Fraud Check", "customLabel": "Chấm điểm rủi ro", "cornerSymbol": "check" },
    { "frame": "Giai đoạn 2: Kiểm tra & Lưu", "group": "API & Backend", "title": "Lưu PostgreSQL", "customLabel": "Orders DB", "nodeKind": "storage" },
    { "frame": "Giai đoạn 3: Giao hàng", "group": "Kho & Vận chuyển", "title": "Đóng gói & Ship", "customLabel": "Xuất kho giao vận", "cornerSymbol": "timer" }
  ],
  "edges": [
    { "from": "Đặt hàng", "to": "Tạo Order API", "label": "JSON payload" },
    { "from": "Tạo Order API", "to": "AI Fraud Check", "label": "verify" },
    { "from": "AI Fraud Check", "to": "Lưu PostgreSQL", "label": "approved", "color": "#10B981" },
    { "from": "Lưu PostgreSQL", "to": "Đóng gói & Ship", "label": "dispatch" }
  ]
}
```
