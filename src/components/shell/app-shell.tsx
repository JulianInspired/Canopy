"use client";

import { useState, type ReactNode } from "react";
import { RequestPanelProvider } from "@/components/requests/request-panel";
import { ProjectActionsProvider } from "./project-actions";
import { Sidebar } from "./sidebar";

export function AppShell({ children }: { children: ReactNode }) {
  // Every page load starts with the sidebar collapsed; it stays as you set it while you move between pages.
  const [collapsed, setCollapsed] = useState(true);
  const toggle = () => setCollapsed((value) => !value);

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
