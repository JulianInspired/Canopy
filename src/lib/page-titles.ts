import type { Metadata } from "next";
import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServer } from "@/lib/supabase/server";

// Browser-tab titles for project and canvas pages, so open tabs and history
// can be told apart. Server only. Each reads one row with the visitor's own
// session, so Row Level Security applies: anything they can't see (or an id
// that doesn't exist) falls back to the plain "Canopy" title.

/** "Summer poster · Canopy" */
export async function projectTitle(projectId: string): Promise<Metadata> {
  if (!isSupabaseConfigured) return {};
  const db = await createSupabaseServer();
  const { data } = await db.from("projects").select("name").eq("id", projectId).maybeSingle();
  const name = typeof data?.name === "string" ? data.name.trim() : "";
  return name ? { title: name } : {};
}

/** "Untitled canvas · Summer poster · Canopy" */
export async function canvasTitle(assetId: string): Promise<Metadata> {
  if (!isSupabaseConfigured) return {};
  const db = await createSupabaseServer();
  const { data } = await db.from("assets").select("title, project:projects(name)").eq("id", assetId).maybeSingle();
  if (!data) return {};
  const project = (Array.isArray(data.project) ? data.project[0] : data.project) as { name?: string } | null;
  const parts = [data.title, project?.name].map((part) => (typeof part === "string" ? part.trim() : "")).filter(Boolean);
  return parts.length ? { title: parts.join(" · ") } : {};
}
