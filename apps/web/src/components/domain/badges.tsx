import type { ConnectionView, ContactSegment, DraftStatus } from "../../api/types";
import { SEGMENT_LABEL, STATUS_LABEL } from "../../lib/labels";
import { Badge, type Tone } from "../ui";

const SEGMENT_TONE: Record<ContactSegment, Tone> = {
  STRANGER: "neutral",
  KNOWN: "info",
  FRIEND: "success",
  VIP: "brand"
};

export function SegmentBadge({ segment }: { segment: ContactSegment }) {
  return <Badge tone={SEGMENT_TONE[segment]}>{SEGMENT_LABEL[segment]}</Badge>;
}

const STATUS_TONE: Record<DraftStatus, Tone> = {
  PENDING: "warning",
  SENDING: "info",
  SENT: "success",
  AUTO_SENT: "success",
  REJECTED: "neutral",
  FAILED: "danger",
  EXPIRED: "neutral",
  SUPERSEDED: "neutral"
};

export function DraftStatusBadge({ status }: { status: DraftStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}

const CONNECTION: Record<ConnectionView["status"], { tone: Tone; label: string }> = {
  CONNECTED: { tone: "success", label: "Connected" },
  DISCONNECTED: { tone: "neutral", label: "Not connected" },
  ERROR: { tone: "danger", label: "Connection error" }
};

/** The Instagram connection's state; a demo shows "Demo mode" (replies are simulated). */
export function ConnectionBadge({
  status,
  demo = false
}: {
  status: ConnectionView["status"];
  demo?: boolean;
}) {
  if (demo) return <Badge tone="info">● Demo mode</Badge>;
  const { tone, label } = CONNECTION[status];
  return <Badge tone={tone}>● {label}</Badge>;
}
