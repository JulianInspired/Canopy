"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useProject } from "@/components/providers/project";
import { cn } from "@/lib/utils";

/** Create a blank canvas in this project and open it. */
export function useNewCanvas() {
  const { project, createCanvas } = useProject();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!project || busy) return;
    setBusy(true);
    const asset = await createCanvas();
    setBusy(false);
    if (asset) router.push(`/projects/${project.id}/creatives/${asset.id}`);
  };

  return { create, busy };
}

/** The "+" card at the start of the Canvas grid. */
export function NewCanvasTile() {
  const { create, busy } = useNewCanvas();
  return <NewCanvasTileView busy={busy} onClick={() => void create()} />;
}

export function NewCanvasTileView({ busy, onClick }: { busy?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-label="New canvas"
      className={cn(
        "group flex min-h-[250px] flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed border-line bg-dots text-[13px] font-medium text-muted transition",
        "hover:border-inspired hover:text-ink disabled:opacity-60",
      )}
    >
      <span className="flex size-11 items-center justify-center rounded-full bg-surface shadow-soft ring-1 ring-line transition group-hover:bg-inspired group-hover:text-white group-hover:ring-inspired">
        <Plus className={cn("size-5", busy && "animate-spin")} />
      </span>
      New canvas
    </button>
  );
}
