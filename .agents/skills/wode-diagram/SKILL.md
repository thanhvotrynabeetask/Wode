---
name: wode-diagram
description: >-
  Creates clean, conflict-free Wode swimlane workflow diagrams from specifications,
  tables, or Excel rows using the Wode MCP server. Use when converting a workflow
  row or process description into a Wode diagram, calling wode_create_diagram, or
  fixing crossing edges and overlapping labels in a Wode JSON/HTML file.
---

# Wode Swimlane Diagram Workflow

Build deterministic, crossing-free swimlane diagrams via Wode MCP tools.

## Steps

1. **Isolate one workflow per diagram**
   - Extract only the target row or process spec: its own Input, Stages/Phases, Approval Gates, Output, and Connectors.
   - Attach connectors and tools to `listings` on the exact step nodes that invoke them, omitting tools belonging to other rows or unlisted external systems.

2. **Lay out Roles, Frames, and Left-to-Right Columns**
   - Order `roles` top-to-bottom by flow of control (e.g., initiator/AI Agent above, Human Reviewer below, Infrastructure at bottom).
   - Order `frames` chronologically across stages; include a clear terminal output/completion note on the final stage.
   - Place consecutive steps across different roles in the same `column` (vertical alignment) so bidirectional review loops separate onto symmetric left/right axes.
   - Advance `column` (`0 -> 1 -> 2`) for sequential steps in the same role or side branches.
   - **Exit Node Rightmost:** Whenever a frame has `>= 2` columns, place the node whose outgoing edge connects to the next frame in the frame's rightmost `column` (`maxColumn`). Route exception/block branches (such as YMYL blocks) left-to-right into the approval gate at the rightmost column rather than backward from `col 1` to `col 0`.

3. **Generate with clean labels and spacing**
   - Keep node `title` `<= 35` characters (action-oriented) and place details in `customLabel`.
   - Keep edge `label` to 2–3 words (e.g., `"Gửi duyệt"`, `"Sửa lại"`, `"Duyệt"`, `"Rủi ro YMYL"`, `"Đã xử lý"`). Use `#10B981` solid for forward/approval paths and `#EF4444` dashed for revision/risk loops.
   - Leave `horizontalSpacing` unset in `wode_create_diagram` so Wode selects `110px` for multi-column/branching frames, `80px` for bidirectional loops, and `64px` default.
   - Optionally pass `legend` entries on `wode_create_diagram` to document domain-specific symbol/edge meanings (or omit `legend` so Wode deterministically auto-scans used symbols and arrow styles into a bottom-left legend bar).

4. **Audit and resolve before finishing**
   - Inspect the layout audit block returned by `wode_create_diagram` (or run `wode_validate_diagram` on existing files).
   - Resolve every `⚠️` warning (column ordering, edge crossings, label collisions, narrow spacing) and regenerate until the audit reports `0 xung đột`.

## Reference

- Full multi-stage Human Gate + Exception Block JSON example: [01-content-production-pipeline-optimized.json](../../../docs/examples/01-content-production-pipeline-optimized.json)
- Detailed design conventions: [instructions.md](../../../mcp-server/instructions.md)
