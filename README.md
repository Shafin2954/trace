# Trace

**Live:** https://trace-route-planner.netlify.app/

![A walking route across Midtown Manhattan with its distance and elevation profile](docs/screenshot.webp)

Draw a route by hand on the map and watch it snap to real roads and trails. Designed for runners, hikers, and cyclists planning custom loops where Google Maps' "fastest route" isn't useful.

Three interaction modes:

- **Waypoints** — click points on the map; the route follows the road network between them.
- **Freehand** — press and drag across the map. Your finger-path is sampled, simplified, and snapped to the nearest road/trail network via Mapbox Map Matching.
- **Loop** — pick a start point (or use your location) and a distance, and Trace generates a round trip on real roads that ends where it started. Don't like it? *Try another loop* for a different one; Undo steps back through them, and back to whatever route the loop replaced.

Live total distance and time estimate, walk/run/bike activity profiles, direction arrows, undo, close-the-loop, elevation profile, GPX export, saved routes, and shareable URLs (the route is encoded into the URL hash, no backend).

## How loop generation works

`lib/loop/generate.ts` lays a slightly irregular polygon over a circle that passes through the start, routes through its vertices, and rescales the circle until the routed distance hits the target:

1. **Explore** — route the same shape pointed three ways (120° apart) in parallel, because one side of a start point is often a river, a rail yard or a motorway.
2. **Refine** — rescale the most promising direction toward the target (proportional step, then interpolation once there are samples either side), nudge its heading to try neighbouring streets, and rescale the runner-up. Up to four rounds of ≤3 parallel calls, stopping as soon as a loop is within 4%.
3. **Clean up** — routers reach a vertex on a dead end by walking in and back out; those out-and-back spurs are cut from the geometry (`lib/geo/spurs.ts`). Every candidate is scored on distance error plus how much of it retraces the same road, and the best one wins.

Checked against the OSM foot router from 9 starts (NYC, London, SF, Berlin, Amsterdam, a Plano TX suburb, Sydney's Manly, Cape Town, a Cotswolds village) at 3, 5 and 10 km with two seeds each: 46 of 54 loops landed within 4% of the target (mean error 2.8%), half of them from the first round of calls. Of the 8 misses, 4 are the rural village, whose sparse lanes leave few loops of 3–5 km, and 2 are 10 km from Sea Point, squeezed between Signal Hill and the Atlantic; the other 2 were within 4.4%. The panel says so when the closest loop is off target or includes out-and-back.

## Stack

Next.js 16 App Router · TypeScript · Tailwind v4 · Mapbox GL JS v3 · Zustand · Edge route handlers proxying Mapbox Directions & Map Matching APIs.

## Local development

1. `cp .env.example .env.local` and drop in your Mapbox public token in both `MAPBOX_TOKEN` and `NEXT_PUBLIC_MAPBOX_TOKEN`. Get a free one at https://account.mapbox.com/access-tokens.
2. `npm install` (Node 22 or newer)
3. `npm run dev` → http://localhost:3000
4. `npm test` runs the unit tests (Node's built-in runner via `tsx`): spur trimming, loop convergence on a synthetic street grid, undo, and share-link round-trips.

## Deploy

The live site runs on Netlify, using the settings in `netlify.toml`. To host your own copy, import the repo there (or on Vercel) and set the two env vars in the project settings.

## Layout

```
app/
  api/route/      Mapbox Directions proxy (waypoint + loop modes)
  api/match/      Mapbox Map Matching proxy (freehand mode)
  page.tsx        single-page client shell
components/
  MapShell        composes map + side panel + URL hash sync
  map/            Mapbox canvas + GeoJSON layers + waypoint/freehand/loop controllers + camera
  panel/          side panel UI
lib/
  store.ts        zustand route state
  geo/            haversine, RDP simplify, polyline, GPX, URL hash
  loop/           round-trip loop generator
  mapbox/         chunk/stitch + client wrappers around /api/* routes
  pace.ts         time estimates per activity
tests/            node:test unit tests
```

## Licence

[MIT](LICENSE)
