import { shippingLabel } from "./shipment-display.ts";
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  getOrder,
  money,
  record,
  saveOrder,
  text,
  transaction,
  validateOrder,
  writable,
  type OrderData,
  type Parcel,
} from "./orders.ts";
import { integer, staffOnly } from "./operations.ts";
import { simulatorCarriers } from "./shipping-format.ts";
import { packageWeights } from "./order-format.ts";
import { quoteShipment } from "./shipping.ts";

export type AllocationRuleType = "package" | "warehouse" | "carrier";
export type CarrierStrategy =
  | "cheapest"
  | "fastest"
  | "balanced"
  | "preferred"
  | "fallback";

export type AllocationConditions = {
  sku?: string;
  min_qty?: number;
  max_qty?: number;
  min_weight_kg?: number;
  max_weight_kg?: number;
  pin_prefix?: string;
  state?: string;
  warehouse_id?: string;
  payment_mode?: "any" | "prepaid" | "cod";
  min_invoice_paise?: number;
  max_invoice_paise?: number;
};

export type AllocationAction = {
  package_id?: string;
  warehouse_id?: string;
  strategy?: CarrierStrategy;
  carrier?: string;
  service_keyword?: string;
  fallback_carriers?: string[];
};

export type AllocationRule = {
  id: string;
  customer_id: string;
  customer_name?: string;
  rule_type: AllocationRuleType;
  name: string;
  priority: number;
  active: number;
  conditions: AllocationConditions;
  action: AllocationAction;
  revision: number;
  created_by: string;
  updated_at: number;
};

export type AllocationRuleHistoryRow = {
  id: number;
  rule_id: string;
  user_name: string;
  revision: number;
  action: string;
  snapshot: Record<string, unknown>;
  created_at: number;
};

function optionalNumber(
  raw: unknown,
  label: string,
  min: number,
  max: number,
): number | undefined {
  if (raw === undefined || raw === null || String(raw).trim() === "")
    return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max)
    throw new InputError(`${label} must be between ${min} and ${max}.`);
  return n;
}

export function listAllocationRules(
  db: DatabaseSync,
  user: User,
  options?: { rule_type?: AllocationRuleType; customer_id?: string },
): AllocationRule[] {
  const clauses = ["1=1"];
  const values: SQLInputValue[] = [];
  if (user.customer_id) {
    clauses.push("r.customer_id=?");
    values.push(user.customer_id);
  } else if (options?.customer_id) {
    clauses.push("r.customer_id=?");
    values.push(options.customer_id);
  }
  if (options?.rule_type) {
    clauses.push("r.rule_type=?");
    values.push(options.rule_type);
  }
  return db
    .prepare(
      `SELECT r.*, c.name AS customer_name
       FROM allocation_rules r JOIN customers c ON c.id=r.customer_id
       WHERE ${clauses.join(" AND ")}
       ORDER BY r.rule_type ASC, r.priority ASC, r.id ASC`,
    )
    .all(...values)
    .map((row) => ({
      id: String(row.id),
      customer_id: String(row.customer_id),
      customer_name: String(row.customer_name || ""),
      rule_type: String(row.rule_type) as AllocationRuleType,
      name: String(row.name),
      priority: Number(row.priority),
      active: Number(row.active),
      conditions: JSON.parse(String(row.conditions_json)),
      action: JSON.parse(String(row.action_json)),
      revision: Number(row.revision),
      created_by: String(row.created_by),
      updated_at: Number(row.updated_at),
    }));
}

export function allocationRuleHistory(
  db: DatabaseSync,
  user: User,
  ruleId: string,
): AllocationRuleHistoryRow[] {
  const rule = db
    .prepare(
      `SELECT id, customer_id FROM allocation_rules WHERE id=? ${user.customer_id ? "AND customer_id=?" : ""}`,
    )
    .get(ruleId, ...(user.customer_id ? [user.customer_id] : []));
  if (!rule) throw new InputError("Allocation rule not found.", 404);
  return db
    .prepare(
      `SELECT h.id, h.rule_id, u.name AS user_name, h.revision, h.action, h.snapshot_json, h.created_at
       FROM allocation_rule_history h JOIN users u ON u.id=h.user_id
       WHERE h.rule_id=? ORDER BY h.id DESC LIMIT 50`,
    )
    .all(ruleId)
    .map((r) => ({
      id: Number(r.id),
      rule_id: String(r.rule_id),
      user_name: String(r.user_name),
      revision: Number(r.revision),
      action: String(r.action),
      snapshot: JSON.parse(String(r.snapshot_json)),
      created_at: Number(r.created_at),
    }));
}

export function saveAllocationRule(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  staffOnly(user);
  const v = record(input);
  const ruleType = text(v.rule_type, "Rule type", 20) as AllocationRuleType;
  if (!["package", "warehouse", "carrier"].includes(ruleType))
    throw new InputError("Rule type must be package, warehouse, or carrier.");
  const customerId = text(v.customer_id, "Customer");
  if (
    !db
      .prepare("SELECT id FROM customers WHERE id=? AND active=1")
      .get(customerId)
  )
    throw new InputError("Choose an active customer.");
  const name = text(v.name, "Rule name", 80);
  const priority = integer(v.priority ?? 100, "Priority", 1, 1000);
  const active = integer(v.active ?? 1, "Enabled", 0, 1);

  const condRaw =
    v.conditions && typeof v.conditions === "object"
      ? record(v.conditions)
      : v;
  const actRaw =
    v.action && typeof v.action === "object" ? record(v.action) : v;

  const conditions: AllocationConditions = {};
  const action: AllocationAction = {};

  if (ruleType === "package") {
    const sku = text(condRaw.sku ?? "", "SKU", 60, false);
    if (sku) conditions.sku = sku;
    const minQty = optionalNumber(condRaw.min_qty, "Min quantity", 1, 10000);
    const maxQty = optionalNumber(condRaw.max_qty, "Max quantity", 1, 10000);
    if (minQty !== undefined && maxQty !== undefined && minQty > maxQty)
      throw new InputError("Min quantity cannot exceed max quantity.");
    if (minQty !== undefined) conditions.min_qty = Math.floor(minQty);
    if (maxQty !== undefined) conditions.max_qty = Math.floor(maxQty);
    const maxKg = optionalNumber(
      condRaw.max_weight_kg,
      "Max weight (kg)",
      0.001,
      1000,
    );
    if (maxKg !== undefined) conditions.max_weight_kg = maxKg;
    const packageId = text(actRaw.package_id, "Package profile", 80);
    const pkg = db
      .prepare(
        "SELECT id, active FROM package_catalog WHERE id=? AND customer_id=?",
      )
      .get(packageId, customerId) as { id: string; active: number } | undefined;
    if (!pkg || !pkg.active)
      throw new InputError(
        "Choose an active package profile belonging to this customer.",
      );
    action.package_id = packageId;
  } else if (ruleType === "warehouse") {
    const pinPrefix = text(condRaw.pin_prefix ?? "", "PIN prefix", 16, false);
    if (pinPrefix && !/^[A-Za-z0-9-]{1,16}$/.test(pinPrefix))
      throw new InputError("PIN prefix accepts letters, digits, and hyphens.");
    if (pinPrefix) conditions.pin_prefix = pinPrefix;
    const state = text(condRaw.state ?? "", "Destination state", 80, false);
    if (state) conditions.state = state;
    const warehouseId = text(actRaw.warehouse_id, "Pickup warehouse", 80);
    const wh = db
      .prepare(
        "SELECT id, active FROM warehouses WHERE id=? AND customer_id=?",
      )
      .get(warehouseId, customerId) as { id: string; active: number } | undefined;
    if (!wh || !wh.active)
      throw new InputError(
        "Choose an active pickup warehouse belonging to this customer.",
      );
    action.warehouse_id = warehouseId;
  } else {
    // carrier rule
    const pinPrefix = text(condRaw.pin_prefix ?? "", "PIN prefix", 16, false);
    if (pinPrefix) conditions.pin_prefix = pinPrefix;
    const state = text(condRaw.state ?? "", "Destination state", 80, false);
    if (state) conditions.state = state;
    const whId = text(condRaw.warehouse_id ?? "", "Pickup warehouse", 80, false);
    if (whId) {
      if (
        !db
          .prepare("SELECT id FROM warehouses WHERE id=? AND customer_id=?")
          .get(whId, customerId)
      )
        throw new InputError("Condition warehouse must belong to this customer.");
      conditions.warehouse_id = whId;
    }
    const payment = text(condRaw.payment_mode ?? "any", "Payment mode", 10);
    if (!["any", "prepaid", "cod"].includes(payment))
      throw new InputError("Payment mode must be any, prepaid, or cod.");
    conditions.payment_mode = payment as "any" | "prepaid" | "cod";

    const minKg = optionalNumber(
      condRaw.min_weight_kg,
      "Min weight (kg)",
      0,
      20000,
    );
    const maxKg = optionalNumber(
      condRaw.max_weight_kg,
      "Max weight (kg)",
      0.001,
      20000,
    );
    if (minKg !== undefined && maxKg !== undefined && minKg > maxKg)
      throw new InputError("Min weight cannot exceed max weight.");
    if (minKg !== undefined) conditions.min_weight_kg = minKg;
    if (maxKg !== undefined) conditions.max_weight_kg = maxKg;

    const minValStr = text(
      condRaw.min_invoice_inr ?? "",
      "Min invoice value (INR)",
      12,
      false,
    );
    const maxValStr = text(
      condRaw.max_invoice_inr ?? "",
      "Max invoice value (INR)",
      12,
      false,
    );
    if (minValStr) conditions.min_invoice_paise = money(minValStr, "Min invoice value");
    if (maxValStr) conditions.max_invoice_paise = money(maxValStr, "Max invoice value");
    if (
      conditions.min_invoice_paise !== undefined &&
      conditions.max_invoice_paise !== undefined &&
      conditions.min_invoice_paise > conditions.max_invoice_paise
    )
      throw new InputError("Min invoice value cannot exceed max invoice value.");

    const strategy = text(
      actRaw.strategy ?? "preferred",
      "Carrier strategy",
      20,
    ) as CarrierStrategy;
    if (
      !["cheapest", "fastest", "balanced", "preferred", "fallback"].includes(
        strategy,
      )
    )
      throw new InputError(
        "Choose cheapest, fastest, balanced, preferred, or fallback.",
      );
    action.strategy = strategy;

    const carrier = text(actRaw.carrier ?? "", "Preferred carrier", 40, false);
    if (carrier) {
      if (!(simulatorCarriers as readonly string[]).includes(carrier))
        throw new InputError("Choose a supported carrier.");
      action.carrier = carrier;
    } else if (strategy === "preferred") {
      throw new InputError("Preferred carrier strategy requires selecting a carrier.");
    }
    const serviceKw = text(
      actRaw.service_keyword ?? "",
      "Service preference",
      40,
      false,
    );
    if (serviceKw) action.service_keyword = serviceKw;

    const rawFallbacks = Array.isArray(actRaw.fallback_carriers)
      ? actRaw.fallback_carriers.map((c) => String(c).trim()).filter(Boolean)
      : typeof actRaw.fallback_carriers === "string"
        ? actRaw.fallback_carriers
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean)
        : [];
    const fallbacks: string[] = [];
    for (const fb of rawFallbacks) {
      if (!(simulatorCarriers as readonly string[]).includes(fb))
        throw new InputError(`Unsupported fallback carrier "${fb}".`);
      if (!fallbacks.includes(fb)) fallbacks.push(fb);
    }
    if (strategy === "fallback" && fallbacks.length === 0 && !action.carrier)
      throw new InputError("Supply at least one carrier for fallback priority.");
    if (fallbacks.length) action.fallback_carriers = fallbacks;
  }

  const id = v.id ? text(v.id, "Rule ID", 80) : randomUUID();
  const now = Date.now();
  return transaction(db, () => {
    let nextRevision = 1;
    if (v.id) {
      const old = db
        .prepare("SELECT * FROM allocation_rules WHERE id=? AND customer_id=?")
        .get(id, customerId) as { revision: number; rule_type: string } | undefined;
      if (!old) throw new InputError("Allocation rule not found.", 404);
      if (old.rule_type !== ruleType) throw new InputError("Rule type cannot be changed.");
      if (Number(v.revision) !== old.revision)
        throw new InputError("Allocation rule changed. Reload before saving.", 409);
      nextRevision = old.revision + 1;
      db.prepare(
        `UPDATE allocation_rules
         SET name=?,priority=?,active=?,conditions_json=?,action_json=?,revision=?,updated_at=?
         WHERE id=?`,
      ).run(
        name,
        priority,
        active,
        JSON.stringify(conditions),
        JSON.stringify(action),
        nextRevision,
        now,
        id,
      );
    } else {
      db.prepare(
        `INSERT INTO allocation_rules(
           id,customer_id,rule_type,name,priority,active,conditions_json,action_json,revision,created_by,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,1,?,?)`,
      ).run(
        id,
        customerId,
        ruleType,
        name,
        priority,
        active,
        JSON.stringify(conditions),
        JSON.stringify(action),
        user.id,
        now,
      );
    }
    db.prepare(
      `INSERT INTO allocation_rule_history(rule_id,user_id,revision,action,snapshot_json,created_at)
       VALUES (?,?,?,?,?,?)`,
    ).run(
      id,
      user.id,
      nextRevision,
      v.id ? "updated" : "created",
      JSON.stringify({ name, ruleType, priority, active, conditions, action }),
      now,
    );
    db.prepare(
      "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
    ).run(user.id, `allocation_rule_${ruleType}_saved:${id}`, now);
    return {
      id,
      revision: nextRevision,
      message: `${ruleType[0].toUpperCase() + ruleType.slice(1)} rule "${name}" saved (priority ${priority}).`,
    };
  });
}

export type RuleEvaluationStage = {
  stage: AllocationRuleType;
  matched: boolean;
  winner: {
    id: string;
    name: string;
    priority: number;
    revision: number;
  } | null;
  reason: string;
  conflicts: string[];
  warnings: string[];
};

export type AllocationPreview = {
  order_id: string;
  order_reference: string;
  order_revision: number;
  preview_token: string;
  stages: {
    warehouse: RuleEvaluationStage;
    package: RuleEvaluationStage;
    carrier: RuleEvaluationStage;
  };
  proposed: {
    warehouse_id: string;
    warehouse_name: string;
    warehouse_revision: number;
    packages: Parcel[];
    carrier: string;
    recommended_quote: {
      id: string | null;
      carrier: string;
      service: string;
      price_paise: number;
      chargeable_kg: number;
      eta_days: number;
      provenance: "manual_rate_card" | "local_simulator";
      reason: string;
      expires_at: number;
    } | null;
  };
  all_quotes: {
    id: string | null;
    carrier: string;
    service: string;
    price_paise: number;
    chargeable_kg: number;
    eta_days: number;
    available: boolean;
    provenance: "manual_rate_card" | "local_simulator";
    reason: string;
    expires_at: number;
  }[];
  warnings: string[];
};

export function evaluateAllocation(
  db: DatabaseSync,
  user: User,
  orderId: string,
  options?: { strategyOverride?: CarrierStrategy; manualCarrier?: string; includeQuotes?: boolean },
): AllocationPreview {
  const order = getOrder(db, user, orderId);
  const { data, total } = validateOrder(db, user, order.details, {
    allowInactiveRefs: true,
  });
  const allRules = listAllocationRules(db, user, { customer_id: data.customer_id });
  const activeRules = (type: AllocationRuleType) =>
    allRules.filter((r) => r.rule_type === type && r.active === 1);

  const warnings: string[] = [];
  const totalQty = data.items.reduce((s, it) => s + it.quantity, 0);
  const { actualKg, chargeableKg } = packageWeights(data.packages);
  const invoiceCurrency =
    data.invoices && data.invoices.length > 0
      ? (data.invoices[0].currency || "INR").toUpperCase()
      : (data.shipping?.currency || "INR").toUpperCase();
  const invoicePaise =
    invoiceCurrency === "INR"
      ? data.invoices && data.invoices.length > 0
        ? data.invoices.reduce(
            (s, inv) => s + (inv.amount_paise ?? money(inv.amount)),
            0,
          )
        : total
      : null;
  const skus = new Set(data.items.map((i) => i.sku.toLowerCase()).filter(Boolean));
  const pin = data.recipient.pincode.toUpperCase();
  const state = data.recipient.state.toLowerCase();

  // 1. WAREHOUSE ALLOCATION
  const whMatches: AllocationRule[] = [];
  const whWarnings: string[] = [];
  for (const r of activeRules("warehouse")) {
    const c = r.conditions;
    if (c.pin_prefix && !pin.startsWith(c.pin_prefix.toUpperCase())) continue;
    if (c.state && !state.includes(c.state.toLowerCase())) continue;
    const wh = db
      .prepare("SELECT id, name, active, revision FROM warehouses WHERE id=? AND customer_id=?")
      .get(r.action.warehouse_id || "", data.customer_id) as
      | { id: string; name: string; active: number; revision: number }
      | undefined;
    if (!wh || !wh.active) {
      whWarnings.push(
        `Rule "${r.name}" (priority ${r.priority}) references an inactive or missing pickup warehouse and was skipped.`,
      );
      continue;
    }
    whMatches.push(r);
  }
  const whWinner = whMatches[0] || null;
  const whConflicts =
    whMatches.length > 1
      ? whMatches
          .slice(1)
          .map(
            (r) =>
              `Lower-priority warehouse rule "${r.name}" (priority ${r.priority}) also matched and was overridden by "${whWinner!.name}".`,
          )
      : [];
  const proposedWarehouseId = whWinner?.action.warehouse_id || data.warehouse_id;
  const whRow = db
    .prepare("SELECT id, name, active, revision FROM warehouses WHERE id=? AND customer_id=?")
    .get(proposedWarehouseId, data.customer_id) as
    | { id: string; name: string; active: number; revision: number }
    | undefined;
  if (!whRow || !whRow.active) {
    whWarnings.push("Current pickup warehouse is inactive; select an active pickup location before booking.");
  }
  const whStage: RuleEvaluationStage = {
    stage: "warehouse",
    matched: Boolean(whWinner),
    winner: whWinner
      ? {
          id: whWinner.id,
          name: whWinner.name,
          priority: whWinner.priority,
          revision: whWinner.revision,
        }
      : null,
    reason: whWinner
      ? `Selected pickup "${whRow?.name || proposedWarehouseId}" via "${whWinner.name}" (priority ${whWinner.priority}).`
      : `No warehouse rule matched; keeping order pickup "${whRow?.name || data.warehouse_id}".`,
    conflicts: whConflicts,
    warnings: whWarnings,
  };

  // 2. PACKAGE ALLOCATION
  const pkgMatches: AllocationRule[] = [];
  const pkgWarnings: string[] = [];
  let pkgCatalogRev = 0;
  let winnerPkg: {
    id: string;
    name: string;
    length_cm: number;
    width_cm: number;
    height_cm: number;
    tare_kg: number;
    max_kg: number;
    revision: number;
  } | null = null;

  for (const r of activeRules("package")) {
    const c = r.conditions;
    if (c.sku && !skus.has(c.sku.toLowerCase())) continue;
    if (c.min_qty !== undefined && totalQty < c.min_qty) continue;
    if (c.max_qty !== undefined && totalQty > c.max_qty) continue;
    if (c.max_weight_kg !== undefined && actualKg > c.max_weight_kg) continue;
    const cat = db
      .prepare(
        "SELECT id, name, length_cm, width_cm, height_cm, tare_kg, max_kg, active, revision FROM package_catalog WHERE id=? AND customer_id=?",
      )
      .get(r.action.package_id || "", data.customer_id) as
      | {
          id: string;
          name: string;
          length_cm: number;
          width_cm: number;
          height_cm: number;
          tare_kg: number;
          max_kg: number;
          active: number;
          revision: number;
        }
      | undefined;
    if (!cat || !cat.active) {
      pkgWarnings.push(
        `Rule "${r.name}" (priority ${r.priority}) references an inactive or missing package profile and was skipped.`,
      );
      continue;
    }
    if (actualKg > cat.max_kg) {
      pkgWarnings.push(
        `Rule "${r.name}" matched but package "${cat.name}" max capacity (${cat.max_kg} kg) is below order weight (${actualKg} kg).`,
      );
      continue;
    }
    pkgMatches.push(r);
    if (!winnerPkg) {
      winnerPkg = cat;
      pkgCatalogRev = cat.revision;
    }
  }
  const pkgWinner = pkgMatches[0] || null;
  const pkgConflicts =
    pkgMatches.length > 1
      ? pkgMatches
          .slice(1)
          .map(
            (r) =>
              `Lower-priority package rule "${r.name}" (priority ${r.priority}) also matched and was overridden by "${pkgWinner!.name}".`,
          )
      : [];
  const proposedPackages: Parcel[] =
    pkgWinner && winnerPkg
      ? data.packages.map((p) => {
          const { tare_kg: _oldTare, ...rest } = p;
          if (winnerPkg!.tare_kg > 0 && Number(p.weight) <= winnerPkg!.tare_kg) {
            pkgWarnings.push(
              `Package "${winnerPkg!.name}" empty tare (${winnerPkg!.tare_kg} kg) is not less than gross parcel weight (${p.weight} kg); tare omitted.`,
            );
          }
          return {
            ...rest,
            length: String(winnerPkg!.length_cm),
            width: String(winnerPkg!.width_cm),
            height: String(winnerPkg!.height_cm),
            box_type: winnerPkg!.name,
            package_id: winnerPkg!.id,
            ...(winnerPkg!.tare_kg > 0 && Number(p.weight) > winnerPkg!.tare_kg
              ? { tare_kg: String(winnerPkg!.tare_kg) }
              : {}),
          };
        })
      : data.packages;

  const effectiveChargeableKg = packageWeights(proposedPackages).chargeableKg;

  const pkgStage: RuleEvaluationStage = {
    stage: "package",
    matched: Boolean(pkgWinner),
    winner: pkgWinner
      ? {
          id: pkgWinner.id,
          name: pkgWinner.name,
          priority: pkgWinner.priority,
          revision: pkgWinner.revision,
        }
      : null,
    reason:
      pkgWinner && winnerPkg
        ? `Selected box "${winnerPkg.name}" (${winnerPkg.length_cm}x${winnerPkg.width_cm}x${winnerPkg.height_cm} cm, tare ${winnerPkg.tare_kg} kg) via "${pkgWinner.name}" (priority ${pkgWinner.priority}). Gross parcel weights preserved.`
        : "No package rule matched; keeping order package measurements.",
    conflicts: pkgConflicts,
    warnings: pkgWarnings,
  };

  // 3. CARRIER ALLOCATION
  const carMatches: AllocationRule[] = [];
  const carWarnings: string[] = [];
  for (const r of activeRules("carrier")) {
    const c = r.conditions;
    if (c.pin_prefix && !pin.startsWith(c.pin_prefix.toUpperCase())) continue;
    if (c.state && !state.includes(c.state.toLowerCase())) continue;
    if (c.warehouse_id && c.warehouse_id !== proposedWarehouseId) continue;
    if (c.payment_mode && c.payment_mode !== "any" && c.payment_mode !== data.payment_mode)
      continue;
    if (c.min_weight_kg !== undefined && effectiveChargeableKg < c.min_weight_kg) continue;
    if (c.max_weight_kg !== undefined && effectiveChargeableKg > c.max_weight_kg) continue;
    if (c.min_invoice_paise !== undefined || c.max_invoice_paise !== undefined) {
      if (invoicePaise === null) {
        carWarnings.push(
          `Skipped INR invoice-value rule "${r.name}" because order invoices use ${invoiceCurrency}.`,
        );
        continue;
      }
      if (c.min_invoice_paise !== undefined && invoicePaise < c.min_invoice_paise) continue;
      if (c.max_invoice_paise !== undefined && invoicePaise > c.max_invoice_paise) continue;
    }
    carMatches.push(r);
  }
  const carWinner = carMatches[0] || null;
  const carConflicts =
    carMatches.length > 1
      ? carMatches
          .slice(1)
          .map(
            (r) =>
              `Lower-priority carrier rule "${r.name}" (priority ${r.priority}) also matched and was overridden by "${carWinner!.name}".`,
          )
      : [];

  // Optional live local quote evaluation (when order is ready & requested)
  let allQuotes: AllocationPreview["all_quotes"] = [];
  let recommendedQuote: AllocationPreview["proposed"]["recommended_quote"] = null;
  const deterministicCarrier =
    options?.manualCarrier ||
    carWinner?.action.carrier ||
    data.carrier ||
    "No preference";
  let proposedCarrier = deterministicCarrier;

  if (options?.includeQuotes !== false && order.status === "new" && whRow?.active) {
    try {
      const qRes = quoteShipment(
        db,
        user,
        { order_id: order.id, mode: "simulator" },
        Date.now(),
        { warehouse_id: proposedWarehouseId, packages: proposedPackages },
      );
      allQuotes = qRes.quotes.map((q) => ({
        id: q.id,
        carrier: q.carrier,
        service: q.service,
        price_paise: q.price_paise,
        chargeable_kg: q.chargeable_kg,
        eta_days: q.eta_days,
        available: q.available,
        provenance: q.reason.startsWith("User-entered rate card")
          ? "manual_rate_card"
          : "local_simulator",
        reason: q.reason,
        expires_at: q.expires_at,
      }));
      const avail = allQuotes.filter((q) => q.available && q.id);
      if (avail.length === 0) {
        carWarnings.push(
          "No available or manual rate-card service for this lane/weight.",
        );
      } else {
        const strategy: CarrierStrategy =
          options?.strategyOverride ||
          (options?.manualCarrier ? "preferred" : carWinner?.action.strategy || "cheapest");
        const pickByMetric = (pool: typeof avail, metric: "cheapest" | "fastest" | "balanced") => {
          const minPrice = Math.max(1, Math.min(...pool.map((x) => x.price_paise)));
          const minDays = Math.max(1, Math.min(...pool.map((x) => x.eta_days)));
          const score = (x: (typeof pool)[number]) =>
            metric === "cheapest"
              ? x.price_paise
              : metric === "fastest"
                ? x.eta_days
                : x.price_paise / minPrice + x.eta_days / minDays;
          return [...pool].sort(
            (a, b) =>
              score(a) - score(b) ||
              a.price_paise - b.price_paise ||
              a.carrier.localeCompare(b.carrier),
          )[0];
        };

        let chosen: (typeof avail)[number] | undefined;
        const serviceKw = carWinner?.action.service_keyword?.toLowerCase() || "";
        const matchService = (pool: typeof avail) => {
          if (!serviceKw) return pool;
          const narrowed = pool.filter((q) =>
            q.service.toLowerCase().includes(serviceKw),
          );
          return narrowed.length ? narrowed : pool;
        };

        if (options?.manualCarrier) {
          const manualPool = avail.filter((q) => q.carrier === options.manualCarrier);
          chosen = manualPool.length
            ? pickByMetric(manualPool, "cheapest")
            : undefined;
          if (!chosen) {
            carWarnings.push(
              `Manual carrier "${options.manualCarrier}" has no available service for this order.`,
            );
          }
        } else if (strategy === "preferred" || strategy === "fallback") {
          const chain = [
            ...(carWinner?.action.carrier ? [carWinner.action.carrier] : []),
            ...(carWinner?.action.fallback_carriers || []),
          ];
          for (const candidateCarrier of chain) {
            const cPool = matchService(
              avail.filter((q) => q.carrier === candidateCarrier),
            );
            if (cPool.length) {
              chosen = pickByMetric(cPool, "cheapest");
              if (
                carWinner?.action.carrier &&
                candidateCarrier !== carWinner.action.carrier
              ) {
                carWarnings.push(
                  `Primary carrier "${carWinner.action.carrier}" unavailable; fell back to "${candidateCarrier}".`,
                );
              }
              break;
            }
          }
          if (!chosen) {
            chosen = pickByMetric(avail, "cheapest");
            carWarnings.push(
              "None of the rule's preferred/fallback carriers were available; fell back to lowest available estimate (not verified carrier serviceability).",
            );
          }
        } else {
          chosen = pickByMetric(matchService(avail), strategy);
        }

        if (chosen) {
          proposedCarrier = chosen.carrier;
          recommendedQuote = {
            id: chosen.id,
            carrier: chosen.carrier,
            service: chosen.service,
            price_paise: chosen.price_paise,
            chargeable_kg: chosen.chargeable_kg,
            eta_days: chosen.eta_days,
            provenance: chosen.provenance,
            reason: chosen.reason,
            expires_at: chosen.expires_at,
          };
        }
      }
    } catch (err) {
      if (err instanceof InputError) carWarnings.push(err.message);
      else throw err;
    }
  }

  const carStage: RuleEvaluationStage = {
    stage: "carrier",
    matched: Boolean(carWinner),
    winner: carWinner
      ? {
          id: carWinner.id,
          name: carWinner.name,
          priority: carWinner.priority,
          revision: carWinner.revision,
        }
      : null,
    reason: options?.manualCarrier
      ? `Manual carrier override: "${options.manualCarrier}".`
      : carWinner
        ? `Matched "${carWinner.name}" (priority ${carWinner.priority}, strategy: ${carWinner.action.strategy || "preferred"}) → ${proposedCarrier}.`
        : recommendedQuote
          ? `No carrier rule matched; recommended ${shippingLabel(recommendedQuote.carrier)} (${shippingLabel(recommendedQuote.service)}) via ${recommendedQuote.provenance === "manual_rate_card" ? "manual rate card" : "estimated rates"}.`
          : `No carrier rule matched; keeping order preference "${data.carrier}".`,
    conflicts: carConflicts,
    warnings: carWarnings,
  };

  for (const w of [...whWarnings, ...pkgWarnings, ...carWarnings]) warnings.push(w);

  const previewToken = createHash("sha256")
    .update(
      JSON.stringify({
        order_id: order.id,
        order_revision: order.revision,
        warehouse_id: proposedWarehouseId,
        warehouse_revision: whRow?.revision || 0,
        pkg_catalog_rev: pkgCatalogRev,
        wh_winner: whStage.winner,
        pkg_winner: pkgStage.winner,
        car_winner: carStage.winner,
        proposedCarrier,
        service: recommendedQuote?.service,
        price: recommendedQuote?.price_paise,
        proposedPackages,
      }),
    )
    .digest("hex");

  return {
    order_id: order.id,
    order_reference: order.reference,
    order_revision: order.revision,
    preview_token: previewToken,
    stages: {
      warehouse: whStage,
      package: pkgStage,
      carrier: carStage,
    },
    proposed: {
      warehouse_id: proposedWarehouseId,
      warehouse_name: whRow?.name || "",
      warehouse_revision: whRow?.revision || 0,
      packages: proposedPackages,
      carrier: proposedCarrier,
      recommended_quote: recommendedQuote,
    },
    all_quotes: allQuotes,
    warnings,
  };
}

export function applyAllocationPreview(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const orderId = text(v.order_id, "Order ID");
  const expectedToken = text(v.preview_token, "Preview token", 128);
  const manualCarrier = text(v.manual_carrier ?? "", "Manual carrier", 40, false);

  return transaction(db, () => {
    const fresh = evaluateAllocation(db, user, orderId, {
      manualCarrier: manualCarrier || undefined,
      includeQuotes: v.include_quotes !== false,
    });
    if (fresh.preview_token !== expectedToken) {
      throw new InputError(
        "Order, pickup location, package profile, rates, or allocation rules changed since preview. Preview again before applying.",
        409,
      );
    }
    const order = getOrder(db, user, orderId);
    const nextData: OrderData = {
      ...(order.details as OrderData),
      warehouse_id: fresh.proposed.warehouse_id,
      packages: fresh.proposed.packages,
      carrier: (simulatorCarriers as readonly string[]).includes(
        fresh.proposed.carrier,
      )
        ? fresh.proposed.carrier
        : (order.details as OrderData).carrier,
    };
    saveOrder(
      db,
      user,
      { ...nextData, revision: order.revision },
      order.id,
    );
    const winners = [
      fresh.stages.warehouse.winner?.name,
      fresh.stages.package.winner?.name,
      fresh.stages.carrier.winner?.name,
    ]
      .filter(Boolean)
      .join(", ");
    db.prepare(
      "INSERT INTO order_events(order_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
    ).run(
      order.id,
      user.id,
      "allocation_applied",
      winners ? `Applied rules: ${winners}` : "Applied allocation preview",
      Date.now(),
    );
    return {
      order_id: order.id,
      revision: order.revision + 1,
      applied: fresh.proposed,
      message: `Allocation applied to ${order.reference}. Review quotes before booking.`,
    };
  });
}
