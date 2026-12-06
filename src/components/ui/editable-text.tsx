"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface EditableTextProps {
  value: string;
  onSave: (value: string) => Promise<void> | void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  allowEmpty?: boolean;
  maxLength?: number;
  disabled?: boolean;
}

/** Text that turns into an input on click. Enter saves, Escape cancels. */
export function EditableText({
  value,
  onSave,
  placeholder,
  className,
  inputClassName,
  allowEmpty = false,
  maxLength = 200,
  disabled,
}: EditableTextProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const commit = async () => {
    const next = draft.trim();
    setEditing(false);
    if (next === value.trim() || (!next && !allowEmpty)) {
      setDraft(value);
      return;
    }
    try {
      await onSave(next);
    } catch {
      setDraft(value);
    }
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        value={draft}
        maxLength={maxLength}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") void commit();
          if (event.key === "Escape") {
            setDraft(value);
            setEditing(false);
          }
        }}
        className={cn(
          "-mx-1.5 rounded-md bg-surface px-1.5 outline-none ring-2 ring-[#ebe6dc]",
          className,
          inputClassName,
        )}
      />
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        setDraft(value);
        setEditing(true);
      }}
      title={disabled ? undefined : "Click to edit"}
      className={cn(
        "-mx-1.5 max-w-full truncate rounded-md px-1.5 text-left enabled:hl disabled:cursor-default",
        !value && "text-faint",
        className,
      )}
    >
      {value || placeholder}
    </button>
  );
}
