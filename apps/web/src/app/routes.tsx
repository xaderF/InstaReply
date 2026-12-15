import { Navigate, type RouteObject } from "react-router";
import { AppShell } from "../components/layout/AppShell";
import { AnalyticsPage } from "../features/analytics/AnalyticsPage";
import { ConnectionPage } from "../features/connection/ConnectionPage";
import { ContactsPage } from "../features/contacts/ContactsPage";
import { ConversationsPage } from "../features/conversations/ConversationsPage";
import { InboxPage } from "../features/inbox/InboxPage";
import { KnowledgePage } from "../features/knowledge/KnowledgePage";
import { NotFoundPage } from "../features/NotFoundPage";
import { PoliciesPage } from "../features/policies/PoliciesPage";
import { RulesPage } from "../features/rules/RulesPage";
import { SettingsPage } from "../features/settings/SettingsPage";

/** Every page of the console. URLs are relative to /app (the router's basename). */
export const routes: RouteObject[] = [
  {
    path: "/",
    element: <AppShell />,
    children: [
      { index: true, element: <Navigate to="/inbox" replace /> },
      { path: "inbox", element: <InboxPage /> },
      { path: "conversations", element: <ConversationsPage /> },
      { path: "conversations/:threadId", element: <ConversationsPage /> },
      // Overview's numbers now live at the top of Analytics.
      { path: "overview", element: <Navigate to="/analytics" replace /> },
      { path: "analytics", element: <AnalyticsPage /> },
      { path: "knowledge", element: <KnowledgePage /> },
      { path: "rules", element: <RulesPage /> },
      { path: "contacts", element: <ContactsPage /> },
      { path: "policies", element: <PoliciesPage /> },
      { path: "connection", element: <ConnectionPage /> },
      { path: "settings", element: <SettingsPage /> },
      { path: "*", element: <NotFoundPage /> }
    ]
  }
];
