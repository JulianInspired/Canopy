"use client";

import { useSyncExternalStore } from "react";

/**
 * A small piece of UI state remembered on this device (localStorage), shared
 * by every component that reads it. The server render always sees
 * `fallback`; the saved value takes over once the page has hydrated.
 */
export function storedString<T extends string>(key: string, parse: (raw: string | null) => T, fallback: T) {
  const listeners = new Set<() => void>();
  let memory: T | null = null;

  const read = (): T => {
    if (memory !== null) return memory;
    try {
      return parse(window.localStorage.getItem(key));
    } catch {
      return fallback;
    }
  };

  const write = (value: T) => {
    memory = value;
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Private mode: the choice lasts until the page reloads.
    }
    listeners.forEach((listener) => listener());
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return function useStored(): [T, (value: T) => void] {
    return [useSyncExternalStore(subscribe, read, () => fallback), write];
  };
}
