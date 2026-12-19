import {
  existsSync,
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

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (process.env.AVON_MODE && process.env.AVON_MODE !== "demo")
  throw new Error("Local setup requires demo mode.");
const db = getDb();
const hasDevPassword = Boolean(process.env.AVON_DEV_PASSWORD?.trim());
const accounts = await seed(db, { updateExistingPasswords: hasDevPassword });
mkdirSync(".local", { recursive: true });
const path = resolve(".local/setup-credentials.txt");
if (accounts.length && !hasDevPassword) {
  const content = accounts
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
    `Created ${accounts.length} local accounts. Credentials saved privately at .local/setup-credentials.txt`,
  );
} else if (hasDevPassword && accounts.length) {
  console.log(
    `Configured ${accounts.length} local test accounts using AVON_DEV_PASSWORD.`,
  );
} else console.log("Database ready. Existing accounts and records preserved.");
console.log("Synthetic sample data only. No carrier connection or booking.");
db.close();
