-- «خلفية الباركود»: an optional host-uploaded backdrop for the guest's door pass.
ALTER TABLE "Event" ADD COLUMN "qrBackgroundData" BYTEA,
ADD COLUMN "qrBackgroundMime" TEXT,
ADD COLUMN "qrBackgroundVersion" INTEGER NOT NULL DEFAULT 0;
