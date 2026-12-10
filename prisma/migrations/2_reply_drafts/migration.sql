-- CreateEnum
CREATE TYPE "DraftSource" AS ENUM ('TEMPLATE', 'RULE', 'LLM', 'MANUAL');

-- CreateEnum
CREATE TYPE "DraftStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'AUTO_SENT', 'REJECTED', 'FAILED', 'EXPIRED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "HoldReason" AS ENUM ('POLICY_NO_AUTOSEND', 'POLICY_NEEDS_APPROVAL', 'LOW_CONFIDENCE', 'MODEL_FLAGGED');

-- CreateTable
CREATE TABLE "ReplyDraft" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "finalText" TEXT,
    "source" "DraftSource" NOT NULL,
    "ruleId" TEXT,
    "intent" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "status" "DraftStatus" NOT NULL DEFAULT 'PENDING',
    "holdReason" "HoldReason",
    "rejectReason" TEXT,
    "sentMessageId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReplyDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReplyDraft_messageId_key" ON "ReplyDraft"("messageId");

-- CreateIndex
CREATE INDEX "ReplyDraft_status_createdAt_idx" ON "ReplyDraft"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ReplyDraft_threadId_status_idx" ON "ReplyDraft"("threadId", "status");

-- AddForeignKey
ALTER TABLE "ReplyDraft" ADD CONSTRAINT "ReplyDraft_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplyDraft" ADD CONSTRAINT "ReplyDraft_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "Thread"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Backfill: one draft per inbound message that already has a suggested reply.
-- A draft counts as SENT when the business replied later in the same thread. Everything else
-- becomes EXPIRED rather than PENDING, so nothing old appears in the inbox to be sent by mistake.
-- The source wasn't recorded before this migration, so backfilled drafts say LLM.
INSERT INTO "ReplyDraft" (
    "id", "messageId", "threadId", "text", "source", "intent", "confidence",
    "status", "sentMessageId", "decidedAt", "createdAt", "updatedAt"
)
SELECT
    'bf_' || m."id",
    m."id",
    m."threadId",
    m."suggestedReply",
    'LLM'::"DraftSource",
    COALESCE(m."intent", 'unknown'),
    COALESCE(m."confidence", 0),
    CASE WHEN reply."id" IS NOT NULL THEN 'SENT'::"DraftStatus" ELSE 'EXPIRED'::"DraftStatus" END,
    reply."id",
    reply."receivedAt",
    m."receivedAt",
    CURRENT_TIMESTAMP
FROM "Message" m
LEFT JOIN LATERAL (
    SELECT o."id", o."receivedAt"
    FROM "Message" o
    WHERE o."threadId" = m."threadId"
      AND o."direction" = 'OUT'
      AND o."receivedAt" > m."receivedAt"
    ORDER BY o."receivedAt" ASC
    LIMIT 1
) reply ON TRUE
WHERE m."direction" = 'IN'
  AND m."suggestedReply" IS NOT NULL;
