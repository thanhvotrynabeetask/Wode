# Wode Design System

Tokens and layout rules shared by the canvas renderer (`src/`) and the exported
diagram (`mcp-server/`). All spacing follows an **8px grid**; the layout engine
(`src/services/LayoutEngine.ts`) and the MCP engine (`mcp-server/src/engine.ts`)
both read from these values so the canvas and the printed/exported diagram stay
consistent.

## 1. Spacing grid (multiple of 8)

| Token | Value | Use |
| --- | --- | --- |
| `space-1` | 8px | Tight inner padding |
| `space-2` | 16px | Node horizontal padding (`NODE_H_PADDING`) |
| `space-3` | 24px | Frame title badge height / frame bottom padding |
| `space-4` | 32px | Comfortable gaps |
| `space-5` | 48px | Minimum bidirectional axis offset |

Layout-specific constants (defined in `LayoutEngine.ts` / `engine.ts`):

| Constant | Value | Purpose |
| --- | --- | --- |
| `NODE_H_PADDING` | 16px | Content width = node width − this |
| `SWIMLANE_GAP` | 112px | Vertical gap between adjacent swimlanes (spec: 110–120px) so bidirectional arrows have room |
| `FRAME_PADDING_X` | 20px | Stage frame horizontal padding |
| `FRAME_PADDING_TOP` | 20px | Stage frame top padding |
| `FRAME_PADDING_BOTTOM` | 24px | Stage frame bottom padding (validator: node bottom → frame bottom ∈ [16, 36]px) |
| `FRAME_BADGE_HEIGHT` | 24px | Stage title badge height reserved above the top node |
| `BIDIRECTIONAL_MIN_AXIS_OFFSET` | 48px | Minimum separation of the two axes of a bidirectional pair |

## 2. Color tokens

### Light mode

| Token | Value | Use |
| --- | --- | --- |
| `surface` | `#FFFFFF` | Canvas / card background |
| `surface-alt` | `#F8FAFC` | Alternate swimlane band |
| `border` | `#E2E8F0` | Card / swimlane border |
| `text-primary` | `#1E293B` | Node title |
| `text-secondary` | `#64748B` | Node note, edge labels |
| `edge` | `#64748B` | Standard flow |
| `edge-macro` | `#6366F1` | Inter-stage macro flow |
| `frame-stroke` | `#94A3B8` | Stage frame border |

### Dark mode

| Token | Value | Use |
| --- | --- | --- |
| `surface` | `#1E293B` | Canvas / card background |
| `surface-alt` | `#131D31` | Alternate swimlane band |
| `border` | `#334155` | Card / swimlane border |
| `text-primary` | `#F1F5F9` | Node title |
| `text-secondary` | `#94A3B8` | Node note, edge labels |
| `edge` | `#94A3B8` | Standard flow |
| `edge-macro` | `#818CF8` | Inter-stage macro flow |
| `frame-stroke` | `#475569` | Stage frame border |

### Role / flow colours

| Meaning | Light | Dark |
| --- | --- | --- |
| AI lane (agent / automation) | `#3B82F6` (blue) | same hue, higher contrast on dark |
| Human review gate | `#F59E0B` (amber) | same hue |
| Main flow | `#64748B` / `#6366F1` macro | `#94A3B8` / `#818CF8` |
| Warning / revision (return edge) | dashed `#EF4444`-family accent | dashed, brighter |

All colours keep **WCAG AA contrast** on both surfaces so printed/PDF output
stays legible (text ≥ 4.5:1, borders ≥ 3:1).

## 3. Typography & sizing

| Element | Size | Weight | Line height |
| --- | --- | --- | --- |
| Node title | 12px | 700 | 16px |
| Node note / label | 11px | 400 | 14px |
| Edge message pill | 10px | 600 | 20px pill height |
| Frame title badge | 11px | 700 | 24px badge |
| Swimlane role name | 11px | 700 | 15px |

- **Node heading** ≤ 35 characters; wraps by word within `node.width − NODE_H_PADDING`.
- **Edge label** 2–3 words (e.g. “Gửi duyệt”, not “trình duyệt”).
- Default node width 175px (canvas) / 220px (MCP export); min node height 64px.

## 4. Radius, shadow, max-width

| Token | Value |
| --- | --- |
| Node radius | 8px (standard), 10px (storage), 20px (mediator) |
| Frame radius | 12px |
| Label pill radius | 10px |
| Card shadow (light) | `drop-shadow(0 2px 4px rgba(0,0,0,0.08))` |
| Card shadow (dark) | role-coloured glow (`drop-shadow(0 0 8px <role>66)`) |
| Node max content width | `node.width − NODE_H_PADDING` (text wraps, never overflows) |

## 5. Layout rules (validated)

`src/services/layoutValidator.ts` enforces these on coordinates (no browser):

1. No two edge label pills overlap (≥ 6px safe margin).
2. No path crosses another edge's label, or pierces an intermediate node.
3. No label pill touches/overlaps a node border.
4. Lowest node bottom → stage frame bottom ∈ [16px, 36px].
5. Wrapped heading width ≤ `node.width − NODE_H_PADDING`.

The layout engine keeps the export and the canvas in sync with these rules, so
`npm test` (Vitest) doubles as a regression guard for the diagram geometry.
