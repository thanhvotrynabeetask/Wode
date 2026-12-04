/**
 * Bridges the app's `LayoutResult` into the canonical model consumed by
 * `validateLayout`, so the layout engine output can be validated in unit tests
 * without a browser. Kept separate so the validator stays a pure, dependency-free
 * geometry module.
 */

import { LayoutResult } from './LayoutEngine';
import { LayoutModel, ValidatorNode, ValidatorEdge, ValidatorFrame } from './layoutValidator';
import { labelPillSize } from './textMetrics';

export function toValidatorModel(layout: LayoutResult): LayoutModel {
  const nodes: ValidatorNode[] = layout.nodes.map((n) => ({
    id: n.instanceId,
    x: n.x,
    y: n.y,
    width: n.width,
    height: n.height,
    title: n.title,
  }));

  const edges: ValidatorEdge[] = layout.edges.map((e) => {
    let labelBounds: { x: number; y: number; width: number; height: number } | undefined;
    if (e.label) {
      const size = labelPillSize(e.label);
      labelBounds = {
        x: e.labelX - size.width / 2,
        y: e.labelY - size.height / 2,
        width: size.width,
        height: size.height,
      };
    }
    return {
      id: e.id,
      fromId: e.fromInstanceId,
      toId: e.toInstanceId,
      points: e.points,
      labelBounds,
    };
  });

  const frames: ValidatorFrame[] = layout.frames.map((f) => ({
    id: f.frameId,
    x: f.x,
    y: f.y,
    width: f.width,
    height: f.height,
    nodeIds: layout.nodes.filter((n) => n.frameId === f.frameId).map((n) => n.instanceId),
  }));

  return { nodes, edges, frames };
}
