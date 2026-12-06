import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const SIDES = {
  top: "bottom-full left-1/2 mb-2 -translate-x-1/2",
  bottom: "top-full left-1/2 mt-2 -translate-x-1/2",
  "bottom-end": "top-full right-0 mt-2",
  right: "left-full top-1/2 ml-2.5 -translate-y-1/2",
  left: "right-full top-1/2 mr-2.5 -translate-y-1/2",
};

/** Lightweight CSS-only tooltip: shows on hover or keyboard focus. */
export function Tooltip({
  content,
  side = "top",
  children,
  className,
  disabled,
}: {
  content: ReactNode;
  side?: keyof typeof SIDES;
  children: ReactNode;
  className?: string;
  /** Hide it for now, e.g. while the control's own popover is open. */
  disabled?: boolean;
}) {
  return (
    <span className={cn("group/tip relative inline-flex", className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute z-50 w-max max-w-64 rounded-lg bg-ink px-2.5 py-1.5 text-left text-[12px] leading-snug text-white opacity-0 shadow-pop transition-opacity duration-150",
          !disabled && "group-hover/tip:opacity-100 group-has-[:focus-visible]/tip:opacity-100",
          SIDES[side],
        )}
      >
        {content}
      </span>
    </span>
  );
}
