import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { LngLat } from "@/types";
import { haversine, lineLength } from "@/lib/geo/distance";
import { rdpSimplify } from "@/lib/geo/sampling";
import { assemble, chunkWithOverlap, CHUNK, NoRoadError, OVERLAP, traceStroke, type StrokeServices } from "@/lib/route/stroke";
import { at, densify, line } from "./helpers";

const straight: StrokeServices["route"] = async (points) => ({ geometry: densify(points) });
/** Matches perfectly, with road vertices `step` metres apart. */
const matcher =
  (step: number): StrokeServices["match"] =>
  async (points) => ({
    pieces: [{ coords: densify(points, step), confidence: 0.95 }],
    points: points.map((p) => ({ piece: 0, at: p })),
  });

const biggestStep = (c: LngLat[]) => Math.max(...c.slice(1).map((p, i) => haversine(c[i], p)));
/** An S-bend long enough to need several matching requests. */
const long = densify(Array.from({ length: 60 }, (_, i) => at(i * 150, Math.sin(i / 6) * 900)), 20);

describe("tracing a stroke", () => {
  for (const step of [8, 200]) {
    it(`stitches chunks without jumps when road vertices are ${step} m apart`, async () => {
      const { coords } = await traceStroke(long, 2, { match: matcher(step), route: straight });
      const drawn = lineLength(long);
      assert.ok(Math.abs(lineLength(coords) - drawn) / drawn < 0.02, `${lineLength(coords)} vs ${drawn}`);
      assert.ok(biggestStep(coords) < 60, `biggest step ${biggestStep(coords)}`);
    });
  }

  it("keeps every matched piece and routes across the gap", async () => {
    const stroke = densify([at(0, 0), at(3000, 0)]);
    const match: StrokeServices["match"] = async (points) => {
      const cutA = Math.floor(points.length * 0.3);
      const cutB = Math.floor(points.length * 0.7);
      return {
        pieces: [
          { coords: points.slice(0, cutA + 1), confidence: 0.9 },
          { coords: points.slice(cutB), confidence: 0.9 },
        ],
        points: points.map((p, i) => (i <= cutA ? { piece: 0, at: p } : i >= cutB ? { piece: 1, at: p } : null)),
      };
    };
    const { coords } = await traceStroke(stroke, 2, { match, route: straight });
    assert.ok(Math.abs(lineLength(coords) - 3000) < 30);
  });

  it("doesn't lose the ends when only the middle matches", async () => {
    const stroke = densify([at(0, 0), at(3000, 0)]);
    const match: StrokeServices["match"] = async (points) => {
      const [a, b] = [Math.floor(points.length * 0.4), Math.floor(points.length * 0.5)];
      return {
        pieces: [{ coords: points.slice(a, b + 1), confidence: 0.9 }],
        points: points.map((p, i) => (i >= a && i <= b ? { piece: 0, at: p } : null)),
      };
    };
    const { coords } = await traceStroke(stroke, 2, { match, route: straight });
    assert.ok(lineLength(coords) > 2900);
  });

  it("falls back to routing through the corners when matching wanders", async () => {
    const stroke = densify([at(0, 0), at(1000, 0), at(1000, 1000)]);
    const match: StrokeServices["match"] = async (points) => ({
      pieces: [{ coords: densify([at(0, 0), at(0, 4000), at(1000, 1000)]), confidence: 0.001 }],
      points: points.map(() => ({ piece: 0, at: at(0, 0) })),
    });
    const { coords, faithful } = await traceStroke(stroke, 2, { match, route: straight });
    assert.ok(faithful);
    assert.ok(Math.abs(lineLength(coords) - 2000) < 100);
  });

  it("drops a few steps up a side street, but keeps an out-and-back that was drawn", async () => {
    const route = async (pts: LngLat[]) => ({ geometry: densify(pts) });
    const matched = (coords: LngLat[]) => async (pts: LngLat[]) => ({
      pieces: [{ coords, confidence: 0.9 }],
      points: pts.map((p) => ({ piece: 0, at: p })),
    });
    const stub = densify(line([0, 0], [500, 0], [500, 40], [500, 0], [1000, 0]), 20);
    const a = await traceStroke(line([0, 0], [1000, 0]), 2, { match: matched(stub), route });
    assert.ok(Math.abs(lineLength(a.coords) - 1000) < 2, `${lineLength(a.coords)}`);
    const meant = line([0, 0], [500, 0], [500, 200], [500, 0], [1000, 0]);
    const b = await traceStroke(meant, 2, { match: matched(densify(meant, 20)), route });
    assert.ok(Math.abs(lineLength(b.coords) - 1400) < 2, `${lineLength(b.coords)}`);
  });

  it("says so when there is no road", async () => {
    const none: StrokeServices = {
      match: async (points) => ({ pieces: [], points: points.map(() => null) }),
      route: async () => {
        throw new Error("no route");
      },
    };
    await assert.rejects(traceStroke(long, 2, none), NoRoadError);
  });
});

describe("chunks", () => {
  it("covers every point, with overlaps", () => {
    const chunks = chunkWithOverlap(long, CHUNK, OVERLAP);
    assert.ok(chunks.every((c) => c.points.length <= CHUNK && c.points.length > OVERLAP - 1));
    assert.deepEqual(chunks.at(-1)!.points.at(-1), long.at(-1));
    for (let i = 1; i < chunks.length; i++) assert.equal(chunks[i].from, chunks[i - 1].from + CHUNK - OVERLAP);
  });

  it("copes with a chunk that matched nothing", () => {
    const chunks = chunkWithOverlap(long.slice(0, 150), CHUNK, OVERLAP);
    const pieces = assemble(chunks, [
      { pieces: [{ coords: chunks[0].points, confidence: 1 }], points: chunks[0].points.map((p) => ({ piece: 0, at: p })) },
      { pieces: [], points: chunks[1].points.map(() => null) },
    ]);
    assert.equal(pieces.length, 1);
  });
});

describe("simplifying", () => {
  it("keeps the tip of an out-and-back", () => {
    const line = [at(0, 0), at(500, 0), at(1000, 0), at(500, 0), at(200, 0)];
    assert.ok(rdpSimplify(line, 1e-5).some((p) => haversine(p, at(1000, 0)) < 1));
  });
});
