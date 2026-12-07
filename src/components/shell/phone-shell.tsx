"use client";

import { Activity, ChevronDown, FolderOpen, Inbox, Plus, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { FernMark } from "@/components/fern/fern-mark";
import { useRequestPanel } from "@/components/requests/request-panel";
import { useOpenSearch } from "@/components/search/search";
import { Menu } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { AccountMenu } from "./account-menu";
import { TeamBadge, TeamMenuItems, useTeamLabel } from "./team-menu";

/*
 * Below 768px the sidebar gives way to these two bars: the team switcher and your
 * account along the top, and big tabs along the bottom, within thumb reach.
 * Both pad themselves with the iPhone's safe-area insets (notch, home bar).
 */

export function PhoneTopBar() {
  const label = useTeamLabel();
  const openSearch = useOpenSearch();
  return (
    <header className="flex shrink-0 items-center gap-2 border-b border-line bg-canvas/95 px-4 pt-[env(safe-area-inset-top)] backdrop-blur md:hidden">
      <div className="flex h-13 min-w-0 flex-1 items-center">
        <Menu
          align="start"
          className="max-h-[70vh] w-64 overflow-y-auto"
          trigger={(props) => (
            <button
              type="button"
              {...props}
              className="-ml-1.5 flex min-w-0 items-center gap-2 rounded-lg px-1.5 py-1.5 text-left active:bg-press"
            >
              <TeamBadge className="size-6 text-[11px]" />
              <span className="truncate text-[15px] font-semibold tracking-tight">{label}</span>
              <ChevronDown className="size-4 shrink-0 text-faint" />
            </button>
          )}
        >
          <TeamMenuItems />
        </Menu>
      </div>
      <button
        type="button"
        onClick={openSearch}
        aria-label="Search"
        className="-mr-1 flex size-9 items-center justify-center rounded-full text-muted active:bg-press"
      >
        <Search className="size-[19px]" />
      </button>
      <AccountMenu showOnPhone />
    </header>
  );
}

export function PhoneTabBar({ newRequests }: { newRequests: number }) {
  const pathname = usePathname();
  const openRequest = useRequestPanel();
  const on = (...prefixes: string[]) => prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  return (
    <nav
      aria-label="Main"
      className="grid shrink-0 grid-cols-5 border-t border-line bg-canvas/95 px-1 pt-1.5 pb-[max(env(safe-area-inset-bottom),8px)] backdrop-blur md:hidden"
    >
      <Tab href="/home" label="Home" active={on("/home")} icon={<FernMark className="size-5" />} />
      <Tab href="/projects" label="Projects" active={on("/projects")} icon={<FolderOpen className="size-5" />} />
      <div className="flex items-center justify-center">
        {/* New request, drawn like the Canopy mark: an ink rounded square. */}
        <button
          type="button"
          onClick={openRequest}
          aria-label="New request"
          className="flex size-11 items-center justify-center rounded-[14px] bg-ink text-canvas shadow-soft transition active:scale-95 active:bg-highlight active:text-white"
        >
          <Plus className="size-5" strokeWidth={2.4} />
        </button>
      </div>
      <Tab href="/requests" label="Requests" active={on("/requests")} badge={newRequests} icon={<Inbox className="size-5" />} />
      <Tab href="/activity" label="Activity" active={on("/activity")} icon={<Activity className="size-5" />} />
    </nav>
  );
}

function Tab({ href, label, active, icon, badge }: { href: string; label: string; active: boolean; icon: ReactNode; badge?: number }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[10.5px] font-medium transition-colors active:bg-press",
        active ? "text-ink" : "text-faint",
      )}
    >
      <span className={cn("flex h-7 w-12 items-center justify-center rounded-full transition-colors", active && "bg-surface shadow-soft ring-1 ring-line")}>
        {icon}
      </span>
      {label}
      {!!badge && (
        <span className="absolute top-0.5 left-1/2 ml-2 min-w-4 rounded-full bg-inspired px-1 text-center text-[10px] leading-4 font-semibold text-white tabular-nums ring-2 ring-canvas">
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </Link>
  );
}
