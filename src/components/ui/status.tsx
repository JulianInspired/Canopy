"use client";

import { Check, ChevronDown } from "lucide-react";
import { ASSET_STATUSES, type AssetStatus } from "@/lib/types";
import { cn, STATUS_META } from "@/lib/utils";
import { Menu, MenuItem } from "./menu";

export function StatusDot({ status, className }: { status: AssetStatus; className?: string }) {
  return <span className={cn("inline-block size-1.5 shrink-0 rounded-full", STATUS_META[status].dot, className)} />;
}

export function StatusPill({ status, className }: { status: AssetStatus; className?: string }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap",
        meta.pill,
        className,
      )}
    >
      {meta.label}
    </span>
  );
}

interface StatusSelectProps {
  status: AssetStatus;
  onChange?: (status: AssetStatus) => void;
  disabled?: boolean;
  align?: "start" | "end";
}

/** Subtle pill that opens a status picker. Read-only when no onChange is given. */
export function StatusSelect({ status, onChange, disabled, align = "start" }: StatusSelectProps) {
  if (!onChange || disabled) return <StatusPill status={status} />;
  const meta = STATUS_META[status];
  return (
    <Menu
      align={align}
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className={cn(
            "inline-flex items-center gap-1 rounded-full py-0.5 pr-1.5 pl-2 text-[11.5px] font-semibold whitespace-nowrap transition-shadow hover:shadow-[inset_0_0_0_2px_rgba(0,0,0,0.12)]",
            meta.pill,
          )}
        >
          {meta.label}
          <ChevronDown className="size-3 opacity-60" />
        </button>
      )}
    >
      {ASSET_STATUSES.map((s) => (
        <MenuItem key={s} icon={<StatusDot status={s} className="size-2" />} onSelect={() => onChange(s)} hint={s === status ? <Check className="size-3.5 text-ink" /> : undefined}>
          {STATUS_META[s].label}
        </MenuItem>
      ))}
    </Menu>
  );
}
