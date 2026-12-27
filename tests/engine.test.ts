import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { LngLat } from "@/types";
import { haversine } from "@/lib/geo/distance";
import * as engine from "@/lib/route/engine";
import { isClosed, mergedLine, routeEnd, routeStart, totalDistance } from "@/lib/route/edit";
import { useTrace } from "@/lib/store";
import { at, densify, resetStore, seg } from "./helpers";

const realFetch = globalThis.fetch;
const get = useTrace.getState;

/** Fake /api: routes are straight lines. `delays` are used up one per request. */
function fakeApi({ delays = [] as number[], fail = 0 } = {}) {
  const calls: { path: string; coordinates: LngLat[] }[] = [];
  globalThis.fetch = (async (path: string, init: RequestInit) => {
    const { coordinates } = JSON.parse(init.body as string) as { coordinates: LngLat[] };
    calls.push({ path, coordinates });
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, delays.shift() ?? 0);
      init.signal?.addEventListener("abort", () => {
        clearTimeout(t);
        reject(new DOMException("Aborted", "AbortError"));
      });
    });
    if (fail) return Response.json({ error: "The routing service had a problem. Try again." }, { status: fail });
    if (path === "/api/match") {
      return Response.json({
        pieces: [{ coords: densify(coordinates), confidence: 0.9 }],
        points: coordinates.map((c) => ({ piece: 0, at: c })),
      });
    }
    return Response.json({ geometry: densify(coordinates) });
  }) as typeof fetch;
  return calls;
}

const contiguous = () => {
  const { segments } = get();
  for (let i = 1; i < segments.length; i++) {
    assert.ok(haversine(segments[i].coords[0], segments[i - 1].coords.at(-1)!) < 0.02);
  }
};

beforeEach(resetStore);
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("adding points", () => {
  it("keeps quick taps in order even when responses arrive out of order", async () => {
    fakeApi({ delays: [30, 5, 1] });
    await Promise.all([at(0, 0), at(500, 0), at(500, 500), at(0, 500)].map((p) => engine.addPoint(p)));
    assert.equal(get().segments.length, 3);
    contiguous();
    assert.ok(Math.abs(totalDistance(get().segments) - 1500) < 5);
    assert.equal(get().pending, 0);
  });

  it("shows the first tap as a pin that can be undone", async () => {
    fakeApi();
    await engine.addPoint(at(0, 0));
    assert.deepEqual(get().pin, at(0, 0));
    engine.undo();
    assert.equal(get().pin, null);
  });

  it("doesn't bring a leg back after clear", async () => {
    fakeApi({ delays: [20] });
    await engine.addPoint(at(0, 0));
    const pending = engine.addPoint(at(500, 0));
    await new Promise((r) => setTimeout(r, 5));
    engine.clearRoute();
    await pending;
    assert.equal(get().segments.length, 0);
    assert.equal(get().pin, null);
    assert.equal(get().notice?.tone, "info");
  });

  it("treats undo as cancel while a leg is still routing", async () => {
    fakeApi({ delays: [0, 20] });
    await engine.addPoint(at(0, 0));
    await engine.addPoint(at(500, 0));
    const pending = engine.addPoint(at(900, 0));
    await new Promise((r) => setTimeout(r, 5));
    engine.undo();
    await pending;
    assert.equal(get().segments.length, 1);
    engine.undo();
    assert.equal(get().segments.length, 0);
    assert.deepEqual(get().pin, at(0, 0));
  });

  it("reports a failure and leaves the route alone", async () => {
    fakeApi();
    await engine.addPoint(at(0, 0));
    await engine.addPoint(at(500, 0));
    fakeApi({ fail: 502 });
    await engine.addPoint(at(900, 0));
    assert.equal(get().segments.length, 1);
    assert.equal(get().notice?.tone, "error");
    assert.equal(get().pending, 0);
  });
});

describe("history", () => {
  it("redoes, and brings back a cleared route", async () => {
    fakeApi();
    await engine.addPoint(at(0, 0));
    await engine.addPoint(at(500, 0));
    engine.clearRoute();
    engine.undo();
    assert.equal(get().segments.length, 1);
    engine.undo();
    engine.redo();
    assert.equal(get().segments.length, 1);
  });
});

describe("editing the middle", () => {
  beforeEach(() => {
    get().set({ segments: [seg("waypoint", [0, 0], [1000, 0]), seg("waypoint", [1000, 0], [2000, 0]), seg("waypoint", [2000, 0], [3000, 0])] });
  });

  it("moves a point and re-routes only its neighbours", async () => {
    fakeApi();
    const untouched = get().segments[2];
    await engine.moveAnchor(1, at(1000, 400));
    assert.equal(get().segments.at(-1), untouched);
    contiguous();
    assert.ok(mergedLine(get().segments).some((p) => haversine(p, at(1000, 400)) < 1));
  });

  it("removes a point and joins its neighbours", async () => {
    fakeApi();
    await engine.moveAnchor(1, at(1000, 400));
    await engine.removeAnchor(1);
    assert.equal(get().segments.length, 2);
    assert.ok(Math.abs(totalDistance(get().segments) - 3000) < 5);
  });

  it("bends a leg by its line", async () => {
    fakeApi();
    await engine.bendRoute(1500, at(1500, 0), at(1500, 300));
    assert.equal(get().segments.length, 4);
    contiguous();
  });

  it("keeps the rest of a hand-drawn shape when part of it is bent", async () => {
    fakeApi();
    const drawn = seg("freehand", [0, 0], [1000, 0], [1000, 1000], [2000, 1000], [2000, 0]);
    get().set({ segments: [drawn] });
    await engine.bendRoute(500, at(500, 0), at(500, 60));
    const line = mergedLine(get().segments);
    for (const corner of [at(1000, 0), at(1000, 1000), at(2000, 1000)]) {
      assert.ok(line.some((p) => haversine(p, corner) < 1), "corner kept");
    }
    contiguous();
  });

  it("moves both ends when the start of a loop is dragged", async () => {
    fakeApi();
    get().set({ segments: [seg("loop", [0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0])] });
    await engine.moveAnchor(0, at(-200, -100));
    assert.ok(isClosed(get().segments));
    assert.ok(haversine(routeStart(get().segments)!, at(-200, -100)) < 1);
    assert.ok(mergedLine(get().segments).some((p) => haversine(p, at(1000, 1000)) < 1));
  });
});

describe("strokes", () => {
  it("joins a second stroke to the end of the route by road", async () => {
    const calls = fakeApi();
    get().set({ segments: [seg("waypoint", [0, 0], [500, 0])] });
    await engine.addStroke([at(900, 300), at(1100, 300), at(1500, 300)], 2);
    contiguous();
    assert.ok(calls.some((c) => c.path === "/api/route" && haversine(c.coordinates[0], at(500, 0)) < 1));
  });

  it("replaces the stretch it was drawn over, whichever way it was drawn", async () => {
    for (const flip of [false, true]) {
      resetStore();
      fakeApi();
      get().set({ segments: [seg("waypoint", [0, 0], [4000, 0])] });
      const detour = densify([at(1000, 0), at(1000, 600), at(2000, 600), at(2000, 0)]);
      await engine.addStroke(flip ? detour.reverse() : detour, 2);
      const { segments } = get();
      contiguous();
      assert.ok(haversine(routeStart(segments)!, at(0, 0)) < 1);
      assert.ok(haversine(routeEnd(segments)!, at(4000, 0)) < 1);
      const total = totalDistance(segments);
      assert.ok(Math.abs(total - 5200) < 150, `total ${total}`);
      assert.ok(!mergedLine(segments).some((p) => haversine(p, at(1500, 0)) < 200), "old stretch is gone");
    }
  });
});

describe("shape tools", () => {
  it("closes a loop exactly once however often it is pressed", async () => {
    fakeApi();
    get().set({ segments: [seg("waypoint", [0, 0], [1000, 0], [1000, 500])] });
    await Promise.all([engine.backToStart(), engine.backToStart()]);
    assert.equal(get().segments.length, 2);
    assert.ok(isClosed(get().segments));
  });

  it("goes out and back along the same roads", async () => {
    get().set({ segments: [seg("waypoint", [0, 0], [1000, 0])] });
    await engine.outAndBack();
    assert.ok(Math.abs(totalDistance(get().segments) - 2000) < 5);
    assert.ok(isClosed(get().segments));
  });
});

describe("redrawing across the start of a loop", () => {
  for (const [name, stroke] of [
    ["the way it runs", [at(0, 120), at(60, 60), at(120, 0)]],
    ["backwards", [at(120, 0), at(60, 60), at(0, 120)]],
  ] as [string, LngLat[]][]) {
    it(`replaces only the corner, drawn ${name}`, async () => {
      fakeApi();
      useTrace.setState({ segments: [seg("loop", [0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0])] });
      await engine.addStroke(stroke, 1);
      const { segments } = get();
      const total = totalDistance(segments);
      assert.ok(total > 3850 && total < 3990, `${total}`);
      assert.ok(isClosed(segments));
      assert.ok(haversine(routeStart(segments)!, at(60, 60)) < 15, "starts where the new line passes the old start");
      contiguous();
    });
  }
});

describe("when something can't be routed", () => {
  it("doesn't join a stroke with a straight line because the service is down", async () => {
    fakeApi();
    await engine.addStroke([at(0, 0), at(300, 0)], 1);
    const before = get().segments;
    const ok = globalThis.fetch;
    globalThis.fetch = (async (path: string, init: RequestInit) =>
      path === "/api/route" ? Response.json({ error: "Too many requests." }, { status: 429 }) : ok(path, init)) as typeof fetch;
    await engine.addStroke([at(2000, 0), at(2300, 0)], 1);
    assert.equal(get().segments, before);
    assert.equal(get().notice?.text, "Too many requests.");
  });

  it("won't invent a line to a stroke that can't be reached, but offers a new route there", async () => {
    fakeApi();
    await engine.addStroke([at(0, 0), at(300, 0)], 1);
    const before = get().segments;
    const ok = globalThis.fetch;
    globalThis.fetch = (async (path: string, init: RequestInit) =>
      path === "/api/route" ? Response.json({ error: "No route." }, { status: 404 }) : ok(path, init)) as typeof fetch;
    await engine.addStroke([at(2000, 0), at(2300, 0)], 1);
    assert.equal(get().segments, before);
    await get().notice!.action!.run();
    assert.ok(Math.abs(totalDistance(get().segments) - 300) < 5);
    assert.ok(haversine(routeStart(get().segments)!, at(2000, 0)) < 5);
    engine.undo();
    assert.equal(get().segments, before);
  });

  it("doesn't join places far apart", async () => {
    const calls = fakeApi();
    await engine.addStroke([at(0, 0), at(300, 0)], 1);
    const n = calls.length;
    await engine.addStroke([at(900_000, 0), at(900_300, 0)], 1);
    assert.equal(calls.length, n);
    assert.match(get().notice!.text, /long way/);
    assert.ok(totalDistance(get().segments) < 310);
  });

  it("keeps the message when a later tap succeeds", async () => {
    fakeApi();
    await engine.addPoint(at(0, 0));
    const ok = globalThis.fetch;
    let n = 0;
    globalThis.fetch = (async (path: string, init: RequestInit) =>
      n++ === 0 ? Response.json({ error: "No route." }, { status: 404 }) : ok(path, init)) as typeof fetch;
    await Promise.all([engine.addPoint(at(500, 0)), engine.addPoint(at(900, 0))]);
    assert.equal(get().segments.length, 1);
    assert.equal(get().notice?.text, "No route.");
  });
});

describe("what undo leaves alone", () => {
  it("keeps a name given since", async () => {
    fakeApi();
    for (const p of [at(0, 0), at(500, 0), at(900, 0)]) await engine.addPoint(p);
    get().set({ name: "Sunday" });
    engine.undo();
    assert.equal(get().segments.length, 1);
    assert.equal(get().name, "Sunday");
  });

  it("restores the name and activity from before another route was opened", async () => {
    fakeApi();
    useTrace.setState({ segments: [seg("loop", [0, 0], [500, 0])], name: "Mine", activity: "run" });
    engine.loadRoute({ segments: [seg("loop", [9000, 0], [9500, 0])], name: "Ride", activity: "bike" });
    assert.deepEqual(get().loopStart, at(9000, 0));
    engine.undo();
    assert.equal(get().name, "Mine");
    assert.equal(get().activity, "run");
    engine.redo();
    assert.equal(get().name, "Ride");
    assert.equal(get().activity, "bike");
  });
});

describe("where a stroke joins on", () => {
  const cases: [string, LngLat[], LngLat, LngLat][] = [
    ["drawn on from the finish", [at(1000, 0), at(1000, 500)], at(0, 0), at(1000, 500)],
    ["drawn in to the finish", [at(1000, 500), at(1000, 0)], at(0, 0), at(1000, 500)],
    ["drawn out from the start", [at(0, 0), at(0, 500)], at(0, 500), at(1000, 0)],
    ["drawn in to the start", [at(0, 500), at(0, 0)], at(0, 500), at(1000, 0)],
  ];
  for (const [name, stroke, start, end] of cases) {
    it(name, async () => {
      fakeApi();
      useTrace.setState({ segments: [seg("freehand", [0, 0], [1000, 0])] });
      await engine.addStroke(stroke, 1);
      const { segments } = get();
      assert.ok(Math.abs(totalDistance(segments) - 1500) < 10, `${totalDistance(segments)}`);
      assert.ok(haversine(routeStart(segments)!, start) < 5);
      assert.ok(haversine(routeEnd(segments)!, end) < 5);
      contiguous();
    });
  }

  it("closes the loop when drawn from the finish back to the start", async () => {
    fakeApi();
    useTrace.setState({ segments: [seg("freehand", [0, 0], [1000, 0], [1000, 1000])] });
    await engine.addStroke([at(1000, 1000), at(0, 1000), at(0, 10)], 1);
    assert.ok(isClosed(get().segments));
  });

  it("says when it had to add a lot of road", async () => {
    fakeApi();
    await engine.addStroke([at(0, 0), at(300, 0)], 1);
    await engine.addStroke([at(3000, 0), at(3300, 0)], 1);
    assert.match(get().notice!.text, /Added 2\.70 km/);
  });
});

describe("a point on the line", () => {
  it("goes in without moving the line or asking for a route", () => {
    const calls = fakeApi();
    useTrace.setState({ segments: [seg("waypoint", [0, 0], [1000, 0]), seg("waypoint", [1000, 0], [1000, 1000])] });
    const line = mergedLine(get().segments).length;
    assert.equal(engine.insertPoint(1400), 2);
    assert.equal(get().segments.length, 3);
    assert.ok(Math.abs(totalDistance(get().segments) - 2000) < 1);
    assert.equal(mergedLine(get().segments).length, line + 1);
    assert.equal(calls.length, 0);
    contiguous();
  });
});

describe("the saved route being edited", () => {
  it("is let go of when undo goes back to a different route", () => {
    useTrace.setState({ segments: [seg("loop", [0, 0], [500, 0])] });
    engine.loadRoute({ segments: [seg("loop", [9000, 0], [9500, 0])], name: "Ride", activity: "bike" }, "id-1");
    assert.equal(get().savedId, "id-1");
    engine.undo();
    assert.equal(get().savedId, null);
  });
});
