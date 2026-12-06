"use client";

import { useState, type ReactNode } from "react";
import { Button } from "./button";
import { Field, inputClass } from "./misc";
import { Modal } from "./modal";
import { useToast } from "./toast";
import { errorMessage } from "@/lib/utils";

/** Footer row that matches Modal's own footer styling, for forms that own their buttons. */
export function DialogFooter({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-5 mt-5 -mb-5 flex items-center justify-end gap-2 rounded-b-xl border-t border-line-soft bg-canvas px-5 py-3">
      {children}
    </div>
  );
}

interface PromptDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  label: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  children?: ReactNode;
  onSubmit: (value: string) => Promise<void> | void;
}

/** Single-field dialog for naming/renaming things. */
export function PromptDialog({ open, onClose, title, description, ...form }: PromptDialogProps) {
  return (
    <Modal open={open} onClose={onClose} title={title} description={description} size="sm">
      {/* Mounted only while open, so the field starts from initialValue every time. */}
      <PromptForm {...form} onClose={onClose} />
    </Modal>
  );
}

function PromptForm({
  onClose,
  label,
  initialValue = "",
  placeholder,
  confirmLabel = "Save",
  children,
  onSubmit,
}: Omit<PromptDialogProps, "open" | "title" | "description">) {
  const [value, setValue] = useState(initialValue);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const submit = async () => {
    const trimmed = value.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onSubmit(trimmed);
      onClose();
    } catch (error) {
      toast(errorMessage(error), "error");
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="space-y-4">
        <Field label={label}>
          <input
            autoFocus
            value={value}
            placeholder={placeholder}
            onChange={(event) => setValue(event.target.value)}
            className={inputClass}
            maxLength={120}
          />
        </Field>
        {children}
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={busy} disabled={!value.trim()}>
          {confirmLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A destructive confirm that only enables once the user types `confirmText` exactly. */
export function TypedConfirmDialog({
  open,
  onClose,
  title,
  description,
  confirmText,
  confirmLabel = "Delete",
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: ReactNode;
  confirmText: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void> | void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} description={description} size="sm">
      {/* Mounted only while open, so the field starts empty every time. */}
      <TypedConfirmForm confirmText={confirmText} confirmLabel={confirmLabel} onConfirm={onConfirm} onClose={onClose} />
    </Modal>
  );
}

function TypedConfirmForm({
  confirmText,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  confirmText: string;
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const matches = value.trim() === confirmText.trim();

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (!matches || busy) return;
        setBusy(true);
        try {
          await onConfirm();
          onClose();
        } catch (error) {
          toast(errorMessage(error), "error");
          setBusy(false);
        }
      }}
    >
      <Field label={`Type “${confirmText}” to confirm`}>
        <input autoFocus value={value} onChange={(event) => setValue(event.target.value)} className={inputClass} />
      </Field>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="danger" loading={busy} disabled={!matches}>
          {confirmLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  onConfirm: () => Promise<void> | void;
}

export function ConfirmDialog({ open, onClose, title, description, confirmLabel = "Delete", onConfirm }: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } catch (error) {
                toast(errorMessage(error), "error");
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
