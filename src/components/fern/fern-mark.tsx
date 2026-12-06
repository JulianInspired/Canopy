import { cn } from "@/lib/utils";

/**
 * Fern herself: a leaf for hair, two eyes and a beard, in the current text
 * colour. The artwork is taller than wide, so the view box is widened to a
 * square (centred) and she sits in icon slots like any other icon.
 * `alive` makes her blink now and then.
 */
export function FernMark({ className, alive = false }: { className?: string; alive?: boolean }) {
  return (
    <svg viewBox="-4.19 0 42.1 42.1" fill="currentColor" aria-hidden className={cn("shrink-0", className)}>
      <path d="M8.58,2.97c-3.12.07-6.03,1.38-8.58,3.64l12.74-.27c-2.67.92-4.94,2.33-6.71,4.26-2.88,3.15-4.09,7.33-3.8,12.09l12.17-13.31c-.76,2.4-1.19,4.91-1.19,7.52,0,4.65,1.32,9.05,3.65,12.94h0s0,0,0,0c0,0,0,0,0,0h0c2.34-3.89,3.65-8.29,3.65-12.94,0-2.6-.42-5.11-1.19-7.51l12.17,13.3c.29-4.76-.92-8.94-3.8-12.09-1.77-1.93-4.05-3.34-6.71-4.26l12.74.27c-2.55-2.26-5.46-3.57-8.58-3.64-2.58-.05-5.06.76-7.35,2.26-.02,0-.05.01-.07.01L24.23.23c-2.33-.47-4.28-.23-5.64.81-.89.69-1.46,1.69-1.73,2.91,0,0,0,0,0,0h0s0,0,0,0c0,0,0,0,0,0-.27-1.23-.83-2.22-1.73-2.91C13.78,0,11.82-.24,9.5.23l6.51,5.02s-.06-.01-.09-.02C13.64,3.73,11.16,2.92,8.58,2.97Z" />
      <g className={cn(alive && "origin-center [transform-box:fill-box] motion-safe:animate-fern-blink")}>
        <circle cx="25.39" cy="24.99" r="2.69" />
        <circle cx="8.59" cy="24.99" r="2.69" />
      </g>
      <polygon points="28.5 38.07 24.64 31.54 24.65 31.51 9.53 31.51 5.66 38.07 10.39 33.79 13.54 40.88 10.5 42.1 14.05 42.03 13.96 41.83 14.05 42.03 17.01 37.45 19.82 42.09 19.84 42.04 23.35 42.1 20.41 40.91 23.92 33.92 28.5 38.07" />
    </svg>
  );
}

/** Fern's avatar: Fern in a soft green circle, with a ripple while she's catching up. */
export function FernAvatar({ size = 40, busy = false, className }: { size?: number; busy?: boolean; className?: string }) {
  return (
    <span className={cn("relative inline-flex shrink-0", className)} style={{ width: size, height: size }}>
      {busy && <span className="absolute inset-0 rounded-full bg-fern/25 motion-safe:animate-fern-ring" />}
      <span className="relative flex size-full items-center justify-center rounded-full bg-fern-soft text-fern ring-1 ring-fern/15">
        <FernMark alive className="size-[64%]" />
      </span>
    </span>
  );
}
