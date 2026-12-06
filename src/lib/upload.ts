import type { SupabaseClient } from "@supabase/supabase-js";
import { CREATIVES_BUCKET, SUPABASE_KEY, SUPABASE_URL } from "@/lib/env";

export const ACCEPTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml", "image/gif"];
export const ACCEPT_ATTR = ACCEPTED_IMAGE_TYPES.join(",");
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/gif": "gif",
};

export function isAcceptedImage(file: File): boolean {
  return ACCEPTED_IMAGE_TYPES.includes(file.type);
}

/** Pull image files out of a drop or paste payload. */
export function extractImageFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files: File[] = [];
  if (data.items?.length) {
    for (const item of Array.from(data.items)) {
      if (item.kind !== "file") continue;
      const file = item.getAsFile();
      if (file && isAcceptedImage(file)) files.push(file);
    }
  }
  if (files.length === 0 && data.files?.length) {
    files.push(...Array.from(data.files).filter(isAcceptedImage));
  }
  return files;
}

/** True when a drag carries files (used to show drop zones before drop). */
export function dragHasFiles(event: { dataTransfer: DataTransfer | null }): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

export function validateImage(file: File): string | null {
  if (!isAcceptedImage(file)) return `${file.name || "That file"} isn't a PNG, JPG, WebP, GIF or SVG`;
  if (file.size > MAX_UPLOAD_BYTES) return `${file.name || "That image"} is over 50 MB`;
  return null;
}

export async function readImageSize(file: File): Promise<{ width: number; height: number } | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    if (img.naturalWidth && img.naturalHeight) {
      return { width: img.naturalWidth, height: img.naturalHeight };
    }
  } catch {
    // Fall through to SVG parsing.
  } finally {
    URL.revokeObjectURL(url);
  }
  if (file.type === "image/svg+xml") {
    const text = await file.text();
    const viewBox = text.match(/viewBox=["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
    if (viewBox) return { width: Math.round(Number(viewBox[1])), height: Math.round(Number(viewBox[2])) };
  }
  return null;
}

export function extensionFor(file: File): string {
  return EXTENSIONS[file.type] ?? "bin";
}

export function storagePathFor(ids: {
  workspaceId: string;
  projectId: string;
  assetId: string;
  versionId: string;
  file: File;
}): string {
  const ext = extensionFor(ids.file);
  return `${ids.workspaceId}/${ids.projectId}/${ids.assetId}/${ids.versionId}.${ext}`;
}

/** Images added to a creative's page live next to its versions. */
export function itemStoragePath(ids: {
  workspaceId: string;
  projectId: string;
  assetId: string;
  itemId: string;
  file: File;
}): string {
  return `${ids.workspaceId}/${ids.projectId}/${ids.assetId}/items/${ids.itemId}.${extensionFor(ids.file)}`;
}

/**
 * Upload with progress events. supabase-js' upload() has no progress callback,
 * so we call the Storage REST endpoint directly with the user's session token.
 */
export async function uploadWithProgress(
  supabase: SupabaseClient,
  path: string,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Your session expired — sign in again");
  await sendFile("POST", `${SUPABASE_URL}/storage/v1/object/${CREATIVES_BUCKET}/${path}`, file, { Authorization: `Bearer ${token}` }, onProgress);
}

/** Upload to a signed upload link from the server (no session needed). */
export async function uploadToSignedUrl(url: string, file: File, onProgress?: (fraction: number) => void): Promise<void> {
  await sendFile("PUT", url, file, {}, onProgress);
}

function sendFile(
  method: "POST" | "PUT",
  url: string,
  file: File,
  headers: Record<string, string>,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
    xhr.setRequestHeader("apikey", SUPABASE_KEY);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.setRequestHeader("cache-control", "max-age=31536000");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(1);
        resolve();
      } else {
        let message = `Upload failed (${xhr.status})`;
        try {
          message = JSON.parse(xhr.responseText).message ?? message;
        } catch {}
        reject(new Error(message));
      }
    };
    xhr.onerror = () => reject(new Error("Network error while uploading"));
    xhr.send(file);
  });
}

export function pastedTitle(): string {
  const stamp = new Date().toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Pasted image · ${stamp}`;
}
