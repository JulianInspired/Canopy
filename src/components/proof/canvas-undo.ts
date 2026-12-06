"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import { useUndo, useUndoScope, type UndoStep } from "@/components/providers/undo";
import type { ItemPatch } from "@/lib/data";
import type { CanvasItem } from "@/lib/types";

// Cmd/Ctrl+Z on a canvas page: moving, resizing, layer order, label text and
// style, adding and deleting. Each canvas has its own history while it's open.

export interface CanvasOps {
  /** The items as they are now. */
  items: () => CanvasItem[];
  insert: (item: CanvasItem) => unknown;
  update: (id: string, patch: ItemPatch) => unknown;
  /** Take an item off the page but keep its file: an undo may bring it back. */
  remove: (item: CanvasItem) => unknown;
  /** The item is gone for good: its file can go too, if nothing else uses it. */
  release?: (item: CanvasItem) => void;
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const thing = (item: CanvasItem) => (item.kind === "image" ? "an image" : "a label");

function changeLabel(item: CanvasItem, keys: (keyof ItemPatch)[]): string {
  if (keys.includes("text")) return "editing a label";
  if (keys.includes("x") || keys.includes("y")) return `moving ${thing(item)}`;
  if (keys.includes("width") || keys.includes("height")) return `resizing ${thing(item)}`;
  if (keys.includes("z")) return "changing the layer order";
  if (keys.includes("style")) return "changing a label's style";
  return `changing ${thing(item)}`;
}

export function useCanvasUndo(scope: string, ops: CanvasOps) {
  useUndoScope(scope, 2);
  const history = useUndo();
  const opsRef = useRef(ops);
  useLayoutEffect(() => {
    opsRef.current = ops;
  });
  /** Steps that added an item, by item id. */
  const addedBy = useRef(new WeakMap<UndoStep, string>());

  return useMemo(() => {
    const find = (id: string) => opsRef.current.items().find((i) => i.id === id);
    /** The newest step added this item (nothing else has happened since). */
    const justAdded = (id: string) => {
      const latest = history.latest(scope);
      return latest && addedBy.current.get(latest) === id ? latest : undefined;
    };

    return {
      /** An item was put on the page (and saved). */
      added(item: CanvasItem) {
        let saved = item;
        const step = history.record(scope, {
          label: item.kind === "image" ? "adding an image" : "adding a label",
          undo: () => {
            const current = find(item.id);
            if (!current) return;
            saved = current;
            return opsRef.current.remove(current);
          },
          redo: () => opsRef.current.insert(saved),
          discard: (undone) => {
            if (undone) opsRef.current.release?.(saved);
          },
        });
        addedBy.current.set(step, item.id);
      },

      /** Call before applying an edit, so the step knows what it was. */
      changing(id: string, patch: ItemPatch) {
        const before = find(id);
        if (!before) return;
        // Typing into a label you just added is part of adding it.
        if ("text" in patch && justAdded(id)) return;
        const keys = (Object.keys(patch) as (keyof ItemPatch)[]).filter((k) => !same(before[k], patch[k]));
        if (keys.length === 0) return;
        const was = Object.fromEntries(keys.map((k) => [k, before[k]])) as ItemPatch;
        const now = Object.fromEntries(keys.map((k) => [k, patch[k]])) as ItemPatch;
        history.record(scope, {
          label: changeLabel(before, keys),
          undo: () => opsRef.current.update(id, was),
          redo: () => opsRef.current.update(id, now),
        });
      },

      /** Take an item off the page, undoably. */
      remove(item: CanvasItem) {
        const current = find(item.id) ?? item;
        const added = justAdded(item.id);
        if (added && !current.text?.trim()) {
          // A label added and left empty: as if it never happened.
          history.forget(scope, added);
          opsRef.current.remove(current);
          opsRef.current.release?.(current);
          return;
        }
        opsRef.current.remove(current);
        history.record(scope, {
          label: `deleting ${thing(current)}`,
          undo: () => opsRef.current.insert(current),
          redo: () => opsRef.current.remove(current),
          discard: (undone) => {
            if (!undone) opsRef.current.release?.(current);
          },
        });
      },
    };
  }, [history, scope]);
}
