"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type {
  PackageProfile,
  SkuImportRowResult,
  SkuMapping,
} from "@/lib/catalogs";
import type { Customer } from "@/lib/orders";
import {
  PACKAGE_TYPES,
  customerLabel,
  packageWeights,
  type PackageType,
} from "@/lib/order-format";
import { operation } from "./operations-forms";

export function CatalogsManager({
  packages,
  skus,
  customers,
  editable,
}: {
  packages: PackageProfile[];
  skus: SkuMapping[];
  customers: Customer[];
  editable: boolean;
}) {
  const router = useRouter();
  const activeCustomers = customers.filter((c) => c.active);
  const [tab, setTab] = useState<"packages" | "skus">("packages");

  // Package state
  const [pkgItems, setPkgItems] = useState<PackageProfile[]>(packages);
  const [pkgSearch, setPkgSearch] = useState("");
  const [pkgSearching, setPkgSearching] = useState(false);
  const [pkgForm, setPkgForm] = useState({
    id: "",
    revision: 1,
    customer_id: activeCustomers[0]?.id || "",
    name: "",
    code: "",
    package_type: "box" as PackageType,
    length_cm: "30",
    width_cm: "20",
    height_cm: "15",
    tare_kg: "0.2",
    max_kg: "10",
    unit_system: "metric" as "metric" | "imperial",
    is_default: false,
    active: true,
  });
  const [pkgBusy, setPkgBusy] = useState(false);
  const [pkgMsg, setPkgMsg] = useState("");
  const [pkgErr, setPkgErr] = useState("");

  // SKU state
  const [skuItems, setSkuItems] = useState<SkuMapping[]>(skus);
  const [skuSearch, setSkuSearch] = useState("");
  const [skuSearching, setSkuSearching] = useState(false);
  const [skuForm, setSkuForm] = useState({
    id: "",
    revision: 1,
    customer_id: activeCustomers[0]?.id || "",
    sku: "",
    product_name: "",
    hsn: "",
    default_weight_kg: "",
    length_cm: "",
    width_cm: "",
    height_cm: "",
    description: "",
    active: true,
  });
  const [skuBusy, setSkuBusy] = useState(false);
  const [skuMsg, setSkuMsg] = useState("");
  const [skuErr, setSkuErr] = useState("");

  // SKU Bulk Import state (bound to reviewed snapshot)
  const [bulkCustomer, setBulkCustomer] = useState(activeCustomers[0]?.id || "");
  const [bulkText, setBulkText] = useState("");
  const [bulkOverwrite, setBulkOverwrite] = useState(false);
  const bulkSeq = useRef(0);
  const [bulkPreview, setBulkPreview] = useState<{
    snapshot: {
      customer_id: string;
      rows: ReturnType<typeof parseBulkSkuRows>;
      overwrite: boolean;
    };
    result: {
      results: SkuImportRowResult[];
      summary: {
        total: number;
        ready: number;
        imported: number;
        updated: number;
        conflicts: number;
        errors: number;
      };
    };
  } | null>(null);

  const visiblePackages = pkgItems.filter((p) => {
    if (!pkgSearch.trim()) return true;
    const q = pkgSearch.trim().toLowerCase();
    return (
      p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)
    );
  });

  const visibleSkus = skuItems.filter((s) => {
    if (!skuSearch.trim()) return true;
    const q = skuSearch.trim().toLowerCase();
    return (
      s.sku.toLowerCase().includes(q) ||
      s.product_name.toLowerCase().includes(q) ||
      s.hsn.toLowerCase().includes(q)
    );
  });

  async function searchCatalogServer(kind: "packages" | "skus") {
    if (kind === "packages") {
      setPkgSearching(true);
      setPkgErr("");
      try {
        const res = await operation<{ packages: PackageProfile[] }>(
          "catalog_search",
          { kind: "packages", q: pkgSearch.trim() },
        );
        setPkgItems(res.packages);
      } catch (err) {
        setPkgErr((err as Error).message);
      } finally {
        setPkgSearching(false);
      }
    } else {
      setSkuSearching(true);
      setSkuErr("");
      try {
        const res = await operation<{ skus: SkuMapping[] }>("catalog_search", {
          kind: "skus",
          q: skuSearch.trim(),
        });
        setSkuItems(res.skus);
      } catch (err) {
        setSkuErr((err as Error).message);
      } finally {
        setSkuSearching(false);
      }
    }
  }

  function parseDelimitedLine(line: string, delimiter: string): string[] {
    if (delimiter === "\t") return line.split("\t").map((c) => c.trim());
    const out: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function parseBulkSkuRows(raw: string) {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) return [];
    const delimiter = lines[0].includes("\t") ? "\t" : ",";
    const firstCols = parseDelimitedLine(lines[0], delimiter);
    const firstCol = (firstCols[0] || "").trim().toLowerCase();
    const startIdx =
      firstCol === "sku" || firstCol === "sku code" || firstCol === "item sku"
        ? 1
        : 0;
    return lines.slice(startIdx).map((line) => {
      const cols = parseDelimitedLine(line, delimiter);
      return {
        sku: cols[0] || "",
        product_name: cols[1] || "",
        hsn: cols[2] || "",
        default_weight_kg: cols[3] || "",
        length_cm: cols[4] || "",
        width_cm: cols[5] || "",
        height_cm: cols[6] || "",
        description: cols[7] || "",
      };
    });
  }

  async function savePkg(e: React.FormEvent) {
    e.preventDefault();
    setPkgBusy(true);
    setPkgErr("");
    setPkgMsg("");
    try {
      const res = await operation<{ message: string; pkg: PackageProfile }>(
        "package_save",
        {
          ...pkgForm,
          id: pkgForm.id || undefined,
          is_default: pkgForm.is_default ? 1 : 0,
          active: pkgForm.active ? 1 : 0,
        },
      );
      setPkgMsg(res.message);
      if (res.pkg) {
        setPkgItems((prev) => {
          const exists = prev.some((p) => p.id === res.pkg.id);
          return exists
            ? prev.map((p) => (p.id === res.pkg.id ? res.pkg : p))
            : [res.pkg, ...prev];
        });
      }
      if (pkgForm.id && res.pkg) {
        setPkgForm({
          id: res.pkg.id,
          revision: res.pkg.revision,
          customer_id: res.pkg.customer_id,
          name: res.pkg.name,
          code: res.pkg.code,
          package_type: res.pkg.package_type,
          length_cm: String(res.pkg.length_cm),
          width_cm: String(res.pkg.width_cm),
          height_cm: String(res.pkg.height_cm),
          tare_kg: String(res.pkg.tare_kg),
          max_kg: String(res.pkg.max_kg),
          unit_system: res.pkg.unit_system,
          is_default: res.pkg.is_default === 1,
          active: res.pkg.active === 1,
        });
      } else {
        setPkgForm((f) => ({
          ...f,
          id: "",
          revision: 1,
          name: "",
          code: "",
          is_default: false,
        }));
      }
      router.refresh();
    } catch (err) {
      setPkgErr((err as Error).message);
    } finally {
      setPkgBusy(false);
    }
  }

  async function saveSkuEntry(e: React.FormEvent) {
    e.preventDefault();
    setSkuBusy(true);
    setSkuErr("");
    setSkuMsg("");
    try {
      const res = await operation<{ message: string; mapping: SkuMapping }>(
        "sku_save",
        {
          ...skuForm,
          id: skuForm.id || undefined,
          active: skuForm.active ? 1 : 0,
        },
      );
      setSkuMsg(res.message);
      if (res.mapping) {
        setSkuItems((prev) => {
          const exists = prev.some((s) => s.id === res.mapping.id);
          return exists
            ? prev.map((s) => (s.id === res.mapping.id ? res.mapping : s))
            : [res.mapping, ...prev];
        });
      }
      if (skuForm.id && res.mapping) {
        setSkuForm({
          id: res.mapping.id,
          revision: res.mapping.revision,
          customer_id: res.mapping.customer_id,
          sku: res.mapping.sku,
          product_name: res.mapping.product_name,
          hsn: res.mapping.hsn,
          default_weight_kg:
            res.mapping.default_weight_kg != null
              ? String(res.mapping.default_weight_kg)
              : "",
          length_cm:
            res.mapping.length_cm != null ? String(res.mapping.length_cm) : "",
          width_cm:
            res.mapping.width_cm != null ? String(res.mapping.width_cm) : "",
          height_cm:
            res.mapping.height_cm != null ? String(res.mapping.height_cm) : "",
          description: res.mapping.description || "",
          active: res.mapping.active === 1,
        });
      } else {
        setSkuForm((f) => ({
          ...f,
          id: "",
          revision: 1,
          sku: "",
          product_name: "",
          hsn: "",
          default_weight_kg: "",
          length_cm: "",
          width_cm: "",
          height_cm: "",
          description: "",
        }));
      }
      router.refresh();
    } catch (err) {
      setSkuErr((err as Error).message);
    } finally {
      setSkuBusy(false);
    }
  }

  async function runBulkSku(commit: boolean) {
    const payload = commit
      ? bulkPreview?.snapshot
      : {
          customer_id: bulkCustomer,
          rows: parseBulkSkuRows(bulkText),
          overwrite: bulkOverwrite,
        };
    if (!payload || !payload.rows.length) {
      setSkuErr("Paste and preview at least one SKU row (SKU, Product Name, HSN, Weight, L, W, H).");
      return;
    }
    const seq = ++bulkSeq.current;
    setSkuBusy(true);
    setSkuErr("");
    setSkuMsg("");
    try {
      const res = await operation<{
        results: SkuImportRowResult[];
        summary: {
          total: number;
          ready: number;
          imported: number;
          updated: number;
          conflicts: number;
          errors: number;
        };
      }>(commit ? "sku_import_commit" : "sku_import_preview", payload);
      if (seq !== bulkSeq.current) return;
      setBulkPreview({ snapshot: payload, result: res });
      if (commit) {
        setSkuMsg(
          `SKU import complete: ${res.summary.imported} added, ${res.summary.updated} updated, ${res.summary.conflicts} conflicts, ${res.summary.errors} errors.`,
        );
        void searchCatalogServer("skus");
        router.refresh();
      }
    } catch (err) {
      if (seq !== bulkSeq.current) return;
      setSkuErr((err as Error).message);
    } finally {
      if (seq === bulkSeq.current) setSkuBusy(false);
    }
  }

  const previewWeight = packageWeights([
    {
      weight: pkgForm.tare_kg || "0.1",
      length: pkgForm.length_cm,
      width: pkgForm.width_cm,
      height: pkgForm.height_cm,
    },
  ]);

  return (
    <div className="phase2-catalogs">
      <div className="mode-switch-bar" role="tablist" aria-label="Catalog sections">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "packages"}
          className={`mode-pill ${tab === "packages" ? "active" : ""}`}
          onClick={() => setTab("packages")}
        >
          Package Dimension Catalogue ({packages.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "skus"}
          className={`mode-pill ${tab === "skus" ? "active" : ""}`}
          onClick={() => setTab("skus")}
        >
          SKU–HSN Mapping Master ({skus.length})
        </button>
      </div>

      {tab === "packages" && (
        <section className="card op-panel">
          <div className="trips-header">
            <div>
              <h2>Reusable package dimensions</h2>
              <p className="muted">
                Configure standard customer cartons, mailers, and crates.
                Selecting a package populates dimensions and empty tare weight
                without altering historical shipments.
              </p>
            </div>
            {editable && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() =>
                  setPkgForm({
                    id: "",
                    revision: 1,
                    customer_id: activeCustomers[0]?.id || "",
                    name: "",
                    code: "",
                    package_type: "box",
                    length_cm: "30",
                    width_cm: "20",
                    height_cm: "15",
                    tare_kg: "0.2",
                    max_kg: "10",
                    unit_system: "metric",
                    is_default: false,
                    active: true,
                  })
                }
              >
                + New package
              </button>
            )}
          </div>

          <div className="order-filters">
            <label>
              Search packages
              <input
                value={pkgSearch}
                placeholder="Name or code"
                onChange={(e) => setPkgSearch(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="button button-secondary"
              disabled={pkgSearching}
              onClick={() => void searchCatalogServer("packages")}
            >
              {pkgSearching ? "Searching…" : "Search all saved"}
            </button>
          </div>

          <div className="op-directory">
            <div className="directory-list">
              {visiblePackages.map((p) => {
                const vol = packageWeights([
                  {
                    weight: String(Math.max(0.001, p.tare_kg)),
                    length: String(p.length_cm),
                    width: String(p.width_cm),
                    height: String(p.height_cm),
                  },
                ]);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`directory-entry ${pkgForm.id === p.id ? "selected" : ""}`}
                    onClick={() => {
                      setPkgErr("");
                      setPkgMsg("");
                      setPkgForm({
                        id: p.id,
                        revision: p.revision,
                        customer_id: p.customer_id,
                        name: p.name,
                        code: p.code,
                        package_type: p.package_type,
                        length_cm: String(p.length_cm),
                        width_cm: String(p.width_cm),
                        height_cm: String(p.height_cm),
                        tare_kg: String(p.tare_kg),
                        max_kg: String(p.max_kg),
                        unit_system: p.unit_system,
                        is_default: p.is_default === 1,
                        active: p.active === 1,
                      });
                    }}
                  >
                    <strong>
                      {p.name}
                      {p.code ? ` (${p.code})` : ""}{" "}
                      <span className="pill-subtle">{p.package_type}</span>
                      {p.is_default === 1 && (
                        <span className="pill-link">Default</span>
                      )}
                    </strong>
                    <span>
                      {p.length_cm} × {p.width_cm} × {p.height_cm} cm · Tare{" "}
                      {p.tare_kg} kg · Max {p.max_kg} kg · Vol{" "}
                      {vol.volumetricKg.toFixed(3)} kg
                    </span>
                    <small className="muted">
                      {p.customer_name ? `${p.customer_name} · ` : ""}
                      {p.active ? "Active" : "Inactive"}
                    </small>
                  </button>
                );
              })}
              {visiblePackages.length === 0 && (
                <p className="muted">No saved packages yet.</p>
              )}
            </div>

            {editable && (
              <form className="card op-panel" onSubmit={savePkg}>
                <h3>
                  {pkgForm.id ? `Edit "${pkgForm.name}"` : "Add package profile"}
                </h3>
                <div className="op-grid">
                  <label className="op-field">
                    Customer *
                    <select
                      required
                      disabled={Boolean(pkgForm.id)}
                      value={pkgForm.customer_id}
                      onChange={(e) =>
                        setPkgForm({ ...pkgForm, customer_id: e.target.value })
                      }
                    >
                      <option value="">Choose customer</option>
                      {activeCustomers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {customerLabel(c)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="op-field">
                    Package name *
                    <input
                      required
                      maxLength={80}
                      placeholder="e.g. Medium Apparel Carton"
                      value={pkgForm.name}
                      onChange={(e) =>
                        setPkgForm({ ...pkgForm, name: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Package code
                    <input
                      maxLength={40}
                      placeholder="e.g. BOX-M"
                      value={pkgForm.code}
                      onChange={(e) =>
                        setPkgForm({
                          ...pkgForm,
                          code: e.target.value.toUpperCase(),
                        })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Package type *
                    <select
                      value={pkgForm.package_type}
                      onChange={(e) =>
                        setPkgForm({
                          ...pkgForm,
                          package_type: e.target.value as PackageType,
                        })
                      }
                    >
                      {PACKAGE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="op-field">
                    Length (cm) *
                    <input
                      required
                      type="number"
                      step="0.001"
                      min={0.001}
                      max={500}
                      value={pkgForm.length_cm}
                      onChange={(e) =>
                        setPkgForm({ ...pkgForm, length_cm: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Width (cm) *
                    <input
                      required
                      type="number"
                      step="0.001"
                      min={0.001}
                      max={500}
                      value={pkgForm.width_cm}
                      onChange={(e) =>
                        setPkgForm({ ...pkgForm, width_cm: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Height (cm) *
                    <input
                      required
                      type="number"
                      step="0.001"
                      min={0.001}
                      max={500}
                      value={pkgForm.height_cm}
                      onChange={(e) =>
                        setPkgForm({ ...pkgForm, height_cm: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Empty tare weight (kg) *
                    <input
                      required
                      type="number"
                      step="0.001"
                      min={0}
                      max={1000}
                      value={pkgForm.tare_kg}
                      onChange={(e) =>
                        setPkgForm({ ...pkgForm, tare_kg: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Max gross weight (kg) *
                    <input
                      required
                      type="number"
                      step="0.001"
                      min={0.001}
                      max={1000}
                      value={pkgForm.max_kg}
                      onChange={(e) =>
                        setPkgForm({ ...pkgForm, max_kg: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Display units
                    <select
                      value={pkgForm.unit_system}
                      onChange={(e) =>
                        setPkgForm({
                          ...pkgForm,
                          unit_system: e.target.value as "metric" | "imperial",
                        })
                      }
                    >
                      <option value="metric">Metric (cm / kg)</option>
                      <option value="imperial">Imperial reference</option>
                    </select>
                  </label>
                </div>
                <p className="field-help">
                  Volumetric weight (L×W×H ÷ 5000):{" "}
                  <strong>{previewWeight.volumetricKg.toFixed(3)} kg</strong>.
                  All calculations store exact metric cm/kg internally.
                </p>
                <div className="op-actions">
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={pkgForm.is_default}
                      onChange={(e) =>
                        setPkgForm({ ...pkgForm, is_default: e.target.checked })
                      }
                    />
                    Default package for this customer
                  </label>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={pkgForm.active}
                      onChange={(e) =>
                        setPkgForm({ ...pkgForm, active: e.target.checked })
                      }
                    />
                    Active
                  </label>
                </div>
                {pkgErr && (
                  <p role="alert" className="export-error">
                    {pkgErr}
                  </p>
                )}
                {pkgMsg && (
                  <p role="status" className="op-message">
                    {pkgMsg}
                  </p>
                )}
                <button className="button" disabled={pkgBusy}>
                  {pkgBusy
                    ? "Saving…"
                    : pkgForm.id
                      ? "Update package"
                      : "Save package"}
                </button>
              </form>
            )}
          </div>
        </section>
      )}

      {tab === "skus" && (
        <section className="card op-panel">
          <div className="trips-header">
            <div>
              <h2>Customer-scoped SKU–HSN mapping master</h2>
              <p className="muted">
                Leading zeroes in HSN/HS codes (e.g. 040210) are preserved.
                Customer A and Customer B maintain completely isolated SKU
                mappings.
              </p>
            </div>
            {editable && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() =>
                  setSkuForm({
                    id: "",
                    revision: 1,
                    customer_id: activeCustomers[0]?.id || "",
                    sku: "",
                    product_name: "",
                    hsn: "",
                    default_weight_kg: "",
                    length_cm: "",
                    width_cm: "",
                    height_cm: "",
                    description: "",
                    active: true,
                  })
                }
              >
                + New SKU mapping
              </button>
            )}
          </div>

          <div className="order-filters">
            <label>
              Search SKU, product or HSN
              <input
                value={skuSearch}
                placeholder="e.g. SHIRT-01 or 62052000"
                onChange={(e) => setSkuSearch(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="button button-secondary"
              disabled={skuSearching}
              onClick={() => void searchCatalogServer("skus")}
            >
              {skuSearching ? "Searching…" : "Search all saved"}
            </button>
          </div>

          <div className="op-directory">
            <div className="directory-list">
              {visibleSkus.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`directory-entry ${skuForm.id === s.id ? "selected" : ""}`}
                  onClick={() => {
                    setSkuErr("");
                    setSkuMsg("");
                    setSkuForm({
                      id: s.id,
                      revision: s.revision,
                      customer_id: s.customer_id,
                      sku: s.sku,
                      product_name: s.product_name,
                      hsn: s.hsn,
                      default_weight_kg: s.default_weight_kg
                        ? String(s.default_weight_kg)
                        : "",
                      length_cm: s.length_cm ? String(s.length_cm) : "",
                      width_cm: s.width_cm ? String(s.width_cm) : "",
                      height_cm: s.height_cm ? String(s.height_cm) : "",
                      description: s.description,
                      active: s.active === 1,
                    });
                  }}
                >
                  <strong>
                    {s.sku} · {s.product_name}
                  </strong>
                  <span>
                    HSN: <code>{s.hsn || "—"}</code>
                    {s.default_weight_kg ? ` · ${s.default_weight_kg} kg` : ""}
                    {s.length_cm
                      ? ` · ${s.length_cm}×${s.width_cm}×${s.height_cm} cm`
                      : ""}
                  </span>
                  <small className="muted">
                    {s.customer_name ? `${s.customer_name} · ` : ""}
                    {s.active ? "Active" : "Inactive"}
                  </small>
                </button>
              ))}
              {visibleSkus.length === 0 && (
                <p className="muted">No SKU mappings found.</p>
              )}
            </div>

            {editable && (
              <div className="drawer-section-stack">
                <form className="card op-panel" onSubmit={saveSkuEntry}>
                  <h3>
                    {skuForm.id
                      ? `Edit SKU "${skuForm.sku}"`
                      : "Add SKU–HSN mapping"}
                  </h3>
                  <div className="op-grid">
                    <label className="op-field">
                      Customer *
                      <select
                        required
                        disabled={Boolean(skuForm.id)}
                        value={skuForm.customer_id}
                        onChange={(e) =>
                          setSkuForm({ ...skuForm, customer_id: e.target.value })
                        }
                      >
                        <option value="">Choose customer</option>
                        {activeCustomers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {customerLabel(c)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="op-field">
                      SKU *
                      <input
                        required
                        maxLength={60}
                        placeholder="e.g. SHIRT-BLUE-M"
                        value={skuForm.sku}
                        onChange={(e) =>
                          setSkuForm({ ...skuForm, sku: e.target.value })
                        }
                      />
                    </label>
                    <label className="op-field">
                      Product name *
                      <input
                        required
                        maxLength={120}
                        value={skuForm.product_name}
                        onChange={(e) =>
                          setSkuForm({
                            ...skuForm,
                            product_name: e.target.value,
                          })
                        }
                      />
                    </label>
                    <label className="op-field">
                      HSN / HS code (4, 6 or 8 digits)
                      <input
                        maxLength={8}
                        placeholder="e.g. 040210"
                        value={skuForm.hsn}
                        onChange={(e) =>
                          setSkuForm({ ...skuForm, hsn: e.target.value })
                        }
                      />
                    </label>
                    <label className="op-field">
                      Default item weight (kg)
                      <input
                        type="number"
                        step="0.001"
                        min={0.001}
                        max={1000}
                        value={skuForm.default_weight_kg}
                        onChange={(e) =>
                          setSkuForm({
                            ...skuForm,
                            default_weight_kg: e.target.value,
                          })
                        }
                      />
                    </label>
                    <label className="op-field">
                      Item length (cm)
                      <input
                        type="number"
                        step="0.001"
                        min={0.001}
                        max={500}
                        value={skuForm.length_cm}
                        onChange={(e) =>
                          setSkuForm({ ...skuForm, length_cm: e.target.value })
                        }
                      />
                    </label>
                    <label className="op-field">
                      Item width (cm)
                      <input
                        type="number"
                        step="0.001"
                        min={0.001}
                        max={500}
                        value={skuForm.width_cm}
                        onChange={(e) =>
                          setSkuForm({ ...skuForm, width_cm: e.target.value })
                        }
                      />
                    </label>
                    <label className="op-field">
                      Item height (cm)
                      <input
                        type="number"
                        step="0.001"
                        min={0.001}
                        max={500}
                        value={skuForm.height_cm}
                        onChange={(e) =>
                          setSkuForm({ ...skuForm, height_cm: e.target.value })
                        }
                      />
                    </label>
                  </div>
                  <label className="op-field">
                    Description
                    <input
                      maxLength={250}
                      value={skuForm.description}
                      onChange={(e) =>
                        setSkuForm({ ...skuForm, description: e.target.value })
                      }
                    />
                  </label>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={skuForm.active}
                      onChange={(e) =>
                        setSkuForm({ ...skuForm, active: e.target.checked })
                      }
                    />
                    Active
                  </label>
                  {skuErr && (
                    <p role="alert" className="export-error">
                      {skuErr}
                    </p>
                  )}
                  {skuMsg && (
                    <p role="status" className="op-message">
                      {skuMsg}
                    </p>
                  )}
                  <button className="button" disabled={skuBusy}>
                    {skuBusy
                      ? "Saving…"
                      : skuForm.id
                        ? "Update SKU mapping"
                        : "Save SKU mapping"}
                  </button>
                </form>

                <section className="card op-panel">
                  <h3>Bulk SKU–HSN import preview</h3>
                  <p className="muted">
                    Paste CSV or TSV lines:{" "}
                    <code>
                      SKU,Product Name,HSN,WeightKg,LengthCm,WidthCm,HeightCm
                    </code>
                    . Leading zeroes in HSN are preserved. Conflicts are flagged
                    and never silently overwritten.
                  </p>
                  <label className="op-field">
                    Customer *
                    <select
                      value={bulkCustomer}
                      onChange={(e) => {
                        bulkSeq.current++;
                        setBulkCustomer(e.target.value);
                        setBulkPreview(null);
                      }}
                    >
                      {activeCustomers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {customerLabel(c)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="op-field">
                    SKU rows (up to 500)
                    <textarea
                      rows={4}
                      value={bulkText}
                      placeholder={
                        "SKU,Product Name,HSN,WeightKg\nMILK-01,Milk Powder,040210,0.5\nSHIRT-02,Cotton Shirt,62052000,0.3"
                      }
                      onChange={(e) => {
                        bulkSeq.current++;
                        setBulkText(e.target.value);
                        setBulkPreview(null);
                      }}
                    />
                  </label>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={bulkOverwrite}
                      onChange={(e) => {
                        bulkSeq.current++;
                        setBulkOverwrite(e.target.checked);
                        setBulkPreview(null);
                      }}
                    />
                    Explicitly overwrite conflicting existing SKU mappings
                  </label>
                  <div className="op-actions">
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={skuBusy}
                      onClick={() => void runBulkSku(false)}
                    >
                      Preview import
                    </button>
                    <button
                      type="button"
                      className="button"
                      disabled={skuBusy || !bulkPreview}
                      onClick={() => void runBulkSku(true)}
                    >
                      Commit valid rows
                    </button>
                  </div>
                  {bulkPreview && (
                    <div className="op-message" role="status">
                      <strong>
                        Preview/Result: {bulkPreview.result.summary.total} rows ·{" "}
                        {bulkPreview.result.summary.ready +
                          bulkPreview.result.summary.imported +
                          bulkPreview.result.summary.updated}{" "}
                        ready/saved · {bulkPreview.result.summary.conflicts} conflicts
                        · {bulkPreview.result.summary.errors} errors
                      </strong>
                      <ul>
                        {bulkPreview.result.results.map((r) => (
                          <li key={`${r.row}-${r.sku}`}>
                            Row {r.row} ({r.sku || "blank"}):{" "}
                            <strong>{r.status}</strong> — {r.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
