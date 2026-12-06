"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/workspace";
import { RequestPanelProvider, useNewRequestCount } from "@/components/requests/request-panel";
import { InstallHint } from "./install-hint";
import { PhoneTabBar, PhoneTopBar } from "./phone-shell";
import { ProjectActionsProvider } from "./project-actions";
import { Sidebar } from "./sidebar";
import { useLongPressMenus } from "./touch";

const STORAGE_KEY = "canopy.sidebar.collapsed";

export function AppShell({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const newRequests = useNewRequestCount(ws.workspace?.id, ws.team);
  const [collapsed, setCollapsed] = useState(false);
  useLongPressMenus();

  useEffect(() => {
    try {
      // Restore the viewer's preference after hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "1");
    } catch {
      // Storage unavailable — default to expanded.
    }
  }, []);

  const toggle = () => {
    setCollapsed((value) => {
      try {
        window.localStorage.setItem(STORAGE_KEY, value ? "0" : "1");
      } catch {}
      return !value;
    });
  };

  return (
    <ProjectActionsProvider>
      <RequestPanelProvider>
        <div className="flex h-full overflow-hidden bg-canvas">
          {/* Floating navigation card, detached from the window edges. Phones get the bars below instead. */}
          <div className="shrink-0 py-3 pl-3 max-md:hidden">
            <Sidebar collapsed={collapsed} onToggle={toggle} newRequests={newRequests} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <PhoneTopBar />
            <main className="relative min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</main>
            <InstallHint />
            <PhoneTabBar newRequests={newRequests} />
          </div>
        </div>
      </RequestPanelProvider>
    </ProjectActionsProvider>
  );
}
