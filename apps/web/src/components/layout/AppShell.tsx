import { NavLink, Outlet } from "react-router";
import { useConsoleState } from "../../api/console";
import { useDraftCounts } from "../../api/drafts";
import { ConnectionBadge } from "../domain/badges";
import styles from "./AppShell.module.css";

type NavItem = { to: string; label: string; icon: string; badge?: number };

export function AppShell() {
  const counts = useDraftCounts();
  const state = useConsoleState();
  const needsAttention = (counts.data?.pending ?? 0) + (counts.data?.failed ?? 0);

  const nav: NavItem[] = [
    { to: "/inbox", label: "Inbox", icon: "✉", badge: needsAttention || undefined },
    { to: "/overview", label: "Overview", icon: "◔" },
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
