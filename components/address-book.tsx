"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { SavedAddress } from "@/lib/catalogs";
import type { Customer } from "@/lib/orders";
import {
  ADDRESS_ROLES,
  customerLabel,
  type AddressRole,
} from "@/lib/order-format";
import { operation } from "./operations-forms";
import { Badge } from "./ui";

const ROLE_LABELS: Record<AddressRole, string> = {
  pickup: "Pickup",
  seller: "Seller",
  delivery: "Delivery",
  return: "Return",
  rto: "RTO",
};

type FormState = {
  id: string;
  revision: number;
  customer_id: string;
  label: string;
  role: AddressRole;
  is_default: boolean;
  contact_name: string;
  company_name: string;
  line1: string;
  line2: string;
  line3: string;
  address_type: "business" | "residential";
  country: string;
  state: string;
  city: string;
  pincode: string;
  phone: string;
  email: string;
  tax_id: string;
  active: boolean;
};

function blankForm(customerId: string): FormState {
  return {
    id: "",
    revision: 1,
    customer_id: customerId,
    label: "",
    role: "delivery",
    is_default: false,
    contact_name: "",
    company_name: "",
    line1: "",
    line2: "",
    line3: "",
    address_type: "business",
    country: "IN",
    state: "",
    city: "",
    pincode: "",
    phone: "",
    email: "",
    tax_id: "",
    active: true,
  };
}

export function AddressBookManager({
  addresses,
  customers,
  editable,
}: {
  addresses: SavedAddress[];
  customers: Customer[];
  editable: boolean;
}) {
  const router = useRouter();
  const activeCustomers = customers.filter((c) => c.active);
  const [roleFilter, setRoleFilter] = useState<string>("");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<FormState>(() =>
    blankForm(activeCustomers[0]?.id || ""),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const filtered = addresses.filter((a) => {
    if (roleFilter && a.role !== roleFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        a.label.toLowerCase().includes(q) ||
        a.contact_name.toLowerCase().includes(q) ||
        a.company_name.toLowerCase().includes(q) ||
        a.city.toLowerCase().includes(q) ||
        a.pincode.toLowerCase().includes(q)
      );
    }
    return true;
  });

  function selectEntry(entry: SavedAddress) {
    setError("");
    setMessage("");
    setForm({
      id: entry.id,
      revision: entry.revision,
      customer_id: entry.customer_id,
      label: entry.label,
      role: entry.role,
      is_default: entry.is_default === 1,
      contact_name: entry.contact_name,
      company_name: entry.company_name,
      line1: entry.line1,
      line2: entry.line2,
      line3: entry.line3,
      address_type: entry.address_type,
      country: entry.country,
      state: entry.state,
      city: entry.city,
      pincode: entry.pincode,
      phone: entry.phone,
      email: entry.email,
      tax_id: entry.tax_id,
      active: entry.active === 1,
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await operation<{ message: string; address: SavedAddress }>(
        "address_save",
        {
          ...form,
          id: form.id || undefined,
          is_default: form.is_default ? 1 : 0,
          active: form.active ? 1 : 0,
        },
      );
      setMessage(res.message);
      if (form.id && res.address) {
        const a = res.address;
        setForm({
          id: a.id,
          revision: a.revision,
          customer_id: a.customer_id,
          label: a.label,
          role: a.role,
          is_default: a.is_default === 1,
          contact_name: a.contact_name,
          company_name: a.company_name,
          line1: a.line1,
          line2: a.line2,
          line3: a.line3,
          address_type: a.address_type,
          country: a.country,
          state: a.state,
          city: a.city,
          pincode: a.pincode,
          phone: a.phone,
          email: a.email,
          tax_id: a.tax_id,
          active: a.active === 1,
        });
      } else {
        setForm(blankForm(form.customer_id));
      }
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card op-panel phase2-section" aria-label="Customer address book">
      <div className="trips-header">
        <div>
          <h2>Customer address book (Seller, Delivery, Return & RTO roles)</h2>
          <p className="muted">
            Save reusable customer-owned addresses with role defaults. Editing
            or deactivating an address never modifies historical orders or
            shipment snapshots.
          </p>
        </div>
        {editable && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              setForm(blankForm(activeCustomers[0]?.id || ""));
              setError("");
              setMessage("");
            }}
          >
            + New saved address
          </button>
        )}
      </div>

      <div className="order-filters">
        <label>
          Search saved addresses
          <input
            value={search}
            placeholder="Label, contact, company, city or PIN"
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          Role
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="">All roles</option>
            {ADDRESS_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="op-directory">
        <div className="directory-list">
          {filtered.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`directory-entry ${form.id === entry.id ? "selected" : ""}`}
              onClick={() => selectEntry(entry)}
            >
              <strong>
                {entry.label}{" "}
                <span className="pill-subtle">{ROLE_LABELS[entry.role]}</span>
                {entry.is_default === 1 && (
                  <span className="pill-link">Default</span>
                )}
              </strong>
              <span>
                {entry.contact_name}
                {entry.company_name ? ` · ${entry.company_name}` : ""} ·{" "}
                {entry.city}, {entry.state} {entry.pincode} ({entry.country})
              </span>
              <small className="muted">
                {entry.customer_name ? `${entry.customer_name} · ` : ""}
                {entry.active ? "Active" : "Inactive"}
                {entry.tax_id ? ` · Tax ID: ${entry.tax_id}` : ""}
              </small>
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="muted">
              No saved addresses match. Add delivery, seller, return, or RTO
              addresses to reuse them during order and shipment creation.
            </p>
          )}
        </div>

        {editable && (
          <form className="card op-panel" onSubmit={handleSubmit}>
            <h3>{form.id ? `Edit "${form.label}"` : "Add saved address"}</h3>
            <div className="op-grid">
              <label className="op-field">
                Customer *
                <select
                  required
                  disabled={Boolean(form.id)}
                  value={form.customer_id}
                  onChange={(e) =>
                    setForm({ ...form, customer_id: e.target.value })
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
                Role *
                <select
                  value={form.role}
                  onChange={(e) =>
                    setForm({ ...form, role: e.target.value as AddressRole })
                  }
                >
                  {ADDRESS_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="op-field">
                Label *
                <input
                  required
                  maxLength={80}
                  placeholder="e.g. Central RTO Hub"
                  value={form.label}
                  onChange={(e) => setForm({ ...form, label: e.target.value })}
                />
              </label>
              <label className="op-field">
                Contact name *
                <input
                  required
                  maxLength={80}
                  value={form.contact_name}
                  onChange={(e) =>
                    setForm({ ...form, contact_name: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                Company name
                <input
                  maxLength={120}
                  value={form.company_name}
                  onChange={(e) =>
                    setForm({ ...form, company_name: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                Address type
                <select
                  value={form.address_type}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      address_type: e.target.value as "business" | "residential",
                    })
                  }
                >
                  <option value="business">Business</option>
                  <option value="residential">Residential</option>
                </select>
              </label>
              <label className="op-field">
                Address line 1 *
                <input
                  required
                  maxLength={160}
                  value={form.line1}
                  onChange={(e) => setForm({ ...form, line1: e.target.value })}
                />
              </label>
              <label className="op-field">
                Address line 2
                <input
                  maxLength={120}
                  value={form.line2}
                  onChange={(e) => setForm({ ...form, line2: e.target.value })}
                />
              </label>
              <label className="op-field">
                Address line 3
                <input
                  maxLength={120}
                  value={form.line3}
                  onChange={(e) => setForm({ ...form, line3: e.target.value })}
                />
              </label>
              <label className="op-field">
                Country (ISO-2) *
                <input
                  required
                  maxLength={2}
                  value={form.country}
                  onChange={(e) =>
                    setForm({ ...form, country: e.target.value.toUpperCase() })
                  }
                />
              </label>
              <label className="op-field">
                City *
                <input
                  required
                  maxLength={80}
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                />
              </label>
              <label className="op-field">
                State *
                <input
                  required
                  maxLength={80}
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                />
              </label>
              <label className="op-field">
                {form.country === "IN" ? "PIN code *" : "Postal code *"}
                <input
                  required
                  maxLength={form.country === "IN" ? 6 : 16}
                  value={form.pincode}
                  onChange={(e) =>
                    setForm({ ...form, pincode: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                Phone *
                <input
                  required
                  maxLength={16}
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </label>
              <label className="op-field">
                Email
                <input
                  type="email"
                  maxLength={160}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </label>
              <label className="op-field">
                Tax ID / GSTIN (optional)
                <input
                  maxLength={40}
                  placeholder="Optional"
                  value={form.tax_id}
                  onChange={(e) =>
                    setForm({ ...form, tax_id: e.target.value.toUpperCase() })
                  }
                />
              </label>
            </div>
            <div className="op-actions">
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={form.is_default}
                  onChange={(e) =>
                    setForm({ ...form, is_default: e.target.checked })
                  }
                />
                Default {ROLE_LABELS[form.role]} address for this customer
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) =>
                    setForm({ ...form, active: e.target.checked })
                  }
                />
                Active (deactivated addresses cannot be used in new bookings)
              </label>
            </div>
            <div className="op-actions form-save-bar">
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
                {busy
                  ? "Saving…"
                  : form.id
                    ? "Update saved address"
                    : "Save address"}
              </button>
              {form.id && <Badge status={form.active ? "new" : "cancelled"} />}
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
