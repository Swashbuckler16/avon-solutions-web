"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Truck,
  AlertCircle,
} from "lucide-react";
import {
  CARRIER_CATALOG,
  DEFAULT_LABEL_SETTINGS,
  DEFAULT_POC_DETAILS,
  carrierSpec,
  type CarrierEnvironment,
  type CarrierIntegrationView,
  type CarrierSlug,
  type LabelSettings,
  type PocDetails,
} from "@/lib/carrier-catalog";
import { operation } from "./operations-forms";

const STEPS = [
  { id: 1, label: "Account Configuration" },
  { id: 2, label: "Credentials" },
  { id: 3, label: "Label Settings" },
  { id: 4, label: "POC" },
  { id: 5, label: "Terms & Conditions" },
] as const;

type CustomerOption = { id: string; label: string };

type ReadinessResult = {
  id: string;
  carrier: string;
  environment: string;
  ready_for_adapter: boolean;
  scope: string;
  enabled: boolean;
  key_mismatch?: boolean;
  mode: string;
  checks: { label: string; ok: boolean; detail: string }[];
  message: string;
};

type WizardDraft = {
  id?: string;
  revision?: number;
  carrier_slug: CarrierSlug;
  alias_name: string;
  environment: CarrierEnvironment;
  vendor_id: string;
  customer_id: string;
  services: string[];
  credentials: Record<string, string>;
  existingMeta: Record<string, string | boolean>;
  clear_secrets: string[];
  label_settings: LabelSettings;
  poc_details: PocDetails;
  terms_accepted: boolean;
};

function newDraft(slug: CarrierSlug = "bluedart"): WizardDraft {
  const spec = carrierSpec(slug) || CARRIER_CATALOG[0];
  const credentials: Record<string, string> = {};
  for (const field of spec.fields) {
    if (!field.secret && field.options?.length) {
      credentials[field.key] = field.options[0].value;
    } else {
      credentials[field.key] = "";
    }
  }
  return {
    carrier_slug: spec.slug,
    alias_name: "",
    environment: "production",
    vendor_id: "",
    customer_id: "",
    services: spec.services.map((s) => s.code),
    credentials,
    existingMeta: {},
    clear_secrets: [],
    label_settings: { ...DEFAULT_LABEL_SETTINGS },
    poc_details: { ...DEFAULT_POC_DETAILS },
    terms_accepted: false,
  };
}

function draftFromItem(item: CarrierIntegrationView): WizardDraft {
  const spec = carrierSpec(item.carrier_slug) || CARRIER_CATALOG[0];
  const credentials: Record<string, string> = {};
  for (const field of spec.fields) {
    if (field.secret) {
      credentials[field.key] = "";
    } else {
      credentials[field.key] = String(
        item.credentials_meta[field.key] ?? field.options?.[0]?.value ?? "",
      );
    }
  }
  return {
    id: item.id,
    revision: item.revision,
    carrier_slug: item.carrier_slug,
    alias_name: item.alias_name,
    environment: item.environment,
    vendor_id: item.vendor_id,
    customer_id: item.customer_id || "",
    services: [...item.services],
    credentials,
    existingMeta: { ...item.credentials_meta },
    clear_secrets: [],
    label_settings: { ...DEFAULT_LABEL_SETTINGS, ...item.label_settings },
    poc_details: { ...DEFAULT_POC_DETAILS, ...item.poc_details },
    terms_accepted: item.terms_accepted,
  };
}

export function CarrierIntegrations({
  items,
  customers,
  canAdmin,
}: {
  items: CarrierIntegrationView[];
  customers: CustomerOption[];
  canAdmin: boolean;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<"active" | "inactive" | "all">("active");
  const [wizard, setWizard] = useState<WizardDraft | null>(null);
  const [step, setStep] = useState<number>(1);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState("");
  const [readiness, setReadiness] = useState<ReadinessResult | null>(null);
  const lock = useRef(false);

  const activeItems = items.filter((i) => i.active);
  const inactiveItems = items.filter((i) => !i.active);
  const visible =
    filter === "active"
      ? activeItems
      : filter === "inactive"
        ? inactiveItems
        : items;

  function openNewWizard(slug: CarrierSlug = "bluedart") {
    setWizard(newDraft(slug));
    setStep(1);
    setRevealed({});
    setStatusError("");
    setStatusMessage("");
  }

  function openEditWizard(item: CarrierIntegrationView) {
    setWizard(draftFromItem(item));
    setStep(1);
    setRevealed({});
    setStatusError("");
    setStatusMessage("");
  }

  async function handleToggle(item: CarrierIntegrationView) {
    if (!canAdmin || lock.current) return;
    lock.current = true;
    setBusyId(item.id);
    setStatusError("");
    setStatusMessage("");
    try {
      const res = await operation<{ message: string }>("carrier_toggle", {
        id: item.id,
        revision: item.revision,
        active: !item.active,
      });
      setStatusMessage(res.message);
      router.refresh();
    } catch (error) {
      setStatusError((error as Error).message);
    } finally {
      setBusyId("");
      lock.current = false;
    }
  }

  async function handleCheck(item: CarrierIntegrationView) {
    if (!canAdmin || lock.current) return;
    lock.current = true;
    setBusyId(item.id);
    setStatusError("");
    setStatusMessage("");
    try {
      const res = await operation<ReadinessResult>("carrier_check", {
        id: item.id,
      });
      setReadiness(res);
    } catch (error) {
      setStatusError((error as Error).message);
    } finally {
      setBusyId("");
      lock.current = false;
    }
  }

  async function handleDelete(item: CarrierIntegrationView) {
    if (!canAdmin || lock.current) return;
    if (
      !window.confirm(
        `Remove carrier configuration "${item.alias_name}"? Encrypted credentials for this account will be deleted.`,
      )
    )
      return;
    lock.current = true;
    setBusyId(item.id);
    setStatusError("");
    setStatusMessage("");
    try {
      const res = await operation<{ message: string }>("carrier_delete", {
        id: item.id,
        revision: item.revision,
      });
      if (readiness?.id === item.id) setReadiness(null);
      setStatusMessage(res.message);
      router.refresh();
    } catch (error) {
      setStatusError((error as Error).message);
    } finally {
      setBusyId("");
      lock.current = false;
    }
  }

  async function handleSave(activate: boolean) {
    if (!wizard || !canAdmin || lock.current) return;
    setStatusError("");
    setStatusMessage("");
    if (wizard.alias_name.trim().length < 2) {
      setStep(1);
      setStatusError("Enter an Alias name (at least 2 characters) in Step 1.");
      return;
    }
    if (!wizard.services.length) {
      setStep(1);
      setStatusError("Select at least one carrier service in Step 1.");
      return;
    }
    if (activate && !wizard.terms_accepted) {
      setStep(5);
      setStatusError(
        "Accept the Terms & Conditions in Step 5 to activate this service.",
      );
      return;
    }
    lock.current = true;
    setSaving(true);
    try {
      const res = await operation<{ id: string; message: string }>(
        "carrier_save",
        {
          id: wizard.id,
          revision: wizard.revision,
          carrier_slug: wizard.carrier_slug,
          alias_name: wizard.alias_name.trim(),
          environment: wizard.environment,
          vendor_id: wizard.vendor_id.trim(),
          customer_id: wizard.customer_id || undefined,
          services: wizard.services,
          credentials: wizard.credentials,
          clear_secrets: wizard.clear_secrets,
          label_settings: wizard.label_settings,
          poc_details: wizard.poc_details,
          terms_accepted: wizard.terms_accepted,
          active: activate,
        },
      );
      setWizard(null);
      setStatusMessage(res.message);
      setFilter(activate ? "active" : "inactive");
      router.refresh();
    } catch (error) {
      setStatusError((error as Error).message);
    } finally {
      setSaving(false);
      lock.current = false;
    }
  }

  if (wizard) {
    const spec = carrierSpec(wizard.carrier_slug) || CARRIER_CATALOG[0];
    const missingRequired = spec.fields.filter((f) => {
      if (!f.required) return false;
      if (f.secret) {
        const typed = Boolean(wizard.credentials[f.key]?.trim());
        const kept =
          Boolean(wizard.existingMeta[`has_${f.key}`]) &&
          !wizard.clear_secrets.includes(f.key);
        return !typed && !kept;
      }
      return !wizard.credentials[f.key]?.trim();
    });

    return (
      <section className="carrier-wizard-shell">
        <div className="carrier-wizard-banner">
          <div className="carrier-wizard-title">
            <button
              type="button"
              className="wizard-back-btn"
              aria-label="Back to Service Configuration"
              onClick={() => {
                setWizard(null);
                setStatusError("");
              }}
            >
              <ArrowLeft size={16} />
            </button>
            <div>
              <h2>Carrier Setup</h2>
              <p className="muted">
                Configure your carrier integration step by step.
              </p>
            </div>
          </div>
          <div className="carrier-provider-badge" aria-label={spec.name}>
            <Truck size={18} />
            <span>{spec.shortLabel}</span>
          </div>
        </div>

        <div className="card carrier-wizard-card">
          <ol className="carrier-stepper" aria-label="Carrier setup steps">
            {STEPS.map((s) => {
              const isCurrent = step === s.id;
              const isComplete = step > s.id;
              return (
                <li
                  key={s.id}
                  className={`carrier-step ${isCurrent ? "is-current" : ""} ${isComplete ? "is-complete" : ""}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setStep(s.id);
                      setStatusError("");
                    }}
                  >
                    <span className="step-circle">
                      {isComplete ? <Check size={14} /> : s.id}
                    </span>
                    <span className="step-label">{s.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          {statusError && (
            <div className="alert alert-error" role="alert">
              <AlertCircle size={17} />
              <span>{statusError}</span>
            </div>
          )}

          <div className="carrier-step-panel">
            {step === 1 && (
              <>
                <div className="step-panel-header">
                  <h3>Account Configuration</h3>
                  <p className="muted">
                    Set up basic account details and select the account type
                    (environment) for the carrier integration.
                  </p>
                </div>

                <div className="carrier-form-grid">
                  <label className="op-field">
                    <span>Carrier Provider *</span>
                    <select
                      value={wizard.carrier_slug}
                      disabled={Boolean(wizard.id)}
                      onChange={(e) => {
                        const slug = e.target.value as CarrierSlug;
                        const nextSpec = carrierSpec(slug) || CARRIER_CATALOG[0];
                        const nextCreds: Record<string, string> = {};
                        for (const f of nextSpec.fields) {
                          nextCreds[f.key] =
                            !f.secret && f.options?.length
                              ? f.options[0].value
                              : "";
                        }
                        setWizard({
                          ...wizard,
                          carrier_slug: slug,
                          services: nextSpec.services.map((s) => s.code),
                          credentials: nextCreds,
                          existingMeta: {},
                          clear_secrets: [],
                        });
                      }}
                    >
                      {CARRIER_CATALOG.map((c) => (
                        <option key={c.slug} value={c.slug}>
                          {c.name} ({c.slug})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="op-field">
                    <span>Account Type *</span>
                    <select
                      value={wizard.environment}
                      onChange={(e) =>
                        setWizard({
                          ...wizard,
                          environment: e.target.value as CarrierEnvironment,
                        })
                      }
                    >
                      <option value="production">Production</option>
                      <option value="sandbox">Testing / Sandbox</option>
                    </select>
                  </label>

                  <label className="op-field">
                    <span>Alias name *</span>
                    <input
                      value={wizard.alias_name}
                      maxLength={80}
                      placeholder={
                        wizard.carrier_slug === "bluedart"
                          ? "e.g. BLUEDART-427173 or BOM405672 RP"
                          : `e.g. ${spec.shortLabel}-MAIN`
                      }
                      onChange={(e) =>
                        setWizard({ ...wizard, alias_name: e.target.value })
                      }
                    />
                  </label>

                  <label className="op-field">
                    <span>Vendor ID / Account Ref</span>
                    <input
                      value={wizard.vendor_id}
                      maxLength={40}
                      placeholder="e.g. 3532332635 (optional reference)"
                      onChange={(e) =>
                        setWizard({ ...wizard, vendor_id: e.target.value })
                      }
                    />
                  </label>

                  <label className="op-field">
                    <span>Account Scope</span>
                    <select
                      value={wizard.customer_id}
                      onChange={(e) =>
                        setWizard({ ...wizard, customer_id: e.target.value })
                      }
                    >
                      <option value="">Workspace (all customers)</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <fieldset className="carrier-services-picker">
                  <legend>Enabled Services *</legend>
                  <div className="service-checkbox-grid">
                    {spec.services.map((svc) => {
                      const checked = wizard.services.includes(svc.code);
                      return (
                        <label
                          key={svc.code}
                          className={`service-chip ${checked ? "is-selected" : ""}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...wizard.services, svc.code]
                                : wizard.services.filter((x) => x !== svc.code);
                              setWizard({ ...wizard, services: next });
                            }}
                          />
                          <span>{svc.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="carrier-instructions">
                  <div className="instructions-heading">
                    <Info size={16} />
                    <strong>Instructions</strong>
                  </div>
                  <ul>
                    <li>
                      Enter an alias name to easily identify the carrier account
                      during shipment booking and operations.
                    </li>
                    <li>
                      Select <strong>Production</strong> to connect a live
                      carrier account and process actual shipments once the live
                      adapter is enabled.
                    </li>
                    <li>
                      Select <strong>Testing / Sandbox</strong> to validate
                      configurations and workflows without creating live
                      shipments.
                    </li>
                    <li>
                      <strong>{spec.name} auth pattern:</strong> {spec.authMode}
                      .
                    </li>
                  </ul>
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <div className="step-panel-header">
                  <h3>{spec.name} API Credentials</h3>
                  <p className="muted">
                    Secret keys are encrypted at rest with AES-256-GCM before
                    saving to SQLite and are never displayed again in plaintext.
                  </p>
                </div>

                <div className="carrier-form-grid">
                  {spec.fields.map((field) => {
                    const hasSaved = Boolean(
                      wizard.existingMeta[`has_${field.key}`],
                    );
                    const hint = String(
                      wizard.existingMeta[`${field.key}_hint`] || "",
                    );
                    const markedCleared = wizard.clear_secrets.includes(
                      field.key,
                    );
                    const isShown = Boolean(revealed[field.key]);

                    return (
                      <div key={field.key} className="op-field">
                        <label htmlFor={`cred-${field.key}`}>
                          <span>
                            {field.label}
                            {field.required ? " *" : ""}
                          </span>
                        </label>
                        {field.options ? (
                          <select
                            id={`cred-${field.key}`}
                            value={
                              wizard.credentials[field.key] ||
                              field.options[0].value
                            }
                            onChange={(e) =>
                              setWizard({
                                ...wizard,
                                credentials: {
                                  ...wizard.credentials,
                                  [field.key]: e.target.value,
                                },
                              })
                            }
                          >
                            {field.options.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className="secret-input-wrap">
                            <input
                              id={`cred-${field.key}`}
                              type={
                                field.secret && !isShown ? "password" : "text"
                              }
                              autoComplete="off"
                              maxLength={field.maxLength || 200}
                              value={wizard.credentials[field.key] || ""}
                              placeholder={
                                field.secret && hasSaved && !markedCleared
                                  ? `Saved (${hint}) — leave blank to keep`
                                  : field.placeholder
                              }
                              onChange={(e) => {
                                const val = field.uppercase
                                  ? e.target.value.toUpperCase()
                                  : e.target.value;
                                setWizard({
                                  ...wizard,
                                  credentials: {
                                    ...wizard.credentials,
                                    [field.key]: val,
                                  },
                                  clear_secrets: wizard.clear_secrets.filter(
                                    (k) => k !== field.key,
                                  ),
                                });
                              }}
                            />
                            {field.secret && (
                              <button
                                type="button"
                                className="secret-eye-btn"
                                aria-label={
                                  isShown
                                    ? `Hide ${field.label}`
                                    : `Show ${field.label}`
                                }
                                onClick={() =>
                                  setRevealed((r) => ({
                                    ...r,
                                    [field.key]: !r[field.key],
                                  }))
                                }
                              >
                                {isShown ? (
                                  <EyeOff size={15} />
                                ) : (
                                  <Eye size={15} />
                                )}
                              </button>
                            )}
                          </div>
                        )}
                        {field.help && (
                          <small className="field-help">{field.help}</small>
                        )}
                        {field.secret && hasSaved && !markedCleared && (
                          <div className="saved-secret-meta">
                            <span>Stored: {hint}</span>
                            <button
                              type="button"
                              className="text-link-danger"
                              onClick={() =>
                                setWizard({
                                  ...wizard,
                                  credentials: {
                                    ...wizard.credentials,
                                    [field.key]: "",
                                  },
                                  clear_secrets: [
                                    ...wizard.clear_secrets,
                                    field.key,
                                  ],
                                })
                              }
                            >
                              Clear saved key
                            </button>
                          </div>
                        )}
                        {field.secret && markedCleared && (
                          <small className="field-help">
                            Will be cleared when saved unless you type a new
                            key.
                          </small>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="carrier-instructions">
                  <div className="instructions-heading">
                    <ShieldCheck size={16} />
                    <strong>Credential Security & Endpoint Info</strong>
                  </div>
                  <ul>
                    <li>
                      <strong>Selected environment endpoint:</strong>{" "}
                      {wizard.environment === "production"
                        ? spec.defaultEndpoints.production
                        : spec.defaultEndpoints.sandbox}
                    </li>
                    <li>
                      You can save partial credentials as a draft now and fill
                      in the remaining Blue Dart keys as soon as your account
                      manager sends them.
                    </li>
                    <li>
                      Secrets are encrypted locally (never committed to git).
                      Set <code>AVON_CREDENTIAL_KEY</code> in{" "}
                      <code>.env.local</code> before moving to a hosted server.
                    </li>
                  </ul>
                </div>
              </>
            )}

            {step === 3 && (
              <>
                <div className="step-panel-header">
                  <h3>Label Settings</h3>
                  <p className="muted">
                    Choose warehouse printer format and what details appear on
                    waybills generated for this carrier account.
                  </p>
                </div>

                <div className="carrier-form-grid">
                  <label className="op-field">
                    <span>Label Paper Size</span>
                    <select
                      value={wizard.label_settings.paper_size}
                      onChange={(e) =>
                        setWizard({
                          ...wizard,
                          label_settings: {
                            ...wizard.label_settings,
                            paper_size: e.target
                              .value as LabelSettings["paper_size"],
                          },
                        })
                      }
                    >
                      <option value="4x6">4 × 6 in (Standard Thermal)</option>
                      <option value="a4">A4 (Laser / Desk Printer)</option>
                      <option value="4x8">4 × 8 in (Extended Thermal)</option>
                    </select>
                  </label>

                  <label className="op-field">
                    <span>Output Format</span>
                    <select
                      value={wizard.label_settings.format}
                      onChange={(e) =>
                        setWizard({
                          ...wizard,
                          label_settings: {
                            ...wizard.label_settings,
                            format: e.target.value as LabelSettings["format"],
                          },
                        })
                      }
                    >
                      <option value="pdf">PDF (Recommended)</option>
                      <option value="zpl" disabled>
                        ZPL (Unavailable — thermal output not yet generated)
                      </option>
                      <option value="html">HTML Print View</option>
                    </select>
                    <small className="field-help">
                      ZPL thermal format is disabled until a carrier adapter
                      generates native ZPL output. If an older profile uses ZPL, choose PDF or HTML before saving.
                    </small>
                  </label>

                  <label className="op-field carrier-field-span">
                    <span>Custom Label Footer / RTO Instructions</span>
                    <input
                      value={wizard.label_settings.footer_note}
                      maxLength={160}
                      placeholder="e.g. If undelivered, return to Cloudhandz Mumbai Central Hub"
                      onChange={(e) =>
                        setWizard({
                          ...wizard,
                          label_settings: {
                            ...wizard.label_settings,
                            footer_note: e.target.value,
                          },
                        })
                      }
                    />
                  </label>
                </div>

                <fieldset className="carrier-services-picker">
                  <legend>Label Display Options</legend>
                  <div className="service-checkbox-grid">
                    {(
                      [
                        ["show_shipper_phone", "Show shipper phone on label"],
                        [
                          "show_parcel_ref",
                          "Show Order & Parcel Ref barcodes",
                        ],
                        ["show_sku_summary", "Show item / SKU summary"],
                        ["show_cod_box", "Highlight COD collection amount"],
                      ] as const
                    ).map(([key, label]) => (
                      <label
                        key={key}
                        className={`service-chip ${wizard.label_settings[key] ? "is-selected" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={wizard.label_settings[key]}
                          onChange={(e) =>
                            setWizard({
                              ...wizard,
                              label_settings: {
                                ...wizard.label_settings,
                                [key]: e.target.checked,
                              },
                            })
                          }
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </>
            )}

            {step === 4 && (
              <>
                <div className="step-panel-header">
                  <h3>POC (Point of Contact)</h3>
                  <p className="muted">
                    Store your carrier account manager or API integration
                    contact so operations can escalate pickup, hub, or key
                    issues quickly.
                  </p>
                </div>

                <div className="carrier-form-grid">
                  <label className="op-field">
                    <span>Account Manager / POC Name</span>
                    <input
                      value={wizard.poc_details.name}
                      maxLength={80}
                      placeholder="e.g. Rajesh Sharma (Blue Dart Key Account)"
                      onChange={(e) =>
                        setWizard({
                          ...wizard,
                          poc_details: {
                            ...wizard.poc_details,
                            name: e.target.value,
                          },
                        })
                      }
                    />
                  </label>

                  <label className="op-field">
                    <span>POC Email</span>
                    <input
                      type="email"
                      value={wizard.poc_details.email}
                      maxLength={160}
                      placeholder="account.manager@carrier.example"
                      onChange={(e) =>
                        setWizard({
                          ...wizard,
                          poc_details: {
                            ...wizard.poc_details,
                            email: e.target.value,
                          },
                        })
                      }
                    />
                  </label>

                  <label className="op-field">
                    <span>POC Phone</span>
                    <input
                      value={wizard.poc_details.phone}
                      maxLength={32}
                      placeholder="+91 98XXXXXXXX"
                      onChange={(e) =>
                        setWizard({
                          ...wizard,
                          poc_details: {
                            ...wizard.poc_details,
                            phone: e.target.value,
                          },
                        })
                      }
                    />
                  </label>

                  <label className="op-field carrier-field-span">
                    <span>Escalation / Hub Notes</span>
                    <textarea
                      rows={3}
                      maxLength={300}
                      value={wizard.poc_details.notes}
                      placeholder="Pickup cutoff times, local hub address, or IT support ticket alias"
                      onChange={(e) =>
                        setWizard({
                          ...wizard,
                          poc_details: {
                            ...wizard.poc_details,
                            notes: e.target.value,
                          },
                        })
                      }
                    />
                  </label>
                </div>
              </>
            )}

            {step === 5 && (
              <>
                <div className="step-panel-header">
                  <h3>Terms & Conditions</h3>
                  <p className="muted">
                    Review your carrier configuration before saving and
                    activating.
                  </p>
                </div>

                <dl className="carrier-review-grid">
                  <div>
                    <dt>Carrier</dt>
                    <dd>
                      {spec.name} (<code>{spec.slug}</code>)
                    </dd>
                  </div>
                  <div>
                    <dt>Alias name</dt>
                    <dd>{wizard.alias_name || "Not set yet"}</dd>
                  </div>
                  <div>
                    <dt>Environment</dt>
                    <dd>
                      {wizard.environment === "production"
                        ? "Production"
                        : "Testing / Sandbox"}
                    </dd>
                  </div>
                  <div>
                    <dt>Vendor ID</dt>
                    <dd>{wizard.vendor_id || "—"}</dd>
                  </div>
                  <div>
                    <dt>Services</dt>
                    <dd>{wizard.services.join(", ") || "None selected"}</dd>
                  </div>
                  <div>
                    <dt>Label Format</dt>
                    <dd>
                      {wizard.label_settings.paper_size.toUpperCase()} ·{" "}
                      {wizard.label_settings.format.toUpperCase()}
                    </dd>
                  </div>
                  <div>
                    <dt>Required Credentials</dt>
                    <dd>
                      {missingRequired.length === 0
                        ? "All required fields entered"
                        : `Missing: ${missingRequired.map((f) => f.label).join(", ")}`}
                    </dd>
                  </div>
                  <div>
                    <dt>POC</dt>
                    <dd>
                      {wizard.poc_details.name ||
                        wizard.poc_details.email ||
                        "Not entered"}
                    </dd>
                  </div>
                </dl>

                <div className="carrier-instructions">
                  <div className="instructions-heading">
                    <Info size={16} />
                    <strong>Live Carrier Connection Notice</strong>
                  </div>
                  <ul>
                    <li>
                      Cloudhandz encrypts secret fields in the local database. Live access is unverified.
                    </li>
                    <li>
                      Shipments remain in local simulation mode until the
                      official {spec.name} API adapter is connected and
                      authorized — no external courier charges are triggered by
                      saving this setup.
                    </li>
                  </ul>
                </div>

                <label className="terms-accept-box">
                  <input
                    type="checkbox"
                    checked={wizard.terms_accepted}
                    onChange={(e) =>
                      setWizard({ ...wizard, terms_accepted: e.target.checked })
                    }
                  />
                  <span>
                    I confirm these credentials belong to an authorized{" "}
                    {spec.name} account and accept the operational terms for{" "}
                    <strong>
                      {wizard.environment === "production"
                        ? "Production"
                        : "Sandbox"}
                    </strong>{" "}
                    carrier configuration.
                  </span>
                </label>
              </>
            )}
          </div>

          <div className="carrier-wizard-footer">
            <button
              type="button"
              className="button button-secondary"
              disabled={saving}
              onClick={() => {
                if (step === 1) {
                  setWizard(null);
                  setStatusError("");
                } else {
                  setStep(step - 1);
                  setStatusError("");
                }
              }}
            >
              {step === 1 ? "Cancel" : "Previous"}
            </button>
            <div className="wizard-footer-right">
              {step < 5 ? (
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    if (step === 1 && wizard.alias_name.trim().length < 2) {
                      setStatusError(
                        "Enter an Alias name (at least 2 characters) to continue.",
                      );
                      return;
                    }
                    if (step === 1 && !wizard.services.length) {
                      setStatusError(
                        "Select at least one carrier service to continue.",
                      );
                      return;
                    }
                    setStatusError("");
                    setStep(step + 1);
                  }}
                >
                  Next: {STEPS[step].label}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={saving}
                    onClick={() => handleSave(false)}
                  >
                    {saving ? "Saving…" : "Save as Draft"}
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={saving || !wizard.terms_accepted}
                    onClick={() => handleSave(true)}
                  >
                    {saving
                      ? "Saving…"
                      : wizard.id
                        ? "Update & Activate"
                        : "Save & Activate"}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="carrier-service-section">
      <div className="carrier-section-header">
        <div>
          <h2>Service Configuration</h2>
          <p className="muted">
            Add and manage carrier services such as Standard, Express, Economy,
            and Freight to support your shipping requirements.
          </p>
        </div>
        {canAdmin && (
          <button
            type="button"
            className="button"
            onClick={() => openNewWizard("bluedart")}
          >
            <Plus size={16} />
            Add Service
          </button>
        )}
      </div>

      {statusMessage && (
        <div className="alert alert-success" role="status">
          <CheckCircle2 size={17} />
          <span>{statusMessage}</span>
        </div>
      )}
      {statusError && (
        <div className="alert alert-error" role="alert">
          <AlertCircle size={17} />
          <span>{statusError}</span>
        </div>
      )}

      {readiness && (
        <div className="card readiness-panel">
          <div className="readiness-header">
            <div>
              <h3>
                {readiness.ready_for_adapter
                  ? "Local profile complete · disconnected"
                  : readiness.key_mismatch
                    ? "Encryption key required"
                    : "Configuration incomplete"}{" "}
                · {readiness.carrier} ({readiness.environment})
              </h3>
              <p>{readiness.scope} · {readiness.enabled ? "Enabled locally" : "Disabled"} · No carrier connection</p>
              <p className="muted" role={readiness.key_mismatch ? "alert" : undefined}>
                {readiness.message}
              </p>
            </div>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setReadiness(null)}
            >
              Dismiss
            </button>
          </div>
          <ul className="readiness-list">
            {readiness.checks.map((c) => (
              <li key={c.label} className={c.ok ? "ok" : "missing"}>
                {c.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                <strong>{c.label}:</strong> <span>{c.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="carrier-tabs" role="tablist" aria-label="Service status">
        <button
          type="button"
          role="tab"
          aria-selected={filter === "active"}
          className={`carrier-tab ${filter === "active" ? "is-active" : ""}`}
          onClick={() => setFilter("active")}
        >
          Enabled profiles <span className="tab-count">{activeItems.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === "inactive"}
          className={`carrier-tab ${filter === "inactive" ? "is-active" : ""}`}
          onClick={() => setFilter("inactive")}
        >
          Inactive <span className="tab-count">{inactiveItems.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === "all"}
          className={`carrier-tab ${filter === "all" ? "is-active" : ""}`}
          onClick={() => setFilter("all")}
        >
          All <span className="tab-count">{items.length}</span>
        </button>
      </div>

      {visible.length === 0 ? (
        <div className="card carrier-empty">
          <Truck size={28} />
          <h3>
            {items.length === 0
              ? "No carrier accounts configured yet"
              : `No ${filter} carrier services`}
          </h3>
          <p className="muted">
            {items.length === 0
              ? "Disconnected. Blue Dart requires an approved account, API documentation, credentials, enabled services and a tested adapter. Profile checks run locally."
              : "Switch tabs above or add a new carrier service."}
          </p>
          {canAdmin && (
            <button
              type="button"
              className="button"
              onClick={() => openNewWizard("bluedart")}
            >
              <Plus size={16} />
              Configure Blue Dart
            </button>
          )}
        </div>
      ) : (
        <div className="carrier-grid">
          {visible.map((item) => {
            const busy = busyId === item.id;
            const scopeLabel = item.customer_name || "Workspace";
            return (
              <article key={item.id} className="card carrier-card">
                <div className="carrier-card-top">
                  <span className="carrier-icon-box" aria-hidden="true">
                    <Truck size={18} />
                  </span>
                  <div className="carrier-card-pills">
                    <span className="pill-scope">{scopeLabel}</span>
                    <span
                      className={`pill-state ${item.active ? "is-active" : "is-inactive"}`}
                    >
                      {item.active ? "Enabled locally" : "Disabled"} · Disconnected
                    </span>
                    {canAdmin && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={item.active}
                        aria-label={`${item.active ? "Disable" : "Enable"} ${item.alias_name}`}
                        disabled={busy}
                        className={`carrier-toggle ${item.active ? "is-on" : ""}`}
                        onClick={() => handleToggle(item)}
                      >
                        <span className="carrier-toggle-knob" />
                      </button>
                    )}
                  </div>
                </div>

                <h3 className="carrier-alias">{item.alias_name}</h3>
                <p className="carrier-services-line">
                  {item.services.join(", ") || "No services selected"}
                </p>

                <dl className="carrier-meta-strip">
                  <div>
                    <dt>Type</dt>
                    <dd>{item.environment === "production" ? "Prod" : "Sandbox"}</dd>
                  </div>
                  <div>
                    <dt>Vendor ID</dt>
                    <dd>{item.vendor_id || "—"}</dd>
                  </div>
                  <div>
                    <dt>Slug</dt>
                    <dd>{item.carrier_slug}</dd>
                  </div>
                </dl>

                {canAdmin && (
                  <div className="carrier-card-actions">
                    <span
                      className={`cred-status ${item.has_required_credentials ? "is-ready" : "is-pending"}`}
                    >
                      {item.has_required_credentials
                        ? "Vault ready"
                        : "Credentials pending"}
                    </span>
                    <div className="carrier-btn-group">
                      <button
                        type="button"
                        className="card-action-btn"
                        disabled={busy}
                        onClick={() => openEditWizard(item)}
                      >
                        <Pencil size={13} />
                        Edit
                      </button>
                      <button
                        type="button"
                        className="card-action-btn"
                        disabled={busy}
                        onClick={() => handleCheck(item)}
                      >
                        <ShieldCheck size={13} />
                        Check
                      </button>
                      <button
                        type="button"
                        className="card-action-btn danger"
                        disabled={busy}
                        aria-label={`Remove ${item.alias_name}`}
                        onClick={() => handleDelete(item)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
