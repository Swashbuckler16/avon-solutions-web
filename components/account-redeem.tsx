"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, KeyRound, ShieldAlert } from "lucide-react";
import { AccessApiError, postAccess } from "@/lib/access-client";

export function AccountRedeemForm({ localMode }: { localMode: boolean }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!localMode) {
    return (
      <div className="alert alert-error" role="alert">
        <ShieldAlert size={18} />
        <div>
          <strong>Local setup is unavailable in release mode.</strong>
          <p>
            No external email or self-service recovery provider is configured.
            Contact your workspace administrator for account provisioning.
          </p>
        </div>
      </div>
    );
  }

  return (
    <form
      method="post"
      className="login-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        const cleanCode = code.trim();
        if (!cleanCode) {
          setError("Paste the one-time setup or recovery code from your administrator.");
          return;
        }
        if (password.trim().length < 12 || password.length > 256) {
          setError("Choose a password of 12–256 characters.");
          return;
        }
        if (password !== confirm) {
          setError("Passwords do not match.");
          return;
        }
        setBusy(true);
        try {
          await postAccess({
            action: "redeem",
            code: cleanCode,
            password,
          });
          setCode("");
          setPassword("");
          setConfirm("");
          router.push("/login?setup=1");
          router.refresh();
        } catch (err) {
          if (err instanceof AccessApiError) {
            setError(err.message);
          } else {
            setError("Unable to complete setup. Check your code and try again.");
          }
          setBusy(false);
        }
      }}
    >
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      <label htmlFor="setup-code">One-time local setup or recovery code</label>
      <input
        id="setup-code"
        name="code"
        type="text"
        autoComplete="off"
        spellCheck={false}
        placeholder="Paste the 64-character hex code"
        value={code}
        disabled={busy}
        required
        maxLength={64}
        onChange={(e) => setCode(e.target.value)}
      />
      <label htmlFor="new-password">New password (12–256 characters)</label>
      <input
        id="new-password"
        name="password"
        type="password"
        autoComplete="new-password"
        placeholder="Enter at least 12 characters"
        value={password}
        disabled={busy}
        required
        minLength={12}
        maxLength={256}
        onChange={(e) => setPassword(e.target.value)}
      />
      <label htmlFor="confirm-password">Confirm new password</label>
      <input
        id="confirm-password"
        name="confirm"
        type="password"
        autoComplete="new-password"
        placeholder="Re-enter your new password"
        value={confirm}
        disabled={busy}
        required
        minLength={12}
        maxLength={256}
        onChange={(e) => setConfirm(e.target.value)}
      />
      <button className="button login-submit" disabled={busy}>
        <KeyRound size={17} />
        {busy ? "Setting password…" : "Set password & continue"}
        <ArrowRight size={17} />
      </button>
      <p className="login-setup-back">
        <Link href="/login" className="text-link">
          ← Back to sign in
        </Link>
      </p>
    </form>
  );
}
