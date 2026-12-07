"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef } from "react";
import { isSupabaseConfigured } from "@/lib/env";
import { getSupabaseBrowser } from "@/lib/supabase/client";

export const projectTopic = (projectId: string) => `canopy:project:${projectId}`;
/** Workspace-wide changes: the project list, sidebar and Projects page. */
export const workspaceTopic = (workspaceId: string) => `canopy:workspace:${workspaceId}`;

/**
 * Live sync over Supabase Realtime Broadcast.
 *
 * Every view of a project (gallery, board, canvas, share link) joins the
 * project's topic. After any write, the writer sends a data-free "changed"
 * ping and every other viewer refetches through its own access path (RLS for
 * members, the share RPC for guests). Pings carry no content, so guests on a
 * public channel never receive data they couldn't already load.
 *
 * Returns `notify()` to call after a successful write.
 */
export function useLiveSync(topic: string | null, onChange: () => void): () => void {
  const channelRef = useRef<RealtimeChannel | null>(null);
  const callbackRef = useRef(onChange);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    callbackRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (!topic || !isSupabaseConfigured) return;
    const supabase = getSupabaseBrowser();
    const channel = supabase.channel(topic, { config: { broadcast: { self: false } } });
    channel
      .on("broadcast", { event: "changed" }, () => {
        // Coalesce bursts (e.g. multi-file uploads) into one refetch.
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => callbackRef.current(), 200);
      })
      .subscribe();
    channelRef.current = channel;
    return () => {
      window.clearTimeout(timerRef.current);
      channelRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [topic]);

  return useCallback(() => {
    void channelRef.current?.send({ type: "broadcast", event: "changed", payload: { at: Date.now() } });
  }, []);
}
