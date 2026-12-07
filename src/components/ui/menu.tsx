"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type SyntheticEvent,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

const MenuClose = createContext<() => void>(() => {});

interface TriggerProps {
  onClick: (event: ReactMouseEvent) => void;
  "aria-expanded": boolean;
  "aria-haspopup": "menu";
}

interface MenuProps {
  trigger: (props: TriggerProps) => ReactNode;
  children: ReactNode;
  align?: "start" | "end";
  side?: "bottom" | "top";
  className?: string;
}

export function Menu({ trigger, children, align = "end", side = "bottom", className }: MenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  // When the menu closes with focus in it (or lost with it, after picking an item), hand focus back
  // to its button. A dialog opened from the item then returns focus there when it closes, too.
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const active = document.activeElement;
    if (!active || active === document.body || ref.current?.contains(active)) {
      ref.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus({ preventScroll: true });
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative inline-flex">
      {trigger({
        onClick: (event) => {
          event.stopPropagation();
          event.preventDefault();
          setOpen((v) => !v);
        },
        "aria-expanded": open,
        "aria-haspopup": "menu",
      })}
      {open && (
        <MenuClose.Provider value={close}>
          <div
            role="menu"
            onClick={(event) => event.stopPropagation()}
            className={cn(
              "absolute z-50 min-w-48 animate-pop-in rounded-lg border border-line bg-surface p-1 shadow-pop",
              align === "end" ? "right-0" : "left-0",
              side === "bottom" ? "top-full mt-1.5" : "bottom-full mb-1.5",
              className,
            )}
          >
            {children}
          </div>
        </MenuClose.Provider>
      )}
    </div>
  );
}

interface MenuItemProps {
  icon?: ReactNode;
  children: ReactNode;
  onSelect?: () => void;
  danger?: boolean;
  active?: boolean;
  hint?: ReactNode;
  disabled?: boolean;
}

export function MenuItem({ icon, children, onSelect, danger, active, hint, disabled }: MenuItemProps) {
  const close = useContext(MenuClose);
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close();
        onSelect?.();
      }}
      className={cn(
        "flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] outline-none focus-visible:bg-hover disabled:opacity-40 pointer-coarse:py-2.5 pointer-coarse:text-[14px]",
        danger ? "text-danger transition-colors hover:bg-danger-soft" : "text-ink hl",
        active && "bg-hover",
      )}
    >
      {icon && <span className={cn("flex size-4 items-center justify-center", !danger && "text-muted")}>{icon}</span>}
      <span className="flex-1 truncate">{children}</span>
      {hint && <span className="text-[11px] text-faint">{hint}</span>}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-line-soft" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium tracking-wide text-faint uppercase">{children}</div>;
}

// ---------------------------------------------------------------------------
// Right-click menus
// ---------------------------------------------------------------------------
interface ContextMenuState {
  x: number;
  y: number;
  content: ReactNode;
}

/**
 * A menu that opens where you right-click. Call `open(event, items)` from an
 * onContextMenu handler and render `menu` once. Text fields keep the browser's
 * own menu, and Shift + right-click always does.
 */
export function useContextMenu() {
  const [state, setState] = useState<ContextMenuState | null>(null);
  const close = useCallback(() => setState(null), []);

  const open = useCallback((event: ReactMouseEvent, content: ReactNode) => {
    const target = event.target as HTMLElement | null;
    if (event.shiftKey || target?.closest("input, textarea, [contenteditable='true']")) return;
    event.preventDefault();
    event.stopPropagation();
    let x = event.clientX;
    let y = event.clientY;
    if (x === 0 && y === 0) {
      // Opened from the keyboard (menu key / Shift+F10): place it on the element.
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      x = rect.left + 12;
      y = rect.top + Math.min(rect.height, 32);
    }
    setState({ x, y, content });
  }, []);

  const menu = state ? (
    <ContextMenuPopup x={state.x} y={state.y} onClose={close}>
      {state.content}
    </ContextMenuPopup>
  ) : null;

  return { open, close, menu };
}

function ContextMenuPopup({ x, y, onClose, children }: { x: number; y: number; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  // Keep it on screen: flip left or up when it would run off an edge.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const pad = 8;
    const { width, height } = el.getBoundingClientRect();
    const left = x + width + pad > window.innerWidth ? Math.max(pad, x - width) : x;
    const top = y + height + pad > window.innerHeight ? Math.max(pad, window.innerHeight - height - pad) : y;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = "visible";
    el.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
  }, [x, y]);

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Close only the menu, not whatever else listens for Escape.
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    const onScroll = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    // Keys pressed in the menu are for the menu, not page shortcuts (Delete, Enter, tool keys).
    event.stopPropagation();
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []);
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (event.key === "ArrowDown") next = (index + 1) % items.length;
    else if (event.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    else if (event.key === "Tab") return onClose();
    if (next === null) return;
    event.preventDefault();
    items[next].focus();
  };

  // React bubbles events out of a portal to the component that rendered it, so
  // stop them here: otherwise a click in the menu also reaches, say, the canvas
  // it was opened on and starts a pan there.
  const stop = (event: SyntheticEvent) => event.stopPropagation();

  return createPortal(
    <MenuClose.Provider value={onClose}>
      <div
        ref={ref}
        role="menu"
        onKeyDown={onKeyDown}
        onPointerDown={stop}
        onPointerUp={stop}
        onMouseDown={stop}
        onClick={stop}
        onDoubleClick={stop}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
        style={{ left: x, top: y, visibility: "hidden" }}
        className="fixed z-[70] max-h-[calc(100dvh-16px)] min-w-52 animate-pop-in overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-pop"
      >
        {children}
      </div>
    </MenuClose.Provider>,
    document.body,
  );
}
