import { FreightScene } from "@/components/freight-scene";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowRight,
  Check,
  ShieldCheck,
  Route,
  PackageCheck,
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
        <Brand />
        <div className="login-story-body">
          <span className="login-kicker">Your operations, connected</span>
          <h1>
            Shipping,
            <br />
            simplified.
          </h1>
          <p>
            One workspace for the people
            <br className="desktop-only" /> keeping your shipments moving.
          </p>
          <div className="route-art" aria-hidden="true">
            <span className="route-node">
              <PackageCheck size={28} />
            </span>
            <span className="route-line" />
            <span className="route-node route-node-middle">
              <Route size={28} />
            </span>
            <span className="route-line" />
            <span className="route-node route-node-end">
              <Check size={28} />
            </span>
          </div>
          <div className="route-labels" aria-hidden="true">
            <span>Organize</span>
            <span>Move</span>
            <span>Deliver</span>
          </div>
        </div>
        <FreightScene />
        <div className="login-story-footer">
          PURPOSE-BUILT FOR AVON <span>01 — FOUNDATION</span>
        </div>
      </section>
      <section className="login-form-side">
        <div className="login-environment">
          <span className="live-dot" /> Local workspace
        </div>
        <div className="login-form-wrap">
          <span className="eyebrow">WELCOME TO AVON</span>
          <h2>Sign in to Avon</h2>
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
              placeholder="you@avon.local"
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
            <ShieldCheck size={17} /> Access is limited to your local workspace
            accounts.
          </p>
          <div className="login-setup">
            <strong>Invited or locked out?</strong>
            <p>
              Recovery is admin-assisted: contact an authorized workspace
              administrator to verify your identity and receive a one-time setup
              or reset code. No email is sent in local mode.
            </p>
            {local && (
              <p className="login-setup-action">
                <Link href="/setup" className="text-link">
                  Redeem a local setup or recovery code
                </Link>
              </p>
            )}
          </div>
        </div>
        <p className="login-copyright">
          Avon Solutions & Logistics <span>Designed to keep you moving.</span>
        </p>
      </section>
    </main>
  );
}
