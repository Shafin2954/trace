import type { Map as MapboxMap } from "mapbox-gl";

/**
 * Course symbols from orienteering maps, drawn at 2x: a triangle for the
 * start, a double circle for the finish, and both together when they're the
 * same place.
 */
export type Ink = { line: string; casing: string; arrow: string; text: string };

export const LIGHT_INK: Ink = { line: "#2340c4", casing: "#ffffff", arrow: "#ffffff", text: "#13231d" };
export const DARK_INK: Ink = { line: "#8fa5ff", casing: "#080c1c", arrow: "#080c1c", text: "#e8f0ec" };

const S = 72;

function draw(size: number, fn: (ctx: CanvasRenderingContext2D) => void): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  fn(ctx);
  return ctx.getImageData(0, 0, size, size);
}

/** Stroke a path twice: casing underneath, ink on top. */
function cased(ctx: CanvasRenderingContext2D, ink: Ink, width: number, path: () => void) {
  for (const [color, w] of [
    [ink.casing, width + 6],
    [ink.line, width],
  ] as const) {
    ctx.beginPath();
    path();
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.stroke();
  }
}

export function courseImages(ink: Ink): Record<string, ImageData> {
  const c = S / 2;
  const triangle = (ctx: CanvasRenderingContext2D, r: number) => () => {
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3 - Math.PI / 2;
      ctx.lineTo(c + r * Math.cos(a), c + r * Math.sin(a));
    }
    ctx.closePath();
  };
  const circle = (ctx: CanvasRenderingContext2D, r: number) => () => ctx.arc(c, c, r, 0, 2 * Math.PI);
  const disc = (ctx: CanvasRenderingContext2D, r: number) => {
    ctx.beginPath();
    circle(ctx, r)();
    ctx.fillStyle = ink.casing;
    ctx.fill();
  };
  return {
    "trace-start": draw(S, (ctx) => {
      ctx.beginPath();
      triangle(ctx, 20)();
      ctx.fillStyle = ink.casing;
      ctx.fill();
      cased(ctx, ink, 5, triangle(ctx, 20));
    }),
    "trace-finish": draw(S, (ctx) => {
      disc(ctx, 20);
      cased(ctx, ink, 5, circle(ctx, 20));
      ctx.beginPath();
      circle(ctx, 10)();
      ctx.strokeStyle = ink.line;
      ctx.stroke();
    }),
    "trace-home": draw(S, (ctx) => {
      disc(ctx, 25);
      cased(ctx, ink, 5, circle(ctx, 25));
      ctx.beginPath();
      triangle(ctx, 13)();
      ctx.strokeStyle = ink.line;
      ctx.stroke();
    }),
    // Points east, as symbols placed along a line expect.
    "trace-arrow": draw(24, (ctx) => {
      ctx.beginPath();
      ctx.moveTo(9, 6);
      ctx.lineTo(15, 12);
      ctx.lineTo(9, 18);
      ctx.strokeStyle = ink.arrow;
      ctx.lineWidth = 3;
      ctx.stroke();
    }),
  };
}

/** Distance markers are drawn rather than set as text, so they don't depend on the style's fonts. */
export function markerImage(map: MapboxMap, label: string, ink: Ink): string {
  const id = `trace-marker-${label}`;
  if (map.hasImage(id)) return id;
  const font = `700 22px ${getComputedStyle(document.body).fontFamily}`;
  map.addImage(
    id,
    draw(48, (ctx) => {
      ctx.beginPath();
      ctx.arc(24, 24, 19, 0, 2 * Math.PI);
      ctx.fillStyle = ink.casing;
      ctx.fill();
      ctx.strokeStyle = ink.line;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.font = font;
      ctx.fillStyle = ink.line;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 24, 26);
    }),
    { pixelRatio: 2 },
  );
  return id;
}
