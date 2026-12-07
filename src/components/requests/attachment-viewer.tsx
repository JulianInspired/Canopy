"use client";

import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "@/components/ui/focus-trap";

export interface ViewerImage {
  /** Signed link; missing while it's being fetched. */
  url: string | undefined;
  name: string;
  width: number | null;
  height: number | null;
}

/** Full-size view of a request's reference images. ← → step through, Esc closes. */
export function AttachmentViewer({
  images,
  index,
  onIndex,
  onClose,
}: {
  images: ViewerImage[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const image = images[index];
  const many = images.length > 1;
  const step = (delta: number) => onIndex((index + delta + images.length) % images.length);
  const root = useRef<HTMLDivElement>(null);
  // Escape and the arrows are handled below; this keeps Tab inside and hands focus back on close.
  useFocusTrap(root, !!image);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (many && event.key === "ArrowRight") onIndex((index + 1) % images.length);
      else if (many && event.key === "ArrowLeft") onIndex((index - 1 + images.length) % images.length);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [images.length, index, many, onClose, onIndex]);

  if (!image || typeof document === "undefined") return null;

  return createPortal(
    <div ref={root} role="dialog" aria-modal="true" aria-label={image.name} className="fixed inset-0 z-[90] flex animate-fade-in flex-col bg-[#141413]/85 backdrop-blur-md">
      <div className="flex items-center gap-3 px-5 py-4 text-white/85">
        <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{image.name}</span>
        {many && (
          <span className="text-[12.5px] text-white/50 tabular-nums">
            {index + 1} of {images.length}
          </span>
        )}
        {image.url && (
          <a
            href={image.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] text-white/80 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ExternalLink className="size-3.5" />
            Open original
          </a>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          data-autofocus
          className="flex size-8 items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/10 hover:text-white"
        >
          <X className="size-4.5" />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-16 pb-10" onClick={onClose}>
        {image.url ? (
          <img
            key={image.url}
            src={image.url}
            alt={image.name}
            onClick={(event) => event.stopPropagation()}
            className="max-h-full max-w-full animate-pop-in rounded-lg object-contain shadow-[0_30px_80px_rgba(0,0,0,0.5)]"
          />
        ) : (
          <span className="text-[13px] text-white/50">Loading…</span>
        )}
        {many && (
          <>
            <button
              type="button"
              aria-label="Previous image"
              onClick={(event) => {
                event.stopPropagation();
                step(-1);
              }}
              className="absolute left-4 flex size-10 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
            >
              <ChevronLeft className="size-5" />
            </button>
            <button
              type="button"
              aria-label="Next image"
              onClick={(event) => {
                event.stopPropagation();
                step(1);
              }}
              className="absolute right-4 flex size-10 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
            >
              <ChevronRight className="size-5" />
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
