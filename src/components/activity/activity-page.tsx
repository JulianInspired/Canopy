"use client";

import { DashboardActivity } from "@/components/dashboard-activity";
import { useWorkspace } from "@/components/providers/workspace";
import { AccountMenu } from "@/components/shell/account-menu";
import { PageLoader } from "@/components/ui/misc";
import { TEAM_META } from "@/lib/utils";

/** Everything that's happened across the workspace, newest first (it was the Whiteboard's side column). */
export function ActivityPage() {
  const ws = useWorkspace();
  if (ws.loading) return <PageLoader label="Loading activity" />;
  return (
    <div className="relative mx-auto flex h-full w-full max-w-3xl flex-col px-4 py-5 md:px-8 md:py-10">
      <div className="absolute top-5 right-6 z-30">
        <AccountMenu />
      </div>
      <header>
        <p className="text-[12.5px] text-muted">
          {ws.workspace?.name}
          {ws.team && ` · ${TEAM_META[ws.team].label}`}
        </p>
        <h1 className="mt-1 text-[24px] font-semibold tracking-tight md:text-[26px]">Activity</h1>
      </header>
      <DashboardActivity heading={false} className="mt-5 min-h-[420px] flex-1" />
    </div>
  );
}
