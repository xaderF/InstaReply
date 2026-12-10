import { Link } from "react-router";
import { EmptyState } from "../components/ui";

export function NotFoundPage() {
  return (
    <EmptyState
      icon="?"
      title="Page not found"
      description="This page doesn't exist."
      action={<Link to="/inbox">Go to the inbox</Link>}
    />
  );
}
