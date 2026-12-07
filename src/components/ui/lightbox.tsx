"use client";

import { ChevronLeft, ChevronRight, Copy, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { useFocusTrap } from "./focus-trap";

export interface LightboxImage {
  id: string;
  url: string;
  label: string;
}

interface LightboxProps {
  images: LightboxImage[];
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
  onCopy?: (image: LightboxImage) => void;
}

/** Full-screen photo viewer: ← / → to step through, Esc or a backdrop click to close. */
export function Lightbox({ images, index, onIndex, onClose, onCopy }: LightboxProps) {
  const open = index !== null && images[index] !== undefined;
  const root = useRef<HTMLDivElement>(null);
  // Escape and the arrows are handled below; this keeps Tab inside and hands focus back on close.
  useFocusTrap(root, open);

  useEffect(() => {
    if (!open || index === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      else if (event.key === "ArrowRight" && index < images.length - 1) onIndex(index + 1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [images.length, index, onClose, onIndex, open]);

  if (!open || index === null || typeof document === "undefined") return null;
  const image = images[index];

  const navButton =
    "flex size-11 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition hover:bg-white/20 disabled:opacity-25";

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={image.label}
      onClick={onClose}
      className="fixed inset-0 z-[90] flex animate-fade-in flex-col bg-[#141413]/92 backdrop-blur-sm"
    >
      <div className="flex shrink-0 items-center justify-between gap-4 px-5 py-4 text-white" onClick={(e) => e.stopPropagation()}>
        <div className="min-w-0">
          <p className="truncate text-[14px] font-medium">{image.label}</p>
          {images.length > 1 && (
            <p className="text-[12px] text-white/50 tabular-nums">
              {index + 1} / {images.length}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {onCopy && (
            <button type="button" onClick={() => onCopy(image)} className={cn(navButton, "size-9")} aria-label="Copy image">
              <Copy className="size-4" />
            </button>
          )}
          <button type="button" onClick={onClose} className={cn(navButton, "size-9")} aria-label="Close" data-autofocus>
            <X className="size-4" />
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-20 pb-10">
        <img
          key={image.id}
          src={image.url}
          alt={image.label}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full max-w-full animate-pop-in rounded-[4px] object-contain shadow-[0_30px_80px_rgba(0,0,0,0.45)]"
        />
        {images.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous image"
              disabled={index === 0}
              onClick={(e) => {
                e.stopPropagation();
                onIndex(index - 1);
              }}
              className={cn(navButton, "absolute top-1/2 left-5 -translate-y-1/2")}
            >
              <ChevronLeft className="size-5" />
            </button>
            <button
              type="button"
              aria-label="Next image"
              disabled={index === images.length - 1}
              onClick={(e) => {
                e.stopPropagation();
                onIndex(index + 1);
              }}
              className={cn(navButton, "absolute top-1/2 right-5 -translate-y-1/2")}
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
