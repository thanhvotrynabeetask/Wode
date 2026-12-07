/**
 * Deterministic geometric validator for Wode swimlane layouts.
 *
 * Operates purely on coordinates (no DOM, no headless browser) so the same
 * rules that guard a diagram can run inside a fast unit-test suite. The layout
 * engine and the exported MCP diagram share this contract.
 */

import { measureTextWidth, wrapTextToLines } from './textMetrics';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ValidatorNode {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Node heading, used by the wrap check (rule 5). */
  title?: string;
}

export interface ValidatorEdge {
  id: string;
  fromId: string;
  toId: string;
  /** Orthogonal polyline (first/last point are the node ports). */
  points: Point[];
  /** Absolute label pill bbox (top-left origin). Omit when the edge has no label. */
  labelBounds?: Rect;
}

export interface ValidatorFrame {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Node ids that belong to this stage frame. */
  nodeIds: string[];
}

export interface LayoutModel {
  nodes: ValidatorNode[];
  edges: ValidatorEdge[];
  frames?: ValidatorFrame[];
  /** Horizontal content padding inside a node card, in px (rule 5). */
  horizontalPadding?: number;
  /** Font size used for the node heading wrap (rule 5). */
  titleFontSize?: number;
}

export interface ValidationViolation {
  /** Which of the 5 checks fired (1..5). */
  rule: number;
  message: string;
  /** Ids of the offending nodes/edges/frames for easy debugging. */
  ids: string[];
}

export interface ValidationReport {
  ok: boolean;
  violations: ValidationViolation[];
}

const LABEL_SAFE_MARGIN = 6; // rule 1

function rectFromNode(n: ValidatorNode): Rect {
  return { x: n.x, y: n.y, width: n.width, height: n.height };
}

function rectsTooClose(a: Rect, b: Rect, margin: number): boolean {
  return (
    a.x < b.x + b.width + margin &&
    a.x + a.width + margin > b.x &&
    a.y < b.y + b.height + margin &&
    a.y + a.height + margin > b.y
  );
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function pointInRect(x: number, y: number, r: Rect): boolean {
  return x > r.x && x < r.x + r.width && y > r.y && y < r.y + r.height;
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function onSegment(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
  return (
    Math.min(ax, bx) <= cx && cx <= Math.max(ax, bx) &&
    Math.min(ay, by) <= cy && cy <= Math.max(ay, by)
  );
}

function segmentsIntersect(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number
): boolean {
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);

  if (o1 * o2 < 0 && o3 * o4 < 0) return true;
  if (o1 === 0 && onSegment(ax, ay, bx, by, cx, cy)) return true;
  if (o2 === 0 && onSegment(ax, ay, bx, by, dx, dy)) return true;
  if (o3 === 0 && onSegment(cx, cy, dx, dy, ax, ay)) return true;
  if (o4 === 0 && onSegment(cx, cy, dx, dy, bx, by)) return true;
  return false;
}

function segmentIntersectsRect(ax: number, ay: number, bx: number, by: number, r: Rect): boolean {
  if (pointInRect(ax, ay, r) || pointInRect(bx, by, r)) return true;
  const x2 = r.x + r.width;
  const y2 = r.y + r.height;
  return (
    segmentsIntersect(ax, ay, bx, by, r.x, r.y, x2, r.y) ||
    segmentsIntersect(ax, ay, bx, by, x2, r.y, x2, y2) ||
    segmentsIntersect(ax, ay, bx, by, x2, y2, r.x, y2) ||
    segmentsIntersect(ax, ay, bx, by, r.x, y2, r.x, r.y)
  );
}

function polylineIntersectsRect(points: Point[], r: Rect): boolean {
  for (let i = 0; i < points.length - 1; i++) {
    if (segmentIntersectsRect(points[i].x, points[i].y, points[i + 1].x, points[i + 1].y, r)) {
      return true;
    }
  }
  return false;
}

/** Rule 1: no two label pills collide (>= LABEL_SAFE_MARGIN of separation). */
function checkLabelOverlaps(edges: ValidatorEdge[]): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const labeled = edges.filter((e) => e.labelBounds);
  for (let i = 0; i < labeled.length; i++) {
    for (let j = i + 1; j < labeled.length; j++) {
      const a = labeled[i].labelBounds!;
      const b = labeled[j].labelBounds!;
      if (rectsTooClose(a, b, LABEL_SAFE_MARGIN)) {
        violations.push({
          rule: 1,
          message: `Label pill "${labeled[i].id}" overlaps label pill "${labeled[j].id}".`,
          ids: [labeled[i].id, labeled[j].id],
        });
      }
    }
  }
  return violations;
}

/** Rule 2: no path cuts another edge's label, or passes through an intermediate node body. */
function checkPathClearance(
  edges: ValidatorEdge[],
  nodes: ValidatorNode[]
): ValidationViolation[] {
  const violations: ValidationViolation[] = [];

  for (const e of edges) {
    if (e.points.length < 2) continue;

    // 2a. must not cross any other edge's label bbox.
    for (const other of edges) {
      if (other.id === e.id || !other.labelBounds) continue;
      if (polylineIntersectsRect(e.points, other.labelBounds)) {
        violations.push({
          rule: 2,
          message: `Path "${e.id}" cuts the label pill of "${other.id}".`,
          ids: [e.id, other.id],
        });
      }
    }

    // 2b. must not pierce a node it is not attached to.
    for (const n of nodes) {
      if (n.id === e.fromId || n.id === e.toId) continue;
      if (polylineIntersectsRect(e.points, rectFromNode(n))) {
        violations.push({
          rule: 2,
          message: `Path "${e.id}" passes through intermediate node "${n.id}".`,
          ids: [e.id, n.id],
        });
      }
    }
  }

  return violations;
}

/** Rule 3: no label pill touches or overlaps a node border. */
function checkLabelNodeClearance(
  edges: ValidatorEdge[],
  nodes: ValidatorNode[]
): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  for (const e of edges) {
    if (!e.labelBounds) continue;
    for (const n of nodes) {
      if (rectsOverlap(e.labelBounds, rectFromNode(n))) {
        violations.push({
          rule: 3,
          message: `Label pill "${e.id}" touches/overlaps node "${n.id}".`,
          ids: [e.id, n.id],
        });
      }
    }
  }
  return violations;
}

/** Rule 4: bottom of the lowest node sits 16..36 px above the stage frame bottom. */
function checkFrameBottomGap(frames: ValidatorFrame[], nodes: ValidatorNode[]): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  for (const f of frames) {
    const members = f.nodeIds
      .map((id) => nodeById.get(id))
      .filter((n): n is ValidatorNode => Boolean(n));
    if (members.length === 0) continue;

    let maxBottom = -Infinity;
    for (const n of members) maxBottom = Math.max(maxBottom, n.y + n.height);

    const gap = f.y + f.height - maxBottom;
    if (gap < 16 || gap > 36) {
      violations.push({
        rule: 4,
        message: `Frame "${f.id}" bottom gap is ${gap.toFixed(1)}px (expected 16..36).`,
        ids: [f.id],
      });
    }
  }
  return violations;
}

/** Rule 5: wrapped heading width never exceeds node width minus horizontal padding. */
function checkTextFit(
  nodes: ValidatorNode[],
  horizontalPadding: number,
  titleFontSize: number
): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  for (const n of nodes) {
    const title = (n.title ?? '').trim();
    if (!title) continue;
    const contentWidth = n.width - horizontalPadding;
    if (contentWidth <= 0) continue;

    // Word-boundary wrap only: an over-long unbreakable word must surface as overflow.
    const lines = wrapTextToLines(title, contentWidth, titleFontSize, false);
    let maxW = 0;
    for (const l of lines) maxW = Math.max(maxW, measureTextWidth(l, titleFontSize));
    if (maxW > contentWidth + 0.5) {
      violations.push({
        rule: 5,
        message: `Node "${n.id}" text is ${maxW.toFixed(1)}px wide but content width is ${contentWidth}px.`,
        ids: [n.id],
      });
    }
  }
  return violations;
}

/**
 * Rule 6 (advisory): detects edge-to-edge interior crossings and collinear
 * segment overlaps so topology / routing conflicts surface cleanly.
 */
export function detectEdgeConflicts(edges: ValidatorEdge[]): ValidationViolation[] {
  const violations: ValidationViolation[] = [];
  const EPS = 0.5;
  const MIN_OVERLAP_LEN = 8;

  const collinearOverlap = (a: Point, b: Point, c: Point, d: Point): boolean => {
    const abHoriz = Math.abs(a.y - b.y) <= EPS;
    const cdHoriz = Math.abs(c.y - d.y) <= EPS;
    if (abHoriz && cdHoriz && Math.abs(a.y - c.y) <= EPS) {
      const lo = Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x));
      const hi = Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
      return hi - lo >= MIN_OVERLAP_LEN;
    }
    const abVert = Math.abs(a.x - b.x) <= EPS;
    const cdVert = Math.abs(c.x - d.x) <= EPS;
    if (abVert && cdVert && Math.abs(a.x - c.x) <= EPS) {
      const lo = Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
      const hi = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
      return hi - lo >= MIN_OVERLAP_LEN;
    }
    return false;
  };

  for (let i = 0; i < edges.length; i++) {
    const ea = edges[i];
    if (ea.points.length < 2) continue;
    for (let j = i + 1; j < edges.length; j++) {
      const eb = edges[j];
      if (eb.points.length < 2) continue;

      let conflicted = false;
      for (let p = 0; p < ea.points.length - 1 && !conflicted; p++) {
        const a = ea.points[p];
        const b = ea.points[p + 1];
        for (let q = 0; q < eb.points.length - 1 && !conflicted; q++) {
          const c = eb.points[q];
          const d = eb.points[q + 1];
          const o1 = orient(a.x, a.y, b.x, b.y, c.x, c.y);
          const o2 = orient(a.x, a.y, b.x, b.y, d.x, d.y);
          const o3 = orient(c.x, c.y, d.x, d.y, a.x, a.y);
          const o4 = orient(c.x, c.y, d.x, d.y, b.x, b.y);
          if (o1 * o2 < 0 && o3 * o4 < 0) {
            violations.push({
              rule: 6,
              message: `Edge "${ea.id}" crosses edge "${eb.id}".`,
              ids: [ea.id, eb.id],
            });
            conflicted = true;
          } else if (collinearOverlap(a, b, c, d)) {
            violations.push({
              rule: 6,
              message: `Edge "${ea.id}" overlaps collinearly with edge "${eb.id}".`,
              ids: [ea.id, eb.id],
            });
            conflicted = true;
          }
        }
      }
    }
  }
  return violations;
}

/**
 * Runs all five checks against a canonical layout model and returns a report.
 * `ok` is true only when there are zero violations.
 */
export function validateLayout(model: LayoutModel): ValidationReport {
  const padding = model.horizontalPadding ?? 16;
  const fontSize = model.titleFontSize ?? 12;
  const frames = model.frames ?? [];

  const violations: ValidationViolation[] = [
    ...checkLabelOverlaps(model.edges),
    ...checkPathClearance(model.edges, model.nodes),
    ...checkLabelNodeClearance(model.edges, model.nodes),
    ...checkFrameBottomGap(frames, model.nodes),
    ...checkTextFit(model.nodes, padding, fontSize),
  ];

  return { ok: violations.length === 0, violations };
}

export const LAYOUT_RULES = {
  LABEL_SAFE_MARGIN,
  FRAME_BOTTOM_GAP_MIN: 16,
  FRAME_BOTTOM_GAP_MAX: 36,
  NODE_HORIZONTAL_PADDING: 16,
} as const;
