-- How a visitor reaches the operator: WhatsApp, Instagram, email.
--
-- Additive and empty on purpose. No defaults and no data: every deployment runs
-- this migration, and the values belong to one operator. Each live box sets its
-- own through Admin → Branding.
ALTER TABLE "PlatformSettings" ADD COLUMN "contactWhatsapp" TEXT;
ALTER TABLE "PlatformSettings" ADD COLUMN "contactInstagram" TEXT;
ALTER TABLE "PlatformSettings" ADD COLUMN "contactEmail" TEXT;
