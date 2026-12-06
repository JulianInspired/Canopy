"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { useToast } from "@/components/ui/toast";
import { errorMessage } from "@/lib/utils";

// Undo and redo with Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z (or Ctrl+Y).
//
// History is kept per scope: project edits share one ("app"), and each canvas
// has its own while it's open, so Cmd+Z on a canvas only undoes that canvas.
// The scope with the highest priority that's mounted is the one the keys use.
// Text fields keep the browser's own undo: the keys are ignored while typing.

export interface UndoStep {
  /** What the change did, as "Undid …" would finish it: `moving an image`. */
  label: string;
  undo: () => unknown;
  redo: () => unknown;
  /**
   * The step has left history for good (pushed out, or its scope closed).
   * `undone` says whether it was undone at the time, so a step that keeps a
   * deleted file around knows whether that file is still needed.
   */
  discard?: (undone: boolean) => void;
}

interface UndoApi {
  /** Add a change to a scope's history. Clears what could be redone there. */
  record: (scope: string, step: UndoStep) => UndoStep;
  /** The newest step that could be undone in a scope. */
  latest: (scope: string) => UndoStep | undefined;
  /** Drop a step without running it (a change that cancelled itself out). */
  forget: (scope: string, step: UndoStep) => void;
  undo: () => void;
  redo: () => void;
  /** Make `scope` answer the keys while mounted; higher `priority` wins. Returns the cleanup. */
  enter: (scope: string, priority: number) => () => void;
}

/** Steps kept per scope. */
const LIMIT = 50;

interface History {
  done: UndoStep[];
  undone: UndoStep[];
}

const UndoContext = createContext<UndoApi | null>(null);

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export function UndoProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const histories = useRef(new Map<string, History>());
  const scopes = useRef<{ scope: string; priority: number; order: number }[]>([]);
  const order = useRef(0);
  /** Steps run one after another, so quick presses land in order. */
  const queue = useRef<Promise<void>>(Promise.resolve());

  const historyOf = useCallback((scope: string) => {
    let history = histories.current.get(scope);
    if (!history) {
      history = { done: [], undone: [] };
      histories.current.set(scope, history);
    }
    return history;
  }, []);

  const activeScope = useCallback(() => {
    let best: (typeof scopes.current)[number] | undefined;
    for (const s of scopes.current) {
      if (!best || s.priority > best.priority || (s.priority === best.priority && s.order > best.order)) best = s;
    }
    return best?.scope;
  }, []);

  const run = useCallback(
    (direction: "undo" | "redo") => {
      queue.current = queue.current.then(async () => {
        const scope = activeScope();
        if (!scope) return;
        const history = historyOf(scope);
        const from = direction === "undo" ? history.done : history.undone;
        const to = direction === "undo" ? history.undone : history.done;
        const step = from.pop();
        if (!step) {
          toast(direction === "undo" ? "Nothing to undo" : "Nothing to redo");
          return;
        }
        try {
          await step[direction]();
          to.push(step);
          toast(`${direction === "undo" ? "Undid" : "Redid"} ${step.label}`);
        } catch (error) {
          // The change stays as it was; this step can't be replayed any more.
          step.discard?.(direction === "redo");
          toast(errorMessage(error, `Couldn't ${direction} that`), "error");
        }
      });
    },
    [activeScope, historyOf, toast],
  );

  const api = useMemo<UndoApi>(
    () => ({
      record(scope, step) {
        const history = historyOf(scope);
        for (const old of history.undone.splice(0)) old.discard?.(true);
        history.done.push(step);
        while (history.done.length > LIMIT) history.done.shift()?.discard?.(false);
        return step;
      },
      latest: (scope) => histories.current.get(scope)?.done.at(-1),
      forget(scope, step) {
        const history = histories.current.get(scope);
        if (!history) return;
        history.done = history.done.filter((s) => s !== step);
        history.undone = history.undone.filter((s) => s !== step);
      },
      undo: () => run("undo"),
      redo: () => run("redo"),
      enter(scope, priority) {
        order.current += 1;
        const entry = { scope, priority, order: order.current };
        scopes.current.push(entry);
        return () => {
          scopes.current = scopes.current.filter((s) => s !== entry);
          if (scopes.current.some((s) => s.scope === scope)) return;
          // Nothing shows this scope any more: its history goes with it.
          const history = histories.current.get(scope);
          histories.current.delete(scope);
          history?.done.forEach((s) => s.discard?.(false));
          history?.undone.forEach((s) => s.discard?.(true));
        };
      },
    }),
    [historyOf, run],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || isTyping(event.target)) return;
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      const redo = (key === "z" && event.shiftKey) || (key === "y" && event.ctrlKey && !event.metaKey);
      if (key !== "z" && !redo) return;
      // Not behind an open dialog or the image lightbox.
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      if (redo) api.redo();
      else api.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [api]);

  return <UndoContext.Provider value={api}>{children}</UndoContext.Provider>;
}

export function useUndo(): UndoApi {
  const ctx = useContext(UndoContext);
  if (!ctx) throw new Error("useUndo must be used inside <UndoProvider>");
  return ctx;
}

/** While mounted, Cmd/Ctrl+Z works on `scope`'s history (the highest `priority` mounted wins). */
export function useUndoScope(scope: string, priority = 1) {
  const { enter } = useUndo();
  useEffect(() => enter(scope, priority), [enter, priority, scope]);
}
