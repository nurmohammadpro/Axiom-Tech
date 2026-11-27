-- Baki (due/credit sales) + legacy receivables. Ported from the playstore reference.
ALTER TABLE "sales" ADD COLUMN "due_amount" integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "manual_receivables" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "customer_id" uuid REFERENCES "customers"("id"),
  "customer_name" text NOT NULL,
  "customer_phone" text,
  "amount" integer NOT NULL,
  "paid_amount" integer NOT NULL DEFAULT 0,
  "note" text,
  "incurred_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "manual_receivable_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "receivable_id" uuid NOT NULL REFERENCES "manual_receivables"("id") ON DELETE CASCADE,
  "method" text NOT NULL,
  "amount" integer NOT NULL,
  "reference" text,
  "received_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
