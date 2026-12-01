-- A business's own Meta app for webhooks. All columns are nullable, so existing rows are unaffected.
ALTER TABLE "whatsapp_accounts" ADD COLUMN "webhookAppId" TEXT;
ALTER TABLE "whatsapp_accounts" ADD COLUMN "webhookAppSecret" TEXT;
ALTER TABLE "whatsapp_accounts" ADD COLUMN "webhookAppSecretIv" TEXT;
ALTER TABLE "whatsapp_accounts" ADD COLUMN "webhookAppSecretTag" TEXT;

CREATE INDEX "whatsapp_accounts_webhookAppId_idx" ON "whatsapp_accounts"("webhookAppId");
