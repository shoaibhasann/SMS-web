"use client";

import { type FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { normalizeIndianMobile } from "@/lib/auth/phone";
import { createClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/ui/brand-logo";
import { SlidingIndicator } from "@/components/ui/sliding-indicator";

const modes = [
  { id: "teacher", label: "Teacher", detail: "Invitation from your school" },
  { id: "student", label: "Student", detail: "Admission number, date of birth and mobile" },
  { id: "parent", label: "Guardian", detail: "Invitation from your school" },
] as const;

export default function ActivatePage() {
  const router = useRouter();
  const supabase = createClient();
  const [mode, setMode] = useState<(typeof modes)[number]["id"]>("teacher");
  const [admissionNo, setAdmissionNo] = useState("");
  const [dob, setDob] = useState("");
  const [mobile, setMobile] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode !== "student" || loading) return;
    setLoading(true);
    setError("");

    const result = await supabase.rpc("activate_student", { p_admission_no: admissionNo.trim(), p_dob: dob, p_mobile: normalizeIndianMobile(mobile)?.slice(3) ?? mobile.trim() });

    setLoading(false);
    if (result.error) {
      setError(result.error.message.replace(/^.*?: /, ""));
      return;
    }
    router.replace("/dashboard");
    router.refresh();
  }

  return (
    <main className="min-h-dvh bg-[var(--bg)] p-4 sm:p-6">
      <div className="card mx-auto max-w-3xl space-y-6 p-5 sm:p-8">
        <header className="space-y-4">
          <div className="flex items-center gap-3">
            <BrandLogo size={36} />
            <p className="text-xl font-semibold">SMS</p>
          </div>
          <div className="page-header"><div><h1 className="page-title">Verify your school account</h1>
            <p className="page-description">Choose your school role to get started.</p></div></div>
        </header>
        <div className="space-y-5">
          <div role="group" aria-label="School role" className="page-tabs flex flex-wrap">
            <SlidingIndicator className="rounded-none" />
            {modes.map(({ id, label, detail }) => (
              <button
                key={id}
                type="button"
                aria-label={`${label} ${detail}`}
                aria-pressed={mode === id}
                disabled={loading}
                onClick={() => { setMode(id); setError(""); }}
                className="min-h-11!"
              >
                {label}
              </button>
            ))}
          </div>
          {mode !== "student" ? (
            <section className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-4">
              <h2 className="section-title">Open your {mode === "teacher" ? "teacher" : "guardian"} invitation</h2>
              <p className="mt-2 text-sm muted">
                {mode === "teacher"
                  ? "Ask your school to send you an invitation link. Open the link and sign in using the email address your school invited."
                  : "Ask your school to send you an invitation link. Open it and verify the same email address or mobile number the school invited."}
              </p>
              {mode === "parent" && (
                <p className="mt-2 text-sm muted">Signed in with a mobile number? Open guardian contact settings from Account settings and set an app password. Use your mobile number and that password to sign in to the SMS Android app.</p>
              )}
            </section>
          ) : (
            <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block min-w-0 text-sm font-semibold">
                <span>Admission number</span>
                <input required value={admissionNo} onChange={(e) => setAdmissionNo(e.target.value)} className="field" placeholder="e.g. ADM-2026-001" />
              </label>
              <label className="block min-w-0 text-sm font-semibold">
                <span>Date of birth</span>
                <input required type="date" value={dob} onChange={(e) => setDob(e.target.value)} className="field" />
              </label>
              <label className="block min-w-0 text-sm font-semibold">
                <span>Registered mobile</span>
                <input required type="tel" inputMode="tel" autoComplete="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} className="field" placeholder="10 digit mobile number" />
              </label>
              {error && (
                <div role="alert" className="notice notice-error col-span-full">
                  {error}
                </div>
              )}
              <p className="col-span-full text-xs muted">Enter the details your school has on file. Signed in with Google? To use the SMS Android app, set a password using Forgot your password? in Account settings and enter the same Google email address.</p>
              <div className="col-span-full">
                <button type="submit" disabled={loading} className="btn btn-primary min-h-11">
                  {loading ? <><Loader2 className="motion-safe:animate-spin" size={17} aria-hidden="true" /> Verifying…</> : "Verify & activate account"}
                </button>
              </div>
            </form>
          )}
          <p className="text-xs muted">For admin, principal, finance or reception access, ask your school admin to assign the role.</p>
        </div>
      </div>
    </main>
  );
}
