"use client";
import { shippingLabel } from "@/lib/shipment-display";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type {
  AllocationPreview,
  AllocationRule,
  AllocationRuleType,
  CarrierStrategy,
} from "@/lib/allocation";
import type { PackageProfile } from "@/lib/catalogs";
import type { Customer, Warehouse } from "@/lib/orders";
import { customerLabel } from "@/lib/order-format";
import { formatINR, simulatorCarriers } from "@/lib/shipping-format";
import { operation } from "./operations-forms";
import { Badge } from "./ui";

type CandidateOrder = {
  id: string;
  reference: string;
  customerLabel: string;
  destination: string;
  revision: number;
};

export function AllocationRulesPanel({
  rules,
  customers,
  warehouses,
  packages,
  orders,
  staff,
  editable,
}: {
  rules: AllocationRule[];
  customers: Customer[];
  warehouses: Warehouse[];
  packages: PackageProfile[];
  orders: CandidateOrder[];
  staff: boolean;
  editable: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<AllocationRuleType>("warehouse");
  const [customerId, setCustomerId] = useState(customers[0]?.id || "");
  const [name, setName] = useState("");
  const [priority, setPriority] = useState("100");
  const [active, setActive] = useState("1");

  // Conditions
  const [sku, setSku] = useState("");
  const [minQty, setMinQty] = useState("");
  const [maxQty, setMaxQty] = useState("");
  const [minWeight, setMinWeight] = useState("");
  const [maxWeight, setMaxWeight] = useState("");
  const [pinPrefix, setPinPrefix] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [condWarehouseId, setCondWarehouseId] = useState("");
  const [paymentMode, setPaymentMode] = useState("any");
  const [minInvoiceInr, setMinInvoiceInr] = useState("");
  const [maxInvoiceInr, setMaxInvoiceInr] = useState("");

  // Actions
  const [actionPackageId, setActionPackageId] = useState("");
  const [actionWarehouseId, setActionWarehouseId] = useState("");
  const [strategy, setStrategy] = useState<CarrierStrategy>("preferred");
  const [carrier, setCarrier] = useState<string>(simulatorCarriers[0]);
  const [serviceKw, setServiceKw] = useState("");
  const [fallbacks, setFallbacks] = useState("");

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  // Interactive deterministic preview & apply
  const [selectedOrderId, setSelectedOrderId] = useState(orders[0]?.id || "");
  const [manualCarrier, setManualCarrier] = useState("");
  const [preview, setPreview] = useState<AllocationPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewErr, setPreviewErr] = useState("");
  const [previewMsg, setPreviewMsg] = useState("");
  const previewSeq = useRef(0);

  const scopedWarehouses = warehouses.filter(
    (w) => w.active && w.customer_id === customerId,
  );
  const scopedPackages = packages.filter(
    (p) => p.active && p.customer_id === customerId,
  );
  const tabRules = rules.filter((r) => r.rule_type === tab);

  async function handleSaveRule(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await operation<{ message: string }>("allocation_rule_save", {
        rule_type: tab,
        customer_id: customerId,
        name,
        priority: Number(priority),
        active: Number(active),
        conditions: tab === "warehouse"
          ? { pin_prefix: pinPrefix, state: stateFilter }
          : tab === "package"
            ? { sku, min_qty: minQty, max_qty: maxQty, max_weight_kg: maxWeight }
            : {
                min_weight_kg: minWeight, max_weight_kg: maxWeight,
                pin_prefix: pinPrefix, state: stateFilter,
                warehouse_id: condWarehouseId, payment_mode: paymentMode,
                min_invoice_inr: minInvoiceInr, max_invoice_inr: maxInvoiceInr,
              },
        action: {
          package_id: actionPackageId,
          warehouse_id: actionWarehouseId,
          strategy,
          carrier,
          service_keyword: serviceKw,
          fallback_carriers: fallbacks,
        },
      });
      setMessage(res.message);
      setName("");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runPreview() {
    if (!selectedOrderId) return;
    const seq = ++previewSeq.current;
    const reqOrderId = selectedOrderId;
    const reqCarrier = manualCarrier;
    setPreviewBusy(true);
    setPreviewErr("");
    setPreviewMsg("");
    try {
      const res = await operation<AllocationPreview>("allocation_preview", {
        order_id: reqOrderId,
        manual_carrier: reqCarrier || undefined,
        include_quotes: true,
      });
      if (seq !== previewSeq.current) return;
      setPreview(res);
    } catch (err) {
      if (seq !== previewSeq.current) return;
      setPreview(null);
      setPreviewErr((err as Error).message);
    } finally {
      setPreviewBusy(false);
    }
  }

  async function runApply() {
    if (!preview) return;
    setPreviewBusy(true);
    setPreviewErr("");
    setPreviewMsg("");
    try {
      const res = await operation<{ message: string }>("allocation_apply", {
        order_id: preview.order_id,
        preview_token: preview.preview_token,
        manual_carrier: manualCarrier || undefined,
      });
      setPreviewMsg(res.message);
      setPreview(null);
      router.refresh();
    } catch (err) {
      setPreviewErr((err as Error).message);
    } finally {
      setPreviewBusy(false);
    }
  }

  return (
    <section className="card op-panel phase2-section" aria-label="Prioritized allocation rules">
      <h2>Pre-shipment & carrier allocation rules</h2>
      <p className="muted">
        Rules run deterministically by priority (lower number first, rule ID
        breaks ties) across three distinct stages: Warehouse → Package →
        Carrier. Previewing never creates a shipment, and any rule/warehouse
        change after preview is rejected at confirmation.
      </p>

      <div className="mode-switch-bar" role="tablist" aria-label="Rule stages">
        {(
          [
            ["warehouse", "1. Warehouse rules"],
            ["package", "2. Package rules"],
            ["carrier", "3. Carrier rules"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`mode-pill ${tab === key ? "active" : ""}`}
            onClick={() => {
              setTab(key);
              setError("");
              setMessage("");
            }}
          >
            {label} ({rules.filter((r) => r.rule_type === key).length})
          </button>
        ))}
      </div>

      <div className="trips-grid">
        {tabRules.map((r) => (
          <article key={r.id} className="trip-card">
            <div className="trip-card-top">
              <div>
                <strong>
                  P{r.priority} · {r.name}
                </strong>
                <small className="muted">
                  {r.customer_name} · rev {r.revision}
                </small>
              </div>
              <Badge status={r.active ? "new" : "cancelled"} />
            </div>
            <p className="muted">
              {tab === "warehouse" &&
                `PIN: ${r.conditions.pin_prefix || "any"} · State: ${r.conditions.state || "any"} → Pickup ${warehouses.find((w) => w.id === r.action.warehouse_id)?.name || r.action.warehouse_id}`}
              {tab === "package" &&
                `SKU: ${r.conditions.sku || "any"} · Qty: ${r.conditions.min_qty ?? 1}–${r.conditions.max_qty ?? "∞"} · Max ${r.conditions.max_weight_kg ?? "∞"} kg → ${packages.find((p) => p.id === r.action.package_id)?.name || r.action.package_id}`}
              {tab === "carrier" &&
                `PIN: ${r.conditions.pin_prefix || "any"} · ${r.conditions.payment_mode || "any"} · Strategy: ${r.action.strategy || "preferred"}${r.action.carrier ? ` (${r.action.carrier})` : ""}${r.action.fallback_carriers?.length ? ` · Fallbacks: ${r.action.fallback_carriers.join(" → ")}` : ""}`}
            </p>
          </article>
        ))}
        {tabRules.length === 0 && (
          <p className="muted">
            No {tab} allocation rules configured yet.
          </p>
        )}
      </div>

      {staff && customers.length > 0 && (
        <form className="card op-panel" onSubmit={handleSaveRule}>
          <h3>
            Create {tab} allocation rule
          </h3>
          <div className="op-grid">
            <label className="op-field">
              Customer *
              <select
                required
                value={customerId}
                onChange={(e) => {
                  setCustomerId(e.target.value);
                  setActionPackageId("");
                  setActionWarehouseId("");
                  setCondWarehouseId("");
                }}
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {customerLabel(c)}
                  </option>
                ))}
              </select>
            </label>
            <label className="op-field">
              Rule name *
              <input
                required
                maxLength={80}
                placeholder={`e.g. ${tab === "warehouse" ? "West India Hub" : tab === "package" ? "Apparel Box Rule" : "COD Express Priority"}`}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="op-field">
              Priority (1–1000, lower runs first) *
              <input
                required
                type="number"
                min={1}
                max={1000}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              />
            </label>
            <label className="op-field">
              Status
              <select
                value={active}
                onChange={(e) => setActive(e.target.value)}
              >
                <option value="1">Active</option>
                <option value="0">Inactive</option>
              </select>
            </label>

            {tab === "warehouse" && (
              <>
                <label className="op-field">
                  Destination PIN prefix (optional)
                  <input
                    maxLength={16}
                    placeholder="e.g. 400"
                    value={pinPrefix}
                    onChange={(e) => setPinPrefix(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Destination state (optional)
                  <input
                    maxLength={80}
                    placeholder="e.g. Maharashtra"
                    value={stateFilter}
                    onChange={(e) => setStateFilter(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Assign pickup location *
                  <select
                    required
                    value={actionWarehouseId}
                    onChange={(e) => setActionWarehouseId(e.target.value)}
                  >
                    <option value="">Choose active pickup</option>
                    {scopedWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} · {w.code}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}

            {tab === "package" && (
              <>
                <label className="op-field">
                  SKU match (optional)
                  <input
                    maxLength={60}
                    placeholder="Exact SKU"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Min total qty
                  <input
                    type="number"
                    min={1}
                    value={minQty}
                    onChange={(e) => setMinQty(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Max total qty
                  <input
                    type="number"
                    min={1}
                    value={maxQty}
                    onChange={(e) => setMaxQty(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Max actual weight (kg)
                  <input
                    type="number"
                    step="0.001"
                    min={0.001}
                    value={maxWeight}
                    onChange={(e) => setMaxWeight(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Assign package profile *
                  <select
                    required
                    value={actionPackageId}
                    onChange={(e) => setActionPackageId(e.target.value)}
                  >
                    <option value="">Choose active package</option>
                    {scopedPackages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.length_cm}×{p.width_cm}×{p.height_cm} cm)
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}

            {tab === "carrier" && (
              <>
                <label className="op-field">
                  Destination PIN prefix
                  <input
                    maxLength={16}
                    placeholder="e.g. 560"
                    value={pinPrefix}
                    onChange={(e) => setPinPrefix(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Destination state
                  <input
                    maxLength={80}
                    value={stateFilter}
                    onChange={(e) => setStateFilter(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Pickup warehouse condition
                  <select
                    value={condWarehouseId}
                    onChange={(e) => setCondWarehouseId(e.target.value)}
                  >
                    <option value="">Any pickup</option>
                    {scopedWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="op-field">
                  Payment mode
                  <select
                    value={paymentMode}
                    onChange={(e) => setPaymentMode(e.target.value)}
                  >
                    <option value="any">Any</option>
                    <option value="prepaid">Prepaid</option>
                    <option value="cod">COD</option>
                  </select>
                </label>
                <label className="op-field">
                  Min weight (kg)
                  <input
                    type="number"
                    step="0.001"
                    min={0}
                    value={minWeight}
                    onChange={(e) => setMinWeight(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Max weight (kg)
                  <input
                    type="number"
                    step="0.001"
                    min={0.001}
                    value={maxWeight}
                    onChange={(e) => setMaxWeight(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Min invoice value (INR)
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={minInvoiceInr}
                    onChange={(e) => setMinInvoiceInr(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Max invoice value (INR)
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={maxInvoiceInr}
                    onChange={(e) => setMaxInvoiceInr(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Allocation strategy *
                  <select
                    value={strategy}
                    onChange={(e) =>
                      setStrategy(e.target.value as CarrierStrategy)
                    }
                  >
                    <option value="preferred">Preferred carrier</option>
                    <option value="fallback">Ordered fallback chain</option>
                    <option value="cheapest">Lowest estimated cost</option>
                    <option value="fastest">Fastest estimated delivery</option>
                    <option value="balanced">Balanced cost & delivery</option>
                  </select>
                </label>
                <label className="op-field">
                  Primary carrier
                  <select
                    value={carrier}
                    onChange={(e) => setCarrier(e.target.value)}
                  >
                    <option value="">Any</option>
                    {simulatorCarriers.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="op-field">
                  Service preference (optional)
                  <input
                    maxLength={40}
                    placeholder="e.g. Express or Surface"
                    value={serviceKw}
                    onChange={(e) => setServiceKw(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Fallback carriers (comma separated)
                  <input
                    placeholder="e.g. DTDC, Delhivery"
                    value={fallbacks}
                    onChange={(e) => setFallbacks(e.target.value)}
                  />
                </label>
              </>
            )}
          </div>
          {error && (
            <p role="alert" className="export-error">
              {error}
            </p>
          )}
          {message && (
            <p role="status" className="op-message">
              {message}
            </p>
          )}
          <button className="button" disabled={busy}>
            {busy ? "Saving…" : `Save ${tab} rule`}
          </button>
        </form>
      )}

      {editable && orders.length > 0 && (
        <section className="card op-panel">
          <h3>Deterministic 3-stage rule preview & apply</h3>
          <div className="order-filters">
            <label>
              Order
              <select
                value={selectedOrderId}
                onChange={(e) => {
                  previewSeq.current++;
                  setSelectedOrderId(e.target.value);
                  setPreview(null);
                  setPreviewErr("");
                  setPreviewMsg("");
                }}
              >
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.reference} · {o.customerLabel} · {o.destination}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Manual carrier override (optional)
              <select
                value={manualCarrier}
                onChange={(e) => {
                  previewSeq.current++;
                  setManualCarrier(e.target.value);
                  setPreview(null);
                }}
              >
                <option value="">Use carrier rules</option>
                {simulatorCarriers.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="button button-secondary"
              disabled={previewBusy}
              onClick={() => void runPreview()}
            >
              {previewBusy ? "Evaluating…" : "Preview 3-stage allocation"}
            </button>
            {preview && (
              <button
                type="button"
                className="button"
                disabled={previewBusy}
                onClick={() => void runApply()}
              >
                Confirm & apply preview
              </button>
            )}
          </div>
          {previewErr && (
            <p role="alert" className="export-error">
              {previewErr}
            </p>
          )}
          {previewMsg && (
            <p role="status" className="op-message">
              {previewMsg}
            </p>
          )}
          {preview && (
            <div className="op-message" role="status">
              <h4>
                Allocation explanation for {preview.order_reference} (rev{" "}
                {preview.order_revision})
              </h4>
              <ul>
                <li>
                  <strong>Warehouse:</strong> {preview.stages.warehouse.reason}
                  {preview.stages.warehouse.conflicts.map((c, i) => (
                    <div key={i} className="muted">
                      Conflict: {c}
                    </div>
                  ))}
                </li>
                <li>
                  <strong>Package:</strong> {preview.stages.package.reason}
                  {preview.stages.package.conflicts.map((c, i) => (
                    <div key={i} className="muted">
                      Conflict: {c}
                    </div>
                  ))}
                </li>
                <li>
                  <strong>Carrier:</strong> {preview.stages.carrier.reason}
                  {preview.stages.carrier.conflicts.map((c, i) => (
                    <div key={i} className="muted">
                      Conflict: {c}
                    </div>
                  ))}
                </li>
              </ul>
              {preview.proposed.recommended_quote && (
                <p>
                  <strong>Recommended estimate:</strong>{" "}
                  {shippingLabel(preview.proposed.recommended_quote.carrier)} ·{" "}
                  {shippingLabel(preview.proposed.recommended_quote.service)} ·{" "}
                  {formatINR(preview.proposed.recommended_quote.price_paise)} ·{" "}
                  {preview.proposed.recommended_quote.eta_days}d ·{" "}
                  <span className="pill-subtle">
                    {preview.proposed.recommended_quote.provenance ===
                    "manual_rate_card"
                      ? "Manual rate card (not carrier quote)"
                      : "Estimated rate"}
                  </span>
                </p>
              )}
              {preview.warnings.length > 0 && (
                <ul className="export-error">
                  {preview.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      )}
    </section>
  );
}
