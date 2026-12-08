import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { retraceRatio, trimSpurs } from "@/lib/geo/spurs";
import { destination, haversine, lineLength } from "@/lib/geo/distance";
import type { LngLat } from "@/types";

// A short east-west street with points every ~85 m.
const A: LngLat = [0, 0];
const B: LngLat = [0.001, 0];
const C: LngLat = [0.002, 0];
const D: LngLat = [0.003, 0];
const N: LngLat = [0.002, 0.001]; // a side street off C

describe("trimSpurs", () => {
  it("cuts an out-and-back to a waypoint", () => {
    assert.deepEqual(trimSpurs([A, B, C, N, C, D]), [A, B, C, D]);
  });

  it("cuts nested reversals in one go", () => {
    assert.deepEqual(trimSpurs([A, B, C, D, C, B, N]), [A, B, N]);
  });

  it("keeps a lollipop (leave and return by the same street)", () => {
    const lollipop: LngLat[] = [A, B, C, N, [0.003, 0.001], D, C, B, A];
    assert.deepEqual(trimSpurs(lollipop), lollipop);
  });

  it("keeps spurs longer than maxSpurM", () => {
    const route: LngLat[] = [A, B, C, N, C, D];
    // The spur C→N→C is ~220 m out and back.
    assert.deepEqual(trimSpurs(route, 100), route);
    assert.deepEqual(trimSpurs(route, 300), [A, B, C, D]);
  });

  it("tolerates slightly different vertices on the way back", () => {
    const nearlyC: LngLat = [0.00201, 0.00001];
    assert.deepEqual(trimSpurs([A, B, C, N, nearlyC, D]), [A, B, C, D]);
  });

  it("drops consecutive duplicates", () => {
    assert.deepEqual(trimSpurs([A, A, B, B, C]), [A, B, C]);
  });
});

describe("retraceRatio", () => {
  it("is 0 for a clean loop and 1 for a pure out-and-back", () => {
    assert.equal(retraceRatio([A, B, N, A]), 0);
    assert.equal(retraceRatio([A, B, C, B, A]), 1);
  });

  it("measures the shared stretch of a lollipop", () => {
    const r = retraceRatio([A, B, C, N, B, A]);
    const shared = 2 * haversine(A, B);
    assert.ok(Math.abs(r - shared / lineLength([A, B, C, N, B, A])) < 1e-9);
  });
});

describe("destination", () => {
  it("travels the requested distance on the requested bearing", () => {
    const origin: LngLat = [-73.9857, 40.7484];
    for (const bearing of [0, 45, 90, 200, 315]) {
      const p = destination(origin, bearing, 1500);
      assert.ok(Math.abs(haversine(origin, p) - 1500) < 0.01);
    }
    const north = destination(origin, 0, 1000);
    assert.ok(Math.abs(north[0] - origin[0]) < 1e-9 && north[1] > origin[1]);
  });
});
