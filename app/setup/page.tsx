import { ParcelScene } from "@/components/parcel-scene";
import { redirect } from "next/navigation";
import Link from "next/link";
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
        <div className="story-head">
          <Brand />
          <Link href="/about">About us <span aria-hidden="true">↗</span></Link>
        </div>
        <div className="login-story-body">
          <h1>Get back to <em>shipping.</em></h1>
          <p>Your administrator can issue a one-time setup or recovery code. It expires in 30 minutes.</p>
        </div>
        <ParcelScene />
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
        <p className="login-copyright">Cloudhandz Logistics Solutions Pvt Ltd</p>
      </section>
    </main>
  );
}
