-- CreateEnum
CREATE TYPE "RuleMatchMode" AS ENUM ('ANY', 'ALL');

-- AlterEnum
ALTER TYPE "HoldReason" ADD VALUE 'RULE_NEEDS_APPROVAL';

-- CreateTable
CREATE TABLE "ReplyRule" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keywords" TEXT[],
    "matchMode" "RuleMatchMode" NOT NULL DEFAULT 'ANY',
    "intent" TEXT NOT NULL,
    "replyTemplate" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.9,
    "priority" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "segments" "ContactSegment"[],
    "requireApproval" BOOLEAN NOT NULL DEFAULT false,
    "timesMatched" INTEGER NOT NULL DEFAULT 0,
    "lastMatchedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReplyRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReplyRule_priority_idx" ON "ReplyRule"("priority");

-- CreateIndex
CREATE INDEX "ReplyDraft_ruleId_idx" ON "ReplyDraft"("ruleId");

-- AddForeignKey
ALTER TABLE "ReplyDraft" ADD CONSTRAINT "ReplyDraft_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "ReplyRule"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Seed the four rules that used to be hard-coded in services/rules.ts, so replies don't change
-- on deploy. Same keywords, replies and confidence; order = the old if/else order.
INSERT INTO "ReplyRule" ("id", "name", "keywords", "matchMode", "intent", "replyTemplate", "confidence", "priority", "segments", "updatedAt") VALUES
  ('rule_pricing', 'Pricing', ARRAY['price', 'how much', 'cost'], 'ANY', 'pricing',
   'Thanks for reaching out. Our pricing depends on your needs. Share what you''re looking for and I''ll send the best option.',
   0.95, 1, ARRAY[]::"ContactSegment"[], CURRENT_TIMESTAMP),
  ('rule_refund', 'Refunds and returns', ARRAY['refund', 'return', 'chargeback'], 'ANY', 'refund',
   'I can help with refund support. Please share your order number and the issue, and we''ll review it right away.',
   0.9, 2, ARRAY[]::"ContactSegment"[], CURRENT_TIMESTAMP),
  ('rule_shipping', 'Shipping', ARRAY['shipping', 'delivery', 'tracking'], 'ANY', 'shipping',
   'Happy to help with shipping updates. Send your order number and I''ll check status and ETA for you.',
   0.9, 3, ARRAY[]::"ContactSegment"[], CURRENT_TIMESTAMP),
  ('rule_order', 'Order support', ARRAY['order', 'purchase', 'invoice'], 'ANY', 'order_support',
   'I can help with your order. Please share your order number and a short description of the issue.',
   0.88, 4, ARRAY[]::"ContactSegment"[], CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
