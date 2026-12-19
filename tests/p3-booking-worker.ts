import { parentPort, workerData } from "node:worker_threads";
import { openDatabase } from "../lib/db.ts";
import { bookShipment } from "../lib/shipping.ts";
import { InputError } from "../lib/orders.ts";

const { dbPath, user, request, now, barrier } = workerData;
const db = openDatabase(dbPath);
try {
  // Both independent threads must have opened SQLite before either may submit.
  if (Atomics.add(barrier, 0, 1) === 0) {
    if (Atomics.wait(barrier, 0, 1, 10000) === "timed-out")
      throw new Error("Second booking worker never reached the barrier");
  } else {
    Atomics.notify(barrier, 0);
  }
  parentPort!.postMessage(bookShipment(db, user, request, now).state);
} catch (error) {
  if (!(error instanceof InputError) || error.status !== 409) throw error;
  parentPort!.postMessage("conflict");
} finally {
  db.close();
}
