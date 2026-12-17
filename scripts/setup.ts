import {
  mkdirSync,
  writeFileSync,
  appendFileSync,
  openSync,
  fchmodSync,
  closeSync,
} from "node:fs";
import { resolve } from "node:path";
import { getDb } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";

const db = getDb();
const hasDevPassword = Boolean(process.env.AVON_DEV_PASSWORD?.trim());
const accounts = await seed(db, { updateExistingPasswords: hasDevPassword });
const created = accounts.filter((a) => !a.updated);
const updated = accounts.filter((a) => a.updated);
mkdirSync(".local", { recursive: true });
const path = resolve(".local/setup-credentials.txt");
if (created.length && !hasDevPassword) {
  const content = created
    .map((a) => `${a.role}: ${a.email}\nPassword: ${a.password}\n`)
    .join("\n");
  // Local-only onboarding file, excluded from Git. Keep it private and delete after saving credentials.
  try {
    writeFileSync(path, content, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const descriptor = openSync(path, "a");
    try {
      fchmodSync(descriptor, 0o600);
      appendFileSync(descriptor, "\n" + content);
    } finally {
      closeSync(descriptor);
    }
  }
  console.log(
    `Created ${created.length} local accounts. Credentials saved privately at ${path}`,
  );
} else if (hasDevPassword && (created.length || updated.length)) {
  console.log(
    `Configured ${created.length + updated.length} local test accounts (${accounts.map((a) => a.email).join(", ")}) using AVON_DEV_PASSWORD.`,
  );
} else console.log("Database ready. Existing accounts and records preserved.");
console.log("Synthetic sample data only. No carrier connection or booking.");
db.close();
