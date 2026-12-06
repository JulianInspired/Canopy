import type { SupabaseClient } from "@supabase/supabase-js";
import { newItem } from "@/components/proof/page-items";
import { copyIntoPage } from "@/lib/creatives";
import * as data from "@/lib/data";
import type { RequestAttachment } from "@/lib/types";
import { fileBaseName } from "@/lib/utils";

/** Reference images sit side by side at this height on the canvas. */
const ROW_HEIGHT = 720;
const GAP = 80;

/**
 * When a request is accepted, put its reference images on a "References"
 * canvas in the new project. The files are copied into the project's folder,
 * so deleting the request later can't break the canvas.
 */
export async function createReferencesCanvas(
  db: SupabaseClient,
  target: { workspaceId: string; projectId: string },
  attachments: RequestAttachment[],
): Promise<void> {
  if (!attachments.length) return;
  const asset = await data.createCanvas(db, { project_id: target.projectId, title: "References" });
  const { data: version, error } = await db.from("asset_versions").select("id").eq("asset_id", asset.id).single();
  if (error || !version) throw new Error(error?.message ?? "Couldn't open the References canvas");
  const ids = { assetId: asset.id, versionId: version.id as string };

  let x = 0;
  for (const [index, file] of attachments.entries()) {
    const w = file.width ?? 1200;
    const h = file.height ?? 900;
    const scale = Math.min(ROW_HEIGHT / h, 1600 / w);
    const size = { width: Math.round(w * scale), height: Math.round(h * scale) };
    const item = newItem(ids, "image", { x, y: 0, ...size }, index + 1, {
      mime_type: file.type,
      natural_width: file.width,
      natural_height: file.height,
      file_size: file.size,
      text: fileBaseName(file.name),
    });
    item.storage_path = await copyIntoPage(db, { ...target, assetId: asset.id, itemId: item.id }, file.path);
    await data.insertItem(db, item);
    x += size.width + GAP;
  }
}
