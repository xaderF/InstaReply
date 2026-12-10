import { useEffect } from "react";
import { NavLink, Outlet } from "react-router";
import { useConsoleState } from "../../api/console";
import { useDraftCounts } from "../../api/drafts";
import { LiveUpdatesProvider, useLiveStatus } from "../../api/live";
import { ConnectionBadge } from "../domain/badges";
import styles from "./AppShell.module.css";

type NavItem = { to: string; label: string; icon: string; badge?: number };

export function AppShell() {
  return (
    <LiveUpdatesProvider>
      <Shell />
    </LiveUpdatesProvider>
  );
}

const LIVE_LABEL = {
  live: "Live",
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  offline: "Updates every 15s"
} as const;

function LiveIndicator() {
  const status = useLiveStatus();
  return (
    <span className={styles.live} data-status={status} role="status">
      <span className={styles.liveDot} aria-hidden />
      {LIVE_LABEL[status]}
    </span>
  );
}

function Shell() {
  const counts = useDraftCounts();
  const state = useConsoleState();
  const needsAttention = (counts.data?.pending ?? 0) + (counts.data?.failed ?? 0);

  // "(3) InstaReply" in the tab, so waiting drafts are visible from other tabs.
  useEffect(() => {
    document.title = needsAttention ? `(${needsAttention}) InstaReply` : "InstaReply";
  }, [needsAttention]);

  const nav: NavItem[] = [
    { to: "/inbox", label: "Inbox", icon: "✉", badge: needsAttention || undefined },
    { to: "/overview", label: "Overview", icon: "◔" },
    { to: "/analytics", label: "Analytics", icon: "▤" },
    { to: "/knowledge", label: "Knowledge", icon: "✎" },
    { to: "/rules", label: "Keyword rules", icon: "⚡" },
    { to: "/contacts", label: "Contacts", icon: "☺" },
    { to: "/policies", label: "Reply policies", icon: "⚙" },
    { to: "/connection", label: "Instagram", icon: "◎" },
    { to: "/settings", label: "Settings", icon: "☰" }
  ];

  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <span className={styles.logo} aria-hidden>
            IR
          </span>
          <span className={styles.brandName}>InstaReply</span>
        </div>

        <nav className={styles.nav} aria-label="Main">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ""}`}
            >
              <span className={styles.icon} aria-hidden>
                {item.icon}
              </span>
              <span className={styles.label}>{item.label}</span>
              {item.badge !== undefined && (
                <span className={styles.badge} aria-label={`${item.badge} need attention`}>
                  {item.badge}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        <div className={styles.footer}>
          <LiveIndicator />
          {state.data && <ConnectionBadge status={state.data.connection.status} />}
          <form method="post" action="/logout">
            <button type="submit" className={styles.signOut}>
              Sign out
            </button>
          </form>
        </div>
      </aside>

      <main className={styles.main}>
        <div className={styles.content}>
          <Outlet />
        </div>
      </main>
    </div>
  );
}
