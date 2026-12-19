// A production build may be exercised locally only with an explicit demo opt-in.
export function demoMode() {
  const mode = process.env.AVON_MODE ?? (process.env.NODE_ENV === "production" ? "release" : "demo");
  if (mode !== "demo" && mode !== "release") throw new Error("Invalid AVON_MODE.");
  const origin = new URL(process.env.AVON_ORIGIN || "http://127.0.0.1:3000");
  if (mode === "demo") {
    if (!["localhost", "127.0.0.1"].includes(origin.hostname))
      throw new Error("Demo mode requires a loopback origin.");
    return true;
  }
  if (process.env.AVON_DEV_PASSWORD || !process.env.AVON_DB_PATH ||
      origin.protocol !== "https:" || origin.origin !== process.env.AVON_ORIGIN)
    throw new Error("Release requires an explicit database and HTTPS origin without a demo password.");
  return false;
}
