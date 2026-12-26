import type { DatabaseSync } from "node:sqlite";
import type { User } from "./auth-core.ts";
import { InputError, record, text, transaction } from "./orders.ts";

export const ORDER_OPTIONAL_COLUMNS = [
  "parcel_reference",
  "awb",
  "customer",
  "destination",
  "warehouse",
  "payment_mode",
  "amount_paise",
  "created_date",
  "source",
  "trips",
  "tags",
] as const;

export const SHIPMENT_OPTIONAL_COLUMNS = [
  "customer",
  "carrier",
  "status",
  "substatus",
  "payment_mode",
  "source",
  "expected_delivery",
  "attempts",
  "label_status",
  "manifest_status",
  "tags",
  "created_date",
  "charge",
] as const;

export type TableScreen = "orders" | "shipments";

const ALLOWED_COLUMNS: Record<TableScreen, readonly string[]> = {
  orders: ORDER_OPTIONAL_COLUMNS,
  shipments: SHIPMENT_OPTIONAL_COLUMNS,
};

export function tableColumnPreferences(
  db: DatabaseSync,
  user: User,
  screen: TableScreen,
): string[] {
  const row = db
    .prepare(
      "SELECT hidden_columns FROM user_table_preferences WHERE user_id=? AND screen=?",
    )
    .get(user.id, screen) as { hidden_columns?: string } | undefined;
  // An explicit empty array means the user chose to show every column.
  if (!row?.hidden_columns)
    return screen === "orders" ? ["parcel_reference", "warehouse", "source", "trips", "tags"] : [];
  try {
    const parsed = JSON.parse(row.hidden_columns);
    if (!Array.isArray(parsed)) return [];
    const allowed = new Set(ALLOWED_COLUMNS[screen]);
    return parsed.filter(
      (col): col is string => typeof col === "string" && allowed.has(col),
    );
  } catch {
    return [];
  }
}

export function workspace(db: DatabaseSync, user: User) {
  const brand = db.prepare(
    "SELECT name,initials,accent,revision FROM workspace_brand WHERE id=1",
  ).get() as { name: string; initials: string; accent: string; revision: number };
  // Resolve the original installation default without overwriting custom branding.
  if (brand.name === "Avon Solutions & Logistics" && brand.initials === "A") {
    brand.name = "Cloudhandz";
    brand.initials = "CH";
  }
  return {
    brand: { ...brand },
    preferences: {
      ...(db
        .prepare(
          "SELECT theme,density,revision FROM user_preferences WHERE user_id=?",
        )
        .get(user.id) || {
        theme: "light",
        density: "comfortable",
        revision: 0,
      }),
    } as { theme: string; density: string; revision: number },
  };
}
export function saveWorkspace(db: DatabaseSync, user: User, input: unknown) {
  const v = record(input);
  return transaction(db, () => {
    const old = workspace(db, user);
    if (v.kind === "brand") {
      if (user.role !== "admin" || user.customer_id)
        throw new InputError("Workspace administrator required.", 403);
      if (Number(v.revision) !== old.brand.revision)
        throw new InputError("Brand changed. Reload.", 409);
      const name = text(v.name, "Company name", 80),
        initials = text(v.initials, "Initials", 3),
        accent = text(v.accent, "Accent");
      if (!["teal", "blue", "violet"].includes(accent))
        throw new InputError("Choose a supported accent.");
      db.prepare(
        "UPDATE workspace_brand SET name=?,initials=?,accent=?,revision=revision+1 WHERE id=1",
      ).run(name, initials, accent);
    } else if (v.kind === "preferences") {
      if (Number(v.revision) !== old.preferences.revision)
        throw new InputError("Preferences changed. Reload.", 409);
      const theme = text(v.theme, "Theme"),
        density = text(v.density, "Density");
      if (
        !["light", "dark", "system"].includes(theme) ||
        !["comfortable", "compact"].includes(density)
      )
        throw new InputError("Invalid display preference.");
      db.prepare(
        "INSERT INTO user_preferences(user_id,theme,density) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET theme=excluded.theme,density=excluded.density,revision=user_preferences.revision+1",
      ).run(user.id, theme, density);
    } else if (v.kind === "table_columns") {
      const screenRaw = text(v.screen, "Screen", 20);
      if (screenRaw !== "orders" && screenRaw !== "shipments")
        throw new InputError("Choose orders or shipments screen.");
      const screen: TableScreen = screenRaw;
      if (!Array.isArray(v.hidden))
        throw new InputError("Hidden columns must be a list.");
      const allowed = new Set(ALLOWED_COLUMNS[screen]);
      const deduped: string[] = [];
      for (const entry of v.hidden) {
        if (typeof entry !== "string" || !allowed.has(entry))
          throw new InputError("Unknown table column.");
        if (!deduped.includes(entry)) deduped.push(entry);
      }
      const visibleCount = ALLOWED_COLUMNS[screen].length - deduped.length;
      if (visibleCount < 2)
        throw new InputError("Keep at least two optional columns visible.");
      db.prepare(
        "INSERT INTO user_table_preferences(user_id,screen,hidden_columns,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id,screen) DO UPDATE SET hidden_columns=excluded.hidden_columns,updated_at=excluded.updated_at",
      ).run(user.id, screen, JSON.stringify(deduped), Date.now());
      return {
        message: "Column preferences saved.",
        screen,
        hidden: deduped,
      };
    } else throw new InputError("Unknown settings action.");
    db.prepare(
      "INSERT INTO audit_events(user_id,action,created_at) VALUES(?,?,?)",
    ).run(user.id, `workspace_${v.kind}_saved`, Date.now());
    return { message: "Workspace settings saved." };
  });
}
