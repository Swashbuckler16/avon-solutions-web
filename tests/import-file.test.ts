import { importFeedback, importRowStatus, summarizeImport, type ImportResult } from "../lib/import-client.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readSheet } from "read-excel-file/node";
import { parse } from "csv-parse/browser/esm/sync";
test("XLSX reader preserves text codes and numeric prices", async () => {
  assert.deepEqual(await readSheet("tests/fixtures/import.xlsx"), [
    ["reference", "pincode", "price"],
    ["XLSX-TEST", "560001", 12.34],
  ]);
});
test("CSV and TSV readers preserve quoted commas, escaped quotes, BOM and cells", () => {
  assert.deepEqual(
    parse('\uFEFFreference,product\r\nCSV-1,"Shirt, ""blue"""\r\n', {
      bom: true,
      skip_empty_lines: true,
    }),
    [
      ["reference", "product"],
      ["CSV-1", 'Shirt, "blue"'],
    ],
  );
  assert.deepEqual(
    parse("reference\tproduct\nTSV-1\tShirt", { delimiter: "\t" }),
    [
      ["reference", "product"],
      ["TSV-1", "Shirt"],
    ],
  );
});

test("import feedback separates saved orders, reference conflicts and correctable rows", () => {
  const source = ["NEW", "EXISTING", "INVALID"].map((reference, sourceIndex) => ({
    sourceIndex, rowNumber: sourceIndex + 2, data: { reference },
  }));
  const results = new Map<number, ImportResult>([
    [0, { row: 2, reference: "NEW", status: "imported", id: "a", message: "Saved" }],
    [1, { row: 3, reference: "EXISTING", status: "error", existing_id: "b", message: "Skipped" }],
    [2, { row: 4, reference: "INVALID", status: "error", message: "Missing PIN" }],
  ]);
  const stats = summarizeImport(source, { reference: "reference" }, true, results);
  assert.deepEqual(Array.from(results.values(), importRowStatus), ["imported", "existing", "error"]);
  const feedback = importFeedback(stats, true);
  assert.match(feedback, /Orders saved: 1/);
  assert.match(feedback, /existing references: 1/);
  assert.match(feedback, /Rows with errors: 1/);
  results.delete(0);
  results.delete(2);
  const replay = importFeedback(summarizeImport(source, { reference: "reference" }, true, results), false);
  assert.match(replay, /Orders ready: 0/);
  assert.doesNotMatch(replay, /Export corrections|Import finished/);
});
