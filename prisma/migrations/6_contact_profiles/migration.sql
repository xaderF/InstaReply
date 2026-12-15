-- Instagram profile details, looked up when someone first messages.
ALTER TABLE "Contact" ADD COLUMN "username" TEXT;
ALTER TABLE "Contact" ADD COLUMN "name" TEXT;
ALTER TABLE "Contact" ADD COLUMN "profilePicUrl" TEXT;
ALTER TABLE "Contact" ADD COLUMN "profileFetchedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Contact_username_idx" ON "Contact"("username");
