import { blueDartPreview } from "@/lib/bluedart-preview";
import { changeUpdates } from "@/lib/updates";
import { demoMode } from "@/lib/runtime";
import { randomBytes, randomUUID } from "node:crypto";
import { currentUser, recheckUser } from "@/lib/auth";
import { validOrigin, hashPassword } from "@/lib/auth-core";
import { getDb } from "@/lib/db";
import {
  InputError,
  record,
  text,
  writable,
  saveCustomer,
  saveWarehouse,
  saveOrder,
  getOrder,
  changeOrder,
  generateOrderNumbers,
  transaction,
} from "@/lib/orders";
import { importOrders } from "@/lib/imports";
import { reconcileFile, resolveFreight } from "@/lib/reconciliation";
import { saveProfile } from "@/lib/rate-cards";
import {
  packingPlan,
  transformOrder,
  bulkQuotes,
  bulkBook,
  trackingImport,
} from "@/lib/dispatch";
import {
  openException,
  exceptionAction,
  caseFile,
  saveRule,
  applyRule,
  saveChannel,
  syncChannel,
  saveFreight,
  saveFeedback,
} from "@/lib/operations";
import { saveReport, runReport, runScheduledReports } from "@/lib/reports";
import {
  saveCarrierIntegration,
  toggleCarrierIntegration,
  deleteCarrierIntegration,
  checkCarrierReadiness,
} from "@/lib/carriers";
import {
  quoteShipment,
  bookShipment,
  generateWaybill,
  reconcileBooking,
  cancelShipment,
  replayTracking,
  reviewReturn,
  uploadProof,
  reviewProof,
  addShipmentNote,
} from "@/lib/shipping";
import {
  createTrip,
  addOrdersToTrip,
  removeOrderFromTrip,
  updateTripStatus,
  bulkTagOrders,
  previewMergeCandidates,
} from "@/lib/trips";
import {
  cloneShipmentToDraftOrder,
  amendEwaybill,
  recordDocumentEvent,
  createDeclaration,
  generatePickList,
} from "@/lib/warehouse-docs";
import {
  createManifest,
  finalizeManifest,
  reprintManifest,
  voidManifest,
  replaceManifest,
  createPickupRequest,
  transitionPickupRequest,
} from "@/lib/handover";
import {
  enrollExternalTracking,
  bulkEnrollExternalTracking,
  replayExternalTracking,
} from "@/lib/external-tracking";
import {
  saveAddress,
  savePackage,
  saveSku,
  importSkus,
  listPackages,
  listSkus,
} from "@/lib/catalogs";
import {
  saveAllocationRule,
  evaluateAllocation,
  applyAllocationPreview,
} from "@/lib/allocation";
import {
  loadComposerBatch,
  releaseHeldOrders,
  composerBulkUpdate,
  composerQuoteBatch,
  composerBookBatch,
  composerReconcileRow,
  composerRequoteRow,
} from "@/lib/composer";

export async function POST(request: Request) {
  const user = await currentUser();
  if (!user)
    return Response.json({ error: "Sign in required" }, { status: 401 });
  if (!validOrigin(request.headers.get("origin")))
    return Response.json({ error: "Invalid request origin" }, { status: 403 });
  try {
    writable(user);
    // Bound streamed input as well as Content-Length before parsing bulk JSON.
    const reader = request.body?.getReader();
    if (!reader) throw new InputError("Request body required.");
    let size = 0;
    const chunks: Uint8Array[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_000_000) {
        await reader.cancel();
        throw new InputError("Request exceeds 2 MB.", 413);
      }
      chunks.push(value);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new InputError("Invalid JSON request.");
    }
    const body = record(parsed),
      data = body.data,
      db = getDb();
    await recheckUser(user);
    let result: unknown;
    switch (body.action) {
      case "shipment_updates":
        result = changeUpdates(db,user,data);
        break;
      case "reconciliation_preview":
        result = reconcileFile(db, user, data);
        break;
      case "reconciliation_import":
        result = reconcileFile(db, user, data, true);
        break;
      case "freight_resolve":
        result = resolveFreight(db, user, data);
        break;
      case "dispatch_profile":
        result = saveProfile(db, user, data);
        break;
      case "packing_preview":
        result = packingPlan(db, user, data);
        break;
      case "packing_apply":
        result = packingPlan(db, user, data, true);
        break;
      case "order_transform":
        result = transformOrder(db, user, data);
        break;
      case "bulk_quotes":
        result = bulkQuotes(db, user, data);
        break;
      case "bulk_book":
        result = bulkBook(db, user, data);
        break;
      case "tracking_preview":
        result = trackingImport(db, user, data);
        break;
      case "tracking_import":
        result = trackingImport(db, user, data, true);
        break;
      case "exception_open":
        result = openException(db, user, data);
        break;
      case "case_preview":
      case "case_commit":
        result = caseFile(db,user,data,body.action==="case_commit");
        break;
      case "exception_action":
        result = exceptionAction(db, user, data);
        break;
      case "rule_save":
        result = saveRule(db, user, data);
        break;
      case "rule_preview":
        result = applyRule(db, user, data);
        break;
      case "rule_apply":
        result = applyRule(db, user, data, true);
        break;
      case "carrier_save":
        result = saveCarrierIntegration(db, user, data);
        break;
      case "carrier_toggle":
        result = toggleCarrierIntegration(db, user, data);
        break;
      case "carrier_delete":
        result = deleteCarrierIntegration(db, user, data);
        break;
      case "bluedart_preview":
        result = blueDartPreview(db, user, data);
        break;
      case "carrier_check":
        result = checkCarrierReadiness(db, user, data);
        break;
      case "channel_save":
        result = saveChannel(db, user, data);
        break;
      case "channel_sync":
        result = syncChannel(db, user, data);
        break;
      case "channel_replay": {
        const v = record(data),
          source = getOrder(db, user, text(v.source_id, "Source order"));
        result = syncChannel(db, user, {
          channel_id: v.channel_id,
          events: [
            {
              event_key: v.event_key,
              order: {
                ...source.details,
                reference: text(v.reference, "New reference"),
              },
            },
          ],
        });
        break;
      }
      case "freight_save":
        result = saveFreight(db, user, data);
        break;
      case "feedback_save":
        result = saveFeedback(db, user, data);
        break;
      case "report_save":
        result = saveReport(db, user, data);
        break;
      case "report_run":
        result = runReport(db, user, text(record(data).id, "Report"));
        break;
      case "report_tick":
        result = {
          message: "Due local schedules processed.",
          results: runScheduledReports(db, undefined, user),
        };
        break;
      case "shipping_quote":
        result = quoteShipment(db, user, data);
        break;
      case "shipping_book":
        result = bookShipment(db, user, data);
        break;
      case "waybill_generate":
        result = generateWaybill(db, user, data);
        break;
      case "shipping_reconcile":
        result = reconcileBooking(db, user, data);
        break;
      case "shipping_cancel":
        result = cancelShipment(db, user, data);
        break;
      case "tracking_replay":
        result = replayTracking(db, user, data);
        break;
      case "return_qa":
        result = reviewReturn(db, user, data);
        break;
      case "pod_upload":
        result = await uploadProof(db, user, data, () => recheckUser(user));
        break;
      case "pod_review":
        result = reviewProof(db, user, data);
        break;
      case "shipment_note_add":
        result = addShipmentNote(db, user, data);
        break;
      case "trip_create":
        result = createTrip(db, user, data);
        break;
      case "trip_add_orders":
        result = addOrdersToTrip(db, user, data);
        break;
      case "trip_remove_order":
        result = removeOrderFromTrip(db, user, data);
        break;
      case "trip_status":
        result = updateTripStatus(db, user, data);
        break;
      case "order_tags_bulk":
        result = bulkTagOrders(db, user, data);
        break;
      case "merge_preview":
        result = previewMergeCandidates(db, user, data);
        break;
      case "address_save":
        result = saveAddress(db, user, data);
        break;
      case "package_save":
        result = savePackage(db, user, data);
        break;
      case "sku_save":
        result = saveSku(db, user, data);
        break;
      case "sku_import_preview":
        result = importSkus(db, user, data, false);
        break;
      case "sku_import_commit":
        result = importSkus(db, user, data, true);
        break;
      case "catalog_search": {
        const v = record(data);
        const kind = text(v.kind, "Catalog kind", 20);
        const q = text(v.q ?? "", "Search query", 120, false);
        const customer_id = text(v.customer_id ?? "", "Customer", 80, false) || undefined;
        if (kind === "packages") {
          result = { packages: listPackages(db, user, { q, customer_id }) };
        } else if (kind === "skus") {
          result = { skus: listSkus(db, user, { q, customer_id }) };
        } else {
          throw new InputError("Catalog kind must be packages or skus.");
        }
        break;
      }
      case "allocation_rule_save":
        result = saveAllocationRule(db, user, data);
        break;
      case "allocation_preview": {
        const v = record(data);
        result = evaluateAllocation(db, user, text(v.order_id, "Order ID"), {
          manualCarrier:
            typeof v.manual_carrier === "string" && v.manual_carrier.trim()
              ? v.manual_carrier.trim()
              : undefined,
          includeQuotes: v.include_quotes !== false,
        });
        break;
      }
      case "allocation_apply":
        result = applyAllocationPreview(db, user, data);
        break;
      case "composer_load":
        result = loadComposerBatch(db, user, data);
        break;
      case "composer_release_held":
        result = releaseHeldOrders(db, user, data);
        break;
      case "composer_bulk_update":
        result = composerBulkUpdate(db, user, data);
        break;
      case "composer_quote_batch":
        result = composerQuoteBatch(db, user, data);
        break;
      case "composer_book_batch":
        result = composerBookBatch(db, user, data);
        break;
      case "composer_reconcile":
        result = composerReconcileRow(db, user, data);
        break;
      case "composer_requote":
        result = composerRequoteRow(db, user, data);
        break;
      case "shipment_clone":
        result = cloneShipmentToDraftOrder(db, user, data);
        break;
      case "ewaybill_amend":
        result = amendEwaybill(db, user, data);
        break;
      case "document_event":
        result = recordDocumentEvent(db, user, data);
        break;
      case "declaration_create":
        result = createDeclaration(db, user, data);
        break;
      case "pick_list_generate":
        result = generatePickList(db, user, data);
        break;
      case "manifest_create":
        result = createManifest(db, user, data);
        break;
      case "manifest_finalize":
        result = finalizeManifest(db, user, data);
        break;
      case "manifest_reprint":
        result = reprintManifest(db, user, data);
        break;
      case "manifest_void":
        result = voidManifest(db, user, data);
        break;
      case "manifest_replace":
        result = replaceManifest(db, user, data);
        break;
      case "pickup_create":
        result = createPickupRequest(db, user, data);
        break;
      case "pickup_transition":
        result = transitionPickupRequest(db, user, data);
        break;
      case "external_awb_enroll":
        result = enrollExternalTracking(db, user, data);
        break;
      case "external_awb_bulk_preview":
        result = bulkEnrollExternalTracking(db, user, data, false);
        break;
      case "external_awb_bulk_commit":
        result = bulkEnrollExternalTracking(db, user, data, true);
        break;
      case "external_tracking_replay":
        result = replayExternalTracking(db, user, data);
        break;
      case "customer":
        result = { id: saveCustomer(db, user, data) };
        break;
      case "warehouse":
        result = { id: saveWarehouse(db, user, data) };
        break;
      case "order":
        result = {
          id: saveOrder(
            db,
            user,
            data,
            body.id ? text(body.id, "Order ID") : undefined,
          ),
        };
        break;
      case "bulk": {
        const v = record(data);
        if (
          !Array.isArray(v.orders) ||
          !v.orders.length ||
          v.orders.length > 100
        )
          throw new InputError("Select 1–100 orders.");
        const action = text(v.action, "Action"),
          note = text(v.note, "Reason", 250);
        result = v.orders.map((raw) => {
          let id = "Invalid row";
          try {
            const item = record(raw);
            id = text(item.id, "Order ID");
            changeOrder(db, user, id, action, Number(item.revision), note);
            return { id, status: "saved", message: "Updated" };
          } catch (error) {
            if (!(error instanceof InputError)) throw error;
            return { id, status: "error", message: error.message };
          }
        });
        break;
      }
      case "preview":
        result = importOrders(db, user, data);
        break;
      case "import":
        if (!Array.isArray(record(data).preview_keys))
          throw new InputError("Validate this import before saving.");
        result = importOrders(db, user, data, true);
        break;
      case "order_numbers":
        result = generateOrderNumbers(db, user, data);
        break;
      case "mapping": {
        const v = record(data),
          name = text(v.name, "Mapping name", 60),
          mapping = record(v.mapping);
        if (name === "__preset_excel__" || name === "__preset_compact__")
          throw new InputError("Choose a different name. This name is reserved for a built-in template.");
        if (
          Object.keys(mapping).filter(key => key !== "__group_by_order").length > 60 ||
          Object.values(mapping).some(
            (x) => typeof x !== "string" || x.length > 200,
          )
        )
          throw new InputError("Invalid mapping.");
        db.prepare(
          "INSERT INTO import_mappings VALUES (?,?,?) ON CONFLICT(user_id,name) DO UPDATE SET mapping=excluded.mapping",
        ).run(user.id, name, JSON.stringify(mapping));
        result = { saved: true };
        break;
      }
      case "mapping_delete": {
        const v = record(data),
          name = text(v.name, "Mapping name", 60);
        const deleted = db
          .prepare("DELETE FROM import_mappings WHERE user_id=? AND name=?")
          .run(user.id, name);
        if (!deleted.changes)
          throw new InputError("Mapping not found.", 404);
        result = { deleted: true };
        break;
      }
      case "account": {
        if (!demoMode()) throw new InputError("Direct password provisioning is disabled.", 403);
        if (user.customer_id || user.role !== "admin")
          throw new InputError(
            "Only Cloudhandz administrators can create customer logins.",
            403,
          );
        const v = record(data),
          customerId = text(v.customer_id, "Customer"),
          email = text(v.email, "Email", 160).toLowerCase(),
          name = text(v.name, "Name", 80);
        if (name.length < 2 || !/^\S+@\S+\.\S+$/.test(email))
          throw new InputError("Enter a valid name and email.");
        const password = randomBytes(18).toString("base64url"),
          hash = await hashPassword(password);
        await recheckUser(user);
        transaction(db, () => {
          if (
            !db
              .prepare("SELECT id FROM customers WHERE id=? AND active=1")
              .get(customerId)
          )
            throw new InputError("Choose an active customer.");
          db.prepare(
            "INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,'operator',?,?,?)",
          ).run(randomUUID(), email, name, hash, Date.now(), customerId);
          db.prepare(
            "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
          ).run(user.id, `customer_login_created:${customerId}`, Date.now());
        });
        result = { email, password };
        break;
      }
      default:
        throw new InputError("Unknown operation.");
    }
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof InputError)
      return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.message.includes("UNIQUE constraint"))
      return Response.json(
        { error: "That reference, code or email is already in use." },
        { status: 409 },
      );
    console.error(
      "Operation failed",
      error instanceof Error ? error.name : "unknown",
    );
    return Response.json(
      { error: "Unable to save. Reload and try again." },
      { status: 500 },
    );
  }
}
