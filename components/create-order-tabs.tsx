"use client";
import { useSearchParams } from "next/navigation";
import type { Customer, Order, Warehouse } from "@/lib/orders";
import type { PackageProfile, SavedAddress, SkuMapping } from "@/lib/catalogs";
import { OrderEditor } from "./operations-forms";
import { OrderImport } from "./order-import";

export function CreateOrderWorkspace({
  initialMode,
  customers,
  warehouses,
  addresses = [],
  packageProfiles = [],
  skuMappings = [],
  mappings,
  order,
  clone = false,
}: {
  initialMode: "single" | "bulk";
  customers: Customer[];
  warehouses: Warehouse[];
  addresses?: SavedAddress[];
  packageProfiles?: PackageProfile[];
  skuMappings?: SkuMapping[];
  mappings: { name: string; mapping: Record<string, string> }[];
  order?: Order;
  clone?: boolean;
}) {
  const requested = useSearchParams().get("mode");
  const mode = requested === "bulk" || requested === "single" ? requested : initialMode;

  function setMode(next: "single" | "bulk") {
    if (next === mode) return;
    const url = new URL(window.location.href);
    if (next === initialMode) url.searchParams.delete("mode");
    else url.searchParams.set("mode", next);
    // Keep both panels mounted and avoid adding a Back step per tab switch.
    window.history.replaceState(null, "", url);
  }

  if (clone || order) {
    return (
      <OrderEditor
        customers={customers}
        warehouses={warehouses}
        addresses={addresses}
        packageProfiles={packageProfiles}
        skuMappings={skuMappings}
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
        onKeyDown={(event) => {
          const key = event.key;
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
          event.preventDefault();
          const single = key === "Home" || (key !== "End" && mode === "bulk");
          const next = single ? "single" : "bulk";
          setMode(next);
          document.getElementById("order-tab-" + next)?.focus();
        }}
      >
        <button
          id="order-tab-single"
          type="button"
          role="tab"
          aria-selected={mode === "single"}
          tabIndex={mode === "single" ? 0 : -1}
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
          tabIndex={mode === "bulk" ? 0 : -1}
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
          addresses={addresses}
          packageProfiles={packageProfiles}
          skuMappings={skuMappings}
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
