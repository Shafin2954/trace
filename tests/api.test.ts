import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";

process.env.MAPBOX_TOKEN = "pk.test";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const load = async () => ({
  route: (await import("@/app/api/route/route")).POST,
  match: (await import("@/app/api/match/route")).POST,
  search: (await import("@/app/api/search/route")).GET,
});
const post = (body: string, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/x", { method: "POST", body, headers });
const pts = [[-73.98, 40.75], [-73.97, 40.76]];

function upstream(reply: () => Response) {
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(String(url));
    return reply();
  }) as typeof fetch;
  return urls;
}

describe("API routes", () => {
  it("rejects bad input without calling Mapbox", async () => {
    const { route, match, search } = await load();
    const urls = upstream(() => Response.json({}));
    const bodies = [
      "{nope",
      "[]",
      JSON.stringify({ profile: "walking" }),
      JSON.stringify({ coordinates: [pts[0]], profile: "walking" }),
      JSON.stringify({ coordinates: [["1;2", 3], [4, 5]], profile: "walking" }),
      JSON.stringify({ coordinates: [[0, 95], [1, 1]], profile: "walking" }),
      JSON.stringify({ coordinates: pts, profile: "../../../geocoding/v5/mapbox.places/london.json?x=" }),
      JSON.stringify({ coordinates: Array(101).fill(pts[0]), profile: "walking" }),
    ];
    for (const b of bodies) {
      assert.equal((await route(post(b))).status, 400, b.slice(0, 60));
      assert.equal((await match(post(b))).status, 400, b.slice(0, 60));
    }
    assert.equal((await search(new Request("http://localhost/api/search?q=a"))).status, 400);
    assert.equal(urls.length, 0);
  });

  it("turns away other sites", async () => {
    const { route } = await load();
    const urls = upstream(() => Response.json({}));
    const res = await route(post(JSON.stringify({ coordinates: pts, profile: "walking" }), { "sec-fetch-site": "cross-site" }));
    assert.equal(res.status, 403);
    assert.equal(urls.length, 0);
  });

  it("tells no route apart from a broken service", async () => {
    const { route } = await load();
    const body = JSON.stringify({ coordinates: pts, profile: "walking" });
    upstream(() => Response.json({ code: "NoRoute", routes: [] }));
    assert.equal((await route(post(body))).status, 404);
    upstream(() => new Response("", { status: 500 }));
    assert.equal((await route(post(body))).status, 502);
    upstream(() => {
      throw new TypeError("network");
    });
    assert.equal((await route(post(body))).status, 504);
  });

  it("answers a drag that matches no road with no pieces, not an error", async () => {
    const { match } = await load();
    upstream(() => Response.json({ code: "NoMatch", matchings: [], tracepoints: [] }));
    const res = await match(post(JSON.stringify({ coordinates: pts, profile: "walking" })));
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).pieces, []);
  });

  it("returns every matched piece", async () => {
    const { match } = await load();
    const geometry = { coordinates: pts };
    upstream(() =>
      Response.json({
        matchings: [{ confidence: 0.9, geometry }, { confidence: 0.4, geometry }],
        tracepoints: [{ matchings_index: 1, location: pts[0] }, null],
      }),
    );
    const res = await match(post(JSON.stringify({ coordinates: pts, profile: "cycling", radius: 999 })));
    const body = await res.json();
    assert.equal(body.pieces.length, 2);
    assert.deepEqual(body.points, [{ piece: 1, at: pts[0] }, null]);
  });
});
