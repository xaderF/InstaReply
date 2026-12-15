import { useEffect } from "react";
import { NavLink, Outlet } from "react-router";
import { useConsoleState } from "../../api/console";
import { useDraftCounts } from "../../api/drafts";
import { LiveUpdatesProvider, useLiveStatus } from "../../api/live";
import { DemoBanner } from "../../features/demo/DemoBanner";
import { SimulatorProvider, useSimulator } from "../../features/demo/SimulatorProvider";
import { ConnectionBadge } from "../domain/badges";
import styles from "./AppShell.module.css";

type NavItem = { to: string; label: string; icon: string; badge?: number };
type NavGroup = { label: string; items: NavItem[] };

export function AppShell() {
  return (
    <LiveUpdatesProvider>
      <SimulatorProvider>
        <Shell />
      </SimulatorProvider>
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
  const simulator = useSimulator();
  const needsAttention = (counts.data?.pending ?? 0) + (counts.data?.failed ?? 0);

  // "(3) InstaReply" in the tab, so waiting drafts are visible from other tabs.
  useEffect(() => {
    document.title = needsAttention ? `(${needsAttention}) InstaReply` : "InstaReply";
  }, [needsAttention]);

  // Grouped by what you're doing: answering people, teaching the automation, checking how it
  // went, and one-time setup.
  const nav: NavGroup[] = [
    {
      label: "Messages",
      items: [
        { to: "/inbox", label: "Inbox", icon: "✉", badge: needsAttention || undefined },
        { to: "/conversations", label: "Conversations", icon: "☷" }
      ]
    },
    {
      label: "Automation",
      items: [
        { to: "/knowledge", label: "Knowledge", icon: "✎" },
        { to: "/rules", label: "Keyword rules", icon: "⚡" },
        { to: "/policies", label: "Reply policies", icon: "⚙" }
      ]
    },
    {
      label: "Insights",
      items: [{ to: "/analytics", label: "Analytics", icon: "▤" }]
    },
    {
      label: "Setup",
      items: [
        { to: "/contacts", label: "Contacts", icon: "☺" },
        { to: "/connection", label: "Instagram", icon: "◎" },
        { to: "/settings", label: "Settings", icon: "☰" }
      ]
    }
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
          {nav.map((group) => (
            <div key={group.label} className={styles.group}>
              <span className={styles.groupLabel}>{group.label}</span>
              {group.items.map((item) => (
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
            </div>
          ))}
        </nav>

        <div className={styles.footer}>
          <LiveIndicator />
          {simulator.available && (
            <button type="button" className={styles.simulate} onClick={simulator.open}>
              ✦ Simulate a DM
            </button>
          )}
          {state.data && (
            <ConnectionBadge status={state.data.connection.status} demo={state.data.demo.enabled} />
          )}
          <form method="post" action="/logout">
            <button type="submit" className={styles.signOut}>
              Sign out
            </button>
          </form>
        </div>
      </aside>

      <main className={styles.main}>
        <div className={styles.content}>
          <DemoBanner />
          <Outlet />
        </div>
      </main>
    </div>
  );
}
