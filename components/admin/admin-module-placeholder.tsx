"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export function AdminModulePlaceholder({ moduleName }: { moduleName: string }) {
  const title = moduleName
    .replace(/-/g, " ")
    .replace(/^\w/, (letter) => letter.toUpperCase());

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="page-header">
        <div><h1 className="page-title">{title}</h1><p className="page-description">This module is still in development.</p></div>
      </header>
      <section className="empty-state">
        <h2 className="section-title text-[var(--text)]">Coming soon</h2>
        <Link href="/dashboard" className="btn btn-secondary" aria-label="Return to Dashboard">
          <ArrowLeft size={16} aria-hidden="true" /> Return to dashboard
        </Link>
      </section>
    </div>
  );
}
