import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { closeDb } from "../lib/db.ts";
import { configure, log, onStop, ready, startDatabase, startupFailure } from "./service.ts";

async function start() {
  const { host, port, path } = configure();
  const db = startDatabase(path);
  const { default: next } = await import("next");
  const app = next({ dev: false, hostname: host, port });
  await app.prepare();
  const handle = app.getRequestHandler();
  let draining = false;
  let activeHandlers = 0;
  const idle = Promise.withResolvers<void>();
  const server = createServer(async (req, res) => {
    const id = randomUUID(), start = performance.now();
    req.headers["x-request-id"] = id;
    res.setHeader("X-Request-ID", id);
    res.once("close", () => {
      log("web", res.writableFinished ? "response" : "aborted", {
        status: res.statusCode, durationMs: Math.round(performance.now() - start),
      }, id);
    });
    const route = req.url?.split("?", 1)[0];
    if (route === "/api/health" || route === "/api/ready" || draining) {
      const ok = !draining && (route === "/api/health" || ready(db, path));
      res.writeHead(ok ? 200 : 503, {
        "Content-Type": "application/json", "Cache-Control": "no-store",
      });
      res.end(JSON.stringify({ ok }));
      return;
    }
    activeHandlers++;
    try {
      await handle(req, res);
    } catch {
      log("web", "handler_failed", {}, id);
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end();
    } finally {
      activeHandlers--;
      if (draining && !activeHandlers) {
        server.closeIdleConnections?.();
        idle.resolve();
      }
    }
  });
  server.listen(port, host);
  await once(server, "listening");
  log("web", "listening", { port });
  onStop(() => {
    if (draining) return;
    draining = true;
    log("web", "draining");
    setTimeout(() => {
      log("web", "shutdown_timeout");
      process.exit(1);
    }, 15000).unref();
    server.close(async () => {
      try {
        if (activeHandlers) await idle.promise;
        await app.close();
        closeDb();
        log("web", "stopped");
        process.exit(0);
      } catch {
        log("web", "shutdown_failed");
        process.exit(1);
      }
    });
    server.closeIdleConnections?.();
  });
}

start().catch(error => {
  startupFailure("web", error);
  process.exit(1);
});
