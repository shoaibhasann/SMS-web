import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { RequestPasswordResetForm } from "./request-password-reset-form";

export default async function ForgotPasswordPage({ searchParams }: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const { error } = await searchParams;
  return (
    <main className="grid min-h-dvh place-items-center bg-[var(--bg)] p-4 sm:p-6">
      <div className="card w-full max-w-md p-5 sm:p-9">
        <Link href="/login" className="btn btn-ghost -ml-3 mb-5">
          <ArrowLeft size={16} aria-hidden="true" /> Back to sign in
        </Link>
        <header className="page-header">
          <div><h1 className="page-title">Reset your password</h1>
            <p className="page-description">Enter the email address on your school account.</p></div>
        </header>
        {error === "invalid_recovery" && (
          <p role="alert" className="notice notice-error mt-4">
            That reset link could not be opened. Request a new link and open it in this browser.
          </p>
        )}
        <RequestPasswordResetForm />
      </div>
    </main>
  );
}
