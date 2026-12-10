import { Button } from "./Button";
import { EmptyState } from "./EmptyState";

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : "Something went wrong.";
  return (
    <EmptyState
      icon="!"
      title="Couldn't load this"
      description={message}
      action={onRetry && <Button onClick={onRetry}>Try again</Button>}
    />
  );
}
