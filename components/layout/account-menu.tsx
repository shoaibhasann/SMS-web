"use client";

import Link from "next/link";
import { ChevronDown, LogOut, Palette, Settings, Loader2 } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ThemeToggle } from "@/components/ui/theme-toggle";

const action = "account-menu-action flex min-h-11 w-full items-center gap-2.5 rounded-[var(--radius-sm)] px-2.5 text-[15px] motion-safe:transition-colors focus-visible:outline-offset-[-2px] lg:min-h-9";

export function AccountMenu({ identity, name, email, onLogout, signingOut }: {
  identity: ReactNode;
  name: string;
  email: string;
  onLogout: () => void;
  signingOut: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [appearance, setAppearance] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstLink = useRef<HTMLAnchorElement>(null);
  const pinned = useRef(false);
  const focusFirst = useRef(false);
  const panelId = useId();
  const appearanceId = useId();
  const identityId = useId();
  const close = useCallback(() => {
    pinned.current = false;
    focusFirst.current = false;
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    if (focusFirst.current) {
      firstLink.current?.focus();
      focusFirst.current = false;
    }
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const focusInside = container.current?.contains(document.activeElement);
      close();
      if (focusInside) {
        event.preventDefault();
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [close, open]);

  return <div ref={container} className="relative shrink-0"
    onPointerEnter={(event) => { if (event.pointerType === "mouse") setOpen(true); }}
    onPointerLeave={() => {
      if (!pinned.current && !container.current?.contains(document.activeElement)) close();
    }}
    onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) close();
    }}>
    <button ref={trigger} type="button" aria-label="Account options" aria-describedby={email ? identityId : undefined} aria-expanded={open} aria-controls={open ? panelId : undefined}
      className="account-menu-action flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-[var(--radius-sm)] px-1.5 motion-safe:transition-[background-color,scale] motion-safe:duration-100 motion-safe:active:scale-[.98] lg:min-h-9 lg:min-w-9"
      onClick={() => {
        if (open && pinned.current) close();
        else { pinned.current = true; setOpen(true); }
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          pinned.current = true;
          if (open) firstLink.current?.focus();
          else { focusFirst.current = true; setOpen(true); }
        }
      }}>
      {identity}
      {email && <span id={identityId} className="sr-only">{email}</span>}
      <ChevronDown size={14} aria-hidden="true" className="hidden muted sm:block" />
    </button>
    {open && <div className="absolute right-0 top-full z-40 w-[min(288px,calc(100vw-2rem))] pt-2">
      <div id={panelId} role="group" aria-label="Account options" className="account-menu-panel max-h-[calc(100dvh-64px)] overflow-y-auto overscroll-contain rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--text)] shadow-[var(--shadow-pop)]">
        <div className="mb-1 border-b border-[var(--border)] px-2.5 py-2">
          <p className="truncate text-[15px] font-semibold">{name}</p>
          {email && <p className="break-all text-[13px] muted">{email}</p>}
        </div>
        <Link ref={firstLink} href="/account/settings" className={action} onClick={close}>
          <Settings size={16} aria-hidden="true" className="muted" /> Account settings
        </Link>
        <button type="button" className={action} aria-expanded={appearance} aria-controls={appearance ? appearanceId : undefined} onClick={() => setAppearance(!appearance)}>
          <Palette size={16} aria-hidden="true" className="muted" /> Appearance <ChevronDown size={14} aria-hidden="true" className={`ml-auto muted motion-safe:transition-transform ${appearance ? "rotate-180" : ""}`} />
        </button>
        {appearance && <div id={appearanceId} className="px-3 pb-3 pt-1">
          <p className="mb-2 text-[13px] muted">Choose a theme or follow your device.</p>
          <ThemeToggle />
        </div>}
        <div className="mt-1 border-t border-[var(--border)] pt-1">
          <button type="button" className={`${action} text-[var(--danger)] disabled:text-[var(--muted)]`} disabled={signingOut} onClick={onLogout}>
            {signingOut ? <Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" /> : <LogOut size={16} aria-hidden="true" />}
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </div>
    </div>}
  </div>;
}
