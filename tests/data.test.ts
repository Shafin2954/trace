import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildProfile, gainLoss, sampleCount } from "@/lib/geo/elevation";
import { buildGpx } from "@/lib/geo/gpx";
import { fromHash, toHash } from "@/lib/geo/hash";
import { encodePolyline } from "@/lib/geo/polyline";
import { pointAt } from "@/lib/geo/line";
import { pickZoom, sampleElevations, toPixel } from "@/lib/geo/terrain";
import { claim, isMine, listSavedRoutes, readDraft, readPrefs, readSetAside, saveRoute, updateRoute, writeDraft } from "@/lib/storage";
import { totalDistance } from "@/lib/route/edit";
import { at, line, seg } from "./helpers";

const encode = (payload: unknown) => Buffer.from(JSON.stringify(payload)).toString("base64url");
const good = encodePolyline(line([0, 0], [1000, 0]));

describe("share links", () => {
  it("round-trips a route with its name", () => {
    const segments = [seg("loop", [0, 0], [500, 0], [500, 500]), seg("freehand", [500, 500], [900, 500])];
    const back = fromHash(toHash(segments, "bike", "Sunday — Café loop"));
    assert.ok(back);
    assert.equal(back.name, "Sunday — Café loop");
    assert.equal(back.activity, "bike");
    assert.deepEqual(back.segments.map((s) => [s.mode, s.profile]), [["loop", "walking"], ["freehand", "walking"]]);
    assert.ok(Math.abs(totalDistance(back.segments) - totalDistance(segments)) < 5);
  });

  it("still opens links made by the first version", () => {
    const back = fromHash(encode({ v: 1, a: "run", u: "mi", st: "dark", s: [{ m: "l", pr: "walking", e: good, d: 1000 }] }));
    assert.equal(back?.segments[0].mode, "loop");
    assert.equal(back?.activity, "run");
  });

  it("rejects anything it can't draw", () => {
    const bad = [
      "",
      "not base64!",
      toHash([seg("loop", [0, 0], [500, 0])], "run").slice(0, 20),
      encode(null),
      encode({ v: 9, a: "run", s: [{ m: "w", e: good }] }),
      encode({ v: 2, a: "run", s: [] }),
      encode({ v: 2, a: "run", s: "x" }),
      encode({ v: 2, a: "run", s: [null] }),
      encode({ v: 2, a: "run", s: [{ m: "w", e: encodePolyline([[0, 95], [1, 95]]) }] }),
      encode({ v: 2, a: "run", s: [{ m: "w", e: encodePolyline([[0, 0]]) }] }),
    ];
    for (const h of bad) assert.equal(fromHash(h), null, h.slice(0, 40));
  });

  it("keeps control characters out of names, and so out of GPX files", () => {
    const name = fromHash(encode({ v: 2, a: "run", n: "A\u0001B\nC", s: [{ m: "w", e: good }] }))!.name;
    assert.equal(name, "A B C");
    assert.ok(!/[\u0000-\u0008]/.test(buildGpx(line([0, 0], [10, 0]), "x\u0001y")));
  });

  it("replaces unknown activities, modes and profiles", () => {
    const back = fromHash(encode({ v: 2, a: "constructor", n: 5, s: [{ m: "zz", pr: "../../x", e: good }] }));
    assert.deepEqual([back?.activity, back?.name, back?.segments[0].mode, back?.segments[0].profile], ["walk", "", "waypoint", "walking"]);
  });
});

describe("storage", () => {
  const data = new Map<string, string>();
  let full = false;
  let tab: Map<string, string>;
  const area = (m: () => Map<string, string>) => ({
    getItem: (k: string) => m().get(k) ?? null,
    removeItem: (k: string) => void m().delete(k),
    setItem: (k: string, v: string) => {
      if (full) throw new DOMException("full", "QuotaExceededError");
      m().set(k, v);
    },
  });
  beforeEach(() => {
    data.clear();
    tab = new Map();
    full = false;
    (globalThis as { window?: unknown }).window = {
      localStorage: area(() => data),
      sessionStorage: area(() => tab),
    };
  });

  it("skips damaged entries", () => {
    data.set("trace.savedRoutes.v1", JSON.stringify([null, 4, { id: "a" }, { id: "b", name: "ok", hash: "x", distanceM: 1, createdAt: 2 }]));
    assert.deepEqual(listSavedRoutes().map((r) => r.id), ["b"]);
    data.set("trace.prefs.v1", JSON.stringify({ units: "furlongs", theme: "dark", view: { center: [500, 0], zoom: 3 } }));
    assert.deepEqual(readPrefs(), { theme: "dark" });
  });

  it("says when a route couldn't be saved", () => {
    assert.ok(saveRoute("a", "x", 1));
    full = true;
    assert.equal(saveRoute("b", "x", 1), null);
  });

  it("saves changes over the same entry", () => {
    const id = saveRoute("a", "x", 1)!;
    saveRoute("b", "y", 2);
    assert.equal(updateRoute(id, { name: "a2", hash: "z", distanceM: 3 }), true);
    assert.deepEqual(listSavedRoutes().map((r) => r.name).sort(), ["a2", "b"]);
  });

  const hash = (m: number) => toHash([seg("waypoint", [0, 0], [m, 0])], "run");

  it("doesn't drop an unfinished route just because the map is empty", () => {
    writeDraft(hash(100));
    tab = new Map(); // a new visit
    writeDraft(null);
    assert.equal(readDraft(), hash(100));
  });

  it("forgets a route once it's cleared", () => {
    writeDraft(hash(100));
    writeDraft(null);
    assert.equal(readDraft(), null);
  });

  it("sets an unfinished route aside when a friend's takes its place", () => {
    writeDraft(hash(100));
    writeDraft(hash(200));
    assert.equal(readSetAside(), null, "carrying on with the same route isn't replacing it");
    claim(null); // opened a shared link
    writeDraft(hash(300));
    assert.equal(readDraft(), hash(300));
    assert.equal(readSetAside(), hash(200));
  });

  it("knows its own route after another tab has been busy", () => {
    writeDraft(hash(100));
    const first = tab;
    tab = new Map();
    writeDraft(hash(200));
    tab = first;
    assert.equal(isMine(hash(100)), true);
    assert.equal(isMine(hash(300)), false);
  });
});

describe("climb", () => {
  it("counts a long gentle climb", () => {
    // 5 km at 1.5%: every step is under a metre.
    const { gain, loss } = gainLoss(Array.from({ length: 101 }, (_, i) => i * 0.75));
    assert.ok(gain > 73 && gain <= 75);
    assert.equal(loss, 0);
  });

  it("ignores jitter on flat ground", () => {
    const { gain } = gainLoss(Array.from({ length: 200 }, (_, i) => 10 + (i % 2 ? 0.8 : -0.8)));
    assert.equal(gain, 0);
  });
});

describe("climb on long routes", () => {
  for (const km of [5, 20, 100, 150]) {
    it(`counts rolling hills over ${km} km`, () => {
      // 30 m up and down every kilometre.
      const n = sampleCount(km * 1000);
      const dists = Array.from({ length: n }, (_, i) => (i / (n - 1)) * km * 1000);
      const eles = dists.map((d) => 100 + 15 * Math.sin((d / 1000) * 2 * Math.PI));
      const { gain } = buildProfile(dists.map((dist) => ({ coord: at(dist, 0), dist })), eles);
      assert.ok(gain > km * 30 * 0.88 && gain <= km * 30, `${gain}`);
    });
  }
});

describe("water", () => {
  const samples = (eles: number[]) => eles.map((_, i) => ({ coord: at(i * 20, 0), dist: i * 20 }));
  it("doesn't dive to the river bed beside a quay", () => {
    const eles = [4, 4, 4, 3, -12, -14, 3, 4, 4, 4];
    const { min, gain } = buildProfile(samples(eles), eles);
    assert.ok(min >= 0 && gain < 5);
  });
  it("leaves land below sea level alone", () => {
    const eles = [-3, -4, -4, -5, -4, 1];
    assert.ok(buildProfile(samples(eles), eles).min < -3);
  });
});

describe("terrain", () => {
  it("interpolates between pixels, across a tile edge", async () => {
    const z = 14;
    // Height = global pixel x, so interpolation should return the exact position.
    const load = async (_z: number, x: number) => {
      const px = new Uint8Array(256 * 256 * 4);
      for (let i = 0; i < 256 * 256; i++) {
        const v = ((x * 256 + (i % 256)) % 4096) + 32768;
        px[i * 4] = v >> 8;
        px[i * 4 + 1] = v & 255;
      }
      return px;
    };
    for (const lng of [0.0105, 0.02197265625, 0.0219]) {
      const [ele] = await sampleElevations([[lng, 0.01]], { load });
      const want = toPixel([lng, 0.01], z)[0] % 4096;
      assert.ok(Math.abs(ele - want) < 1e-6, `${ele} vs ${want}`);
    }
  });

  it("uses coarser tiles for long routes", () => {
    assert.equal(pickZoom(line([0, 0], [1000, 0])), 14);
    const far = Array.from({ length: 300 }, (_, i) => at(i * 1000, i * 1000));
    assert.ok(pickZoom(far) < 12);
  });
});

describe("GPX", () => {
  it("has a name and a height at every point", () => {
    const coords = line([0, 0], [500, 0], [1000, 0]);
    const profile = buildProfile([{ coord: coords[0], dist: 0 }, { coord: coords[2], dist: 1000 }], [10, 30]);
    const gpx = buildGpx(coords, "Hills & <dales>", profile);
    assert.match(gpx, /<name>Hills &amp; &lt;dales&gt;<\/name>/);
    assert.deepEqual([...gpx.matchAll(/<ele>([\d.]+)<\/ele>/g)].map((m) => Number(m[1])), [10, 20, 30]);
  });
});

describe("lines", () => {
  it("crosses the antimeridian the short way", () => {
    const [lng] = pointAt([[179.99, 0], [-179.99, 0]], 1112);
    assert.ok(Math.abs(Math.abs(lng) - 180) < 0.001);
  });
});
