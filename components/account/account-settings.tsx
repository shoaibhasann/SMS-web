"use client";

import Link from "next/link";
import { CheckCircle2, KeyRound, LockKeyhole, RefreshCw, UserRound } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { WorkspaceTabPanel, WorkspaceTabs } from "@/components/ui/workspace-tabs";
import { LoadingState } from "@/components/ui/skeleton";
import { changeOwnPassword, PasswordChangeError, validatePasswordChange, type PasswordChange } from "@/lib/account/password";
import { MIN_PASSWORD_LENGTH } from "@/lib/account/password-rule";
import { roleLabel, type UiRole } from "@/lib/auth/roles";
import { createClient } from "@/lib/supabase/client";
import { normalizeIndianMobile } from "@/lib/auth/phone";
import { NativePushSettings } from "@/components/notifications/native-push-settings";
import type { NativePushRole } from "@/lib/notifications/native-push";
import { AccountAuthenticator } from "@/components/account/account-authenticator";
import { readGuardianContactProviders } from "@/lib/guardian-invitations/contact";

type Details = { name: string; email: string | null; verified: boolean; phone: string | null; providers: string[]; oauthOnly: boolean };
type SmsState = "enabled" | "disabled" | "unavailable";
type Result = { details: Details } | { error: string };
const emptyPassword = { currentPassword: "", newPassword: "", confirmation: "" };
const button = "btn btn-secondary";
const accountTabs = [{ id: "account", label: "Account" }, { id: "security", label: "Security" }] as const;
const notificationTab = { id: "notifications", label: "Mobile notifications" } as const;
const label = "block min-w-0 space-y-2 text-sm font-semibold";

type AccountProps = { userId: string; role: UiRole; hasGuardianRole: boolean; hasStudentRole?: boolean };

export function AccountSettings(props: AccountProps) {
  return <OwnAccountSettings key={props.userId} {...props} />;
}

function OwnAccountSettings({ userId, role, hasGuardianRole, hasStudentRole = role === "student" }: AccountProps) {
  const pushRoles: NativePushRole[] = [...(hasGuardianRole ? ["parent" as const] : []), ...(hasStudentRole ? ["student" as const] : [])];
  const [client] = useState(createClient);
  const [tab, setTab] = useState<(typeof accountTabs)[number]["id"] | typeof notificationTab.id>("account");
  const tabsId = useId();
  const tabs = pushRoles.length ? [...accountTabs, notificationTab] : accountTabs;
  const activeTab = tab === "notifications" && !pushRoles.length ? "account" : tab;
  const [result, setResult] = useState<{ version: number; result: Result }>();
  const [version, setVersion] = useState(0);
  const [password, setPassword] = useState<PasswordChange>(emptyPassword);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [completed, setCompleted] = useState<{ temporarySessionClosed: boolean }>();
  const [sessionChanged, setSessionChanged] = useState(false);
  const request = useRef<AbortController | null>(null);
  const current = result?.version === version ? result.result : undefined;
  const details = current && "details" in current ? current.details : undefined;
  const [sms, setSms] = useState<{ attempt: number; state: SmsState }>();
  const [smsAttempt, setSmsAttempt] = useState(0);
  const smsState = sms?.attempt === smsAttempt ? sms.state : undefined;
  const phoneOnly = details && !details.email ? details.phone : null;

  useEffect(() => {
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (session?.user.id !== userId) {
        request.current?.abort();
        setPassword(emptyPassword);
        setSessionChanged(true);
      }
    });
    return () => { request.current?.abort(); subscription.unsubscribe(); };
  }, [client, userId]);

  useEffect(() => {
    if (sessionChanged) return;
    let active = true;
    async function load() {
      try {
        const [auth, profile] = await Promise.all([
          client.auth.getUser(),
          client.from("profiles").select("full_name,is_active").eq("id", userId).maybeSingle(),
        ]);
        if (!active) return;
        if (auth.error || !auth.data.user || auth.data.user.id !== userId || auth.data.user.is_anonymous) {
          setSessionChanged(true); setPassword(emptyPassword); return;
        }
        if (profile.error || profile.data?.is_active !== true) throw new Error();
        const user = auth.data.user;
        const phone = user.phone_confirmed_at ? normalizeIndianMobile(user.phone ?? "") : null;
        const providers = [...new Set((user.identities ?? []).map((identity) => identity.provider).filter((provider) => typeof provider === "string"))];
        setResult({ version, result: { details: {
          name: typeof profile.data.full_name === "string" && profile.data.full_name.trim() ? profile.data.full_name : "School account",
          email: user.email || null, verified: !!user.email_confirmed_at,
          phone, providers,
          oauthOnly: providers.length > 0 && !providers.includes("email"),
        } } });
      } catch {
        if (active) setResult({ version, result: { error: "Account details could not be verified. Refresh or contact your school." } });
      }
    }
    void load();
    return () => { active = false; };
  }, [client, userId, version, sessionChanged]);

  // Phone-only guardians need SMS to set an app password; the details render first and the link waits for this read.
  useEffect(() => {
    if (!phoneOnly) return;
    let active = true;
    readGuardianContactProviders().then((value): SmsState => value.sms ? "enabled" : "disabled", (): SmsState => "unavailable")
      .then((state) => { if (active) setSms({ attempt: smsAttempt, state }); });
    return () => { active = false; };
  }, [phoneOnly, smsAttempt]);

  function editPassword(field: keyof PasswordChange, value: string) {
    if (completed?.temporarySessionClosed === false) return;
    setCompleted(undefined);
    setPassword((current) => ({ ...current, [field]: value }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || sessionChanged || completed || !details || details.oauthOnly || !details.verified) return;
    const invalid = validatePasswordChange(password);
    setError(invalid ?? undefined);
    if (invalid) return;
    const controller = new AbortController(); request.current = controller; setSaving(true);
    try {
      const outcome = await changeOwnPassword(client, userId, password, controller.signal);
      if (controller.signal.aborted) return;
      setPassword(emptyPassword);
      setCompleted({ temporarySessionClosed: outcome.temporarySessionClosed });
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof PasswordChangeError ? failure.message : "The password change could not be confirmed. Try signing in before retrying.");
        setPassword((value) => ({ ...value, currentPassword: "" }));
      }
    } finally {
      if (request.current === controller) { request.current = null; if (!controller.signal.aborted) setSaving(false); }
    }
  }

  const passwordPanel = details && (
    <section className="card space-y-4 p-5 sm:p-6" aria-labelledby="password-heading">
      <div className="flex items-center gap-2"><KeyRound size={19} aria-hidden="true" /><h2 id="password-heading" className="section-title">Change password</h2></div>
      {!details.email && details.phone ? smsState === "disabled" ? <p className="text-sm leading-6 muted">This guardian account signs in to the website with mobile OTP. The SMS Android app needs an app password, which needs mobile verification: the school office must enable mobile verification or add a verified email to your account before you can use the app.</p>
        : <>
        <p className="text-sm leading-6 muted">This guardian account signs in to the website with mobile OTP. To use the SMS Android app, set an app password in verified guardian contact settings, then sign in to the app with your mobile number and that password. If you lose that number, contact the school office to verify your identity.</p>
        {smsState === "enabled" ? <Link href="/modules/profile?view=guardian" className={button}>Set app password</Link>
          : smsState === "unavailable" ? <div className="space-y-3"><p role="alert" className="text-sm">App password setup could not be checked right now. Try again in a moment.</p>
            <button type="button" className={button} onClick={() => setSmsAttempt((value) => value + 1)}><RefreshCw size={16} aria-hidden="true" /> Retry app password check</button></div>
          : <p role="status" className="text-sm muted">Checking app password availability…</p>}</>
        : details.oauthOnly ? <p className="text-sm leading-6 muted">This account uses {details.providers.join(" / ")}. If you have not set a school password, use password recovery first or continue with your existing sign-in method. The SMS Android app signs in with this email and a password.</p>
        : !details.email || !details.verified ? <p className="text-sm leading-6 muted">A verified sign-in email is required to change a password. Contact your school to verify your account.</p>
        : <form aria-label="Change your password" onSubmit={save} className="space-y-4">
          <p className="text-[13px] leading-5 muted">Use at least {MIN_PASSWORD_LENGTH} characters. If your password is too long, choose a shorter one. Use your new password the next time you sign in.</p>
          <fieldset disabled={saving || completed?.temporarySessionClosed === false} className="min-w-0 space-y-4">
            <label className={label}><span>Current password</span><input required className="field" type="password" autoComplete="current-password" value={password.currentPassword}
              onChange={(event) => editPassword("currentPassword", event.target.value)} /></label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={label}><span>New password</span><input required className="field" type="password" autoComplete="new-password" value={password.newPassword}
                onChange={(event) => editPassword("newPassword", event.target.value)} /></label>
              <label className={label}><span>Confirm new password</span><input required className="field" type="password" autoComplete="new-password" value={password.confirmation}
                onChange={(event) => editPassword("confirmation", event.target.value)} /></label>
            </div>
            <div className="flex justify-end"><button type="submit" disabled={Boolean(completed)} className="btn btn-primary"><LockKeyhole size={16} aria-hidden="true" />{saving ? "Changing password…" : "Change password"}</button></div>
          </fieldset>
          {error && <p role="alert" className="notice notice-error">{error}</p>}
          {completed && <div role="status" className="notice notice-success flex items-start gap-3">
            <CheckCircle2 size={19} className="shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <h3 className="font-semibold">Password changed</h3>
              <p>Use your new password next time you sign in. You may need to sign in again in other tabs.</p>
              {!completed.temporarySessionClosed && <p>Your password changed, but temporary session cleanup could not be confirmed. Do not repeat the password change.</p>}
            </div>
          </div>}
        </form>}
      {details.email && <Link href="/forgot-password" className="btn btn-ghost btn-sm">Forgot your password?</Link>}
    </section>
  );

  return <div className="mx-auto min-w-0 max-w-4xl space-y-5">
    <header className="page-header">
      <div><h1 className="page-title">Account settings</h1>
      <p className="page-description">Review your sign-in details and manage account security.</p></div>
    </header>
    {sessionChanged ? <section className="card space-y-3 p-5"><p role="alert" className="notice notice-error">Your account changed or signed out. Reopen settings after signing in.</p>
      <Link href="/login" className={button}>Return to sign in</Link></section>
      : !current ? <LoadingState variant="form">Loading account settings…</LoadingState>
      : "error" in current ? <section className="card space-y-3 p-5"><p role="alert" className="notice notice-error">{current.error}</p>
        <button type="button" className={button} onClick={() => setVersion((value) => value + 1)}><RefreshCw size={16} aria-hidden="true" /> Refresh account</button></section>
      : <>
        <WorkspaceTabs id={tabsId} label="Account settings views" tabs={tabs} value={activeTab} onChange={setTab} />
        <WorkspaceTabPanel group={tabsId} tab="account" activeTab={activeTab} className="space-y-4">
          <section className="card space-y-5 p-5 sm:p-6" aria-labelledby="account-details-heading">
            <div className="flex items-center gap-2"><UserRound size={19} aria-hidden="true" /><h2 id="account-details-heading" className="section-title">Account details</h2></div>
            <dl className="grid min-w-0 gap-5 sm:grid-cols-2">
              {[["Name", current.details.name], ["Email", current.details.email ?? "No email linked"], ["School role", roleLabel(role)],
                ["Verified mobile", current.details.phone ?? "No mobile verified"],
                ["Email verification", current.details.verified ? "Verified" : "Not verified"], ["Sign-in methods", current.details.providers.length ? current.details.providers.map((provider) => provider === "email" ? "Email" : provider === "google" ? "Google" : provider).join(", ") : "School account"]].map(([title, value]) => <div key={title} className="min-w-0"><dt className="text-xs muted">{title}</dt><dd className="mt-1 break-words text-sm font-semibold">{value}</dd></div>)}
            </dl>
            <p className="text-xs leading-6 muted">School profile changes need school verification. Sign-in details cannot be edited on this page.</p>
            {hasGuardianRole && <Link href="/modules/profile?view=guardian" className={button}>Verified guardian contact settings</Link>}
          </section>
          {phoneOnly && passwordPanel}
        </WorkspaceTabPanel>
        <WorkspaceTabPanel group={tabsId} tab="security" activeTab={activeTab} className="space-y-4">
          {!phoneOnly && passwordPanel}
          <AccountAuthenticator userId={userId} />
        </WorkspaceTabPanel>
        {pushRoles.length > 0 && <WorkspaceTabPanel group={tabsId} tab="notifications" activeTab={activeTab}>
          <NativePushSettings userId={userId} roles={pushRoles} />
        </WorkspaceTabPanel>}
      </>}
  </div>;
}
