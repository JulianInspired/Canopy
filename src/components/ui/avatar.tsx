"use client";

import { useState } from "react";
import { cn, initials } from "@/lib/utils";

interface AvatarProps {
  profile: { full_name: string | null; avatar_url: string | null } | null | undefined;
  size?: number;
  className?: string;
}

export function Avatar({ profile, size = 24, className }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.4)) };

  if (profile?.avatar_url && !failed) {
    return (
      <img
        src={profile.avatar_url}
        alt={profile.full_name ?? ""}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        style={style}
        className={cn("shrink-0 rounded-full object-cover ring-1 ring-black/5", className)}
      />
    );
  }

  return (
    <span
      style={style}
      aria-label={profile?.full_name ?? undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-press font-semibold text-muted ring-1 ring-black/5",
        className,
      )}
    >
      {initials(profile?.full_name)}
    </span>
  );
}
