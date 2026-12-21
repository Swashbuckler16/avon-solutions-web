"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { operation } from "./operations-forms";
import { csv } from "@/lib/order-format";
import type { ExceptionCaseRow, caseFile } from "@/lib/operations";

type Outcome = ReturnType<typeof caseFile>;
const columns = ["id", "revision", "action", "follow_up_date", "note"];

export function CaseFile({ rows }: { rows: ExceptionCaseRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [review, setReview] = useState<{
    rows: Record<string, string>[];
    token: string;
  }>();
  const [result, setResult] = useState<Outcome>();
  const [error, setError] = useState("");
  const [file, setFile] = useState<File>();
  function download() {
    const blob = new Blob(
      [
        csv([
          columns,
          ...rows
            .filter((r) => r.status !== "resolved")
            .map((r) => [r.id, r.revision, "", "", ""]),
        ]),
      ],
      { type: "text/csv;charset=utf-8" },
    );
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "case-actions.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  async function run(commit: boolean) {
    if (lock.current || !file) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (commit && review) {
        const saved = await operation<Outcome>("case_commit", review);
        setReview(undefined);
        setResult(saved);
        router.refresh();
      } else {
        setReview(undefined);
        setResult(undefined);
        if (file.size > 256000)
          throw Error("Choose a CSV smaller than 256 KB.");
        const { parse } = await import("csv-parse/browser/esm/sync");
        const [header, ...data] = parse(await file.text(), {
          bom: true,
          skip_empty_lines: true,
          trim: true,
        }) as string[][];
        if (
          !header ||
          header.length !== columns.length ||
          columns.some((key, i) => key !== header[i]) ||
          !data.length ||
          data.length > 100
        )
          throw Error("Use the template heading and 1–100 rows.");
        const actions = data.map((line) =>
          Object.fromEntries(columns.map((key, i) => [key, line[i]])),
        );
        const checked = await operation<Outcome>("case_preview", {
          rows: actions,
        });
        setReview({ rows: actions, token: checked.token });
        setResult(checked);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <details className="case-import">
      <summary>Bulk actions · CSV</summary>
      <p>
        Download unresolved cases on this page. Keep the ID and revision, add
        reattempt, contact or return_request, an optional YYYY-MM-DD date and a
        required reason. One row per case. Only valid requests will be saved.
      </p>
      <div className="op-actions">
        <button className="button button-secondary" onClick={download}>
          Download case template
        </button>
        <label>
          Action file{" "}
          <input
            type="file"
            accept=".csv"
            disabled={busy}
            onChange={(e) => {
              setFile(e.target.files?.[0]);
              setReview(undefined);
              setResult(undefined);
              setError("");
            }}
          />
        </label>
        <button
          className="button"
          disabled={busy || !file}
          onClick={() => void run(false)}
        >
          Preview actions
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {result && (
        <ol aria-live="polite">
          {result.results.map((r, i) => (
            <li key={i}>
              {r.id} ·{" "}
              {review && (
                <>
                  {review.rows[i].action} {review.rows[i].follow_up_date} ·{" "}
                  {review.rows[i].note} ·{" "}
                </>
              )}
              {r.status} · {r.message}
            </li>
          ))}
        </ol>
      )}
      {review && result?.results.some((r) => r.status === "valid") && (
        <button
          className="button"
          disabled={busy}
          onClick={() => void run(true)}
        >
          Confirm valid requests
        </button>
      )}
    </details>
  );
}
