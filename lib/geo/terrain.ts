import type { LngLat } from "@/types";

/**
 * Ground elevation from the AWS Terrain Tiles open dataset.
 *
 * It is keyless, allows cross-origin reads, and in most cities is built from
 * bare-earth surveys (USGS 3DEP, UK LIDAR DTM, ...). Point-elevation APIs based
 * on Copernicus/SRTM surface models report rooftops: a flat walk across Midtown
 * Manhattan came out as 283 m of climbing instead of about 20 m.
 *
 * https://registry.opendata.aws/terrain-tiles/
 */
const TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
const TILE_SIZE = 256;
const MAX_ZOOM = 14;
const MIN_ZOOM = 8;
/** Long routes drop to coarser tiles rather than download more than this. */
const MAX_TILES = 24;
const CACHE_LIMIT = 96;

/** RGBA pixels of one tile, row by row. */
export type TilePixels = Uint8ClampedArray | Uint8Array;
export type TileLoader = (z: number, x: number, y: number, signal?: AbortSignal) => Promise<TilePixels>;

export function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/** Position in global pixel space, measured from pixel centres. */
export function toPixel([lng, lat]: LngLat, z: number): [number, number] {
  const size = TILE_SIZE * 2 ** z;
  const sin = Math.sin((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180);
  const x = ((lng + 180) / 360) * size - 0.5;
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size - 0.5;
  return [x, y];
}

/** The tiles needed to interpolate at each point. */
function tilesFor(coords: LngLat[], z: number): Map<string, [number, number]> {
  const n = 2 ** z;
  const out = new Map<string, [number, number]>();
  for (const c of coords) {
    const [px, py] = toPixel(c, z);
    for (const dx of [0, 1]) {
      for (const dy of [0, 1]) {
        const [tx, ty] = tileOf(Math.floor(px) + dx, Math.floor(py) + dy, n);
        out.set(`${tx}/${ty}`, [tx, ty]);
      }
    }
  }
  return out;
}

function tileOf(px: number, py: number, n: number): [number, number] {
  const tx = ((Math.floor(px / TILE_SIZE) % n) + n) % n; // wraps at the antimeridian
  const ty = Math.max(0, Math.min(n - 1, Math.floor(py / TILE_SIZE)));
  return [tx, ty];
}

export function pickZoom(coords: LngLat[], maxTiles = MAX_TILES): number {
  for (let z = MAX_ZOOM; z > MIN_ZOOM; z--) {
    if (tilesFor(coords, z).size <= maxTiles) return z;
  }
  return MIN_ZOOM;
}

/** Elevation in metres at each point, bilinearly interpolated. */
export async function sampleElevations(
  coords: LngLat[],
  { load = loadTile, signal }: { load?: TileLoader; signal?: AbortSignal } = {},
): Promise<number[]> {
  if (coords.length === 0) return [];
  const z = pickZoom(coords);
  const n = 2 ** z;
  const tiles = new Map<string, TilePixels>();
  await Promise.all(
    [...tilesFor(coords, z)].map(async ([key, [x, y]]) => {
      tiles.set(key, await load(z, x, y, signal));
    }),
  );

  const at = (px: number, py: number) => {
    const [tx, ty] = tileOf(px, py, n);
    const data = tiles.get(`${tx}/${ty}`)!;
    const cx = ((px % TILE_SIZE) + TILE_SIZE) % TILE_SIZE;
    const cy = ((py % TILE_SIZE) + TILE_SIZE) % TILE_SIZE;
    const i = (cy * TILE_SIZE + cx) * 4;
    return decodeTerrarium(data[i], data[i + 1], data[i + 2]);
  };

  return coords.map((c) => {
    const [px, py] = toPixel(c, z);
    const x0 = Math.floor(px);
    const y0 = Math.floor(py);
    const fx = px - x0;
    const fy = py - y0;
    const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
    const bottom = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
    return top * (1 - fy) + bottom * fy;
  });
}

const cache = new Map<string, TilePixels>();

async function loadTile(z: number, x: number, y: number, signal?: AbortSignal): Promise<TilePixels> {
  const key = `${z}/${x}/${y}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const res = await fetch(`${TILE_URL}/${key}.png`, { signal });
  if (!res.ok) throw new Error(`Terrain tile ${key}: ${res.status}`);
  // Colour management or alpha premultiplication would corrupt the encoded heights.
  const bitmap = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const canvas = document.createElement("canvas");
  canvas.width = TILE_SIZE;
  canvas.height = TILE_SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE);
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, data);
  return data;
}
