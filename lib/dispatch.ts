import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  record,
  text,
  writable,
  transaction,
  getOrder,
  saveOrder,
  changeOrder,
  validateOrder,
  money,
  moneyTotal,
  shippingDetails,
  type OrderData,
  type OrderInvoice,
  type Parcel,
} from "./orders.ts";
import { profiles } from "./rate-cards.ts";
import {
  quoteShipment,
  requireSimulator,
  bookShipment,
  replayTracking,
  parseTrackingTimestamp,
  getShipment,
} from "./shipping.ts";
import { integer, staffOnly } from "./operations.ts";
import { replayExternalTracking } from "./external-tracking.ts";

function readyOrder(
  db: DatabaseSync,
  user: User,
  id: string,
  revision: unknown,
) {
  const order = getOrder(db, user, id);
  if (order.revision !== Number(revision))
    throw new InputError("Order changed. Reload.", 409);
  if (
    !["new", "unprocessed"].includes(order.status) ||
    db
      .prepare(
        "SELECT id FROM shipments WHERE order_id=? AND status<>'cancelled'",
      )
      .get(id)
  )
    throw new InputError(
      "Only unbooked new/unprocessed orders can be prepared.",
      409,
    );
  return { ...order, details: validateOrder(db, user, order.details).data };
}
export function packingPlan(
  db: DatabaseSync,
  user: User,
  input: unknown,
  commit = false,
) {
  writable(user);
  const v = record(input),
    id = text(v.order_id, "Order");
  return transaction(db, () => {
    const order = readyOrder(db, user, id, v.revision),
      data = order.details,
      candidates = profiles(db, user, "packing").filter(
        (r) => r.active === 1 && r.customer_id === data.customer_id,
      ),
      packages: Parcel[] = [],
      used: string[] = [],
      warehouses = new Set<string>();
    const quantities = new Map<string, number>();
    for (const item of data.items)
      quantities.set(item.sku, (quantities.get(item.sku) || 0) + item.quantity);
    for (const [sku, quantity] of quantities) {
      const match = candidates.find(
        (r) =>
          r.config.sku === sku &&
          r.config.country === (data.shipping?.country || "IN") &&
          data.recipient.pincode
            .toUpperCase()
            .startsWith(r.config.prefix.toUpperCase()),
      );
      if (!match)
        throw new InputError(
          `No active packing rule for SKU ${sku || "(missing)"}. Configure every item before applying.`,
        );
      const c = match.config;
      if (c.warehouse_id) warehouses.add(c.warehouse_id);
      used.push(`${match.name} r${match.revision}`);
      for (let remaining = quantity; remaining > 0; remaining -= c.units) {
        const weight =
          (Math.min(remaining, c.units) * Math.round(c.unit_weight * 1000) +
            Math.round(c.tare * 1000)) /
          1000;
        if (weight > c.max_kg)
          throw new InputError("Planned box exceeds maximum weight.");
        packages.push({
          weight: String(weight),
          length: String(c.length),
          width: String(c.width),
          height: String(c.height),
        });
        if (packages.length > 20)
          throw new InputError(
            "Plan exceeds 20 packages; split the order first.",
          );
      }
    }
    if (warehouses.size > 1)
      throw new InputError(
        "Matching SKU rules allocate different warehouses. Split the order or align the rules.",
      );
    const next = {
      ...data,
      packages,
      warehouse_id: [...warehouses][0] || data.warehouse_id,
    };
    validateOrder(db, user, next);
    const token = createHash("sha256")
      .update(JSON.stringify({ next, used, revision: order.revision }))
      .digest("hex");
    if (commit) {
      if (v.token !== token)
        throw new InputError(
          "Plan changed. Preview again before applying.",
          409,
        );
      saveOrder(db, user, { ...next, revision: order.revision }, id);
    }
    const warehouse = db
      .prepare("SELECT name FROM warehouses WHERE id=?")
      .get(next.warehouse_id)!;
    return {
      token,
      packages,
      warehouse: String(warehouse.name),
      message: `${commit ? "Applied" : "Preview"}: ${packages.length} boxes; pickup ${warehouse.name}. ${used.join("; ")}. Based on supplied SKU capacities, not 3D packing.`,
    };
  });
}
function stripAssignedIdentifiers(d: OrderData): {
  clean: OrderData;
  cleared: string[];
} {
  const cleared: string[] = [];
  if (d.external_awb) cleared.push("pre-assigned AWB");
  if (
    d.ewaybill_no ||
    (d.invoices && d.invoices.some((inv) => inv.ewaybill_no))
  )
    cleared.push("e-waybill number");
  if (
    d.ewaybill_date ||
    (d.invoices && d.invoices.some((inv) => inv.ewaybill_date))
  )
    cleared.push("e-waybill date");
  const {
    parcel_reference: _parcelRef,
    external_awb: _externalAwb,
    ewaybill_no: _ewaybillNo,
    ewaybill_date: _ewaybillDate,
    invoices: rawInvoices,
    ...rest
  } = d;
  const cleanInvoices = rawInvoices?.map(
    ({ ewaybill_no: _eNo, ewaybill_date: _eDate, ...inv }) => inv,
  );
  return {
    clean: {
      ...rest,
      ...(cleanInvoices ? { invoices: cleanInvoices } : {}),
    },
    cleared,
  };
}

function normalizedSourceInvoices(order: {
  amount_paise: number;
  details: OrderData;
}): OrderInvoice[] {
  const d = order.details;
  const fallbackCurrency = d.shipping?.currency || "INR";
  if (d.invoices && d.invoices.length > 0) {
    return d.invoices.map((inv) => ({
      ...inv,
      amount_paise: inv.amount_paise ?? money(inv.amount, "Invoice value"),
      currency: inv.currency || fallbackCurrency,
    }));
  }
  return [
    {
      invoice_number: d.invoice_number,
      invoice_date: d.invoice_date,
      amount: (order.amount_paise / 100).toFixed(2),
      amount_paise: order.amount_paise,
      currency: fallbackCurrency,
      ...(d.ewaybill_no ? { ewaybill_no: d.ewaybill_no } : {}),
      ...(d.ewaybill_date ? { ewaybill_date: d.ewaybill_date } : {}),
    },
  ];
}

export function duplicatedOrderIdentifiers(
  db: DatabaseSync,
  user: User,
  customerId = user.customer_id,
  page = 1,
) {
  // Keep both filtering and grouping in SQLite. Only return a page of matching records.
  return db.prepare(
    `WITH identifiers AS (
       SELECT o.id, o.reference, o.status, o.creation_seq, j.key AS field, trim(j.value) AS value
       FROM orders o, json_each(o.details) j
       WHERE o.customer_id=? AND (o.customer_id=? OR ? IS NULL)
         AND j.key IN ('external_awb', 'ewaybill_no') AND trim(j.value)<>''
     ), counted AS (
       SELECT *, count(*) OVER (PARTITION BY field, lower(value)) AS copies
       FROM identifiers
     )
     SELECT id, reference, status, field, value, copies FROM counted WHERE copies>1
     ORDER BY field, lower(value), creation_seq DESC, id LIMIT 26 OFFSET ?`,
  ).all(customerId ?? null, user.customer_id ?? null, user.customer_id ?? null, (page - 1) * 25);
}

export function transformOrder(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input),
    kind = text(v.kind, "Transformation");
  return transaction(db, () => {
    if (!Array.isArray(v.sources) || !v.sources.length || v.sources.length > 20)
      throw new InputError("Choose 1–20 source orders.");
    const sources = v.sources.map((raw) => {
      const r = record(raw);
      return readyOrder(db, user, text(r.id, "Source order"), r.revision);
    });
    if (new Set(sources.map((s) => s.id)).size !== sources.length)
      throw new InputError("Duplicate source order.");
    const first = sources[0],
      data = first.details;
    const outputs: OrderData[] = [];
    const clearedSet = new Set<string>();
    if (kind === "split") {
      if (
        sources.length !== 1 ||
        !Array.isArray(v.quantities) ||
        v.quantities.length !== data.items.length
      )
        throw new InputError(
          "Split one order with a quantity for each product.",
        );
      const quantities = v.quantities.map((n, i) =>
        integer(n, `Item ${i + 1} quantity`, 0, data.items[i].quantity),
      );
      const itemsA = data.items.flatMap((i, n) =>
          quantities[n] ? [{ ...i, quantity: quantities[n] }] : [],
        ),
        itemsB = data.items.flatMap((i, n) =>
          i.quantity > quantities[n]
            ? [{ ...i, quantity: i.quantity - quantities[n] }]
            : [],
        );
      if (!itemsA.length || !itemsB.length)
        throw new InputError("Both split orders must contain products.");
      if (!Array.isArray(v.packages_a) || !Array.isArray(v.packages_b))
        throw new InputError("Supply measured packages for both split orders.");
      const { clean, cleared } = stripAssignedIdentifiers(data);
      for (const label of cleared) clearedSet.add(label);
      const srcInvoices = normalizedSourceInvoices(first);
      const sourceInvoiceTotal = srcInvoices.reduce(
        (sum, inv) => sum + (inv.amount_paise ?? money(inv.amount)),
        0,
      );
      const itemsATotal = itemsA.reduce(
        (sum, it) => sum + money(it.price) * it.quantity,
        0,
      );
      const itemsBTotal = itemsB.reduce(
        (sum, it) => sum + money(it.price) * it.quantity,
        0,
      );
      let invoicesA: OrderInvoice[];
      let invoicesB: OrderInvoice[];
      if (Array.isArray(v.invoices_a) || Array.isArray(v.invoices_b)) {
        if (!Array.isArray(v.invoices_a) || !Array.isArray(v.invoices_b) || !v.invoices_a.length || !v.invoices_b.length)
          throw new InputError("Supply explicit invoice allocations for both split orders.");
        const parseChildInvoices = (rawList: unknown[], label: string): OrderInvoice[] =>
          rawList.map((rawInv, idx) => {
            const inv = record(rawInv);
            const paise = moneyTotal(inv.amount, `${label} invoice ${idx + 1} value`);
            if (inv.ewaybill_no || inv.ewaybill_date) {
              clearedSet.add("e-waybill number");
            }
            return {
              invoice_number: text(inv.invoice_number, `${label} invoice ${idx + 1} number`, 60),
              invoice_date: text(inv.invoice_date, `${label} invoice ${idx + 1} date`, 10),
              amount: (paise / 100).toFixed(2),
              amount_paise: paise,
              currency: srcInvoices[0].currency || "INR",
              ...(inv.reference_note
                ? { reference_note: text(inv.reference_note, "Invoice reference", 120, false) }
                : {}),
            };
          });
        invoicesA = parseChildInvoices(v.invoices_a, "First split");
        invoicesB = parseChildInvoices(v.invoices_b, "Second split");
        const sumA = invoicesA.reduce((s, inv) => s + (inv.amount_paise ?? 0), 0);
        const sumB = invoicesB.reduce((s, inv) => s + (inv.amount_paise ?? 0), 0);
        if (sumA + sumB !== sourceInvoiceTotal)
          throw new InputError(
            "Split invoice totals must add up exactly to the original order invoice total.",
          );
      } else if (srcInvoices.length > 1) {
        throw new InputError(
          "Multi-invoice orders require explicit invoice allocation (invoices_a and invoices_b) when splitting.",
        );
      } else {
        const baseInv = srcInvoices[0];
        const basePaise =
          baseInv.amount_paise ?? moneyTotal(baseInv.amount, "Invoice value");
        const combinedItems = itemsATotal + itemsBTotal;
        const allocA =
          combinedItems > 0
            ? Math.round((basePaise * itemsATotal) / combinedItems)
            : Math.ceil(basePaise / 2);
        const allocB = basePaise - allocA;
        invoicesA = [
          {
            invoice_number: baseInv.invoice_number,
            invoice_date: baseInv.invoice_date,
            amount: (allocA / 100).toFixed(2),
            amount_paise: allocA,
            currency: baseInv.currency,
          },
        ];
        invoicesB = [
          {
            invoice_number: baseInv.invoice_number,
            invoice_date: baseInv.invoice_date,
            amount: (allocB / 100).toFixed(2),
            amount_paise: allocB,
            currency: baseInv.currency,
          },
        ];
      }
      // Allocate COD override proportionally so splitting never duplicates collection amount.
      let codA: string | undefined;
      let codB: string | undefined;
      if (clean.payment_mode === "cod" && clean.cod_amount) {
        const srcCod = moneyTotal(clean.cod_amount, "COD collection amount");
        const combinedItems = itemsATotal + itemsBTotal;
        const partA =
          combinedItems > 0
            ? Math.round((srcCod * itemsATotal) / combinedItems)
            : Math.ceil(srcCod / 2);
        const partB = srcCod - partA;
        if (partA <= 0 || partB <= 0)
          throw new InputError(
            "Split COD collection amount cannot allocate zero to a child order.",
          );
        codA = (partA / 100).toFixed(2);
        codB = (partB / 100).toFixed(2);
      }
      const { cod_amount: _origCod, ...cleanNoCod } = clean;
      outputs.push(
        {
          ...cleanNoCod,
          ...(codA ? { cod_amount: codA } : {}),
          reference: text(v.reference_a, "First reference", 60),
          items: itemsA,
          packages: v.packages_a as Parcel[],
          invoices: invoicesA,
          invoice_number: invoicesA[0].invoice_number,
          invoice_date: invoicesA[0].invoice_date,
        },
        {
          ...cleanNoCod,
          ...(codB ? { cod_amount: codB } : {}),
          reference: text(v.reference_b, "Second reference", 60),
          items: itemsB,
          packages: v.packages_b as Parcel[],
          invoices: invoicesB,
          invoice_number: invoicesB[0].invoice_number,
          invoice_date: invoicesB[0].invoice_date,
        },
      );
      const sourceDeclared = data.shipping
        ? money(data.shipping.declared_value || "0", "Declared value")
        : 0;
      const isInternational = Boolean(
        data.shipping?.country && data.shipping.country !== "IN",
      );
      if (isInternational || sourceDeclared > 0) {
        const declaredA = text(v.declared_a, "First declared value", 12),
          declaredB = text(v.declared_b, "Second declared value", 12);
        // Split declarations explicitly for any positive declaration; never duplicate the source declaration.
        if (
          money(declaredA, "First declared value") +
            money(declaredB, "Second declared value") !==
          sourceDeclared
        )
          throw new InputError(
            "Split declared values must add up to the original.",
          );
        const baseShipping = shippingDetails(data.shipping);
        outputs[0].shipping = { ...baseShipping, declared_value: declaredA };
        outputs[1].shipping = { ...baseShipping, declared_value: declaredB };
      }
    } else if (kind === "merge") {
      if (sources.length < 2)
        throw new InputError("Select at least two orders to merge.");
      const sameBy = (
        extract: (d: OrderData) => string,
        message: string,
      ) => {
        const expected = extract(data);
        if (sources.some((s) => extract(s.details) !== expected))
          throw new InputError(message);
      };
      sameBy(
        (d) => d.customer_id,
        "Merge requires the same customer.",
      );
      sameBy(
        (d) => d.warehouse_id,
        "Merge requires the same pickup warehouse.",
      );
      sameBy(
        (d) => JSON.stringify([d.rto_address_id, d.rto_address, d.seller_override]),
        "Merge requires the same return address and seller.",
      );
      sameBy(
        (d) => JSON.stringify(d.recipient),
        "Merge requires the same recipient address and contact.",
      );
      sameBy(
        (d) => d.payment_mode,
        "Merge requires the same payment mode.",
      );
      sameBy(
        (d) => d.shipment_type || "parcel",
        "Merge requires the same shipment type (parcel or document).",
      );
      sameBy(
        (d) => d.carrier,
        "Merge requires the same carrier preference.",
      );
      sameBy(
        (d) => d.store_name || "",
        "Merge requires the same store name.",
      );
      sameBy(
        (d) => d.external_awb || "",
        "Merge cannot combine orders with conflicting pre-assigned AWB values.",
      );
      sameBy(
        (d) => d.ewaybill_no || "",
        "Merge cannot combine orders with conflicting e-waybill numbers.",
      );
      sameBy(
        (d) => d.ewaybill_date || "",
        "Merge cannot combine orders with conflicting e-waybill dates.",
      );
      sameBy(
        (d) =>
          JSON.stringify({
            ...shippingDetails(d.shipping),
            declared_value: "",
          }),
        "Merge requires matching shipping country, currency, customs and appointment details.",
      );
      // Merge invoices across sources without losing any invoice or mixing currencies.
      const mergedInvoiceMap = new Map<string, OrderInvoice>();
      let mergedCurrency = "";
      for (const s of sources) {
        for (const inv of normalizedSourceInvoices(s)) {
          if (mergedCurrency && mergedCurrency !== inv.currency)
            throw new InputError("Merge cannot combine incompatible invoice currencies.");
          mergedCurrency = inv.currency;
          if (inv.ewaybill_no) clearedSet.add("e-waybill number");
          if (inv.ewaybill_date) clearedSet.add("e-waybill date");
          const invKey = inv.invoice_number.toLowerCase();
          const existingInv = mergedInvoiceMap.get(invKey);
          if (existingInv) {
            if (existingInv.invoice_date !== inv.invoice_date)
              throw new InputError(
                `Merge found conflicting dates for duplicate invoice number "${inv.invoice_number}".`,
              );
            const combinedPaise =
              (existingInv.amount_paise ?? money(existingInv.amount)) +
              (inv.amount_paise ?? money(inv.amount));
            mergedInvoiceMap.set(invKey, {
              ...existingInv,
              amount_paise: combinedPaise,
              amount: (combinedPaise / 100).toFixed(2),
            });
          } else {
            const { ewaybill_no: _en, ewaybill_date: _ed, ...cleanInv } = inv;
            mergedInvoiceMap.set(invKey, cleanInv);
          }
        }
      }
      const mergedInvoices = [...mergedInvoiceMap.values()];
      if (mergedInvoices.length > 20)
        throw new InputError("Merged order exceeds the 20-invoice limit.");
      const notes = [
        ...new Set(sources.map((s) => s.details.notes).filter(Boolean)),
      ].join("; ");
      if (notes.length > 500)
        throw new InputError(
          "Combined notes exceed 500 characters. Resolve source notes before merging.",
        );
      const { clean, cleared } = stripAssignedIdentifiers(data);
      for (const label of cleared) clearedSet.add(label);
      const hasCodOverride =
        clean.payment_mode === "cod" &&
        sources.some((s) => Boolean(s.details.cod_amount));
      const mergedCodPaise = hasCodOverride
        ? sources.reduce(
            (sum, s) =>
              sum +
              (s.details.cod_amount
                ? moneyTotal(s.details.cod_amount, "COD collection amount")
                : s.amount_paise),
            0,
          )
        : 0;
      const { cod_amount: _mergedBaseCod, ...cleanMerged } = clean;
      outputs.push({
        ...cleanMerged,
        ...(hasCodOverride ? { cod_amount: (mergedCodPaise / 100).toFixed(2) } : {}),
        notes,
        reference: text(v.reference, "Merged reference", 60),
        items: sources.flatMap((s) => s.details.items),
        packages: sources.flatMap((s) => s.details.packages),
        invoices: mergedInvoices,
        invoice_number: mergedInvoices[0].invoice_number,
        invoice_date: mergedInvoices[0].invoice_date,
      });
      if (sources.some((s) => s.details.shipping))
        outputs[0].shipping = {
          ...shippingDetails(data.shipping),
          declared_value: (
            sources.reduce(
              (sum, s) =>
                sum + money(s.details.shipping?.declared_value || "0"),
              0,
            ) / 100
          ).toFixed(2),
        };
    } else throw new InputError("Choose split or merge.");
    for (const output of outputs) validateOrder(db, user, output);
    const ids = outputs.map((output) =>
      saveOrder(db, user, { ...output, order_source: "transform" }),
    );
    for (const source of sources) {
      changeOrder(
        db,
        user,
        source.id,
        "cancel",
        source.revision,
        `${kind} into ${outputs.map((o) => o.reference).join(", ")}`.slice(
          0,
          250,
        ),
      );
      for (const target of ids)
        db.prepare("INSERT INTO order_links VALUES (?,?,?,?)").run(
          source.id,
          target,
          kind,
          Date.now(),
        );
    }
    const clearedNote = clearedSet.size
      ? ` Cleared ${[...clearedSet].join(", ")} from replacements (retained on cancelled source); reassign if needed.`
      : "";
    return {
      message: `${kind} complete. Source orders retained as cancelled; replacement orders ready for preparation.${clearedNote}`,
      results: ids.map((id, i) => ({
        id,
        status: "created",
        message: outputs[i].reference,
      })),
    };
  });
}

export function bulkQuotes(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  const strategy = text(v.strategy ?? "cheapest", "Strategy");
  if (!["cheapest", "fastest", "balanced"].includes(strategy))
    throw new InputError("Unknown allocation strategy.");
  if (!Array.isArray(v.orders) || !v.orders.length || v.orders.length > 500)
    throw new InputError("Select 1–500 orders.");
  return v.orders.map((raw) => {
    let id = "Invalid order";
    try {
      id = text(raw, "Order");
      const result = quoteShipment(db, user, { order_id: id }),
        choices = result.quotes.filter((q) => q.available && q.id);
      if (!choices.length)
        throw new InputError("No available simulated service.");
      const minPrice = Math.max(
          1,
          Math.min(...choices.map((q) => q.price_paise)),
        ),
        minDays = Math.min(...choices.map((q) => q.eta_days));
      const score = (q: (typeof choices)[number]) =>
        strategy === "cheapest"
          ? q.price_paise
          : strategy === "fastest"
            ? q.eta_days
            : q.price_paise / minPrice + q.eta_days / minDays;
      choices.sort(
        (a, b) =>
          score(a) - score(b) ||
          a.price_paise - b.price_paise ||
          a.carrier.localeCompare(b.carrier),
      );
      return {
        id,
        reference: result.snapshot.reference,
        status: "ready",
        quote: choices[0],
        message: choices[0].reason,
      };
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return {
        id,
        reference: "",
        status: "error",
        quote: null,
        message: error.message,
      };
    }
  });
}
export function bulkBook(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  if (!Array.isArray(v.rows) || !v.rows.length || v.rows.length > 500)
    throw new InputError("Confirm 1–500 prepared quotes.");
  return {
    results: v.rows.map((raw, index) => {
      let id = `Entry ${index + 1}`;
      try {
        const r = record(raw);
        id = text(r.quote_id, "Quote");
        const result = bookShipment(db, user, r);
        return {
          id: result.id || id,
          status: result.state,
          booking_ref: result.booking_ref,
          price_paise: result.price_paise,
          message: result.message,
        };
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return { id, status: "error", message: error.message };
      }
    }),
    message:
      "Batch processed. Results are per shipment; retry with the same prepared batch to recover bookings.",
  };
}
export function trackingImport(
  db: DatabaseSync,
  user: User,
  input: unknown,
  commit = false,
) {
  staffOnly(user);
  const v = record(input);
  if (!Array.isArray(v.rows) || !v.rows.length || v.rows.length > 1000)
    throw new InputError("Import 1–1,000 tracking rows.");
  const rows = v.rows;
  const processRows = () => ({
    results: rows.map((raw, index) => {
      let id = `Row ${index + 1}`;
      try {
        const r = record(raw),
          awb = text(r.awb, "Waybill", 80),
          carrierFilter = text(r.carrier ?? "", "Carrier", 60, false),
          accountFilter = text(r.account_ref ?? "", "Carrier account", 60, false),
          requestedCustomer = text(r.customer_id ?? "", "Customer ID", 80, false);
        if (user.customer_id && requestedCustomer && requestedCustomer !== user.customer_id) {
          throw new InputError("Customer-scoped users cannot target another customer's waybills.", 403);
        }
        const effectiveCustomer = user.customer_id || requestedCustomer || "";
        id = awb;
        parseTrackingTimestamp(r.occurred_at, true);

        // Simulator waybills never belong to an external carrier account.
        const simMatches = accountFilter ? [] : db
          .prepare(
            `SELECT s.id, s.carrier FROM shipments s JOIN orders o ON o.id=s.order_id
             WHERE lower(COALESCE(s.awb,''))=lower(?)
             ${carrierFilter ? "AND lower(s.carrier)=lower(?)" : ""}
             ${effectiveCustomer ? "AND o.customer_id=?" : ""}`,
          )
          .all(
            awb,
            ...(carrierFilter ? [carrierFilter] : []),
            ...(effectiveCustomer ? [effectiveCustomer] : []),
          ) as { id: string; carrier: string }[];

        const extMatches = db
          .prepare(
            `SELECT id, carrier, account_ref FROM external_shipments
             WHERE lower(awb)=lower(?)
             ${carrierFilter ? "AND lower(carrier)=lower(?)" : ""}
             ${accountFilter ? "AND lower(account_ref)=lower(?)" : ""}
             ${effectiveCustomer ? "AND customer_id=?" : ""}`,
          )
          .all(
            awb,
            ...(carrierFilter ? [carrierFilter] : []),
            ...(accountFilter ? [accountFilter] : []),
            ...(effectiveCustomer ? [effectiveCustomer] : []),
          ) as { id: string; carrier: string; account_ref: string }[];

        const totalMatches = simMatches.length + extMatches.length;
        if (totalMatches === 0) throw new InputError("Waybill not found.", 404);
        if (totalMatches > 1) {
          const hints = ["carrier"];
          if (extMatches.length > 1) hints.push("account_ref");
          if (!user.customer_id) hints.push("customer_id");
          throw new InputError(
            `Ambiguous waybill "${awb}" matched ${totalMatches} records across carriers/accounts/customers. Supply ${hints.join(", ")} to disambiguate.`,
            409,
          );
        }

        const result =
          simMatches.length === 1
            ? (() => {
                getShipment(db, user, simMatches[0].id);
                return replayTracking(db, user, { ...r, id: simMatches[0].id });
              })()
            : replayExternalTracking(db, user, { ...r, id: extMatches[0].id });

        return {
          id,
          status: commit ? "saved" : "valid",
          message: commit
            ? result.message
            : "Preview: " + result.message + " No event saved.",
        };
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return { id, status: "error", message: error.message };
      }
    }),
    message: commit
      ? "Tracking file processed locally."
      : "Preview only. Confirm to save valid rows.",
  });
  if (commit) return processRows();
  // Validate the whole file in order so duplicate/conflicting rows see earlier
  // preview rows, then discard every event, status and exception mutation.
  db.exec("SAVEPOINT tracking_file_preview");
  try {
    return processRows();
  } finally {
    db.exec("ROLLBACK TO tracking_file_preview; RELEASE tracking_file_preview");
  }
}
