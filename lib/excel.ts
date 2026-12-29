import writeExcelFile from "write-excel-file/node";
import { shipmentModes } from "./order-format.ts";
import { MAX_IMPORT_ROWS } from "./import-client.ts";
import type { Workbook } from "./reports.ts";
// BT and BU follow the 71 original columns. Keep validations on the upload sheet only.
type WorkbookOptions = Parameters<typeof writeExcelFile>[1];
export const bulkOrderOptions: WorkbookOptions = {
  features: [{
    files: { transform: {
      "xl/worksheets/sheet{id}.xml": {
        insert: (_, { sheetIndex }) => sheetIndex === 0
          ? `<dataValidations count="2">
              <dataValidation type="list" allowBlank="1" showErrorMessage="1" error="Choose a shipment mode from the list." sqref="BT2:BT${MAX_IMPORT_ROWS + 1}">
                <formula1>"${shipmentModes.join(",")}"</formula1>
              </dataValidation>
              <dataValidation type="decimal" operator="between" allowBlank="1" showErrorMessage="1" error="Enter 0.001 to 25000 kg or leave blank." sqref="BU2:BU${MAX_IMPORT_ROWS + 1}">
                <formula1>0.001</formula1><formula2>25000</formula2>
              </dataValidation>
            </dataValidations>`
          : undefined,
      },
    } },
  }],
};

export function excel(workbook: Workbook, options?: WorkbookOptions) {
  return writeExcelFile(
    workbook.map((s) => ({
      sheet: s.name,
      stickyRowsCount: 1,
      columns: s.rows[0].map(() => ({ width: 26 })),
      data: s.rows.map((row, i) =>
        row.map((value) => ({
          value,
          fontWeight: i === 0 ? ("bold" as const) : undefined,
          backgroundColor: i === 0 ? "#DDF0EB" : undefined,
        })),
      ),
    })),
    options,
  ).toBuffer();
}
