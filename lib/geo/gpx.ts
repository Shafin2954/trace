import type { LngLat } from "@/types";
import type { ElevationProfile } from "./elevation";
import { cumulative } from "./line";

export function buildGpx(coords: LngLat[], name: string, profile?: ElevationProfile | null): string {
  const heights = profile ? heightsAt(coords, profile) : null;
  const points = coords
    .map(([lng, lat], i) => {
      const at = `lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}"`;
      return heights ? `      <trkpt ${at}><ele>${heights[i].toFixed(1)}</ele></trkpt>` : `      <trkpt ${at}/>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Trace" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(name)}</name>
    <time>${new Date().toISOString()}</time>
  </metadata>
  <trk>
    <name>${escapeXml(name)}</name>
    <trkseg>
${points}
    </trkseg>
  </trk>
</gpx>`;
}

/** Height at each vertex, read off the evenly spaced elevation profile. */
function heightsAt(coords: LngLat[], { points }: ElevationProfile): number[] {
  const last = points[points.length - 1];
  return cumulative(coords).map((d) => {
    const at = last.dist > 0 ? Math.min(points.length - 1, (d / last.dist) * (points.length - 1)) : 0;
    const i = Math.min(points.length - 2, Math.floor(at));
    if (i < 0) return last.ele;
    return points[i].ele + (points[i + 1].ele - points[i].ele) * (at - i);
  });
}

function escapeXml(s: string): string {
  // XML has no way to write most control characters, or half of a surrogate pair.
  return s.replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, "").replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case "<": return "&lt;";
      case ">": return "&gt;";
      case "&": return "&amp;";
      case "'": return "&apos;";
      case '"': return "&quot;";
      default: return c;
    }
  });
}

export function gpxFile(coords: LngLat[], name: string, profile?: ElevationProfile | null): File {
  const slug = name.normalize("NFKD").replace(/[^\w\s.-]/g, "").trim().replace(/\s+/g, "-").toLowerCase();
  return new File([buildGpx(coords, name, profile)], `${slug || "trace-route"}.gpx`, { type: "application/gpx+xml" });
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
