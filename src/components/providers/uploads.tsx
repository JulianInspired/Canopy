"use client";

import { Check, CircleAlert, ImageUp, X } from "lucide-react";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { ProgressBar } from "@/components/ui/misc";
import { cn, errorMessage } from "@/lib/utils";

interface UploadItem {
  id: string;
  name: string;
  progress: number;
  state: "uploading" | "done" | "error";
  error?: string;
}

type RunUpload = <T>(name: string, task: (onProgress: (fraction: number) => void) => Promise<T>) => Promise<T | null>;

const UploadsContext = createContext<RunUpload | null>(null);

/** Tracks uploads app-wide and renders a quiet progress tray in the corner. */
export function UploadsProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<UploadItem[]>([]);

  const patch = useCallback((id: string, update: Partial<UploadItem>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...update } : item)));
  }, []);

  const run = useCallback<RunUpload>(
    async (name, task) => {
      const id = crypto.randomUUID();
      setItems((current) => [...current, { id, name, progress: 0, state: "uploading" }]);
      try {
        const result = await task((fraction) => patch(id, { progress: fraction }));
        patch(id, { state: "done", progress: 1 });
        window.setTimeout(() => setItems((current) => current.filter((i) => i.id !== id)), 1800);
        return result;
      } catch (error) {
        patch(id, { state: "error", error: errorMessage(error, "Upload failed") });
        return null;
      }
    },
    [patch],
  );

  const dismiss = (id: string) => setItems((current) => current.filter((i) => i.id !== id));

  return (
    <UploadsContext.Provider value={run}>
      {children}
      {items.length > 0 && (
        <div className="fixed right-5 bottom-5 z-[70] w-72 animate-slide-up rounded-xl border border-line bg-surface p-2 shadow-pop">
          <div className="flex items-center gap-2 px-2 pt-1 pb-2 text-[12px] font-medium text-muted">
            <ImageUp className="size-3.5" />
            Uploads
          </div>
          <ul className="max-h-64 space-y-1 overflow-y-auto">
            {items.map((item) => (
              <li key={item.id} className="rounded-lg px-2 py-1.5 hover:bg-canvas">
                <div className="flex items-center gap-2 text-[12.5px]">
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  {item.state === "done" && <Check className="size-3.5 text-status-approved-ink" strokeWidth={2.5} />}
                  {item.state === "uploading" && (
                    <span className="text-[11px] text-faint tabular-nums">{Math.round(item.progress * 100)}%</span>
                  )}
                  {item.state === "error" && (
                    <button type="button" aria-label="Dismiss" onClick={() => dismiss(item.id)} className="text-faint hover:text-ink">
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>
                {item.state === "error" ? (
                  <p className="mt-1 flex items-center gap-1 text-[11.5px] text-danger">
                    <CircleAlert className="size-3" /> {item.error}
                  </p>
                ) : (
                  <ProgressBar value={item.progress} className={cn("mt-1.5", item.state === "done" && "opacity-40")} />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </UploadsContext.Provider>
  );
}

export function useUploads(): RunUpload {
  const run = useContext(UploadsContext);
  if (!run) throw new Error("useUploads must be used inside <UploadsProvider>");
  return run;
}
