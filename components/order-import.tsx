"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Upload,
  Download,
  SlidersHorizontal,
  Trash2,
  Info,
  RefreshCw,
  AlertTriangle,
  FileWarning,
} from "lucide-react";
import type { Customer, Warehouse } from "@/lib/orders";
import {
  csv,
  importFields,
  extendedImportFields,
  bulkExcelPresetMapping,
  bulkExcelHeaders,
  compactCsvPresetMapping,
  businessDate,
  customerOptions,
} from "@/lib/order-format";
import {
  MAX_IMPORT_ROWS,
  importFeedback,
  importRowStatus,
  buildCorrectionsCsv,
  buildPreviewKeysForBatch,
  extractSavedGroupByOrder,
  failedSourceRows,
  mapServerBatchResults,
  orderedResults,
  planImportBatches,
  stripMappingMeta,
  summarizeImport,
  withSavedGroupByOrder,
  type ImportResult,
  type SourceRow,
} from "@/lib/import-client";
import { operation } from "./operations-forms";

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
  const clean = stripMappingMeta(preset);
  if (!names.length) return { ...clean };
  if (compactFallback) {
    return Object.fromEntries(
      importFields.map((f) => [
        f,
        names.find((n) => n.toLowerCase().replaceAll(" ", "_") === f) || "",
      ]),
    );
  }
  const resolved: Record<string, string> = {};
  for (const [field, col] of Object.entries(clean)) {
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
  const correcting = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [customer, setCustomer] = useState(
      customers.find((c) => c.active)?.id || "",
    ),
    [warehouse, setWarehouse] = useState(""),
    [selectedTemplate, setSelectedTemplate] = useState(PRESET_EXCEL),
    [groupByOrder, setGroupByOrder] = useState(true),
    [groupTouched, setGroupTouched] = useState(false),
    [mapperOpen, setMapperOpen] = useState(false),
    [fileName, setFileName] = useState(""),
    [headers, setHeaders] = useState<string[]>([]),
    [sourceRows, setSourceRows] = useState<SourceRow[]>([]),
    [mapping, setMapping] = useState<Record<string, string>>({
      ...bulkExcelPresetMapping,
    }),
    [name, setName] = useState(""),
    [resultsByIndex, setResultsByIndex] = useState<Map<number, ImportResult>>(
      () => new Map(),
    ),
    [resultFilter, setResultFilter] = useState<
      "all" | "existing" | "error" | "ready" | "imported"
    >("all"),
    [previewReady, setPreviewReady] = useState(false),
    [partialConfirmed, setPartialConfirmed] = useState(false),
    [message, setMessage] = useState(""),
    [errorBanner, setErrorBanner] = useState(""),
    [activity, setActivity] = useState<"read" | "validate" | "import" | "mapper" | null>(null);
  const busy = activity !== null;

  const resetResults = () => {
    setMessage("");
    setPreviewReady(false);
    setPartialConfirmed(false);
    setResultsByIndex(new Map());
    setResultFilter("all");
    setErrorBanner("");
  };

  function applyTemplateChoice(value: string) {
    setSelectedTemplate(value);
    resetResults();
    if (value === PRESET_EXCEL) {
      setMapping(resolvePreset(bulkExcelPresetMapping, headers));
      setGroupByOrder(true);
      setGroupTouched(false);
    } else if (value === PRESET_COMPACT) {
      setMapping(resolvePreset(compactCsvPresetMapping, headers, true));
      setGroupByOrder(false);
      setGroupTouched(false);
    } else {
      const saved = mappings.find((m) => "saved:" + m.name === value);
      if (saved) {
        setMapping(stripMappingMeta(saved.mapping));
        const savedGrouping = extractSavedGroupByOrder(saved.mapping);
        setGroupByOrder(savedGrouping ?? false);
        setGroupTouched(true);
      }
    }
  }

  const results = useMemo(
    () => orderedResults(sourceRows, resultsByIndex),
    [sourceRows, resultsByIndex],
  );

  const summary = useMemo(
    () =>
      summarizeImport(sourceRows, mapping, groupByOrder, resultsByIndex),
    [sourceRows, mapping, groupByOrder, resultsByIndex],
  );

  const importedOrders = useMemo(() => {
    const orders = new Map<string, string>();
    for (const result of results) {
      if (result.status === "imported" && result.id)
        orders.set(result.id, result.reference);
    }
    return orders;
  }, [results]);

  const filteredResults = useMemo(() => {
    if (resultFilter === "all") return results;
    return results.filter((r) => importRowStatus(r) === resultFilter);
  }, [results, resultFilter]);

  const activeWarehouses = warehouses.filter(
    (w) => w.active && w.customer_id === customer,
  );
  const complete = sourceRows.length > 0 && summary.importedItems === sourceRows.length;
  const errorRows = summary.rejectedRows - summary.existingRows;
  const needsPartialConfirm =
    previewReady && summary.readyOrders > 0 && summary.rejectedRows > 0;

  async function runBatches(
    targetRows: SourceRow[],
    commit: boolean,
    preserveExisting: Map<number, ImportResult>,
  ) {
    const cleanMapping = stripMappingMeta(mapping);
    const plan = planImportBatches(targetRows, cleanMapping, groupByOrder);
    const nextResults = new Map<number, ImportResult>(preserveExisting);
    for (const [idx, localErr] of plan.localErrors) {
      nextResults.set(idx, localErr);
    }
    setResultsByIndex(new Map(nextResults));

    let processedRows = plan.localErrors.size;
    for (let b = 0; b < plan.batches.length; b++) {
      const batch = plan.batches[b];
      setMessage(
        `${commit ? "Importing" : "Validating"} batch ${b + 1} of ${plan.batches.length} · ${processedRows} of ${targetRows.length} rows checked…`,
      );
      const previewKeys = commit
        ? buildPreviewKeysForBatch(batch, preserveExisting)
        : undefined;
      try {
        const serverResults = await operation<ImportResult[]>(
          commit ? "import" : "preview",
          {
            rows: batch.rows.map((r) => r.data),
            preview_keys: previewKeys,
            mapping: cleanMapping,
            customer_id: customer,
            warehouse_id: warehouse,
            group_by_order: groupByOrder,
          },
        );
        const mapped = mapServerBatchResults(batch, serverResults);
        for (const [idx, res] of mapped) {
          nextResults.set(idx, res);
        }
        if (commit && serverResults.some(result => result.interrupted)) {
          throw new Error("Saving stopped. Check the saved orders before retrying the remaining groups.");
        }
        processedRows += batch.rows.length;
        setResultsByIndex(new Map(nextResults));
      } catch (error) {
        if (commit) {
          const refCol = cleanMapping.reference || "";
          for (let rest = b; rest < plan.batches.length; rest++) {
            for (const row of plan.batches[rest].rows) {
              if (nextResults.get(row.sourceIndex)?.status === "ready") {
                nextResults.set(row.sourceIndex, {
                  row: row.rowNumber,
                  reference: String(row.data[refCol] ?? "").trim(),
                  status: "error",
                  message:
                    "Import response was interrupted. Re-validate failed groups to confirm saved orders before retrying.",
                });
              }
            }
          }
          setResultsByIndex(new Map(nextResults));
        }
        throw error;
      }
    }

    return nextResults;
  }

  async function handleValidate(failedOnly = false) {
    setActivity("validate");
    setResultFilter("all");
    setMessage("");
    setPreviewReady(false);
    setErrorBanner("");
    setPartialConfirmed(false);
    try {
      // A duplicate must not become valid just because its sibling was excluded on retry.
      // An interrupted preview may have left entire batches unchecked.
      if (resultsByIndex.size < sourceRows.length) failedOnly = false;
      const localErrors = failedOnly
        ? planImportBatches(sourceRows, mapping, groupByOrder).localErrors
        : new Map<number, ImportResult>();
      const target = failedOnly
        ? failedSourceRows(sourceRows, resultsByIndex).filter(r => !localErrors.has(r.sourceIndex))
        : sourceRows;
      if (!target.length) {
        setPreviewReady(summary.readyOrders > 0);
        setMessage("Correct the rejected rows in the file and upload it again.");
        return;
      }
      const updated = await runBatches(target, false, failedOnly ? resultsByIndex : new Map());
      const stats = summarizeImport(sourceRows, mapping, groupByOrder, updated);
      setPreviewReady(stats.readyOrders > 0);
      setMessage(importFeedback(stats, false));
    } catch (error) {
      setErrorBanner((error as Error).message);
      setMessage("");
    } finally {
      setActivity(null);
    }
  }

  async function handleImport() {
    setActivity("import");
    setResultFilter("all");
    setErrorBanner("");
    setPreviewReady(false);
    setPartialConfirmed(false);
    try {
      // Keep rejected groups out of the write request, including on partial retries.
      const pendingRows = sourceRows.filter(
        (r) => resultsByIndex.get(r.sourceIndex)?.status === "ready",
      );
      const updated = await runBatches(pendingRows, true, resultsByIndex);
      const stats = summarizeImport(sourceRows, mapping, groupByOrder, updated);
      setMessage(importFeedback(stats, true));
      router.refresh();
    } catch (error) {
      setErrorBanner(
        `${(error as Error).message} If a network interruption occurred, click "Re-validate failed groups" to check whether any order already saved before retrying.`,
      );
      setMessage("");
    } finally {
      setActivity(null);
    }
  }

  return (
    <>
      <section className="card op-panel">
        <div className="bulk-header">
          <div>
            <h2>Upload Excel File</h2>
            <p className="muted">
              Upload your order Excel or CSV file to create multiple orders at
              once. Enable “Combine rows” to group matching Order IDs anywhere in the file.
              When disabled, each row needs a unique Order ID.
            </p>
            <p className="muted">
              Use one Shipment Mode per order (DP, Train, Surface or Cargo).
              Give each box a distinct Box No and enter its volumetric weight in kg,
              or leave it blank to calculate from dimensions. Repeat the Box No for
              products packed together.
            </p>
          </div>
          <div className="op-actions">
            <a
              className="button button-secondary"
              href="/api/orders/template"
              download="cloudhandz-bulk-order-template.xlsx"
            >
              <Download size={16} />
              Download Excel Template (.xlsx)
            </a>
            <small>For international orders, add one HSN column and fill it for every product.</small>
            <button
              type="button"
              className="button button-secondary"
              onClick={() =>
                download(
                  "cloudhandz-import-template.csv",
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
                resetResults();
              }}
            >
              <option value="">Choose customer</option>
              {customerOptions(customers).map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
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
                resetResults();
              }}
            >
              <option value="">Choose pickup location</option>
              {activeWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} · {w.code}
                </option>
              ))}
            </select>
          </label>
        </div>

        {customer && activeWarehouses.length === 0 && (
          <p className="notice">
            No active pickup locations found for this customer.{" "}
            <Link href="/warehouses" className="text-link">
              Add a pickup location
            </Link>{" "}
            before validating an import.
          </p>
        )}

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
                  Cloudhandz Bulk Excel Template ({bulkExcelHeaders.length} columns)
                </option>
                <option value={PRESET_COMPACT}>
                  Cloudhandz Compact CSV Template (20 columns)
                </option>
                {mappings.map((m) => (
                  <option key={m.name} value={"saved:" + m.name}>
                    Saved: {m.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="upload-dropzone">
              <Upload size={22} />
              <strong>
                {activity === "read" ? "Reading file…" : fileName ? `Loaded: ${fileName}` : "Upload Excel File"}
              </strong>
              <span className="muted">
                Choose .xlsx, .csv, or .tsv (up to 5 MB / 5,000 rows)
              </span>
              <input
                ref={fileInputRef}
                onClick={(e) => { if (e.isTrusted) correcting.current = false; }}
                disabled={busy}
                type="file"
                accept=".csv,.tsv,.xlsx"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  const keepMapping = correcting.current;
                  correcting.current = false;
                  e.target.value = "";
                  resetResults();
                  setSourceRows([]);
                  setHeaders([]);
                  setFileName("");
                  setMessage("");
                  if (!file) return;
                  setActivity("read");
                  try {
                    if (file.size > 5_000_000)
                      throw new Error(
                        "File exceeds 5 MB. Split it into smaller files.",
                      );
                    let table: unknown[][];
                    const lineNumbers: number[] = [];
                    if (file.name.toLowerCase().endsWith(".xlsx")) {
                      const { readSheet } = await import(
                        "read-excel-file/browser"
                      );
                      table = await readSheet(file);
                    } else if (/\.(csv|tsv)$/i.test(file.name)) {
                      const { parse } = await import(
                        "csv-parse/browser/esm/sync"
                      );
                      // The parser reports the final physical line for each record.
                      const records = parse((await file.text()).replace(/\r\n?/g, "\n"), {
                        info: true,
                        bom: true,
                        skip_empty_lines: true,
                        delimiter: /\.tsv$/i.test(file.name) ? "\t" : ",",
                        max_record_size: 40000,
                      }) as unknown as {record: string[]; info: {lines: number}}[];
                      table = records.map(({record, info}) => {
                        const breaks = record.reduce((n, cell) => n + cell.split("\n").length - 1, 0);
                        lineNumbers.push(info.lines - breaks);
                        return record;
                      });
                    } else throw new Error("Choose CSV, TSV or XLSX.");
                    if (table.length < 2 || table.length > MAX_IMPORT_ROWS + 1)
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
                    const parsed: SourceRow[] = table
                      .slice(1)
                      .map((row, index) => {
                        if (row.length > names.length)
                          throw new Error(
                            `Row ${index + 2} has more cells than the header.`,
                          );
                        return {
                          sourceIndex: index,
                          rowNumber: lineNumbers[index + 1] ?? index + 2,
                          data: Object.fromEntries(
                            names.map((h, i) => [
                              h,
                              row[i] instanceof Date
                                ? row[i].toISOString().slice(0, 10)
                                : String(row[i] ?? ""),
                            ]),
                          ),
                        };
                      });
                    setFileName(file.name);
                    setHeaders(names);
                    setSourceRows(parsed);
                    if (
                      !keepMapping && (selectedTemplate === PRESET_EXCEL ||
                      selectedTemplate === PRESET_COMPACT)
                    ) {
                      const detected = presetForHeaders(names);
                      setSelectedTemplate(detected.template);
                      setMapping(detected.mapping);
                      if (!groupTouched) {
                        setGroupByOrder(detected.template === PRESET_EXCEL);
                      }
                    }
                    setMessage(
                      `Loaded ${parsed.length} rows from ${file.name}. Review mapping and click Validate import.`,
                    );
                  } catch (error) {
                    setErrorBanner((error as Error).message);
                  } finally {
                    setActivity(null);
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
                  setGroupTouched(true);
                  resetResults();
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
              <li>
                Limits: up to 5,000 rows per file (5 MB), 500 rows per request,
                100 items per order, and 20 packages per order.
              </li>
              <li>
                With “Combine rows” enabled, matching Order IDs form one order.
                Add an HSN column for international shipments.
              </li>
              <li>Do not modify or duplicate column names in the first row.</li>
              <li>
                Every order requires a unique Order ID (per customer); duplicate
                Parcel Reference Nos across orders are rejected for all affected
                groups.
              </li>
              <li>
                Weight units (`kg`, `g`, `lb`), dimension units (`cm`, `mm`,
                `in`, `m`), `Is COD Order` (`TRUE`/`FALSE`), and ISO country
                codes (`IN`, `US`, `GB`) are converted automatically.
              </li>
              <li>
                Existing order references are skipped safely and linked for
                review without ever overwriting saved orders.
              </li>
            </ul>
          </aside>
        </div>

        {mapperOpen && (
          <div className="mapper-drawer">
            <h3>Manage Saved Mappers</h3>
            <p className="muted">
              Saved templates belong privately to your account and preserve both
              your column mappings and multi-row Order ID grouping choice.
            </p>
            {mappings.length > 0 ? (
              <ul className="mapper-list">
                {mappings.map((m) => {
                  const savedGroup = extractSavedGroupByOrder(m.mapping);
                  const colCount = Object.values(
                    stripMappingMeta(m.mapping),
                  ).filter(Boolean).length;
                  return (
                    <li key={m.name}>
                      <span>
                        <strong>{m.name}</strong> · {colCount} mapped columns
                        {savedGroup !== undefined && (
                          <>
                            {" "}
                            ·{" "}
                            {savedGroup
                              ? "Group by Order ID"
                              : "One row per order"}
                          </>
                        )}
                      </span>
                      <div className="op-actions">
                        <button
                          type="button"
                          className="button button-secondary"
                          disabled={busy}
                          onClick={() => {
                            applyTemplateChoice("saved:" + m.name);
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
                            setActivity("mapper");
                            setErrorBanner("");
                            try {
                              await operation("mapping_delete", {
                                name: m.name,
                              });
                              if (selectedTemplate === "saved:" + m.name)
                                applyTemplateChoice(PRESET_EXCEL);
                              setMessage(`Deleted saved mapper "${m.name}".`);
                              router.refresh();
                            } catch (error) {
                              setErrorBanner((error as Error).message);
                            } finally {
                              setActivity(null);
                            }
                          }}
                        >
                          <Trash2 size={15} /> Delete
                        </button>
                      </div>
                    </li>
                  );
                })}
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

      {sourceRows.length > 0 && (
        <section className="card op-panel">
          <h2>2. Review column mapping</h2>
          <p className="muted">
            {sourceRows.length} rows loaded ({headers.length} columns). Core
            order fields are shown below; optional Excel fields are
            under Advanced fields.
          </p>
          <div className="op-grid">
            <label className="op-field">
              Save current mapping & grouping as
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
                  setActivity("mapper");
                  setErrorBanner("");
                  try {
                    const payload = withSavedGroupByOrder(
                      mapping,
                      groupByOrder,
                    );
                    await operation("mapping", {
                      name: name.trim(),
                      mapping: payload,
                    });
                    setSelectedTemplate("saved:" + name.trim());
                    setMessage(
                      "Mapping and grouping preference saved for your account.",
                    );
                    router.refresh();
                  } catch (error) {
                    setErrorBanner((error as Error).message);
                  } finally {
                    setActivity(null);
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
                    resetResults();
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
              Advanced Excel fields (Parcel Ref, E-Waybill, UOM, Box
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
                      resetResults();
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
                    <td key={h}>{sourceRows[0].data[h]}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          {!complete && (
            <div className="op-actions">
              <button
                type="button"
                className="button"
                disabled={busy || !customer || !warehouse}
                onClick={() => handleValidate(false)}
              >
                {activity === "validate" ? "Validating…" : "Validate import"}
              </button>
              {!warehouse && <small>Choose a customer and pickup location before validating.</small>}
            </div>
          )}
        </section>
      )}

      <p className="op-message" role="status">
        {message}
      </p>
      {errorBanner && (
        <div className="alert alert-error" role="alert">
          <AlertTriangle size={18} />
          <span>{errorBanner}</span>
        </div>
      )}

      {results.length > 0 && (
        <section className="card op-panel">
          <h2>{complete ? "Import complete" : "3. Review order & row results"}</h2>
          {!busy && (
            <div className="op-actions">
              {summary.importedOrders > 0 && (
                <details>
                  <summary className="text-link">View imported orders ({importedOrders.size})</summary>
                  <ul className="import-order-links">
                    {Array.from(importedOrders, ([id, reference]) => (
                      <li key={id}>
                        <Link prefetch={false} href={"/orders/" + id} className="text-link">
                          {reference}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  correcting.current = false;
                  fileInputRef.current?.click();
                }}
              >
                <Upload size={15} /> Upload another file
              </button>
            </div>
          )}
          <div className="import-summary-grid" aria-label="Import totals">
            <div className="import-stat">
              <span>Orders</span>
              <strong>
                {summary.importedOrders > 0
                  ? `${summary.importedOrders} imported`
                  : `${summary.readyOrders} ready`}
              </strong>
              <small>
                {summary.importedOrders > 0 && summary.readyOrders > 0
                  ? `+ ${summary.readyOrders} ready · `
                  : ""}
                of {summary.totalOrders} total groups
              </small>
            </div>
            <div className="import-stat">
              <span>Items</span>
              <strong>
                {summary.importedOrders > 0
                  ? summary.importedItems
                  : summary.readyItems}
              </strong>
              <small>
                {summary.importedOrders > 0 ? "saved items" : "valid items"} (
                {summary.totalRows} file rows)
              </small>
            </div>
            <div className="import-stat">
              <span>Boxes</span>
              <strong>
                {summary.importedOrders > 0
                  ? summary.importedBoxes
                  : summary.readyBoxes}
              </strong>
              <small>
                {summary.importedOrders > 0
                  ? "saved packages"
                  : "valid packages"}
              </small>
            </div>
            <div className={`import-stat ${errorRows ? "is-error" : ""}`}>
              <span>Rows with errors</span>
              <strong>{errorRows}</strong>
              <small>
                {summary.existingRows} skipped due to existing references
              </small>
            </div>
          </div>

          {needsPartialConfirm && (
            <label className="partial-confirm-box">
              <input
                type="checkbox"
                checked={partialConfirmed}
                disabled={busy}
                onChange={(e) => setPartialConfirmed(e.target.checked)}
              />
              <span>
                <strong>Confirm partial import:</strong>{" "}
                {errorRows} rows with errors and {summary.existingRows} reference conflicts across{" "}
                {summary.rejectedOrders} order group(s) will be skipped cleanly
                (no partial order is ever written). Only the{" "}
                {summary.readyOrders} complete valid order(s) (
                {summary.readyItems} items, {summary.readyBoxes} boxes) will be
                saved.
              </span>
            </label>
          )}

          <div className="op-actions">
            {(previewReady || activity === "import") && (
              <button
                type="button"
                className="button"
                disabled={
                  busy ||
                  !previewReady ||
                  summary.readyOrders === 0 ||
                  (needsPartialConfirm && !partialConfirmed)
                }
                onClick={handleImport}
              >
                {activity === "import"
                  ? "Importing…"
                  : summary.rejectedRows > 0
                    ? `Import ${summary.readyOrders} valid order${summary.readyOrders === 1 ? "" : "s"}`
                    : `Import ${summary.readyOrders} order${summary.readyOrders === 1 ? "" : "s"}`}
              </button>
            )}
            {errorRows > 0 && (
              <>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy || !customer || !warehouse}
                  onClick={() => handleValidate(true)}
                >
                  <RefreshCw size={15} />
                  Re-validate failed groups
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() =>
                    download(
                      "cloudhandz-import-corrections.csv",
                      buildCorrectionsCsv(headers, sourceRows, resultsByIndex),
                    )
                  }
                >
                  <FileWarning size={15} />
                  Export corrections (.csv)
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => {
                    correcting.current = true;
                    fileInputRef.current?.click();
                  }}
                >
                  <Upload size={15} />
                  Upload corrected file
                </button>
              </>
            )}
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() =>
                download(
                  "cloudhandz-import-results.csv",
                  csv([
                    ["Row", "Reference", "Status", "Order ID", "Details"],
                    ...results.map((r) => [
                      r.row,
                      r.reference,
                      r.existing_id ? "reference_conflict" : r.status,
                      r.id || r.existing_id || "",
                      r.message,
                    ]),
                  ]),
                )
              }
            >
              Download results
            </button>
          </div>

          <div className="carrier-tabs import-filters" role="group" aria-label="Filter rows">
            {(
              [
                ["all", "All rows", results.length],
                ["existing", "Existing references", summary.existingRows],
                ["error", "Errors", errorRows],
                [
                  "ready",
                  "Ready",
                  results.filter((r) => r.status === "ready").length,
                ],
                [
                  "imported",
                  "Imported",
                  results.filter((r) => r.status === "imported").length,
                ],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                aria-pressed={resultFilter === key}
                className={`carrier-tab ${resultFilter === key ? "is-active" : ""}`}
                onClick={() => setResultFilter(key)}
              >
                {label} <span className="tab-count">{count}</span>
              </button>
            ))}
          </div>

          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Sheet Row</th>
                  <th>Order Reference</th>
                  <th>Status</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredResults.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted">
                      No rows match this filter.
                    </td>
                  </tr>
                ) : (
                  filteredResults.map((r) => {
                    const isExisting =
                      importRowStatus(r) === "existing";
                    return (
                      <tr key={r.row}>
                        <td>{r.row}</td>
                        <td>
                          {r.id ? (
                            <Link href={"/orders/" + r.id} className="text-link">
                              {r.reference}
                            </Link>
                          ) : isExisting && r.existing_id ? (
                            <Link
                              href={"/orders/" + r.existing_id}
                              className="text-link"
                            >
                              {r.reference} (review existing →)
                            </Link>
                          ) : (
                            r.reference || "—"
                          )}
                        </td>
                        <td>
                          <span
                            className={`import-badge ${
                              r.status === "imported"
                                ? "is-imported"
                                : r.status === "ready"
                                  ? "is-ready"
                                  : isExisting
                                    ? "is-existing"
                                    : "is-error"
                            }`}
                          >
                            {isExisting ? "reference conflict" : r.status}
                          </span>
                        </td>
                        <td>{r.message}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
