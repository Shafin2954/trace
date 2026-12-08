import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { useTrace } from "@/lib/store";
import { fromHash, toHash } from "@/lib/geo/hash";
import type { Segment } from "@/types";

const seg = (id: string, mode: Segment["mode"] = "waypoint"): Segment => ({
  id,
  mode,
  profile: "walking",
  rawCoords: [
    [0, 0],
    [0.01, 0],
  ],
  snappedCoords: [
    [0, 0],
    [0.01, 0],
  ],
  distanceM: 1113,
});

describe("loop undo", () => {
  beforeEach(() => useTrace.getState().clear());

  it("brings back the route a generated loop replaced", () => {
    const s = useTrace.getState();
    s.addSegment(seg("a"));
    s.addSegment(seg("b"));
    s.setLoop(seg("loop1", "loop"));
    assert.deepEqual(useTrace.getState().segments.map((x) => x.id), ["loop1"]);
    useTrace.getState().undo();
    assert.deepEqual(useTrace.getState().segments.map((x) => x.id), ["a", "b"]);
  });

  it("steps back through shuffled loops one at a time", () => {
    const s = useTrace.getState();
    s.setLoop(seg("loop1", "loop"));
    s.setLoop(seg("loop2", "loop"));
    useTrace.getState().undo();
    assert.deepEqual(useTrace.getState().segments.map((x) => x.id), ["loop1"]);
    useTrace.getState().undo();
    assert.deepEqual(useTrace.getState().segments, []);
  });

  it("forgets replaced routes on clear", () => {
    const s = useTrace.getState();
    s.addSegment(seg("a"));
    s.setLoop(seg("loop1", "loop"));
    s.clear();
    assert.deepEqual(useTrace.getState().replaced, []);
  });
});

describe("share hash", () => {
  it("round-trips loop segments and still reads older links", () => {
    const hash = toHash([seg("x", "loop"), seg("y", "freehand"), seg("z")], "run", "mi", "dark");
    const back = fromHash(hash);
    assert.ok(back);
    assert.deepEqual(back.segments.map((s) => s.mode), ["loop", "freehand", "waypoint"]);
    assert.equal(back.activity, "run");
    assert.equal(back.units, "mi");
  });
});
