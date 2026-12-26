export type CarrierSlug =
  | "bluedart"
  | "delhivery"
  | "dtdc"
  | "fedex"
  | "dhl"
  | "inhouse";

export type CarrierEnvironment = "production" | "sandbox";

export type CredentialFieldSpec = {
  key: string;
  label: string;
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  help?: string;
  maxLength?: number;
  uppercase?: boolean;
  options?: { value: string; label: string }[];
};

export type CarrierSpec = {
  slug: CarrierSlug;
  name: string;
  shortLabel: string;
  summary: string;
  authMode: string;
  services: { code: string; label: string }[];
  fields: CredentialFieldSpec[];
  defaultEndpoints: {
    sandbox: string;
    production: string;
  };
};

export const CARRIER_CATALOG: CarrierSpec[] = [
  {
    slug: "bluedart",
    name: "Blue Dart",
    shortLabel: "BLUE DART",
    summary:
      "Primary domestic & international express courier (NetConnect / REST JWT Waybill, Location Finder & Tracking).",
    authMode: "JWT Consumer Key/Secret + Waybill & Tracking Licence Keys",
    services: [
      { code: "DomesticPriority", label: "DomesticPriority (D · Air Express)" },
      { code: "Apex", label: "Apex (A · Air Package Express)" },
      { code: "Ground", label: "Ground (E · Dart SurfaceLine)" },
      { code: "EXPRESS_WORLDWIDE", label: "EXPRESS_WORLDWIDE (International)" },
    ],
    fields: [
      {
        key: "customer_code",
        label: "Customer Code",
        required: true,
        placeholder: "e.g. 405672",
        help: "6-digit Blue Dart billing customer code mapped to your account.",
        maxLength: 32,
      },
      {
        key: "login_id",
        label: "Login ID",
        required: true,
        placeholder: "e.g. BOM405672",
        help: "Blue Dart API username / LoginID assigned by your account manager.",
        maxLength: 64,
      },
      {
        key: "origin_area",
        label: "Origin Area (3-letter Hub)",
        required: true,
        placeholder: "e.g. BOM",
        help: "Mandatory 3-letter Blue Dart pickup hub code (BOM, DEL, BLR, MAA, HYD).",
        maxLength: 3,
        uppercase: true,
      },
      {
        key: "api_type",
        label: "API Type",
        options: [
          { value: "S", label: "S · Shipping & Waybill" },
          { value: "T", label: "T · Tracking Only" },
        ],
        help: "Blue Dart profile Api_type flag (usually S for waybill + tracking).",
      },
      {
        key: "licence_key",
        label: "Waybill Licence Key",
        secret: true,
        required: true,
        placeholder: "Enter Blue Dart shipping LicenceKey",
        help: "Encrypted at rest (AES-256-GCM). Required for GenerateWayBill.",
        maxLength: 200,
      },
      {
        key: "tracking_licence_key",
        label: "Tracking Licence Key",
        secret: true,
        placeholder: "Optional separate tracking LicenceKey",
        help: "Leave blank if your account uses the same key for tracking.",
        maxLength: 200,
      },
      {
        key: "client_id",
        label: "Portal Consumer / Client ID (JWT)",
        placeholder: "DHL / Blue Dart Developer Portal Client ID",
        help: "Required for modern REST JWT authentication.",
        maxLength: 160,
      },
      {
        key: "client_secret",
        label: "Portal Consumer / Client Secret (JWT)",
        secret: true,
        placeholder: "Enter JWT Client Secret",
        help: "Encrypted at rest. Used with Client ID to fetch short-lived JWT tokens.",
        maxLength: 240,
      },
      {
        key: "base_url",
        label: "Custom API Base URL (optional)",
        placeholder: "https://apigateway-sandbox.bluedart.com/...",
        help: "Override default sandbox/production gateway URL if specified in your Blue Dart API doc.",
        maxLength: 240,
      },
    ],
    defaultEndpoints: {
      sandbox: "Blue Dart Sandbox Gateway (configured once API doc is attached)",
      production:
        "Blue Dart Production Gateway (configured once API doc is attached)",
    },
  },
  {
    slug: "delhivery",
    name: "Delhivery",
    shortLabel: "DELHIVERY",
    summary: "Pan-India surface and air e-commerce parcel & B2B carrier.",
    authMode: "Static API Token + Registered Warehouse Name",
    services: [
      { code: "Express", label: "Express (Air)" },
      { code: "Surface", label: "Surface (Standard)" },
      { code: "Heavy", label: "Heavy / LTL" },
      { code: "Reverse", label: "Reverse Pickup" },
    ],
    fields: [
      {
        key: "client_name",
        label: "Registered Client Name",
        required: true,
        placeholder: "Exact Delhivery client/account name",
        maxLength: 80,
      },
      {
        key: "pickup_location",
        label: "Default Registered Pickup Name",
        placeholder: "Exact warehouse name in Delhivery One",
        maxLength: 80,
      },
      {
        key: "api_token",
        label: "API Token",
        secret: true,
        required: true,
        placeholder: "Enter Delhivery API token",
        maxLength: 240,
      },
    ],
    defaultEndpoints: {
      sandbox: "https://staging-express.delhivery.com",
      production: "https://track.delhivery.com",
    },
  },
  {
    slug: "dtdc",
    name: "DTDC",
    shortLabel: "DTDC",
    summary: "Domestic courier & cargo carrier with express and ground lanes.",
    authMode: "Customer Code + API Key / Service Token",
    services: [
      { code: "Express", label: "Express / Air" },
      { code: "Priority", label: "Priority" },
      { code: "Ground", label: "Ground / Surface" },
      { code: "Lite", label: "Lite" },
    ],
    fields: [
      {
        key: "customer_code",
        label: "Customer Code",
        required: true,
        placeholder: "e.g. GL1234",
        maxLength: 40,
      },
      {
        key: "api_key",
        label: "API Key",
        secret: true,
        required: true,
        placeholder: "Enter DTDC API key",
        maxLength: 240,
      },
      {
        key: "service_token",
        label: "Tracking / X-Access-Token",
        secret: true,
        placeholder: "Optional tracking token",
        maxLength: 240,
      },
    ],
    defaultEndpoints: {
      sandbox: "DTDC UAT Gateway",
      production: "DTDC Production Gateway",
    },
  },
  {
    slug: "fedex",
    name: "FedEx",
    shortLabel: "FEDEX",
    summary: "Domestic & international express parcel and air freight.",
    authMode: "OAuth 2.0 Client Credentials + Account Number",
    services: [
      { code: "PRIORITY_OVERNIGHT", label: "Priority Overnight" },
      { code: "STANDARD_OVERNIGHT", label: "Standard Overnight" },
      { code: "FEDEX_GROUND", label: "FedEx Ground" },
      { code: "INTERNATIONAL_PRIORITY", label: "International Priority" },
    ],
    fields: [
      {
        key: "account_number",
        label: "Account Number",
        required: true,
        placeholder: "9-digit FedEx account number",
        maxLength: 40,
      },
      {
        key: "client_id",
        label: "OAuth Client ID",
        required: true,
        placeholder: "FedEx Developer Portal API Key",
        maxLength: 160,
      },
      {
        key: "client_secret",
        label: "OAuth Client Secret",
        secret: true,
        required: true,
        placeholder: "Enter FedEx Secret Key",
        maxLength: 240,
      },
    ],
    defaultEndpoints: {
      sandbox: "https://apis-sandbox.fedex.com",
      production: "https://apis.fedex.com",
    },
  },
  {
    slug: "dhl",
    name: "DHL Express",
    shortLabel: "DHL EXPRESS",
    summary: "International express courier via MyDHL API.",
    authMode: "MyDHL API Key & Secret + Shipper Account",
    services: [
      { code: "EXPRESS_WORLDWIDE", label: "Express Worldwide" },
      { code: "EXPRESS_12_00", label: "Express 12:00" },
      { code: "ECONOMY_SELECT", label: "Economy Select" },
    ],
    fields: [
      {
        key: "account_number",
        label: "Shipper Account Number",
        required: true,
        placeholder: "9-digit DHL shipper account",
        maxLength: 40,
      },
      {
        key: "api_key",
        label: "MyDHL API Key",
        required: true,
        placeholder: "Enter MyDHL API key",
        maxLength: 160,
      },
      {
        key: "api_secret",
        label: "MyDHL API Secret",
        secret: true,
        required: true,
        placeholder: "Enter MyDHL API secret",
        maxLength: 240,
      },
    ],
    defaultEndpoints: {
      sandbox: "https://express.api.dhl.com/mydhlapi/test",
      production: "https://express.api.dhl.com/mydhlapi",
    },
  },
  {
    slug: "inhouse",
    name: "Cloudhandz In-House Fleet",
    shortLabel: "CLOUDHANDZ FLEET",
    summary:
      "Internal Cloudhandz drivers & vans using Cloudhandz-issued Code 128B waybills with no external courier API required.",
    authMode: "Internal Dispatch Hub Code (No External API Key Needed)",
    services: [
      { code: "SameDay", label: "Same-Day Van" },
      { code: "NextDay", label: "Next-Day Hub Delivery" },
      { code: "ScheduledVan", label: "Scheduled B2B Slot" },
    ],
    fields: [
      {
        key: "hub_code",
        label: "Dispatch Hub Code",
        required: true,
        placeholder: "e.g. BOM-HUB1",
        maxLength: 24,
        uppercase: true,
      },
      {
        key: "dispatch_prefix",
        label: "Waybill Prefix",
        placeholder: "e.g. AVNF",
        maxLength: 12,
        uppercase: true,
      },
    ],
    defaultEndpoints: {
      sandbox: "Internal Cloudhandz Dispatch Engine",
      production: "Internal Cloudhandz Dispatch Engine",
    },
  },
];

export function carrierSpec(slug: string): CarrierSpec | undefined {
  return CARRIER_CATALOG.find((c) => c.slug === slug);
}

export type LabelSettings = {
  paper_size: "4x6" | "a4" | "4x8";
  format: "pdf" | "zpl" | "html";
  show_shipper_phone: boolean;
  show_parcel_ref: boolean;
  show_sku_summary: boolean;
  show_cod_box: boolean;
  footer_note: string;
};

export type PocDetails = {
  name: string;
  email: string;
  phone: string;
  notes: string;
};

export type CarrierIntegrationView = {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  carrier_slug: CarrierSlug;
  alias_name: string;
  environment: CarrierEnvironment;
  vendor_id: string;
  services: string[];
  active: boolean;
  credentials_meta: Record<string, string | boolean>;
  has_required_credentials: boolean;
  label_settings: LabelSettings;
  poc_details: PocDetails;
  terms_accepted: boolean;
  terms_accepted_at: number | null;
  revision: number;
  updated_at: number;
};

export const DEFAULT_LABEL_SETTINGS: LabelSettings = {
  paper_size: "4x6",
  format: "pdf",
  show_shipper_phone: true,
  show_parcel_ref: true,
  show_sku_summary: true,
  show_cod_box: true,
  footer_note: "",
};

export const DEFAULT_POC_DETAILS: PocDetails = {
  name: "",
  email: "",
  phone: "",
  notes: "",
};
