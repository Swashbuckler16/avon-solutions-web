import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { User } from "./auth-core.ts";
import { InputError, record, text, transaction } from "./orders.ts";

function optionalText(value: unknown, label: string, max = 200): string {
  if (value === undefined || value === null) return "";
  const raw = String(value).trim();
  if (!raw) return "";
  return text(raw, label, max);
}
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
} from "./carrier-catalog.ts";

const cachedLocalKeys = new Map<string, Buffer>();

function credentialKeyPath() {
  const dbPath = process.env.AVON_DB_PATH || ".local/avon.sqlite";
  if (dbPath === ":memory:") return resolve(/*turbopackIgnore: true*/ ".local", "credential.key");
  return join(dirname(resolve(/*turbopackIgnore: true*/ dbPath)), "credential.key");
}

function encryptionKey(
  createIfMissing = true,
): { key: Buffer; source: "env" | "local_file" } {
  const envSecret = process.env.AVON_CREDENTIAL_KEY?.trim();
  if (envSecret) {
    if (envSecret.length < 16)
      throw new InputError(
        "AVON_CREDENTIAL_KEY must be at least 16 characters.",
        500,
      );
    return {
      key: createHash("sha256").update(envSecret).digest(),
      source: "env",
    };
  }
  const keyPath = credentialKeyPath();
  const cached = cachedLocalKeys.get(keyPath);
  if (cached && existsSync(/*turbopackIgnore: true*/ keyPath)) {
    return { key: cached, source: "local_file" };
  }
  if (!createIfMissing && !existsSync(/*turbopackIgnore: true*/ keyPath)) {
    throw new InputError(
      "Encryption key missing: provision the original AVON_CREDENTIAL_KEY (or restore credential.key) and restart before retrying.",
      409,
    );
  }
  const dir = dirname(keyPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32" && existsSync(/*turbopackIgnore: true*/ keyPath)) {
    if (statSync(/*turbopackIgnore: true*/ keyPath).mode & 0o077)
      throw new Error(
        `Credential key file must be private (chmod 600): ${keyPath}`,
      );
  }
  try {
    const fd = openSync(/*turbopackIgnore: true*/ keyPath, "wx", 0o600);
    try {
      const generated = randomBytes(32).toString("base64url");
      writeSync(fd, generated, 0, "utf8");
      const key = createHash("sha256").update(generated).digest();
      cachedLocalKeys.set(keyPath, key);
      return { key, source: "local_file" };
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const raw = readFileSync(/*turbopackIgnore: true*/ keyPath, "utf8").trim();
    if (!raw) throw new Error(`Credential key file is empty: ${keyPath}`);
    const key = createHash("sha256").update(raw).digest();
    cachedLocalKeys.set(keyPath, key);
    return { key, source: "local_file" };
  }
}

export function encryptSecrets(
  secrets: Record<string, string>,
  aad: string,
): string {
  const entries = Object.entries(secrets).filter(([, v]) => v.length > 0);
  if (!entries.length) return "";
  const { key } = encryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const payload = Buffer.from(
    JSON.stringify(Object.fromEntries(entries)),
    "utf8",
  );
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSecrets(
  blob: string,
  aad: string,
): Record<string, string> {
  if (!blob) return {};
  if (!blob.startsWith("v1:"))
    throw new InputError("Unsupported credential encryption format.", 500);
  const parts = blob.slice(3).split(".");
  if (parts.length !== 3)
    throw new InputError("Corrupt encrypted credential payload.", 500);
  const [ivB64, tagB64, dataB64] = parts;
  const { key } = encryptionKey(false);
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivB64, "base64url"),
  );
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  const parsed = JSON.parse(decrypted.toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return Object.fromEntries(
    Object.entries(parsed).filter(([, v]) => typeof v === "string"),
  ) as Record<string, string>;
}

function maskSecret(value: string): string {
  if (!value) return "";
  if (value.length <= 4) return "••••";
  return `••••${value.slice(-4)}`;
}

function requireAdmin(user: User) {
  if (user.customer_id || user.role !== "admin")
    throw new InputError(
      "Only Cloudhandz workspace administrators can configure carrier integrations.",
      403,
    );
}

function parseJsonObject<T extends Record<string, unknown>>(
  raw: unknown,
  fallback: T,
): T {
  if (typeof raw !== "string" || !raw) return { ...fallback };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return { ...fallback, ...parsed };
  } catch {}
  return { ...fallback };
}

function parseServices(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed))
      return parsed.filter((x): x is string => typeof x === "string" && !!x);
  } catch {}
  return [];
}

function hasRequiredCredentials(
  slug: CarrierSlug,
  meta: Record<string, string | boolean>,
): boolean {
  const spec = carrierSpec(slug);
  if (!spec) return false;
  return spec.fields
    .filter((f) => f.required)
    .every((f) =>
      f.secret
        ? Boolean(meta[`has_${f.key}`])
        : typeof meta[f.key] === "string" && String(meta[f.key]).trim() !== "",
    );
}

export function listCarrierIntegrations(
  db: DatabaseSync,
  user: User,
): CarrierIntegrationView[] {
  const isStaff = !user.customer_id;
  const rows = (
    isStaff
      ? db
          .prepare(
            `SELECT ci.*, c.name AS customer_name
             FROM carrier_integrations ci
             LEFT JOIN customers c ON c.id = ci.customer_id
             ORDER BY ci.active DESC, ci.updated_at DESC, ci.alias_name ASC`,
          )
          .all()
      : db
          .prepare(
            `SELECT ci.*, c.name AS customer_name
             FROM carrier_integrations ci
             LEFT JOIN customers c ON c.id = ci.customer_id
             WHERE ci.active = 1 AND (ci.customer_id IS NULL OR ci.customer_id = ?)
             ORDER BY ci.updated_at DESC, ci.alias_name ASC`,
          )
          .all(user.customer_id as string)
  ) as Record<string, unknown>[];

  return rows.map((row) => {
    const slug = String(row.carrier_slug) as CarrierSlug;
    const rawMeta = parseJsonObject<Record<string, string | boolean>>(
      row.credentials_meta,
      {},
    );
    const ready = hasRequiredCredentials(slug, rawMeta);
    const labelSettings = parseJsonObject<LabelSettings>(
      row.label_settings,
      DEFAULT_LABEL_SETTINGS,
    );
    const pocDetails = parseJsonObject<PocDetails>(
      row.poc_details,
      DEFAULT_POC_DETAILS,
    );
    return {
      id: String(row.id),
      customer_id: row.customer_id ? String(row.customer_id) : null,
      customer_name: row.customer_name ? String(row.customer_name) : null,
      carrier_slug: slug,
      alias_name: String(row.alias_name),
      environment: String(row.environment) as CarrierEnvironment,
      vendor_id: isStaff ? String(row.vendor_id || "") : "",
      services: parseServices(row.services_json),
      active: Boolean(row.active),
      credentials_meta: isStaff ? rawMeta : {},
      has_required_credentials: ready,
      label_settings: isStaff ? labelSettings : { ...DEFAULT_LABEL_SETTINGS },
      poc_details: isStaff ? pocDetails : { ...DEFAULT_POC_DETAILS },
      terms_accepted: Boolean(row.terms_accepted),
      terms_accepted_at:
        row.terms_accepted_at !== null && row.terms_accepted_at !== undefined
          ? Number(row.terms_accepted_at)
          : null,
      revision: Number(row.revision || 1),
      updated_at: Number(row.updated_at || 0),
    };
  });
}

function validateLabelSettings(input: unknown): LabelSettings {
  const v =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const paper = String(v.paper_size || DEFAULT_LABEL_SETTINGS.paper_size);
  const format = String(v.format || DEFAULT_LABEL_SETTINGS.format);
  if (!["4x6", "a4", "4x8"].includes(paper))
    throw new InputError("Choose a supported label paper size.");
  if (format === "zpl")
    throw new InputError(
      "ZPL thermal output is unavailable until generated by a carrier adapter. Choose PDF or HTML.",
    );
  if (!["pdf", "html"].includes(format))
    throw new InputError("Choose a supported label output format.");
  return {
    paper_size: paper as LabelSettings["paper_size"],
    format: format as LabelSettings["format"],
    show_shipper_phone: v.show_shipper_phone !== false,
    show_parcel_ref: v.show_parcel_ref !== false,
    show_sku_summary: v.show_sku_summary !== false,
    show_cod_box: v.show_cod_box !== false,
    footer_note: optionalText(v.footer_note, "Label footer note", 160),
  };
}

function validatePoc(input: unknown): PocDetails {
  const v =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const email = optionalText(v.email, "POC email", 160);
  if (email && !/^\S+@\S+\.\S+$/.test(email))
    throw new InputError("Enter a valid POC email address.");
  return {
    name: optionalText(v.name, "POC name", 80),
    email,
    phone: optionalText(v.phone, "POC phone", 32),
    notes: optionalText(v.notes, "POC notes", 300),
  };
}

export function saveCarrierIntegration(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  requireAdmin(user);
  const v = record(input);
  const id = optionalText(v.id, "Carrier account ID", 64);
  const aliasName = text(v.alias_name, "Alias name", 80);
  if (aliasName.length < 2)
    throw new InputError("Alias name must be at least 2 characters.");
  const environment = text(v.environment, "Account type");
  if (environment !== "production" && environment !== "sandbox")
    throw new InputError("Account type must be Production or Sandbox.");
  const vendorId = optionalText(v.vendor_id, "Vendor ID", 40);
  const customerIdRaw = optionalText(v.customer_id, "Customer", 64);
  const customerId = customerIdRaw || null;
  const requestedSlug = text(v.carrier_slug, "Carrier").toLowerCase();
  const spec = carrierSpec(requestedSlug);
  if (!spec) throw new InputError("Choose a supported carrier.");

  const rawServices = Array.isArray(v.services)
    ? v.services.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const allowedServices = new Set(spec.services.map((s) => s.code));
  const services = Array.from(new Set(rawServices)).filter((s) =>
    allowedServices.has(s),
  );
  if (!services.length)
    throw new InputError(`Select at least one ${spec.name} service.`);

  const labelSettings = validateLabelSettings(v.label_settings);
  const pocDetails = validatePoc(v.poc_details);
  const termsAccepted = v.terms_accepted === true || v.terms_accepted === 1;
  const activeRequested = v.active !== false && v.active !== 0 && v.active !== "0";
  if (activeRequested && !termsAccepted)
    throw new InputError(
      "Accept the Terms & Conditions in Step 5 before activating this carrier service.",
    );

  const rawCreds =
    v.credentials &&
    typeof v.credentials === "object" &&
    !Array.isArray(v.credentials)
      ? (v.credentials as Record<string, unknown>)
      : {};
  const clearSecrets = new Set(
    Array.isArray(v.clear_secrets)
      ? v.clear_secrets.map((x) => String(x))
      : [],
  );

  return transaction(db, () => {
    if (customerId) {
      const customer = db
        .prepare("SELECT id FROM customers WHERE id=? AND active=1")
        .get(customerId);
      if (!customer) throw new InputError("Choose an active customer.");
    }

    const existing = id
      ? (db
          .prepare("SELECT * FROM carrier_integrations WHERE id=?")
          .get(id) as Record<string, unknown> | undefined)
      : undefined;
    if (id && !existing)
      throw new InputError("Carrier integration not found.", 404);
    if (existing) {
      if (Number(v.revision) !== Number(existing.revision))
        throw new InputError(
          "This carrier integration changed in another tab. Reload and try again.",
          409,
        );
      if (String(existing.carrier_slug) !== spec.slug)
        throw new InputError(
          "Carrier provider cannot be changed on an existing account. Add a new service instead.",
        );
    }

    const recordId = existing ? String(existing.id) : randomUUID();
    const aad = `${spec.slug}:${recordId}`;
    let existingSecrets: Record<string, string> = {};
    if (existing && existing.credentials_enc) {
      try {
        existingSecrets = decryptSecrets(String(existing.credentials_enc), aad);
      } catch {
        const previousMeta = parseJsonObject<Record<string, string | boolean>>(
          existing.credentials_meta,
          {},
        );
        const storedSecretFields = spec.fields.filter(
          (f) => f.secret && Boolean(previousMeta[`has_${f.key}`]),
        );
        const allStoredAddressed =
          storedSecretFields.length > 0 &&
          storedSecretFields.every(
            (f) =>
              Boolean(
                optionalText(rawCreds[f.key], f.label, f.maxLength || 200),
              ) || clearSecrets.has(f.key),
          );
        if (!allStoredAddressed) {
          throw new InputError(
            "Stored credentials are locked because the current AVON_CREDENTIAL_KEY is missing or does not match. Provision the original key and restart before retrying, or explicitly re-enter every stored secret to re-encrypt.",
            409,
          );
        }
      }
    }

    const nextSecrets: Record<string, string> = {};
    const nextMeta: Record<string, string | boolean> = {};

    for (const field of spec.fields) {
      const incoming = optionalText(
        rawCreds[field.key],
        field.label,
        field.maxLength || 200,
      );
      if (field.secret) {
        let finalVal = existingSecrets[field.key] || "";
        if (clearSecrets.has(field.key)) finalVal = "";
        if (incoming) finalVal = incoming;
        if (finalVal) {
          nextSecrets[field.key] = finalVal;
          nextMeta[`has_${field.key}`] = true;
          nextMeta[`${field.key}_hint`] = maskSecret(finalVal);
        } else {
          nextMeta[`has_${field.key}`] = false;
          nextMeta[`${field.key}_hint`] = "";
        }
      } else {
        let value = field.uppercase ? incoming.toUpperCase() : incoming;
        if (field.options && value) {
          if (!field.options.some((o) => o.value === value))
            throw new InputError(`Invalid ${field.label}.`);
        } else if (field.options && !value) {
          value = field.options[0]?.value || "";
        }
        if (
          spec.slug === "bluedart" &&
          field.key === "origin_area" &&
          value &&
          !/^[A-Z]{3}$/.test(value)
        )
          throw new InputError(
            "Origin Area must be a 3-letter Blue Dart hub code (e.g. BOM, DEL, BLR).",
          );
        if (field.key === "base_url" && value && !/^https:\/\//i.test(value))
          throw new InputError("Custom API Base URL must start with https://");
        nextMeta[field.key] = value;
      }
    }

    const encrypted = encryptSecrets(nextSecrets, aad);
    const now = Date.now();
    const termsAt = termsAccepted
      ? existing?.terms_accepted_at
        ? Number(existing.terms_accepted_at)
        : now
      : null;

    if (existing) {
      db.prepare(
        `UPDATE carrier_integrations
         SET customer_id=?, alias_name=?, environment=?, vendor_id=?, services_json=?,
             active=?, credentials_enc=?, credentials_meta=?, label_settings=?,
             poc_details=?, terms_accepted=?, terms_accepted_at=?,
             revision=revision+1, updated_at=?
         WHERE id=?`,
      ).run(
        customerId,
        aliasName,
        environment,
        vendorId,
        JSON.stringify(services),
        activeRequested ? 1 : 0,
        encrypted,
        JSON.stringify(nextMeta),
        JSON.stringify(labelSettings),
        JSON.stringify(pocDetails),
        termsAccepted ? 1 : 0,
        termsAt,
        now,
        recordId,
      );
      db.prepare(
        "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
      ).run(user.id, `carrier_integration_updated:${spec.slug}:${recordId}`, now);
    } else {
      db.prepare(
        `INSERT INTO carrier_integrations(
          id, customer_id, carrier_slug, alias_name, environment, vendor_id,
          services_json, active, credentials_enc, credentials_meta, label_settings,
          poc_details, terms_accepted, terms_accepted_at, revision, created_by,
          created_at, updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
      ).run(
        recordId,
        customerId,
        spec.slug,
        aliasName,
        environment,
        vendorId,
        JSON.stringify(services),
        activeRequested ? 1 : 0,
        encrypted,
        JSON.stringify(nextMeta),
        JSON.stringify(labelSettings),
        JSON.stringify(pocDetails),
        termsAccepted ? 1 : 0,
        termsAt,
        user.id,
        now,
        now,
      );
      db.prepare(
        "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
      ).run(user.id, `carrier_integration_created:${spec.slug}:${recordId}`, now);
    }

    return {
      id: recordId,
      message: existing
        ? `${aliasName} updated and credentials encrypted locally.`
        : `${aliasName} saved. Credentials are encrypted locally and ready for the live ${spec.name} adapter.`,
    };
  });
}

export function toggleCarrierIntegration(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  requireAdmin(user);
  const v = record(input);
  const id = text(v.id, "Carrier account ID", 64);
  const nextActive = v.active === true || v.active === 1 || v.active === "1";

  return transaction(db, () => {
    const existing = db
      .prepare("SELECT * FROM carrier_integrations WHERE id=?")
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) throw new InputError("Carrier integration not found.", 404);
    if (Number(v.revision) !== Number(existing.revision))
      throw new InputError(
        "This carrier integration changed. Reload and try again.",
        409,
      );
    if (nextActive && !existing.terms_accepted)
      throw new InputError(
        "Open Edit setup and accept Terms & Conditions before enabling this service.",
      );
    if (nextActive && existing.credentials_enc) {
      try {
        decryptSecrets(
          String(existing.credentials_enc),
          `${String(existing.carrier_slug)}:${id}`,
        );
      } catch {
        throw new InputError(
          `Cannot enable ${String(existing.alias_name)} while stored credentials are locked. Provision the original AVON_CREDENTIAL_KEY and restart before retrying.`,
          409,
        );
      }
    }
    const now = Date.now();
    db.prepare(
      "UPDATE carrier_integrations SET active=?, revision=revision+1, updated_at=? WHERE id=?",
    ).run(nextActive ? 1 : 0, now, id);
    db.prepare(
      "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
    ).run(
      user.id,
      `carrier_integration_${nextActive ? "enabled" : "disabled"}:${id}`,
      now,
    );
    return {
      id,
      active: nextActive,
      revision: Number(existing.revision) + 1,
      message: `${String(existing.alias_name)} is now ${nextActive ? "Active" : "Inactive"}.`,
    };
  });
}

export function deleteCarrierIntegration(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  requireAdmin(user);
  const v = record(input);
  const id = text(v.id, "Carrier account ID", 64);
  return transaction(db, () => {
    const existing = db
      .prepare("SELECT id,alias_name,revision FROM carrier_integrations WHERE id=?")
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) throw new InputError("Carrier integration not found.", 404);
    if (Number(v.revision) !== Number(existing.revision))
      throw new InputError(
        "This carrier integration changed. Reload and try again.",
        409,
      );
    db.prepare("DELETE FROM carrier_integrations WHERE id=?").run(id);
    db.prepare(
      "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
    ).run(user.id, `carrier_integration_deleted:${id}`, Date.now());
    return {
      deleted: true,
      message: `${String(existing.alias_name)} removed.`,
    };
  });
}

export function checkCarrierReadiness(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  requireAdmin(user);
  const v = record(input);
  const id = text(v.id, "Carrier account ID", 64);
  const row = db
    .prepare("SELECT * FROM carrier_integrations WHERE id=?")
    .get(id) as Record<string, unknown> | undefined;
  if (!row) throw new InputError("Carrier integration not found.", 404);
  const slug = String(row.carrier_slug) as CarrierSlug;
  const spec = carrierSpec(slug);
  if (!spec) throw new InputError("Unknown carrier.", 400);

  const aad = `${slug}:${id}`;
  let vaultOk = true;
  let secrets: Record<string, string> = {};
  let keySource: "env" | "local_file" | "missing" = "missing";
  try {
    if (row.credentials_enc) {
      secrets = decryptSecrets(String(row.credentials_enc), aad);
      keySource = encryptionKey(false).source;
    } else {
      keySource = process.env.AVON_CREDENTIAL_KEY?.trim() ? "env" : "local_file";
    }
  } catch {
    vaultOk = false;
  }

  const meta = parseJsonObject<Record<string, string | boolean>>(
    row.credentials_meta,
    {},
  );
  const services = parseServices(row.services_json);
  const checks: { label: string; ok: boolean; detail: string }[] = [];

  checks.push({
    label: "Encrypted vault",
    ok: vaultOk,
    detail: vaultOk
      ? row.credentials_enc
        ? `AES-256-GCM decrypt verified (${keySource === "env" ? "AVON_CREDENTIAL_KEY" : ".local/credential.key"}).`
        : "No secret fields encrypted for this provider."
      : "Stored secrets cannot be decrypted with the current encryption key. Provision the original AVON_CREDENTIAL_KEY (or restore the original credential.key) and restart before retrying. Do not overwrite stored credentials.",
  });

  for (const field of spec.fields.filter((f) => f.required)) {
    const present = field.secret
      ? Boolean(secrets[field.key])
      : Boolean(String(meta[field.key] || "").trim());
    checks.push({
      label: field.label,
      ok: present,
      detail: present
        ? field.secret
          ? `Stored (${maskSecret(secrets[field.key])})`
          : String(meta[field.key])
        : !vaultOk && field.secret && Boolean(meta[`has_${field.key}`])
          ? "Locked — restore the original encryption key to unlock this stored secret."
          : `Missing required ${spec.name} credential.`,
    });
  }

  checks.push({
    label: "Enabled services",
    ok: services.length > 0,
    detail: services.length ? services.join(", ") : "Select at least one service.",
  });

  checks.push({
    label: "Terms & Conditions",
    ok: Boolean(row.terms_accepted),
    detail: row.terms_accepted ? "Accepted" : "Not accepted yet.",
  });

  const ready = checks.every((c) => c.ok);
  if (slug === "bluedart") {
    const portal = !!(vaultOk && secrets.client_secret && meta.client_id);
    checks.push({label: "APIGEE authentication", ok: portal, detail: portal
      ? "Portal ID and secret present. Access has not been verified."
      : "Add both the portal client ID and client secret before sandbox testing."});
  }
  const liveNote =
    slug === "bluedart"
      ? "Disconnected. Order checks are available. Sandbox approval and carrier verification are pending."
      : slug === "inhouse"
      ? "In-house fleet requires no external API."
      : `Disconnected. Live use requires authorized ${spec.name} access, official API documentation, a tested adapter and verified carrier responses.`;

  return {
    id,
    carrier: spec.name,
    environment: String(row.environment),
    connected: false,
    scope: row.customer_id ? String(db.prepare("SELECT name FROM customers WHERE id=?").get(String(row.customer_id))?.name ?? "Customer") : "Workspace",
    enabled: Boolean(row.active),
    ready_for_adapter: ready,
    ...(slug === "bluedart" ? { apigee_configured: checks.every(c => c.ok) } : {}),
    key_mismatch: !vaultOk,
    mode: "local_config_only",
    checks,
    message: ready && slug === "bluedart"
      ? liveNote
      : ready
      ? `${String(row.alias_name)} is complete and ready for the ${spec.name} adapter. ${liveNote}`
      : !vaultOk
        ? `${String(row.alias_name)} credentials are locked because the matching encryption key is missing or does not match. Provision the original AVON_CREDENTIAL_KEY (or original credential.key) and restart before retrying.`
        : `${String(row.alias_name)} is missing required fields before live ${spec.name} bookings can run.`,
  };
}

export function carrierSummary(db: DatabaseSync, user: User) {
  const list = listCarrierIntegrations(db, user);
  const active = list.filter((c) => c.active);
  const names = Array.from(
    new Set(
      active.map((c) => carrierSpec(c.carrier_slug)?.name || c.carrier_slug),
    ),
  );
  return {
    total: list.length,
    activeCount: active.length,
    activeNames: names,
    catalogCount: CARRIER_CATALOG.length,
  };
}
