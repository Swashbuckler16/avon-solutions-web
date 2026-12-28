import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";
import { saveCustomer } from "../lib/orders.ts";
import type { User } from "../lib/auth-core.ts";
import {
  checkCarrierReadiness,
  decryptSecrets,
  deleteCarrierIntegration,
  encryptSecrets,
  listCarrierIntegrations,
  saveCarrierIntegration,
  toggleCarrierIntegration,
} from "../lib/carriers.ts";

function setup() {
  process.env.AVON_CREDENTIAL_KEY = "test-carrier-vault-key-32-chars-minimum";
  const db = openDatabase(":memory:");
  return { db };
}

test("AES-256-GCM credential vault encrypts secrets and enforces AAD binding", () => {
  process.env.AVON_CREDENTIAL_KEY = "test-carrier-vault-key-32-chars-minimum";
  const blob = encryptSecrets(
    { licence_key: "BD-SECRET-9988", client_secret: "JWT-SEC-1234" },
    "bluedart:acc-1",
  );
  assert.ok(blob.startsWith("v1:"));
  assert.ok(!blob.includes("BD-SECRET-9988"));
  assert.deepEqual(decryptSecrets(blob, "bluedart:acc-1"), {
    licence_key: "BD-SECRET-9988",
    client_secret: "JWT-SEC-1234",
  });
  assert.throws(() => decryptSecrets(blob, "bluedart:acc-2"));
});

test("Blue Dart carrier integration encrypts secrets, preserves on edit, enforces terms, RBAC and customer isolation", async () => {
  const { db } = setup();
  try {
    await seed(db);
    const admin = db
      .prepare("SELECT id,email,name,role,customer_id FROM users WHERE role='admin'")
      .get() as User;
    const operator = db
      .prepare(
        "SELECT id,email,name,role,customer_id FROM users WHERE role='operator' AND customer_id IS NULL",
      )
      .get() as User;

    const customerAId = saveCustomer(db, admin, {
      name: "Alpha Corp",
      email: "ops@alpha.example",
      phone: "9820011111",
      address: "100 Industrial Estate",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400001",
      active: 1,
    });
    const customerBId = saveCustomer(db, admin, {
      name: "Beta Corp",
      email: "ops@beta.example",
      phone: "9820022222",
      address: "200 Logistics Park",
      city: "Delhi",
      state: "Delhi",
      pincode: "110001",
      active: 1,
    });
    const customerA: User = {
      id: "cust-a-user",
      email: "a@alpha.example",
      name: "Alpha User",
      role: "operator",
      customer_id: customerAId,
    };
    const customerB: User = {
      id: "cust-b-user",
      email: "b@beta.example",
      name: "Beta User",
      role: "operator",
      customer_id: customerBId,
    };

    // Non-admin cannot create carrier accounts
    assert.throws(
      () =>
        saveCarrierIntegration(db, operator, {
          carrier_slug: "bluedart",
          alias_name: "BD-DENIED",
          environment: "sandbox",
          services: ["DomesticPriority"],
          terms_accepted: true,
          active: true,
        }),
      /administrators/,
    );

    // Activating without accepting Terms & Conditions fails
    assert.throws(
      () =>
        saveCarrierIntegration(db, admin, {
          carrier_slug: "bluedart",
          alias_name: "BD-NO-TERMS",
          environment: "sandbox",
          services: ["DomesticPriority"],
          terms_accepted: false,
          active: true,
        }),
      /Terms & Conditions/,
    );

    // Invalid Blue Dart Origin Area fails validation
    assert.throws(
      () =>
        saveCarrierIntegration(db, admin, {
          carrier_slug: "bluedart",
          alias_name: "BD-BAD-HUB",
          environment: "sandbox",
          services: ["DomesticPriority"],
          credentials: { origin_area: "MUMBAI" },
          terms_accepted: true,
          active: true,
        }),
      /3-letter/,
    );

    // Unsupported ZPL output format is rejected explicitly until implemented
    assert.throws(
      () =>
        saveCarrierIntegration(db, admin, {
          carrier_slug: "bluedart",
          alias_name: "BD-NO-ZPL",
          environment: "sandbox",
          services: ["DomesticPriority"],
          label_settings: { paper_size: "4x6", format: "zpl" },
          terms_accepted: true,
          active: true,
        }),
      /ZPL/i,
    );

    // Create workspace-wide Blue Dart Production account
    const created = saveCarrierIntegration(db, admin, {
      carrier_slug: "bluedart",
      alias_name: "BLUEDART-427173",
      environment: "production",
      vendor_id: "7243003498",
      services: ["DomesticPriority", "Apex", "Ground", "EXPRESS_WORLDWIDE"],
      credentials: {
        customer_code: "427173",
        login_id: "BOM427173",
        origin_area: "bom",
        api_type: "S",
        licence_key: "bd-live-waybill-secret-9988",
        client_id: "dhl-client-01",
        client_secret: "dhl-jwt-secret-7766",
      },
      label_settings: {
        paper_size: "4x6",
        format: "pdf",
        show_shipper_phone: true,
        show_parcel_ref: true,
        show_sku_summary: true,
        show_cod_box: true,
        footer_note: "Return to Avon Mumbai Hub",
      },
      poc_details: {
        name: "Blue Dart KAM",
        email: "kam@bluedart.example",
        phone: "9820012345",
      },
      terms_accepted: true,
      active: true,
    });
    assert.ok(created.id);

    // Raw DB must not store plaintext secrets
    const rawRow = db
      .prepare("SELECT credentials_enc, credentials_meta FROM carrier_integrations WHERE id=?")
      .get(created.id) as { credentials_enc: string; credentials_meta: string };
    assert.ok(rawRow.credentials_enc.startsWith("v1:"));
    assert.ok(!rawRow.credentials_enc.includes("bd-live-waybill-secret-9988"));
    assert.ok(!rawRow.credentials_meta.includes("bd-live-waybill-secret-9988"));
    assert.match(rawRow.credentials_meta, /••••9988/);

    // Readiness check passes and reports local_config_only
    const check = checkCarrierReadiness(db, admin, { id: created.id });
    assert.equal(check.ready_for_adapter, true);
    assert.equal(check.apigee_configured, true);
    assert.equal(check.mode, "local_config_only");
    assert.equal(check.scope, "Workspace");
    assert.equal(check.enabled, true);
    assert.equal(check.connected, false);

    // Update without re-entering secrets preserves encrypted secrets & increments revision
    saveCarrierIntegration(db, admin, {
      id: created.id,
      revision: 1,
      carrier_slug: "bluedart",
      alias_name: "BLUEDART-427173 RP",
      environment: "production",
      vendor_id: "7243003498",
      services: ["DomesticPriority", "Apex", "Ground"],
      credentials: {
        customer_code: "427173",
        login_id: "BOM427173",
        origin_area: "BOM",
        api_type: "S",
        licence_key: "",
      },
      terms_accepted: true,
      active: true,
    });
    const afterEdit = listCarrierIntegrations(db, admin)[0];
    assert.equal(afterEdit.revision, 2);
    assert.equal(afterEdit.credentials_meta.has_licence_key, true);
    assert.equal(afterEdit.credentials_meta.licence_key_hint, "••••9988");

    // Stale revision rejected
    assert.throws(
      () =>
        toggleCarrierIntegration(db, admin, {
          id: created.id,
          revision: 1,
          active: false,
        }),
      /changed/,
    );

    // Create customer-A-scoped carrier account
    const custScoped = saveCarrierIntegration(db, admin, {
      carrier_slug: "bluedart",
      alias_name: "ALPHA-BD-DEDICATED",
      environment: "sandbox",
      customer_id: customerAId,
      vendor_id: "999111222",
      services: ["DomesticPriority"],
      credentials: {
        customer_code: "111222",
        login_id: "DEL111222",
        origin_area: "DEL",
        licence_key: "alpha-secret-4321",
      },
      terms_accepted: true,
      active: true,
    });

    const scopedCheck = checkCarrierReadiness(db, admin, { id: custScoped.id });
    assert.equal(scopedCheck.apigee_configured, false);
    assert.notEqual(scopedCheck.scope, "Workspace");
    assert.equal(scopedCheck.connected, false);
    assert.throws(
      () => checkCarrierReadiness(db, customerA, { id: custScoped.id }),
      /administrators/,
    );
    // Customer A sees workspace + own account, with secrets/POC/vendor stripped
    const listA = listCarrierIntegrations(db, customerA);
    assert.equal(listA.length, 2);
    assert.deepEqual(listA[0].credentials_meta, {});
    assert.equal(listA[0].vendor_id, "");
    assert.equal(listA[0].poc_details.email, "");

    // Customer B sees ONLY workspace account, NOT Customer A's dedicated account
    const listB = listCarrierIntegrations(db, customerB);
    assert.equal(listB.length, 1);
    assert.equal(listB[0].id, created.id);

    // Toggle off & delete works cleanly
    const toggled = toggleCarrierIntegration(db, admin, {
      id: custScoped.id,
      revision: 1,
      active: false,
    });
    assert.equal(toggled.active, false);
    const deleted = deleteCarrierIntegration(db, admin, {
      id: custScoped.id,
      revision: toggled.revision,
    });
    assert.equal(deleted.deleted, true);
  } finally {
    db.close();
  }
});
