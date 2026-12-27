import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { closeRing, generateLoop, nextRadii, placeLoop, shapeFromSeed, sharedRatio, type RouteFn } from "@/lib/loop/generate";
import { haversine, lineLength } from "@/lib/geo/distance";
import { ServiceError } from "@/lib/mapbox/client";
import type { LngLat } from "@/types";

const START: LngLat = [-0.0553, 51.545];

/** A street-grid city: every leg goes east-west first, then north-south. */
const gridRouter: RouteFn = async (coords) => {
  const geometry: LngLat[] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const [a, b] = [coords[i - 1], coords[i]];
    geometry.push([b[0], a[1]], b);
  }
  return { geometry };
};

describe("placeLoop", () => {
  it("starts and ends at the start, with vertices around the circle", () => {
    const shape = shapeFromSeed(7);
    const pts = placeLoop(START, shape, 800);
    assert.deepEqual(pts[0], START);
    assert.deepEqual(pts[pts.length - 1], START);
    assert.ok(pts.length === 5 || pts.length === 6);
    for (const p of pts.slice(1, -1)) {
      const fromStart = haversine(START, p);
      assert.ok(fromStart > 100 && fromStart < 2 * 800 * 1.15 + 1, `vertex ${fromStart} m from start`);
    }
  });
});

describe("closeRing", () => {
  it("snaps a near-miss end onto the start and leaves closed rings alone", () => {
    const ring: LngLat[] = [START, [START[0] + 0.01, START[1]], START];
    assert.equal(closeRing(ring), ring);
    const nearly: LngLat[] = [START, [START[0] + 0.01, START[1]], [START[0] + 0.0001, START[1]]];
    assert.deepEqual(closeRing(nearly).at(-1), START);
  });
});

describe("nextRadii", () => {
  it("interpolates between samples either side of the target", () => {
    const [r] = nextRadii(
      [
        { r: 1000, distanceM: 4000 },
        { r: 1500, distanceM: 6000 },
      ],
      5000,
    );
    assert.equal(r, 1250);
  });

  it("scales proportionally (and with a damped step) from one side", () => {
    const [full, damped] = nextRadii([{ r: 1000, distanceM: 4000 }], 5000);
    assert.equal(full, 1250);
    assert.ok(damped > 1000 && damped < 1250);
  });
});

describe("generateLoop", () => {
  for (const targetM of [2000, 5000, 12000]) {
    it(`lands within 4% of ${targetM / 1000} km on a street grid`, async () => {
      for (let seed = 1; seed <= 8; seed++) {
        const loop = await generateLoop({ start: START, targetM, seed, route: gridRouter });
        assert.ok(Math.abs(loop.errorRatio) <= 0.04, `seed ${seed}: ${(loop.errorRatio * 100).toFixed(1)}%`);
        assert.ok(Math.abs(lineLength(loop.geometry) - loop.distanceM) < 1e-6);
        assert.deepEqual(loop.geometry[0], START);
        assert.deepEqual(loop.geometry.at(-1), START);
        assert.ok(loop.calls <= 12);
      }
    });
  }

  it("is deterministic for a given seed", async () => {
    const a = await generateLoop({ start: START, targetM: 5000, seed: 42, route: gridRouter });
    const b = await generateLoop({ start: START, targetM: 5000, seed: 42, route: gridRouter });
    assert.deepEqual(a, b);
  });

  it("routes around directions that fail (e.g. the sea is east)", async () => {
    const seaEast: RouteFn = async (coords) => {
      if (coords.some((c) => c[0] > START[0] + 0.004)) throw new Error("Route error: 404");
      return gridRouter(coords);
    };
    for (let seed = 1; seed <= 5; seed++) {
      const loop = await generateLoop({ start: START, targetM: 5000, seed, route: seaEast });
      assert.ok(loop.controlPoints.every((c) => c[0] <= START[0] + 0.004));
      assert.ok(Math.abs(loop.errorRatio) <= 0.1, `seed ${seed}: ${(loop.errorRatio * 100).toFixed(1)}%`);
    }
  });

  it("explains itself when nothing is routable", async () => {
    const nowhere: RouteFn = async () => {
      throw new Error("Route error: 404");
    };
    await assert.rejects(
      generateLoop({ start: START, targetM: 5000, seed: 1, route: nowhere }),
      /Couldn't find a loop from here/,
    );
  });

  it("offers different loops of about the right length", async () => {
    let offered = 0;
    for (let seed = 1; seed <= 8; seed++) {
      let calls = 0;
      const route: RouteFn = (coords) => (calls++, gridRouter(coords));
      const loop = await generateLoop({ start: START, targetM: 5000, seed, route });
      const all = [loop, ...loop.alternatives];
      offered += all.length;
      assert.ok(calls <= 15, `${calls} calls`);
      for (const [i, a] of all.entries()) {
        assert.ok(Math.abs(a.errorRatio) <= 0.12);
        for (const b of all.slice(i + 1)) assert.ok(sharedRatio(b.geometry, a.geometry) <= 0.55);
      }
    }
    assert.ok(offered >= 20, `only ${offered} loops over 8 searches`);
  });

  it("gives up straight away, with the real reason, when the service is down", async () => {
    let calls = 0;
    const down: RouteFn = async () => {
      calls++;
      throw new ServiceError("The routing service had a problem. Try again.");
    };
    await assert.rejects(generateLoop({ start: START, targetM: 5000, seed: 1, route: down }), /had a problem/);
    assert.equal(calls, 3);
  });

  it("stops when aborted", async () => {
    const ac = new AbortController();
    const route: RouteFn = async (coords) => {
      ac.abort();
      return gridRouter(coords);
    };
    await assert.rejects(
      generateLoop({ start: START, targetM: 5000, seed: 1, route, signal: ac.signal }),
      (err: Error) => err.name === "AbortError",
    );
  });

  it("rejects a non-positive target", async () => {
    await assert.rejects(generateLoop({ start: START, targetM: 0, seed: 1, route: gridRouter }));
  });
});
