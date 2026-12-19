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
  if (clone || order) {
    return (
      <OrderEditor
        customers={customers}
        warehouses={warehouses}
        order={order}
        clone={clone}
      />
    );
  }
  return (
    <>
      <div
        className="mode-switch-bar"
        role="tablist"
        aria-label="Order creation mode"
      >
        <button
          id="order-tab-single"
          type="button"
          role="tab"
          aria-selected={mode === "single"}
          aria-controls="order-panel-single"
          className={`mode-pill ${mode === "single" ? "active" : ""}`}
          onClick={() => setMode("single")}
        >
          Single
        </button>
        <button
          id="order-tab-bulk"
          type="button"
          role="tab"
          aria-selected={mode === "bulk"}
          aria-controls="order-panel-bulk"
          className={`mode-pill ${mode === "bulk" ? "active" : ""}`}
          onClick={() => setMode("bulk")}
        >
          Bulk
        </button>
      </div>
      <div
        id="order-panel-single"
        role="tabpanel"
        aria-labelledby="order-tab-single"
        hidden={mode !== "single"}
      >
        <OrderEditor
          customers={customers}
          warehouses={warehouses}
          order={order}
          clone={clone}
        />
      </div>
      <div
        id="order-panel-bulk"
        role="tabpanel"
        aria-labelledby="order-tab-bulk"
        hidden={mode !== "bulk"}
      >
        <OrderImport
          customers={customers}
          warehouses={warehouses}
          mappings={mappings}
        />
      </div>
    </>
  );
}
