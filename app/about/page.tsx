import Link from "next/link";
import { ArrowLeft, Boxes, Mail, Workflow } from "lucide-react";
import { Brand } from "@/components/ui";
import { currentUser } from "@/lib/auth";

export const metadata = { title: "About Cloudhandz" };

export default async function About() {
  const signedIn = !!(await currentUser());
  return (
    <main className="company-page">
      <header>
        <Brand />
        <Link href={signedIn ? "/dashboard" : "/login"}><ArrowLeft size={16} /> {signedIn ? "Workspace" : "Sign in"}</Link>
      </header>
      <article>
        <h1>About Cloudhandz</h1>
        <p>Cloudhandz Logistics Solutions Pvt Ltd helps businesses across India manage courier deliveries, corporate mailrooms and supply chains.</p>
        <section>
          <Boxes aria-hidden="true" />
          <div><h2>Courier aggregation</h2><p>We help teams choose a carrier for each shipment, track deliveries in real time and bring courier charges together on one bill.</p></div>
        </section>
        <section>
          <Mail aria-hidden="true" />
          <div><h2>Mailroom management</h2><p>We design how incoming and outgoing parcels are received, recorded and handed over securely.</p></div>
        </section>
        <section>
          <Workflow aria-hidden="true" />
          <div><h2>Logistics consulting</h2><p>We review day-to-day operations, study how long each step takes and help teams put better processes and technology in place.</p></div>
        </section>
        <a href="mailto:bdm@cloudhandz.com">bdm@cloudhandz.com</a>
      </article>
    </main>
  );
}
