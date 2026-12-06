"use client";

import { useEffect, useState, type ReactNode } from "react";
import { RequestPanelProvider } from "@/components/requests/request-panel";
import { ProjectActionsProvider } from "./project-actions";
import { Sidebar } from "./sidebar";

const STORAGE_KEY = "canopy.sidebar.collapsed";

export function AppShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);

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
          {/* Floating navigation card, detached from the window edges. */}
          <div className="shrink-0 py-3 pl-3">
            <Sidebar collapsed={collapsed} onToggle={toggle} />
          </div>
          <main className="relative min-w-0 flex-1 overflow-y-auto">{children}</main>
        </div>
      </RequestPanelProvider>
    </ProjectActionsProvider>
  );
}
