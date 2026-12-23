import Link from "next/link";
import { LoaderCircle, SearchX } from "lucide-react";
import styles from "./workspace-state.module.css";

export function LoadingState({ children }: { children: string }) {
  return (
    <div role="status" className={styles.loading}>
      <LoaderCircle size={20} aria-hidden="true" />
      {children}
    </div>
  );
}

export function EmptyResults({ title, hint, href, action }: {
  title: string;
  hint: string;
  href: string;
  action: string;
}) {
  return (
    <div className={styles.empty}>
      <SearchX size={24} aria-hidden="true" />
      <h3>{title}</h3>
      <p>{hint}</p>
      <Link className="button button-secondary" href={href}>{action}</Link>
    </div>
  );
}
