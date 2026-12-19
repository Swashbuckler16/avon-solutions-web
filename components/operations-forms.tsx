"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type {
  Address,
  Customer,
  Warehouse,
  OrderData,
  Order,
  Item,
  Parcel,
  ShippingDetails,
} from "@/lib/orders";
import { carriers, businessDate, customerLabel } from "@/lib/order-format";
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
      {(
        [
          ["name", "Contact name"],
          ["phone", "Phone"],
          ["address", "Street address"],
          ["city", "City"],
          ["state", "State"],
          ["pincode", "PIN code"],
        ] as const
      ).map(([key, label]) => (
        <Field
          key={key}
          label={key === "pincode" && international ? "Postal code" : label}
          value={value[key]}
          onChange={(s) => onChange({ ...value, [key]: s })}
          maxLength={
            key === "address"
              ? 250
              : key === "phone"
                ? 16
                : key === "pincode"
                  ? international
                    ? 16
                    : 6
                  : 80
          }
        />
      ))}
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
      <Field
        label="Destination country (two-letter code)"
        value={d.country}
        maxLength={2}
        onChange={(v) => set("country", v.toUpperCase())}
      />
      <p className="field-help">
        IN = India, US = United States, GB = United Kingdom. International
        entries are preparation records, not customs filings. Order accounting
        remains INR.
      </p>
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
            ? "Businesses sending with Avon."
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
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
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
                    {customers
                      .filter((c) => c.active)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {customerLabel(c)}
                        </option>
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
        <p role="status" className="op-message">
          {message}
        </p>
        {!editable && <p>Read-only access.</p>}
        {kind === "customer" && admin && selected && (
          <form
            className="login-provision"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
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
                  "Customer invitation created. Hand the one-time local setup code to the user privately (no email was sent).",
                );
                router.refresh();
              } catch (error) {
                setMessage((error as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <h3>Invite customer user</h3>
            <p>
              Creates a pending customer-scoped account with a one-time local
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
              {busy ? "Creating invite…" : "Create invite & local code"}
            </button>
            {issuedInvite && (
              <div className="local-delivery-box" role="status">
                <span className="delivery-pill">
                  LOCAL TEST DELIVERY · NOT SENT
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
export function OrderEditor({
  customers,
  warehouses,
  order,
  clone = false,
}: {
  customers: Customer[];
  warehouses: Warehouse[];
  order?: Order;
  clone?: boolean;
}) {
  const router = useRouter(),
    existing = order?.details as OrderData | undefined;
  const [value, setValue] = useState<OrderData>(() =>
    existing?.items
      ? {
          ...existing,
          reference: clone ? "" : existing.reference,
          parcel_reference: clone ? "" : order?.parcel_reference || "",
          external_awb: clone ? "" : existing.external_awb,
          ewaybill_no: clone ? "" : existing.ewaybill_no,
          ewaybill_date: clone ? "" : existing.ewaybill_date,
        }
      : {
          reference: "",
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
          invoice_number: "",
          invoice_date: businessDate(),
          carrier: "No preference",
          notes: "",
        },
  );
  const [busy, setBusy] = useState(false),
    [generating, setGenerating] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState("");
  const genSeq = useRef(0);
  const updateValue = (updater: (old: OrderData) => OrderData) => {
    setConfirmed(false);
    setValue(updater);
  };
  const set = (key: keyof OrderData, v: unknown) =>
    updateValue((old) => ({ ...old, [key]: v }));
  const total = value.items.reduce(
    (n, i) => n + Number(i.price || 0) * Number(i.quantity),
    0,
  );
  const totalQty = value.items.reduce((n, i) => n + Number(i.quantity || 0), 0);
  const totalWeight = value.packages.reduce(
    (n, p) => n + Number(p.weight || 0),
    0,
  );
  const selectedCustomer = customers.find((c) => c.id === value.customer_id);
  const selectedWarehouse = warehouses.find((w) => w.id === value.warehouse_id);
  const isInternational = Boolean(
    value.shipping && value.shipping.country && value.shipping.country !== "IN",
  );
  const { address, city, state, pincode } = value.recipient;
  const addressParts = [address, city, state, pincode, isInternational ? value.shipping?.country : "IN"];
  return (
    <form
      className="order-editor"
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
          const result = await operation<{ id: string }>(
            "order",
            { ...value, revision: order?.revision },
            clone ? undefined : order?.id,
          );
          router.push(`/orders/${result.id}`);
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
            Avon coordinates the shipment. Your selected carrier will handle
            delivery.
          </p>
          <div className="op-grid">
            <label className="op-field">
              Order reference *
              <input
                value={value.reference}
                required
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
                  updateValue((old) => ({
                    ...old,
                    customer_id: e.target.value,
                    warehouse_id: "",
                  }));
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
          </div>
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
          <h2>2. Deliver to</h2>
          <ShippingFields
            value={value.shipping}
            onChange={(v) => set("shipping", v)}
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
          </div>
        </section>
        <section className="card op-panel">
          <h2>3. Products & invoice</h2>
          {value.items.map((item, index) => (
            <fieldset key={index} className="line-item">
              <legend>Item {index + 1}</legend>
              <div className="op-grid three">
                {(
                  [
                    ["name", "Product name"],
                    ["sku", "SKU"],
                    ["hsn", "HSN"],
                    ["quantity", "Quantity"],
                    ["price", "Unit price (INR)"],
                  ] as const
                ).map(([key, label]) => (
                  <Field
                    key={key}
                    label={label}
                    value={item[key]}
                    type={
                      key === "quantity" || key === "price" ? "number" : "text"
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
              </div>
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
          ))}
          <button
            type="button"
            className="button button-secondary"
            disabled={value.items.length >= 100}
            onClick={() => set("items", [...value.items, { ...emptyItem }])}
          >
            + Add product
          </button>
          <div className="op-grid">
            <Field
              label="Invoice number"
              value={value.invoice_number}
              onChange={(v) => set("invoice_number", v)}
            />
            <Field
              label="Invoice date"
              value={value.invoice_date}
              onChange={(v) => set("invoice_date", v)}
              type="date"
            />
            <Field
              label="E-Waybill number"
              value={value.ewaybill_no || ""}
              onChange={(v) => set("ewaybill_no", v)}
              maxLength={40}
              required={false}
            />
            <Field
              label="E-Waybill date"
              value={value.ewaybill_date || ""}
              onChange={(v) => set("ewaybill_date", v)}
              type="date"
              required={false}
            />
          </div>
          <p className="order-total">
            Order total:{" "}
            {Number.isFinite(total)
              ? total.toLocaleString("en-IN", {
                  style: "currency",
                  currency: "INR",
                })
              : "—"}
          </p>
          <p className="field-help">
            Enter final unit prices inclusive of any tax. This stores your
            invoice reference; it does not issue a tax invoice.
          </p>
        </section>
        <section className="card op-panel">
          <h2>4. Packages & carrier preference</h2>
          {value.packages.map((p, index) => (
            <fieldset key={index} className="line-item">
              <legend>Package {index + 1}</legend>
              <div className="op-grid four">
                {(
                  [
                    ["weight", "Weight (kg)"],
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
                        value.packages.map((p, i) =>
                          i === index ? { ...p, [key]: v } : p,
                        ),
                      )
                    }
                  />
                ))}
              </div>
              <div className="op-grid">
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
            Preference only. Simulated services are available from Create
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
                {value.reference.trim() || "Not entered"} ·{" "}
                {value.parcel_reference?.trim() || "Auto-generated on save"}
              </dd>
            </div>
            <div>
              <dt>Customer & Pickup</dt>
              <dd>
                {selectedCustomer ? selectedCustomer.name : "Not selected"} ·{" "}
                {selectedWarehouse
                  ? `${selectedWarehouse.name} (${selectedWarehouse.code})`
                  : "Not selected"}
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
                {value.packages.length === 1 ? "" : "s"} ·{" "}
                {Number.isFinite(totalWeight) && totalWeight > 0
                  ? `${totalWeight.toFixed(3).replace(/\.?0+$/, "")} kg total`
                  : "Weight pending"}{" "}
                · {value.carrier}
                {value.packages.map((box, index) => (
                  <div key={index}>
                    Box {box.box_no || index + 1} · {box.weight || "—"} kg ·{" "}
                    {box.length || "—"} × {box.width || "—"} × {box.height || "—"} cm
                  </div>
                ))}
              </dd>
            </div>
            <div>
              <dt>Payment & Value</dt>
              <dd>
                {value.payment_mode === "cod" ? "Cash on delivery (COD)" : "Prepaid"}{" "}
                · {value.items.length} line{value.items.length === 1 ? "" : "s"} (
                {Number.isFinite(totalQty) ? totalQty : 0} qty) ·{" "}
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
              <dt>Invoice & E-Waybill</dt>
              <dd>
                {value.invoice_number.trim() || "Not entered"} (
                {value.invoice_date || "—"})
                {value.ewaybill_no?.trim()
                  ? ` · EWB ${value.ewaybill_no.trim()}`
                  : ""}
              </dd>
            </div>
          </dl>
          <label className="partial-confirm-box">
            <input
              type="checkbox"
              checked={confirmed}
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
      {error && (
        <p role="alert" className="alert alert-error">
          {error}
        </p>
      )}
      <div className="op-actions">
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
