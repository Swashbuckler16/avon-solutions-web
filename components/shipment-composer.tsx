"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  ChevronUp,
  Plus,
  RefreshCw,
  Trash2,
  Truck,
  Wand2,
} from "lucide-react";
import type { ComposerCard } from "@/lib/composer";
import type { AllocationPreview } from "@/lib/allocation";
import type { PackageProfile, SavedAddress } from "@/lib/catalogs";
import type { Customer, Warehouse } from "@/lib/orders";
import type { TripSummary } from "@/lib/trips";
import { businessDate, carriers, customerLabel, packageWeights } from "@/lib/order-format";
import {
  formatINR,
  simulationNotice,
  simulatorCarriers,
} from "@/lib/shipping-format";
import { operation } from "./operations-forms";
import { Badge } from "./ui";

type CandidateRow = {
  id: string;
  reference: string;
  customer: string;
  customer_id: string | null;
  destination: string;
  status: string;
  payment_mode: string;
  amount_paise: number;
  synthetic: number;
};

type QuoteRow = {
  order_id: string;
  reference: string;
  eligibility: string;
  status: string;
  message: string;
  request_key: string | null;
  allocation: AllocationPreview | null;
  selected_quote_id: string | null;
  quotes: {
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
};

type QuoteBatchSummary = {
  total_selected: number;
  eligible_count: number;
  held_count: number;
  invalid_count: number;
  shipment_count: number;
  package_count: number;
  total_actual_kg: number;
  total_chargeable_kg: number;
  estimated_paise: number;
  cod_count: number;
  cod_paise: number;
  carriers: string[];
  warnings: string[];
};

type BookResultRow = {
  order_id: string;
  reference: string;
  quote_id: string;
  request_key: string;
  status: string;
  shipment_id: string | null;
  booking_ref: string | null;
  price_paise: number | null;
  message: string;
};

function batchContractStorageKey(userId: string, scopeCustomer: string) {
  return `avon_phase2_batch_contract:${userId}:${scopeCustomer}`;
}

export function ShipmentComposer({
  userId,
  scopeCustomer,
  scopeLabel,
  candidates,
  trips,
  customers,
  warehouses,
  addresses,
  packageProfiles,
  autoLoadContract = false,
  initialTripId = "",
}: {
  userId: string;
  scopeCustomer: string;
  scopeLabel: string;
  candidates: CandidateRow[];
  trips: TripSummary[];
  customers: Customer[];
  warehouses: Warehouse[];
  addresses: SavedAddress[];
  packageProfiles: PackageProfile[];
  autoLoadContract?: boolean;
  initialTripId?: string;
}) {
  const router = useRouter();
  const activeCustomers = customers.filter((c) => c.active);
  const [cards, setCards] = useState<ComposerCard[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    warehouse_id: string;
    rto_address_id: string;
    recipient_name: string;
    recipient_phone: string;
    recipient_address: string;
    recipient_city: string;
    recipient_state: string;
    recipient_pincode: string;
    weight: string;
    length: string;
    width: string;
    height: string;
    payment_mode: string;
    carrier: string;
    notes: string;
  } | null>(null);

  // Add-order / Add-another-shipment controls
  const [candidateSearch, setCandidateSearch] = useState("");
  const [candidateStatus, setCandidateStatus] = useState<"all" | "new" | "unprocessed">("all");
  const [tripToLoad, setTripToLoad] = useState(initialTripId);
  const [addNewOpen, setAddNewOpen] = useState(false);
  const [newForm, setNewForm] = useState({
    customer_id: activeCustomers[0]?.id || "",
    warehouse_id: "",
    rto_address_id: "",
    reference: "",
    recipient_name: "",
    recipient_phone: "",
    recipient_address: "",
    recipient_city: "",
    recipient_state: "",
    recipient_pincode: "",
    product_name: "",
    sku: "",
    quantity: "1",
    price: "499.00",
    invoice_number: "",
    invoice_date: businessDate(),
    weight: "0.5",
    length: "20",
    width: "15",
    height: "10",
    payment_mode: "prepaid",
    carrier: "No preference",
    notes: "",
  });

  // Bulk updates bar
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkPatch, setBulkPatch] = useState({
    warehouse_id: "",
    rto_address_id: "",
    package_id: "",
    carrier: "",
    payment_mode: "",
  });

  // Quoting & booking state
  const [customCarrier, setCustomCarrier] = useState("");
  const [customStrategy, setCustomStrategy] = useState("cheapest");
  const [quoteRows, setQuoteRows] = useState<Record<string, QuoteRow>>({});
  const [quoteSummary, setQuoteSummary] = useState<QuoteBatchSummary | null>(null);
  const [scenario, setScenario] = useState("success");
  const [confirmBook, setConfirmBook] = useState(false);
  const [bookResults, setBookResults] = useState<Record<string, BookResultRow>>({});

  const [contractNotice, setContractNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const loadedContractRef = useRef(false);

  // Load Phase 1 batch selection contract safely from untrusted sessionStorage.
  useEffect(() => {
    if (loadedContractRef.current) return;
    loadedContractRef.current = true;
    if (initialTripId) {
      void loadByTrip(initialTripId);
      return;
    }
    if (typeof window === "undefined") return;
    const key = batchContractStorageKey(userId, scopeCustomer);
    const raw = window.sessionStorage.getItem(key);
    if (!raw && !autoLoadContract) return;
    if (!raw) {
      setContractNotice(
        "No pending batch selection found for the current customer scope. Add orders below or select orders from the Orders worklist.",
      );
      return;
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw);
    } catch {
      window.sessionStorage.removeItem(key);
      setContractNotice("Discarded unreadable batch selection from browser storage.");
      return;
    }
    void (async () => {
      setBusy(true);
      setError("");
      try {
        const res = await operation<{
          cards: ComposerCard[];
          summary: {
            total: number;
            ready: number;
            held: number;
            invalid: number;
            pending: number;
            excluded: number;
            duplicates_removed: number;
          };
        }>("composer_load", {
          from_contract: true,
          version: parsed.version,
          scope_customer: parsed.scope_customer,
          order_ids: Array.isArray(parsed.order_ids) ? parsed.order_ids : [],
        });
        setCards(res.cards);
        setSelectedIds(
          res.cards
            .filter((c) => ["ready", "held"].includes(c.eligibility))
            .map((c) => c.order_id),
        );
        setContractNotice(
          `Checked ${res.summary.total} selected orders. Results: ${res.summary.ready} ready, ${res.summary.held} held, ${res.summary.invalid} invalid, ${res.summary.excluded} excluded.`,
        );
      } catch (err) {
        window.sessionStorage.removeItem(key);
        setError((err as Error).message);
      } finally {
        setBusy(false);
      }
    })();
  }, [autoLoadContract, initialTripId, scopeCustomer, userId]);

  async function loadOrderIds(ids: string[], replace = false) {
    if (!ids.length) return;
    setBusy(true);
    setError("");
    try {
      const mergedIds = replace
        ? ids
        : [...new Set([...cards.map((c) => c.order_id), ...ids])];
      const res = await operation<{
        cards: ComposerCard[];
        summary: { total: number; ready: number; held: number };
      }>("composer_load", { order_ids: mergedIds });
      setCards(res.cards);
      setSelectedIds((prev) => [
        ...new Set([
          ...prev,
          ...ids.filter((id) =>
            res.cards.some(
              (c) => c.order_id === id && ["ready", "held"].includes(c.eligibility),
            ),
          ),
        ]),
      ]);
      setQuoteSummary(null);
      setConfirmBook(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function loadByQuery() {
    const q = candidateSearch.trim();
    if (!q) return;
    setBusy(true);
    setError("");
    try {
      const res = await operation<{
        cards: ComposerCard[];
        summary: { total: number; ready: number; held: number };
      }>("composer_load", {
        query: q,
        status: candidateStatus === "all" ? undefined : candidateStatus,
      });
      if (!res.cards.length) {
        setStatusMsg(`No eligible orders matched "${q}" across all pages.`);
        return;
      }
      const existing = new Map(cards.map((c) => [c.order_id, c]));
      for (const c of res.cards) existing.set(c.order_id, c);
      const merged = [...existing.values()];
      setCards(merged);
      setSelectedIds((prev) => [
        ...new Set([
          ...prev,
          ...res.cards
            .filter((c) => ["ready", "held"].includes(c.eligibility))
            .map((c) => c.order_id),
        ]),
      ]);
      setQuoteSummary(null);
      setConfirmBook(false);
      setStatusMsg(
        `Loaded ${res.summary.total} matching order(s) across all pages (${res.summary.ready} ready, ${res.summary.held} held).`,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function loadByTrip(tripId: string) {
    if (!tripId) return;
    setBusy(true);
    setError("");
    try {
      const res = await operation<{
        cards: ComposerCard[];
        summary: { total: number; ready: number; held: number };
      }>("composer_load", { trip_id: tripId });
      setCards(res.cards);
      setSelectedIds(
        res.cards
          .filter((c) => ["ready", "held"].includes(c.eligibility))
          .map((c) => c.order_id),
      );
      setQuoteSummary(null);
      setConfirmBook(false);
      setStatusMsg(
        `Loaded ${res.summary.total} order(s) from trip (${res.summary.ready} ready, ${res.summary.held} held).`,
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function releaseHeld(targets: ComposerCard[]) {
    if (!targets.length) return;
    setBusy(true);
    setError("");
    try {
      const res = await operation<{
        message: string;
        results: { id: string; status: string; card: ComposerCard | null; message: string }[];
      }>("composer_release_held", {
        reason: "Explicitly released to ready in Multi-Shipment Composer",
        orders: targets.map((c) => ({ id: c.order_id, revision: c.revision })),
      });
      const updatedMap = new Map(
        res.results
          .filter((r) => r.card)
          .map((r) => [r.id, r.card as ComposerCard]),
      );
      setCards((prev) => prev.map((c) => updatedMap.get(c.order_id) || c));
      setStatusMsg(res.message);
      setQuoteSummary(null);
      setConfirmBook(false);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function startEdit(card: ComposerCard) {
    if (!card.details) return;
    const pkg = card.details.packages[0] || {
      weight: "0.5",
      length: "20",
      width: "15",
      height: "10",
    };
    setEditingId(card.order_id);
    setExpanded((e) => ({ ...e, [card.order_id]: true }));
    setEditDraft({
      warehouse_id: card.details.warehouse_id,
      rto_address_id: card.details.rto_address_id || (card.details.rto_address ? "keep-manual" : ""),
      recipient_name: card.details.recipient.name,
      recipient_phone: card.details.recipient.phone,
      recipient_address: card.details.recipient.address,
      recipient_city: card.details.recipient.city,
      recipient_state: card.details.recipient.state,
      recipient_pincode: card.details.recipient.pincode,
      weight: pkg.weight,
      length: pkg.length,
      width: pkg.width,
      height: pkg.height,
      payment_mode: card.details.payment_mode,
      carrier: card.details.carrier,
      notes: card.details.notes || "",
    });
  }

  async function saveCardEdit(card: ComposerCard) {
    if (!editDraft || !card.details) return;
    setBusy(true);
    setError("");
    try {
      const updatedPackages = card.details.packages.map((p, idx) =>
        idx === 0
          ? {
              ...p,
              weight: editDraft.weight,
              length: editDraft.length,
              width: editDraft.width,
              height: editDraft.height,
            }
          : p,
      );
      await operation("order", {
        ...card.details,
        warehouse_id: editDraft.warehouse_id,
        rto_address_id: editDraft.rto_address_id === "keep-manual" ? undefined : editDraft.rto_address_id || undefined,
        rto_address: editDraft.rto_address_id === "keep-manual" ? card.details.rto_address : undefined,
        recipient: {
          ...card.details.recipient,
          name: editDraft.recipient_name,
          phone: editDraft.recipient_phone,
          address: editDraft.recipient_address,
          city: editDraft.recipient_city,
          state: editDraft.recipient_state,
          pincode: editDraft.recipient_pincode,
        },
        packages: updatedPackages,
        payment_mode: editDraft.payment_mode,
        carrier: editDraft.carrier,
        notes: editDraft.notes,
        revision: card.revision,
      }, card.order_id);
      setEditingId(null);
      setEditDraft(null);
      await loadOrderIds(cards.map((c) => c.order_id), true);
      setStatusMsg(`Updated draft for ${card.reference}. Re-run quoting before booking.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddAnotherShipment(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await operation<{ id: string }>("order", {
        auto_reference: !newForm.reference.trim(),
        reference: newForm.reference.trim(),
        customer_id: newForm.customer_id,
        warehouse_id: newForm.warehouse_id,
        rto_address_id: newForm.rto_address_id || undefined,
        payment_mode: newForm.payment_mode,
        recipient: {
          name: newForm.recipient_name,
          phone: newForm.recipient_phone,
          address: newForm.recipient_address,
          city: newForm.recipient_city,
          state: newForm.recipient_state,
          pincode: newForm.recipient_pincode,
        },
        items: [
          {
            name: newForm.product_name,
            sku: newForm.sku,
            hsn: "",
            quantity: Number(newForm.quantity) || 1,
            price: newForm.price,
          },
        ],
        packages: [
          {
            weight: newForm.weight,
            length: newForm.length,
            width: newForm.width,
            height: newForm.height,
          },
        ],
        invoice_number: newForm.invoice_number,
        invoice_date: newForm.invoice_date,
        carrier: newForm.carrier,
        notes: newForm.notes,
      });
      setAddNewOpen(false);
      setNewForm((f) => ({
        ...f,
        reference: "",
        invoice_number: "",
        recipient_name: "",
        recipient_phone: "",
        recipient_address: "",
      }));
      await loadOrderIds([res.id]);
      setStatusMsg("Created underlying order draft and added shipment card.");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleBulkUpdate(e: React.FormEvent) {
    e.preventDefault();
    const targetCards = cards.filter(
      (c) =>
        selectedIds.includes(c.order_id) &&
        ["ready", "held", "invalid"].includes(c.eligibility),
    );
    if (!targetCards.length) {
      setError("Select at least one editable shipment card for bulk update.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await operation<{
        message: string;
        results: {
          id: string;
          reference: string;
          status: string;
          card: ComposerCard | null;
          message: string;
        }[];
      }>("composer_bulk_update", {
        orders: targetCards.map((c) => ({ id: c.order_id, revision: c.revision })),
        patch: bulkPatch,
      });
      const updated = new Map(
        res.results
          .filter((r) => r.card)
          .map((r) => [r.id, r.card as ComposerCard]),
      );
      setCards((prev) => prev.map((c) => updated.get(c.order_id) || c));
      const failed = res.results.filter((r) => r.status === "error");
      setStatusMsg(
        res.message +
          (failed.length
            ? " Errors: " + failed.map((f) => `${f.reference}: ${f.message}`).join("; ")
            : ""),
      );
      setQuoteSummary(null);
      setConfirmBook(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const lastQuoteMode = useRef<"rules" | "custom">("rules");
  const quoteSeq = useRef(0);

  async function runQuoteBatch(quoteMode: "rules" | "custom") {
    if (!selectedIds.length) {
      setError("Select at least one shipment card to quote.");
      return;
    }
    const seq = ++quoteSeq.current;
    const requestedIds = [...selectedIds];
    setBusy(true);
    setError("");
    setConfirmBook(false);
    try {
      const res = await operation<{
        rows: QuoteRow[];
        summary: QuoteBatchSummary;
      }>("composer_quote_batch", {
        quote_mode: quoteMode,
        strategy: quoteMode === "custom" ? customStrategy : undefined,
        manual_carrier: quoteMode === "custom" ? customCarrier : undefined,
        order_ids: requestedIds,
        mode: "simulator",
      });
      if (seq !== quoteSeq.current) return;
      lastQuoteMode.current = quoteMode;
      const nextMap: Record<string, QuoteRow> = {};
      for (const r of res.rows) nextMap[r.order_id] = r;
      setQuoteRows(nextMap);
      setQuoteSummary(res.summary);
      setStatusMsg(
        `${quoteMode === "rules" ? "Ship with Rules" : "Custom Ship"} prepared ${res.summary.eligible_count} eligible shipment estimate(s). Review summary before confirming.`,
      );
    } catch (err) {
      if (seq !== quoteSeq.current) return;
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runBookBatch(onlyOrderIds?: string[]) {
    const targetIds = onlyOrderIds || selectedIds;
    const rowsToBook = targetIds
      .map((id) => quoteRows[id])
      .filter((q) => q && q.status === "quoted" && q.selected_quote_id && q.request_key)
      .filter((q) => bookResults[q.order_id]?.status !== "booked");
    if (!rowsToBook.length) {
      setError("No unbooked quoted shipments ready to confirm.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await operation<{
        results: BookResultRow[];
        summary: {
          booked: number;
          unknown: number;
          retryable: number;
          expired: number;
          ineligible: number;
          error: number;
        };
        message: string;
      }>("composer_book_batch", {
        mode: "simulator",
        rows: rowsToBook.map((q) => ({
          order_id: q.order_id,
          quote_id: q.selected_quote_id,
          request_key: q.request_key,
          scenario,
        })),
      });
      setBookResults((prev) => {
        const next = { ...prev };
        for (const r of res.results) next[r.order_id] = r;
        return next;
      });
      setStatusMsg(
        `${res.message} (${res.summary.booked} booked, ${res.summary.unknown} pending, ${res.summary.retryable} retryable, ${res.summary.expired} expired, ${res.summary.error + res.summary.ineligible} failed).`,
      );
      // Safely remove ONLY successfully booked order IDs from the Phase 1 contract;
      // preserve any unconsumed, failed, pending or ineligible IDs across reload.
      const bookedIds = new Set(
        res.results
          .filter((r) => r.status === "booked")
          .map((r) => r.order_id),
      );
      if (bookedIds.size > 0 && typeof window !== "undefined") {
        const key = batchContractStorageKey(userId, scopeCustomer);
        const raw = window.sessionStorage.getItem(key);
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as {
              order_ids?: string[];
              references?: string[];
            };
            const remaining = (parsed.order_ids || []).filter(
              (id) => !bookedIds.has(id),
            );
            if (remaining.length === 0) {
              window.sessionStorage.removeItem(key);
            } else {
              window.sessionStorage.setItem(
                key,
                JSON.stringify({ ...parsed, order_ids: remaining }),
              );
            }
          } catch {
            window.sessionStorage.removeItem(key);
          }
        }
      }
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function reconcileOne(orderId: string, requestKey?: string) {
    setBusy(true);
    setError("");
    try {
      const res = await operation<{
        state: string;
        id?: string;
        booking_ref?: string;
        price_paise?: number;
        message: string;
      }>("composer_reconcile", {
        order_id: orderId,
        request_key: requestKey || undefined,
        mode: "simulator",
      });
      setBookResults((prev) => ({
        ...prev,
        [orderId]: {
          ...(prev[orderId] || {
            order_id: orderId,
            reference: cards.find((c) => c.order_id === orderId)?.reference || orderId,
            quote_id: quoteRows[orderId]?.selected_quote_id || "",
            request_key: requestKey || "",
          }),
          status: res.state,
          shipment_id: res.id || null,
          booking_ref: res.booking_ref || null,
          price_paise: res.price_paise ?? null,
          message: res.message,
        },
      }));
      setStatusMsg(res.message);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function requoteOne(orderId: string) {
    const quoteMode = lastQuoteMode.current;
    setBusy(true);
    setError("");
    try {
      const res = await operation<QuoteRow>("composer_requote", {
        order_id: orderId, mode: "simulator", quote_mode: quoteMode,
        strategy: quoteMode === "custom" ? customStrategy : undefined,
        manual_carrier: quoteMode === "custom" ? customCarrier : undefined,
      });
      setQuoteRows((prev) => ({ ...prev, [orderId]: res }));
      setBookResults((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
      setConfirmBook(false);
      setStatusMsg(res.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const filteredCandidates = useMemo(() => {
    const loadedSet = new Set(cards.map((c) => c.order_id));
    return candidates.filter((o) => {
      if (loadedSet.has(o.id)) return false;
      if (candidateStatus !== "all" && o.status !== candidateStatus) return false;
      if (candidateSearch.trim()) {
        const q = candidateSearch.trim().toLowerCase();
        return (
          o.reference.toLowerCase().includes(q) ||
          o.customer.toLowerCase().includes(q) ||
          o.destination.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [candidates, cards, candidateSearch, candidateStatus]);

  const eligibleCards = cards.filter((c) =>
    ["ready", "held"].includes(c.eligibility),
  );
  const selectedHeldCards = cards.filter(
    (c) => selectedIds.includes(c.order_id) && c.eligibility === "held",
  );
  const quotedSelectedCount = selectedIds.filter(
    (id) =>
      quoteRows[id]?.status === "quoted" &&
      quoteRows[id]?.selected_quote_id &&
      bookResults[id]?.status !== "booked",
  ).length;

  // Derive live pre-booking summary so service switches, selection toggles, card removals, and requotes always match runBookBatch.
  const liveSummary = useMemo<QuoteBatchSummary | null>(() => {
    if (!quoteSummary) return null;
    let eligible_count = 0;
    let held_count = 0;
    let invalid_count = 0;
    let package_count = 0;
    let total_actual_kg = 0;
    let total_chargeable_kg = 0;
    let estimated_paise = 0;
    let cod_count = 0;
    let cod_paise = 0;
    const carrierSet = new Set<string>();
    for (const id of selectedIds) {
      const card = cards.find((c) => c.order_id === id);
      if (!card) continue;
      if (bookResults[id]?.status === "booked") continue;
      if (card.eligibility === "held") {
        held_count++;
        continue;
      }
      const qRow = quoteRows[id];
      const chosen = qRow?.quotes.find(
        (q) => q.id && q.id === qRow.selected_quote_id,
      );
      if (card.eligibility !== "ready" || !qRow || qRow.status !== "quoted" || !chosen) {
        invalid_count++;
        continue;
      }
      eligible_count++;
      const parcels = qRow.allocation?.proposed.packages;
      package_count += parcels?.length ?? card.package_count;
      total_actual_kg += parcels ? packageWeights(parcels).actualKg : card.actual_kg;
      total_chargeable_kg += chosen.chargeable_kg;
      estimated_paise += chosen.price_paise;
      carrierSet.add(chosen.carrier);
      if (card.payment_mode === "cod") {
        cod_count++;
        const codNum = card.details?.cod_amount
          ? Math.round(Number(card.details.cod_amount) * 100)
          : card.amount_paise;
        cod_paise += Number.isFinite(codNum) ? codNum : card.amount_paise;
      }
    }
    return {
      total_selected: selectedIds.length,
      eligible_count,
      held_count,
      invalid_count,
      shipment_count: eligible_count,
      package_count,
      total_actual_kg: Number(total_actual_kg.toFixed(3)),
      total_chargeable_kg: Number(total_chargeable_kg.toFixed(2)),
      estimated_paise,
      cod_count,
      cod_paise,
      carriers: [...carrierSet].sort(),
      warnings: quoteSummary.warnings,
    };
  }, [quoteSummary, selectedIds, cards, quoteRows, bookResults]);

  return (
    <div className="drawer-section-stack">
      <p className="notice">
        {simulationNotice} Scope: <strong>{scopeLabel}</strong>. Every shipment
        card is backed by an underlying order record — no orphaned shipments.
      </p>

      {contractNotice && (
        <div className="op-message" role="status">
          {contractNotice}
        </div>
      )}
      {error && (
        <p role="alert" className="export-error">
          {error}
        </p>
      )}
      {statusMsg && (
        <p role="status" className="op-message">
          {statusMsg}
        </p>
      )}

      {/* 1. ADD ORDERS / TRIPS / ADD ANOTHER SHIPMENT */}
      <section className="card op-panel" aria-label="Load orders into shipment composer">
        <div className="trips-header">
          <div>
            <h2>1. Add orders or create shipment drafts</h2>
            <p className="muted">
              Search ready (new) and held (unprocessed) orders, load a customer
              trip, or add a new draft shipment directly.
            </p>
          </div>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setAddNewOpen((o) => !o)}
          >
            <Plus size={15} aria-hidden="true" />
            {addNewOpen ? "Close new draft" : "+ Add Another Shipment"}
          </button>
        </div>

        <div className="order-filters">
          <label>
            Search orders
            <input
              value={candidateSearch}
              placeholder="Reference, customer or city"
              onChange={(e) => setCandidateSearch(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy || !candidateSearch.trim()}
            onClick={() => void loadByQuery()}
          >
            Find across all pages
          </button>
          <label>
            Status
            <select
              value={candidateStatus}
              onChange={(e) =>
                setCandidateStatus(
                  e.target.value as "all" | "new" | "unprocessed",
                )
              }
            >
              <option value="all">New & Held (unprocessed)</option>
              <option value="new">New (ready)</option>
              <option value="unprocessed">Held (unprocessed)</option>
            </select>
          </label>
          {trips.length > 0 && (
            <>
              <label>
                Load customer trip
                <select
                  value={tripToLoad}
                  onChange={(e) => setTripToLoad(e.target.value)}
                >
                  <option value="">Choose a trip…</option>
                  {trips.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} · {t.name} ({t.ready_orders} ready,{" "}
                      {t.held_orders} held)
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || !tripToLoad}
                onClick={() => void loadByTrip(tripToLoad)}
              >
                Load trip
              </button>
            </>
          )}
        </div>

        {addNewOpen && (
          <form className="card op-panel" onSubmit={handleAddAnotherShipment}>
            <h3>Create new draft order & add shipment card</h3>
            <div className="op-grid three">
              <label className="op-field">
                Customer *
                <select
                  required
                  value={newForm.customer_id}
                  onChange={(e) =>
                    setNewForm({
                      ...newForm,
                      customer_id: e.target.value,
                      warehouse_id: "",
                      rto_address_id: "",
                    })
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
                Pickup warehouse *
                <select
                  required
                  value={newForm.warehouse_id}
                  onChange={(e) =>
                    setNewForm({ ...newForm, warehouse_id: e.target.value })
                  }
                >
                  <option value="">Choose active pickup</option>
                  {warehouses
                    .filter(
                      (w) => w.active && w.customer_id === newForm.customer_id,
                    )
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} · {w.code}
                      </option>
                    ))}
                </select>
              </label>
              <label className="op-field">
                Alternative RTO (optional)
                <select
                  value={newForm.rto_address_id}
                  onChange={(e) =>
                    setNewForm({ ...newForm, rto_address_id: e.target.value })
                  }
                >
                  <option value="">Use pickup warehouse</option>
                  {addresses
                    .filter(
                      (a) =>
                        a.active &&
                        a.customer_id === newForm.customer_id &&
                        ["rto", "return", "pickup"].includes(a.role),
                    )
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} ({a.city})
                      </option>
                    ))}
                </select>
              </label>
              <label className="op-field">
                Order ref (auto if blank)
                <input
                  maxLength={60}
                  value={newForm.reference}
                  onChange={(e) =>
                    setNewForm({ ...newForm, reference: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                Recipient name *
                <input
                  required
                  value={newForm.recipient_name}
                  onChange={(e) =>
                    setNewForm({ ...newForm, recipient_name: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                Recipient phone *
                <input
                  required
                  value={newForm.recipient_phone}
                  onChange={(e) =>
                    setNewForm({ ...newForm, recipient_phone: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                Street address *
                <input
                  required
                  value={newForm.recipient_address}
                  onChange={(e) =>
                    setNewForm({
                      ...newForm,
                      recipient_address: e.target.value,
                    })
                  }
                />
              </label>
              <label className="op-field">
                City *
                <input
                  required
                  value={newForm.recipient_city}
                  onChange={(e) =>
                    setNewForm({ ...newForm, recipient_city: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                State *
                <input
                  required
                  value={newForm.recipient_state}
                  onChange={(e) =>
                    setNewForm({ ...newForm, recipient_state: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                PIN code *
                <input
                  required
                  maxLength={6}
                  value={newForm.recipient_pincode}
                  onChange={(e) =>
                    setNewForm({
                      ...newForm,
                      recipient_pincode: e.target.value,
                    })
                  }
                />
              </label>
              <label className="op-field">
                Product name *
                <input
                  required
                  value={newForm.product_name}
                  onChange={(e) =>
                    setNewForm({ ...newForm, product_name: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                Unit price (INR) *
                <input
                  required
                  type="number"
                  step="0.01"
                  value={newForm.price}
                  onChange={(e) =>
                    setNewForm({ ...newForm, price: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                Invoice number *
                <input
                  required
                  value={newForm.invoice_number}
                  onChange={(e) =>
                    setNewForm({ ...newForm, invoice_number: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                Weight (kg) *
                <input
                  required
                  type="number"
                  step="0.001"
                  value={newForm.weight}
                  onChange={(e) =>
                    setNewForm({ ...newForm, weight: e.target.value })
                  }
                />
              </label>
              <label className="op-field">
                L × W × H (cm) *
                <div className="inline-tool-form">
                  <input
                    required
                    aria-label="Length cm"
                    style={{ width: "68px" }}
                    value={newForm.length}
                    onChange={(e) =>
                      setNewForm({ ...newForm, length: e.target.value })
                    }
                  />
                  <input
                    required
                    aria-label="Width cm"
                    style={{ width: "68px" }}
                    value={newForm.width}
                    onChange={(e) =>
                      setNewForm({ ...newForm, width: e.target.value })
                    }
                  />
                  <input
                    required
                    aria-label="Height cm"
                    style={{ width: "68px" }}
                    value={newForm.height}
                    onChange={(e) =>
                      setNewForm({ ...newForm, height: e.target.value })
                    }
                  />
                </div>
              </label>
              <label className="op-field">
                Payment
                <select
                  value={newForm.payment_mode}
                  onChange={(e) =>
                    setNewForm({ ...newForm, payment_mode: e.target.value })
                  }
                >
                  <option value="prepaid">Prepaid</option>
                  <option value="cod">COD</option>
                </select>
              </label>
            </div>
            <div className="op-actions form-save-bar">
              <button className="button" disabled={busy}>
                Save draft order & add card
              </button>
            </div>
          </form>
        )}

        <ul className="booking-candidates">
          {filteredCandidates.slice(0, 12).map((o) => (
            <li key={o.id}>
              <div>
                <strong>{o.reference}</strong> <Badge status={o.status} />
                <span>
                  {" "}
                  {o.customer} · {o.destination} · {o.payment_mode.toUpperCase()} ·{" "}
                  {formatINR(o.amount_paise)}
                  {o.synthetic ? " · sample" : ""}
                </span>
              </div>
              <div className="row-inline-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => void loadOrderIds([o.id])}
                >
                  + Add card
                </button>
                {o.status === "new" && (
                  <Link className="text-link" href={`/shipments/new?order=${o.id}`}>
                    Single view
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
        {filteredCandidates.length === 0 && (
          <p className="muted">
            No additional ready or held orders match this search.
          </p>
        )}
      </section>

      {/* 2. MULTI-SHIPMENT WORKBENCH CARDS */}
      <section className="card op-panel" aria-label="Shipment composer cards">
        <div className="trips-header">
          <div>
            <h2>
              2. Shipment cards{" "}
              <span className="count-pill">{cards.length}</span>
            </h2>
            <p className="muted">
              Select cards, release held orders, apply bulk updates, or edit
              individual drafts before quoting.
            </p>
          </div>
          <div className="op-actions">
            {eligibleCards.length > 0 && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  quoteSeq.current++;
                  setConfirmBook(false);
                  setSelectedIds(
                    selectedIds.length === eligibleCards.length
                      ? []
                      : eligibleCards.map((c) => c.order_id),
                  );
                }}
              >
                {selectedIds.length === eligibleCards.length
                  ? "Deselect all"
                  : `Select all eligible (${eligibleCards.length})`}
              </button>
            )}
            {selectedHeldCards.length > 0 && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={() => void releaseHeld(selectedHeldCards)}
              >
                Release {selectedHeldCards.length} held order(s) to Ready
              </button>
            )}
            {cards.length > 0 && (
              <button
                type="button"
                className="button button-secondary"
                aria-expanded={bulkOpen}
                onClick={() => setBulkOpen((o) => !o)}
              >
                Bulk Updates
              </button>
            )}
          </div>
        </div>

        {bulkOpen && cards.length > 0 && (
          <form className="trip-create-form" onSubmit={handleBulkUpdate}>
            <label className="op-field">
              Pickup warehouse
              <select
                value={bulkPatch.warehouse_id}
                onChange={(e) =>
                  setBulkPatch({ ...bulkPatch, warehouse_id: e.target.value })
                }
              >
                <option value="">Keep existing</option>
                {warehouses
                  .filter((w) => w.active)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} · {w.code}
                    </option>
                  ))}
              </select>
            </label>
            <label className="op-field">
              RTO address
              <select
                value={bulkPatch.rto_address_id}
                onChange={(e) =>
                  setBulkPatch({ ...bulkPatch, rto_address_id: e.target.value })
                }
              >
                <option value="">Keep existing</option>
                {addresses
                  .filter(
                    (a) =>
                      a.active && ["rto", "return", "pickup"].includes(a.role),
                  )
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label} ({a.city})
                    </option>
                  ))}
              </select>
            </label>
            <label className="op-field">
              Package profile
              <select
                value={bulkPatch.package_id}
                onChange={(e) =>
                  setBulkPatch({ ...bulkPatch, package_id: e.target.value })
                }
              >
                <option value="">Keep existing</option>
                {packageProfiles
                  .filter((p) => p.active)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.length_cm}×{p.width_cm}×{p.height_cm} cm)
                    </option>
                  ))}
              </select>
            </label>
            <label className="op-field">
              Carrier preference
              <select
                value={bulkPatch.carrier}
                onChange={(e) =>
                  setBulkPatch({ ...bulkPatch, carrier: e.target.value })
                }
              >
                <option value="">Keep existing</option>
                {carriers.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="op-field">
              Payment mode
              <select
                value={bulkPatch.payment_mode}
                onChange={(e) =>
                  setBulkPatch({ ...bulkPatch, payment_mode: e.target.value })
                }
              >
                <option value="">Keep existing</option>
                <option value="prepaid">Prepaid</option>
                <option value="cod">COD</option>
              </select>
            </label>
            <div className="op-actions">
              <button className="button" disabled={busy}>
                Apply to {selectedIds.length} selected
              </button>
            </div>
          </form>
        )}

        {cards.length === 0 ? (
          <p className="muted">
            No shipment cards loaded yet. Add orders above or send a selection
            from the Orders worklist.
          </p>
        ) : (
          <div className="composer-card-list">
            {cards.map((card) => {
              const isSelected = selectedIds.includes(card.order_id);
              const isOpen = Boolean(expanded[card.order_id]);
              const qRow = quoteRows[card.order_id];
              const bRes = bookResults[card.order_id];
              const isEditing = editingId === card.order_id && editDraft;

              return (
                <article
                  key={card.order_id}
                  className={`composer-card ${isSelected ? "is-selected" : ""}`}
                >
                  <div className="composer-card-head">
                    <div className="composer-card-title">
                      <input
                        type="checkbox"
                        aria-label={`Select ${card.reference}`}
                        disabled={
                          !["ready", "held"].includes(card.eligibility) ||
                          bRes?.status === "booked"
                        }
                        checked={isSelected}
                        onChange={() => {
                          quoteSeq.current++;
                          setConfirmBook(false);
                          setSelectedIds((prev) =>
                            prev.includes(card.order_id)
                              ? prev.filter((id) => id !== card.order_id)
                              : [...prev, card.order_id],
                          );
                        }}
                      />
                      <div>
                        <strong>{card.reference}</strong>{" "}
                        <Badge status={card.status} />{" "}
                        <span className="pill-subtle">{card.eligibility}</span>
                        <div className="muted">
                          {card.customer || "Unknown customer"} ·{" "}
                          {card.payment_mode.toUpperCase()} ·{" "}
                          {formatINR(card.amount_paise)} · {card.package_count}{" "}
                          box(es) · {card.actual_kg.toFixed(3)} kg actual
                        </div>
                      </div>
                    </div>
                    <div className="op-actions">
                      {card.eligibility === "held" && (
                        <button
                          type="button"
                          className="button button-secondary"
                          disabled={busy}
                          onClick={() => void releaseHeld([card])}
                        >
                          Release to Ready
                        </button>
                      )}
                      {card.eligibility === "pending_booking" && (
                        <button
                          type="button"
                          className="button button-secondary"
                          disabled={busy}
                          onClick={() =>
                            void reconcileOne(
                              card.order_id,
                              card.pending_booking?.request_key,
                            )
                          }
                        >
                          <RefreshCw size={14} aria-hidden="true" /> Reconcile
                        </button>
                      )}
                      {card.details &&
                        ["ready", "held", "invalid"].includes(
                          card.eligibility,
                        ) &&
                        bRes?.status !== "booked" && (
                          <button
                            type="button"
                            className="text-link"
                            onClick={() =>
                              isEditing ? setEditingId(null) : startEdit(card)
                            }
                          >
                            {isEditing ? "Cancel edit" : "Edit card"}
                          </button>
                        )}
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={isOpen ? "Collapse card" : "Expand card"}
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpanded((e) => ({
                            ...e,
                            [card.order_id]: !isOpen,
                          }))
                        }
                      >
                        {isOpen ? (
                          <ChevronUp size={16} />
                        ) : (
                          <ChevronDown size={16} />
                        )}
                      </button>
                      {bRes?.status !== "booked" && (
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={`Remove ${card.reference} from composer`}
                          onClick={() => {
                            quoteSeq.current++;
                            setConfirmBook(false);
                            setCards((prev) =>
                              prev.filter((c) => c.order_id !== card.order_id),
                            );
                            setSelectedIds((prev) =>
                              prev.filter((id) => id !== card.order_id),
                            );
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </div>

                  {card.eligibility !== "ready" && (
                    <p className="field-help">{card.eligibility_reason}</p>
                  )}

                  {/* Per-card quote selector & provenance */}
                  {qRow && (
                    <div className="composer-quote-strip">
                      {qRow.status === "quoted" && qRow.quotes.length > 0 ? (
                        <>
                          <label className="op-field">
                            <span>Selected simulated / manual service</span>
                            <select
                              value={qRow.selected_quote_id || ""}
                              disabled={bRes?.status === "booked"}
                              onChange={(e) => {
                                const nextQ = e.target.value;
                                setQuoteRows((prev) => ({
                                  ...prev,
                                  [card.order_id]: {
                                    ...prev[card.order_id],
                                    selected_quote_id: nextQ,
                                  },
                                }));
                                setConfirmBook(false);
                              }}
                            >
                              {qRow.quotes
                                .filter((opt) => opt.available && opt.id)
                                .map((opt) => (
                                  <option key={opt.id!} value={opt.id!}>
                                    {opt.carrier} · {opt.service} ·{" "}
                                    {formatINR(opt.price_paise)} ·{" "}
                                    {opt.eta_days}d ·{" "}
                                    {opt.provenance === "manual_rate_card"
                                      ? "Manual rate card"
                                      : "Local simulator"}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <small className="muted">{qRow.message}</small>
                        </>
                      ) : (
                        <p className="export-error">{qRow.message}</p>
                      )}
                    </div>
                  )}

                  {/* Per-card booking result & recovery actions */}
                  {bRes && (
                    <div
                      className={
                        bRes.status === "booked"
                          ? "booking-confirmed-box"
                          : "pending-reconcile-box"
                      }
                      role="status"
                    >
                      <div>
                        <strong>{bRes.status.toUpperCase()}:</strong>{" "}
                        {bRes.message}
                        {bRes.price_paise !== null && (
                          <span> · Confirmed {formatINR(bRes.price_paise)}</span>
                        )}
                      </div>
                      <div className="op-actions">
                        {bRes.shipment_id && (
                          <>
                            <Link
                              className="button button-secondary"
                              href={`/shipments/${bRes.shipment_id}`}
                            >
                              Open shipment
                            </Link>
                            <Link
                              className="button"
                              href={`/shipments/${bRes.shipment_id}/documents?type=waybill`}
                            >
                              Simulated waybill
                            </Link>
                          </>
                        )}
                        {bRes.status === "unknown" && (
                          <button
                            type="button"
                            className="button button-secondary"
                            disabled={busy}
                            onClick={() =>
                              void reconcileOne(card.order_id, bRes.request_key)
                            }
                          >
                            Refresh / reconcile status
                          </button>
                        )}
                        {bRes.status === "retryable" && (
                          <button
                            type="button"
                            className="button"
                            disabled={busy}
                            onClick={() => void runBookBatch([card.order_id])}
                          >
                            Retry same booking
                          </button>
                        )}
                        {bRes.status === "expired" && (
                          <button
                            type="button"
                            className="button"
                            disabled={busy}
                            onClick={() => void requoteOne(card.order_id)}
                          >
                            Requote & review updated price
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {isOpen && card.details && !isEditing && (
                    <dl className="op-details composer-card-details">
                      <div>
                        <dt>Recipient</dt>
                        <dd>
                          {card.details.recipient.name} (
                          {card.details.recipient.phone}) ·{" "}
                          {card.details.recipient.address},{" "}
                          {card.details.recipient.city},{" "}
                          {card.details.recipient.state}{" "}
                          {card.details.recipient.pincode}
                        </dd>
                      </div>
                      <div>
                        <dt>RTO address</dt>
                        <dd>
                          {card.details.rto_address
                            ? `${card.details.rto_address.name} · ${card.details.rto_address.city} ${card.details.rto_address.pincode}`
                            : "Pickup warehouse snapshot"}
                        </dd>
                      </div>
                      <div>
                        <dt>Invoices</dt>
                        <dd>
                          {(card.details.invoices?.length
                            ? card.details.invoices
                            : [
                                {
                                  invoice_number: card.details.invoice_number,
                                  invoice_date: card.details.invoice_date,
                                  amount: (card.amount_paise / 100).toFixed(2),
                                  currency: "INR",
                                },
                              ]
                          )
                            .map(
                              (inv) =>
                                `${inv.invoice_number} (${inv.currency} ${inv.amount})`,
                            )
                            .join(", ")}
                        </dd>
                      </div>
                      <div>
                        <dt>Packages</dt>
                        <dd>
                          {card.details.packages
                            .map(
                              (p, idx) =>
                                `Box ${idx + 1}: ${p.weight}kg (${p.length}×${p.width}×${p.height}cm)`,
                            )
                            .join("; ")}
                        </dd>
                      </div>
                    </dl>
                  )}

                  {isEditing && (
                    <div className="composer-edit-box">
                      <div className="op-grid three">
                        <label className="op-field">
                          Pickup warehouse
                          <select
                            value={editDraft.warehouse_id}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                warehouse_id: e.target.value,
                              })
                            }
                          >
                            {warehouses
                              .filter(
                                (w) =>
                                  w.active && w.customer_id === card.customer_id,
                              )
                              .map((w) => (
                                <option key={w.id} value={w.id}>
                                  {w.name} · {w.code}
                                </option>
                              ))}
                          </select>
                        </label>
                        <label className="op-field">
                          RTO address
                          <select
                            value={editDraft.rto_address_id}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                rto_address_id: e.target.value,
                              })
                            }
                          >
                            {card.details && !card.details.rto_address_id && card.details.rto_address && <option value="keep-manual">Keep manual RTO address</option>}
                            <option value="">Use pickup warehouse</option>
                            {addresses
                              .filter(
                                (a) =>
                                  a.active &&
                                  a.customer_id === card.customer_id &&
                                  ["rto", "return", "pickup"].includes(a.role),
                              )
                              .map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.label} ({a.city})
                                </option>
                              ))}
                          </select>
                        </label>
                        <label className="op-field">
                          Carrier preference
                          <select
                            value={editDraft.carrier}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                carrier: e.target.value,
                              })
                            }
                          >
                            {carriers.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="op-field">
                          Recipient name
                          <input
                            value={editDraft.recipient_name}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                recipient_name: e.target.value,
                              })
                            }
                          />
                        </label>
                        <label className="op-field">
                          Recipient phone
                          <input
                            value={editDraft.recipient_phone}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                recipient_phone: e.target.value,
                              })
                            }
                          />
                        </label>
                        <label className="op-field">
                          Recipient PIN
                          <input
                            value={editDraft.recipient_pincode}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                recipient_pincode: e.target.value,
                              })
                            }
                          />
                        </label>
                        <label className="op-field">
                          Weight (kg)
                          <input
                            type="number"
                            step="0.001"
                            value={editDraft.weight}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                weight: e.target.value,
                              })
                            }
                          />
                        </label>
                        <label className="op-field">
                          Length (cm)
                          <input
                            type="number"
                            step="0.001"
                            value={editDraft.length}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                length: e.target.value,
                              })
                            }
                          />
                        </label>
                        <label className="op-field">
                          Width × Height (cm)
                          <div className="inline-tool-form">
                            <input
                              type="number"
                              step="0.001"
                              style={{ width: "80px" }}
                              value={editDraft.width}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  width: e.target.value,
                                })
                              }
                            />
                            <input
                              type="number"
                              step="0.001"
                              style={{ width: "80px" }}
                              value={editDraft.height}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  height: e.target.value,
                                })
                              }
                            />
                          </div>
                        </label>
                      </div>
                      <div className="op-actions form-save-bar">
                        <button
                          type="button"
                          className="button"
                          disabled={busy}
                          onClick={() => void saveCardEdit(card)}
                        >
                          Save card changes
                        </button>
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => setEditingId(null)}
                        >
                          Cancel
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

      {/* 3. QUOTE (SHIP WITH RULES / CUSTOM SHIP) & BATCH CONFIRMATION */}
      {cards.length > 0 && (
        <section className="card op-panel" aria-label="Quote and confirm simulated bookings">
          <h2>3. Quote & confirm simulated batch</h2>
          <div className="order-filters">
            <button
              type="button"
              className="button"
              disabled={busy || selectedIds.length === 0}
              onClick={() => void runQuoteBatch("rules")}
            >
              <Wand2 size={15} aria-hidden="true" /> Ship with Rules (
              {selectedIds.length})
            </button>

            <label>
              Custom carrier
              <select
                value={customCarrier}
                onChange={(e) => setCustomCarrier(e.target.value)}
              >
                <option value="">Compare all carriers</option>
                {simulatorCarriers.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Strategy
              <select
                value={customStrategy}
                onChange={(e) => setCustomStrategy(e.target.value)}
              >
                <option value="cheapest">Lowest estimated cost</option>
                <option value="fastest">Fastest estimated delivery</option>
                <option value="balanced">Balanced</option>
              </select>
            </label>
            <button
              type="button"
              className="button button-secondary"
              disabled={busy || selectedIds.length === 0}
              onClick={() => void runQuoteBatch("custom")}
            >
              <Truck size={15} aria-hidden="true" /> Custom Ship (
              {selectedIds.length})
            </button>
          </div>

          {liveSummary && (
            <div className="charge-review-box" role="region" aria-label="Pre-booking batch summary">
              <h3>Pre-booking batch review summary</h3>
              <dl className="manual-review-grid">
                <div>
                  <dt>Orders reviewed</dt>
                  <dd>
                    {liveSummary.total_selected} selected ·{" "}
                    <strong>{liveSummary.eligible_count} eligible</strong> ·{" "}
                    {liveSummary.held_count} held ·{" "}
                    {liveSummary.invalid_count} invalid
                  </dd>
                </div>
                <div>
                  <dt>Shipments & Packages</dt>
                  <dd>
                    {liveSummary.shipment_count} shipment(s) ·{" "}
                    {liveSummary.package_count} package(s) · Actual{" "}
                    {liveSummary.total_actual_kg} kg · Chargeable{" "}
                    {liveSummary.total_chargeable_kg} kg
                  </dd>
                </div>
                <div>
                  <dt>Estimated charges & Carriers</dt>
                  <dd>
                    <strong>{formatINR(liveSummary.estimated_paise)}</strong>{" "}
                    (simulated/manual estimates) ·{" "}
                    {liveSummary.carriers.join(", ") || "None"}
                  </dd>
                </div>
                <div>
                  <dt>COD summary</dt>
                  <dd>
                    {liveSummary.cod_count} COD shipment(s) · Total COD{" "}
                    {formatINR(liveSummary.cod_paise)}
                  </dd>
                </div>
              </dl>
              {liveSummary.warnings.length > 0 && (
                <ul className="export-error">
                  {liveSummary.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
              <div className="order-filters">
                <label>
                  Local simulation scenario
                  <select
                    value={scenario}
                    onChange={(e) => setScenario(e.target.value)}
                  >
                    <option value="success">Success (accept bookings)</option>
                    <option value="fail_once">
                      Fail once (retryable error)
                    </option>
                    <option value="timeout_after_booking">
                      Lost response after booking (reconcile required)
                    </option>
                  </select>
                </label>
              </div>
              <label className="partial-confirm-box">
                <input
                  type="checkbox"
                  checked={confirmBook}
                  onChange={(e) => setConfirmBook(e.target.checked)}
                />
                <span>
                  I confirm simulated booking for {quotedSelectedCount} quoted
                  shipment(s) under {scopeLabel}. No real carrier booking or
                  charge will occur.
                </span>
              </label>
              <div className="op-actions">
                <button
                  type="button"
                  className="button"
                  disabled={busy || !confirmBook || quotedSelectedCount === 0}
                  onClick={() => void runBookBatch()}
                >
                  {busy
                    ? "Booking…"
                    : `Confirm ${quotedSelectedCount} simulated booking(s)`}
                </button>
              </div>
            </div>
          )}

          {Object.values(bookResults).some((r) => r.status === "booked" && r.shipment_id) && (
            <div className="op-message" role="region" aria-label="Post-booking warehouse handover">
              <h3>Next: Warehouse handover for confirmed shipments</h3>
              <p className="muted">
                Proceed directly to batch labels, invoice summaries, pick lists, or
                handover manifests for the shipments booked in this pass.
              </p>
              <div className="op-actions">
                <Link
                  className="button"
                  href={`/shipments/documents/batch?ids=${encodeURIComponent(
                    Object.values(bookResults)
                      .filter((r) => r.status === "booked" && r.shipment_id)
                      .map((r) => r.shipment_id!)
                      .join(","),
                  )}&type=label`}
                >
                  Print batch labels
                </Link>
                <Link
                  className="button button-secondary"
                  href={`/shipments/documents/batch?ids=${encodeURIComponent(
                    Object.values(bookResults)
                      .filter((r) => r.status === "booked" && r.shipment_id)
                      .map((r) => r.shipment_id!)
                      .join(","),
                  )}&type=invoice`}
                >
                  Batch invoice summaries
                </Link>
                <Link className="button button-secondary" href="/warehouse?tab=picklists">
                  Generate pick list
                </Link>
                <Link className="button button-secondary" href="/warehouse?tab=manifests">
                  Create handover manifest
                </Link>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
