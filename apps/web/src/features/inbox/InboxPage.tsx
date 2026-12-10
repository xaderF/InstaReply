import { useSearchParams } from "react-router";
import { useDraftCounts, useDrafts } from "../../api/drafts";
import type { DraftStatus } from "../../api/types";
import {
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  SegmentedControl,
  Spinner
} from "../../components/ui";
import { useNow } from "../../lib/useNow";
import { DraftCard } from "./DraftCard";
import styles from "./InboxPage.module.css";

type View = "pending" | "failed" | "all";

const VIEWS: Record<
  View,
  { status: DraftStatus | undefined; empty: { title: string; description: string } }
> = {
  pending: {
    status: "PENDING",
    empty: {
      title: "You're all caught up",
      description: "New drafts that need your approval will show up here."
    }
  },
  failed: {
    status: "FAILED",
    empty: {
      title: "No failed sends",
      description: "If Instagram rejects a reply, it lands here so you can retry it."
    }
  },
  all: {
    status: undefined,
    empty: {
      title: "No drafts yet",
      description: "Drafts appear as soon as customers message your Instagram account."
    }
  }
};

function parseView(value: string | null): View {
  return value === "failed" || value === "all" ? value : "pending";
}

export function InboxPage() {
  const [params, setParams] = useSearchParams();
  const view = parseView(params.get("view"));
  const { status, empty } = VIEWS[view];
  const drafts = useDrafts(status);
  const counts = useDraftCounts();
  const now = useNow(30_000);

  const items = drafts.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      <PageHeader
        title="Inbox"
        description="Replies drafted for your DMs. Anything that wasn't sent automatically waits here for you."
      />

      <div className={styles.toolbar}>
        <SegmentedControl<View>
          label="Show"
          value={view}
          onChange={(next) => setParams(next === "pending" ? {} : { view: next })}
          options={[
            { value: "pending", label: "Needs review", count: counts.data?.pending },
            { value: "failed", label: "Failed", count: counts.data?.failed },
            { value: "all", label: "All" }
          ]}
        />
        {drafts.isFetching && !drafts.isPending && <Spinner size={14} label="Refreshing" />}
      </div>

      {drafts.isPending ? (
        <div className={styles.loading}>
          <Spinner label="Loading drafts" />
        </div>
      ) : drafts.isError ? (
        <ErrorState error={drafts.error} onRetry={() => drafts.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={empty.title} description={empty.description} />
      ) : (
        <div className={styles.list}>
          {items.map((draft) => (
            <DraftCard key={`${draft.id}:${draft.text}`} draft={draft} now={now} />
          ))}
          {drafts.hasNextPage && (
            <Button
              className={styles.more}
              onClick={() => drafts.fetchNextPage()}
              loading={drafts.isFetchingNextPage}
            >
              Load more
            </Button>
          )}
        </div>
      )}
    </>
  );
}
