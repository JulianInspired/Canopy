"use client";

import { BringToFront, Copy, Maximize, Maximize2, Pencil, RefreshCw, SendToBack, Trash2, Type } from "lucide-react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Lightbox, type LightboxImage } from "@/components/ui/lightbox";
import { MenuItem, MenuSeparator, useContextMenu } from "@/components/ui/menu";
import { Kbd } from "@/components/ui/misc";
import type { ItemPatch } from "@/lib/data";
import { markDropHandled } from "@/lib/hooks";
import type { CanvasItem, ItemStyle, LabelColor, LabelFill, LabelSize } from "@/lib/types";
import { dragHasFiles, extractImageFiles } from "@/lib/upload";
import { clamp, cn } from "@/lib/utils";
import { boundsOf, FILLS, labelStyle, newItem, nextZ, TEXT_COLORS, TEXT_SIZES, type Point, type Rect } from "./page-items";

export type Tool = "select" | "comment";

export interface View {
  x: number;
  y: number;
  k: number;
}

export interface PagePin {
  id: string;
  number: number | null;
  itemId: string;
  /** Percentages of the image the pin sits on. */
  x: number;
  y: number;
  resolved: boolean;
}

export interface PinDraft {
  itemId: string;
  x: number;
  y: number;
}

export interface DraftPlacement {
  left: number;
  top: number;
  side: "left" | "right";
  containerHeight: number;
}

export interface PageCanvasHandle {
  fit: () => void;
  zoomBy: (factor: number) => void;
  zoomTo: (k: number) => void;
  /** Pan so a pin is centred; optionally zoom in for detail. */
  focusPin: (pin: PinDraft, options?: { zoom?: boolean }) => void;
  /** Add an empty label in the middle of the view and start editing it. */
  addText: () => void;
  /** Page point at the centre of the visible area. */
  center: () => Point;
}

interface PageCanvasProps {
  ids: { assetId: string; versionId: string };
  items: CanvasItem[];
  urlFor: (item: CanvasItem) => string | undefined;
  tool?: Tool;
  /** Move, resize, add and delete items (members, latest version). */
  canEdit?: boolean;
  pins?: PagePin[];
  showPins?: boolean;
  activePinId?: string | null;
  onPinSelect?: (id: string) => void;
  draft?: PinDraft | null;
  draftNumber?: number;
  renderDraft?: (placement: DraftPlacement) => ReactNode;
  /** Comment tool: a click on an image. */
  onPlace?: (draft: PinDraft) => void;
  onBackgroundClick?: () => void;
  onCreate?: (item: CanvasItem) => void;
  onUpdate?: (id: string, patch: ItemPatch) => void;
  onDelete?: (item: CanvasItem) => void;
  onFiles?: (files: File[], at: Point) => void;
  onReplace?: (item: CanvasItem) => void;
  onCopyImage?: (item: CanvasItem) => void;
  onSelectionChange?: (id: string | null) => void;
  /** True while dragging, resizing or typing, so the parent can hold remote refreshes. */
  onInteractingChange?: (busy: boolean) => void;
  /** Controlled view (used to sync both sides of compare mode). */
  view?: View;
  onViewChange?: (view: View) => void;
  onZoomChange?: (k: number) => void;
  fitOnLoad?: boolean;
  /** Changing this (e.g. switching versions) re-fits, unless the layout is identical. */
  fitKey?: string;
  /** Space covered on the right by a floating panel; fit and focus centre in what's left. */
  insetRight?: number;
  /** Space covered at the bottom (the phone comments sheet or composer); same idea as insetRight. */
  insetBottom?: number;
  /** Space kept free at the bottom when fitting (floating toolbar). */
  fitBottomInset?: number;
  className?: string;
  children?: ReactNode;
}

type Gesture =
  | { kind: "pan"; startX: number; startY: number; vx: number; vy: number; moved: boolean; place: boolean }
  /** Two fingers: `dist` and the midpoint are where they started, `view` the view at that moment. */
  | { kind: "pinch"; dist: number; midX: number; midY: number; view: View; moved: true }
  | { kind: "move"; id: string; startX: number; startY: number; origin: Rect; moved: boolean }
  | { kind: "resize"; id: string; startX: number; startY: number; origin: Rect; ratio: number | null; moved: boolean };

const MIN_K = 0.02;
const MAX_K = 8;
/** A finger wobbles more than a mouse, so a tap allows a little more movement. */
const TAP_SLOP = { mouse: 4, touch: 8 };
/** Two taps within this long and this close are a double-tap. */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

const isEditable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

function zoomAround(view: View, px: number, py: number, nextK: number): View {
  const k = clamp(nextK, MIN_K, MAX_K);
  return { k, x: px - (px - view.x) * (k / view.k), y: py - (py - view.y) * (k / view.k) };
}

/** Labels are sized for the zoom they're created at, so they read well on screen. */
function labelDefaults(k: number): { size: LabelSize; width: number } {
  const size: LabelSize = k >= 0.75 ? "s" : k >= 0.4 ? "m" : "l";
  return { size, width: clamp(Math.round(340 / k), 200, 2400) };
}

/**
 * A creative's page on the gridded-notebook canvas: images and text labels at
 * real size, numbered pins anchored to images, smooth zoom/pan.
 *
 * Select tool: click to select, drag to move, corner handle to resize,
 * double-click an image to enlarge or empty space to add a label.
 * Comment tool: click an image to drop a pin; drag to pan.
 * Touch: one finger pans (or taps, as a click), two fingers pinch to zoom,
 * and a double-tap zooms in on the spot (or back out to fit).
 */
export const PageCanvas = forwardRef<PageCanvasHandle, PageCanvasProps>(function PageCanvas(props, ref) {
  const {
    ids,
    items,
    urlFor,
    tool = "select",
    canEdit = false,
    pins = [],
    showPins = true,
    activePinId,
    onPinSelect,
    draft,
    draftNumber,
    renderDraft,
    onPlace,
    onBackgroundClick,
    onCreate,
    onUpdate,
    onDelete,
    onFiles,
    onReplace,
    onCopyImage,
    onSelectionChange,
    onInteractingChange,
    view: controlledView,
    onViewChange,
    onZoomChange,
    fitOnLoad = true,
    fitKey,
    insetRight = 0,
    insetBottom = 0,
    fitBottomInset = 56,
    className,
    children,
  } = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [innerView, setInnerView] = useState<View>({ x: 0, y: 0, k: 1 });
  const view = controlledView ?? innerView;
  const viewRef = useRef(view);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [live, setLive] = useState<(Rect & { id: string }) | null>(null);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [dropping, setDropping] = useState(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const [panning, setPanning] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const touches = useRef(new Map<number, Point>()); // fingers on the canvas, by pointer id
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  const lastPointer = useRef<string>("mouse");
  const animation = useRef<number | null>(null);
  const lastFit = useRef<{ key: string | undefined; sig: string } | null>(null);
  const pendingFocus = useRef<{ pin: PinDraft; zoom?: boolean } | null>(null);

  const editable = canEdit && tool === "select";
  const sorted = useMemo(() => [...items].sort((a, b) => a.z - b.z), [items]);

  useLayoutEffect(() => {
    viewRef.current = view;
  }, [view]);

  const commit = useCallback(
    (next: View) => {
      viewRef.current = next;
      setInnerView(next); // keep a local copy so leaving controlled mode is seamless
      onViewChange?.(next);
      onZoomChange?.(next.k);
    },
    [onViewChange, onZoomChange],
  );

  // Tell the parent when the user is mid-gesture or typing.
  const busy = live !== null || editingId !== null;
  useEffect(() => {
    onInteractingChange?.(busy);
  }, [busy, onInteractingChange]);

  // ---- geometry ---------------------------------------------------------------
  const rectOf = useCallback(
    (item: CanvasItem): Rect => {
      const r = live?.id === item.id ? live : item;
      const height = item.kind === "text" ? (heights[item.id] ?? item.height ?? 40) : r.height;
      return { x: r.x, y: r.y, width: r.width, height };
    },
    [heights, live],
  );

  const toScreen = (r: Rect) => ({
    left: view.x + r.x * view.k,
    top: view.y + r.y * view.k,
    width: r.width * view.k,
    height: r.height * view.k,
  });

  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const rect = containerRef.current?.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - (rect?.left ?? 0) - v.x) / v.k, y: (clientY - (rect?.top ?? 0) - v.y) / v.k };
  }, []);

  const visibleWidth = Math.max(120, box.w - insetRight);
  const visibleHeight = Math.max(120, box.h - insetBottom);

  const center = useCallback((): Point => {
    const v = viewRef.current;
    return { x: (visibleWidth / 2 - v.x) / v.k, y: (visibleHeight / 2 - v.y) / v.k };
  }, [visibleHeight, visibleWidth]);

  const bounds = useMemo(() => boundsOf(items.map(rectOf)), [items, rectOf]);
  const signature = bounds
    ? `${Math.round(bounds.x)},${Math.round(bounds.y)},${Math.round(bounds.width)},${Math.round(bounds.height)}`
    : "empty";

  const fitView = useCallback((): View | null => {
    if (!box.w || !box.h) return null;
    if (!bounds) return { k: 1, x: visibleWidth / 2, y: visibleHeight / 2 };
    const pad = clamp(Math.min(visibleWidth, visibleHeight) * 0.07, 24, 72);
    const availW = visibleWidth - pad * 2;
    // A sheet over the bottom also covers the floating toolbar, so only one of them needs room.
    const availH = visibleHeight - pad * 2 - (insetBottom > 0 ? 0 : fitBottomInset);
    const cap = Math.max(bounds.width, bounds.height) < 600 ? 3 : 1; // don't blow up big art; do enlarge icons
    const k = clamp(Math.min(availW / bounds.width, availH / bounds.height, cap), MIN_K, MAX_K);
    return {
      k,
      x: (visibleWidth - bounds.width * k) / 2 - bounds.x * k,
      y: pad + (availH - bounds.height * k) / 2 - bounds.y * k,
    };
  }, [bounds, box.h, box.w, fitBottomInset, insetBottom, visibleHeight, visibleWidth]);

  const focusView = useCallback(
    (base: View, pin: PinDraft, zoom?: boolean): View | null => {
      const item = items.find((i) => i.id === pin.itemId);
      if (!item || !box.w) return null;
      const r = rectOf(item);
      const k = zoom ? clamp(Math.max(base.k, Math.min(4, Math.max(1, base.k * 1.75))), MIN_K, MAX_K) : base.k;
      const wx = r.x + (pin.x / 100) * r.width;
      const wy = r.y + (pin.y / 100) * r.height;
      return { k, x: visibleWidth / 2 - wx * k, y: visibleHeight / 2 - wy * k };
    },
    [box.w, items, rectOf, visibleHeight, visibleWidth],
  );

  const stopAnimation = () => {
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    animation.current = null;
  };

  const animateTo = useCallback(
    (target: View, duration = 280) => {
      stopAnimation();
      const from = viewRef.current;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        const e = easeOut(t);
        commit({ x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, k: from.k + (target.k - from.k) * e });
        animation.current = t < 1 ? requestAnimationFrame(step) : null;
      };
      animation.current = requestAnimationFrame(step);
    },
    [commit],
  );

  useEffect(() => () => stopAnimation(), []);

  // Container size.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setBox({ w: entry.contentRect.width, h: entry.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Fit on first layout, and again when switching to a version whose layout
  // differs (identical layouts keep the view, so flipping reads like a diff).
  useEffect(() => {
    if (!fitOnLoad || !box.w || !box.h) return;
    const prev = lastFit.current;
    if (prev && prev.key === fitKey && prev.sig !== "empty") return;
    if (prev && prev.sig === signature) {
      lastFit.current = { key: fitKey, sig: signature };
      return;
    }
    const fitted = fitView();
    if (!fitted) return;
    lastFit.current = { key: fitKey, sig: signature };
    const pending = pendingFocus.current;
    const focused = pending ? focusView(fitted, pending.pin, pending.zoom) : null;
    if (focused) pendingFocus.current = null;
    commit(focused ?? fitted);
  }, [box.h, box.w, commit, fitKey, fitOnLoad, fitView, focusView, signature]);

  // Measure text labels (their height follows their content).
  const textObserver = useMemo(
    () =>
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver((entries) => {
            setHeights((prev) => {
              let next = prev;
              for (const entry of entries) {
                const el = entry.target as HTMLElement;
                const id = el.dataset.itemId;
                if (!id || prev[id] === el.offsetHeight) continue;
                if (next === prev) next = { ...prev };
                next[id] = el.offsetHeight;
              }
              return next;
            });
          }),
    [],
  );
  const observeText = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || !textObserver) return;
      textObserver.observe(el);
      return () => textObserver.unobserve(el);
    },
    [textObserver],
  );

  // ---- selection & lightbox -----------------------------------------------------
  const selected = tool === "select" ? (items.find((i) => i.id === selectedId) ?? null) : null;
  const selectedKey = selected?.id ?? null;
  useEffect(() => {
    onSelectionChange?.(selectedKey);
  }, [onSelectionChange, selectedKey]);

  const lightboxImages = useMemo<LightboxImage[]>(
    () =>
      items
        .filter((i) => i.kind === "image")
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .flatMap((i) => {
          const url = urlFor(i);
          return url ? [{ id: i.id, url, label: i.text ?? "" }] : [];
        }),
    [items, urlFor],
  );
  const openLightbox = useCallback(
    (id: string) => {
      const index = lightboxImages.findIndex((img) => img.id === id);
      if (index >= 0) setLightboxIndex(index);
    },
    [lightboxImages],
  );

  // ---- creating ---------------------------------------------------------------
  const addText = useCallback(
    (at: Point, text = "", anchor: "center" | "start" = "center") => {
      if (!onCreate) return;
      const { size, width } = labelDefaults(viewRef.current.k);
      const px = TEXT_SIZES[size].px;
      const origin = anchor === "center" ? { x: at.x - width / 2, y: at.y - px } : { x: at.x - 6, y: at.y - px * 0.75 };
      const item = newItem(ids, "text", { ...origin, width, height: px * 1.6 }, nextZ(items), {
        text,
        style: { size, color: "ink", fill: "none" },
      });
      onCreate(item);
      setSelectedId(item.id);
      if (!text) setEditingId(item.id);
    },
    [ids, items, onCreate],
  );

  useImperativeHandle(
    ref,
    () => ({
      fit() {
        const fitted = fitView();
        if (fitted) animateTo(fitted);
      },
      zoomBy(factor) {
        const v = viewRef.current;
        animateTo(zoomAround(v, visibleWidth / 2, visibleHeight / 2, v.k * factor), 180);
      },
      zoomTo(k) {
        const v = viewRef.current;
        animateTo(zoomAround(v, visibleWidth / 2, visibleHeight / 2, k), 220);
      },
      focusPin(pin, options) {
        if (!lastFit.current) {
          pendingFocus.current = { pin, zoom: options?.zoom }; // applied right after the first fit
          return;
        }
        const target = focusView(viewRef.current, pin, options?.zoom);
        if (target) animateTo(target, 360);
      },
      addText() {
        if (editable) addText(center());
      },
      center,
    }),
    [addText, animateTo, center, editable, fitView, focusView, visibleHeight, visibleWidth],
  );

  // When something covers more of the canvas (a sheet opens, the keyboard comes up, the
  // comments card slides in), bring the pin you're working on back into the part still visible.
  const lastVisible = useRef({ w: visibleWidth, h: visibleHeight });
  useEffect(() => {
    const before = lastVisible.current;
    lastVisible.current = { w: visibleWidth, h: visibleHeight };
    if (visibleWidth >= before.w && visibleHeight >= before.h) return;
    const target = draft ?? pins.find((p) => p.id === activePinId);
    const item = target && items.find((i) => i.id === target.itemId);
    if (!target || !item || !lastFit.current) return;
    const r = rectOf(item);
    const v = viewRef.current;
    const left = v.x + (r.x + (target.x / 100) * r.width) * v.k;
    const top = v.y + (r.y + (target.y / 100) * r.height) * v.k;
    const margin = 24;
    if (left >= margin && left <= visibleWidth - margin && top >= margin + 26 && top <= visibleHeight - margin) return;
    const next = focusView(v, target);
    if (next) animateTo(next, 300);
  }, [activePinId, animateTo, draft, focusView, items, pins, rectOf, visibleHeight, visibleWidth]);

  // ---- input: wheel, keys, paste ---------------------------------------------
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if ((event.target as HTMLElement).closest("[data-scroll]")) return;
      event.preventDefault();
      stopAnimation();
      const v = viewRef.current;
      if (event.ctrlKey || event.metaKey) {
        const rect = el.getBoundingClientRect();
        const delta = clamp(event.deltaY, -60, 60);
        commit(zoomAround(v, event.clientX - rect.left, event.clientY - rect.top, v.k * Math.exp(-delta * 0.01)));
      } else {
        const scale = event.deltaMode === 1 ? 16 : 1;
        commit({ ...v, x: v.x - event.deltaX * scale, y: v.y - event.deltaY * scale });
      }
    };
    // iOS Safari zooms the whole page on a pinch (its own gesture events), even with touch-action: none.
    const onGesture = (event: Event) => event.preventDefault();
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGesture);
    el.addEventListener("gesturechange", onGesture);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGesture);
      el.removeEventListener("gesturechange", onGesture);
    };
  }, [commit]);

  // Hold space to pan with a plain drag (Figma muscle memory).
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isEditable(e.target)) {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setSpaceDown(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (lightboxIndex !== null || isEditable(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || !selected) return;
      switch (event.key) {
        case "Delete":
        case "Backspace":
          if (!editable || !onDelete) return;
          onDelete(selected);
          setSelectedId(null);
          break;
        case "Enter":
          if (selected.kind === "image") openLightbox(selected.id);
          else if (editable) setEditingId(selected.id);
          else return;
          break;
        case "Escape":
          setSelectedId(null);
          return; // let the workspace handle Escape too
        default:
          return;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editable, lightboxIndex, onDelete, openLightbox, selected]);

  useEffect(() => {
    if (!canEdit || !onFiles) return;
    const onPaste = (event: ClipboardEvent) => {
      if (isEditable(event.target)) return;
      const files = extractImageFiles(event.clipboardData);
      if (files.length) {
        event.preventDefault();
        onFiles(files, center());
        return;
      }
      const text = event.clipboardData?.getData("text/plain")?.trim();
      if (text && onCreate) {
        event.preventDefault();
        addText(center(), text.slice(0, 5000));
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [addText, canEdit, center, onCreate, onFiles]);

  // ---- pointer gestures -----------------------------------------------------
  const imageAt = (clientX: number, clientY: number): CanvasItem | undefined => {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const id = el?.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    return items.find((i) => i.id === id && i.kind === "image");
  };

  /** Two fingers down: start pinching from where they are now (container coordinates). */
  const startPinch = (): Gesture | null => {
    const [a, b] = Array.from(touches.current.values());
    const rect = containerRef.current?.getBoundingClientRect();
    if (!a || !b || !rect) return null;
    return {
      kind: "pinch",
      dist: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      midX: (a.x + b.x) / 2 - rect.left,
      midY: (a.y + b.y) / 2 - rect.top,
      view: viewRef.current,
      moved: true,
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== 1) return;
    lastPointer.current = event.pointerType;
    const target = event.target as HTMLElement;
    const onUi = !!target.closest("[data-ui]") || !!target.closest("[data-editing]");
    if (event.pointerType === "touch") {
      // The first finger of a new touch: forget any finger whose lift we never saw (it ended off the canvas).
      if (event.isPrimary) touches.current.clear();
      touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.current.size >= 2) {
        // A second finger turns whatever the first one started into a pinch.
        stopAnimation();
        event.currentTarget.setPointerCapture(event.pointerId);
        setLive(null);
        setPanning(false);
        gesture.current = startPinch();
        return;
      }
    }
    if (onUi) return;
    stopAnimation();
    const v = viewRef.current;
    event.currentTarget.setPointerCapture(event.pointerId);
    const pan = (place: boolean): Gesture => ({
      kind: "pan",
      startX: event.clientX,
      startY: event.clientY,
      vx: v.x,
      vy: v.y,
      moved: false,
      place,
    });

    if (spaceDown || event.button === 1) {
      gesture.current = pan(false);
      return;
    }
    if (tool === "comment") {
      gesture.current = pan(true);
      return;
    }
    const itemId = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    const onHandle = !!target.closest("[data-handle]");
    const id = onHandle ? selectedId : itemId;
    const item = items.find((i) => i.id === id);
    if (!item) {
      gesture.current = pan(false);
      return;
    }
    setSelectedId(item.id);
    if (editingId && editingId !== item.id) setEditingId(null);
    if (!editable) {
      gesture.current = pan(false); // viewers can still drag to look around
      return;
    }
    const origin = rectOf(item);
    gesture.current = onHandle
      ? {
          kind: "resize",
          id: item.id,
          startX: event.clientX,
          startY: event.clientY,
          origin,
          ratio: item.kind === "image" ? origin.width / Math.max(1, origin.height) : null,
          moved: false,
        }
      : { kind: "move", id: item.id, startX: event.clientX, startY: event.clientY, origin, moved: false };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (touches.current.has(event.pointerId)) touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch") {
      const [a, b] = Array.from(touches.current.values());
      const rect = containerRef.current?.getBoundingClientRect();
      if (!a || !b || !rect) return;
      // Keep the page point that was under the fingers' midpoint under it as they spread and move.
      const k = clamp((g.view.k * Math.hypot(b.x - a.x, b.y - a.y)) / g.dist, MIN_K, MAX_K);
      const wx = (g.midX - g.view.x) / g.view.k;
      const wy = (g.midY - g.view.y) / g.view.k;
      commit({ k, x: (a.x + b.x) / 2 - rect.left - wx * k, y: (a.y + b.y) / 2 - rect.top - wy * k });
      return;
    }
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    if (!g.moved && Math.hypot(dx, dy) < (event.pointerType === "touch" ? TAP_SLOP.touch : TAP_SLOP.mouse)) return;
    g.moved = true;
    const k = viewRef.current.k;
    if (g.kind === "pan") {
      if (!panning) setPanning(true);
      commit({ ...viewRef.current, x: g.vx + dx, y: g.vy + dy });
    } else if (g.kind === "move") {
      setLive({ id: g.id, ...g.origin, x: g.origin.x + dx / k, y: g.origin.y + dy / k });
    } else {
      const width = Math.max(24, g.origin.width + dx / k);
      const height = g.ratio ? width / g.ratio : g.origin.height;
      setLive({ id: g.id, ...g.origin, width, height });
    }
  };

  /** Double-tap: zoom in on the spot, or back out to fit when already zoomed in. */
  const doubleTapZoom = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const fitted = fitView();
    if (!rect || !fitted) return;
    const v = viewRef.current;
    if (v.k > fitted.k * 1.4) animateTo(fitted);
    else animateTo(zoomAround(v, clientX - rect.left, clientY - rect.top, fitted.k * 2.5), 260);
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    touches.current.delete(event.pointerId);
    const g = gesture.current;
    if (g?.kind === "pinch") {
      // One finger lifted: carry on panning with the other, without counting it as a tap.
      const [rest] = Array.from(touches.current.values());
      const v = viewRef.current;
      gesture.current = rest ? { kind: "pan", startX: rest.x, startY: rest.y, vx: v.x, vy: v.y, moved: true, place: false } : null;
      lastTap.current = null;
      return;
    }
    gesture.current = null;
    setPanning(false);
    if (!g) return;
    if (!g.moved) {
      if (g.kind !== "pan") return;
      if (event.pointerType === "touch" && !g.place) {
        const now = performance.now();
        const prev = lastTap.current;
        if (prev && now - prev.time < DOUBLE_TAP_MS && Math.hypot(event.clientX - prev.x, event.clientY - prev.y) < DOUBLE_TAP_PX) {
          lastTap.current = null;
          doubleTapZoom(event.clientX, event.clientY);
          return;
        }
        lastTap.current = { time: now, x: event.clientX, y: event.clientY };
      }
      if (g.place) {
        const hit = imageAt(event.clientX, event.clientY);
        if (hit && onPlace) {
          const r = rectOf(hit);
          const p = toWorld(event.clientX, event.clientY);
          onPlace({
            itemId: hit.id,
            x: clamp(((p.x - r.x) / r.width) * 100, 0, 100),
            y: clamp(((p.y - r.y) / r.height) * 100, 0, 100),
          });
        } else {
          onBackgroundClick?.();
        }
      } else if (!spaceDown) {
        const target = event.target as HTMLElement;
        if (!target.closest("[data-item-id]")) {
          setSelectedId(null);
          setEditingId(null);
          onBackgroundClick?.();
        }
      }
      return;
    }
    if (g.kind !== "pan" && live && onUpdate) {
      const item = items.find((i) => i.id === live.id);
      if (g.kind === "move") onUpdate(live.id, { x: Math.round(live.x), y: Math.round(live.y) });
      else if (item?.kind === "image") onUpdate(live.id, { width: Math.round(live.width), height: Math.round(live.height) });
      else onUpdate(live.id, { width: Math.round(live.width) });
    }
    setLive(null);
  };

  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (tool !== "select" || lastPointer.current === "touch") return; // touch has its own double-tap zoom
    const el = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
    if (!el || el.closest("[data-ui]") || el.closest("[data-editing]")) return;
    const id = el.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    const item = items.find((i) => i.id === id);
    if (item?.kind === "image") return openLightbox(item.id);
    if (item?.kind === "text") {
      if (!editable) return;
      setSelectedId(item.id);
      setEditingId(item.id);
      return;
    }
    if (editable) addText(toWorld(event.clientX, event.clientY), "", "start");
  };

  // ---- right-click menu -------------------------------------------------------
  const contextMenu = useContextMenu();

  const onContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-ui]") || target.closest("[data-editing]") || isEditable(target)) return;
    const id = target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId;
    const item = items.find((i) => i.id === id);

    if (!item) {
      const at = toWorld(event.clientX, event.clientY);
      contextMenu.open(
        event,
        <>
          {editable && onCreate && (
            <MenuItem icon={<Type className="size-3.5" />} onSelect={() => addText(at, "", "start")}>
              Add text here
            </MenuItem>
          )}
          <MenuItem
            icon={<Maximize className="size-3.5" />}
            hint={<Kbd>0</Kbd>}
            onSelect={() => {
              const fitted = fitView();
              if (fitted) animateTo(fitted);
            }}
          >
            Fit to screen
          </MenuItem>
        </>,
      );
      return;
    }

    const image = item.kind === "image";
    if (!image && !editable) return; // nothing to offer a viewer on a label
    if (tool === "select") {
      setSelectedId(item.id);
      if (editingId && editingId !== item.id) setEditingId(null);
    }
    const lowestZ = items.reduce((min, i) => Math.min(min, i.z), Infinity);
    contextMenu.open(
      event,
      <>
        {image && (
          <MenuItem icon={<Maximize2 className="size-3.5" />} onSelect={() => openLightbox(item.id)}>
            Enlarge
          </MenuItem>
        )}
        {image && onCopyImage && (
          <MenuItem icon={<Copy className="size-3.5" />} onSelect={() => onCopyImage(item)}>
            Copy image
          </MenuItem>
        )}
        {image && editable && onReplace && (
          <MenuItem icon={<RefreshCw className="size-3.5" />} onSelect={() => onReplace(item)}>
            Replace with a new version…
          </MenuItem>
        )}
        {!image && editable && (
          <MenuItem
            icon={<Pencil className="size-3.5" />}
            onSelect={() => {
              setSelectedId(item.id);
              setEditingId(item.id);
            }}
          >
            Edit text
          </MenuItem>
        )}
        {editable && onUpdate && (
          <>
            <MenuSeparator />
            <MenuItem icon={<BringToFront className="size-3.5" />} onSelect={() => onUpdate(item.id, { z: nextZ(items) })}>
              Bring to front
            </MenuItem>
            <MenuItem icon={<SendToBack className="size-3.5" />} onSelect={() => onUpdate(item.id, { z: lowestZ - 1 })}>
              Send to back
            </MenuItem>
          </>
        )}
        {editable && onDelete && (
          <>
            <MenuSeparator />
            <MenuItem
              danger
              icon={<Trash2 className="size-3.5" />}
              hint={<Kbd>⌫</Kbd>}
              onSelect={() => {
                onDelete(item);
                setSelectedId(null);
                setEditingId(null);
              }}
            >
              Delete
            </MenuItem>
          </>
        )}
      </>,
    );
  };

  const commitText = (item: CanvasItem, text: string, height: number) => {
    setEditingId(null);
    if (!text.trim()) {
      onDelete?.(item);
      setSelectedId(null);
      return;
    }
    if (text !== item.text || Math.round(height) !== Math.round(item.height)) {
      onUpdate?.(item.id, { text, height: Math.round(height) });
    }
  };

  // ---- render -----------------------------------------------------------------
  const selectedScreen = selected ? toScreen(rectOf(selected)) : null;
  const hovered = hoverId && hoverId !== editingId ? items.find((i) => i.id === hoverId && i.kind === "image") : undefined;
  const hoveredScreen = hovered && !live && !panning ? toScreen(rectOf(hovered)) : null;
  const pinScreen = (pin: { itemId: string; x: number; y: number }) => {
    const item = items.find((i) => i.id === pin.itemId);
    if (!item) return null;
    const r = rectOf(item);
    return {
      left: view.x + (r.x + (pin.x / 100) * r.width) * view.k,
      top: view.y + (r.y + (pin.y / 100) * r.height) * view.k,
    };
  };
  const draftScreen = draft ? pinScreen(draft) : null;
  // Dots spread out as you zoom in, but never crowd closer than 24px when zoomed out.
  const grid = 24 * clamp(view.k * 2, 1, 2);
  const cursor = panning
    ? "cursor-grabbing"
    : spaceDown
      ? "cursor-grab"
      : tool === "comment"
        ? "cursor-crosshair"
        : "cursor-default";

  return (
    <div
      ref={containerRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(event) => {
        touches.current.delete(event.pointerId);
        gesture.current = null;
        setPanning(false);
        setLive(null);
      }}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onPointerOver={(e) => {
        if (e.pointerType !== "mouse") return; // the Enlarge button is a hover thing; touch selects instead
        const target = e.target as HTMLElement;
        if (target.closest("[data-ui]")) return;
        setHoverId(target.closest<HTMLElement>("[data-item-id]")?.dataset.itemId ?? null);
      }}
      onPointerLeave={() => setHoverId(null)}
      onDragOver={(e) => {
        if (!canEdit || !onFiles || !dragHasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!dropping) setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        if (!canEdit || !onFiles || !dragHasFiles(e)) return;
        e.preventDefault();
        markDropHandled(e);
        setDropping(false);
        const files = extractImageFiles(e.dataTransfer);
        if (files.length) onFiles(files, toWorld(e.clientX, e.clientY));
      }}
      className={cn("relative h-full w-full touch-none overflow-hidden bg-notebook select-none", cursor, className)}
      style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${grid}px ${grid}px` }}
    >
      {/* Page layer: everything here is in page units and scales with zoom. */}
      <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        {sorted.map((item) => {
          const r = rectOf(item);
          const movable = editable && editingId !== item.id;
          if (item.kind === "text") {
            if (editingId === item.id) {
              return (
                <div key={item.id} data-editing className="absolute" style={{ left: r.x, top: r.y, width: r.width, zIndex: 100000 }}>
                  <TextEditor item={item} onCommit={(text, height) => commitText(item, text, height)} />
                </div>
              );
            }
            return (
              <div
                key={item.id}
                ref={observeText}
                data-item-id={item.id}
                className={cn(
                  "absolute break-words whitespace-pre-wrap",
                  movable && "cursor-move",
                  tool === "comment" && "pointer-events-none", // pins go on the images underneath
                )}
                style={{ left: r.x, top: r.y, width: r.width, zIndex: item.z, ...labelStyle(item.style) }}
              >
                {item.text || <span className="opacity-40">Label</span>}
              </div>
            );
          }
          const url = urlFor(item);
          const pixelScale = view.k * (r.width / (item.natural_width || r.width));
          return (
            <div
              key={item.id}
              data-item-id={item.id}
              className={cn("absolute bg-white shadow-asset", movable && "cursor-move")}
              style={{ left: r.x, top: r.y, width: r.width, height: r.height, zIndex: item.z }}
            >
              {url ? (
                <img
                  src={url}
                  alt={item.text ?? ""}
                  draggable={false}
                  className="pointer-events-none block size-full animate-fade-in object-fill"
                  style={{ imageRendering: pixelScale >= 3 ? "pixelated" : "auto" }}
                />
              ) : (
                <div className="size-full animate-pulse bg-press" />
              )}
            </div>
          );
        })}
      </div>

      {/* Screen-space overlays: crisp at any zoom. */}
      {hoveredScreen && hovered && hoveredScreen.width > 72 && (
        <button
          type="button"
          data-ui
          aria-label="Enlarge image"
          title="Enlarge"
          onClick={() => openLightbox(hovered.id)}
          className="absolute z-30 flex size-7 items-center justify-center rounded-full bg-ink/75 text-white shadow-lift backdrop-blur transition hover:bg-accent hover:text-ink"
          style={{ left: hoveredScreen.left + hoveredScreen.width - 36, top: hoveredScreen.top + 8 }}
        >
          <Maximize2 className="size-3.5" />
        </button>
      )}

      {selected && selectedScreen && (
        <>
          <div
            className={cn("pointer-events-none absolute z-20 rounded-[3px] ring-2 ring-accent", editingId === selected.id && "hidden")}
            style={{
              left: selectedScreen.left - 2,
              top: selectedScreen.top - 2,
              width: selectedScreen.width + 4,
              height: selectedScreen.height + 4,
            }}
          />
          {editable && editingId !== selected.id && (
            <div
              data-handle
              title={selected.kind === "image" ? "Drag to resize" : "Drag to change width"}
              className="absolute z-30 size-3.5 cursor-nwse-resize rounded-[3px] border-2 border-accent bg-white shadow-sm"
              style={{ left: selectedScreen.left + selectedScreen.width - 5, top: selectedScreen.top + selectedScreen.height - 5 }}
            />
          )}
          {!live && (selected.kind === "image" || editable) && (
            <ItemToolbar
              item={selected}
              screen={selectedScreen}
              boxWidth={visibleWidth}
              canEdit={editable}
              onEnlarge={() => openLightbox(selected.id)}
              onCopy={onCopyImage ? () => onCopyImage(selected) : undefined}
              onReplace={editable && onReplace ? () => onReplace(selected) : undefined}
              onFront={() => onUpdate?.(selected.id, { z: nextZ(items) })}
              onDelete={() => {
                onDelete?.(selected);
                setSelectedId(null);
                setEditingId(null);
              }}
              onStyle={(patch) => onUpdate?.(selected.id, { style: { ...selected.style, ...patch } })}
            />
          )}
        </>
      )}

      {showPins &&
        pins.map((pin) => {
          const pos = pinScreen(pin);
          if (!pos) return null;
          return (
            <PinMarker
              key={pin.id}
              left={pos.left}
              top={pos.top}
              label={pin.number ?? "•"}
              active={pin.id === activePinId}
              resolved={pin.resolved}
              onClick={() => onPinSelect?.(pin.id)}
            />
          );
        })}

      {draft && draftScreen && (
        <>
          <PinMarker {...draftScreen} label={draftNumber ?? "+"} active draft />
          {renderDraft?.({
            ...draftScreen,
            side: draftScreen.left + 320 > visibleWidth ? "left" : "right",
            containerHeight: visibleHeight,
          })}
        </>
      )}

      {items.length === 0 && canEdit && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center" style={{ right: insetRight, bottom: insetBottom }}>
          <div className="max-w-sm animate-fade-in rounded-2xl border border-dashed border-[#d6d1c6] bg-surface/80 px-7 py-6 text-center shadow-soft backdrop-blur">
            <p className="text-[15px] font-semibold tracking-tight">This canvas is empty</p>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
              Drop or paste images here, and double-click anywhere to add a label.
            </p>
          </div>
        </div>
      )}

      {dropping && (
        <div className="pointer-events-none absolute inset-3 z-40 flex animate-fade-in items-end justify-center rounded-2xl border-2 border-dashed border-[#bdb7aa] bg-canvas/30 pb-20">
          <div className="rounded-full bg-ink px-4 py-2 text-[13px] font-medium text-white shadow-pop">
            Drop to add to this page
          </div>
        </div>
      )}

      {children}
      {contextMenu.menu}

      <Lightbox
        images={lightboxImages}
        index={lightboxIndex}
        onIndex={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
        onCopy={
          onCopyImage
            ? (image) => {
                const item = items.find((i) => i.id === image.id);
                if (item) onCopyImage(item);
              }
            : undefined
        }
      />
    </div>
  );
});

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------
interface PinMarkerProps {
  left: number;
  top: number;
  label: number | string;
  active?: boolean;
  resolved?: boolean;
  draft?: boolean;
  onClick?: () => void;
}

/** Numbered teardrop pin; its pointed corner sits exactly on the commented spot. */
export function PinMarker({ left, top, label, active, resolved, draft, onClick }: PinMarkerProps) {
  return (
    <button
      type="button"
      data-ui
      onClick={(event) => {
        event.stopPropagation();
        onClick?.();
      }}
      style={{ left, top }}
      aria-label={`Comment ${label}`}
      className={cn(
        "absolute z-30 flex h-[26px] min-w-[26px] -translate-y-full items-center justify-center rounded-[13px_13px_13px_3px] px-1.5 text-[11.5px] font-semibold tabular-nums ring-2 ring-white transition-[transform,background-color] duration-150 hover:scale-110",
        "origin-bottom-left shadow-[0_2px_8px_rgba(0,0,0,0.18)]",
        "pointer-coarse:before:absolute pointer-coarse:before:-inset-2.5", // a bigger target for fingers
        draft && "animate-pin-drop",
        active ? "z-40 scale-110 bg-accent text-white" : resolved ? "bg-white text-status-approved-ink opacity-80" : "bg-ink text-white",
      )}
    >
      {label}
    </button>
  );
}

function TextEditor({ item, onCommit }: { item: CanvasItem; onCommit: (text: string, height: number) => void }) {
  const [value, setValue] = useState(item.text ?? "");
  const ref = useRef<HTMLTextAreaElement>(null);
  const committed = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const commit = () => {
    if (committed.current) return;
    committed.current = true;
    onCommit(value, ref.current?.offsetHeight ?? item.height);
  };

  return (
    <textarea
      ref={ref}
      value={value}
      rows={1}
      placeholder="Type a label…"
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          ref.current?.blur();
        }
      }}
      className="field-sizing-content block w-full resize-none overflow-hidden ring-2 ring-accent outline-none placeholder:text-current placeholder:opacity-40"
      style={labelStyle(item.style)}
    />
  );
}

function ItemToolbar({
  item,
  screen,
  boxWidth,
  canEdit,
  onEnlarge,
  onCopy,
  onReplace,
  onFront,
  onDelete,
  onStyle,
}: {
  item: CanvasItem;
  screen: { left: number; top: number; width: number; height: number };
  boxWidth: number;
  canEdit: boolean;
  onEnlarge: () => void;
  onCopy?: () => void;
  onReplace?: () => void;
  onFront: () => void;
  onDelete: () => void;
  onStyle: (patch: ItemStyle) => void;
}) {
  const above = screen.top > 60;
  const left = clamp(screen.left + screen.width / 2, 180, Math.max(180, boxWidth - 180));
  const top = above ? screen.top - 50 : screen.top + screen.height + 12;
  const divider = <span className="mx-0.5 h-4 w-px bg-line" />;

  const swatch = (key: string, color: string, active: boolean, onClick: () => void, label: string, ring?: boolean) => (
    <button
      key={key}
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn("flex size-6 items-center justify-center rounded-md transition hl", active && "bg-hover")}
    >
      <span
        className={cn("block size-3.5 rounded-full", ring && "ring-1 ring-black/15")}
        style={{ background: color === "transparent" ? "repeating-linear-gradient(45deg,#fff 0 3px,#e8e6e1 3px 4px)" : color }}
      />
    </button>
  );

  return (
    <div
      data-ui
      onMouseDown={(e) => e.preventDefault() /* keep focus in the label being edited */}
      className="absolute z-40 flex -translate-x-1/2 animate-pop-in items-center gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-pop"
      style={{ left, top }}
    >
      {item.kind === "image" ? (
        <>
          <ToolbarButton label="Enlarge (Enter)" onClick={onEnlarge}>
            <Maximize2 className="size-3.5" />
          </ToolbarButton>
          {onCopy && (
            <ToolbarButton label="Copy image" onClick={onCopy}>
              <Copy className="size-3.5" />
            </ToolbarButton>
          )}
          {onReplace && (
            <ToolbarButton label="Replace with a new version…" onClick={onReplace}>
              <RefreshCw className="size-3.5" />
            </ToolbarButton>
          )}
        </>
      ) : (
        canEdit && (
          <>
            {(Object.keys(TEXT_SIZES) as LabelSize[]).map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => onStyle({ size })}
                title={`Size ${TEXT_SIZES[size].label}`}
                className={cn(
                  "h-6 min-w-6 rounded-md px-1 text-[11.5px] font-semibold",
                  (item.style.size ?? "m") === size ? "bg-ink text-white" : "text-muted hl hover:text-ink",
                )}
              >
                {TEXT_SIZES[size].label}
              </button>
            ))}
            {divider}
            {(Object.keys(TEXT_COLORS) as LabelColor[]).map((color) =>
              swatch(`c-${color}`, TEXT_COLORS[color], (item.style.color ?? "ink") === color, () => onStyle({ color }), `Text ${color}`),
            )}
            {divider}
            {(Object.keys(FILLS) as LabelFill[]).map((fill) =>
              swatch(
                `f-${fill}`,
                FILLS[fill],
                (item.style.fill ?? "none") === fill,
                () => onStyle({ fill }),
                fill === "none" ? "No background" : `${fill} note`,
                true,
              ),
            )}
          </>
        )
      )}
      {canEdit && (
        <>
          {divider}
          <ToolbarButton label="Bring to front" onClick={onFront}>
            <BringToFront className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton label="Delete (⌫)" onClick={onDelete} danger>
            <Trash2 className="size-3.5" />
          </ToolbarButton>
        </>
      )}
    </div>
  );
}

function ToolbarButton({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "flex size-7 items-center justify-center rounded-md",
        danger ? "text-muted transition-colors hover:bg-danger-soft hover:text-danger" : "text-muted hl hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}
