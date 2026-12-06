"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";

// Keep the contents mounted so closing the dialog preserves drafts and unconfirmed requests.
export function WorkspaceDialog({ open, title, titleId, description, locked, wide, onClose, children }: {
  open: boolean;
  title: string;
  titleId?: string;
  description?: string;
  locked: boolean;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const id = useId();
  const headingId = titleId ?? id;
  const descriptionId = description ? `${headingId}-description` : undefined;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      const focused = element.ownerDocument.activeElement;
      trigger.current = focused instanceof HTMLElement ? focused : null;
      element.showModal();
      element.querySelector<HTMLElement>("[data-dialog-autofocus]")?.focus();
    } else if (!open && element.open) {
      element.close();
      trigger.current?.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [open]);

  return (
    <dialog ref={dialog} role="dialog" aria-modal="true" aria-labelledby={headingId} aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); if (!locked) onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        if (!locked) onClose();
      }}
      className={`fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] ${wide ? "max-w-3xl" : "max-w-lg"} overflow-y-auto border border-[var(--border)] bg-[var(--surface)] p-5 text-[var(--text)] backdrop:bg-[var(--overlay)] sm:p-6`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="pt-2">
          <h2 id={headingId} className="text-lg font-bold">{title}</h2>
          {description && <p id={descriptionId} className="mt-1 text-sm muted">{description}</p>}
        </div>
        <button type="button" aria-label="Close" disabled={locked} onClick={onClose} className="btn btn-ghost -mr-2 size-11 shrink-0 p-0">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
