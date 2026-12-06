"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { guardianAttendancePath, rememberFamilyChild } from "@/lib/attendance/family";
import { createClient } from "@/lib/supabase/client";
import { LoadingState } from "@/components/ui/skeleton";
import { needsAuthenticatorStep } from "@/lib/auth/authenticator-step";
import { mfaPath } from "@/lib/auth/staff-mfa";
import { MAX_PASSWORD_BYTES, MIN_PASSWORD_LENGTH, passwordProblem } from "@/lib/account/password-rule";
import { BrandLogo } from "@/components/ui/brand-logo";
import { acceptGuardianRecovery, GuardianRecoveryError, loadGuardianRecoveryClaim, type GuardianRecoveryClaim } from "@/lib/guardian-invitations/recovery";
import { GuardianPhoneOtpForm } from "./phone-otp-form";

const primaryButton = "login-submit";
const textButton = "btn btn-ghost";
const unavailable = "This invitation is expired, revoked, already used, or no longer available. Ask your school for a new link if you still need access.";

type Account = { id: string; email?: string };
type InvitationKind = "guardian" | "teacher" | "recovery";

const invitationDetails = {
  guardian: {
    title: "Guardian invitation",
    description: "Link your account to your child’s school records.",
    route: "/guardian-invite",
    rpc: "accept_guardian_invitation",
    access: "view the child’s attendance history",
    account: "Create a guardian account",
    dashboard: "attendance",
  },
  teacher: {
    title: "Teacher invitation",
    description: "Link your account to your teaching workspace.",
    route: "/teacher-invite",
    rpc: "accept_teacher_invitation",
    access: "open your teaching workspace",
    account: "Create a teacher account",
    dashboard: "dashboard",
  },
  recovery: {
    title: "Guardian account recovery", route: "/guardian-recover", rpc: "accept_guardian_account_recovery",
    description: "Restore access to your child’s school records.",
    access: "restore your existing child links and school history", account: "Create the replacement account", dashboard: "attendance",
  },
} as const;

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function getInviteHash() {
  return window.location.hash;
}

export function SchoolInvitationPage({ kind }: { kind: InvitationKind }) {
  const { title, description } = invitationDetails[kind];
  // Keep the bearer token out of HTTP URLs, auth callbacks and persistent storage.
  const hash = useSyncExternalStore(subscribeToHash, getInviteHash, () => null);
  const token = hash?.match(/^#token=([a-f0-9]{64})$/)?.[1];

  return (
    <main className="grid min-h-screen place-items-center bg-[var(--bg)] p-4 sm:p-6">
      <section className="card w-full min-w-0 max-w-lg" aria-labelledby="school-invite-heading">
        <header className="space-y-4 p-5 pb-0 sm:p-7 sm:pb-0">
          <p className="flex items-center gap-2.5 text-lg font-semibold"><BrandLogo size={32} />SMS</p>
          <div>
            <h1 id="school-invite-heading" className="page-title">{title}</h1>
            <p className="page-description">{description}</p>
          </div>
        </header>
        <div className="space-y-5 p-5 sm:p-7">
          {hash === null ? <LoadingState variant="form" className="text-sm muted">{kind === "recovery" ? "Opening recovery link…" : "Opening invitation…"}</LoadingState>
            : token ? <SchoolInviteForm key={token} token={token} kind={kind} />
            : (
              <>
                <p className="text-sm muted">{kind === "recovery"
                  ? "Open the private recovery link your school shared with you. If you just confirmed your email, reopen that link to finish restoring your access."
                  : "Open the original invitation from your school. If you just confirmed your email, reopen that link to finish linking your account."}</p>
                <Link href="/login" className="btn btn-secondary">Back to sign in</Link>
              </>
            )}
        </div>
      </section>
    </main>
  );
}

function SchoolInviteForm({ token, kind }: { token: string; kind: InvitationKind }) {
  const details = invitationDetails[kind];
  const router = useRouter();
  const [client] = useState(createClient);
  const [account, setAccount] = useState<Account | null>();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [destinationPath, setDestinationPath] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const actionInFlight = useRef(false);
  const [claim, setClaim] = useState<GuardianRecoveryClaim>();
  const [method, setMethod] = useState<"email" | "phone">("email");
  const recoveryOperation = useRef<AbortController | null>(null), recoveryRequestId = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    void client.auth.getUser().then(({ data, error: authError }) => {
      if (active) setAccount(authError ? null : data.user);
    }, () => {
      if (active) setAccount(null);
    });
    return () => { active = false; };
  }, [client]);

  useEffect(() => {
    if (kind !== "recovery" || !account) return;
    const controller = new AbortController();
    void loadGuardianRecoveryClaim(client, account.id, token, controller.signal).then(value => {
      if (!controller.signal.aborted) setClaim(value);
    }, failure => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : unavailable); });
    const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => {
      if (event !== "INITIAL_SESSION" && session?.user.id !== account.id) {
        controller.abort(); recoveryOperation.current?.abort(); setClaim(undefined); setAccount(null); setPassword("");
        setError("Your sign-in changed. Reopen this recovery link with the intended account.");
      }
    });
    return () => { controller.abort(); recoveryOperation.current?.abort(); subscription.unsubscribe(); };
  }, [account, client, kind, token]);

  async function runAction(action: () => Promise<void>, failureMessage: string) {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setPending(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch {
      setError(failureMessage);
    } finally {
      actionInFlight.current = false;
      setPending(false);
    }
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === "signin") {
      await runAction(async () => {
        const { data, error: authError } = await client.auth.signInWithPassword({ email: email.trim(), password });
        if (authError || !data.user || !data.session) throw authError ?? new Error();
        setPassword("");
        setAccount(data.user);
      }, "Could not sign in. Use the email invited by your school and check your password and email confirmation.");
      return;
    }

    if (passwordProblem(password)) {
      setMessage("");
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters and at most ${MAX_PASSWORD_BYTES} bytes.`);
      return;
    }
    await runAction(async () => {
      const callback = new URL("/auth/callback", window.location.origin);
      callback.searchParams.set("next", details.route);
      const { data, error: authError } = await client.auth.signUp({
        email: email.trim(),
        password,
        options: { emailRedirectTo: callback.toString() },
      });
      if (authError) throw authError;
      setPassword("");
      if (data.session) {
        await client.auth.signOut({ scope: "local" });
        setError("Email confirmation is required. Ask your school to check the account setup.");
        return;
      }
      setMode("signin");
      setMessage(kind === "recovery"
        ? "Check your email for a confirmation link. Confirm your email, then reopen the private recovery link your school shared and sign in. If you already have an account, sign in below."
        : "Check your email for a confirmation link. Confirm your email, then reopen the original school invitation and sign in. If you already have an account, sign in below.");
    }, "Could not create the account. Check your email and password, or sign in if you already have an account.");
  }

  async function acceptInvite() {
    if (!account) return;
    await runAction(async () => {
      const { data: current, error: authError } = await client.auth.getUser();
      if (authError || current.user?.id !== account.id || current.user.email !== account.email) {
        setAccount(authError ? null : current.user);
        setError("Your sign-in changed. Check the account before accepting the invitation.");
        return;
      }
      if (kind === "recovery") {
        const controller = new AbortController(); recoveryOperation.current = controller;
        recoveryRequestId.current ??= crypto.randomUUID();
        try {
          await acceptGuardianRecovery(client, account.id, token, recoveryRequestId.current, controller.signal);
          if (!controller.signal.aborted) { setDestinationPath(guardianAttendancePath); router.replace(guardianAttendancePath); router.refresh(); }
        } catch (failure) {
          if (!controller.signal.aborted) setError(failure instanceof GuardianRecoveryError ? failure.message : "Recovery could not be confirmed. Retry with this account before starting another request.");
        } finally { if (recoveryOperation.current === controller) recoveryOperation.current = null; }
        return;
      }
      const { data, error: inviteError } = await client.rpc(details.rpc, { p_token: token });
      if (inviteError?.code === "42501") {
        if (await needsAuthenticatorStep(client, account.id)) { router.replace(`${mfaPath(details.route)}#token=${token}`); return; }
        setError(kind === "teacher"
          ? "This account cannot accept the invitation. Use the confirmed email your school invited. If that is already correct, ask the school to check your existing roles and teacher link."
          : "This account cannot accept the invitation. Sign in with the confirmed email your school invited, or ask the school to check your access.");
        return;
      }
      if (inviteError?.code === "P0001") {
        setError(unavailable);
        return;
      }
      if (inviteError) throw inviteError;
      let destination = "/dashboard";
      if (kind === "guardian") {
        if (typeof data?.student_id !== "string") throw new Error();
        const remembered = rememberFamilyChild(account.id, data.student_id);
        destination = remembered ? guardianAttendancePath : `${guardianAttendancePath}&child=${encodeURIComponent(data.student_id)}`;
      } else if (typeof data?.teacher_id !== "string") {
        throw new Error();
      }
      setDestinationPath(destination);
      router.replace(destination);
    }, kind === "guardian"
      ? "Could not complete the invitation. Try again. If it was already accepted, open Attendance from your dashboard."
      : "Could not complete the invitation. Try again. If it was already accepted, open your dashboard.");
  }

  async function switchAccount() {
    await runAction(async () => {
      const { error: authError } = await client.auth.signOut({ scope: "local" });
      if (authError) throw authError;
      setAccount(null);
      setEmail("");
      setPassword("");
      setMode("signin");
    }, "Could not sign out. Please try again.");
  }

  if (account === undefined) return <LoadingState variant="list" className="text-sm muted">Checking your sign-in…</LoadingState>;
  if (destinationPath) {
    return (
      <div className="space-y-3">
        <p role="status" className="notice notice-success">Invitation accepted. Opening {details.dashboard}…</p>
        <Link href={destinationPath} className="btn btn-primary">Open {details.dashboard}</Link>
      </div>
    );
  }

  return (
    <>
      {error && <p role="alert" className="login-error">{error}</p>}
      {message && <p role="status" className="notice notice-success">{message}</p>}
      {account ? (
        <div className="space-y-4">
          <p className="break-words rounded-[var(--radius-sm)] bg-[var(--surface-2)] p-3 text-sm muted">Signed in as <strong>{account.email ?? "your account"}</strong>.</p>
          <p className="text-sm muted">{kind === "recovery" ? "Accept the school's independently approved recovery to restore your existing access. The former login will lose school access." : `Accept the invitation to link your school account and ${details.access}.`}</p>
          {kind === "recovery" && <>
            {claim && <p className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 text-sm leading-6">{claim.school_name} · {claim.linked_children} linked {claim.linked_children === 1 ? "child" : "children"}{claim.requires_mfa ? " · A verified authenticator is required before recovery." : "."}</p>}
            <p className="text-xs leading-6 muted">Use the new verified contact approved by your school. This does not merge existing school accounts. <Link href={`${mfaPath(details.route)}&setup=1#token=${token}`} className="font-semibold text-[var(--primary)] underline">Set up or verify account security</Link> if needed, then return to this link.</p>
          </>}
          {kind !== "recovery" && <p className="text-xs leading-6 muted">{kind === "teacher" ? "If your school requires an authenticator," : "If you use an authenticator,"} <Link href={`${mfaPath(details.route)}&setup=1#token=${token}`} className="font-semibold text-[var(--primary)] underline">set up account security</Link> before accepting. You will return to this invitation.</p>}
          <button type="button" className={primaryButton} onClick={acceptInvite} disabled={pending || kind === "recovery" && !claim}>{kind === "recovery" ? "Accept account recovery" : "Accept invitation"}</button>
          <button type="button" className={textButton} onClick={switchAccount} disabled={pending}>Use a different account</button>
          {pending && <p role="status" className="text-sm muted">Please wait…</p>}
        </div>
      ) : (
        <>
        {kind === "recovery" && <div className="flex flex-wrap gap-x-4 border-b border-[var(--border)]" role="group" aria-label="Replacement sign-in method">
          {([["email", "Email and password"], ["phone", "Mobile OTP"]] as const).map(([value, label]) => <button key={value} type="button" disabled={pending}
            aria-pressed={method === value} onClick={() => setMethod(value)}
            className="min-h-11 border-b-2 border-transparent px-1.5 text-sm font-semibold text-[var(--muted)] hover:text-[var(--text)] focus-visible:-outline-offset-2 aria-pressed:border-[var(--primary)] aria-pressed:text-[var(--primary)] disabled:opacity-60">{label}</button>)}
        </div>}
        {kind === "recovery" && method === "phone" ? <GuardianPhoneOtpForm purpose="recovery" disabled={pending} onVerified={user => { setAccount(user); setError(""); }} /> : <form className="space-y-4" onSubmit={authenticate}>
          <p className="text-sm muted">Use the email address your school invited. New accounts need email confirmation before accepting.</p>
          <label className="block space-y-1 text-sm font-semibold">
            <span>Email address</span>
            <input className="field" autoComplete="email" type="email" required value={email}
              disabled={pending} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="block space-y-1 text-sm font-semibold">
            <span>Password</span>
            <input className="field" autoComplete={mode === "signup" ? "new-password" : "current-password"}
              type="password" required minLength={mode === "signup" ? MIN_PASSWORD_LENGTH : undefined} value={password}
              disabled={pending} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <button type="submit" className={primaryButton} disabled={pending}>
            {pending ? "Please wait…" : mode === "signup" ? "Create account" : "Sign in"}
          </button>
          <div className="flex flex-wrap justify-between gap-3">
            <button type="button" className={textButton} disabled={pending} onClick={() => {
              setMode(mode === "signin" ? "signup" : "signin");
              setPassword("");
              setError("");
              setMessage("");
            }}>{mode === "signin" ? details.account : "I already have an account"}</button>
            {mode === "signin" && <Link href="/forgot-password" className={textButton}>Forgot password?</Link>}
          </div>
        </form>}
        </>
      )}
    </>
  );
}
