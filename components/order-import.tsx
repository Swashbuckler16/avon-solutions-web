"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Upload, Download, SlidersHorizontal, Trash2, Info } from "lucide-react";
import type { Customer, Warehouse } from "@/lib/orders";
import {
  csv,
  importFields,
  extendedImportFields,
  bulkExcelPresetMapping,
  compactCsvPresetMapping,
  businessDate,
  customerLabel,
} from "@/lib/order-format";
import { operation } from "./operations-forms";

type Result = {
  row: number;
  reference: string;
  status: string;
  message: string;
  id?: string;
  preview_key?: string;
  existing_id?: string;
};

const PRESET_EXCEL = "__preset_excel__";
const PRESET_COMPACT = "__preset_compact__";
const extraFields = extendedImportFields.filter(
  (f) => !(importFields as readonly string[]).includes(f),
);

function download(name: string, content: string) {
  const url = URL.createObjectURL(
    new Blob([content], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function resolvePreset(
  preset: Record<string, string>,
  names: string[],
  compactFallback = false,
) {
  if (!names.length) return { ...preset };
  if (compactFallback) {
    return Object.fromEntries(
      importFields.map((f) => [
        f,
        names.find((n) => n.toLowerCase().replaceAll(" ", "_") === f) || "",
      ]),
    );
  }
  const resolved: Record<string, string> = {};
  for (const [field, col] of Object.entries(preset)) {
    resolved[field] =
      names.find((n) => n.toLowerCase() === col.toLowerCase()) || "";
  }
  return resolved;
}

function presetForHeaders(names: string[]) {
  const lower = new Set(names.map((n) => n.toLowerCase()));
  if (
    lower.has("order id") &&
    lower.has("product name") &&
    lower.has("receiver first name")
  ) {
    return {
      template: PRESET_EXCEL,
      mapping: resolvePreset(bulkExcelPresetMapping, names),
    };
  }
  return {
    template: PRESET_COMPACT,
    mapping: resolvePreset(compactCsvPresetMapping, names, true),
  };
}

export function OrderImport({
  customers,
  warehouses,
  mappings,
}: {
  customers: Customer[];
  warehouses: Warehouse[];
  mappings: { name: string; mapping: Record<string, string> }[];
}) {
  const router = useRouter();
  const [customer, setCustomer] = useState(
      customers.find((c) => c.active)?.id || "",
    ),
    [warehouse, setWarehouse] = useState(""),
    [selectedTemplate, setSelectedTemplate] = useState(PRESET_EXCEL),
    [groupByOrder, setGroupByOrder] = useState(true),
    [mapperOpen, setMapperOpen] = useState(false),
    [fileName, setFileName] = useState(""),
    [headers, setHeaders] = useState<string[]>([]),
    [rows, setRows] = useState<Record<string, string>[]>([]),
    [mapping, setMapping] = useState<Record<string, string>>({
      ...bulkExcelPresetMapping,
    }),
    [name, setName] = useState(""),
    [results, setResults] = useState<Result[]>([]),
    [preview, setPreview] = useState(false),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);

  const reset = () => {
    setPreview(false);
    setResults([]);
  };

  function applyTemplateChoice(value: string) {
    setSelectedTemplate(value);
    reset();
    if (value === PRESET_EXCEL) {
      setMapping(resolvePreset(bulkExcelPresetMapping, headers));
      setGroupByOrder(true);
    } else if (value === PRESET_COMPACT) {
      setMapping(resolvePreset(compactCsvPresetMapping, headers, true));
      setGroupByOrder(false);
    } else {
      const saved = mappings.find((m) => m.name === value);
      if (saved) setMapping({ ...saved.mapping });
    }
  }

  function buildChunks() {
    const chunks: { start: number; items: Record<string, string>[] }[] = [];
    const refCol = mapping.reference;
    const completed = new Set<string>();
    const refOf = (i: number) =>
      String(rows[i]?.[refCol] ?? "")
        .trim()
        .toLowerCase();
    let start = 0;
    while (start < rows.length) {
      let end = Math.min(start + 250, rows.length);
      if (groupByOrder && refCol && end < rows.length) {
        const boundaryRef = refOf(end - 1);
        if (boundaryRef && refOf(end) === boundaryRef) {
          let adjusted = end;
          while (adjusted > start && refOf(adjusted - 1) === boundaryRef) {
            adjusted--;
          }
          if (adjusted > start) {
            end = adjusted;
          } else {
            while (end < rows.length && refOf(end) === boundaryRef) end++;
            if (end - start > 500)
              throw new Error(
                "One order reference spans more than 500 rows; split the order first.",
              );
          }
        }
      }
      if (groupByOrder && refCol) {
        const refs = new Set<string>();
        for (let i = start; i < end; i++) {
          const key = refOf(i);
          if (!key) continue;
          if (completed.has(key))
            throw new Error("An Order ID spans batches. Sort the file by Order ID and validate again.");
          refs.add(key);
        }
        for (const key of refs) completed.add(key);
      }
      chunks.push({ start, items: rows.slice(start, end) });
      start = end;
    }
    return chunks;
  }

  async function submitRows(commit: boolean) {
    const combined: Result[] = [],
      seen = new Set<string>(),
      chunks = buildChunks();
    for (const chunk of chunks) {
      setMessage(
        `${commit ? "Importing" : "Validating"} rows ${chunk.start + 1}–${chunk.start + chunk.items.length} of ${rows.length}…`,
      );
      const batch = await operation<Result[]>(commit ? "import" : "preview", {
        rows: chunk.items,
        preview_keys: commit
          ? chunk.items.map((_, i) => {
              const result = results[chunk.start + i];
              return result.status === "ready" ? result.preview_key : null;
            })
          : undefined,
        mapping,
        customer_id: customer,
        warehouse_id: warehouse,
        group_by_order: groupByOrder,
      });
      for (const r of batch) {
        const key = r.reference.trim().toLowerCase();
        const crossBatchDup =
          !commit && !groupByOrder && Boolean(key) && seen.has(key);
        combined.push({
          ...r,
          row: r.row + chunk.start,
          ...(crossBatchDup
            ? {
                status: "error",
                message: "Duplicate reference within this file.",
              }
            : {}),
        });
        if (key) seen.add(key);
      }
      setResults([...combined]);
    }
    return combined;
  }

  return (
    <>
      <section className="card op-panel">
        <div className="bulk-header">
          <div>
            <h2>Upload Excel File</h2>
            <p className="muted">
              Upload your order Excel or CSV file to create multiple orders at
              once. Supports the 71-column bulk order template and custom column
              mappings.
            </p>
          </div>
          <div className="op-actions">
            <a
              className="button button-secondary"
              href="/api/orders/template"
              download="avon-bulk-order-template.xlsx"
            >
              <Download size={16} />
              Download Excel Template (.xlsx)
            </a>
            <button
              type="button"
              className="button button-secondary"
              onClick={() =>
                download(
                  "avon-import-template.csv",
                  csv([
                    Array.from(importFields),
                    [
                      "SHOP-1001",
                      "Sample Recipient",
                      "9999999999",
                      "12 Sample Street",
                      "Chennai",
                      "Tamil Nadu",
                      "600001",
                      "Cotton shirt",
                      "SHIRT-01",
                      "6109",
                      "2",
                      "499.50",
                      "0.5",
                      "20",
                      "15",
                      "10",
                      "INV-1001",
                      businessDate(),
                      "prepaid",
                      "DTDC",
                    ],
                  ]),
                )
              }
            >
              Compact CSV
            </button>
            <button
              type="button"
              className="button"
              onClick={() => setMapperOpen((open) => !open)}
              aria-expanded={mapperOpen}
            >
              <SlidersHorizontal size={16} />
              Manage Mapper
            </button>
          </div>
        </div>

        <div className="op-grid">
          <label className="op-field">
            Customer *
            <select
              disabled={busy}
              value={customer}
              onChange={(e) => {
                setCustomer(e.target.value);
                setWarehouse("");
                reset();
              }}
            >
              <option value="">Choose customer</option>
              {customers
                .filter((c) => c.active)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {customerLabel(c)}
                  </option>
                ))}
            </select>
          </label>
          <label className="op-field">
            Pickup location *
            <select
              disabled={busy}
              value={warehouse}
              onChange={(e) => {
                setWarehouse(e.target.value);
                reset();
              }}
            >
              <option value="">Choose pickup location</option>
              {warehouses
                .filter((w) => w.active && w.customer_id === customer)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} · {w.code}
                  </option>
                ))}
            </select>
          </label>
        </div>

        <div className="bulk-upload-grid">
          <div className="bulk-drop-panel">
            <label className="op-field">
              Select Mapped Template
              <select
                disabled={busy}
                value={selectedTemplate}
                onChange={(e) => applyTemplateChoice(e.target.value)}
              >
                <option value={PRESET_EXCEL}>
                  Avon / eShipz Bulk Excel Template (71 columns)
                </option>
                <option value={PRESET_COMPACT}>
                  Avon Compact CSV Template (20 columns)
                </option>
                {mappings.map((m) => (
                  <option key={m.name} value={m.name}>
                    Saved: {m.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="upload-dropzone">
              <Upload size={22} />
              <strong>
                {fileName ? `Loaded: ${fileName}` : "Upload Excel File"}
              </strong>
              <span className="muted">
                Choose .xlsx, .csv, or .tsv (up to 5 MB / 5,000 rows)
              </span>
              <input
                disabled={busy}
                type="file"
                accept=".csv,.tsv,.xlsx"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  reset();
                  setRows([]);
                  setHeaders([]);
                  setFileName("");
                  setMessage("");
                  if (!file) return;
                  setBusy(true);
                  try {
                    if (file.size > 5_000_000)
                      throw new Error(
                        "File exceeds 5 MB. Split it into smaller files.",
                      );
                    let table: unknown[][];
                    if (file.name.toLowerCase().endsWith(".xlsx")) {
                      const { readSheet } = await import(
                        "read-excel-file/browser"
                      );
                      table = await readSheet(file);
                    } else if (/\.(csv|tsv)$/i.test(file.name)) {
                      const { parse } = await import(
                        "csv-parse/browser/esm/sync"
                      );
                      table = parse(await file.text(), {
                        bom: true,
                        skip_empty_lines: true,
                        delimiter: /\.tsv$/i.test(file.name) ? "\t" : ",",
                        max_record_size: 40000,
                      });
                    } else throw new Error("Choose CSV, TSV or XLSX.");
                    if (table.length < 2 || table.length > 5001)
                      throw new Error(
                        "File must contain a header and 1–5,000 data rows.",
                      );
                    const names = table[0].map((x) => String(x ?? "").trim());
                    if (
                      names.length > 100 ||
                      names.some((n) => !n || n.length > 200) ||
                      new Set(names).size !== names.length
                    )
                      throw new Error(
                        "Use 1–100 unique, non-empty column headings.",
                      );
                    const parsed = table.slice(1).map((row) => {
                      if (row.length > names.length)
                        throw new Error(
                          "A row has more cells than the header.",
                        );
                      return Object.fromEntries(
                        names.map((h, i) => [
                          h,
                          row[i] instanceof Date
                            ? row[i].toISOString().slice(0, 10)
                            : String(row[i] ?? ""),
                        ]),
                      );
                    });
                    setFileName(file.name);
                    setHeaders(names);
                    setRows(parsed);
                    if (
                      selectedTemplate === PRESET_EXCEL ||
                      selectedTemplate === PRESET_COMPACT
                    ) {
                      const detected = presetForHeaders(names);
                      setSelectedTemplate(detected.template);
                      setMapping(detected.mapping);
                      setGroupByOrder(detected.template === PRESET_EXCEL);
                    }
                    setMessage(
                      `Loaded ${parsed.length} rows from ${file.name}. Review mapping and click Validate import.`,
                    );
                  } catch (error) {
                    setMessage((error as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </label>

            <label className="check-label">
              <input
                type="checkbox"
                checked={groupByOrder}
                disabled={busy}
                onChange={(e) => {
                  setGroupByOrder(e.target.checked);
                  reset();
                }}
              />
              Combine rows sharing the same Order ID into one multi-item order
            </label>
          </div>

          <aside className="bulk-instructions">
            <h3>
              <Info size={16} /> Instructions
            </h3>
            <ul>
              <li>Maximum 5,000 rows per file (up to 5 MB, processed in batches of 250).</li>
              <li>
                Use the provided Excel template (`.xlsx`) to ensure all required
                fields and headers match cleanly.
              </li>
              <li>Do not modify or duplicate column names in the first row.</li>
              <li>
                Every order requires a unique Order ID (per customer); Parcel
                Reference No is auto-generated uniquely if left blank.
              </li>
              <li>
                Weight units (`kg`, `g`, `lb`), dimension units (`cm`, `mm`,
                `in`), `Is COD Order` (`TRUE`/`FALSE`), and ISO country codes
                (`IN`, `US`, `GB`) are converted automatically.
              </li>
              <li>
                Existing order references are skipped safely and never
                overwritten on retry.
              </li>
            </ul>
          </aside>
        </div>

        {mapperOpen && (
          <div className="mapper-drawer">
            <h3>Manage Saved Mappers</h3>
            <p className="muted">
              Saved templates belong privately to your account and let you reuse
              custom client spreadsheet layouts.
            </p>
            {mappings.length > 0 ? (
              <ul className="mapper-list">
                {mappings.map((m) => (
                  <li key={m.name}>
                    <span>
                      <strong>{m.name}</strong> ·{" "}
                      {Object.values(m.mapping).filter(Boolean).length} mapped
                      columns
                    </span>
                    <div className="op-actions">
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={busy}
                        onClick={() => {
                          applyTemplateChoice(m.name);
                          setMessage(`Loaded saved mapper "${m.name}".`);
                        }}
                      >
                        Use template
                      </button>
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await operation("mapping_delete", { name: m.name });
                            if (selectedTemplate === m.name)
                              applyTemplateChoice(PRESET_EXCEL);
                            setMessage(`Deleted saved mapper "${m.name}".`);
                            router.refresh();
                          } catch (error) {
                            setMessage((error as Error).message);
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <Trash2 size={15} /> Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">
                No custom mappers saved yet. Upload a spreadsheet below and save
                its mapping to create one.
              </p>
            )}
          </div>
        )}
      </section>

      {rows.length > 0 && (
        <section className="card op-panel">
          <h2>2. Review column mapping</h2>
          <p className="muted">
            {rows.length} rows loaded ({headers.length} columns). Core order
            fields are shown below; optional 71-column Excel fields are under
            Advanced fields.
          </p>
          <div className="op-grid">
            <label className="op-field">
              Save current mapping as
              <input
                maxLength={60}
                value={name}
                placeholder="e.g. Client ERP Sheet"
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className="op-actions">
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || !name.trim()}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await operation("mapping", { name, mapping });
                    setSelectedTemplate(name.trim());
                    setMessage("Mapping saved for your account.");
                    router.refresh();
                  } catch (error) {
                    setMessage((error as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Save mapping
              </button>
            </div>
          </div>

          <div className="op-grid three">
            {importFields.map((field) => (
              <label className="op-field" key={field}>
                {field.replaceAll("_", " ")}
                <select
                  value={mapping[field] || ""}
                  disabled={busy}
                  onChange={(e) => {
                    setMapping({ ...mapping, [field]: e.target.value });
                    reset();
                  }}
                >
                  <option value="">Not mapped</option>
                  {headers.map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>

          <details>
            <summary>
              Advanced 71-column Excel fields (Parcel Ref, E-Waybill, UOM, Box
              No, International, AWB)
            </summary>
            <div className="op-grid three">
              {extraFields.map((field) => (
                <label className="op-field" key={field}>
                  {field.replaceAll("_", " ")}
                  <select
                    value={mapping[field] || ""}
                    disabled={busy}
                    onChange={(e) => {
                      setMapping({ ...mapping, [field]: e.target.value });
                      reset();
                    }}
                  >
                    <option value="">Not mapped</option>
                    {headers.map((h) => (
                      <option key={h}>{h}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </details>

          <h3>First-row preview</h3>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {headers.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  {headers.map((h) => (
                    <td key={h}>{rows[0][h]}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <button
            type="button"
            className="button"
            disabled={busy || !customer || !warehouse}
            onClick={async () => {
              setBusy(true);
              setPreview(false);
              try {
                setResults(await submitRows(false));
                setPreview(true);
                setMessage("Preview checked. Nothing has been imported yet.");
              } catch (error) {
                setMessage((error as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Checking…" : "Validate import"}
          </button>
        </section>
      )}

      {results.length > 0 && (
        <section className="card op-panel">
          <h2>3. Review row results</h2>
          <p>
            {results.filter((r) => r.status === "ready").length} ready ·{" "}
            {results.filter((r) => r.status === "imported").length} imported ·{" "}
            {results.filter((r) => r.status === "error").length} errors. Invalid
            rows are skipped; existing orders are never overwritten.
          </p>
          <div className="op-actions">
            <button
              type="button"
              className="button"
              disabled={
                busy || !preview || !results.some((r) => r.status === "ready")
              }
              onClick={async () => {
                setBusy(true);
                setPreview(false);
                try {
                  setResults(await submitRows(true));
                  setMessage(
                    "Import completed. Correct failed rows and upload again; existing references will be skipped.",
                  );
                  router.refresh();
                } catch (error) {
                  setMessage((error as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Import valid rows
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() =>
                download(
                  "avon-import-results.csv",
                  csv([
                    ["Row", "Reference", "Status", "Message"],
                    ...results.map((r) => [
                      r.row,
                      r.reference,
                      r.status,
                      r.message,
                    ]),
                  ]),
                )
              }
            >
              Download results
            </button>
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Reference</th>
                  <th>Result</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.row}>
                    <td>{r.row}</td>
                    <td>
                      {r.id ? (
                        <Link href={"/orders/" + r.id}>{r.reference}</Link>
                      ) : (
                        r.reference
                      )}
                    </td>
                    <td>{r.status}</td>
                    <td>{r.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <p className="op-message" role="status">
        {message}
      </p>
    </>
  );
}
