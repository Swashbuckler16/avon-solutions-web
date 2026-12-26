import { ParcelScene } from "@/components/parcel-scene";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowRight,
  Check,
  ShieldCheck,
} from "lucide-react";
import { currentUser } from "@/lib/auth";
import { demoMode } from "@/lib/runtime";
import { Brand } from "@/components/ui";

export const dynamic = "force-dynamic";
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; setup?: string }>;
}) {
  if (await currentUser()) redirect("/dashboard");
  const { error, setup } = await searchParams;
  let local = false;
  try {
    local = demoMode();
  } catch {
    local = false;
  }
  return (
    <main className="login-page">
      <section className="login-story">
        <div className="story-head">
          <Brand />
          <Link href="/about">About us <span aria-hidden="true">↗</span></Link>
        </div>
        <div className="login-story-body">
          <h1>Every parcel.<br /><em>One place.</em></h1>
          <p>Book pickups, track deliveries and manage returns across your courier partners.</p>
        </div>
        <ParcelScene />
      </section>
      <section className="login-form-side">
        <div className="login-environment">
          <span className="live-dot" /> {local ? "Local workspace" : "Operations workspace"}
        </div>
        <div className="login-form-wrap">
          <h2>Sign in to Cloudhandz</h2>
          <p className="muted">Use your work email to access your workspace.</p>
          {setup === "1" && (
            <div className="alert alert-success" role="status">
              <Check size={17} />
              Password saved. Sign in with your work email and new password.
            </div>
          )}
          {error && (
            <div className="alert alert-error" role="alert">
              {error === "limited"
                ? "Too many sign-in attempts. Try again in 15 minutes."
                : error === "expired"
                  ? "Your session expired or your access changed. Sign in again to continue."
                  : "We couldn’t sign you in. Check your email and password."}
            </div>
          )}
          <form action="/api/login" method="post" className="login-form">
            <label htmlFor="email">Work email</label>
            <input
              id="email"
              name="email"
              type="email"
              placeholder="name@company.com"
              autoComplete="username"
              required
              maxLength={254}
            />
            <label htmlFor="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              placeholder="Enter your password"
              autoComplete="current-password"
              required
              maxLength={256}
            />
            <button className="button login-submit">
              Sign in to workspace <ArrowRight size={18} />
            </button>
          </form>
          <p className="login-help">
            <ShieldCheck size={17} /> For authorized customers and staff.
          </p>
          <div className="login-setup">
            <strong>Invited or locked out?</strong>
            <p>
              Ask your administrator for a one-time setup or recovery code.
            </p>
            {local && (
              <p className="login-setup-action">
                <Link href="/setup" className="text-link">
                  Use a setup or recovery code
                </Link>
              </p>
            )}
          </div>
        </div>
        <p className="login-copyright">Cloudhandz Logistics Solutions Pvt Ltd</p>
      </section>
    </main>
  );
}
