"use client";

import type { ReactNode } from "react";
import { AssistantProvider } from "@/components/assistant/assistant-panel";
import type { Profile } from "@/lib/types";
import { UploadsProvider } from "./uploads";
import { WorkspaceProvider } from "./workspace";

export function MemberProviders({ me, children }: { me: Profile; children: ReactNode }) {
  return (
    <WorkspaceProvider me={me}>
      <UploadsProvider>
        <AssistantProvider>{children}</AssistantProvider>
      </UploadsProvider>
    </WorkspaceProvider>
  );
}
