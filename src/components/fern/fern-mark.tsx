import { cn } from "@/lib/utils";

/** Fern's mark: a single frond, drawn like the rest of the app's line icons. */
export function FernMark({ className, sway = false }: { className?: string; sway?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={cn("shrink-0", className)}
    >
      <g className={cn(sway && "origin-[7px_21px] motion-safe:animate-fern-sway")}>
        <path d="M7 21Q9 11 16 3" />
        <path d="M8.3 16.1Q7.1 13 5.1 12.3" />
        <path d="M8.3 16.1Q11.2 14.4 13.2 15.1" />
        <path d="M9.8 12.4Q9.1 9.7 7.5 8.9" />
        <path d="M9.8 12.4Q12.3 11.2 14 12" />
        <path d="M11.7 8.8Q11.4 6.7 10.2 5.9" />
        <path d="M11.7 8.8Q13.8 8.1 15 8.9" />
        <path d="M13.6 5.9Q13.5 4.5 12.8 3.9" />
        <path d="M13.6 5.9Q15.1 5.6 15.8 6.1" />
      </g>
    </svg>
  );
}

/** Fern's avatar: her frond in a soft green circle, with a ripple while she's catching up. */
export function FernAvatar({ size = 40, busy = false, className }: { size?: number; busy?: boolean; className?: string }) {
  return (
    <span className={cn("relative inline-flex shrink-0", className)} style={{ width: size, height: size }}>
      {busy && <span className="absolute inset-0 rounded-full bg-fern/25 motion-safe:animate-fern-ring" />}
      <span className="relative flex size-full items-center justify-center rounded-full bg-fern-soft text-fern ring-1 ring-fern/15">
        <FernMark sway className="size-[58%]" />
      </span>
    </span>
  );
}
