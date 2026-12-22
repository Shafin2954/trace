import assert from "node:assert/strict";
import { test } from "node:test";

test("a drag that matches no road returns an empty geometry, not a missing one", async () => {
  process.env.MAPBOX_TOKEN = "pk.test";
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ code: "NoMatch", matchings: [] });
  try {
    const { POST } = await import("../app/api/match/route");
    const res = await POST(
      new Request("http://localhost/api/match", {
        method: "POST",
        body: JSON.stringify({ coordinates: [[0, 0], [1, 1]], profile: "walking" }),
      }),
    );
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).geometry, []);
  } finally {
    globalThis.fetch = realFetch;
  }
});
