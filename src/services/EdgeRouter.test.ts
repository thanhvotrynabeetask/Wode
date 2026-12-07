import { describe, it, expect } from 'vitest';
import { routeEdges, RouterNode, RouteRequest } from './EdgeRouter';

describe('EdgeRouter cross-lane & multi-port routing', () => {
  it('routes cross-lane edge cleanly into target bottom when left approach has an in-row neighbor and keeps multi-port endpoints apart', () => {
    const nodes: RouterNode[] = [
      // Frame 1 bottom lane
      { id: 'review', x: 210, y: 260, width: 180, height: 76 },
      // Frame 2 top lane (2 columns)
      { id: 'g13', x: 500, y: 80, width: 180, height: 76 },
      { id: 'g45', x: 760, y: 80, width: 180, height: 76 },
      // Frame 3 top lane
      { id: 'phaseB', x: 1052, y: 80, width: 180, height: 76 },
    ];

    const requests: RouteRequest[] = [
      { key: 'review>g13', fromId: 'review', toId: 'g13', labelWidth: 50 },
      { key: 'review>g45', fromId: 'review', toId: 'g45', labelWidth: 50 },
      { key: 'g13>phaseB', fromId: 'g13', toId: 'phaseB', labelWidth: 46 },
      { key: 'g45>phaseB', fromId: 'g45', toId: 'phaseB', labelWidth: 46 },
    ];

    const routed = routeEdges(nodes, requests, { minX: 180, width: 1400, height: 420 });

    const reviewToG45 = routed.get('review>g45')!;
    const g45Node = nodes.find((n) => n.id === 'g45')!;
    const endPt = reviewToG45.points[reviewToG45.points.length - 1];
    // Should enter bottom center of g45 cleanly instead of squeezing between g13 and g45
    expect(endPt.y).toBe(g45Node.y + g45Node.height);
    expect(endPt.x).toBe(Math.round(g45Node.x + g45Node.width / 2));

    // Verify g13>phaseB and g45>phaseB arrive cleanly separated at phaseB.left
    const g13ToB = routed.get('g13>phaseB')!;
    const g45ToB = routed.get('g45>phaseB')!;
    const bEnd1 = g13ToB.points[g13ToB.points.length - 1];
    const bEnd2 = g45ToB.points[g45ToB.points.length - 1];
    expect(Math.abs(bEnd1.y - bEnd2.y)).toBeGreaterThanOrEqual(24);
  });
});
