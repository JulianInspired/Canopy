"use client";

import { Check, LayoutGrid } from "lucide-react";
import { useRouter } from "next/navigation";
import { useWorkspace } from "@/components/providers/workspace";
import { TeamDot } from "@/components/tasks/fields";
import { MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { PROJECT_TEAMS } from "@/lib/types";
import { cn, TEAM_META } from "@/lib/utils";

/** The letter square for the current team (its colour), or the workspace (ink). */
export function TeamBadge({ className }: { className?: string }) {
  const ws = useWorkspace();
  return (
    <span
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold",
        ws.team ? cn(TEAM_META[ws.team].dot, TEAM_META[ws.team].on) : "bg-ink text-white",
        className,
      )}
    >
      {(ws.team ? TEAM_META[ws.team].label : ws.workspace?.name)?.slice(0, 1).toUpperCase() ?? "·"}
    </span>
  );
}

/** What the switcher button says: the team, or the workspace when showing all teams. */
export function useTeamLabel() {
  const ws = useWorkspace();
  return ws.team ? TEAM_META[ws.team].label : (ws.workspace?.name ?? (ws.loading ? "Loading…" : "No workspace"));
}

/**
 * Teams filter the one workspace (each team sees only its own projects), then any other
 * workspaces to switch to. Shared by the sidebar's switcher and the phone's top bar.
 */
export function TeamMenuItems() {
  const ws = useWorkspace();
  const router = useRouter();
  const teamCount = (team: (typeof PROJECT_TEAMS)[number] | null) =>
    team ? ws.projects.filter((p) => p.team === team).length : ws.projects.length;
  return (
    <>
      <MenuLabel>{ws.workspace?.name ?? "Workspace"}</MenuLabel>
      {[null, ...PROJECT_TEAMS].map((team) => (
        <MenuItem
          key={team ?? "all"}
          icon={team ? <TeamDot team={team} /> : <LayoutGrid className="size-3.5" />}
          onSelect={() => ws.setTeam(team)}
          hint={
            <span className="flex items-center gap-1.5 tabular-nums">
              {teamCount(team)}
              {team === ws.team && <Check className="size-3.5 text-ink" />}
            </span>
          }
        >
          {team ? TEAM_META[team].label : "All teams"}
        </MenuItem>
      ))}
      {ws.workspaces.length > 1 && (
        <>
          <MenuSeparator />
          <MenuLabel>Other workspaces</MenuLabel>
          {ws.workspaces
            .filter((w) => w.id !== ws.workspace?.id)
            .map((w) => (
              <MenuItem
                key={w.id}
                onSelect={() => {
                  ws.selectWorkspace(w.id);
                  router.push("/dashboard");
                }}
              >
                {w.name}
              </MenuItem>
            ))}
        </>
      )}
    </>
  );
}
