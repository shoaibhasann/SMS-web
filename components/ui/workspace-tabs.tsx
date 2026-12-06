"use client";

import type { ReactNode } from "react";

export function WorkspaceTabs<T extends string>({ id, label, tabs, value, onChange, disabled }: {
  id: string;
  label: string;
  tabs: readonly { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-5 overflow-x-auto border-b border-[var(--border)] px-1 sm:gap-7">
      {tabs.map((tab, index) => (
        <button key={tab.id} type="button" role="tab" id={`${id}-tab-${tab.id}`} aria-selected={value === tab.id}
          aria-controls={`${id}-panel-${tab.id}`} tabIndex={value === tab.id ? 0 : -1} disabled={disabled}
          className="min-h-11 shrink-0 whitespace-nowrap border-b-2 border-transparent px-1.5 py-2 text-sm font-semibold text-[var(--muted)] hover:text-[var(--text)] focus-visible:-outline-offset-2 aria-selected:border-[var(--primary)] aria-selected:text-[var(--primary)]"
          onClick={() => onChange(tab.id)} onKeyDown={(event) => {
            const last = tabs.length - 1;
            const nextIndex = { ArrowLeft: (index + last) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: last }[event.key];
            if (nextIndex === undefined) return;
            event.preventDefault();
            const nextTab = tabs[nextIndex].id;
            onChange(nextTab);
            event.currentTarget.ownerDocument.getElementById(`${id}-tab-${nextTab}`)?.focus();
          }}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function WorkspaceTabPanel({ group, tab, activeTab, className, children }: {
  group: string;
  tab: string;
  activeTab: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="tabpanel" id={`${group}-panel-${tab}`} aria-labelledby={`${group}-tab-${tab}`}
      hidden={tab !== activeTab} tabIndex={0} className={className}>
      {children}
    </div>
  );
}
