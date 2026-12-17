CREATE TABLE carrier_integrations (
  id TEXT PRIMARY KEY,
  customer_id TEXT REFERENCES customers(id) ON DELETE RESTRICT,
  carrier_slug TEXT NOT NULL CHECK (carrier_slug IN ('bluedart','delhivery','dtdc','fedex','dhl','inhouse')),
  alias_name TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('production','sandbox')),
  vendor_id TEXT NOT NULL DEFAULT '',
  services_json TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  credentials_enc TEXT NOT NULL DEFAULT '',
  credentials_meta TEXT NOT NULL DEFAULT '{}',
  label_settings TEXT NOT NULL DEFAULT '{}',
  poc_details TEXT NOT NULL DEFAULT '{}',
  terms_accepted INTEGER NOT NULL DEFAULT 0 CHECK (terms_accepted IN (0,1)),
  terms_accepted_at INTEGER,
  revision INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX carrier_alias_workspace ON carrier_integrations(alias_name COLLATE NOCASE) WHERE customer_id IS NULL;
CREATE UNIQUE INDEX carrier_alias_customer ON carrier_integrations(customer_id, alias_name COLLATE NOCASE) WHERE customer_id IS NOT NULL;
CREATE INDEX carrier_integrations_scope ON carrier_integrations(customer_id, active, carrier_slug);
