import { CircleAlert, CircleCheck, Info } from "lucide-react";
import styles from "./operation-notice.module.css";

export function OperationNotice({
  message,
  tone = "info",
}: {
  message: string;
  tone?: "success" | "error" | "info";
}) {
  if (!message) return null;
  const Icon = tone === "error" ? CircleAlert : tone === "success" ? CircleCheck : Info;
  return (
    <p role={tone === "error" ? "alert" : "status"}
       className={`alert alert-${tone} ${styles.notice}`} data-tone={tone}>
      <Icon size={17} aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}
