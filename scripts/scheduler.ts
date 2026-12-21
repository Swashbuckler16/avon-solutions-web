import { simulateUpdates } from "../lib/updates.ts";
import { closeDb } from "../lib/db.ts";
import { runScheduledReports } from "../lib/reports.ts";
import { configure, log, onStop, startDatabase, startupFailure } from "./service.ts";

function start() {
  const { path } = configure();
  const db = startDatabase(path);
  const tick = () => {
    try {
      const results = runScheduledReports(db);
      simulateUpdates(db);
      log("scheduler", "tick", {
        maxLagMs: Math.max(0, ...results.map(r => r.lag_ms)),
        retries: results.filter(r => r.attempt > 1).length,
        ready: results.filter(r => r.status === "ready").length,
        failed: results.filter(r => r.status === "failed").length,
      });
    } catch {
      log("scheduler", "tick_failed");
      process.exitCode = 1;
    }
  };
  tick();
  if (!process.argv.includes("--watch")) {
    closeDb();
    return;
  }
  const timer = setInterval(tick, 60_000);
  // SQLite ticks are synchronous. A signal handler runs between transactions.
  onStop(() => {
    clearInterval(timer);
    closeDb();
    log("scheduler", "stopped");
    process.exit(process.exitCode ?? 0);
  });
}

try { start(); }
catch (error) {
  startupFailure("scheduler", error);
  process.exitCode = 1;
}
