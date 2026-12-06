import { Shapes } from "lucide-react";
import type { AssetVersion, CanvasItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { isComposite, PagePreview } from "./page-items";

/**
 * Card thumbnail for a creative's page: the image itself for a one-image
 * page, or a composed preview when the page holds several images or labels.
 */
export function CreativeThumb({
  version,
  items,
  urls,
  alt,
  className,
}: {
  version: AssetVersion | undefined;
  items: CanvasItem[];
  urls: Record<string, string>;
  alt: string;
  className?: string;
}) {
  const page = version ? items.filter((i) => i.version_id === version.id) : [];
  if (isComposite(page)) {
    return (
      <div className={cn("absolute inset-[7%] drop-shadow-[0_1px_2px_rgba(0,0,0,0.14)] transition duration-300", className)}>
        <PagePreview items={page} urlFor={(i) => (i.storage_path ? urls[i.storage_path] : undefined)} padding={0} />
      </div>
    );
  }
  const path = page[0]?.storage_path ?? version?.storage_path;
  if (version && !path) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-[12px] text-faint">
        <Shapes className="size-5" />
        Empty canvas
      </div>
    );
  }
  const src = path ? urls[path] : undefined;
  if (!src) return <div className="absolute inset-0 animate-pulse bg-hover" />;
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      draggable={false}
      className={cn("absolute inset-0 m-auto max-h-[80%] max-w-[84%] rounded-[3px] object-contain shadow-asset transition duration-300", className)}
    />
  );
}

/** The image to copy from a card: only unambiguous for one-image pages. */
export function singleImagePath(version: AssetVersion | undefined, items: CanvasItem[]): string | null {
  if (!version) return null;
  const page = items.filter((i) => i.version_id === version.id);
  if (isComposite(page)) return null;
  return page[0]?.storage_path ?? version.storage_path ?? null;
}
