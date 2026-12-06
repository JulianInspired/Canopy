import type { CSSProperties } from "react";
import type { CanvasItem, ItemStyle, LabelColor, LabelFill, LabelSize } from "@/lib/types";

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------
// Label styling (shared by the canvas and the thumbnail preview)
// ---------------------------------------------------------------------------
export const TEXT_SIZES: Record<LabelSize, { px: number; weight: number; label: string }> = {
  s: { px: 24, weight: 500, label: "S" },
  m: { px: 40, weight: 600, label: "M" },
  l: { px: 72, weight: 700, label: "L" },
};

export const TEXT_COLORS: Record<LabelColor, string> = {
  ink: "#1f1f1e",
  blue: "#1d4ed8",
  orange: "#e8590c",
  green: "#15803d",
  red: "#c81e1e",
};

export const FILLS: Record<LabelFill, string> = {
  none: "transparent",
  yellow: "#fff1a6",
  blue: "#dce8ff",
  orange: "#ffe0c2",
  green: "#d4f5df",
  pink: "#ffdce7",
};

export function labelStyle(style: ItemStyle): CSSProperties {
  const size = TEXT_SIZES[style.size ?? "m"];
  const fill = style.fill ?? "none";
  return {
    fontSize: size.px,
    fontWeight: size.weight,
    lineHeight: 1.25,
    color: TEXT_COLORS[style.color ?? "ink"],
    background: FILLS[fill],
    padding: fill === "none" ? "4px 6px" : `${Math.round(size.px * 0.5)}px ${Math.round(size.px * 0.6)}px`,
    borderRadius: fill === "none" ? 6 : 12,
    boxShadow: fill === "none" ? undefined : "0 2px 12px rgba(0,0,0,0.07)",
  };
}

// ---------------------------------------------------------------------------
// Item helpers
// ---------------------------------------------------------------------------
export function nextZ(items: CanvasItem[]): number {
  return items.reduce((max, item) => Math.max(max, item.z), 0) + 1;
}

export function newItem(
  ids: { assetId: string; versionId: string },
  kind: CanvasItem["kind"],
  rect: Rect,
  z: number,
  extra: Partial<CanvasItem> = {},
): CanvasItem {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    asset_id: ids.assetId,
    version_id: ids.versionId,
    kind,
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    z,
    storage_path: null,
    mime_type: null,
    natural_width: null,
    natural_height: null,
    file_size: null,
    text: null,
    style: {},
    created_at: now,
    updated_at: now,
    ...extra,
  };
}

/** Pages are laid out at real size (1 unit = 1px); very large images are scaled down to 2400px. */
export function placedSize(natural: { width: number; height: number } | null): { width: number; height: number } {
  const w = natural?.width || 1200;
  const h = natural?.height || 900;
  const scale = Math.min(1, 2400 / Math.max(w, h));
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
}

export function boundsOf(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

/** Where to drop new images so they don't cover anything: to the right of the page. */
export function besideBounds(items: CanvasItem[], gap = 80): Point {
  const b = boundsOf(items.map((i) => ({ x: i.x, y: i.y, width: i.width, height: i.height || 40 })));
  return b ? { x: b.x + b.width + gap, y: b.y } : { x: 0, y: 0 };
}

/** A page that's more than one plain image (used to pick a thumbnail style). */
export function isComposite(items: CanvasItem[]): boolean {
  return items.length > 1 || items.some((i) => i.kind === "text");
}

/** Static thumbnail of a page. SVG, so it scales into any card size. */
export function PagePreview({
  items,
  urlFor,
  padding = 0.06,
}: {
  items: CanvasItem[];
  urlFor: (item: CanvasItem) => string | undefined;
  padding?: number;
}) {
  const b = boundsOf(items.map((i) => ({ x: i.x, y: i.y, width: i.width, height: i.height || 40 })));
  if (!b) return null;
  const pad = Math.max(b.width, b.height) * padding;

  return (
    <svg
      viewBox={`${b.x - pad} ${b.y - pad} ${b.width + pad * 2} ${b.height + pad * 2}`}
      preserveAspectRatio="xMidYMid meet"
      className="absolute inset-0 size-full"
      aria-hidden
    >
      {[...items]
        .sort((a, c) => a.z - c.z)
        .map((item) => {
          if (item.kind === "image") {
            const url = urlFor(item);
            return url ? (
              <image
                key={item.id}
                href={url}
                x={item.x}
                y={item.y}
                width={item.width}
                height={item.height}
                preserveAspectRatio="xMidYMid slice"
              />
            ) : (
              <rect key={item.id} x={item.x} y={item.y} width={item.width} height={item.height} fill="#ebe9e3" />
            );
          }
          const size = TEXT_SIZES[item.style.size ?? "m"];
          const fill = item.style.fill ?? "none";
          const inset = fill === "none" ? 6 : size.px * 0.6;
          const perLine = Math.max(4, Math.floor((item.width - inset * 2) / (size.px * 0.55)));
          const lines = (item.text ?? "")
            .split("\n")
            .slice(0, 6)
            .map((l) => (l.length > perLine ? `${l.slice(0, perLine - 1)}…` : l));
          return (
            <g key={item.id}>
              {fill !== "none" && (
                <rect x={item.x} y={item.y} width={item.width} height={item.height || size.px * 2} rx={12} fill={FILLS[fill]} />
              )}
              <text
                x={item.x + inset}
                y={item.y + (fill === "none" ? 4 : size.px * 0.5) + size.px * 0.95}
                fontSize={size.px}
                fontWeight={size.weight}
                fill={TEXT_COLORS[item.style.color ?? "ink"]}
                fontFamily="var(--font-geist-sans), system-ui, sans-serif"
              >
                {lines.map((line, n) => (
                  <tspan key={n} x={item.x + inset} dy={n === 0 ? 0 : size.px * 1.25}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
    </svg>
  );
}
