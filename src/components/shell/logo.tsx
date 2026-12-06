import { cn } from "@/lib/utils";

/**
 * Canopy's mark: a cannabis leaf and two dots cut out of a rounded square
 * (artwork supplied 2026-12-05). The leaf and dots are holes, so they show
 * whatever is behind the mark. The tab icon in `src/app/icon.svg` is the same
 * drawing on a cream backing; change both together, then run
 * `node scripts/generate-app-icons.mjs` to redraw the home-screen icons.
 */
export const LOGO_PATH =
  "M41.75,0h-22.68C8.54,0,0,8.54,0,19.07v22.68c0,10.54,8.54,19.07,19.07,19.07h22.68c10.54,0,19.07-8.53,19.07-19.07v-22.68C60.82,8.54,52.29,0,41.75,0ZM18.02,50c-2.23,0-4.03-1.8-4.03-4.03s1.8-4.03,4.03-4.03,4.03,1.8,4.03,4.03S20.25,50,18.02,50ZM43.19,50c-2.22,0-4.03-1.8-4.03-4.03s1.81-4.03,4.03-4.03,4.03,1.8,4.03,4.03S45.42,50,43.19,50ZM36.58,18.03c4,1.38,7.41,3.48,10.05,6.37,4.32,4.73,6.13,10.98,5.71,18.12l-18.24-19.93c1.15,3.59,1.78,7.35,1.78,11.25,0,6.97-1.97,13.56-5.46,19.39h0s0,0,0,0c0,0,0,0,0,0h0c-3.5-5.83-5.47-12.42-5.47-19.39,0-3.9.63-7.67,1.78-11.26l-18.24,19.94c-.43-7.14,1.38-13.39,5.7-18.12,2.65-2.89,6.06-4.99,10.05-6.37l-19.09.4c3.82-3.39,8.19-5.35,12.86-5.45,3.86-.08,7.58,1.14,11,3.39.05,0,.09,0,.14.01l-9.77-7.51c3.49-.7,6.41-.35,8.45,1.22,1.34,1.03,2.18,2.51,2.59,4.35,0,0,0,0,0,0,0,0,0,0,0,0h0s0,0,0,0c.4-1.83,1.25-3.32,2.59-4.35,2.03-1.57,4.96-1.92,8.44-1.22l-9.76,7.51s.08,0,.12-.01c3.43-2.25,7.14-3.47,11.01-3.39,4.67.1,9.03,2.06,12.85,5.45L36.58,18.03Z";

export function LogoMark({ className }: { className?: string }) {
  return (
    // The padding in the viewBox keeps the square at 18 of 24 pixels, the size the old mark used.
    <svg viewBox="-10.14 -10.14 81.1 81.1" className={cn("size-6", className)} aria-hidden="true">
      <path d={LOGO_PATH} fill="#1F1F1E" />
    </svg>
  );
}

export function Logo({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <LogoMark />
      {!collapsed && <span className="text-[15px] font-semibold tracking-tight">Canopy</span>}
    </span>
  );
}
