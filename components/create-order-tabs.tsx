"use client";
import { useState } from "react";
import type { Customer, Order, Warehouse } from "@/lib/orders";
import { OrderEditor } from "./operations-forms";
import { OrderImport } from "./order-import";

export function CreateOrderWorkspace({
  initialMode,
  customers,
  warehouses,
  mappings,
  order,
  clone = false,
}: {
  initialMode: "single" | "bulk";
  customers: Customer[];
  warehouses: Warehouse[];
  mappings: { name: string; mapping: Record<string, string> }[];
  order?: Order;
  clone?: boolean;
}) {
  const [mode, setMode] = useState<"single" | "bulk">(
    clone || order ? "single" : initialMode,
  );
  return (
    <>
      {!clone && !order && (
        <div className="mode-switch-bar" role="tablist" aria-label="Order creation mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "single"}
            className={`mode-pill ${mode === "single" ? "active" : ""}`}
            onClick={() => setMode("single")}
          >
            Single
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "bulk"}
            className={`mode-pill ${mode === "bulk" ? "active" : ""}`}
            onClick={() => setMode("bulk")}
          >
            Bulk
          </button>
        </div>
      )}
      {mode === "single" ? (
        <OrderEditor
          customers={customers}
          warehouses={warehouses}
          order={order}
          clone={clone}
        />
      ) : (
        <OrderImport
          customers={customers}
          warehouses={warehouses}
          mappings={mappings}
        />
      )}
    </>
  );
}
