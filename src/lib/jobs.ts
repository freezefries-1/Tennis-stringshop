import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { customerRackets, customers, sales, products, stringJobInventoryAllocations, stringJobProducts, stringJobs, stringJobServices, stringJobStrings } from "@/db/schema";
import { getRacket, type RacketWithSpecs } from "./rackets";
import { racketLabel } from "./racket-label";
import { allocateForRole, InsufficientStockError, previewStock, reverseAllocationsForRole, type StockUnit } from "./string-inventory";
import { hasProductBatches, InsufficientStockError as ProductInsufficientStockError, previewProductStock } from "./products";
import { isForeignKeyViolation } from "./db-errors";
import { createJobSale, getSale, resyncJobSale, updateSaleDate, SaleLockedError, type SaleDetail, type SalePaymentStatus } from "./sales";
import { getSalesSplit } from "./financials";
import { withSGDate } from "./format";
import type { StockShortageView } from "./job-form-types";

export type StringJob = typeof stringJobs.$inferSelect;
export type StringJobString = typeof stringJobStrings.$inferSelect;
export type StringJobService = typeof stringJobServices.$inferSelect;
export type StringJobProduct = typeof stringJobProducts.$inferSelect;
export type StringJobAllocation = typeof stringJobInventoryAllocations.$inferSelect;
export type JobStatus = StringJob["status"];
export type JobPaymentStatus = StringJob["paymentStatus"];
export type SetupType = StringJob["setupType"];
export type PreStretchType = StringJob["preStretchType"];

export interface StringSetupInput {
  role: "main" | "cross";
  customerSupplied: boolean;
  /** SportCraft Stock only — set via the string product picker, never for
   * customer-supplied strings (brief §15/§17). */
  stringProductId?: string | null;
  brand: string;
  stringName: string;
  gauge?: string | null;
  colour?: string | null;
  tension: string;
  tensionUnit: "kg" | "lb";
  /** Actual string used — drives FIFO deduction for SportCraft Stock lines,
   * optional/informational for customer-supplied ones (brief §11/§12). */
  quantityUsed?: string | null;
  usageUnit?: StockUnit | null;
}

export type StockShortage = StockShortageView;

export interface JobProductInput {
  productId: string;
  quantity: number;
  unitPriceCents: number;
}

export interface ServiceInput {
  serviceName: string;
  quantity: string;
  unitPriceCents: number;
  notes?: string | null;
}

export interface JobInput {
  customerId: string;
  customerRacketId: string;
  setupType: SetupType;
  receivedOn: string;
  dueOn?: string | null;
  numberOfKnots?: number | null;
  preStretchType: PreStretchType;
  preStretchPct?: string | null;
  paymentStatus: JobPaymentStatus;
  paymentMethod?: StringJob["paymentMethod"];
  discountCents: number;
  generalNotes?: string | null;
  stringingNotes?: string | null;
  machineId?: string | null;
  strings: StringSetupInput[];
  services: ServiceInput[];
  products: JobProductInput[];
}

function serviceTotal(s: ServiceInput): number {
  const qty = Number(s.quantity) || 1;
  return Math.round(s.unitPriceCents * qty);
}

function computeFinalPriceCents(services: ServiceInput[], productLines: { quantity: number; unitPriceCents: number }[], discountCents: number): number {
  const subtotal = services.reduce((sum, s) => sum + serviceTotal(s), 0) + productLines.reduce((sum, p) => sum + p.unitPriceCents * p.quantity, 0);
  return Math.max(0, subtotal - discountCents);
}

function stringValues(jobId: string, strings: StringSetupInput[]) {
  return strings.map((s) => ({
    stringJobId: jobId,
    role: s.role,
    // Customer-supplied lines never carry a product link, no matter what
    // was passed in — this is the one place that invariant is enforced at
    // write time (brief §15: "must never reduce SportCraft inventory").
    stringProductId: s.customerSupplied ? null : s.stringProductId || null,
    customerSupplied: s.customerSupplied,
    brandSnapshot: s.brand.trim(),
    stringNameSnapshot: s.stringName.trim(),
    gaugeSnapshot: s.gauge?.trim() || null,
    colourSnapshot: s.colour?.trim() || null,
    tension: s.tension,
    tensionUnit: s.tensionUnit,
    quantityUsed: s.quantityUsed?.trim() || null,
    usageUnit: s.quantityUsed?.trim() ? s.usageUnit ?? "m" : null,
  }));
}

function serviceValues(jobId: string, services: ServiceInput[]) {
  return services.map((s) => ({
    stringJobId: jobId,
    serviceName: s.serviceName.trim(),
    quantity: s.quantity,
    unitPriceCents: s.unitPriceCents,
    totalCents: serviceTotal(s),
    notes: s.notes?.trim() || null,
  }));
}

async function insertJobProducts(tx: Tx, jobId: string, lines: JobProductInput[]): Promise<void> {
  if (!lines.length) return;
  const rows = await tx.select().from(products).where(inArray(products.id, lines.map((l) => l.productId)));
  await tx.insert(stringJobProducts).values(
    lines.map((l) => {
      const product = rows.find((r) => r.id === l.productId);
      if (!product) throw new Error("Product not found");
      return {
        stringJobId: jobId,
        productId: l.productId,
        descriptionSnapshot: [product.brand, product.name, product.variant].filter(Boolean).join(" "),
        quantity: l.quantity,
        unitPriceCents: l.unitPriceCents,
        totalCents: l.unitPriceCents * l.quantity,
      };
    }),
  );
}

/** Tracked products on this job there isn't enough of. The same product can
 * sit on two lines, so quantities are added up before checking. */
async function productShortages(jobId: string): Promise<StockShortage[]> {
  const lines = await db
    .select({ productId: stringJobProducts.productId, label: stringJobProducts.descriptionSnapshot, quantity: stringJobProducts.quantity })
    .from(stringJobProducts)
    .innerJoin(products, eq(products.id, stringJobProducts.productId))
    .where(and(eq(stringJobProducts.stringJobId, jobId), eq(products.trackInventory, true)));
  const needed = new Map<string, { label: string; quantity: number }>();
  for (const l of lines) needed.set(l.productId, { label: l.label, quantity: (needed.get(l.productId)?.quantity ?? 0) + l.quantity });

  const shortages: StockShortage[] = [];
  for (const [productId, { label, quantity }] of needed) {
    const { sufficient, available } = await previewProductStock(productId, quantity);
    if (sufficient) continue;
    shortages.push({ productLabel: label, neededM: String(quantity), availableM: String(available), unit: "unit", neverReceived: !(await hasProductBatches(productId)) });
  }
  return shortages;
}

// -- create / update / status / delete --------------------------------------

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** One independent job per racket, all sharing the same setup. All or
 * nothing: a job must never be left behind without its strings/services,
 * nor the first racket saved when the second one fails. */
export async function createJobs(input: JobInput, racketIds: string[]): Promise<StringJob[]> {
  return db.transaction(async (tx) => {
    const jobs: StringJob[] = [];
    for (const [i, customerRacketId] of racketIds.entries()) {
      // Products are one purchase, not part of the string setup — only the
      // first racket's job carries them, or the customer is charged twice.
      jobs.push(await createJob(tx, { ...input, customerRacketId, products: i === 0 ? input.products : [] }));
    }
    return jobs;
  });
}

async function createJob(tx: Tx, input: JobInput): Promise<StringJob> {
  const [customer] = await tx.select().from(customers).where(eq(customers.id, input.customerId)).limit(1);
  const racketResult = await getRacket(input.customerRacketId);
  if (!customer || !racketResult) throw new Error("Customer or racket not found");

  const finalPriceCents = computeFinalPriceCents(input.services, input.products, input.discountCents);
  const r = racketResult.racket;

  const [job] = await tx
    .insert(stringJobs)
    .values({
      customerId: input.customerId,
      customerRacketId: input.customerRacketId,
      setupType: input.setupType,
      receivedOn: input.receivedOn,
      dueOn: input.dueOn || null,
      numberOfKnots: input.numberOfKnots ?? null,
      preStretchType: input.preStretchType,
      preStretchPct: input.preStretchType === "machine" ? input.preStretchPct || null : null,
      paymentStatus: input.paymentStatus,
      paymentMethod: input.paymentMethod || null,
      discountCents: input.discountCents,
      finalPriceCents,
      generalNotes: input.generalNotes?.trim() || null,
      stringingNotes: input.stringingNotes?.trim() || null,
      machineId: input.machineId || null,
      racketLabel: racketLabel({
        brand: r.effectiveBrand,
        series: r.effectiveSeries,
        model: r.effectiveModel,
        generationYear: r.effectiveGenerationYear,
        generationName: r.effectiveGenerationName,
      }),
      customerName: customer.name,
    })
    .returning();

  await tx.insert(stringJobStrings).values(stringValues(job.id, input.strings));
  if (input.services.length) {
    await tx.insert(stringJobServices).values(serviceValues(job.id, input.services));
  }
  await insertJobProducts(tx, job.id, input.products);

  return job;
}

function shortageFromLine(line: StringSetupInput, available: number): StockShortage {
  const qty = Number(line.quantityUsed) || 0;
  return { role: line.role, productLabel: `${line.brand} ${line.stringName}`.trim(), neededM: qty.toFixed(2), availableM: available.toFixed(2), unit: line.usageUnit ?? "m" };
}

/** A SportCraft-stock line that actually needs inventory deducted — a
 * customer-supplied line, an unlinked/manual line, or a zero/blank usage
 * never reaches FIFO allocation at all (brief §15). */
function needsAllocation(line: StringSetupInput): line is StringSetupInput & { stringProductId: string; quantityUsed: string } {
  return !line.customerSupplied && !!line.stringProductId && !!line.quantityUsed && Number(line.quantityUsed) > 0;
}

export type UpdateJobResult =
  | { ok: true; job: StringJob }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "insufficient_stock"; shortages: StockShortage[] }
  | { ok: false; reason: "sale_locked"; saleCode: string };

/** Full replace of strings/services on edit — simpler than diffing two or
 * three rows, and Phase 4's brief calls editing "relatively straightforward"
 * for now. Never touches status/completedAt/collectedAt (see
 * changeJobStatus) or the customer/racket snapshot fields — the edit form
 * doesn't let you reassign a job to a different customer or racket.
 *
 * Phase 5: if this job's inventory has already been processed
 * (inventoryProcessedAt set) and a role's string/quantity actually changed,
 * that role's existing FIFO allocation is reversed and a corrected one is
 * made for the new quantity (brief §25) — "reverse, recalculate, re-
 * allocate", never a silent overwrite of the deducted amount. Roles whose
 * inventory-relevant fields are unchanged (or that were never allocated in
 * the first place) are left untouched — editing a job's notes/dates/knots
 * never touches inventory.
 *
 * opts.allowPaidSaleEdit is the explicit "Save anyway" override for a
 * string correction on a job whose linked Sale already has a payment —
 * see resyncJobSale's own comment in sales.ts for why bypassing that lock
 * on confirmation is safe (paymentStatus always gets recalculated against
 * the corrected total) and why it exists: fixing a genuine stringing
 * mistake shouldn't require refunding the whole Sale and starting a new
 * job just because a payment was already recorded. */
export async function updateJob(id: string, input: JobInput, opts?: { allowStockOverride?: boolean; allowPaidSaleEdit?: boolean }): Promise<UpdateJobResult> {
  const [existingJob] = await db.select().from(stringJobs).where(eq(stringJobs.id, id)).limit(1);
  if (!existingJob) return { ok: false, reason: "not_found" };

  const existingLines = existingJob.inventoryProcessedAt ? await db.select().from(stringJobStrings).where(eq(stringJobStrings.stringJobId, id)) : [];

  const changedRoles = existingJob.inventoryProcessedAt
    ? input.strings.filter((newLine) => {
        const old = existingLines.find((l) => l.role === newLine.role);
        if (!old) return false; // nothing to reverse — always exactly main+cross
        return (
          old.customerSupplied !== newLine.customerSupplied ||
          // `|| null`, not `?? null` — a full-bed job's cross role always
          // submits stringProductId as "" (see toInput's crossSource in
          // actions.ts), which must compare equal to the DB's stored NULL,
          // not as a false-positive "changed" role on every single edit.
          (old.stringProductId || null) !== (newLine.stringProductId || null) ||
          Number(old.quantityUsed ?? 0) !== (Number(newLine.quantityUsed) || 0)
        );
      })
    : [];

  if (!opts?.allowStockOverride) {
    const shortages: StockShortage[] = [];
    for (const line of changedRoles) {
      if (!needsAllocation(line)) continue;
      const { sufficient, available } = await previewStock(line.stringProductId, Number(line.quantityUsed));
      if (!sufficient) shortages.push(shortageFromLine(line, available));
    }
    if (shortages.length) return { ok: false, reason: "insufficient_stock", shortages };
  }

  // Once a Sale exists its own product lines are the truth (stock is already
  // deducted against them), so this job's product rows are frozen and
  // whatever the form sent is ignored.
  const productLines = existingJob.saleId ? await db.select().from(stringJobProducts).where(eq(stringJobProducts.stringJobId, id)) : input.products;
  const finalPriceCents = computeFinalPriceCents(input.services, productLines, input.discountCents);

  // A linked Sale only needs (and — once it has a payment — only ALLOWS)
  // resyncing when the pricing actually changed. Without this check, every
  // edit to a paid job — even something as harmless as its due date or
  // notes — hit resyncJobSale's SaleLockedError and rolled back the WHOLE
  // update, blocking fields that have nothing to do with money.
  const comparableServices = (list: { serviceName: string; quantity: string; unitPriceCents: number; totalCents: number; notes: string | null }[]) =>
    JSON.stringify(list.map((s) => ({ serviceName: s.serviceName, quantity: s.quantity, unitPriceCents: s.unitPriceCents, totalCents: s.totalCents, notes: s.notes ?? null })));
  const existingServicesRows = existingJob.saleId ? await db.select().from(stringJobServices).where(eq(stringJobServices.stringJobId, id)) : [];
  const pricingChanged = existingJob.saleId
    ? existingJob.discountCents !== input.discountCents ||
      changedRoles.length > 0 ||
      comparableServices(existingServicesRows) !== comparableServices(serviceValues(id, input.services))
    : false;

  try {
    const job = await db.transaction(async (tx) => {
      for (const line of changedRoles) {
        await reverseAllocationsForRole(tx, id, line.role, "String usage edited");
      }

      const [row] = await tx
        .update(stringJobs)
        .set({
          setupType: input.setupType,
          receivedOn: input.receivedOn,
          dueOn: input.dueOn || null,
          numberOfKnots: input.numberOfKnots ?? null,
          preStretchType: input.preStretchType,
          preStretchPct: input.preStretchType === "machine" ? input.preStretchPct || null : null,
          // Once a Sale exists, IT is the payment source of truth (see
          // resolveJobPaymentStatus) — these two columns are frozen from
          // that point on and must stay that way, not just be ignored by
          // display. Without this guard the edit form's now-vestigial
          // Payment status tabs (job-form.tsx hides them once a Sale is
          // linked, but the hidden inputs still submit whatever value was
          // last loaded) could silently drift the raw column even though
          // nothing ever reads it back — confusing for anyone inspecting
          // the row directly, and exactly the class of bug that made a job
          // "look" editable here when the real control is the linked Sale.
          paymentStatus: existingJob.saleId ? existingJob.paymentStatus : input.paymentStatus,
          paymentMethod: existingJob.saleId ? existingJob.paymentMethod : input.paymentMethod || null,
          discountCents: input.discountCents,
          finalPriceCents,
          generalNotes: input.generalNotes?.trim() || null,
          stringingNotes: input.stringingNotes?.trim() || null,
          machineId: input.machineId || null,
          updatedAt: new Date(),
        })
        .where(eq(stringJobs.id, id))
        .returning();

      await tx.delete(stringJobStrings).where(eq(stringJobStrings.stringJobId, id));
      await tx.insert(stringJobStrings).values(stringValues(id, input.strings));

      await tx.delete(stringJobServices).where(eq(stringJobServices.stringJobId, id));
      if (input.services.length) {
        await tx.insert(stringJobServices).values(serviceValues(id, input.services));
      }
      if (!existingJob.saleId) {
        await tx.delete(stringJobProducts).where(eq(stringJobProducts.stringJobId, id));
        await insertJobProducts(tx, id, input.products);
      }

      for (const line of changedRoles) {
        if (!needsAllocation(line)) continue;
        await allocateForRole({
          tx,
          stringJobId: id,
          role: line.role,
          stringProductId: line.stringProductId,
          quantityNeeded: Number(line.quantityUsed),
          unit: line.usageUnit ?? "m",
          allowOverride: !!opts?.allowStockOverride,
        });
      }

      // Phase 6 — a job that already has a linked Sale gets it resynced to
      // the just-saved services/discount and the CURRENT string COGS (read
      // fresh from string_job_inventory_allocations, which the reversals/
      // reallocations above have already brought up to date either way) in
      // the SAME transaction as the job edit itself: either both land or
      // neither does. Only attempted when pricing actually changed — a job
      // edit that only touches its own fields (due date, notes, machine,
      // ...) never even calls into the Sale, so it can't be blocked by
      // resyncJobSale's "already paid" guard for a change that was never
      // going to touch money in the first place.
      if (row.saleId && pricingChanged) {
        const currentAllocations = await tx.select().from(stringJobInventoryAllocations).where(and(eq(stringJobInventoryAllocations.stringJobId, id), isNull(stringJobInventoryAllocations.reversedAt)));
        const stringCogsCents = currentAllocations.reduce((sum, a) => sum + a.cogsAmountCents, 0);
        await resyncJobSale(tx, row.saleId, serviceValues(id, input.services), input.discountCents, stringCogsCents, { allowLocked: opts?.allowPaidSaleEdit });
      }

      return row;
    });

    return { ok: true, job };
  } catch (err) {
    if (err instanceof SaleLockedError) return { ok: false, reason: "sale_locked", saleCode: err.saleCode };
    throw err;
  }
}

export type ChangeJobStatusResult = { ok: true; job: StringJob } | { ok: false; reason: "not_found" } | { ok: false; reason: "insufficient_stock"; shortages: StockShortage[] };

/** completedAt/collectedAt are set once, the moment a job first reaches that
 * status — never overwritten by a later edit or a second status change, so
 * "when was this actually finished" stays a true historical fact.
 *
 * Going straight to "collected" counts as completing too: a job can't be
 * collected without having been finished, so it gets the same completedAt,
 * stock deduction and linked Sale instead of silently skipping all three.
 *
 * Phase 5: the first time a job reaches "completed", each SportCraft-stock
 * string line is FIFO-allocated and deducted (brief §13/§14) —
 * inventoryProcessedAt guards this to exactly once, ever, no matter how
 * many times status changes afterwards or how many times this is called
 * concurrently (see the row lock below). Leaving the completed/collected
 * pair for any other status (cancelled, or a correction moving back to an
 * earlier status) reverses whatever was allocated (brief §24), clearing
 * inventoryProcessedAt so a later re-completion allocates fresh. */
export async function changeJobStatus(id: string, status: JobStatus, opts?: { allowStockOverride?: boolean }): Promise<ChangeJobStatusResult> {
  const [existing] = await db.select().from(stringJobs).where(eq(stringJobs.id, id)).limit(1);
  if (!existing) return { ok: false, reason: "not_found" };

  const stockConsumingStatus = status === "completed" || status === "collected";

  if (stockConsumingStatus && existing.inventoryProcessedAt == null) {
    const lines = opts?.allowStockOverride ? [] : await db.select().from(stringJobStrings).where(eq(stringJobStrings.stringJobId, id));
    const shortages: StockShortage[] = [];
    // Products only go out with the Sale, which is created once, ever.
    if (existing.saleId == null) shortages.push(...(await productShortages(id)).filter((s) => !opts?.allowStockOverride || s.neverReceived));
    for (const line of lines) {
      if (line.customerSupplied || !line.stringProductId || !line.quantityUsed || Number(line.quantityUsed) <= 0) continue;
      const { sufficient, available } = await previewStock(line.stringProductId, Number(line.quantityUsed));
      if (!sufficient) shortages.push({ role: line.role, productLabel: `${line.brandSnapshot} ${line.stringNameSnapshot}`, neededM: Number(line.quantityUsed).toFixed(2), availableM: available.toFixed(2), unit: line.usageUnit ?? "m" });
    }
    if (shortages.length) return { ok: false, reason: "insufficient_stock", shortages };
  }

  try {
    const job = await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(stringJobs).where(eq(stringJobs.id, id)).for("update");
      if (!locked) return null;

      const patch: { status: JobStatus; updatedAt: Date; completedAt?: Date; collectedAt?: Date; inventoryProcessedAt?: Date | null; saleId?: string } = { status, updatedAt: new Date() };
      if (stockConsumingStatus && !locked.completedAt) patch.completedAt = new Date();
      if (status === "collected" && !locked.collectedAt) patch.collectedAt = new Date();

      if (stockConsumingStatus && locked.inventoryProcessedAt == null) {
        const lines = await tx.select().from(stringJobStrings).where(eq(stringJobStrings.stringJobId, id));
        let stringCogsCents = 0;
        for (const line of lines) {
          if (line.customerSupplied || !line.stringProductId || !line.quantityUsed || Number(line.quantityUsed) <= 0) continue;
          const result = await allocateForRole({
            tx,
            stringJobId: id,
            role: line.role,
            stringProductId: line.stringProductId,
            quantityNeeded: Number(line.quantityUsed),
            unit: line.usageUnit ?? "m",
            allowOverride: !!opts?.allowStockOverride,
          });
          stringCogsCents += result.cogsCents;
        }
        patch.inventoryProcessedAt = new Date();

        // Phase 6 — the ONE linked Sale a String Job can ever create (brief
        // §25/§27), guarded by the same inventoryProcessedAt idempotency
        // lock as the inventory deduction above, PLUS locked.saleId itself:
        // a job that was completed once (creating its Sale), reverted, and
        // is now being re-completed has inventoryProcessedAt back to null
        // (cleared on the revert below) but keeps its original saleId
        // forever — this condition is what stops that re-completion from
        // trying to create a second Sale and hitting sales.stringJobId's
        // UNIQUE constraint.
        if (locked.saleId == null) {
          const services = await tx.select().from(stringJobServices).where(eq(stringJobServices.stringJobId, id));
          const productLines = await tx.select().from(stringJobProducts).where(eq(stringJobProducts.stringJobId, id));
          const sale = await createJobSale(tx, {
            stringJobId: id,
            customerId: locked.customerId,
            services: services.map((s) => ({ serviceName: s.serviceName, quantity: s.quantity, unitPriceCents: s.unitPriceCents, totalCents: s.totalCents })),
            products: productLines,
            allowStockOverride: !!opts?.allowStockOverride,
            discountCents: locked.discountCents,
            stringCogsCents,
            carryOverPaidMethod: locked.paymentStatus === "paid" ? locked.paymentMethod : undefined,
          });
          patch.saleId = sale.id;
        }
      } else if (!stockConsumingStatus && locked.inventoryProcessedAt != null) {
        await reverseAllocationsForRole(tx, id, "main", `Job status changed to ${status}`);
        await reverseAllocationsForRole(tx, id, "cross", `Job status changed to ${status}`);
        patch.inventoryProcessedAt = null;
      }

      const [row] = await tx.update(stringJobs).set(patch).where(eq(stringJobs.id, id)).returning();
      return row;
    });
    if (!job) return { ok: false, reason: "not_found" };
    return { ok: true, job };
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      return { ok: false, reason: "insufficient_stock", shortages: [{ role: "main", productLabel: "This string", neededM: err.needed.toFixed(2), availableM: err.available.toFixed(2), unit: "m" }] };
    }
    if (err instanceof ProductInsufficientStockError) {
      return { ok: false, reason: "insufficient_stock", shortages: [{ productLabel: "A product on this job", neededM: String(err.needed), availableM: String(err.available), unit: "unit" }] };
    }
    throw err;
  }
}

/** Corrects completedAt's calendar day only — see updateSaleDate's own
 * comment in sales.ts for why withSGDate (not plain Date methods) and why
 * only the date, not the time-of-day, moves. This exists specifically for
 * backfilling historical jobs entered late: changeJobStatus stamps
 * completedAt with the moment the status change is CLICKED, so a job
 * actually finished weeks ago but only recorded today gets today's date —
 * counting it toward this month's "completed" stats and (via the linked
 * Sale) this month's revenue instead of the month it actually happened in.
 *
 * A job-linked Sale is the same real-world event as the job's own
 * completion, so this also pushes the same date onto the linked Sale —
 * guarded by `skipSaleSync` so updateSaleDate's own call back into here
 * doesn't bounce forever between the two. */
export async function updateJobCompletedDate(jobId: string, newDate: string, opts?: { skipSaleSync?: boolean }): Promise<StringJob> {
  const [job] = await db.select().from(stringJobs).where(eq(stringJobs.id, jobId)).limit(1);
  if (!job) throw new Error("Job not found");
  if (!job.completedAt) throw new Error("Job has not been completed yet");
  const completedAt = withSGDate(newDate, job.completedAt);
  const [updated] = await db.update(stringJobs).set({ completedAt, updatedAt: new Date() }).where(eq(stringJobs.id, jobId)).returning();
  if (!opts?.skipSaleSync && updated.saleId) await updateSaleDate(updated.saleId, newDate, { skipJobSync: true });
  return updated;
}

/** Corrects collectedAt's calendar day only — same backfill rationale and
 * withSGDate handling as updateJobCompletedDate above, but with no sale to
 * sync: nothing reads collectedAt for revenue/period reporting (it only
 * drives this job's own "Collected" display and status history), unlike
 * completedAt via the linked Sale's occurredAt. */
export async function updateJobCollectedDate(jobId: string, newDate: string): Promise<StringJob> {
  const [job] = await db.select().from(stringJobs).where(eq(stringJobs.id, jobId)).limit(1);
  if (!job) throw new Error("Job not found");
  if (!job.collectedAt) throw new Error("Job has not been collected yet");
  const collectedAt = withSGDate(newDate, job.collectedAt);
  const [updated] = await db.update(stringJobs).set({ collectedAt, updatedAt: new Date() }).where(eq(stringJobs.id, jobId)).returning();
  return updated;
}

/** Phase 4's direct payment-status setter — refuses to write once the job
 * has a linked Sale (Phase 6), since that Sale is the financial source of
 * truth from that point on (brief §56) and this column is frozen at
 * whatever it read at completion time. recordSalePayment (src/lib/sales.ts)
 * is the equivalent action for a job with a linked Sale — the job detail
 * page picks between the two based on whether linkedSale is set. */
export async function changePaymentStatus(id: string, paymentStatus: JobPaymentStatus): Promise<StringJob | null> {
  const [row] = await db.update(stringJobs).set({ paymentStatus, updatedAt: new Date() }).where(and(eq(stringJobs.id, id), isNull(stringJobs.saleId))).returning();
  return row ?? null;
}

/** Which machine strung this job — settable any time, independent of
 * status (the stringer may only know this once work actually starts, or
 * may want to correct it later). null clears it back to "not recorded". */
export async function setJobMachine(id: string, machineId: string | null): Promise<StringJob | null> {
  const [row] = await db.update(stringJobs).set({ machineId, updatedAt: new Date() }).where(eq(stringJobs.id, id)).returning();
  return row ?? null;
}

/** True, permanent deletion (mistaken entries only — prefer changeJobStatus
 * to "cancelled" for a real job that didn't go ahead, per the brief). Its
 * own strings/services rows cascade automatically; a future Sale line
 * referencing this job (Phase 6) blocks it instead, same guard pattern as
 * deleteRacket/deleteModel. */
export async function deleteJob(id: string): Promise<"deleted" | "in_use"> {
  try {
    await db.delete(stringJobs).where(eq(stringJobs.id, id));
    return "deleted";
  } catch (err) {
    if (isForeignKeyViolation(err)) return "in_use";
    throw err;
  }
}

// -- reads --------------------------------------------------------------

async function stringsByJobId(jobIds: string[]): Promise<Map<string, StringJobString[]>> {
  if (jobIds.length === 0) return new Map();
  const rows = await db.select().from(stringJobStrings).where(inArray(stringJobStrings.stringJobId, jobIds));
  const map = new Map<string, StringJobString[]>();
  for (const row of rows) {
    const arr = map.get(row.stringJobId) ?? [];
    arr.push(row);
    map.set(row.stringJobId, arr);
  }
  return map;
}

async function salePaymentStatusByJobId(jobs: { saleId: string | null }[]): Promise<Map<string, SalePaymentStatus>> {
  const saleIds = jobs.map((j) => j.saleId).filter((id): id is string => id != null);
  if (saleIds.length === 0) return new Map();
  const rows = await db.select({ id: sales.id, paymentStatus: sales.paymentStatus }).from(sales).where(inArray(sales.id, saleIds));
  return new Map(rows.map((r) => [r.id, r.paymentStatus]));
}

/** Once a job has a linked Sale, that Sale is the financial source of
 * truth for payment status (brief §56, same reasoning as
 * listReadyForCollection below) — the job's own paymentStatus column is
 * frozen from that point on (see changePaymentStatus's guard), so reading
 * it directly here would show whatever it was BEFORE completion forever,
 * even after a real payment is later recorded against the Sale. A Sale's
 * "refunded" status has no equivalent job-level state, so it maps to
 * "unpaid" — the customer doesn't have money owed to them reflected here. */
function resolveJobPaymentStatus(jobPaymentStatus: JobPaymentStatus, saleId: string | null, salePaymentMap: Map<string, SalePaymentStatus>): JobPaymentStatus {
  if (!saleId) return jobPaymentStatus;
  const salePaymentStatus = salePaymentMap.get(saleId);
  return salePaymentStatus === "paid" ? "paid" : salePaymentStatus === "partially_paid" ? "partially_paid" : "unpaid";
}

export interface JobListRow {
  id: string;
  code: string;
  customerId: string;
  customerName: string;
  customerCode: string;
  customerPhone: string;
  customerRacketId: string;
  racketCode: string;
  racketLabel: string;
  setupType: SetupType;
  mainString: string;
  crossString: string;
  mainTension: string | null;
  crossTension: string | null;
  tensionUnit: "kg" | "lb";
  status: JobStatus;
  receivedOn: string;
  dueOn: string | null;
  paymentStatus: JobPaymentStatus;
  finalPriceCents: number;
  createdAt: Date;
}

function stringDisplay(s: StringJobString | undefined): string {
  if (!s) return "—";
  return [s.brandSnapshot, s.stringNameSnapshot].filter(Boolean).join(" ");
}

/** With the gauge, for the Jobs list — two spools of the same string often
 * differ only by gauge, so the name alone doesn't say which one to reach for. */
function stringDisplayWithGauge(s: StringJobString | undefined): string {
  return s?.gaugeSnapshot ? `${stringDisplay(s)} ${s.gaugeSnapshot}mm` : stringDisplay(s);
}

/** Everything the Jobs list needs, fetched in full and searched/filtered/
 * sorted client-side — same pattern as CustomersView/CatalogueView, at the
 * scale a single-stringer business actually runs at. */
export async function listJobs(): Promise<JobListRow[]> {
  const rows = await db
    .select({ job: stringJobs, customerCode: customers.code, customerPhone: customers.phone, racketCode: customerRackets.code })
    .from(stringJobs)
    .innerJoin(customers, eq(customers.id, stringJobs.customerId))
    .innerJoin(customerRackets, eq(customerRackets.id, stringJobs.customerRacketId))
    .orderBy(desc(stringJobs.receivedOn), desc(stringJobs.createdAt));
  if (rows.length === 0) return [];

  const stringsMap = await stringsByJobId(rows.map((r) => r.job.id));
  const salePaymentMap = await salePaymentStatusByJobId(rows.map((r) => r.job));

  return rows.map((r) => {
    const strings = stringsMap.get(r.job.id) ?? [];
    const main = strings.find((s) => s.role === "main");
    const cross = strings.find((s) => s.role === "cross");
    return {
      id: r.job.id,
      code: r.job.code,
      customerId: r.job.customerId,
      customerName: r.job.customerName,
      customerCode: r.customerCode,
      customerPhone: r.customerPhone,
      customerRacketId: r.job.customerRacketId,
      racketCode: r.racketCode,
      racketLabel: r.job.racketLabel,
      setupType: r.job.setupType,
      mainString: stringDisplayWithGauge(main),
      crossString: stringDisplayWithGauge(cross),
      mainTension: main?.tension ?? null,
      crossTension: cross?.tension ?? null,
      tensionUnit: main?.tensionUnit ?? cross?.tensionUnit ?? "lb",
      status: r.job.status,
      receivedOn: r.job.receivedOn,
      dueOn: r.job.dueOn,
      paymentStatus: resolveJobPaymentStatus(r.job.paymentStatus, r.job.saleId, salePaymentMap),
      finalPriceCents: r.job.finalPriceCents,
      createdAt: r.job.createdAt,
    };
  });
}

export interface JobStats {
  activeJobs: number;
  dueToday: number;
  readyForCollection: number;
  completedThisMonth: number;
  /** All-time stringing revenue, net of returns — NOT a sum of
   * stringJobs.finalPriceCents (that's just each job's quote/snapshot, and
   * this codebase never sums it as revenue anywhere, per sales.ts's own
   * file comment). Reuses getSalesSplit's "stringing" bucket
   * (sale_items.itemType = 'string_job_service') so this figure can never
   * drift from what /financials shows for the same all-time range — Sales
   * stays the single source of truth for revenue. */
  totalRevenueCents: number;
}

export async function getJobStats(): Promise<JobStats> {
  const [[active], [dueToday], [ready], [completed], salesSplit] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(stringJobs).where(inArray(stringJobs.status, ["received", "waiting", "in_progress"])),
    db.select({ count: sql<number>`count(*)::int` }).from(stringJobs).where(sql`${stringJobs.dueOn} = current_date and ${stringJobs.status} not in ('collected','cancelled')`),
    db.select({ count: sql<number>`count(*)::int` }).from(stringJobs).where(eq(stringJobs.status, "completed")),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(stringJobs)
      .where(sql`${stringJobs.completedAt} >= date_trunc('month', current_date) and ${stringJobs.completedAt} < date_trunc('month', current_date) + interval '1 month'`),
    getSalesSplit({}),
  ]);
  return {
    activeJobs: active?.count ?? 0,
    dueToday: dueToday?.count ?? 0,
    readyForCollection: ready?.count ?? 0,
    completedThisMonth: completed?.count ?? 0,
    totalRevenueCents: salesSplit.stringing.revenueCents,
  };
}

export interface JobDetail extends StringJob {
  customer: typeof customers.$inferSelect;
  racket: RacketWithSpecs;
  strings: StringJobString[];
  services: StringJobService[];
  products: StringJobProduct[];
  /** Active (un-reversed) FIFO allocations only — a reversed allocation no
   * longer contributes to this job's displayed COGS, but the row itself is
   * never deleted (still visible in the product's own movement history). */
  allocations: StringJobAllocation[];
  /** Sum of any service line named "String cost" (the suggested default —
   * see job-form-types.ts) — the closest thing to a "string revenue" figure
   * this free-text line-item model has. 0 if no such line exists. */
  stringRevenueCents: number;
  stringCogsCents: number;
  stringGrossProfitCents: number;
  /** Phase 6 — the job's one linked Sale (see createJobSale in
   * src/lib/sales.ts), null for a job never completed under Phase 6, or a
   * job completed before it (see the Phase 6 report's migration notes).
   * Once set, this is the financial source of truth for the job — its own
   * paymentStatus column below is frozen from that point on. */
  linkedSale: SaleDetail | null;
}

export async function getJob(id: string): Promise<JobDetail | null> {
  const [job] = await db.select().from(stringJobs).where(eq(stringJobs.id, id)).limit(1);
  if (!job) return null;
  const [[customer], racketResult, strings, services, jobProducts, allocations, linkedSale] = await Promise.all([
    db.select().from(customers).where(eq(customers.id, job.customerId)).limit(1),
    getRacket(job.customerRacketId),
    db.select().from(stringJobStrings).where(eq(stringJobStrings.stringJobId, id)),
    db.select().from(stringJobServices).where(eq(stringJobServices.stringJobId, id)),
    db.select().from(stringJobProducts).where(eq(stringJobProducts.stringJobId, id)),
    db.select().from(stringJobInventoryAllocations).where(and(eq(stringJobInventoryAllocations.stringJobId, id), isNull(stringJobInventoryAllocations.reversedAt))),
    job.saleId ? getSale(job.saleId) : Promise.resolve(null),
  ]);
  if (!customer || !racketResult) return null;
  const stringRevenueCents = services.filter((s) => s.serviceName.trim().toLowerCase() === "string cost").reduce((sum, s) => sum + s.totalCents, 0);
  const stringCogsCents = allocations.reduce((sum, a) => sum + a.cogsAmountCents, 0);
  return { ...job, customer, racket: racketResult.racket, strings, services, products: jobProducts, allocations, stringRevenueCents, stringCogsCents, stringGrossProfitCents: stringRevenueCents - stringCogsCents, linkedSale };
}

export interface JobHistoryRow {
  id: string;
  code: string;
  receivedOn: string;
  racketLabel: string;
  mainString: string;
  crossString: string;
  mainTension: string | null;
  crossTension: string | null;
  tensionUnit: "kg" | "lb";
  numberOfKnots: number | null;
  status: JobStatus;
  paymentStatus: JobPaymentStatus;
  finalPriceCents: number;
}

function toHistoryRows(jobs: StringJob[], stringsMap: Map<string, StringJobString[]>, salePaymentMap: Map<string, SalePaymentStatus>): JobHistoryRow[] {
  return jobs.map((job) => {
    const strings = stringsMap.get(job.id) ?? [];
    const main = strings.find((s) => s.role === "main");
    const cross = strings.find((s) => s.role === "cross");
    return {
      id: job.id,
      code: job.code,
      receivedOn: job.receivedOn,
      racketLabel: job.racketLabel,
      mainString: stringDisplay(main),
      crossString: stringDisplay(cross),
      mainTension: main?.tension ?? null,
      crossTension: cross?.tension ?? null,
      tensionUnit: main?.tensionUnit ?? cross?.tensionUnit ?? "lb",
      numberOfKnots: job.numberOfKnots,
      status: job.status,
      paymentStatus: resolveJobPaymentStatus(job.paymentStatus, job.saleId, salePaymentMap),
      finalPriceCents: job.finalPriceCents,
    };
  });
}

/** Newest first — powers the customer profile's Stringing history tab. */
export async function listJobsForCustomer(customerId: string): Promise<JobHistoryRow[]> {
  const jobs = await db.select().from(stringJobs).where(eq(stringJobs.customerId, customerId)).orderBy(desc(stringJobs.receivedOn), desc(stringJobs.createdAt));
  const [stringsMap, salePaymentMap] = await Promise.all([stringsByJobId(jobs.map((j) => j.id)), salePaymentStatusByJobId(jobs)]);
  return toHistoryRows(jobs, stringsMap, salePaymentMap);
}

/** Newest first — powers the customer racket profile's Stringing history. */
export async function listJobsForRacket(customerRacketId: string): Promise<JobHistoryRow[]> {
  const jobs = await db.select().from(stringJobs).where(eq(stringJobs.customerRacketId, customerRacketId)).orderBy(desc(stringJobs.receivedOn), desc(stringJobs.createdAt));
  const [stringsMap, salePaymentMap] = await Promise.all([stringsByJobId(jobs.map((j) => j.id)), salePaymentStatusByJobId(jobs)]);
  return toHistoryRows(jobs, stringsMap, salePaymentMap);
}

export interface PreviousJobSetup {
  jobId: string;
  jobCode: string;
  receivedOn: string;
  setupType: SetupType;
  strings: StringJobString[];
  services: StringJobService[];
  discountCents: number;
  numberOfKnots: number | null;
  preStretchType: PreStretchType;
  preStretchPct: string | null;
  stringingNotes: string | null;
  finalPriceCents: number;
}

async function toPreviousJobSetup(row: StringJob): Promise<PreviousJobSetup> {
  const [strings, services] = await Promise.all([
    db.select().from(stringJobStrings).where(eq(stringJobStrings.stringJobId, row.id)),
    db.select().from(stringJobServices).where(eq(stringJobServices.stringJobId, row.id)),
  ]);
  return {
    jobId: row.id,
    jobCode: row.code,
    receivedOn: row.receivedOn,
    setupType: row.setupType,
    strings,
    services,
    discountCents: row.discountCents,
    numberOfKnots: row.numberOfKnots,
    preStretchType: row.preStretchType,
    preStretchPct: row.preStretchPct,
    stringingNotes: row.stringingNotes,
    // The setup's own price — products bought that day aren't repeated.
    finalPriceCents: computeFinalPriceCents(services, [], row.discountCents),
  };
}

/** Most recent non-cancelled job for this racket — "Last string job" and
 * the source for "Repeat previous setup", from New String Job or a racket
 * profile. Price/services are included so repeating a setup can suggest a
 * full price too (brief §26: "may be shown or suggested"), never copying
 * job id/dates/status/payment status. */
export async function getPreviousJobForRacket(customerRacketId: string, excludeJobId?: string): Promise<PreviousJobSetup | null> {
  const [row] = await db
    .select()
    .from(stringJobs)
    .where(
      and(
        eq(stringJobs.customerRacketId, customerRacketId),
        sql`${stringJobs.status} != 'cancelled'`,
        excludeJobId ? sql`${stringJobs.id} != ${excludeJobId}` : sql`true`,
      ),
    )
    .orderBy(desc(stringJobs.receivedOn), desc(stringJobs.createdAt))
    .limit(1);
  if (!row) return null;
  return toPreviousJobSetup(row);
}

/** Same shape as getPreviousJobForRacket, but for a specific job (the
 * "Repeat / duplicate" action on a job's own detail page, which may not be
 * the racket's most recent job). */
export async function getJobSetupForRepeat(jobId: string): Promise<PreviousJobSetup | null> {
  const [row] = await db.select().from(stringJobs).where(eq(stringJobs.id, jobId)).limit(1);
  if (!row) return null;
  return toPreviousJobSetup(row);
}

// -- dashboard --------------------------------------------------------------

/** Still in the pipeline (received/waiting/in_progress) — same definition as
 * getJobStats' activeJobs, so the Jobs list and the Dashboard can never
 * disagree. Its own minimal query rather than reusing getJobStats, which
 * also pulls in a getSalesSplit call the Dashboard doesn't need here. */
export async function getActiveJobCount(): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(stringJobs)
    .where(inArray(stringJobs.status, ["received", "waiting", "in_progress"]));
  return row?.count ?? 0;
}

export interface ReadyForCollectionRow {
  id: string;
  code: string;
  customerName: string;
  racketLabel: string;
  completedAt: Date;
  /** Once a job has a linked Sale, that Sale is the financial source of
   * truth for payment status (brief §56) — the job's own paymentStatus
   * column is frozen from that point. Resolved here so the caller never
   * has to know which of the two columns is authoritative for a given
   * row. */
  paid: boolean;
}

/** Completed but not yet collected — oldest first, so the longest-waiting
 * pickup surfaces first. LIMIT-bound, not the full jobs table. */
export async function listReadyForCollection(limit = 5): Promise<ReadyForCollectionRow[]> {
  const rows = await db
    .select({
      id: stringJobs.id,
      code: stringJobs.code,
      customerName: stringJobs.customerName,
      racketLabel: stringJobs.racketLabel,
      completedAt: stringJobs.completedAt,
      saleId: stringJobs.saleId,
      jobPaymentStatus: stringJobs.paymentStatus,
      salePaymentStatus: sales.paymentStatus,
    })
    .from(stringJobs)
    .leftJoin(sales, eq(sales.id, stringJobs.saleId))
    .where(eq(stringJobs.status, "completed"))
    .orderBy(stringJobs.completedAt)
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    customerName: r.customerName,
    racketLabel: r.racketLabel,
    completedAt: r.completedAt as Date,
    paid: r.saleId ? r.salePaymentStatus === "paid" : r.jobPaymentStatus === "paid",
  }));
}

export interface RecentJobRow {
  id: string;
  code: string;
  customerName: string;
  racketLabel: string;
  mainString: string;
  crossString: string;
  status: JobStatus;
  dueOn: string | null;
  receivedOn: string;
}

/** Most recently created jobs, any status — the Dashboard's "Recent string
 * jobs" activity feed. LIMIT-bound; reuses stringsByJobId's existing
 * batched (not per-row) lookup. */
export async function listRecentJobsForDashboard(limit = 5): Promise<RecentJobRow[]> {
  const jobs = await db.select().from(stringJobs).orderBy(desc(stringJobs.createdAt)).limit(limit);
  if (jobs.length === 0) return [];
  const stringsMap = await stringsByJobId(jobs.map((j) => j.id));
  return jobs.map((job) => {
    const strings = stringsMap.get(job.id) ?? [];
    const main = strings.find((s) => s.role === "main");
    const cross = strings.find((s) => s.role === "cross");
    return {
      id: job.id,
      code: job.code,
      customerName: job.customerName,
      racketLabel: job.racketLabel,
      mainString: stringDisplay(main),
      crossString: stringDisplay(cross),
      status: job.status,
      dueOn: job.dueOn,
      receivedOn: job.receivedOn,
    };
  });
}
