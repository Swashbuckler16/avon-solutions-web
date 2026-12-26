"use client";
import { Brand } from "./ui";
import { advanceField } from "./advance-field";
import Link from "next/link";
import { detailNavigation } from "@/lib/detail-navigation";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  Home,
  Package,
  RotateCcw,
  ShieldAlert,
  BarChart3,
  Settings,
  LogOut,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Menu,
  X,
  CircleHelp,
  Sun,
  Moon,
  ArrowLeftRight,
  CornerUpLeft,
  Building2,
  Zap,
  Plus,
  Upload,
  Truck,
  ListChecks,
} from "lucide-react";
import type { User } from "@/lib/auth-core";
import type { workspace } from "@/lib/workspace";
import {
  AccessApiError,
  broadcastScopeChange,
  fetchAccessContext,
  postAccess,
  scopeFingerprint,
  subscribeScopeSync,
  type AccessCustomerOption,
} from "@/lib/access-client";

type NavChild = {
  href: string;
  label: string;
  query?: string;
};

type NavEntry = {
  id: string;
  href: string;
  label: string;
  icon: typeof Home;
  dividerBefore?: boolean;
  children?: NavChild[];
};

const navigation: NavEntry[] = [
  { id: "home", href: "/dashboard", label: "Home", icon: Home },
  {
    id: "fulfillment",
    href: "/orders",
    label: "Fulfillment",
    icon: Package,
    children: [
      { href: "/orders", label: "Orders" },
      { href: "/dispatch", label: "Dispatch planning" },
      { href: "/shipments", label: "Shipments" },
      { href: "/warehouse", label: "Warehouse handover" },
      { href: "/tracking", label: "Tracking operations" },
      { href: "/pod", label: "Delivery proofs" },
    ],
  },
  { id: "returns", href: "/returns", label: "Returns", icon: RotateCcw },
  {
    id: "exceptions",
    href: "/exceptions",
    label: "Exceptions",
    icon: ShieldAlert,
    children: [
      { href: "/exceptions?queue=ndr", label: "NDR", query: "ndr" },
      { href: "/exceptions?queue=npr", label: "NPR", query: "npr" },
    ],
  },
  { id: "analytics", href: "/analytics", label: "Analytics", icon: BarChart3 },
  {
    id: "settings",
    href: "/settings",
    label: "Settings",
    icon: Settings,
    dividerBefore: true,
    children: [
      { href: "/customers", label: "Customers" },
      { href: "/warehouses", label: "Addresses & pickups" },
      { href: "/settings/catalogs", label: "Packages & SKU-HSN" },
      { href: "/automation", label: "Shipping rules" },
      { href: "/integrations", label: "Integration" },
      { href: "/insights", label: "Freight & feedback" },
      { href: "/settings", label: "Workspace settings" },
    ],
  },
];

function basePath(href: string) {
  return href.split("?")[0];
}

function pathMatches(pathname: string, href: string) {
  const base = basePath(href);
  return pathname === base || pathname.startsWith(base + "/");
}

function groupForPath(pathname: string): string | null {
  for (const item of navigation) {
    if (item.children?.some((child) => pathMatches(pathname, child.href))) {
      return item.id;
    }
  }
  return null;
}

function breadcrumbFor(pathname: string, queue: string | null) {
  for (const item of navigation) {
    if (item.children) {
      const exactChild = item.children.find((child) =>
        child.query
          ? pathMatches(pathname, child.href) && queue === child.query
          : pathMatches(pathname, child.href),
      );
      if (exactChild) return { group: item.label, page: exactChild.label };
      if (item.children.some((child) => pathMatches(pathname, child.href))) {
        return { group: item.label, page: item.label };
      }
    } else if (pathMatches(pathname, item.href)) {
      return { group: null, page: item.label };
    }
  }
  return { group: null, page: "Workspace settings" };
}

function SidebarNav({
  pathname,
  isCompact,
  openGroup,
  onToggleGroup,
  onNavigate,
}: {
  pathname: string;
  isCompact: boolean;
  openGroup: string | null;
  onToggleGroup: (id: string) => void;
  onNavigate: () => void;
}) {
  const searchParams = useSearchParams();
  const queue = searchParams.get("queue");

  return (
    <nav className="sidebar-nav">
      {navigation.map((item) => {
        const Icon = item.icon;
        const hasChildren = Boolean(item.children?.length);
        const childMatched = hasChildren
          ? Boolean(
              item.children?.some((child) => pathMatches(pathname, child.href)),
            )
          : false;
        const isSelfActive = !hasChildren && pathMatches(pathname, item.href);
        const isGroupOpen = !isCompact && openGroup === item.id;
        const isPillActive = isSelfActive || childMatched || isGroupOpen;
        const submenuId = `nav-group-${item.id}`;

        return (
          <div key={item.id} className="nav-entry">
            {item.dividerBefore && <hr className="nav-divider" />}
            {!hasChildren || isCompact ? (
              <Link
                href={item.href}
                title={isCompact ? item.label : undefined}
                aria-label={isCompact ? item.label : undefined}
                aria-current={
                  isSelfActive || (isCompact && childMatched)
                    ? "page"
                    : undefined
                }
                onClick={onNavigate}
                className={`nav-link ${isPillActive ? "active" : ""}`}
              >
                <Icon size={19} />
                <span className="nav-label">{item.label}</span>
              </Link>
            ) : (
              <>
                <button
                  type="button"
                  aria-expanded={isGroupOpen}
                  aria-controls={submenuId}
                  onClick={() => onToggleGroup(item.id)}
                  className={`nav-link nav-group-toggle ${isPillActive ? "active" : ""}`}
                >
                  <Icon size={19} />
                  <span className="nav-label">{item.label}</span>
                  <span className="nav-chevron" aria-hidden="true">
                    {isGroupOpen ? (
                      <ChevronUp size={16} />
                    ) : (
                      <ChevronDown size={16} />
                    )}
                  </span>
                </button>
                {isGroupOpen && item.children && (
                  <div id={submenuId} className="nav-submenu">
                    {item.children.map((child) => {
                      const activeChild = child.query
                        ? pathMatches(pathname, child.href) &&
                          queue === child.query
                        : pathMatches(pathname, child.href);
                      return (
                        <Link
                          key={child.href}
                          href={child.href}
                          aria-current={activeChild ? "page" : undefined}
                          onClick={onNavigate}
                          className={`nav-sublink ${activeChild ? "active" : ""}`}
                        >
                          {child.label}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
    </nav>
  );
}

function BreadcrumbTrail({ pathname }: { pathname: string }) {
  const searchParams = useSearchParams();
  const crumb = breadcrumbFor(pathname, searchParams.get("queue"));
  const detail = detailNavigation(pathname, !!searchParams.get("clone"));
  return (
    <>
      <span><Link href="/dashboard" className="text-link">Workspace</Link></span>
      {detail ? (
        <>
          <ChevronRight size={14} />
          <span><Link href={detail.href} className="text-link">{detail.parent}</Link></span>
        </>
      ) : crumb.group && crumb.group !== crumb.page && (
        <>
          <ChevronRight size={14} />
          <span>{crumb.group}</span>
        </>
      )}
      <ChevronRight size={14} />
      <strong aria-current="page">{detail?.page ?? crumb.page}</strong>
    </>
  );
}

export function Shell({
  user,
  settings,
  access,
  children,
}: {
  user: User & { switched?: boolean; hideSamples?: boolean };
  settings: ReturnType<typeof workspace>;
  access: {
    canSwitch: boolean;
    local: boolean;
    customers: AccessCustomerOption[];
  };
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(() =>
    groupForPath(pathname),
  );
  const [theme, setTheme] = useState(settings.preferences.theme);
  const [systemDark, setSystemDark] = useState(false);
  const [prefRevision, setPrefRevision] = useState(
    settings.preferences.revision,
  );
  const [themeBusy, setThemeBusy] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [switchTarget, setSwitchTarget] = useState("");
  const [switchReason, setSwitchReason] = useState("");
  const [switchBusy, setSwitchBusy] = useState(false);
  const [switchError, setSwitchError] = useState("");
  const quickMenuRef = useRef<HTMLDivElement>(null);
  const themeLock = useRef(false);
  const switching = useRef(false);
  const recheckScope = useRef<() => void>(() => {});
  const sidebar = useRef<HTMLElement>(null);
  const currentFingerprint = scopeFingerprint(user);
  const activeCustomerName = user.customer_id
    ? access.customers.find((c) => c.id === user.customer_id)?.name ||
      user.customer_id
    : null;

  useEffect(() => {
    let sequence = 0;
    const checkScope = async () => {
      if (switching.current) return;
      const id = ++sequence;
      try {
        const ctx = await fetchAccessContext(true);
        if (id !== sequence || switching.current) return;
        if (scopeFingerprint(ctx.user) !== currentFingerprint) {
          switching.current = true;
          window.location.replace("/dashboard");
        }
      } catch (err) {
        if (id === sequence && !switching.current && err instanceof AccessApiError && err.status === 401) {
          switching.current = true;
          window.location.replace("/login?error=expired");
        }
      }
    };
    recheckScope.current = checkScope;
    const unsubscribe = subscribeScopeSync(checkScope);
    return () => { sequence++; unsubscribe(); };
  }, [currentFingerprint]);

  useEffect(() => {
    if (!switchOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    document.querySelector<HTMLElement>("#customer-switcher-panel :is(select,input,button)")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !switching.current) {
        setSwitchOpen(false);
        setSwitchError("");
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [switchOpen]);

  async function submitSwitch(targetCustomerId: string | null) {
    if (switching.current) return;
    const cleanReason = switchReason.trim();
    if (!cleanReason) {
      setSwitchError("Enter a brief business reason before switching context.");
      return;
    }
    if (targetCustomerId !== null && !targetCustomerId) {
      setSwitchError("Select an active customer.");
      return;
    }
    switching.current = true;
    setSwitchBusy(true);
    setSwitchError("");
    try {
      const result = await postAccess<{
        user: User & { switched?: boolean; hideSamples?: boolean };
      }>({
        action: "switch",
        from: user.customer_id ?? null,
        customer_id: targetCustomerId,
        reason: cleanReason,
      });
      broadcastScopeChange(scopeFingerprint(result.user));
      // Hard navigation clears all in-memory drafts, selections, filters and cached exports.
      window.location.replace("/dashboard");
    } catch (err) {
      if (err instanceof AccessApiError) {
        if (err.status === 401) {
          window.location.assign("/login?error=expired");
          return;
        }
        setSwitchError(err.message);
      } else {
        setSwitchError("Unable to switch customer context. Reload and try again.");
      }
      switching.current = false;
      recheckScope.current();
      setSwitchBusy(false);
    }
  }

  useEffect(() => {
    setTheme(settings.preferences.theme);
    setPrefRevision(settings.preferences.revision);
  }, [settings.preferences.theme, settings.preferences.revision]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    setOpenGroup(groupForPath(pathname));
    setQuickOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!quickOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setQuickOpen(false);
    };
    const onPointer = (event: MouseEvent) => {
      if (
        quickMenuRef.current &&
        !quickMenuRef.current.contains(event.target as Node)
      ) {
        setQuickOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [quickOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const panel = sidebar.current;
    const controls = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>("a[href], button:not(:disabled)") || [],
      ).filter((el) => el.getClientRects().length > 0);
    controls()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
      if (event.key === "Tab") {
        const items = controls();
        const first = items[0],
          last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    const onResize = () => {
      if (window.innerWidth > 850) setMobileOpen(false);
    };
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      previous?.focus();
    };
  }, [mobileOpen]);

  const isCompact = collapsed && !mobileOpen;
  const isDark = theme === "dark" || (theme === "system" && systemDark);

  async function toggleTheme() {
    if (themeLock.current) return;
    themeLock.current = true;
    setThemeBusy(true);
    const nextTheme = isDark ? "light" : "dark";
    const previousTheme = theme;
    setTheme(nextTheme);
    try {
      const response = await fetch("/api/workspace", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "preferences",
          theme: nextTheme,
          density: settings.preferences.density,
          revision: prefRevision,
        }),
      });
      if (!response.ok) {
        setTheme(previousTheme);
        if (response.status === 409) router.refresh();
      } else {
        setPrefRevision((rev) => rev + 1);
        router.refresh();
      }
    } catch {
      setTheme(previousTheme);
    } finally {
      setThemeBusy(false);
      themeLock.current = false;
    }
  }

  return (
    <div
      data-theme={theme}
      onKeyDown={advanceField}
      data-dark={isDark || undefined}
      data-density={settings.preferences.density}
      data-accent={settings.brand.accent}
      className={`app-shell ${collapsed ? "is-collapsed" : ""} ${mobileOpen ? "mobile-open" : ""}`}
    >
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {mobileOpen && (
        <button
          className="sidebar-scrim"
          tabIndex={-1}
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside
        ref={sidebar}
        className="sidebar"
        role={mobileOpen ? "dialog" : undefined}
        aria-modal={mobileOpen || undefined}
        aria-label="Main navigation"
      >
        <div className="sidebar-brand">
          <Link
            href="/dashboard"
            className="sidebar-brand-link"
            aria-label={settings.brand.name}
            title={isCompact ? settings.brand.name : undefined}
            onClick={() => setMobileOpen(false)}
          >
            {settings.brand.name === "Cloudhandz" ? <Brand compact={isCompact} /> : (
              <>
                <span className="brand-emblem" aria-hidden="true">{settings.brand.initials}</span>
                <span className="custom-brand">{settings.brand.name}</span>
              </>
            )}
          </Link>
          <button
            type="button"
            className="mobile-close icon-button"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
          >
            <X size={20} />
          </button>
        </div>
        <button
          type="button"
          className="sidebar-edge-toggle"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={() => setCollapsed((c) => !c)}
        >
          {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
        </button>
        <Suspense fallback={<nav className="sidebar-nav" />}>
          <SidebarNav
            pathname={pathname}
            isCompact={isCompact}
            openGroup={openGroup}
            onToggleGroup={(id) =>
              setOpenGroup((current) => (current === id ? null : id))
            }
            onNavigate={() => setMobileOpen(false)}
          />
        </Suspense>
        <div className="sidebar-bottom">
          {!user.customer_id && (
            <button type="button" className="sample-toggle"
              title={user.hideSamples ? "Show historical samples" : "Hide historical samples"}
              aria-label="Hide historical samples" aria-pressed={!!user.hideSamples}
              onClick={() => {
                document.cookie = `avon_samples_${location.port || "3000"}_${user.id}=${user.hideSamples ? "show" : "hide"}; Path=/; SameSite=Lax`;
                const target = new URL(window.location.href);
                if (!user.hideSamples) {
                  if (target.searchParams.get("source") === "sample") target.searchParams.delete("source");
                  if (target.searchParams.get("mode") === "fixture") target.searchParams.delete("mode");
                  target.searchParams.delete("page");
                }
                // Refresh server-filtered lists without discarding client-side drafts.
                if (target.href !== window.location.href) {
                  window.history.replaceState(null, "", target.href);
                }
                router.refresh();
              }}>
              {isCompact ? (user.hideSamples ? "Show" : "Hide") : (user.hideSamples ? "Show samples" : "Hide samples")}
            </button>
          )}
          {isCompact ? (
            <button
              type="button"
              className="theme-compact-button"
              aria-label={
                isDark ? "Switch to light theme" : "Switch to dark theme"
              }
              title={isDark ? "Switch to light theme" : "Switch to dark theme"}
              disabled={themeBusy}
              onClick={toggleTheme}
            >
              {isDark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          ) : (
            <button
              type="button"
              role="switch"
              aria-checked={isDark}
              aria-label="Toggle dark mode"
              className={`theme-switch ${isDark ? "is-dark" : ""}`}
              disabled={themeBusy}
              onClick={toggleTheme}
            >
              <span className={!isDark ? "is-current" : ""}>Light</span>
              <span className="theme-switch-track" aria-hidden="true">
                <span className="theme-switch-thumb" />
              </span>
              <span className={isDark ? "is-current" : ""}>Dark</span>
            </button>
          )}
        </div>
      </aside>
      <div className="app-body">
        <header className="topbar">
          <div className="breadcrumbs">
            <button
              type="button"
              className="mobile-menu icon-button"
              aria-label="Open navigation"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={20} />
            </button>
            <Suspense
              fallback={
                <>
                  <span>Workspace</span>
                  <ChevronRight size={14} />
                  <strong>
                    {breadcrumbFor(pathname, null).page}
                  </strong>
                </>
              }
            >
              <BreadcrumbTrail pathname={pathname} />
            </Suspense>
          </div>
          <div className="topbar-right">
            <div className="quick-actions-wrap" ref={quickMenuRef}>
              <button
                type="button"
                className="quick-actions-btn"
                aria-label="Quick Actions"
                aria-expanded={quickOpen}
                aria-haspopup="menu"
                aria-controls="quick-actions-menu"
                onClick={() => setQuickOpen((open) => !open)}
              >
                <Zap size={14} aria-hidden="true" />
                <span>Quick Actions</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {quickOpen && (
                <div
                  id="quick-actions-menu"
                  className="quick-actions-menu"
                  role="menu"
                  aria-label="Quick operational actions"
                >
                  <div className="quick-actions-head">
                    <strong>
                      {user.role === "viewer"
                        ? "Quick queues (read-only)"
                        : "Quick operational actions"}
                    </strong>
                    <small>
                      {activeCustomerName
                        ? `Scope: ${activeCustomerName}`
                        : "Scope: Cloudhandz Workspace"}
                    </small>
                  </div>
                  {user.role !== "viewer" ? (
                    <>
                      <Link
                        href="/orders/import"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <Upload size={15} aria-hidden="true" />
                        <span>
                          <strong>Upload orders</strong>
                          <small>Bulk CSV / XLSX import (up to 5,000 rows)</small>
                        </span>
                      </Link>
                      <Link
                        href="/orders/new"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <Plus size={15} aria-hidden="true" />
                        <span>
                          <strong>Create order</strong>
                          <small>Manual single order entry</small>
                        </span>
                      </Link>
                      <Link
                        href="/shipments/new"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <Truck size={15} aria-hidden="true" />
                        <span>
                          <strong>Create / batch shipments</strong>
                          <small>Create multiple simulated shipments</small>
                        </span>
                      </Link>
                      <Link
                        href="/orders?panel=bulk"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <ListChecks size={15} aria-hidden="true" />
                        <span>
                          <strong>Bulk search &amp; trips</strong>
                          <small>Paste Order IDs or manage customer trips</small>
                        </span>
                      </Link>
                      <Link
                        href="/warehouse"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <Building2 size={15} aria-hidden="true" />
                        <span>
                          <strong>Warehouse handover</strong>
                          <small>Pick lists, manifests &amp; simulated pickups</small>
                        </span>
                      </Link>
                      <Link
                        href="/tracking?tab=upload"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <Upload size={15} aria-hidden="true" />
                        <span>
                          <strong>Upload external AWB</strong>
                          <small>Single or bulk external tracking enrollment</small>
                        </span>
                      </Link>
                      <Link
                        href="/tracking?tab=update"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <Package size={15} aria-hidden="true" />
                        <span>
                          <strong>Update tracking</strong>
                          <small>Record manual or bulk scan milestones</small>
                        </span>
                      </Link>
                      <Link
                        href="/exceptions?queue=ndr"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <ShieldAlert size={15} aria-hidden="true" />
                        <span>
                          <strong>Open NDR queue</strong>
                          <small>Review delivery failure cases</small>
                        </span>
                      </Link>
                      <Link
                        href="/exceptions?queue=npr"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <ShieldAlert size={15} aria-hidden="true" />
                        <span>
                          <strong>Open NPR queue</strong>
                          <small>Review missed pickup exception cases</small>
                        </span>
                      </Link>
                    </>
                  ) : (
                    <>
                      <Link
                        href="/orders"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <Package size={15} aria-hidden="true" />
                        <span>
                          <strong>Orders worklist</strong>
                          <small>Inspect orders, trips and CSV exports</small>
                        </span>
                      </Link>
                      <Link
                        href="/shipments"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <Truck size={15} aria-hidden="true" />
                        <span>
                          <strong>Shipments worklist</strong>
                          <small>Inspect AWBs and tracking timelines</small>
                        </span>
                      </Link>
                      <Link
                        href="/warehouse?tab=manifests"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <Building2 size={15} aria-hidden="true" />
                        <span>
                          <strong>Warehouse handover (read-only)</strong>
                          <small>View manifests &amp; pickup schedules</small>
                        </span>
                      </Link>
                      <Link
                        href="/tracking"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <Package size={15} aria-hidden="true" />
                        <span>
                          <strong>External tracking (read-only)</strong>
                          <small>Inspect enrolled external AWBs</small>
                        </span>
                      </Link>
                      <Link
                        href="/exceptions?queue=ndr"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <ShieldAlert size={15} aria-hidden="true" />
                        <span>
                          <strong>NDR queue</strong>
                          <small>View delivery failure cases (read-only)</small>
                        </span>
                      </Link>
                      <Link
                        href="/exceptions?queue=npr"
                        role="menuitem"
                        className="quick-action-item"
                        onClick={() => setQuickOpen(false)}
                      >
                        <ShieldAlert size={15} aria-hidden="true" />
                        <span>
                          <strong>NPR queue</strong>
                          <small>View pickup failure cases (read-only)</small>
                        </span>
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>
            {access.canSwitch && !user.switched && (
              <button
                type="button"
                className="scope-trigger-btn"
                disabled={switchBusy}
                aria-expanded={switchOpen}
                aria-controls="customer-switcher-panel"
                onClick={() => {
                  setSwitchOpen((open) => !open);
                  setSwitchError("");
                  setSwitchTarget("");
                }}
              >
                <ArrowLeftRight size={14} />
                <span>Switch customer</span>
              </button>
            )}
            {user.switched && (
              <button
                type="button"
                className="scope-trigger-btn is-return"
                disabled={switchBusy}
                aria-expanded={switchOpen}
                aria-controls="customer-switcher-panel"
                onClick={() => {
                  setSwitchOpen((open) => !open);
                  setSwitchError("");
                }}
              >
                <CornerUpLeft size={14} />
                <span>Return to workspace</span>
              </button>
            )}
            {user.role === "viewer" && (
              <span className="readonly-pill" role="status">
                Read only
              </span>
            )}
            <span className="environment">
              <span />
              {access.local ? "Local workspace" : "Release mode"}
            </span>
            <Link
              className="icon-button help-link"
              href="/settings"
              aria-label="Workspace information"
            >
              <CircleHelp size={19} />
            </Link>
            <span className="header-divider" />
            <Link href="/settings" className="user-menu">
              <span className="avatar">
                {user.name
                  .split(" ")
                  .map((n) => n[0])
                  .slice(0, 2)
                  .join("")
                  .toUpperCase()}
              </span>
              <span>
                <strong>{user.name}</strong>
                <small>
                  {user.switched
                    ? "Switched · operator"
                    : user.customer_id
                      ? `Customer · ${user.role}`
                      : user.role}
                </small>
              </span>
            </Link>
            <form action="/api/logout" method="post">
              <button
                className="icon-button"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut size={18} />
              </button>
            </form>
          </div>
        </header>
        {activeCustomerName && (
          <div
            className={`scope-banner ${user.switched ? "is-switched" : ""}`}
            role="region"
            aria-label="Active customer scope"
          >
            <div className="scope-banner-info">
              <Building2 size={16} aria-hidden="true" />
              <span>
                <strong>
                  {user.switched ? "Active customer:" : "Customer workspace:"}
                </strong>{" "}
                {activeCustomerName}
                <span className="scope-banner-meta">
                  {" "}
                  ·{" "}
                  {user.switched
                    ? "Switched staff (customer operator permissions · selections and exports limited to this customer)"
                    : user.role === "viewer"
                      ? "Read-only access"
                      : "Customer operator"}
                </span>
              </span>
            </div>
            {user.switched && (
              <button
                type="button"
                className="scope-banner-btn"
                disabled={switchBusy}
                onClick={() => {
                  setSwitchOpen(true);
                  setSwitchError("");
                }}
              >
                <CornerUpLeft size={14} /> Return to workspace
              </button>
            )}
          </div>
        )}
        {switchOpen && access.canSwitch && (
          <section
            id="customer-switcher-panel"
            className="scope-switcher-panel"
            role="region"
            aria-label={
              user.switched
                ? "Return to workspace"
                : "Enter customer workspace"
            }
          >
            <form
              className="scope-switcher-form"
              onSubmit={(e) => {
                e.preventDefault();
                void submitSwitch(user.switched ? null : switchTarget);
              }}
            >
              {user.switched ? (
                <div className="scope-switcher-copy">
                  <strong>Return to Cloudhandz Workspace</strong>
                  <span className="muted">
                    Leaving {activeCustomerName} clears pending selections,
                    drafts, and filters and opens the workspace dashboard.
                  </span>
                </div>
              ) : access.customers.length === 0 ? (
                <div className="scope-switcher-copy">
                  <strong>No active customers available</strong>
                  <span className="muted">
                    Add an active customer under Settings → Customers before
                    entering a customer context.
                  </span>
                </div>
              ) : (
                <label className="op-field">
                  <span>Customer *</span>
                  <select
                    value={switchTarget}
                    disabled={switchBusy}
                    required
                    onChange={(e) => setSwitchTarget(e.target.value)}
                  >
                    <option value="">Choose a customer</option>
                    {access.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(user.switched || access.customers.length > 0) && (
                <label className="op-field">
                  <span>Audit reason * (max 200 chars, no secrets)</span>
                  <input
                    value={switchReason}
                    disabled={switchBusy}
                    required
                    maxLength={200}
                    placeholder={
                      user.switched
                        ? "e.g. Completed customer support request"
                        : "e.g. Assisting customer with bulk order upload"
                    }
                    onChange={(e) => setSwitchReason(e.target.value)}
                  />
                </label>
              )}
              <div className="op-actions">
                {(user.switched || access.customers.length > 0) && (
                  <button className="button" disabled={switchBusy}>
                    {switchBusy
                      ? "Switching…"
                      : user.switched
                        ? "Return to workspace"
                        : "Enter customer"}
                  </button>
                )}
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={switchBusy}
                  onClick={() => {
                    setSwitchOpen(false);
                    setSwitchError("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
            {switchError && (
              <p className="alert alert-error" role="alert">
                {switchError}
              </p>
            )}
          </section>
        )}
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <footer className="app-footer">
          <Link href="/about" className="text-link">About Cloudhandz</Link>
          <span>
            Made for smoother operations <span className="footer-dot">•</span>{" "}
            Local preview
          </span>
        </footer>
      </div>
    </div>
  );
}
