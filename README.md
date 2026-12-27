# Trace

**Live:** https://trace-route-planner.netlify.app/

![A running loop around part of Central Park, with its distance, time, climb and elevation profile](docs/screenshot.webp)

Draw a route by hand on the map and watch it settle onto real streets and trails. For runners, walkers and cyclists planning the route they want to do, where Google Maps' "fastest route" isn't useful.

**Three ways to start**

- **Draw** — press and drag across the map. The line snaps to the roads and paths beneath it. Lift, move the map, and carry on drawing from either end.
- **Points** — tap places in order; the route follows the road network between them.
- **Loop** — pick a start and a distance. Trace offers up to three different loops on real roads, each with its distance and climb.

**Then make it yours**

- Draw over a stretch to replace just that part. In Points, drag the line or a point to change it, or tap the line to pin it there. Undo and redo cover everything, clearing included.
- Finish back at the start, go out and back, or reverse the direction.
- Distance, climb, time, an elevation profile you can scrub, and distance markers along the way.

**And take it with you**

- Send a GPX file, heights included, to a watch or bike computer. On phones it goes to the share sheet.
- Share a link: the whole route is in the URL, so there is no account and no database. Links open read-only until someone chooses to edit.
- Save routes in the browser, and pick up an unfinished one where you left it.

Place search, a trails map, kilometres or miles, light and dark. You can also build a route from the keyboard: focus the map, move it with the arrow keys, and press Enter to add a point.

## How loop generation works

`lib/loop/generate.ts` lays a slightly irregular polygon over a circle that passes through the start, routes through its vertices, and rescales the circle until the routed distance hits the target:

1. **Explore** — route the same shape pointed three ways (120° apart) in parallel, because one side of a start point is often a river, a rail yard or a motorway.
2. **Refine** — rescale the most promising direction toward the target (proportional step, then interpolation once there are samples either side), nudge its heading to try neighbouring streets, and rescale the runner-up. Up to four rounds of ≤3 parallel calls, stopping as soon as a loop is within 4%.
3. **Clean up** — routers reach a vertex on a dead end by walking in and back out; those out-and-back spurs are cut from the geometry (`lib/geo/spurs.ts`). Every candidate is scored on distance error plus how much of it retraces the same road, and the best one wins.
4. **Offer a choice** — other candidates that are close to the target and share little road with the winner become the alternatives, with one more round of calls to bring them up to length if needed.

Checked against the OSM foot router from 9 starts (NYC, London, SF, Berlin, Amsterdam, a Plano TX suburb, Sydney's Manly, Cape Town, a Cotswolds village) at 3, 5 and 10 km with two seeds each: 46 of 54 loops landed within 4% of the target (mean error 2.8%), half of them from the first round of calls. Of the 8 misses, 4 are the rural village, whose sparse lanes leave few loops of 3–5 km, and 2 are 10 km from Sea Point, squeezed between Signal Hill and the Atlantic; the other 2 were within 4.4%. Those numbers are for the best loop, not the alternatives. The panel says so when the closest loop is off target or includes out-and-back.

## How drawing works

`lib/route/stroke.ts` evens out the stroke, sends it to Mapbox Map Matching in overlapping chunks, and assembles every matched piece at the points they share. Gaps the matcher leaves are bridged with walking or cycling directions. If the result strays from what was drawn, Trace says so and leaves it one undo away.

## Where the heights come from

`lib/geo/terrain.ts` reads [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) in the browser. Where a ground survey exists, as in the US and much of the UK, they use it. Models that include rooftops turn a flat city street into a hill: the elevation API used before reported 283 m of climb on a 3.4 km route through Midtown Manhattan, and this reports about 20 m. Climb ignores wobbles under 2 m.

## Stack

Next.js 16 App Router · TypeScript · Tailwind v4 · Mapbox GL JS v3 · Zustand · route handlers proxying Mapbox Directions, Map Matching and Geocoding.

## Local development

1. `cp .env.example .env.local` and drop in your Mapbox public token in both `MAPBOX_TOKEN` and `NEXT_PUBLIC_MAPBOX_TOKEN`. Get a free one at https://account.mapbox.com/access-tokens.
2. `npm install` (Node 22 or newer)
3. `npm run dev` → http://localhost:3000
4. `npm test` runs the unit tests (Node's built-in runner via `tsx`): route editing, stroke assembly, the loop search on a synthetic street grid, links, storage, GPX, heights and the API handlers.

## Deploy

The live site runs on Netlify, using the settings in `netlify.toml`. To host your own copy, import the repo there (or on Vercel) and set the two env vars in the project settings.

## Layout

```
app/
  api/route/      Mapbox Directions proxy
  api/match/      Mapbox Map Matching proxy
  api/search/     Mapbox Geocoding proxy
components/
  Trace           the app: desktop and phone layouts
  session.ts      keeps the URL, preferences, draft and heights in step with the route
  map/            canvas, layers, camera, and drawing / point / keyboard input
  ui/             stats and profile, loop panel, search, menus
lib/
  store.ts        zustand state with undo history
  storage.ts      saved routes, preferences, draft
  route/          editing: engine (requests, history), edit (pure functions), stroke
  loop/           round-trip loop generator
  geo/            distance, lines, terrain heights, GPX, share links
  mapbox/         client for /api/*
  server/         validation and error mapping shared by the API handlers
tests/            node:test unit tests
```

## Licence

[MIT](LICENSE)
