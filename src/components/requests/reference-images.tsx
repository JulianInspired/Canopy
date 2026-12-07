"use client";

import { Camera, ImagePlus, Images, Plus, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from "react";
import { CREATIVES_BUCKET } from "@/lib/env";
import { attachmentPath, attachmentProblem, REQUEST_ATTACHMENTS } from "@/lib/requests";
import { mayShrink, shrinkPhoto } from "@/lib/shrink-image";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { RequestAttachment } from "@/lib/types";
import { dragHasFiles, readImageSize, uploadToSignedUrl, uploadWithProgress } from "@/lib/upload";
import { cn } from "@/lib/utils";

const ACCEPT = Object.keys(REQUEST_ATTACHMENTS.types).join(",");

interface Reference {
  id: string;
  /** What gets uploaded: the picked file, swapped for its shrunk copy once that's made. */
  file: File;
  /** True once `file` has been through shrinkPhoto (so a retry doesn't redo it). */
  ready?: boolean;
  name: string;
  preview: string;
  progress: number;
  status: "uploading" | "done" | "error";
  attachment?: RequestAttachment;
}

interface Options {
  /** Members upload with their own session; embeds ask the server for a signed link. */
  embedKey?: string;
  workspaceId?: string;
  requestId: string;
}

/** Screenshots and camera shots arrive as "image.png" / "image.jpg"; give them a friendlier name. */
function displayName(file: File, index: number) {
  if (file.name && !/^image\.\w+$/i.test(file.name)) return file.name;
  const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") ?? "png";
  return `${file.type === "image/png" ? "Screenshot" : "Photo"} ${index}.${ext}`;
}

/** Problems worth saying before shrinking: photos (and oversized PNGs) are only judged once shrunk. */
const earlyProblem = (file: File) =>
  mayShrink(file, REQUEST_ATTACHMENTS.maxBytes) ? null : attachmentProblem(file);

/**
 * Reference images for a request: they start uploading as soon as they're
 * added (dropped, pasted, picked or taken with the camera), into the request's
 * own folder. Big photos are shrunk first (lib/shrink-image).
 */
export function useReferenceImages({ embedKey, workspaceId, requestId }: Options) {
  const [items, setItems] = useState<Reference[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const removed = useRef(new Set<string>());
  const counter = useRef(0);
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Object URLs for the previews are freed when the form goes away.
  useEffect(() => () => itemsRef.current.forEach((i) => URL.revokeObjectURL(i.preview)), []);

  const patch = useCallback(
    (id: string, fields: Partial<Reference>) => setItems((list) => list.map((i) => (i.id === id ? { ...i, ...fields } : i))),
    [],
  );

  const upload = useCallback(
    async (item: Reference) => {
      patch(item.id, { status: "uploading", progress: 0 });
      const onProgress = (p: number) => patch(item.id, { progress: p });
      try {
        let file = item.file;
        let name = item.name;
        if (!item.ready) {
          // A HEIC this browser can't read stays as it is, and the check below says why it can't go.
          file = await shrinkPhoto(item.file, REQUEST_ATTACHMENTS.maxBytes).catch(() => item.file);
          if (file !== item.file) name = name.replace(/\.[^.]+$/, "") + ".jpg";
          patch(item.id, { file, name, ready: true });
        }
        const problem = attachmentProblem({ name, type: file.type, size: file.size });
        if (problem) throw new Error(problem);
        let path: string;
        if (embedKey) {
          const response = await fetch("/api/requests/upload", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key: embedKey, request_id: requestId, type: file.type, size: file.size }),
          });
          const link = (await response.json().catch(() => null)) as { ok: boolean; path?: string; url?: string; error?: string } | null;
          if (!link?.ok || !link.path || !link.url) throw new Error(link?.error ?? "Couldn't upload that image.");
          await uploadToSignedUrl(link.url, file, onProgress);
          path = link.path;
        } else {
          if (!workspaceId) throw new Error("No workspace to upload to.");
          path = attachmentPath(workspaceId, requestId, file.type);
          await uploadWithProgress(getSupabaseBrowser(), path, file, onProgress);
        }
        const size = await readImageSize(file);
        if (removed.current.has(item.id)) {
          if (!embedKey) void getSupabaseBrowser().storage.from(CREATIVES_BUCKET).remove([path]);
          return;
        }
        patch(item.id, {
          status: "done",
          progress: 1,
          attachment: {
            path,
            name,
            type: file.type,
            size: file.size,
            width: size?.width ?? null,
            height: size?.height ?? null,
          },
        });
      } catch (error) {
        patch(item.id, { status: "error" });
        setNote(error instanceof Error ? error.message : "Couldn't upload that image.");
      }
    },
    [embedKey, patch, requestId, workspaceId],
  );

  const add = useCallback(
    (files: File[]) => {
      if (!files.length) return;
      const room = REQUEST_ATTACHMENTS.max - itemsRef.current.length;
      const problems = files.map(earlyProblem).filter(Boolean) as string[];
      const usable = files.filter((f) => !earlyProblem(f));
      const taken = usable.slice(0, Math.max(room, 0));
      setNote(
        problems[0] ??
          (usable.length > taken.length ? `Up to ${REQUEST_ATTACHMENTS.max} images per request.` : null),
      );
      const fresh = taken.map<Reference>((file) => ({
        id: crypto.randomUUID(),
        file,
        name: displayName(file, ++counter.current),
        preview: URL.createObjectURL(file),
        progress: 0,
        status: "uploading",
      }));
      if (!fresh.length) return;
      setItems((list) => [...list, ...fresh]);
      fresh.forEach((item) => void upload(item));
    },
    [upload],
  );

  const remove = useCallback(
    (id: string) => {
      const item = itemsRef.current.find((i) => i.id === id);
      if (!item) return;
      removed.current.add(id);
      URL.revokeObjectURL(item.preview);
      setItems((list) => list.filter((i) => i.id !== id));
      setNote(null);
      // Members can tidy up straight away; embedded uploads are left for cleanup.
      if (!embedKey && item.attachment) void getSupabaseBrowser().storage.from(CREATIVES_BUCKET).remove([item.attachment.path]);
    },
    [embedKey],
  );

  const reset = useCallback(() => {
    itemsRef.current.forEach((i) => URL.revokeObjectURL(i.preview));
    removed.current.clear();
    counter.current = 0;
    setItems([]);
    setNote(null);
  }, []);

  return {
    items,
    note,
    add,
    remove,
    retry: (id: string) => {
      const item = itemsRef.current.find((i) => i.id === id);
      if (item) void upload(item);
    },
    reset,
    uploading: items.some((i) => i.status === "uploading"),
    failed: items.some((i) => i.status === "error"),
    attachments: items.flatMap((i) => (i.attachment ? [i.attachment] : [])),
  };
}

export type ReferenceImagesState = ReturnType<typeof useReferenceImages>;

/** Files in a drop or paste, in any format; the hook says which it can't take. */
export function filesFrom(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = Array.from(data.files ?? []);
  if (files.length) return files;
  return Array.from(data.items ?? [])
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((f): f is File => !!f);
}

/**
 * The References field: a drop zone, then thumbnails with upload progress.
 * Touch screens get Take photo (straight to the camera) and Choose photos instead of the drop zone.
 */
export function ReferenceImages({ state, dragging }: { state: ReferenceImagesState; dragging: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const { items, note } = state;
  const full = items.length >= REQUEST_ATTACHMENTS.max;
  const pick = () => input.current?.click();
  const shoot = () => camera.current?.click();
  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    state.add(Array.from(event.target.files ?? []));
    event.target.value = "";
  };

  return (
    <div>
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={onFiles} />
      {/* capture opens the back camera directly instead of the phone's chooser. */}
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={onFiles} />
      {items.length === 0 ? (
        <>
        <div className="hidden gap-2.5 pointer-coarse:flex">
          <PhoneButton onClick={shoot} icon={<Camera className="size-[18px]" />} label="Take photo" />
          <PhoneButton onClick={pick} icon={<Images className="size-[18px]" />} label="Choose photos" />
        </div>
        <p className="mt-1.5 hidden text-[12.5px] text-ink/45 pointer-coarse:block">
          Up to {REQUEST_ATTACHMENTS.max}. Big photos are made smaller before they send.
        </p>
        <button
          type="button"
          onClick={pick}
          className={cn(
            "flex w-full items-center gap-3.5 rounded-[18px] border border-dashed px-4 py-3.5 text-left transition-all duration-200 pointer-coarse:hidden",
            dragging
              ? "scale-[1.01] border-inspired/60 bg-white/75 shadow-[0_0_0_4px_rgba(229,104,46,0.14)]"
              : "border-ink/15 bg-white/30 hover:border-ink/25 hover:bg-white/55",
          )}
        >
          <span
            className={cn(
              "glass-rim flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-white/70 shadow-[0_4px_12px_-6px_rgba(31,31,30,0.25)] transition-colors",
              dragging ? "text-inspired" : "text-ink/55",
            )}
          >
            <ImagePlus className="size-[18px]" />
          </span>
          <span className="min-w-0">
            <span className="block text-[14px] font-medium text-ink/80">
              {dragging ? "Drop to add" : "Drop images or browse"}
            </span>
            <span className="mt-0.5 block text-[12.5px] text-ink/45">
              Paste a screenshot with <kbd className="font-sans">⌘</kbd>V. Up to {REQUEST_ATTACHMENTS.max}, 10 MB each.
            </span>
          </span>
        </button>
        </>
      ) : (
        <div
          className={cn(
            "flex flex-wrap gap-2.5 rounded-[18px] p-1 transition-all duration-200",
            dragging && "bg-white/60 shadow-[0_0_0_2px_rgba(229,104,46,0.45),0_0_0_6px_rgba(229,104,46,0.12)]",
          )}
        >
          {items.map((item) => (
            <Thumb key={item.id} item={item} onRemove={() => state.remove(item.id)} onRetry={() => state.retry(item.id)} />
          ))}
          {!full && (
            <button
              type="button"
              onClick={shoot}
              aria-label="Take a photo"
              title="Take a photo"
              className="hidden size-[72px] items-center justify-center rounded-[16px] border border-dashed border-ink/20 bg-white/30 text-ink/45 transition-colors active:bg-white/60 pointer-coarse:flex"
            >
              <Camera className="size-5" />
            </button>
          )}
          {!full && (
            <button
              type="button"
              onClick={pick}
              aria-label="Add images"
              title="Add images"
              className="flex size-[72px] items-center justify-center rounded-[16px] border border-dashed border-ink/20 bg-white/30 text-ink/45 transition-colors hover:border-ink/30 hover:bg-white/60 hover:text-ink/70"
            >
              <Plus className="size-5" />
            </button>
          )}
        </div>
      )}
      {note && (
        <p role="alert" className="mt-1.5 text-[12.5px] text-danger">
          {note}
        </p>
      )}
    </div>
  );
}

function PhoneButton({ onClick, icon, label }: { onClick: () => void; icon: ReactNode; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[16px] border border-dashed border-ink/15 bg-white/40 px-2 py-3.5 text-[13.5px] font-medium whitespace-nowrap text-ink/75 transition-colors active:bg-white/70"
    >
      <span className="text-ink/55">{icon}</span>
      {label}
    </button>
  );
}

function Thumb({ item, onRemove, onRetry }: { item: Reference; onRemove: () => void; onRetry: () => void }) {
  const radius = 15;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="glass-pop group relative size-[72px]" title={item.name}>
      <img
        src={item.preview}
        alt={item.name}
        className={cn(
          "size-full rounded-[16px] object-cover shadow-[0_6px_16px_-8px_rgba(31,31,30,0.45)] ring-1 ring-white/90 transition-[filter,opacity] duration-300",
          item.status !== "done" && "opacity-80 saturate-50",
        )}
      />
      {item.status === "uploading" && (
        <span className="absolute inset-0 flex items-center justify-center rounded-[16px] bg-white/35">
          <svg viewBox="0 0 36 36" className="size-9 -rotate-90" aria-label={`Uploading, ${Math.round(item.progress * 100)}%`}>
            <circle cx="18" cy="18" r={radius} fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth="3.5" />
            <circle
              cx="18"
              cy="18"
              r={radius}
              fill="none"
              stroke="#e5682e"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - Math.max(0.04, item.progress))}
              className="transition-[stroke-dashoffset] duration-200"
            />
          </svg>
        </span>
      )}
      {item.status === "error" && (
        <button
          type="button"
          onClick={onRetry}
          aria-label={`Retry ${item.name}`}
          title="Didn't upload. Click to try again."
          className="absolute inset-0 flex items-center justify-center rounded-[16px] bg-danger/35 text-white transition-colors hover:bg-danger/50"
        >
          <RotateCcw className="size-5" />
        </button>
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${item.name}`}
        className="absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full bg-white/90 text-ink/60 shadow-[0_2px_6px_rgba(31,31,30,0.2)] ring-1 ring-black/5 transition hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 pointer-coarse:opacity-100"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

/** Drag-and-drop wiring for the whole form: any drop of files counts. */
export function useFileDrop(onFiles: (files: File[]) => void) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  return {
    dragging,
    handlers: {
      onDragEnter: (event: DragEvent) => {
        if (!dragHasFiles(event)) return;
        event.preventDefault();
        depth.current++;
        setDragging(true);
      },
      onDragOver: (event: DragEvent) => {
        if (!dragHasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      },
      onDragLeave: (event: DragEvent) => {
        if (!dragHasFiles(event)) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setDragging(false);
      },
      onDrop: (event: DragEvent) => {
        if (!dragHasFiles(event)) return;
        event.preventDefault();
        depth.current = 0;
        setDragging(false);
        onFiles(filesFrom(event.dataTransfer));
      },
    },
  };
}
