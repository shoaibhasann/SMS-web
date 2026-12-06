import Link from "next/link";
import { createRecoveryClient, verifiedRecoverySession } from "@/lib/auth/recovery";
import { UpdatePasswordForm } from "./update-password-form";
import { listAuthenticators, readStaffMfaStatus } from "@/lib/auth/staff-mfa";

export default async function UpdatePasswordPage() {
  const recovery = await createRecoveryClient()
    .then(async ({ supabase }) => {
      const current = await verifiedRecoverySession(supabase);
      if (!current) return null;
      const security = await readStaffMfaStatus(supabase, current.userId);
      if (!security) return null;
      const factors = security.action === "challenge" ? await listAuthenticators(supabase) : [];
      return { ...current, needsMfa: !security.allowed, factors };
    })
    .catch(() => null);

  return (
    <main className="grid min-h-dvh place-items-center bg-[var(--bg)] p-4 sm:p-6">
      <div className="card w-full max-w-lg p-5 sm:p-9">
        <header className="page-header">
          <div><h1 className="page-title">{recovery ? "Set a new password" : "Open a password reset link"}</h1>
            <p className="page-description break-words">{recovery ? <>Recovering {recovery.accountLabel}. Password recovery keeps your existing child links and authenticator.</> : "Request a fresh reset link and open it in this browser to continue."}</p></div>
        </header>
        {recovery ? (
          <UpdatePasswordForm key={`${recovery.sessionId}:${recovery.needsMfa}:${recovery.factors.map(factor => factor.id).join(",")}`} sessionId={recovery.sessionId} mfaRequired={recovery.needsMfa} factors={recovery.factors} />
        ) : (
          <Link href="/forgot-password" className="btn btn-primary mt-6 min-h-11">Request a reset link</Link>
        )}
      </div>
    </main>
  );
}
