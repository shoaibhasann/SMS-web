"use client";

import { useRef, useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";

export function RequestPasswordResetForm() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/auth/recovery/request", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      if (!response.ok) throw new Error();
      setSent(true);
    } catch {
      setError("The request could not be submitted. Check your email address and try again.");
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }

  if (sent) {
    return (
      <div role="status" className="notice notice-success mt-6">
        If an account exists for that email, look for a password reset link. Open the latest link in this browser.
      </div>
    );
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4">
      <label className="block text-sm font-semibold">
        <span>Email</span>
        <input required type="email" autoComplete="email" maxLength={254} value={email}
          onChange={(event) => setEmail(event.target.value)} className="field" placeholder="name@school.com" />
      </label>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
      <button type="submit" disabled={loading}
        className="btn btn-primary min-h-11 w-full">
        {loading && <Loader2 className="motion-safe:animate-spin" size={17} aria-hidden="true" />}
        {loading ? "Sending…" : "Send reset link"}
      </button>
    </form>
  );
}
