import { badgeStatus } from "@/lib/shipment-display";
import Link from "next/link";
import { ArrowUpRight, PackageCheck } from "lucide-react";

export function Brand({ light = false }: { light?: boolean }) {
  return (
    <div className={`brand ${light ? "brand-light" : ""}`}>
      <span className="brand-symbol">
        <PackageCheck size={23} />
      </span>
      <span>
        avon<span className="brand-dot">.</span>
        <small>Solutions & Logistics</small>
      </span>
    </div>
  );
}
export function Badge({ status, label }: { status: string; label?: string }) {
  return (
    <span className={`badge badge-${badgeStatus(status, label)}`}>
      <span className="badge-dot" />
      {label ?? (status === "shipped" ? "Shipment created" : status.replaceAll("_", " "))}
    </span>
  );
}
export function PageHeading({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <p className="sr-only">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </div>
      <div className="heading-actions">{children}</div>
    </div>
  );
}
export function Metric({
  label,
  value,
  note,
  icon,
  accent = false,
  href,
}: {
  label: string;
  value: number | string;
  note: string;
  icon: React.ReactNode;
  accent?: boolean;
  href?: string;
}) {
  const body = (
    <>
      <div className="metric-top">
        <span>{label}</span>
        <span className="metric-icon">{icon}</span>
      </div>
      <strong>{value}</strong>
      <div className="metric-note">
        <span>{note}</span>
        {href && <ArrowUpRight size={14} className="metric-arrow" aria-hidden="true" />}
      </div>
    </>
  );
  if (href) {
    return (
      <Link
        href={href}
        className={`metric metric-link ${accent ? "metric-accent" : ""}`}
      >
        {body}
      </Link>
    );
  }
  return (
    <article className={`metric ${accent ? "metric-accent" : ""}`}>
      {body}
    </article>
  );
}
