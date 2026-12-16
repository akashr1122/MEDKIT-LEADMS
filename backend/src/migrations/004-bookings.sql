ALTER TABLE leads ADD COLUMN "firstCalledAt" timestamptz, ADD COLUMN "bookedAt" timestamptz;
ALTER TABLE demos ADD COLUMN "bookingData" jsonb;
CREATE TABLE webhook_receipts (signature text PRIMARY KEY, received timestamptz DEFAULT now());
CREATE TABLE sheet_rows (key text PRIMARY KEY,"leadId" integer NOT NULL REFERENCES leads ON DELETE CASCADE);
