import type { SupabaseClient } from "@supabase/supabase-js";
import { CREATIVES_BUCKET } from "@/lib/env";
import { addVersion, createAsset } from "@/lib/data";
import type { Asset, AssetVersion } from "@/lib/types";
import { itemStoragePath, readImageSize, storagePathFor, uploadWithProgress, validateImage } from "@/lib/upload";

interface Target {
  workspaceId: string;
  projectId: string;
}

/**
 * Upload a file as the next version (v+1) of an existing creative. The page
 * carries forward; the file replaces `replaceItemId` (or the only image).
 */
export async function uploadVersionFile(
  db: SupabaseClient,
  target: Target & { assetId: string },
  file: File,
  onProgress?: (fraction: number) => void,
  replaceItemId?: string | null,
): Promise<AssetVersion> {
  const invalid = validateImage(file);
  if (invalid) throw new Error(invalid);

  const versionId = crypto.randomUUID();
  const path = storagePathFor({ ...target, versionId, file });
  const size = await readImageSize(file);

  await uploadWithProgress(db, path, file, onProgress);
  try {
    return await addVersion(db, {
      id: versionId,
      asset_id: target.assetId,
      storage_path: path,
      mime_type: file.type,
      width: size?.width ?? null,
      height: size?.height ?? null,
      file_size: file.size,
      replace_item_id: replaceItemId ?? null,
    });
  } catch (error) {
    await db.storage.from(CREATIVES_BUCKET).remove([path]);
    throw error;
  }
}

/** Create a new creative (v1) from a dropped, picked or pasted file. */
export async function uploadNewCreative(
  db: SupabaseClient,
  target: Target,
  file: File,
  title: string,
  onProgress?: (fraction: number) => void,
): Promise<Asset> {
  const invalid = validateImage(file);
  if (invalid) throw new Error(invalid);

  const asset = await createAsset(db, { project_id: target.projectId, title: title.slice(0, 200) });
  try {
    await uploadVersionFile(db, { ...target, assetId: asset.id }, file, onProgress);
  } catch (error) {
    await db.from("assets").delete().eq("id", asset.id);
    throw error;
  }
  return asset;
}

/** Upload an image that's being added to a creative's page. Returns its storage path. */
export async function uploadItemFile(
  db: SupabaseClient,
  target: Target & { assetId: string; itemId: string },
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  const invalid = validateImage(file);
  if (invalid) throw new Error(invalid);
  const path = itemStoragePath({ ...target, file });
  await uploadWithProgress(db, path, file, onProgress);
  return path;
}

/** Copy another creative's image into this creative's folder, so deleting the source can't break the page. */
export async function copyIntoPage(
  db: SupabaseClient,
  target: Target & { assetId: string; itemId: string },
  sourcePath: string,
): Promise<string> {
  const ext = sourcePath.split(".").pop() ?? "png";
  const path = `${target.workspaceId}/${target.projectId}/${target.assetId}/items/${target.itemId}.${ext}`;
  const { error } = await db.storage.from(CREATIVES_BUCKET).copy(sourcePath, path);
  if (error) throw new Error(error.message);
  return path;
}
