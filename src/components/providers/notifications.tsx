"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as data from "@/lib/data";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { AppNotification } from "@/lib/types";
import { useWorkspace } from "./workspace";

interface NotificationsValue {
  /** False until the database has notifications (migration 013): the bell stays hidden. */
  available: boolean;
  /** The latest ones in the current workspace, newest first. */
  items: AppNotification[];
  unread: number;
  /** True until the first load for this workspace is back. */
  loading: boolean;
  refresh: () => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
}

const NotificationsContext = createContext<NotificationsValue | null>(null);

type Loaded = { workspaceId: string; items: AppNotification[]; unread: number };

/**
 * Your notifications, shared by every bell on the page. New ones arrive live
 * (Realtime, which only sends each person their own rows), and the list also
 * refreshes every minute and when you come back to the tab, in case the live
 * connection dropped.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const db = getSupabaseBrowser();
  const { me, workspace } = useWorkspace();
  const workspaceId = workspace?.id ?? null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [available, setAvailable] = useState(true);
  const timer = useRef<number | undefined>(undefined);

  const load = useCallback(() => {
    if (!workspaceId) return;
    Promise.all([data.listNotifications(db, workspaceId), data.countUnreadNotifications(db, workspaceId)])
      .then(([items, unread]) => {
        setAvailable(true);
        setLoaded({ workspaceId, items, unread });
      })
      .catch((error) => {
        if (data.isMissingTable(error)) setAvailable(false);
      });
  }, [db, workspaceId]);

  /** Coalesce bursts (several notifications from one action) into one refetch. */
  const refresh = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(load, 250);
  }, [load]);

  // Before migration 013 there's nothing to fetch: ask once per page load, then stop.
  useEffect(() => {
    if (!available) return;
    load();
    const every = window.setInterval(load, 60_000);
    const onVisible = () => document.visibilityState === "visible" && load();
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(every);
      window.clearTimeout(timer.current);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [available, load]);

  useEffect(() => {
    if (!workspaceId || !available) return;
    const channel = db
      .channel(`canopy:inbox:${me.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${me.id}` }, refresh)
      .subscribe();
    return () => {
      void db.removeChannel(channel);
    };
  }, [available, db, me.id, refresh, workspaceId]);

  const current = loaded && loaded.workspaceId === workspaceId ? loaded : null;

  const markRead = useCallback(
    (id: string) => {
      if (!workspaceId) return;
      setLoaded((prev) => {
        if (!prev || prev.workspaceId !== workspaceId) return prev;
        const hit = prev.items.find((n) => n.id === id && !n.read_at);
        if (!hit) return prev;
        const at = new Date().toISOString();
        return { ...prev, unread: Math.max(0, prev.unread - 1), items: prev.items.map((n) => (n.id === id ? { ...n, read_at: at } : n)) };
      });
      data.markNotificationsRead(db, workspaceId, [id]).catch(load);
    },
    [db, load, workspaceId],
  );

  const markAllRead = useCallback(() => {
    if (!workspaceId) return;
    const at = new Date().toISOString();
    setLoaded((prev) =>
      prev && prev.workspaceId === workspaceId
        ? { ...prev, unread: 0, items: prev.items.map((n) => (n.read_at ? n : { ...n, read_at: at })) }
        : prev,
    );
    data.markNotificationsRead(db, workspaceId).catch(load);
  }, [db, load, workspaceId]);

  const value = useMemo<NotificationsValue>(
    () => ({
      available,
      items: current?.items ?? [],
      unread: current?.unread ?? 0,
      loading: !current,
      refresh,
      markRead,
      markAllRead,
    }),
    [available, current, markAllRead, markRead, refresh],
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications(): NotificationsValue {
  const value = useContext(NotificationsContext);
  if (!value) throw new Error("useNotifications needs NotificationsProvider");
  return value;
}
