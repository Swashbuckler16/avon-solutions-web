import { csv } from "./order-format.ts";

export const MAX_IMPORT_ROWS = 5000;
export const MAX_BATCH_ROWS = 500;
export const DEFAULT_BATCH_TARGET = 250;
export const MAX_ITEMS_PER_ORDER = 100;
export const MAX_PACKAGES_PER_ORDER = 20;
// Leave 100 KB for the mapping and request envelope under the API's 2 MB cap.
const ROW_BUDGET = 1_900_000;
const encoder = new TextEncoder();

export const MAPPING_GROUP_KEY = "__group_by_order";

export type SourceRow = {
  sourceIndex: number;
  rowNumber: number;
  data: Record<string, string>;
};

export type ImportResult = {
  row: number;
  reference: string;
  status: string;
  message: string;
  id?: string;
  preview_key?: string;
  existing_id?: string;
  interrupted?: boolean;
};

export type PlannedBatch = {
  batchIndex: number;
  rows: SourceRow[];
};

export type ImportPlan = {
  batches: PlannedBatch[];
  localErrors: Map<number, ImportResult>;
  groupOrderCount: number;
};

export type ImportSummary = {
  totalRows: number;
  totalOrders: number;
  readyOrders: number;
  readyItems: number;
  readyBoxes: number;
  importedOrders: number;
  importedItems: number;
  importedBoxes: number;
  existingOrders: number;
  existingRows: number;
  rejectedOrders: number;
  rejectedRows: number;
};

export function stripMappingMeta(
  mapping: Record<string, string>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(mapping)) {
    if (k !== MAPPING_GROUP_KEY) clean[k] = v;
  }
  return clean;
}

export function extractSavedGroupByOrder(
  mapping: Record<string, string>,
): boolean | undefined {
  const raw = mapping[MAPPING_GROUP_KEY];
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return undefined;
}

export function withSavedGroupByOrder(
  mapping: Record<string, string>,
  groupByOrder: boolean,
): Record<string, string> {
  return {
    ...stripMappingMeta(mapping),
    [MAPPING_GROUP_KEY]: groupByOrder ? "1" : "0",
  };
}

export function cellValue(
  row: Record<string, string>,
  mapping: Record<string, string>,
  field: string,
): string {
  const col = mapping[field];
  if (!col || !Object.hasOwn(row, col)) return "";
  return String(row[col] ?? "").trim();
}

export function countBoxesInGroup(
  rows: SourceRow[],
  mapping: Record<string, string>,
): number {
  const seenBoxes = new Set<string>();
  let boxes = 0;
  for (const row of rows) {
    const boxNo = cellValue(row.data, mapping, "box_no").toLowerCase();
    if (boxNo) {
      if (!seenBoxes.has(boxNo)) {
        seenBoxes.add(boxNo);
        boxes++;
      }
    } else {
      boxes++;
    }
  }
  return boxes;
}

function groupKeyForRow(
  row: SourceRow,
  mapping: Record<string, string>,
  groupByOrder: boolean,
): { ownerKey: string; refKey: string; reference: string } {
  const reference = cellValue(row.data, mapping, "reference");
  const refKey = reference.toLowerCase();
  if (groupByOrder && refKey) {
    return { ownerKey: `order:${refKey}`, refKey, reference };
  }
  return { ownerKey: `row:${row.sourceIndex}`, refKey, reference };
}

/**
 * Groups the entire file by trimmed lowercase Order ID before chunking into
 * server requests, preserving original spreadsheet row numbers and enforcing
 * file, batch, item, package, and cross-batch parcel uniqueness limits.
 */
export function planImportBatches(
  sourceRows: SourceRow[],
  rawMapping: Record<string, string>,
  groupByOrder: boolean,
  targetBatchSize = DEFAULT_BATCH_TARGET,
): ImportPlan {
  if (!sourceRows.length || sourceRows.length > MAX_IMPORT_ROWS) {
    throw new Error(`File must contain 1–${MAX_IMPORT_ROWS.toLocaleString("en-IN")} data rows.`);
  }
  const batchLimit = Math.max(1, Math.min(targetBatchSize, MAX_BATCH_ROWS));
  const mapping = stripMappingMeta(rawMapping);
  const localErrors = new Map<number, ImportResult>();

  type GroupEntry = {
    ownerKey: string;
    refKey: string;
    reference: string;
    rows: SourceRow[];
    bytes: number;
  };

  const groups: GroupEntry[] = [];
  const groupByOwner = new Map<string, GroupEntry>();
  const seenUngroupedRefs = new Set<string>();
  const parcelOwners = new Map<string, Set<string>>();
  let skippedUngroupedDuplicates = 0;

  for (const row of sourceRows) {
    const { ownerKey, refKey, reference } = groupKeyForRow(
      row,
      mapping,
      groupByOrder,
    );

    const parcel = cellValue(row.data, mapping, "parcel_reference").toLowerCase();
    if (parcel) {
      const owners = parcelOwners.get(parcel) ?? new Set<string>();
      owners.add(ownerKey);
      parcelOwners.set(parcel, owners);
    }

    if (!groupByOrder && refKey) {
      if (seenUngroupedRefs.has(refKey)) {
        skippedUngroupedDuplicates++;
        localErrors.set(row.sourceIndex, {
          row: row.rowNumber,
          reference,
          status: "error",
          message:
            "Duplicate reference within this file. One row represents one order.",
        });
        continue;
      }
      seenUngroupedRefs.add(refKey);
    }

    let entry = groupByOwner.get(ownerKey);
    if (!entry) {
      entry = { ownerKey, refKey, reference, rows: [], bytes: 0 };
      groupByOwner.set(ownerKey, entry);
      groups.push(entry);
    }
    entry.rows.push(row);
    // Include a quoted 64-character preview key and both array separators.
    entry.bytes += encoder.encode(JSON.stringify(row.data)).length + 68;
  }

  const conflictingOwners = new Set<string>();
  for (const owners of parcelOwners.values()) {
    if (owners.size > 1) {
      for (const owner of owners) conflictingOwners.add(owner);
    }
  }

  const validGroups: GroupEntry[] = [];
  for (const group of groups) {
    let errorMessage = "";
    if (conflictingOwners.has(group.ownerKey)) {
      errorMessage = "Duplicate parcel reference within this file.";
    } else if (group.rows.length > MAX_ITEMS_PER_ORDER) {
      errorMessage = `Include 1–${MAX_ITEMS_PER_ORDER} items per order.`;
    } else if (countBoxesInGroup(group.rows, mapping) > MAX_PACKAGES_PER_ORDER) {
      errorMessage = `Include 1–${MAX_PACKAGES_PER_ORDER} packages per order.`;
    } else if (group.bytes > ROW_BUDGET) {
      errorMessage = "This order exceeds the request size limit. Remove unused columns and shorten long fields.";
    }

    if (errorMessage) {
      for (const r of group.rows) {
        localErrors.set(r.sourceIndex, {
          row: r.rowNumber,
          reference: group.reference,
          status: "error",
          message: errorMessage,
        });
      }
    } else {
      validGroups.push(group);
    }
  }

  const batches: PlannedBatch[] = [];
  let current: SourceRow[] = [];
  let bytes = 0;
  for (const group of validGroups) {
    if (current.length && (current.length + group.rows.length > batchLimit ||
        bytes + group.bytes > ROW_BUDGET)) {
      batches.push({ batchIndex: batches.length, rows: current });
      current = [];
      bytes = 0;
    }
    current.push(...group.rows);
    bytes += group.bytes;
  }
  if (current.length > 0) {
    batches.push({ batchIndex: batches.length, rows: current });
  }

  return {
    batches,
    localErrors,
    groupOrderCount: groups.length + skippedUngroupedDuplicates,
  };
}

export function buildPreviewKeysForBatch(
  batch: PlannedBatch,
  previousResults: Map<number, ImportResult>,
): (string | null)[] {
  return batch.rows.map((r) => {
    const prev = previousResults.get(r.sourceIndex);
    return prev && prev.status === "ready" && prev.preview_key
      ? prev.preview_key
      : null;
  });
}

export function mapServerBatchResults(
  batch: PlannedBatch,
  serverResults: ImportResult[],
): Map<number, ImportResult> {
  const mapped = new Map<number, ImportResult>();
  if (!Array.isArray(serverResults) || serverResults.length !== batch.rows.length)
    throw new Error("Incomplete import response. Re-validate before retrying.");
  for (let i = 0; i < batch.rows.length; i++) {
    const source = batch.rows[i];
    const res = serverResults[i];
    if (!res || res.row !== i + 2 || typeof res.reference !== "string" ||
        typeof res.message !== "string" ||
        !["ready", "imported", "error"].includes(res.status) ||
        (res.status === "ready" && (typeof res.preview_key !== "string" || !res.preview_key)) ||
        (res.status === "imported" && (typeof res.id !== "string" || !res.id))) {
      throw new Error("Incomplete import response. Re-validate before retrying.");
    }
    mapped.set(source.sourceIndex, { ...res, row: source.rowNumber });
  }
  return mapped;
}

export function orderedResults(
  sourceRows: SourceRow[],
  resultsByIndex: Map<number, ImportResult>,
): ImportResult[] {
  const list: ImportResult[] = [];
  for (const row of sourceRows) {
    const res = resultsByIndex.get(row.sourceIndex);
    if (res) list.push(res);
  }
  return list;
}

export function summarizeImport(
  sourceRows: SourceRow[],
  rawMapping: Record<string, string>,
  groupByOrder: boolean,
  resultsByIndex: Map<number, ImportResult>,
): ImportSummary {
  const mapping = stripMappingMeta(rawMapping);
  const grouped = new Map<string, SourceRow[]>();
  for (const row of sourceRows) {
    const { ownerKey } = groupKeyForRow(row, mapping, groupByOrder);
    const list = grouped.get(ownerKey) ?? [];
    list.push(row);
    grouped.set(ownerKey, list);
  }

  let readyOrders = 0;
  let readyItems = 0;
  let readyBoxes = 0;
  let importedOrders = 0;
  let importedItems = 0;
  let importedBoxes = 0;
  let existingOrders = 0;
  let existingRows = 0;
  let rejectedOrders = 0;
  let rejectedRows = 0;

  for (const rows of grouped.values()) {
    const rowResults = rows
      .map((r) => resultsByIndex.get(r.sourceIndex))
      .filter((r): r is ImportResult => Boolean(r));
    if (!rowResults.length) continue;

    const allImported =
      rowResults.length === rows.length &&
      rowResults.every((r) => r.status === "imported");
    const allReady =
      rowResults.length === rows.length &&
      rowResults.every((r) => r.status === "ready");

    if (allImported) {
      importedOrders++;
      importedItems += rows.length;
      importedBoxes += countBoxesInGroup(rows, mapping);
    } else if (allReady) {
      readyOrders++;
      readyItems += rows.length;
      readyBoxes += countBoxesInGroup(rows, mapping);
    } else {
      const errorRows = rowResults.filter((r) => r.status === "error");
      rejectedRows += errorRows.length;
      if (errorRows.length > 0) {
        rejectedOrders++;
        const hasExisting = errorRows.some((r) => Boolean(r.existing_id));
        if (hasExisting) {
          existingOrders++;
          existingRows += errorRows.filter((r) => Boolean(r.existing_id)).length;
        }
      }
    }
  }

  return {
    totalRows: sourceRows.length,
    totalOrders: grouped.size,
    readyOrders,
    readyItems,
    readyBoxes,
    importedOrders,
    importedItems,
    importedBoxes,
    existingOrders,
    existingRows,
    rejectedOrders,
    rejectedRows,
  };
}

export function importRowStatus(result: ImportResult) {
  return result.status === "error" && result.existing_id ? "existing" : result.status;
}

export function importFeedback(stats: ImportSummary, saved: boolean) {
  const errors = stats.rejectedRows - stats.existingRows;
  const parts = [
    saved
      ? `Import finished. Orders saved: ${stats.importedOrders}. Items: ${stats.importedItems}. Boxes: ${stats.importedBoxes}.`
      : `Validation complete. Orders ready: ${stats.readyOrders}. No changes saved during validation.`,
  ];
  if (stats.existingRows)
    parts.push(`Rows skipped due to existing references: ${stats.existingRows}. Existing orders are unchanged.`);
  if (errors)
    parts.push(`Rows with errors: ${errors}. Export corrections, fix the file and upload it again.`);
  return parts.join(" ");
}

export function failedSourceRows(
  sourceRows: SourceRow[],
  resultsByIndex: Map<number, ImportResult>,
): SourceRow[] {
  return sourceRows.filter(
    (r) => resultsByIndex.get(r.sourceIndex)?.status === "error",
  );
}

export function buildCorrectionsCsv(
  headers: string[],
  sourceRows: SourceRow[],
  resultsByIndex: Map<number, ImportResult>,
): string {
  const failed = failedSourceRows(sourceRows, resultsByIndex);
  const includeMeta = headers.length <= 98 &&
    !headers.includes("Original Row") && !headers.includes("Error Details");
  return csv([
    includeMeta
      ? ["Original Row", "Error Details", ...headers]
      : headers,
    ...failed.map((r) => {
      const res = resultsByIndex.get(r.sourceIndex);
      const cells = headers.map((h) => r.data[h] ?? "");
      return includeMeta
        ? [r.rowNumber, res?.message || "Invalid row", ...cells]
        : cells;
    }),
  ]);
}
