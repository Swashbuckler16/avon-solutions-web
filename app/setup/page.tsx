import { FreightScene } from "@/components/freight-scene";
import { redirect } from "next/navigation";
import { ShieldCheck, KeyRound, Lock } from "lucide-react";
import { currentUser } from "@/lib/auth";
import { demoMode } from "@/lib/runtime";
import { Brand } from "@/components/ui";
import { AccountRedeemForm } from "@/components/account-redeem";

export const dynamic = "force-dynamic";

export default async function AccountSetupPage() {
  if (await currentUser()) redirect("/dashboard");
  let local = false;
  try {
    local = demoMode();
  } catch {
    local = false;
  }

  return (
    <main className="login-page setup-page">
      <section className="login-story">
        <Brand />
        <div className="login-story-body">
          <span className="login-kicker">ACCOUNT SETUP & RECOVERY</span>
          <h1>
            Verify once.
            <br />
            Choose your password.
          </h1>
          <p>
            One-time local setup and recovery codes are issued directly by an
            authorized Avon administrator and expire after 30 minutes.
          </p>
          <div className="route-art" aria-hidden="true">
            <span className="route-node">
              <ShieldCheck size={28} />
            </span>
            <span className="route-line" />
            <span className="route-node route-node-middle">
              <KeyRound size={28} />
            </span>
            <span className="route-line" />
            <span className="route-node route-node-end">
              <Lock size={28} />
            </span>
          </div>
          <div className="route-labels" aria-hidden="true">
            <span>Admin verifies</span>
            <span>Redeem once</span>
            <span>Sign in</span>
          </div>
        </div>
        <FreightScene />
        <div className="login-story-footer">
          PURPOSE-BUILT FOR AVON <span>LOCAL TEST DELIVERY</span>
        </div>
      </section>
      <section className="login-form-side">
        <div className="login-environment">
          <span className="live-dot" />{" "}
          {local ? "Local workspace · NO EMAIL SENT" : "RELEASE MODE"}
        </div>
        <div className="login-form-wrap">
          <span className="eyebrow">INVITATION & RECOVERY</span>
          <h2>Set your account password.</h2>
          <p className="muted">
            Paste the one-time code handed to you by your administrator. Codes
            cannot be reused and are never placed in URLs.
          </p>
          <AccountRedeemForm localMode={local} />
          <div className="login-setup">
            <strong>Need a new code?</strong>
            <p>
              If your code expired (30 minutes) or you lost access, contact an
              authorized workspace administrator to verify your identity and
              issue a fresh reset code.
            </p>
          </div>
        </div>
        <p className="login-copyright">
          Avon Solutions & Logistics <span>Admin-assisted local recovery.</span>
        </p>
      </section>
    </main>
  );
}
