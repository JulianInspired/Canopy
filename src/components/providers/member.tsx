"use client";

import type { ReactNode } from "react";
import { AssistantProvider } from "@/components/assistant/assistant-panel";
import { RequestPanelProvider } from "@/components/requests/request-panel";
import { SearchProvider } from "@/components/search/search";
import type { Profile } from "@/lib/types";
import { NotificationsProvider } from "./notifications";
import { UploadsProvider } from "./uploads";
import { WorkspaceProvider } from "./workspace";

export function MemberProviders({ me, children }: { me: Profile; children: ReactNode }) {
  return (
    <WorkspaceProvider me={me}>
      <NotificationsProvider>
        <UploadsProvider>
          <AssistantProvider>
            {/* The Request pop-up and search work on every member page, the full-screen canvas included. */}
            <RequestPanelProvider>
              <SearchProvider>{children}</SearchProvider>
            </RequestPanelProvider>
          </AssistantProvider>
        </UploadsProvider>
      </NotificationsProvider>
    </WorkspaceProvider>
  );
}
