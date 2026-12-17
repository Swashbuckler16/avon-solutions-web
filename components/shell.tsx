"use client";
import Link from "next/link";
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
} from "lucide-react";
import type { User } from "@/lib/auth-core";
import type { workspace } from "@/lib/workspace";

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
      { href: "/warehouses", label: "Pickup locations" },
      { href: "/automation", label: "Shipping rules" },
      { href: "/integrations", label: "Local integrations" },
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
  return (
    <>
      <span>Workspace</span>
      {crumb.group && crumb.group !== crumb.page && (
        <>
          <ChevronRight size={14} />
          <span>{crumb.group}</span>
        </>
      )}
      <ChevronRight size={14} />
      <strong>{crumb.page}</strong>
    </>
  );
}

export function Shell({
  user,
  settings,
  children,
}: {
  user: User;
  settings: ReturnType<typeof workspace>;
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
  const themeLock = useRef(false);
  const sidebar = useRef<HTMLElement>(null);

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
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const panel = sidebar.current;
    const controls = () =>
      Array.from(
        panel?.querySelectorAll<HTMLElement>("a[href], button") || [],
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
            <span className="brand-emblem" aria-hidden="true">
              {settings.brand.initials}
            </span>
            <span className="custom-brand">{settings.brand.name}</span>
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
            <span className="environment">
              <span />
              LOCAL WORKSPACE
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
                <small>{user.customer_id ? "Customer" : user.role}</small>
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
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <footer className="app-footer">
          <span>{settings.brand.name}</span>
          <span>
            Made for smoother operations <span className="footer-dot">•</span>{" "}
            Local preview
          </span>
        </footer>
      </div>
    </div>
  );
}
