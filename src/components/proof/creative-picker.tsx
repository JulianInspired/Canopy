"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialogs";
import { Modal } from "@/components/ui/modal";
import type { AssetWithVersions } from "@/lib/types";
import { cn, latestVersion } from "@/lib/utils";
import { CreativeThumb } from "./creative-thumb";

/** Pick other canvases from the project to copy onto this one. */
export function CreativePicker({
  open,
  onClose,
  assets,
  urls,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  assets: AssetWithVersions[];
  urls: Record<string, string>;
  onPick: (assets: AssetWithVersions[]) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Add other canvases"
      description="Copies each canvas's latest layout onto this one. The originals, their versions and feedback stay as they are."
    >
      <PickerBody assets={assets} urls={urls} onCancel={onClose} onPick={onPick} />
    </Modal>
  );
}

function PickerBody({
  assets,
  urls,
  onCancel,
  onPick,
}: {
  assets: AssetWithVersions[];
  urls: Record<string, string>;
  onCancel: () => void;
  onPick: (assets: AssetWithVersions[]) => void;
}) {
  const [chosen, setChosen] = useState<string[]>([]);
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <>
      {assets.length === 0 ? (
        <p className="py-8 text-center text-[13px] text-muted">There are no other canvases in this project yet.</p>
      ) : (
        <div className="grid max-h-[55vh] grid-cols-3 gap-3 overflow-y-auto p-0.5">
          {assets.map((asset) => {
            const latest = latestVersion(asset.versions);
            const on = chosen.includes(asset.id);
            return (
              <button
                key={asset.id}
                type="button"
                onClick={() => toggle(asset.id)}
                className={cn(
                  "group relative overflow-hidden rounded-lg border text-left transition",
                  on ? "border-accent ring-2 ring-accent" : "border-line hover:border-[#d6d1c6]",
                )}
              >
                <div className="relative aspect-[4/3] bg-dots">
                  <CreativeThumb version={latest} items={asset.items} urls={urls} alt="" />
                </div>
                <div className="truncate border-t border-line-soft px-2.5 py-1.5 text-[12px] font-medium">{asset.title}</div>
                {on && (
                  <span className="absolute top-2 right-2 flex size-5 items-center justify-center rounded-full bg-accent text-ink">
                    <Check className="size-3" strokeWidth={3} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      <DialogFooter>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={chosen.length === 0}
          onClick={() => {
            onPick(chosen.map((id) => assets.find((a) => a.id === id)!).filter(Boolean));
            onCancel();
          }}
        >
          {chosen.length ? `Add ${chosen.length}` : "Add"}
        </Button>
      </DialogFooter>
    </>
  );
}
