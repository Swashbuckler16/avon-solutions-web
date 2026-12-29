"use client";
import { CountryField, LocationFields, PhoneInput } from "./contact-fields";

import { OperationNotice } from "./operation-notice";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useDraftWarning } from "./use-draft-warning";
import Link from "next/link";
import type {
  Address,
  Customer,
  Warehouse,
  OrderData,
  OrderInvoice,
  Order,
  Item,
  Parcel,
  ShippingDetails,
} from "@/lib/orders";
import type { PackageProfile, SavedAddress, SkuMapping } from "@/lib/catalogs";
import {
  carriers,
  businessDate,
  customerLabel,
  customerOptions,
  declaredCurrencies,
  packageWeights,
  shipmentModes,
} from "@/lib/order-format";
import { postAccess, type IssuedAccessCode } from "@/lib/access-client";

export async function operation<T>(
  action: string,
  data: unknown,
  id?: string,
): Promise<T> {
  const response = await fetch("/api/operations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, data, id }),
  });
  const result = (await response.json().catch(() => {
    if (response.ok) throw new Error(
      "Could not confirm the result. Check whether the change was saved before trying again.",
    );
    return {};
  })) as {
    error?: string;
  };
  if (response.status === 401 && typeof window !== "undefined") {
    window.location.assign("/login?error=expired");
    throw new Error("Your session expired. Redirecting to sign in…");
  }
  if (!response.ok) throw new Error(result.error || "Unable to save.");
  return result as T;
}
export function Field({
  label,
  name,
  value,
  onChange,
  type = "text",
  required = true,
  ...props
}: {
  label: string;
  name?: string;
  list?: string;
  placeholder?: string;
  value: string | number;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: string;
  maxLength?: number;
}) {
  return (
    <label className="op-field">
      <span>
        {label}
        {required && " *"}
      </span>
      <input
        name={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        type={type}
        required={required}
        onInvalid={(e) => {
          const details = e.currentTarget.closest("details");
          if (details) details.open = true;
        }}
        {...props}
      />
    </label>
  );
}
export function AddressFields({
  value,
  onChange,
  international = false,
}: {
  value: Address;
  onChange: (a: Address) => void;
  international?: boolean;
}) {
  return (
    <div className="op-grid">
      <Field label="Contact name" value={value.name} onChange={name => onChange({...value,name})} maxLength={80} />
      <label className="op-field">Phone *
        <PhoneInput international={international} value={value.phone} onChange={phone => onChange({...value,phone})} />
      </label>
      <Field label="Street address" value={value.address} onChange={address => onChange({...value,address})} maxLength={250} />
      <LocationFields international={international} value={value} onChange={location => onChange({...value,...location})} />
    </div>
  );
}
function ShippingFields({
  value,
  onChange,
}: {
  value?: ShippingDetails;
  onChange: (v: ShippingDetails) => void;
}) {
  const d = value || {
    country: "IN",
    currency: "INR",
    declared_value: "0",
    purpose: "sale",
    incoterm: "DAP",
    description: "",
    appointment_date: "",
    appointment_time: "",
    timezone: "Asia/Kolkata",
  };
  const set = (key: keyof ShippingDetails, v: string) =>
    onChange({ ...d, [key]: v });
  return (
    <>
      <CountryField value={d.country} onChange={v => set("country",v)} />
      {d.country !== "IN" && (
        <div className="op-grid">
          <label className="op-field">
            Declared currency
            <select
              value={d.currency}
              onChange={(e) => set("currency", e.target.value)}
            >
              {["INR", "USD", "EUR", "GBP", "AED", "SGD"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <Field
            label="Total declared value"
            value={d.declared_value}
            type="number"
            min={0.01}
            step="0.01"
            onChange={(v) => set("declared_value", v)}
          />
          <Field
            label="Contents description"
            value={d.description}
            maxLength={250}
            onChange={(v) => set("description", v)}
          />
          <label className="op-field">
            Purpose
            <select
              value={d.purpose}
              onChange={(e) => set("purpose", e.target.value)}
            >
              {["sale", "gift", "sample", "return"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          <label className="op-field">
            Incoterm
            <select
              value={d.incoterm}
              onChange={(e) => set("incoterm", e.target.value)}
            >
              {["DAP", "DDP", "EXW"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      <details>
        <summary>Appointment request (optional)</summary>
        <p>
          Requested local date/time only; carrier acceptance is not confirmed.
          Enter the destination's time zone.
        </p>
        <div className="op-grid">
          <Field
            label="Appointment date"
            value={d.appointment_date}
            type="date"
            required={false}
            onChange={(v) => set("appointment_date", v)}
          />
          <Field
            label="Appointment time"
            value={d.appointment_time}
            type="time"
            required={false}
            onChange={(v) => set("appointment_time", v)}
          />
          <Field
            label="IANA time zone"
            value={d.timezone}
            required={Boolean(d.appointment_date || d.appointment_time)}
            onChange={(v) => set("timezone", v)}
          />
        </div>
      </details>
    </>
  );
}
export const emptyAddress: Address = {
  name: "",
  phone: "",
  address: "",
  city: "",
  state: "",
  pincode: "",
};
export function DirectoryEditor({
  kind,
  customers,
  warehouses = [],
  editable,
  admin = false,
}: {
  kind: "customer" | "warehouse";
  customers: Customer[];
  warehouses?: Warehouse[];
  editable: boolean;
  admin?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const router = useRouter();
  const [selected, setSelected] = useState("");
  const [value, setValue] = useState<Address>(emptyAddress);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [customer, setCustomer] = useState(customers[0]?.id || "");
  const [active, setActive] = useState(true);
  const [revision, setRevision] = useState(1);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginName, setLoginName] = useState("");
  const [loginRole, setLoginRole] = useState<"operator" | "viewer">("operator");
  const [loginReason, setLoginReason] = useState("");
  const [issuedInvite, setIssuedInvite] = useState<
    (IssuedAccessCode & { email: string; name: string }) | null
  >(null);
  function choose(id: string) {
    if (id !== selected) {
      setLoginName("");
      setLoginEmail("");
      setLoginRole("operator");
      setLoginReason("");
    }
    setSelected(id);
    setMessage("");
    setIssuedInvite(null);
    if (kind === "customer") {
      const c = customers.find((c) => c.id === id);
      setValue(
        c
          ? {
              name: c.name,
              phone: c.phone,
              address: c.address,
              city: c.city,
              state: c.state,
              pincode: c.pincode,
            }
          : emptyAddress,
      );
      setEmail(c?.email || "");
      setActive(c?.active !== 0);
      setRevision(c?.revision || 1);
    } else {
      const w = warehouses.find((w) => w.id === id);
      setValue(
        w
          ? { ...emptyAddress, ...w.details, name: w.name, city: w.city }
          : emptyAddress,
      );
      setCode(w?.code || "");
      setCustomer(w?.customer_id || customers[0]?.id || "");
      setActive(w?.active !== 0);
      setRevision(w?.revision || 1);
    }
  }
  return (
    <div className="op-directory">
      <section className="card op-panel">
        <h2>{kind === "customer" ? "Customers" : "Pickup locations"}</h2>
        <p className="muted">
          {kind === "customer"
            ? "Businesses sending with Cloudhandz."
            : "Complete pickup addresses, grouped by customer."}
        </p>
        <div className="directory-list">
          {(kind === "customer" ? customers : warehouses).map((entry) => (
            <button
              type="button"
              className={
                selected === entry.id
                  ? "directory-entry selected"
                  : "directory-entry"
              }
              key={entry.id}
              disabled={busy}
              onClick={() => choose(entry.id)}
            >
              <strong>{"email" in entry ? customerLabel(entry) : entry.name}</strong>
              <span>
                {entry.city} · {entry.active ? "Active" : "Archived"}
              </span>
            </button>
          ))}
          {!(kind === "customer" ? customers : warehouses).length && (
            <p>No records yet. Add your first {kind}.</p>
          )}
        </div>
        {editable && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => choose("")}
            disabled={busy}
          >
            + New {kind}
          </button>
        )}
      </section>
      <section className="card op-panel">
        <h2>
          {selected ? "Edit" : "Add"}{" "}
          {kind === "customer" ? "customer" : "pickup location"}
        </h2>
        <p className="muted">Required fields are marked *. Country: India.</p>
        <form data-entry
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setFailed(false);
            setMessage("");
            try {
              await operation(kind, {
                ...value,
                email,
                code,
                customer_id: customer,
                id: selected || undefined,
                revision,
                active: active ? 1 : 0,
              });
              setMessage("Saved. Select the record to continue editing.");
              setSelected("");
              setValue(emptyAddress);
              setEmail("");
              setCode("");
              setActive(true);
              router.refresh();
            } catch (error) {
              setFailed(true);
              setMessage((error as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <fieldset disabled={!editable || busy} className="op-fieldset">
            {kind === "warehouse" && (
              <div className="op-grid">
                <label className="op-field">
                  Customer *
                  <select
                    value={customer}
                    onChange={(e) => setCustomer(e.target.value)}
                    required
                  >
                    <option value="">Choose customer</option>
                    {customerOptions(customers).map((c) => (
                      <option key={c.id} value={c.id}>{c.label}</option>
                    ))}
                  </select>
                </label>
                <Field
                  label="Warehouse code"
                  value={code}
                  onChange={setCode}
                  maxLength={30}
                />
              </div>
            )}
            <AddressFields value={value} onChange={setValue} />
            {kind === "customer" && (
              <Field
                label="Business email"
                value={email}
                onChange={setEmail}
                type="email"
                maxLength={160}
              />
            )}
            <label className="check-label">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              Active {kind} (uncheck to archive)
            </label>
            <p className="field-help">
              Archiving preserves history and prevents new orders. Archived
              customers cannot sign in.
            </p>
            <button className="button" disabled={busy}>
              {busy ? "Saving…" : "Save " + kind}
            </button>
          </fieldset>
        </form>
        <OperationNotice message={message} tone={failed ? "error" : "success"} />
        {!editable && <p>Read-only access.</p>}
        {kind === "customer" && admin && selected && (
          <form
            className="login-provision"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setFailed(false);
              setIssuedInvite(null);
              setMessage("");
              try {
                const res = await postAccess<IssuedAccessCode>({
                  action: "invite",
                  customer_id: selected,
                  email: loginEmail.trim(),
                  name: loginName.trim(),
                  role: loginRole,
                  reason: loginReason.trim(),
                });
                setIssuedInvite({
                  ...res,
                  email: loginEmail.trim().toLowerCase(),
                  name: loginName.trim(),
                });
                setLoginName("");
                setLoginEmail("");
                setLoginReason("");
                setMessage(
                  "Customer invitation created. Hand the one-time setup code to the user privately (no email was sent).",
                );
                router.refresh();
              } catch (error) {
                setFailed(true);
                setMessage((error as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <h3>Invite customer user</h3>
            <p>
              Creates a pending customer-scoped account with a one-time
              setup code (no direct passwords; no email sent). Customer admins
              are not permitted.
            </p>
            <Field
              label="User name"
              value={loginName}
              disabled={busy}
              onChange={setLoginName}
              maxLength={80}
            />
            <Field
              label="Login email"
              value={loginEmail}
              disabled={busy}
              onChange={setLoginEmail}
              type="email"
              maxLength={160}
            />
            <label className="op-field">
              <span>Role *</span>
              <select
                value={loginRole}
                disabled={busy}
                onChange={(e) =>
                  setLoginRole(e.target.value as "operator" | "viewer")
                }
              >
                <option value="operator">Customer operator (read & write own)</option>
                <option value="viewer">Customer viewer (read only own)</option>
              </select>
            </label>
            <Field
              label="Business reason (audit history)"
              value={loginReason}
              disabled={busy}
              onChange={setLoginReason}
              maxLength={200}
            />
            <button className="button button-secondary" disabled={busy}>
              {busy ? "Creating invite…" : "Create invite & code"}
            </button>
            {issuedInvite && (
              <div className="local-delivery-box" role="status">
                <span className="delivery-pill">
                  ONE-TIME CODE · NOT SENT
                </span>
                <strong>
                  One-time setup code for {issuedInvite.name} (
                  {issuedInvite.email})
                </strong>
                <p className="muted">
                  delivery: <code>{issuedInvite.delivery}</code> · sent:{" "}
                  <code>{String(issuedInvite.sent)}</code> · expires in 30
                  minutes. Redeem at{" "}
                  <Link href="/setup" className="text-link">
                    /setup
                  </Link>
                  .
                </p>
                <code className="local-code-value">{issuedInvite.code}</code>
                <button
                  type="button"
                  className="text-link"
                  onClick={() => setIssuedInvite(null)}
                >
                  Clear code from screen
                </button>
              </div>
            )}
          </form>
        )}
      </section>
    </div>
  );
}
const emptyItem: Item = { name: "", sku: "", hsn: "", quantity: 1, price: "" };
const emptyParcel: Parcel = { weight: "", length: "", width: "", height: "" };
function emptyInvoice(currency = "INR"): OrderInvoice {
  return {
    invoice_number: "",
    invoice_date: businessDate(),
    amount: "",
    currency,
    ewaybill_no: "",
    ewaybill_date: "",
    reference_note: "",
  };
}

export function OrderEditor({
  customers,
  warehouses,
  addresses = [],
  packageProfiles = [],
  skuMappings = [],
  order,
  clone = false,
}: {
  customers: Customer[];
  warehouses: Warehouse[];
  addresses?: SavedAddress[];
  packageProfiles?: PackageProfile[];
  skuMappings?: SkuMapping[];
  order?: Order;
  clone?: boolean;
}) {
  const router = useRouter(),
    existing = order?.details as OrderData | undefined;
  const creating = !order || clone;
  const [value, setValue] = useState<OrderData>(() => {
    if (existing?.items) {
      const initialInvoices: OrderInvoice[] =
        existing.invoices && existing.invoices.length > 0
          ? existing.invoices.map((inv) => ({
              ...inv,
              ewaybill_no: clone ? "" : inv.ewaybill_no || "",
              ewaybill_date: clone ? "" : inv.ewaybill_date || "",
            }))
          : [
              {
                invoice_number: existing.invoice_number || "",
                invoice_date: existing.invoice_date || businessDate(),
                amount: order ? (order.amount_paise / 100).toFixed(2) : "",
                currency: "INR",
                ewaybill_no: clone ? "" : existing.ewaybill_no || "",
                ewaybill_date: clone ? "" : existing.ewaybill_date || "",
              },
            ];
      return {
        ...existing,
        reference: clone ? "" : existing.reference,
        parcel_reference: clone ? "" : order?.parcel_reference || "",
        external_awb: clone ? "" : existing.external_awb,
        ewaybill_no: clone ? "" : existing.ewaybill_no,
        ewaybill_date: clone ? "" : existing.ewaybill_date,
        invoices: initialInvoices,
      };
    }
    return {
      reference: clone ? "" : order?.reference || "",
      parcel_reference: "",
      store_name: "",
      shipment_type: "parcel",
      ewaybill_no: "",
      ewaybill_date: "",
      external_awb: "",
      customer_id: customers.find((c) => c.active)?.id || "",
      warehouse_id: "",
      payment_mode: "prepaid",
      recipient: emptyAddress,
      items: [{ ...emptyItem }],
      packages: [{ ...emptyParcel }],
      invoices: [emptyInvoice("INR")],
      invoice_number: "",
      invoice_date: businessDate(),
      carrier: "No preference",
      notes: "",
    };
  });
  const [tagsText, setTagsText] = useState(() =>
    (existing?.tags || []).join(", "),
  );
  const [useSellerOverride, setUseSellerOverride] = useState(() =>
    Boolean(existing?.seller_override),
  );
  const [skuNotices, setSkuNotices] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false),
    [generating, setGenerating] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState("");
  const draft = useDraftWarning(JSON.stringify([value, tagsText, useSellerOverride]));
  const genSeq = useRef(0);
  const updateValue = (updater: (old: OrderData) => OrderData) => {
    setConfirmed(false);
    setValue(updater);
  };
  const set = (key: keyof OrderData, v: unknown) =>
    updateValue((old) => ({ ...old, [key]: v }));

  // Exact integer-paise rollup for items & invoices.
  const totalPaise = value.items.reduce((sum, it) => {
    const unit = Math.round(Number(it.price || 0) * 100);
    return sum + (Number.isFinite(unit) ? unit * Number(it.quantity || 0) : 0);
  }, 0);
  const total = totalPaise / 100;
  const totalQty = value.items.reduce((n, i) => n + Number(i.quantity || 0), 0);
  const invoicesList =
    value.invoices && value.invoices.length > 0
      ? value.invoices
      : [
          {
            invoice_number: value.invoice_number,
            invoice_date: value.invoice_date,
            amount: totalPaise > 0 ? (totalPaise / 100).toFixed(2) : "",
            currency: "INR",
            ewaybill_no: value.ewaybill_no || "",
            ewaybill_date: value.ewaybill_date || "",
          },
        ];
  const invoiceTotalsByCurrency = invoicesList.reduce<Record<string, number>>(
    (acc, inv) => {
      const cur = (inv.currency || "INR").toUpperCase();
      const vPaise = inv.amount
        ? Math.round(Number(inv.amount) * 100)
        : invoicesList.length === 1 && cur === "INR"
          ? totalPaise
          : 0;
      acc[cur] = (acc[cur] || 0) + (Number.isFinite(vPaise) ? vPaise : 0);
      return acc;
    },
    {},
  );
  const invoiceCurrencyKeys = Object.keys(invoiceTotalsByCurrency);
  const formattedInvoiceTotals = invoiceCurrencyKeys
    .map((cur) => {
      const amount = invoiceTotalsByCurrency[cur] / 100;
      return cur === "INR"
        ? amount.toLocaleString("en-IN", { style: "currency", currency: "INR" })
        : `${cur} ${amount.toFixed(2)}`;
    })
    .join(" + ");
  const weights = packageWeights(value.packages);
  const totalWeight = weights.actualKg;

  const selectedCustomer = customers.find((c) => c.id === value.customer_id);
  const selectedWarehouse = warehouses.find((w) => w.id === value.warehouse_id);
  const customerAddresses = addresses.filter(
    (a) => a.active && a.customer_id === value.customer_id,
  );
  const deliveryAddresses = customerAddresses.filter(
    (a) => a.role === "delivery",
  );
  const rtoAddresses = customerAddresses.filter((a) =>
    ["rto", "return", "pickup"].includes(a.role),
  );
  const sellerAddresses = customerAddresses.filter((a) => a.role === "seller");
  const customerPackages = packageProfiles.filter(
    (p) => p.active && p.customer_id === value.customer_id,
  );
  const customerSkus = skuMappings.filter(
    (s) => s.active && s.customer_id === value.customer_id,
  );
  const selectedRto = rtoAddresses.find((a) => a.id === value.rto_address_id);

  const isInternational = Boolean(
    value.shipping && value.shipping.country && value.shipping.country !== "IN",
  );
  const { address, city, state, pincode } = value.recipient;
  const addressParts = [
    address,
    city,
    state,
    pincode,
    isInternational ? value.shipping?.country : "IN",
  ];

  function applySkuDefaults(index: number, rawSku: string) {
    const clean = rawSku.trim().toLowerCase();
    const match = customerSkus.find((s) => s.sku.toLowerCase() === clean);
    if (!match) {
      setSkuNotices((prev) => ({
        ...prev,
        [index]: clean ? "No active SKU mapping found for this customer." : "",
      }));
      return;
    }
    const item = value.items[index];
    const hsnConflict = Boolean(
      item.hsn.trim() && match.hsn && item.hsn.trim() !== match.hsn,
    );
    updateValue((old) => ({
      ...old,
      items: old.items.map((it, i) =>
        i !== index
          ? it
          : {
              ...it,
              name: it.name.trim() ? it.name : match.product_name,
              hsn: it.hsn.trim() ? it.hsn : match.hsn,
              weight:
                it.weight ||
                (match.default_weight_kg ? String(match.default_weight_kg) : ""),
              length:
                it.length || (match.length_cm ? String(match.length_cm) : ""),
              width:
                it.width || (match.width_cm ? String(match.width_cm) : ""),
              height:
                it.height || (match.height_cm ? String(match.height_cm) : ""),
              description: it.description || match.description || "",
            },
      ),
    }));
    setSkuNotices((prev) => ({
      ...prev,
      [index]: hsnConflict
        ? `Conflict: manual HSN ${item.hsn.trim()} kept (saved SKU mapping has ${match.hsn}).`
        : `Applied defaults from SKU "${match.sku}" (HSN ${match.hsn || "—"}).`,
    }));
  }

  return (
    <form
      className="order-editor" data-entry
      onSubmit={async (e) => {
        e.preventDefault();
        if (generating) return;
        if (!confirmed) {
          setError(
            "Review the final address, package, and payment summary below and tick the confirmation box before saving.",
          );
          return;
        }
        setBusy(true);
        setError("");
        try {
          if (invoicesList.some((inv) => !inv.amount.trim() && (invoicesList.length > 1 || inv.currency !== "INR")))
            throw new Error("Enter each invoice value in its stated currency.");
          const normalizedInvoices = invoicesList.map((inv) => ({
            ...inv,
            amount:
              inv.amount && inv.amount.trim()
                ? inv.amount.trim()
                : (totalPaise / 100).toFixed(2),
            currency: inv.currency || "INR",
          }));
          const parsedTags = tagsText
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);
          const payload: Record<string, unknown> = {
            ...value,
            auto_reference: creating && !value.reference.trim(),
            invoices: normalizedInvoices,
            invoice_number: normalizedInvoices[0].invoice_number,
            invoice_date: normalizedInvoices[0].invoice_date,
            ewaybill_no: normalizedInvoices[0].ewaybill_no || "",
            ewaybill_date: normalizedInvoices[0].ewaybill_date || "",
            seller_override: useSellerOverride ? value.seller_override : undefined,
            tags: parsedTags,
            revision: order?.revision,
          };
          const result = await operation<{ id: string }>(
            "order",
            payload,
            clone ? undefined : order?.id,
          );
          draft.markSaved();
          router.push(`/orders/${result.id}?saved=1`);
          router.refresh();
        } catch (error) {
          setError((error as Error).message);
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy} className="op-fieldset">
        <section className="card op-panel">
          <h2>1. Customer & pickup</h2>
          <p className="muted">
            Press Enter to move to the next field. Use Tab to leave a multi-line field.
          </p>
          <div className="op-grid">
            <label className="op-field">
              Order reference {creating ? "(auto-generated if blank)" : "*"}
              <input
                value={value.reference}
                required={!creating}
                disabled={busy || generating}
                maxLength={60}
                onChange={(e) => {
                  genSeq.current++;
                  set("reference", e.target.value);
                }}
              />
            </label>
            <label className="op-field">
              Parcel reference (auto-generated if blank)
              <input
                value={value.parcel_reference || ""}
                disabled={busy || generating}
                maxLength={60}
                onChange={(e) => {
                  genSeq.current++;
                  set("parcel_reference", e.target.value);
                }}
              />
            </label>
            <label className="op-field">
              Customer *
              <select
                required
                value={value.customer_id}
                onChange={(e) => {
                  genSeq.current++;
                  setGenerating(false);
                  setSkuNotices({});
                  updateValue((old) => ({
                    ...old,
                    customer_id: e.target.value,
                    warehouse_id: "",
                    delivery_address_id: "",
                    rto_address_id: "",
                    rto_address: undefined,
                    packages: old.packages.map((p) => {
                      const { package_id: _pid, tare_kg: _tare, ...rest } = p;
                      return rest;
                    }),
                  }));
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
                required
                value={value.warehouse_id}
                onChange={(e) => set("warehouse_id", e.target.value)}
              >
                <option value="">Choose pickup location</option>
                {warehouses
                  .filter(
                    (w) => w.active && w.customer_id === value.customer_id,
                  )
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} · {w.code}
                    </option>
                  ))}
              </select>
            </label>
            <label className="op-field">
              Payment *
              <select
                value={value.payment_mode}
                onChange={(e) => set("payment_mode", e.target.value)}
              >
                <option value="prepaid">Prepaid</option>
                <option value="cod">Cash on delivery</option>
              </select>
            </label>
            <label className="op-field">
              Shipment type
              <select
                value={value.shipment_type || "parcel"}
                onChange={(e) => set("shipment_type", e.target.value)}
              >
                <option value="parcel">Parcel</option>
                <option value="document">Document</option>
              </select>
            </label>
            <Field
              label="Store / channel name"
              value={value.store_name || ""}
              onChange={(v) => set("store_name", v)}
              maxLength={80}
              required={false}
            />
            <Field
              label="Order tags (comma separated, optional)"
              value={tagsText}
              onChange={(v) => {
                setConfirmed(false);
                setTagsText(v);
              }}
              maxLength={160}
              required={false}
            />
            <label className="op-field">
              Shipment mode
              <select
                value={value.shipment_mode || ""}
                onChange={(e) => set("shipment_mode", e.target.value || undefined)}
              >
                <option value="">Choose shipment mode</option>
                {shipmentModes.map((mode) => <option key={mode}>{mode}</option>)}
              </select>
            </label>
            {value.payment_mode === "cod" && (
              <Field
                label="COD collection amount (INR, optional override)"
                value={value.cod_amount || ""}
                type="number"
                min={0.01}
                step="0.01"
                onChange={(v) => set("cod_amount", v)}
                required={false}
              />
            )}
          </div>
          <details className="filter-panel" open={useSellerOverride}>
            <summary
              onClick={(e) => {
                e.preventDefault();
                setConfirmed(false);
                setUseSellerOverride((open) => {
                  const next = !open;
                  if (next && !value.seller_override) {
                    set("seller_override", { ...emptyAddress });
                  }
                  return next;
                });
              }}
            >
              Seller address override (optional — defaults to selected pickup)
            </summary>
            {useSellerOverride && (
              <div className="drawer-section-stack">
                {sellerAddresses.length > 0 && (
                  <label className="op-field">
                    Choose saved seller address
                    <select
                      value=""
                      onChange={(e) => {
                        const found = sellerAddresses.find(
                          (a) => a.id === e.target.value,
                        );
                        if (!found) return;
                        set("seller_override", {
                          name: found.contact_name,
                          company: found.company_name,
                          phone: found.phone,
                          email: found.email,
                          tax_id: found.tax_id,
                          address: [found.line1, found.line2, found.line3]
                            .filter(Boolean)
                            .join(", "),
                          city: found.city,
                          state: found.state,
                          pincode: found.pincode,
                        });
                      }}
                    >
                      <option value="">Select saved seller address…</option>
                      {sellerAddresses.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label} · {a.city} ({a.pincode})
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <AddressFields
                  value={value.seller_override || emptyAddress}
                  onChange={(a) => set("seller_override", a)}
                />
              </div>
            )}
          </details>
          <div className="op-actions">
            {(!order || clone) && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || generating || !value.customer_id}
                onClick={async () => {
                  const seq = ++genSeq.current;
                  const targetCustomer = value.customer_id;
                  const snapRef = value.reference;
                  const snapParcel = value.parcel_reference || "";
                  setGenerating(true);
                  setError("");
                  try {
                    const generated = await operation<{
                      reference: string;
                      parcel_reference: string;
                    }>("order_numbers", { customer_id: targetCustomer });
                    if (seq !== genSeq.current) return;
                    updateValue((old) => {
                      if (
                        old.customer_id !== targetCustomer ||
                        old.reference !== snapRef ||
                        (old.parcel_reference || "") !== snapParcel
                      ) {
                        return old;
                      }
                      return {
                        ...old,
                        reference: generated.reference,
                        parcel_reference: generated.parcel_reference,
                      };
                    });
                  } catch (e) {
                    if (seq === genSeq.current) setError((e as Error).message);
                  } finally {
                    if (seq === genSeq.current) setGenerating(false);
                  }
                }}
              >
                {generating
                  ? "Generating…"
                  : "Auto-generate unique Order & Parcel Ref"}
              </button>
            )}
            <Link className="text-link" href="/warehouses">
              Manage pickup locations →
            </Link>
          </div>
        </section>
        <section className="card op-panel">
          <h2>2. Deliver to & RTO address</h2>
          {deliveryAddresses.length > 0 && (
            <label className="op-field">
              Fill from saved delivery address
              <select
                value={value.delivery_address_id || ""}
                onChange={(e) => {
                  const id = e.target.value;
                  const found = deliveryAddresses.find((a) => a.id === id);
                  if (!found) {
                    set("delivery_address_id", "");
                    return;
                  }
                  updateValue((old) => ({
                    ...old,
                    delivery_address_id: found.id,
                    recipient: {
                      name: found.contact_name,
                      company: found.company_name || undefined,
                      email: found.email || undefined,
                      tax_id: found.tax_id || undefined,
                      phone: found.phone,
                      address: [found.line1, found.line2, found.line3]
                        .filter(Boolean)
                        .join(", "),
                      city: found.city,
                      state: found.state,
                      pincode: found.pincode,
                    },
                    shipping: {
                      country: found.country || "IN",
                      currency:
                        (found.country || "IN") === "IN"
                          ? "INR"
                          : old.shipping?.currency && old.shipping.currency !== "INR"
                            ? old.shipping.currency
                            : "USD",
                      declared_value: old.shipping?.declared_value || "0",
                      purpose: old.shipping?.purpose || "sale",
                      incoterm: old.shipping?.incoterm || "DAP",
                      description: old.shipping?.description || "",
                      appointment_date: old.shipping?.appointment_date || "",
                      appointment_time: old.shipping?.appointment_time || "",
                      timezone: old.shipping?.timezone || "Asia/Kolkata",
                    },
                  }));
                }}
              >
                <option value="">Manual entry (no saved delivery selected)</option>
                {deliveryAddresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label} · {a.contact_name} · {a.city} ({a.pincode})
                  </option>
                ))}
              </select>
            </label>
          )}
          <ShippingFields
            value={value.shipping}
            onChange={shipping => updateValue(old => ({
              ...old, shipping,
              recipient: (old.shipping?.country ?? "IN") === shipping.country ? old.recipient :
                {...old.recipient, state: "", city: "", pincode: "", phone: ""},
            }))}
          />
          <AddressFields
            international={Boolean(
              value.shipping && value.shipping.country !== "IN",
            )}
            value={value.recipient}
            onChange={(v) => set("recipient", v)}
          />
          <div className="op-grid">
            <Field
              label="Recipient company"
              value={value.recipient.company || ""}
              onChange={(v) =>
                set("recipient", { ...value.recipient, company: v })
              }
              maxLength={120}
              required={false}
            />
            <Field
              label="Recipient email"
              value={value.recipient.email || ""}
              onChange={(v) =>
                set("recipient", { ...value.recipient, email: v })
              }
              type="email"
              maxLength={160}
              required={false}
            />
            <label className="op-field">
              Alternative RTO address (optional — defaults to pickup)
              <select
                value={value.rto_address_id || ""}
                onChange={(e) =>
                  updateValue((old) => ({
                    ...old,
                    rto_address_id: e.target.value || undefined,
                    rto_address: undefined,
                  }))
                }
              >
                <option value="">Use pickup warehouse as RTO</option>
                {rtoAddresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label} ({a.role.toUpperCase()}) · {a.city} ({a.pincode})
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>
        <section className="card op-panel">
          <h2>3. Products & multiple invoices</h2>
          {customerSkus.length > 0 && (
            <datalist id="customer-sku-list">
              {customerSkus.map((s) => (
                <option
                  key={s.id}
                  value={s.sku}
                  label={`${s.product_name}${s.hsn ? ` · HSN ${s.hsn}` : ""}`}
                />
              ))}
            </datalist>
          )}
          {value.items.map((item, index) => {
            const linePaise =
              Math.round(Number(item.price || 0) * 100) *
              Number(item.quantity || 0);
            return (
              <fieldset key={index} className="line-item">
                <legend>
                  Item {index + 1} · Line total:{" "}
                  {Number.isFinite(linePaise)
                    ? (linePaise / 100).toLocaleString("en-IN", {
                        style: "currency",
                        currency: "INR",
                      })
                    : "—"}
                </legend>
                <div className="op-grid three">
                  {(
                    [
                      ["name", "Product name"],
                      ["sku", "SKU"],
                      ["hsn", "HSN / HS code"],
                      ["quantity", "Quantity"],
                      ["price", "Unit price (INR)"],
                    ] as const
                  ).map(([key, label]) => (
                    <Field
                      key={key}
                      label={label}
                      value={item[key]}
                      type={
                        key === "quantity" || key === "price"
                          ? "number"
                          : "text"
                      }
                      min={
                        key === "quantity" ? 1 : key === "price" ? 0 : undefined
                      }
                      step={
                        key === "price"
                          ? "0.01"
                          : key === "quantity"
                            ? "1"
                            : undefined
                      }
                      list={key === "sku" ? "customer-sku-list" : undefined}
                      required={!["sku", "hsn"].includes(key)}
                      onChange={(v) =>
                        set(
                          "items",
                          value.items.map((it, i) =>
                            i === index
                              ? {
                                  ...it,
                                  [key]: key === "quantity" ? Number(v) : v,
                                }
                              : it,
                          ),
                        )
                      }
                    />
                  ))}
                  {customerSkus.length > 0 && (
                    <div className="op-field">
                      <span>SKU–HSN lookup</span>
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={!item.sku.trim()}
                        onClick={() => applySkuDefaults(index, item.sku)}
                      >
                        Fill from SKU master
                      </button>
                    </div>
                  )}
                </div>
                {skuNotices[index] && (
                  <p className="field-help" role="status">
                    {skuNotices[index]}
                  </p>
                )}
                <details>
                  <summary>
                    Item weight, dimensions & description (optional — separate
                    from box dimensions)
                  </summary>
                  <div className="op-grid four">
                    {(
                      [
                        ["weight", "Item weight (kg)"],
                        ["length", "Item length (cm)"],
                        ["width", "Item width (cm)"],
                        ["height", "Item height (cm)"],
                      ] as const
                    ).map(([key, label]) => (
                      <Field
                        key={key}
                        label={label}
                        value={item[key] || ""}
                        type="number"
                        step="0.001"
                        min={0.001}
                        required={false}
                        onChange={(v) =>
                          set(
                            "items",
                            value.items.map((it, i) =>
                              i === index ? { ...it, [key]: v } : it,
                            ),
                          )
                        }
                      />
                    ))}
                  </div>
                  <Field
                    label="Product description"
                    value={item.description || ""}
                    maxLength={250}
                    required={false}
                    onChange={(v) =>
                      set(
                        "items",
                        value.items.map((it, i) =>
                          i === index ? { ...it, description: v } : it,
                        ),
                      )
                    }
                  />
                </details>
                {value.items.length > 1 && (
                  <button
                    type="button"
                    className="text-link"
                    onClick={() =>
                      set(
                        "items",
                        value.items.filter((_, i) => i !== index),
                      )
                    }
                  >
                    Remove item {index + 1}
                  </button>
                )}
              </fieldset>
            );
          })}
          <button
            type="button"
            className="button button-secondary"
            disabled={value.items.length >= 100}
            onClick={() => set("items", [...value.items, { ...emptyItem }])}
          >
            + Add product
          </button>

          <h3>Volumetric weight by box</h3>
          <p>
            Enter one weight per box, or leave it blank to use length × width × height
            in cm ÷ 5,000. Add boxes and enter dimensions in Packages below.
            Charges use the highest of gross, calculated and entered weight for each box.
          </p>
          <div className="op-grid three">
            {value.packages.map((box, index) => {
              const calculated = packageWeights([{ ...box, volumetric_kg: undefined }]).volumetricKg;
              return (
                <Field
                  key={index}
                  label={`Box ${index + 1}${box.box_no ? " (" + box.box_no + ")" : ""} · Volumetric weight (kg)`}
                  type="number"
                  min={0.001}
                  max={25000}
                  step="0.001"
                  required={false}
                  placeholder={calculated ? `Auto · ${calculated.toFixed(3)} kg` : "Auto from dimensions"}
                  value={box.volumetric_kg ?? ""}
                  onChange={(kg) => set("packages", value.packages.map((p, i) =>
                    i === index ? { ...p, volumetric_kg: kg || undefined } : p,
                  ))}
                />
              );
            })}
          </div>

          <h3>Invoices & e-waybills ({invoicesList.length})</h3>
          {invoicesList.map((inv, idx) => (
            <fieldset key={idx} className="line-item">
              <legend>Invoice {idx + 1}</legend>
              <div className="op-grid three">
                <Field
                  label="Invoice number"
                  value={inv.invoice_number}
                  maxLength={60}
                  onChange={(v) =>
                    set(
                      "invoices",
                      invoicesList.map((row, i) =>
                        i === idx ? { ...row, invoice_number: v } : row,
                      ),
                    )
                  }
                />
                <Field
                  label="Invoice date"
                  value={inv.invoice_date}
                  type="date"
                  onChange={(v) =>
                    set(
                      "invoices",
                      invoicesList.map((row, i) =>
                        i === idx ? { ...row, invoice_date: v } : row,
                      ),
                    )
                  }
                />
                <Field
                  label={`Invoice value (${inv.currency || "INR"})`}
                  value={inv.amount}
                  type="number"
                  min={0}
                  step="0.01"
                  required={invoicesList.length > 1 || inv.currency !== "INR"}
                  onChange={(v) =>
                    set(
                      "invoices",
                      invoicesList.map((row, i) =>
                        i === idx
                          ? { ...row, amount: v, amount_paise: undefined }
                          : row,
                      ),
                    )
                  }
                />
                <label className="op-field">
                  Currency
                  <select
                    value={inv.currency || "INR"}
                    onChange={(e) =>
                      set(
                        "invoices",
                        invoicesList.map((row, i) =>
                          i === idx ? { ...row, currency: e.target.value, amount: "", amount_paise: undefined } : row,
                        ),
                      )
                    }
                  >
                    {declaredCurrencies.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <Field
                  label="E-Waybill number"
                  value={inv.ewaybill_no || ""}
                  maxLength={40}
                  required={false}
                  onChange={(v) =>
                    set(
                      "invoices",
                      invoicesList.map((row, i) =>
                        i === idx ? { ...row, ewaybill_no: v } : row,
                      ),
                    )
                  }
                />
                <Field
                  label="E-Waybill date"
                  value={inv.ewaybill_date || ""}
                  type="date"
                  required={false}
                  onChange={(v) =>
                    set(
                      "invoices",
                      invoicesList.map((row, i) =>
                        i === idx ? { ...row, ewaybill_date: v } : row,
                      ),
                    )
                  }
                />
              </div>
              {invoicesList.length > 1 && (
                <button
                  type="button"
                  className="text-link"
                  onClick={() =>
                    set(
                      "invoices",
                      invoicesList.filter((_, i) => i !== idx),
                    )
                  }
                >
                  Remove invoice {idx + 1}
                </button>
              )}
            </fieldset>
          ))}
          <button
            type="button"
            className="button button-secondary"
            disabled={invoicesList.length >= 20}
            onClick={() =>
              set("invoices", [
                ...invoicesList,
                emptyInvoice(invoicesList[0]?.currency || "INR"),
              ])
            }
          >
            + Add invoice
          </button>

          <p className="order-total">
            Products total ({totalQty} qty):{" "}
            {Number.isFinite(total)
              ? total.toLocaleString("en-IN", {
                  style: "currency",
                  currency: "INR",
                })
              : "—"}{" "}
            · Invoices sum: {formattedInvoiceTotals || "—"}
            {invoiceCurrencyKeys.length > 1 && (
              <span className="export-error">
                {" "}
                (Mixed invoice currencies — use one currency per order)
              </span>
            )}
          </p>
          <p className="field-help">
            Enter final unit prices inclusive of any tax. Saved invoice records
            are operational summaries, not legally issued tax invoices.
          </p>
        </section>
        <section className="card op-panel">
          <h2>4. Packages & carrier preference</h2>
          {value.packages.map((p, index) => (
            <fieldset key={index} className="line-item">
              <legend>Package {index + 1}</legend>
              {customerPackages.length > 0 && (
                <label className="op-field">
                  Apply saved package profile (populates L×W×H and tare)
                  <select
                    value={p.package_id || ""}
                    onChange={(e) => {
                      const pkgId = e.target.value;
                      const found = customerPackages.find((x) => x.id === pkgId);
                      set(
                        "packages",
                        value.packages.map((row, i) =>
                          i !== index
                            ? row
                            : found
                              ? {
                                  ...row,
                                  package_id: found.id,
                                  box_type: found.name,
                                  length: String(found.length_cm),
                                  width: String(found.width_cm),
                                  height: String(found.height_cm),
                                  tare_kg:
                                    found.tare_kg > 0
                                      ? String(found.tare_kg)
                                      : undefined,
                                  weight_basis: "gross",
                                }
                              : { ...row, package_id: undefined },
                        ),
                      );
                    }}
                  >
                    <option value="">Custom dimensions</option>
                    {customerPackages.map((cp) => (
                      <option key={cp.id} value={cp.id}>
                        {cp.name}
                        {cp.code ? ` (${cp.code})` : ""} · {cp.length_cm}×
                        {cp.width_cm}×{cp.height_cm} cm · Tare {cp.tare_kg} kg
                        (Max {cp.max_kg} kg)
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="op-grid four">
                {(
                  [
                    ["weight", "Gross weight (kg)"],
                    ["length", "Length (cm)"],
                    ["width", "Width (cm)"],
                    ["height", "Height (cm)"],
                  ] as const
                ).map(([key, label]) => (
                  <Field
                    key={key}
                    label={label}
                    value={p[key]}
                    type="number"
                    step="0.001"
                    min={0.001}
                    max={key === "weight" ? 1000 : 500}
                    onChange={(v) =>
                      set(
                        "packages",
                        value.packages.map((row, i) =>
                          i === index ? { ...row, [key]: v } : row,
                        ),
                      )
                    }
                  />
                ))}
              </div>
              <div className="op-grid three">
                <Field
                  label="Box number"
                  value={p.box_no || ""}
                  onChange={(v) =>
                    set(
                      "packages",
                      value.packages.map((item, i) =>
                        i === index ? { ...item, box_no: v } : item,
                      ),
                    )
                  }
                  maxLength={40}
                  required={false}
                />
                <Field
                  label="Box type"
                  value={p.box_type || ""}
                  onChange={(v) =>
                    set(
                      "packages",
                      value.packages.map((item, i) =>
                        i === index ? { ...item, box_type: v } : item,
                      ),
                    )
                  }
                  maxLength={40}
                  required={false}
                />
                <Field
                  label="Tare weight included in gross (kg, optional)"
                  value={p.tare_kg || ""}
                  type="number"
                  step="0.001"
                  min={0}
                  required={false}
                  onChange={(v) =>
                    set(
                      "packages",
                      value.packages.map((item, i) =>
                        i === index ? { ...item, tare_kg: v } : item,
                      ),
                    )
                  }
                />
              </div>
              {value.packages.length > 1 && (
                <button
                  type="button"
                  className="text-link"
                  onClick={() =>
                    set(
                      "packages",
                      value.packages.filter((_, i) => i !== index),
                    )
                  }
                >
                  Remove package {index + 1}
                </button>
              )}
            </fieldset>
          ))}
          <button
            type="button"
            className="button button-secondary"
            disabled={value.packages.length >= 20}
            onClick={() =>
              set("packages", [...value.packages, { ...emptyParcel }])
            }
          >
            + Add package
          </button>
          <p className="field-help">
            Weight summary — Actual gross:{" "}
            <strong>{weights.actualKg.toFixed(3)} kg</strong> · Volumetric
            (÷5000): <strong>{weights.volumetricKg.toFixed(3)} kg</strong> ·
            Chargeable (0.5 kg slab):{" "}
            <strong>{weights.chargeableKg.toFixed(1)} kg</strong>. Tare is
            tracked separately and never double-counted.
          </p>
          <div className="op-grid">
            <label className="op-field">
              Preferred carrier
              <select
                value={value.carrier}
                onChange={(e) => set("carrier", e.target.value)}
              >
                {carriers.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <Field
              label="Pre-assigned tracking no / AWB (optional)"
              value={value.external_awb || ""}
              onChange={(v) => set("external_awb", v)}
              maxLength={60}
              required={false}
            />
          </div>
          <p className="notice">
            Preference only. Services are available from Create
            shipment; live services remain disconnected.
          </p>
          <Field
            label="Notes"
            value={value.notes}
            onChange={(v) => set("notes", v)}
            maxLength={500}
            required={false}
          />
        </section>
        <section className="card op-panel" aria-label="Final order summary">
          <h2>5. Final address, package & payment summary</h2>
          <p className="muted">
            Verify these details before saving. Editing any field above resets
            confirmation automatically.
          </p>
          <dl className="manual-review-grid">
            <div>
              <dt>Order & Parcel Ref</dt>
              <dd>
                {value.reference.trim() || (creating ? "Auto-generated on save" : "Required")} ·{" "}
                {value.parcel_reference?.trim() || "Auto-generated on save"}
              </dd>
            </div>
            <div>
              <dt>Customer, Pickup & RTO</dt>
              <dd>
                {selectedCustomer ? selectedCustomer.name : "Not selected"} ·{" "}
                {selectedWarehouse
                  ? `${selectedWarehouse.name} (${selectedWarehouse.code})`
                  : "Not selected"}
                <br />
                RTO:{" "}
                {selectedRto
                  ? `${selectedRto.label} (${selectedRto.city} ${selectedRto.pincode})`
                  : "Same as pickup location"}
              </dd>
            </div>
            <div>
              <dt>Recipient & Delivery Address</dt>
              <dd>
                {value.recipient.name.trim() || "Recipient not entered"}
                {value.recipient.phone.trim()
                  ? ` (${value.recipient.phone.trim()})`
                  : ""}
                <br />
                {addressParts.every((part) => part?.trim())
                  ? addressParts.join(", ")
                  : "Address incomplete"}
              </dd>
            </div>
            <div>
              <dt>Packages & Weight</dt>
              <dd>
                {value.packages.length} package
                {value.packages.length === 1 ? "" : "s"} · Actual{" "}
                {totalWeight > 0 ? `${totalWeight.toFixed(3)} kg` : "pending"} ·
                Vol {weights.volumetricKg.toFixed(3)} kg · Chargeable{" "}
                {weights.chargeableKg.toFixed(1)} kg · {value.carrier}
                {value.shipment_mode && ` · ${value.shipment_mode}`}
                {value.packages.map((box, index) => (
                  <div key={index}>
                    Box {box.box_no || index + 1} · {box.weight || "—"} kg ·{" "}
                    {box.length || "—"} × {box.width || "—"} ×{" "}
                    {box.height || "—"} cm · Volumetric {packageWeights([box]).volumetricKg.toFixed(3)} kg
                  </div>
                ))}
              </dd>
            </div>
            <div>
              <dt>Payment & Value</dt>
              <dd>
                {value.payment_mode === "cod"
                  ? `Cash on delivery (COD${value.cod_amount ? ` · Collect ₹${value.cod_amount}` : ""})`
                  : "Prepaid"}{" "}
                · {value.items.length} line{value.items.length === 1 ? "" : "s"}{" "}
                ({Number.isFinite(totalQty) ? totalQty : 0} qty) ·{" "}
                {Number.isFinite(total)
                  ? total.toLocaleString("en-IN", {
                      style: "currency",
                      currency: "INR",
                    })
                  : "—"}
                {isInternational && value.shipping?.declared_value
                  ? ` · Declared ${value.shipping.currency || "USD"} ${value.shipping.declared_value}`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>Invoices & E-Waybills ({invoicesList.length})</dt>
              <dd>
                {invoicesList.map((inv, idx) => (
                  <div key={idx}>
                    {inv.invoice_number.trim() || "Not entered"} (
                    {inv.invoice_date || "—"}) ·{" "}
                    {inv.currency || "INR"}{" "}
                    {inv.amount || (totalPaise / 100).toFixed(2)}
                    {inv.ewaybill_no?.trim()
                      ? ` · EWB ${inv.ewaybill_no.trim()}`
                      : ""}
                  </div>
                ))}
              </dd>
            </div>
          </dl>
          <label className="partial-confirm-box">
            <input
              type="checkbox"
              id="order-confirm" checked={confirmed}
              disabled={busy || generating}
              onChange={(e) => {
                setConfirmed(e.target.checked);
                if (e.target.checked) setError("");
              }}
            />
            <span>
              I confirm the recipient address, package measurements, and payment
              summary above are accurate.
            </span>
          </label>
        </section>
      </fieldset>
      <OperationNotice message={error} tone="error" />
      <div className="op-actions order-save-bar">
        {draft.dirty && !busy && <small className="muted">Unsaved changes</small>}
        {!confirmed && <a className="text-link" href="#order-confirm">Review and confirm</a>}
        <Link href="/orders" className="button button-secondary">
          Back to orders
        </Link>
        <button className="button" disabled={busy || generating || !confirmed}>
          {busy
            ? "Saving…"
            : generating
              ? "Generating references…"
              : clone
                ? "Create cloned order"
                : order
                  ? "Save order"
                  : "Create order"}
        </button>
      </div>
    </form>
  );
}
