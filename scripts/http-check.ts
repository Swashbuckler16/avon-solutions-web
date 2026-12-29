import assert from "node:assert/strict";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";
import sharp from "sharp";
import { readSheet } from "read-excel-file/node";
import { bulkExcelPresetMapping } from "../lib/order-format.ts";

const directory = mkdtempSync(join(tmpdir(), "avon-http-"));
const path = join(directory, "test.sqlite");
const db = openDatabase(path);
const accounts = await seed(db);
db.close();
const origin = "http://127.0.0.1:3011";
const server = spawn(
  process.execPath,
  ["--experimental-strip-types", "scripts/web.ts"],
  {
    env: { ...process.env, AVON_HOST: "127.0.0.1", AVON_PORT: new URL(origin).port, AVON_MODE: "demo", AVON_DB_PATH: path, AVON_ORIGIN: origin },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    windowsHide: true,
  },
);
let logs = "";
server.stdout!.on("data", (data) => {
  logs += data;
});
server.stderr!.on("data", (data) => {
  logs += data;
});
const request = async (route: string, options: RequestInit = {}) => {
  const response = await fetch(origin + route, {
    ...options,
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
  });
  // Finish even status-only checks before the next request and the drain test.
  // An unread fetch body can be cancelled during garbage collection.
  const body = response.body ? await response.arrayBuffer() : null;
  return new Response(body, response);
};
const post = (
  route: string,
  body: Record<string, string>,
  cookie = "",
  source = origin,
) =>
  request(route, {
    method: "POST",
    headers: { Origin: source, Cookie: cookie },
    body: new URLSearchParams(body),
  });
try {
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null)
      throw new Error("Test server exited: " + logs);
    try {
      if ((await request("/login")).status === 200) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, "Test server did not become ready: " + logs);
  const marker = "DO-NOT-LOG-P5";
  const health = await request("/api/health?probe=" + marker, {
    headers: { Cookie: "unused=" + marker, "X-Request-ID": marker },
  });
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
  const healthId = health.headers.get("x-request-id");
  assert.match(healthId ?? "", /^[0-9a-f-]{36}$/);
  const readiness = await request("/api/ready");
  assert.equal(readiness.status, 200);
  assert.equal(readiness.headers.get("cache-control"), "no-store");
  assert.deepEqual(await readiness.json(), { ok: true });
  const page = await request("/login?check=" + marker);
  assert.equal(page.status, 200);
  const pageId = page.headers.get("x-request-id");
  assert.ok(pageId && pageId !== healthId);
  await page.text();
  assert.equal((await request("/setup")).status, 200);
  assert.match(await (await request("/setup")).text(), /Set your account password/);
  assert.match(
    await (await request("/login?error=expired")).text(),
    /session expired/i,
  );
  assert.equal((await request("/dashboard")).status, 307);
  assert.equal((await request("/api/admin/users")).status, 401);
  assert.equal(
    (await post("/api/profile", { name: "No Session" })).status,
    401,
  );
  assert.equal(
    (await post("/api/login", accounts[0], "", "https://foreign.example"))
      .status,
    403,
  );
  const failed = await post("/api/login", {
    email: accounts[0].email,
    password: "incorrect",
  });
  assert.match(failed.headers.get("location") || "", /error=credentials/);
  for (const account of accounts) {
    const login = await post("/api/login", account);
    assert.equal(login.status, 303);
    const cookieHeader = login.headers.get("set-cookie") || "";
    assert.match(cookieHeader, /HttpOnly/i);
    assert.match(cookieHeader, /SameSite=strict/i);
    const cookie = cookieHeader.split(";")[0];
    const get = (route: string) =>
      request(route, { headers: { Cookie: cookie } });
    const dashboard = await get("/dashboard");
    assert.equal(dashboard.status, 200);
    assert.match(await dashboard.text(), /Your day, in perspective/);
    assert.equal(
      (await get("/api/admin/users")).status,
      account.role === "admin" ? 200 : 403,
    );
    assert.equal(
      (
        await post(
          "/api/profile",
          { name: "Blocked" },
          cookie,
          "https://foreign.example",
        )
      ).status,
      403,
    );
    assert.equal((await post("/api/profile", { name: "x".repeat(8193) }, cookie)).status, 413);
    assert.match(
      (await post("/api/profile", { name: "x" }, cookie)).headers.get(
        "location",
      ) || "",
      /error=name/,
    );
    assert.equal(
      (
        await post(
          "/api/profile",
          { name: "Verified " + account.role, role: "admin" },
          cookie,
        )
      ).status,
      303,
    );
    assert.match(
      await (await get("/settings")).text(),
      new RegExp("Verified " + account.role),
    );
    assert.equal(
      (await get("/api/admin/users")).status,
      account.role === "admin" ? 200 : 403,
    );
    assert.match(
      await (await get("/orders")).text(),
      /Every order, in one place/,
    );
    const op = (
      action: string,
      data: unknown,
      session = cookie,
      id?: string,
      source = origin,
    ) =>
      request("/api/operations", {
        method: "POST",
        headers: {
          Cookie: session,
          Origin: source,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action, data, id }),
      });
    assert.equal(
      (await op("customer", {}, cookie, undefined, "https://foreign.example"))
        .status,
      403,
    );
    if (account.role === "viewer")
      assert.equal((await op("customer", {})).status, 403);
    if (account.role === "admin") {
      const contact = {
        name: "HTTP Shop A",
        phone: "9999999999",
        address: "1 Synthetic Street",
        city: "Chennai",
        state: "Tamil Nadu",
        pincode: "600001",
      };
      const customerResponse = await op("customer", {
        ...contact,
        email: "shop-a@example.test",
      });
      assert.equal(customerResponse.status, 200);
      const a = (await customerResponse.json()).id;
      const b = (
        await (
          await op("customer", {
            ...contact,
            name: "HTTP Shop B",
            email: "shop-b@example.test",
          })
        ).json()
      ).id;
      const warehouseResponse = await op("warehouse", {
        ...contact,
        code: "HTTP-A",
        customer_id: a,
      });
      assert.equal(warehouseResponse.status, 200);
      const warehouse = (await warehouseResponse.json()).id;
      const accountA = await (
        await op("account", {
          customer_id: a,
          email: "customer-a@example.test",
          name: "Customer A",
        })
      ).json();
      const accountB = await (
        await op("account", {
          customer_id: b,
          email: "customer-b@example.test",
          name: "Customer B",
        })
      ).json();
      const ca = (await post("/api/login", accountA)).headers
        .get("set-cookie")!
        .split(";")[0];
      const cb = (await post("/api/login", accountB)).headers
        .get("set-cookie")!
        .split(";")[0];
      const data = {
        reference: "HTTP-CUSTOMER-ORDER",
        customer_id: a,
        warehouse_id: warehouse,
        recipient: { ...contact, name: "Sample Recipient" },
        payment_mode: "cod",
        invoice_number: "HTTP-INV",
        invoice_date: "2026-11-19",
        carrier: "Delhivery",
        items: [
          {
            name: "Sample product",
            quantity: 2,
            price: "12.34",
            sku: "SKU-HTTP",
            hsn: "6109",
          },
        ],
        packages: [{ weight: "1", length: "20", width: "10", height: "5" }],
        notes: "",
      };
      const created = await op("order", data, ca);
      assert.equal(created.status, 200);
      const id = (await created.json()).id;
      const customerGet = (route: string, session: string) =>
        request(route, { headers: { Cookie: session } });
      const access = (body: unknown, session = cookie) => request("/api/access", {
        method: "POST",
        headers: { Cookie: session, Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const reason = "Synthetic access check";
      const enter = {action:"switch", from:null, customer_id:b, reason};
      assert.equal((await access(enter,ca)).status,403);
      assert.equal((await access(enter)).status,200);
      const probe = await get("/api/access?scope");
      assert.equal(probe.headers.get("cache-control"),"no-store");
      const info = await probe.json();
      assert.deepEqual(Object.keys(info),["user"]);
      assert.equal(info.user.customer_id,b);
      for (const route of ["/api/orders/export", "/api/reports", "/api/reports?format=xlsx"]) {
        const stale = await request(route, {
          headers: { Cookie: cookie, "X-Avon-Scope-Customer": "workspace" },
        });
        assert.equal(stale.status, 409);
        assert.equal(stale.headers.get("cache-control"), "no-store");
      }
      const context = await (await get("/api/access")).json();
      assert.equal(context.user.customer_id,b);
      assert.equal(context.user.role,"operator");
      assert.equal(context.user.switched,true);
      assert.equal(context.history.length,0);
      assert.equal((await get("/api/admin/users")).status,403);
      assert.equal((await op("order",{...data,reference:"SCOPED-OTHER"})).status,404);
      assert.doesNotMatch(await (await get("/api/orders/export")).text(),/HTTP-CUSTOMER-ORDER/);
      assert.equal((await access({...enter,from:b,customer_id:null})).status,200);
      assert.equal((await get("/api/admin/users")).status,200);
      const email = "p2-test@example.test";
      const invite = await access({action:"invite",reason,email,name:"Test Staff",customer_id:a,role:"viewer"});
      assert.equal(invite.status,200);
      assert.equal(invite.headers.get("cache-control"),"no-store");
      const link = await invite.json();
      assert.equal(link.sent,false);
      const redemption = {action:"redeem",code:link.code,password:"Synthetic-only-setup"};
      assert.equal((await access(redemption,"")).status,200);
      assert.equal((await access(redemption,"")).status,400);
      const login = await post("/api/login",{email,password:redemption.password});
      const scopedCookie = login.headers.get("set-cookie")!.split(";")[0];
      assert.equal((await customerGet("/api/access",scopedCookie)).status,200);
      assert.equal((await op("order",data,scopedCookie)).status,403);
      const disable = {action:"disable",reason,id:link.id,revision:2};
      assert.equal((await access(disable)).status,200);
      assert.equal((await customerGet("/api/orders/export",scopedCookie)).status,401);
      assert.equal((await customerGet("/api/access",scopedCookie)).status,401);
      assert.equal((await customerGet("/api/access?scope",scopedCookie)).status,401);
      const log = await (await get("/api/access")).json();
      assert.ok(log.history.some((h:{action:string})=>h.action==="disable"));
      assert.ok(!JSON.stringify(log).includes(link.code));
      console.log("PASS P2 local invitations, switched permissions, export scope, history and disabled sessions");
      assert.equal((await customerGet("/orders/" + id, ca)).status, 200);
      // Next may stream the shell with HTTP 200 before rendering notFound().
      const deniedDetail = await (
        await customerGet("/orders/" + id, cb)
      ).text();
      assert.match(deniedDetail, /That page/);
      assert.ok(!deniedDetail.includes("HTTP-CUSTOMER-ORDER"));
      assert.equal(
        (await op("order", { ...data, revision: 1 }, cb, id)).status,
        404,
      );
      assert.equal(
        (
          await op(
            "account",
            { customer_id: a, email: "e@example.test", name: "Escalation" },
            ca,
          )
        ).status,
        403,
      );
      assert.equal((await customerGet("/api/admin/users", ca)).status, 403);
      for (const route of [
        "/orders",
        "/dashboard",
        "/settings",
        "/warehouses",
        "/customers",
        "/api/orders/export",
      ]) {
        const response = await customerGet(route, cb);
        assert.equal(response.status, 200);
        const html = await response.text();
        assert.ok(
          !html.includes("HTTP-CUSTOMER-ORDER"),
          route + " leaked order",
        );
        assert.ok(!html.includes("HTTP Shop A"), route + " leaked customer");
      }
      assert.match(
        await (await customerGet("/api/orders/export", ca)).text(),
        /HTTP-CUSTOMER-ORDER/,
      );
      assert.equal(
        (
          await op(
            "order",
            { ...data, revision: 1, notes: "Persisted edit" },
            ca,
            id,
          )
        ).status,
        200,
      );
      assert.equal(
        (await op("order", { ...data, revision: 1 }, ca, id)).status,
        409,
      );
      assert.match(
        await (await customerGet("/orders/" + id, ca)).text(),
        /Persisted edit/,
      );
      const bulk = await op(
        "bulk",
        {
          action: "cancel",
          note: "Test cancellation",
          orders: [
            { id, revision: 2 },
            null,
            { revision: 1 },
            { id: "sample-1", revision: 1 },
          ],
        },
        ca,
      );
      assert.equal(bulk.status, 200);
      assert.deepEqual(
        (await bulk.json()).map((r: { status: string }) => r.status),
        ["saved", "error", "error", "error"],
      );
      assert.equal(
        (await op("order", { ...data, revision: 3 }, ca, id)).status,
        409,
      );
      // Exercise the actual shipping endpoints with two isolated customer sessions.
      const shippingOrderResponse = await op(
        "order",
        { ...data, reference: "HTTP-SHIPPING-ORDER" },
        ca,
      );
      assert.equal(shippingOrderResponse.status, 200);
      const shippingOrder = (await shippingOrderResponse.json()).id;
      assert.equal(
        (await op("shipping_quote", { order_id: shippingOrder }, cb)).status,
        404,
      );
      const quoted = await op(
        "shipping_quote",
        { order_id: shippingOrder },
        ca,
      );
      assert.equal(quoted.status, 200);
      const quote = (await quoted.json()).quotes[0];
      for (const action of ["shipping_quote", "shipping_book", "waybill_generate", "bulk_book", "bulk_quotes"]) {
        const response = await op(action, { mode: "live", order_id: shippingOrder, quote_id: quote.id }, ca);
        assert.equal(response.status, 503, action);
      }
      const bookingRequest = {
        quote_id: quote.id,
        request_key: "http-shipping-001",
        scenario: "timeout_after_booking",
      };
      assert.equal(
        (await (await op("shipping_book", bookingRequest, ca)).json()).state,
        "unknown",
      );
      const booked = await (
        await op("shipping_book", bookingRequest, ca)
      ).json();
      assert.equal(booked.state, "booked");
      const sid = booked.id;
      const exceptionResponse = await op("exception_open", {
        shipment_id: sid,
        kind: "npr",
        reason: "HTTP pickup exception",
      });
      assert.equal(exceptionResponse.status, 200);
      const caseId = (await exceptionResponse.json()).id;
      assert.equal(
        (
          await op(
            "exception_action",
            {
              cases: [{ id: caseId, revision: 1 }],
              action: "reattempt",
              note: "Try again",
            },
            cb,
          )
        ).status,
        200,
      );
      assert.equal(
        (
          await (
            await op(
              "exception_action",
              {
                cases: [{ id: caseId, revision: 1 }],
                action: "reattempt",
                note: "Try again",
              },
              ca,
            )
          ).json()
        ).results[0].status,
        "saved",
      );
      assert.equal(
        (await (await op("shipping_reconcile", bookingRequest, ca)).json()).id,
        sid,
      );
      const ownDetail = await (
        await customerGet("/shipments/" + sid, ca)
      ).text();
      assert.match(ownDetail, /SIM-/);
      assert.ok(
        !(await (await customerGet("/shipments/" + sid, cb)).text()).includes(
          "HTTP-SHIPPING-ORDER",
        ),
      );
      const printDocument = await (
        await customerGet("/shipments/" + sid + "/documents?type=label", ca)
      ).text();
      assert.match(printDocument, /NOT VALID FOR CARRIER HANDOVER/);
      assert.ok(
        !(
          await (
            await customerGet(
              "/shipments/" + sid + "/documents?type=invoice",
              cb,
            )
          ).text()
        ).includes("HTTP-SHIPPING-ORDER"),
      );
      const event = {
        id: sid,
        event_key: "http-delivery",
        status: "delivered",
        occurred_at: new Date(Date.now() + 1000).toISOString(),
        location: "Test destination",
        note: "Synthetic delivery scan",
      };
      assert.equal((await op("tracking_replay", event, ca)).status, 403);
      assert.equal((await op("tracking_replay", event)).status, 200);
      assert.equal(
        (await (await op("tracking_replay", event)).json()).disposition,
        "duplicate",
      );
      const issue = { id: sid, action: "issue", hours: 1, revision: 0 };
      assert.equal((await op("shipment_updates", issue, cb)).status, 404);
      const issued = await (await op("shipment_updates", issue, ca)).json();
      assert.ok(issued.token);
      const trackingView = (site = origin) =>
        request("/api/track", {
          method: "POST",
          headers: { Origin: site, "X-Tracking-Link": issued.token },
        });
      assert.equal((await trackingView("https://foreign.example")).status, 404);
      const shared = await trackingView();
      assert.equal(shared.status, 200);
      assert.equal(shared.headers.get("cache-control"), "private, no-store");
      const timeline = await shared.json();
      assert.equal(timeline.steps[0].step, "delivered");
      assert.deepEqual(Object.keys(timeline.steps[0]).sort(), ["at", "step"]);
      assert.ok(!logs.includes(issued.token));
      assert.equal(
        (
          await op(
            "shipment_updates",
            { id: sid, action: "revoke", revision: 1 },
            ca,
          )
        ).status,
        200,
      );
      assert.equal((await trackingView()).status, 404);
      const proofImage = await sharp({
        create: { width: 4, height: 4, channels: 3, background: "#ffffff" },
      })
        .png()
        .toBuffer();
      const proofResponse = await op(
        "pod_upload",
        {
          id: sid,
          filename: "http-proof.png",
          content: proofImage.toString("base64"),
        },
        ca,
      );
      assert.equal(proofResponse.status, 200);
      const proofId = (await proofResponse.json()).id;
      assert.equal((await request("/api/proofs/" + proofId)).status, 401);
      assert.equal(
        (await customerGet("/api/proofs/" + proofId, cb)).status,
        404,
      );
      const ownProof = await customerGet("/api/proofs/" + proofId, ca);
      assert.equal(ownProof.status, 200);
      assert.equal(ownProof.headers.get("content-type"), "image/png");
      assert.match(ownProof.headers.get("cache-control") || "", /no-store/);
      assert.equal(
        (
          await op(
            "pod_review",
            {
              id: proofId,
              revision: 1,
              decision: "verified",
              note: "Manual test check",
            },
            ca,
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await op("pod_review", {
            id: proofId,
            revision: 1,
            decision: "verified",
            note: "Manual test check",
          })
        ).status,
        200,
      );
      const returnQuote = (
        await (
          await op(
            "shipping_quote",
            { order_id: shippingOrder, parent_id: sid },
            ca,
          )
        ).json()
      ).quotes[0];
      const reverse = (
        await (
          await op(
            "shipping_book",
            {
              quote_id: returnQuote.id,
              request_key: "http-reverse-001",
              scenario: "success",
            },
            ca,
          )
        ).json()
      ).id;
      assert.ok(reverse);
      assert.equal(
        (
          await op("tracking_replay", {
            id: reverse,
            event_key: "http-return-received",
            status: "delivered",
            occurred_at: new Date(Date.now() + 2000).toISOString(),
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await op("return_qa", {
            id: reverse,
            revision: 2,
            decision: "accepted",
            note: "Synthetic parcel intact",
          })
        ).status,
        200,
      );
      for (const route of ["/shipments", "/returns", "/pod"])
        assert.ok(
          !(await (await customerGet(route, cb)).text()).includes(
            "HTTP-SHIPPING-ORDER",
          ),
          route + " leaked shipping data",
        );
      console.log(
        "PASS shipping quote/booking recovery, private labels/POD, tracking deduplication, reverse delivery, QA and cross-customer access",
      );
      const ruleData = {
        customer_id: a,
        name: "HTTP Rule A",
        priority: 10,
        active: 1,
        pin: "600",
        payment: "any",
        max_kg: 100,
        carrier: "Blue Dart",
      };
      assert.equal((await op("rule_save", ruleData, ca)).status, 403);
      assert.equal((await op("rule_save", ruleData)).status, 200);
      const channelResponse = await op("channel_save", {
        customer_id: a,
        name: "HTTP Channel A",
        active: 1,
        callbacks: 1,
      });
      assert.equal(channelResponse.status, 200);
      const channelId = (await channelResponse.json()).id;
      const sync = {
        channel_id: channelId,
        events: [
          {
            event_key: "http-channel-1",
            order: { ...data, reference: "HTTP-CHANNEL-ORDER" },
          },
        ],
      };
      assert.equal((await op("channel_sync", sync, cb)).status, 404);
      const imported = await (await op("channel_sync", sync, ca)).json();
      assert.equal(imported.results[0].status, "imported");
      assert.equal(
        (await (await op("channel_sync", sync, ca)).json()).results[0].status,
        "duplicate",
      );
      const rulePreviewRes = await op(
        "rule_preview",
        { order_id: imported.results[0].order_id, revision: 1 },
        ca,
      );
      assert.equal(rulePreviewRes.status, 200);
      const rulePreviewBody = await rulePreviewRes.json();
      assert.ok(rulePreviewBody.token);
      assert.equal(
        (
          await op(
            "rule_apply",
            {
              order_id: imported.results[0].order_id,
              revision: 1,
              token: rulePreviewBody.token,
            },
            ca,
          )
        ).status,
        200,
      );
      // H04: Two shops sharing identical reference ZZZ-SHARED are distinguishable in /automation
      const whB = (
        await (
          await op("warehouse", { ...contact, code: "HTTP-B", customer_id: b })
        ).json()
      ).id;
      const sharedA = (
        await (
          await op("order", { ...data, reference: "ZZZ-SHARED" }, ca)
        ).json()
      ).id;
      const sharedB = (
        await (
          await op(
            "order",
            { ...data, customer_id: b, warehouse_id: whB, reference: "ZZZ-SHARED" },
            cb,
          )
        ).json()
      ).id;
      const adminAutoHtml = await (await get("/automation")).text();
      assert.match(adminAutoHtml, /ZZZ-SHARED[\s\S]*HTTP Shop A/);
      assert.match(adminAutoHtml, /ZZZ-SHARED[\s\S]*HTTP Shop B/);
      assert.ok(adminAutoHtml.includes(`/orders/${sharedA}`));
      assert.ok(adminAutoHtml.includes(`/orders/${sharedB}`));
      const custAAutoHtml = await (await customerGet("/automation", ca)).text();
      assert.ok(custAAutoHtml.includes(`/orders/${sharedA}`));
      assert.ok(!custAAutoHtml.includes(`/orders/${sharedB}`));
      assert.equal(
        (
          await op(
            "feedback_save",
            { shipment_id: sid, score: 10, note: "HTTP good", revision: 0 },
            ca,
          )
        ).status,
        200,
      );
      assert.equal(
        (
          await op(
            "feedback_save",
            { shipment_id: sid, score: 1, revision: 0 },
            cb,
          )
        ).status,
        404,
      );
      const freight = {
        shipment_id: sid,
        quoted: "100",
        invoiced: "110",
        invoice_ref: "HTTP-COST",
        revision: 0,
      };
      assert.equal((await op("freight_save", freight, ca)).status, 403);
      assert.equal((await op("freight_save", freight)).status, 200);
      const reportResponse = await op(
        "report_save",
        {
          name: "HTTP private report",
          filters: { mode: "simulator" },
          interval_hours: 1,
        },
        ca,
      );
      assert.equal(reportResponse.status, 200);
      const reportId = (await reportResponse.json()).id;
      assert.equal((await op("report_run", { id: reportId }, cb)).status, 404);
      const run = await (await op("report_run", { id: reportId }, ca)).json();
      assert.equal(
        (await customerGet("/api/reports?run=" + run.id, cb)).status,
        404,
      );
      assert.match(
        await (await customerGet("/api/reports?run=" + run.id, ca)).text(),
        /HTTP-SHIPPING-ORDER/,
      );
      assert.equal((await request("/api/reports")).status, 401);
      const excelResponse = await customerGet("/api/reports?format=xlsx", ca);
      assert.equal(excelResponse.status, 200);
      assert.match(
        excelResponse.headers.get("content-type") || "",
        /spreadsheetml/,
      );
      const excelSummary = await readSheet(
        Buffer.from(await excelResponse.arrayBuffer()),
      );
      assert.equal(excelSummary[0][0], "Metric");
      const excelDefinition = await (
        await op(
          "report_save",
          {
            name: "HTTP Excel",
            format: "xlsx",
            interval_hours: 24,
            filters: { last_days: 7 },
          },
          ca,
        )
      ).json();
      const excelRun = await (
        await op("report_run", { id: excelDefinition.id }, ca)
      ).json();
      assert.equal(
        (await customerGet(`/api/reports?run=${excelRun.id}&format=xlsx`, cb))
          .status,
        404,
      );
      assert.equal(
        (await customerGet(`/api/reports?run=${excelRun.id}&format=xlsx`, ca))
          .status,
        200,
      );
      const settingsPost = (body: unknown, session: string, source = origin) =>
        request("/api/workspace", {
          method: "POST",
          headers: {
            Origin: source,
            Cookie: session,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        });
      assert.equal(
        (
          await settingsPost(
            {
              kind: "preferences",
              theme: "dark",
              density: "compact",
              revision: 0,
            },
            ca,
          )
        ).status,
        200,
      );
      assert.equal(
        (
          await settingsPost(
            {
              kind: "preferences",
              theme: "light",
              density: "compact",
              revision: 1,
            },
            ca,
            "https://invalid.test",
          )
        ).status,
        403,
      );
      assert.equal(
        (
          await settingsPost(
            {
              kind: "brand",
              name: "Forged",
              initials: "F",
              accent: "teal",
              revision: 1,
            },
            ca,
          )
        ).status,
        403,
      );
      assert.match(
        await (await customerGet("/settings", ca)).text(),
        /data-theme="dark"/,
      );
      assert.match(
        await (await customerGet("/settings", cb)).text(),
        /data-theme="light"/,
      );
      const invoiceDb = openDatabase(path);
      const invoiceAwb = String(
        invoiceDb.prepare("SELECT awb FROM shipments WHERE id=?").get(sid)!.awb,
      );
      invoiceDb.close();
      const invoiceInput = {
        kind: "freight",
        rows: [
          {
            awb: invoiceAwb,
            event_key: "http-stage7-invoice",
            invoice_ref: "HTTP-COST-2",
            quoted: "100",
            invoiced: "105",
            revision: 1,
          },
        ],
      };
      assert.equal(
        (await op("reconciliation_preview", invoiceInput, ca)).status,
        403,
      );
      const invoicePreview = await (
        await op("reconciliation_preview", invoiceInput)
      ).json();
      assert.equal(invoicePreview.results[0].status, "valid");
      assert.equal(
        (await (await op("reconciliation_import", invoiceInput)).json())
          .results[0].status,
        "saved",
      );
      assert.equal(
        (await (await op("reconciliation_import", invoiceInput)).json())
          .results[0].status,
        "duplicate",
      );
      assert.equal(
        (
          await op("freight_resolve", {
            shipment_id: sid,
            revision: 2,
            resolution: "resolved",
            note: "Verified supplied correction",
          })
        ).status,
        200,
      );
      console.log(
        "PASS Stage 7 Excel snapshots/download ownership, preferences isolation/origin checks and invoice reconciliation/retry",
      );
      assert.ok(
        !(await (await customerGet("/api/reports", cb)).text()).includes(
          "HTTP-SHIPPING-ORDER",
        ),
      );
      for (const route of [
        "/exceptions",
        "/automation",
        "/integrations",
        "/analytics",
        "/insights",
        "/insights?q=HTTP-SHIPPING&q=ignored",
        "/dispatch",
      ]) {
        const own = await customerGet(route, ca);
        assert.equal(own.status, 200);
        const pageBody = await own.text();
        assert.ok(
          !pageBody.includes("Application error") &&
            !pageBody.includes("Something didn’t load"),
          route + " failed to render",
        );
        const other = await (await customerGet(route, cb)).text();
        assert.ok(
          !other.includes("HTTP-SHIPPING-ORDER") &&
            !other.includes("HTTP Channel A") &&
            !other.includes("HTTP Rule A"),
          route + " leaked customer data",
        );
      }
      console.log(
        "PASS Stage 4 exception requests, rules, channel retries, private reports, freight, feedback and scoped pages",
      );
      const phase6Order = await (
        await op("order", { ...data, reference: "HTTP-PHASE6" }, ca)
      ).json();
      const packing = {
        kind: "packing",
        customer_id: a,
        name: "HTTP Packing A",
        active: 1,
        priority: 1,
        country: "IN",
        prefix: "",
        warehouse_id: warehouse,
        sku: "SKU-HTTP",
        units: 1,
        unit_weight: "0.5",
        tare: "0.1",
        length: 10,
        width: 10,
        height: 10,
        max_kg: 2,
      };
      assert.equal((await op("dispatch_profile", packing, ca)).status, 403);
      assert.equal((await op("dispatch_profile", packing)).status, 200);
      assert.equal(
        (
          await op(
            "packing_preview",
            { order_id: phase6Order.id, revision: 1 },
            cb,
          )
        ).status,
        404,
      );
      const plan = await (
        await op(
          "packing_preview",
          { order_id: phase6Order.id, revision: 1 },
          ca,
        )
      ).json();
      assert.equal(plan.packages.length, 2);
      assert.equal(
        (
          await op(
            "packing_apply",
            { order_id: phase6Order.id, revision: 1, token: plan.token },
            ca,
          )
        ).status,
        200,
      );
      const split = await (
        await op(
          "order_transform",
          {
            kind: "split",
            sources: [{ id: phase6Order.id, revision: 2 }],
            quantities: [1],
            reference_a: "HTTP-P6-A",
            reference_b: "HTTP-P6-B",
            packages_a: data.packages,
            packages_b: data.packages,
          },
          ca,
        )
      ).json();
      assert.equal(split.results.length, 2);
      const merged = await (
        await op(
          "order_transform",
          {
            kind: "merge",
            sources: split.results.map((r: { id: string }) => ({
              id: r.id,
              revision: 1,
            })),
            reference: "HTTP-P6-MERGED",
          },
          ca,
        )
      ).json();
      const quoteBatch = await (
        await op(
          "bulk_quotes",
          { orders: [merged.results[0].id], strategy: "balanced" },
          ca,
        )
      ).json();
      const bookingRows = [
        {
          quote_id: quoteBatch[0].quote.id,
          request_key: "http-phase6-bulk-001",
        },
      ];
      const bookedBatch = await (
        await op("bulk_book", { rows: bookingRows }, ca)
      ).json();
      assert.equal(bookedBatch.results[0].status, "booked");
      assert.equal(
        (await (await op("bulk_book", { rows: bookingRows }, ca)).json())
          .results[0].id,
        bookedBatch.results[0].id,
      );
      const inspection = openDatabase(path),
        awb = inspection
          .prepare("SELECT awb FROM shipments WHERE id=?")
          .get(bookedBatch.results[0].id)!.awb;
      inspection.close();
      const trackRows = [
        {
          awb,
          event_key: "http-phase6-file-event",
          status: "in_transit",
          occurred_at: new Date().toISOString(),
          location: "Test",
          note: "CSV-equivalent payload",
        },
      ];
      assert.equal(
        (await op("tracking_preview", { rows: trackRows }, ca)).status,
        403,
      );
      assert.equal(
        (await (await op("tracking_preview", { rows: trackRows })).json())
          .results[0].status,
        "valid",
      );
      assert.equal(
        (await (await op("tracking_import", { rows: trackRows })).json())
          .results[0].status,
        "saved",
      );
      assert.ok(
        !(
          await (await customerGet("/dispatch?customer=" + a, cb)).text()
        ).includes("HTTP Packing A"),
      );
      console.log(
        "PASS Phase 6 packing preview/apply, split/merge, batch booking retry, tracking import and customer isolation",
      );
      // Verify Excel template download, unique order/parcel numbers, mapper delete, and 1-click barcode waybill.
      const templateRes = await customerGet("/api/orders/template", ca);
      assert.equal(templateRes.status, 200);
      const templateBuf = Buffer.from(await templateRes.arrayBuffer());
      const templateSheet = await readSheet(templateBuf);
      assert.equal(templateSheet[0].length, 73);
      assert.deepEqual(templateSheet[0].slice(71), ["Shipment Mode", "Volumetric Weight (kg)"]);
      assert.equal(templateSheet[0][1], "Order ID");
      assert.equal(templateSheet[0][17], "Parcel Reference No");
      const sample = Object.fromEntries(templateSheet[0].map((key, i) =>
        [String(key), String(templateSheet[1][i] ?? "")],
      ));
      const upload = {
        customer_id: a, warehouse_id: warehouse, group_by_order: true,
        mapping: bulkExcelPresetMapping,
        rows: Array.from({ length: 10 }, (_, i) => ({
          ...sample, "Order ID": "HTTP-BOXES", "Parcel Reference No": "HTTP-BOXES-P",
          "Box No": String(i + 1), "Shipment Mode": "Cargo",
          "Volumetric Weight (kg)": String(i + 1.125),
        })),
      };
      const previewRows = await (await op("preview", upload, ca)).json();
      assert.equal(previewRows.length, 10);
      for (const row of previewRows) assert.equal(row.status, "ready", row.message);
      const importedRows = await (await op("import", {
        ...upload, preview_keys: previewRows.map((r: {preview_key: string}) => r.preview_key),
      }, ca)).json();
      assert.equal(importedRows.length, 10);
      for (const row of importedRows) {
        assert.equal(row.status, "imported", row.message);
        assert.equal(row.id, importedRows[0].id);
      }
      const detail = await (await customerGet("/orders/" + importedRows[0].id, ca)).text();
      assert.match(detail, /Cargo/);
      for (const row of upload.rows) assert.ok(detail.includes(row["Volumetric Weight (kg)"]));
      console.log("PASS downloaded Excel template, preview, import and ten saved box weights");
      const genNums = await (
        await op("order_numbers", { customer_id: a }, ca)
      ).json();
      assert.match(genNums.reference, /^AVN-\d{8}-[A-F0-9]{6}$/);
      assert.match(genNums.parcel_reference, /^PRC-\d{8}-[A-F0-9]{6}$/);
      assert.equal(
        (
          await op(
            "mapping",
            { name: "Temp Mapper", mapping: { reference: "Order ID" } },
            ca,
          )
        ).status,
        200,
      );
      assert.equal(
        (await op("mapping_delete", { name: "Temp Mapper" }, ca)).status,
        200,
      );
      const wbOrderId = (
        await (
          await op(
            "order",
            {
              ...data,
              reference: genNums.reference,
              parcel_reference: genNums.parcel_reference,
              ewaybill_no: "EWB998877",
            },
            ca,
          )
        ).json()
      ).id;
      assert.equal(
        (await op("waybill_generate", { order_id: wbOrderId }, cb)).status,
        404,
      );
      const wb = await (
        await op("waybill_generate", { order_id: wbOrderId }, ca)
      ).json();
      assert.match(wb.awb, /^SIM-[A-F0-9]{16}$/);
      const waybillHtml = await (
        await customerGet(`/shipments/${wb.id}/documents?type=waybill`, ca)
      ).text();
      assert.match(waybillHtml, /Shipping Waybill/);
      assert.match(waybillHtml, new RegExp(wb.awb));
      assert.match(waybillHtml, new RegExp(genNums.parcel_reference));
      assert.match(waybillHtml, /Tracking number barcode/);
      const orderPageHtml = await (
        await customerGet("/orders?q=" + encodeURIComponent(wb.awb), ca)
      ).text();
      assert.match(orderPageHtml, new RegExp(wb.awb));
      assert.match(orderPageHtml, new RegExp(genNums.parcel_reference));
      console.log(
        "PASS 73-column Excel template, Manage Mapper delete, unique references and 1-click barcode waybill generation",
      );
      assert.equal(
        (
          await op(
            "carrier_save",
            {
              carrier_slug: "bluedart",
              alias_name: "CUSTOMER-DENIED",
              environment: "sandbox",
              services: ["DomesticPriority"],
              terms_accepted: true,
              active: true,
            },
            ca,
          )
        ).status,
        403,
      );
      const savedCarrierRes = await op("carrier_save", {
        carrier_slug: "bluedart",
        alias_name: "BLUEDART-HTTP-405672",
        environment: "sandbox",
        vendor_id: "3532332635",
        services: ["DomesticPriority", "Apex", "Ground"],
        credentials: {
          customer_code: "405672",
          login_id: "BOM405672",
          origin_area: "BOM",
          api_type: "S",
          licence_key: "http-test-secret-8899",
        },
        terms_accepted: true,
        active: true,
      });
      assert.equal(savedCarrierRes.status, 200);
      const savedCarrier = await savedCarrierRes.json();
      const carrierCheck = await (
        await op("carrier_check", { id: savedCarrier.id })
      ).json();
      assert.equal(carrierCheck.ready_for_adapter, true);
      assert.equal(carrierCheck.connected, false);
      assert.equal(carrierCheck.mode, "local_config_only");
      const integrationsHtml = await (await get("/integrations")).text();
      assert.match(integrationsHtml, /Service Configuration/);
      assert.match(integrationsHtml, /BLUEDART-HTTP-405672/);
      assert.doesNotMatch(integrationsHtml, /http-test-secret-8899/);
      const toggledCarrier = await (
        await op("carrier_toggle", {
          id: savedCarrier.id,
          revision: 1,
          active: false,
        })
      ).json();
      assert.equal(toggledCarrier.active, false);
      assert.equal(
        (
          await op("carrier_delete", {
            id: savedCarrier.id,
            revision: toggledCarrier.revision,
          })
        ).status,
        200,
      );
      console.log(
        "PASS Blue Dart carrier integration wizard API, AES-256-GCM vault masking, readiness check, toggle and RBAC",
      );
      assert.equal(
        (
          await op("customer", {
            ...contact,
            id: a,
            email: "shop-a@example.test",
            revision: 1,
            active: 0,
          })
        ).status,
        200,
      );
      assert.equal((await customerGet("/orders", ca)).status, 307);
      assert.equal((await op("customer", {
        ...contact, id: a, email: "shop-a@example.test", revision: 2, active: 1,
      })).status, 200);
      assert.equal((await customerGet("/orders", ca)).status, 307,
        "Reactivation must not restore the old customer session");
      assert.equal((await customerGet("/orders", cb)).status, 200);
      console.log(
        "PASS customer provisioning, isolation on all read surfaces, ownership forgery, revision conflicts, partial bulk results and archive/session invalidation",
      );
    }
    const noResults = await get("/dashboard?q=nonexistent-query");
    assert.match(await noResults.text(), /No activity found/);
    assert.equal((await post("/api/logout", {}, cookie)).status, 303);
    assert.equal((await get("/api/admin/users")).status, 401);
    assert.equal((await get("/dashboard")).status, 307);
    console.log(
      `PASS ${account.role}: sign-in, authorization, profile persistence, origin checks, navigation, search and logout`,
    );
  }
  // Simulate an incompatible database on the disposable instance only.
  const probeDb = openDatabase(path);
  try {
    probeDb.exec("INSERT INTO schema_migrations VALUES(999,0)");
    assert.equal((await request("/api/ready")).status, 503);
    assert.equal((await request("/api/health")).status, 200);
    probeDb.exec("DELETE FROM schema_migrations WHERE version=999");
    assert.equal((await request("/api/ready")).status, 200);
  } finally { probeDb.close(); }

  // Hold a real request open during shutdown. IPC also works on Windows,
  // where child.kill() can terminate the process without delivering SIGTERM.
  const body = "email=invalid&password=" + marker;
  const inFlight = httpRequest(origin + "/api/login", {
    method: "POST",
    headers: { Origin: origin, Expect: "100-continue",
      "Content-Length": Buffer.byteLength(body),
      "Content-Type": "application/x-www-form-urlencoded" },
  });
  const signal = AbortSignal.timeout(12000);
  const response = once(inFlight, "response", { signal });
  const accepted = once(inFlight, "continue", { signal });
  inFlight.flushHeaders();
  await accepted;
  const stopped = once(server, "close", { signal });
  server.send("shutdown");
  while (!logs.includes('"event":"draining"')) await once(server.stdout!, "data", { signal });
  inFlight.end(body);
  const [reply] = await response;
  assert.equal(reply.statusCode, 303);
  reply.resume();
  assert.equal((await stopped)[0], 0);
  assert.ok(logs.includes('"event":"stopped"'));
  assert.ok(logs.includes(healthId!) && logs.includes(pageId));
  assert.ok(!logs.includes(marker), "Request metadata or body leaked into logs");
  console.log("PASS P5 readiness, correlation, redaction and graceful HTTP drain");
  console.log(
    "PASS unauthenticated and invalid-credential checks. All HTTP checks passed.",
  );
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  server.kill();
  if (server.exitCode === null && server.signalCode === null)
    await new Promise<void>((resolve) => server.once("exit", () => resolve()));
  // Generated test directory is the sole cleanup target; never the workspace database.
  rmSync(directory, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
}
