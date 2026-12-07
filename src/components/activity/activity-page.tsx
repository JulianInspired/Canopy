"use client";

import { DashboardActivity } from "@/components/dashboard-activity";
import { useWorkspace } from "@/components/providers/workspace";
import { AccountMenu } from "@/components/shell/account-menu";
import { PageLoader } from "@/components/ui/misc";

/** Everything that's happened across the workspace, told by Fern, newest first. */
export function ActivityPage() {
  const ws = useWorkspace();
  if (ws.loading) return <PageLoader label="Loading activity" />;
  return (
    <div className="relative mx-auto w-full max-w-3xl px-4 py-5 md:px-8 md:py-10">
      <div className="absolute top-5 right-6 z-30">
        <AccountMenu />
      </div>
      <h1 className="text-[24px] font-semibold tracking-tight md:text-[26px]">Activity</h1>
      <DashboardActivity className="mt-5" />
    </div>
  );
}
