CREATE TABLE "string_job_products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"string_job_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"description_snapshot" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"total_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "string_job_products" ADD CONSTRAINT "string_job_products_string_job_id_string_jobs_id_fk" FOREIGN KEY ("string_job_id") REFERENCES "public"."string_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "string_job_products" ADD CONSTRAINT "string_job_products_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "string_job_products" ENABLE ROW LEVEL SECURITY;