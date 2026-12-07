# Hướng dẫn Thiết kế Sơ đồ Quy trình Wode (Best Practices for AI Agents)

Wode là công cụ trực quan hóa quy trình theo dạng **phân làn bơi (Swimlane Workflow Diagram)** kết hợp **phân đoạn thời gian (Frames)**. Để tạo sơ đồ chuyên nghiệp, logic, không cắt dây và không chồng chéo nhãn, AI Agent (DeepSeek, Claude, Antigravity, Cursor...) PHẢI tuân thủ quy trình và các nguyên tắc thiết kế sau.

---

## 0. Quy trình 5 Bước Chuẩn Khi Đọc Tài Liệu / File Excel Nhiều Workflow

Khi người dùng đưa một bảng quy trình (như file Excel gồm nhiều dòng/skill), AI Agent làm lần lượt 5 bước:

1. **Cô lập đúng 1 workflow mỗi sơ đồ (1 dòng = 1 diagram):**
   - Chỉ đọc đúng dòng được yêu cầu (hoặc tách mỗi dòng thành 1 file JSON/diagram riêng biệt).
   - **TUYỆT ĐỐI KHÔNG trộn dữ liệu giữa các dòng:** Ví dụ `Connector phụ thuộc` của dòng 1 (`Tavily, Playwright, Drive`) chỉ thuộc dòng 1 — không lấy `GSC, GA4, Screaming Frog, Semrush` của dòng 2–3 nhét vào dòng 1, và không tự bịa thêm tool ngoài spec trừ khi người dùng yêu cầu.
2. **Xác định đúng Swimlanes (Roles) & Thứ tự làn:**
   - Chỉ tạo các làn thực sự có bước hành động (ví dụ: `Người khởi tạo / SEO`, `Agent AI — pipeline`, `Người duyệt`).
   - Nếu một bước chỉ dùng tool/connector (như `Tavily`, `Drive`), gắn nó vào `listings` của Node đó thay vì tạo thêm 1 làn bơi rỗng nhiều cột.
3. **Phác thảo Topology Trái → Phải (Không tạo tam giác đi lùi):**
   - Chia các stage tuần tự thành các `Frames` (`01 Research`, `02 Outline`, ...).
   - Xác định trước **Exit Node** (node nối sang Frame kế tiếp) của mỗi Frame và đặt nó ở **cột ngoài cùng bên phải** của Frame đó.
4. **Gọi `wode_create_diagram`:**
   - Bỏ trống `horizontalSpacing` để Wode tự tính khoảng cách tối ưu (`110px` cho frame có nhánh rẽ/nhiều cột, `80px` cho luồng 2 chiều, `64px` mặc định).
5. **Đọc kết quả Audit & Tự sửa (Self-Validation Loop):**
   - Kiểm tra phần `Kiểm tra hình học & luồng` do `wode_create_diagram` hoặc `wode_validate_diagram` trả về.
   - Nếu có cảnh báo `⚠️` (cắt dây, đè nhãn, exit node sai cột, đi lùi cột), **phải sửa lại `column` hoặc thứ tự cạnh và chạy lại ngay** cho tới khi đạt `0 xung đột`.

---

## 1. Cấu trúc Phân làn (Swimlanes / Roles)
- **Mỗi làn bơi là một Actor / Role / Service / Môi trường** (Người dùng, Agent AI, Người duyệt, Hệ thống Backend, Staging/Prod...).
- **Thứ tự sắp xếp làn từ trên xuống dưới** theo chiều tương tác tự nhiên:
  1. *Phía trên cùng:* Người khởi xướng / Khách hàng / Agent điều phối chính.
  2. *Ở giữa:* Nhân sự nghiệp vụ, Người duyệt, Backend Services.
  3. *Phía dưới cùng:* Cơ sở dữ liệu, Hạ tầng môi trường (Staging, Production...).
- **Màu sắc làn:** Dùng bảng màu Luminous chuẩn (`#3B82F6` Blue cho Agent/AI, `#F59E0B` Amber cho Người duyệt, `#10B981` Emerald cho Factory/Dev, `#8B5CF6` Purple cho Design/QA).

---

## 2. Cấu trúc Phân đoạn (Frames / Milestones)
- **Frame là các giai đoạn theo thời gian** (`01 Research`, `02 Outline + phương pháp`, ...).
- **Stage cuối cùng phải có điểm kết thúc rõ ràng:** Nếu có bước đầu ra (như lưu Drive / xuất bản Markdown), thể hiện rõ ở `customLabel` hoặc node kết thúc thay vì để cụt.

---

## 3. Nguyên tắc Chống Chồng Chéo & Xung Đột Luồng (QUAN TRỌNG NHẤT)

### A. Chuyển giao giữa 2 làn khác nhau trong cùng cột (Vertical Flow)
- **Tình huống:** Bước ở Làn A chuyển giao xuống Làn B (ví dụ: `[01 Research (Agent AI)] -> [Cổng duyệt 01 (Người duyệt)]`).
- **Cách vẽ tối ưu:** Xếp 2 node ở **CÙNG MỘT CỘT (`column: 0`)**.
- **Hiệu quả:** Khi có 2 đường ngược chiều (`Gửi duyệt` đi xuống + `Sửa lại` đi lên), Wode tự tách thành **2 trục song song đối xứng** (`±48px`), không bao giờ đè nhau.

### B. Bước tiếp theo trong cùng làn hoặc nhánh phụ (Horizontal Progression)
- **Tình huống:** Cùng một làn có bước tiếp theo, hoặc có nhánh kiểm tra phụ (ví dụ: `Chặn YMYL`).
- **Cách vẽ tối ưu:** Tiến sang cột bên phải (`column: 0 -> column: 1`).

### C. Quy tắc "Exit Node Rightmost" — Cấm Tam Giác Đi Lùi
Đây là lỗi phổ biến nhất khiến dây nối cắt chéo và chồng lên nhau:

- **SAI (gây xung đột dây):**
  - `col 0`: `05 Fact check` (Agent) & `Cổng duyệt 05` (Reviewer)
  - `col 1`: `Chặn YMYL 05` (Reviewer)
  - Nối: `05 Fact check -> Chặn YMYL 05` (`col 0 -> col 1`), `Chặn YMYL 05 -> Cổng duyệt 05` (**đi lùi `col 1 -> col 0`**), rồi `Cổng duyệt 05 -> 06 Humanize` (`col 0 -> Frame 06`)!
  - **Hậu quả:** Đường `duyệt` từ `col 0` phải chui qua khe giữa `Cổng duyệt 05` và `Chặn YMYL 05`, cắt ngang đường `rủi ro YMYL` và đè lên đường `xử lý`!

- **ĐÚNG (Left-to-Right, 0 giao cắt):**
  - Đặt nhánh chặn/xử lý trước và **đặt `Cổng duyệt` (Exit Node nối sang Frame kế tiếp) ở cột phải nhất (`column: 1`)**:
    - `col 0` (Agent): `05 Fact check`
    - `col 0` (Reviewer): `Chặn YMYL 05` *(chặn ngay khi phát hiện rủi ro YMYL)*
    - `col 1` (Reviewer): `Cổng duyệt 05` *(Exit Node ở cột phải nhất!)*
  - Các đường nối đi **thuận trái → phải & trên → dưới**:
    1. `05 Fact check` --(`Gửi duyệt`)--> `Cổng duyệt 05` *(đi sang phải rồi xuống)*
    2. `05 Fact check` --(`Rủi ro YMYL`)--> `Chặn YMYL 05` *(đi thẳng xuống ở `col 0`)*
    3. `Chặn YMYL 05` --(`Sửa lại`)--> `05 Fact check` *(đi thẳng lên ở `col 0` — cặp 2 chiều sạch với đường 2)*
    4. `Chặn YMYL 05` --(`Đã xử lý`)--> `Cổng duyệt 05` *(đi thẳng ngang sang phải ở hàng Reviewer)*
    5. `Cổng duyệt 05` --(`Duyệt`)--> `06 Humanize` *(thoát từ mép phải `col 1`, không bị bất kỳ node nào chắn!)*

---

## 4. Quy Chuẩn Đặt Tên Node, Nhãn Edge & Listings
- **Tiêu đề Node (`title`):** Ngắn gọn (động từ + danh từ hoặc tên stage), **tối đa 35 ký tự**. Chi tiết dài đặt trong `customLabel`.
- **Kiểu nét vẽ (`flowType`):**
  - `'solid'`: Luồng chính / thuận quy trình.
  - `'dashed'`: Luồng phản hồi, sửa lại, hoặc rẽ nhánh cảnh báo (`#EF4444`).
  - `'dotted'`: Thông báo, sự kiện bất đồng bộ.
- **Nhãn đường nối (`label`):**
  - **Chỉ 2–3 từ ngắn gọn:** `"Gửi duyệt"` (tránh dùng `"trình duyệt"`), `"Sửa lại"`, `"Duyệt"`, `"Rủi ro YMYL"`, `"Đã xử lý"`, `"Xuất bản"`.
- **Màu sắc đường nối (`color`):**
  - Luồng thuận/duyệt: `#10B981` (Xanh lá).
  - Luồng trả sửa / cảnh báo YMYL: `#EF4444` (Đỏ).
- **Connectors / Tools (`listings`):**
  - Chỉ gắn vào đúng Node sử dụng connector đó và đúng theo bảng đặc tả của workflow hiện tại.

---

## 5. Ví dụ Mẫu Chuẩn (Bao gồm Human Gate + Exception Branch)

```json
{
  "projectName": "Quy trình Sản xuất Nội dung SEO — Pipeline",
  "roles": [
    { "name": "Agent AI — pipeline", "color": "#3B82F6" },
    { "name": "Người duyệt", "color": "#F59E0B" }
  ],
  "frames": [
    { "title": "04 Semantic audit", "order": 4 },
    { "title": "05 Fact check", "order": 5 },
    { "title": "06 Humanize", "order": 6 }
  ],
  "nodes": [
    { "frame": "04 Semantic audit", "role": "Agent AI — pipeline", "title": "04 Semantic audit", "customLabel": "Soát ngữ nghĩa, thực thể", "column": 0, "cornerSymbol": "bot" },
    { "frame": "04 Semantic audit", "role": "Người duyệt", "title": "Cổng duyệt 04", "customLabel": "Chốt lỗi semantic đã sửa", "column": 0, "cornerSymbol": "check" },

    { "frame": "05 Fact check", "role": "Agent AI — pipeline", "title": "05 Fact check", "customLabel": "Phân loại rủi ro YMYL", "column": 0, "cornerSymbol": "bot" },
    { "frame": "05 Fact check", "role": "Người duyệt", "title": "Chặn YMYL 05", "customLabel": "Giữ lại, xử lý claim rủi ro", "column": 0, "cornerSymbol": "none" },
    { "frame": "05 Fact check", "role": "Người duyệt", "title": "Cổng duyệt 05", "customLabel": "Chốt duyệt qua stage 06", "column": 1, "cornerSymbol": "check" },

    { "frame": "06 Humanize", "role": "Agent AI — pipeline", "title": "06 Humanize", "customLabel": "Bỏ dấu vết máy, về giọng người", "column": 0, "cornerSymbol": "bot" }
  ],
  "edges": [
    { "from": "04 Semantic audit", "to": "Cổng duyệt 04", "label": "Gửi duyệt", "color": "#10B981" },
    { "from": "Cổng duyệt 04", "to": "04 Semantic audit", "label": "Sửa lại", "flowType": "dashed", "color": "#EF4444" },
    { "from": "Cổng duyệt 04", "to": "05 Fact check", "label": "Duyệt", "color": "#10B981" },

    { "from": "05 Fact check", "to": "Cổng duyệt 05", "label": "An toàn", "color": "#10B981" },
    { "from": "05 Fact check", "to": "Chặn YMYL 05", "label": "Rủi ro YMYL", "flowType": "dashed", "color": "#EF4444" },
    { "from": "Chặn YMYL 05", "to": "05 Fact check", "label": "Sửa lại", "flowType": "dashed", "color": "#EF4444" },
    { "from": "Chặn YMYL 05", "to": "Cổng duyệt 05", "label": "Đã xử lý", "color": "#10B981" },
    { "from": "Cổng duyệt 05", "to": "06 Humanize", "label": "Duyệt", "color": "#10B981" }
  ]
}
```
