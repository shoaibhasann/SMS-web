"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";

// Keep the contents mounted so closing the dialog preserves drafts and unconfirmed requests.
export function WorkspaceDialog({ open, title, titleId, description, descriptionId, role = "dialog", locked, wide, closeLabel = "Close", focusTitle, onClose, children }: {
  open: boolean;
  title: string;
  titleId?: string;
  description?: string;
  descriptionId?: string;
  role?: "dialog" | "alertdialog";
  locked: boolean;
  wide?: boolean;
  closeLabel?: string;
  focusTitle?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const id = useId();
  const headingId = titleId ?? id;
  const detailId = description ? descriptionId ?? `${headingId}-description` : undefined;

  useEffect(() => {
    const element = dialog.current;
    return () => {
      const opener = trigger.current;
      queueMicrotask(() => {
        if (element && !element.isConnected && opener?.isConnected && element.ownerDocument.activeElement === element.ownerDocument.body) {
          opener.focus({ preventScroll: true });
        }
      });
    };
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      const focused = element.ownerDocument.activeElement;
      trigger.current = focused instanceof HTMLElement ? focused : null;
      element.showModal();
      if (focusTitle) element.ownerDocument.getElementById(headingId)?.focus();
      else element.querySelector<HTMLElement>("[data-dialog-autofocus]")?.focus();
    } else if (!open && element.open) {
      element.close();
      trigger.current?.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [open, focusTitle, headingId]);

  return (
    <dialog ref={dialog} role={role} aria-modal="true" aria-labelledby={headingId} aria-describedby={detailId}
      onCancel={(event) => { event.preventDefault(); if (!locked) onClose(); }}
      // A close the browser forces (CloseWatcher) skips cancel; keep React state in step so the dialog can reopen.
      onClose={() => { if (open) onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        if (!locked) onClose();
      }}
      className={`fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] ${wide ? "max-w-3xl" : "max-w-lg"} overflow-y-auto border border-[var(--border)] bg-[var(--surface)] p-5 text-[var(--text)] backdrop:bg-[var(--overlay)] sm:p-6`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0 pt-2">
          <h2 id={headingId} tabIndex={focusTitle ? -1 : undefined} className="text-lg font-semibold [overflow-wrap:anywhere]">{title}</h2>
          {description && <p id={detailId} className="mt-1 text-sm muted [overflow-wrap:anywhere]">{description}</p>}
        </div>
        <button type="button" aria-label={closeLabel} disabled={locked} onClick={onClose} className="btn btn-ghost -mr-2 size-11 shrink-0 p-0">
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
