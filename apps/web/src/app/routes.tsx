import { Navigate, type RouteObject } from "react-router";
import { AppShell } from "../components/layout/AppShell";
import { ConnectionPage } from "../features/connection/ConnectionPage";
import { ContactsPage } from "../features/contacts/ContactsPage";
import { InboxPage } from "../features/inbox/InboxPage";
import { NotFoundPage } from "../features/NotFoundPage";
import { OverviewPage } from "../features/overview/OverviewPage";
import { PoliciesPage } from "../features/policies/PoliciesPage";
import { SettingsPage } from "../features/settings/SettingsPage";

/** Every page of the console. URLs are relative to /app (the router's basename). */
export const routes: RouteObject[] = [
  {
    path: "/",
    element: <AppShell />,
    children: [
      { index: true, element: <Navigate to="/inbox" replace /> },
      { path: "inbox", element: <InboxPage /> },
      { path: "overview", element: <OverviewPage /> },
      { path: "contacts", element: <ContactsPage /> },
      { path: "policies", element: <PoliciesPage /> },
      { path: "connection", element: <ConnectionPage /> },
      { path: "settings", element: <SettingsPage /> },
      { path: "*", element: <NotFoundPage /> }
    ]
  }
];
