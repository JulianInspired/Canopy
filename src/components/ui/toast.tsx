"use client";

import { Check, CircleAlert, Info } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type Tone = "default" | "success" | "error";
type ToastFn = (message: string, tone?: Tone) => void;

interface ToastItem {
  id: number;
  message: string;
  tone: Tone;
}

const ToastContext = createContext<ToastFn>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(0);

  const toast = useCallback<ToastFn>((message, tone = "default") => {
    nextId.current += 1;
    const id = nextId.current;
    setItems((current) => [...current.slice(-2), { id, message, tone }]);
    window.setTimeout(() => setItems((current) => current.filter((t) => t.id !== id)), 2600);
  }, []);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-6 z-[100] flex flex-col items-center gap-2"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className={cn(
              "flex animate-slide-up items-center gap-2 rounded-full px-4 py-2 text-[13px] font-medium shadow-pop",
              t.tone === "error" ? "bg-danger text-white" : "bg-ink text-white",
            )}
          >
            {t.tone === "success" && <Check className="size-3.5" strokeWidth={2.5} />}
            {t.tone === "error" && <CircleAlert className="size-3.5" />}
            {t.tone === "default" && <Info className="size-3.5 opacity-70" />}
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastFn {
  return useContext(ToastContext);
}
