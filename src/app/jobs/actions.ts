"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import {
  changeJobStatus,
  changePaymentStatus,
  createJobs,
  deleteJob,
  getJobSetupForRepeat,
  getPreviousJobForRacket,
  setJobMachine,
  updateJob,
  updateJobCollectedDate,
  updateJobCompletedDate,
  type JobInput,
  type JobPaymentStatus,
  type JobStatus,
  type ServiceInput,
  type StringSetupInput,
} from "@/lib/jobs";
import { createRacket, getRacket, listRacketsForCustomer, type RacketInput } from "@/lib/rackets";
import { findCustomerByPhone, createCustomer } from "@/lib/customers";
import { createStringProduct, searchStringProductsForPicker, type StringProductInput } from "@/lib/string-inventory";
import { isValidGauge, normaliseGauge } from "@/lib/gauge";
import { getSuggestedStringUsage } from "@/lib/string-usage";
import { addItemToSale, recordSalePayment, type PaymentMethod } from "@/lib/sales";
import { searchProductsForPicker } from "@/lib/products";
import type { JobFormState, JobFormValues, ProductLineValues } from "@/lib/job-form-types";

function readStringLine(formData: FormData, prefix: "main" | "cross") {
  const get = (k: string) => String(formData.get(`${prefix}.${k}`) ?? "").trim();
  return {
    role: prefix,
    customerSupplied: formData.get(`${prefix}.customerSupplied`) === "true",
    stringProductId: get("stringProductId") || null,
    brand: get("brand"),
    stringName: get("stringName"),
    gauge: normaliseGauge(get("gauge")),
    colour: get("colour"),
    tension: get("tension"),
    tensionUnit: (get("tensionUnit") || "lb") as "kg" | "lb",
    quantityUsed: get("quantityUsed") || null,
    usageUnit: (get("usageUnit") || "m") as "m" | "set",
  } satisfies StringSetupInput;
}

function readServices(formData: FormData): ServiceInput[] {
  const count = Number.parseInt(String(formData.get("servicesCount") ?? "0"), 10) || 0;
  const services: ServiceInput[] = [];
  for (let i = 0; i < count; i++) {
    const serviceName = String(formData.get(`services[${i}].serviceName`) ?? "").trim();
    const unitPrice = String(formData.get(`services[${i}].unitPrice`) ?? "").trim();
    if (!serviceName && !unitPrice) continue;
    services.push({
      serviceName: serviceName || "Service",
      quantity: String(formData.get(`services[${i}].quantity`) ?? "1").trim() || "1",
      unitPriceCents: Math.round((Number.parseFloat(unitPrice) || 0) * 100),
      notes: String(formData.get(`services[${i}].notes`) ?? "").trim(),
    });
  }
  return services;
}

/** Sent as one JSON field — the rows only exist as client state. */
function readProducts(formData: FormData): ProductLineValues[] {
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("products") ?? "[]"));
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .map((p) => ({ productId: String(p?.productId ?? ""), label: String(p?.label ?? ""), quantity: String(p?.quantity ?? "").trim(), unitPrice: String(p?.unitPrice ?? "").trim() }))
    .filter((p) => p.productId);
}

function readValues(formData: FormData): JobFormValues {
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const main = readStringLine(formData, "main");
  const cross = readStringLine(formData, "cross");
  const services = readServices(formData);
  return {
    customerId: get("customerId"),
    customerRacketId: get("customerRacketId"),
    setupType: get("setupType") === "hybrid" ? "hybrid" : "full",
    receivedOn: get("receivedOn"),
    dueOn: get("dueOn"),
    numberOfKnots: get("numberOfKnots"),
    preStretchType: (["none", "manual", "machine"].includes(get("preStretchType")) ? get("preStretchType") : "none") as "none" | "manual" | "machine",
    preStretchPct: get("preStretchPct"),
    paymentStatus: (["unpaid", "partially_paid", "paid"].includes(get("paymentStatus")) ? get("paymentStatus") : "unpaid") as "unpaid" | "partially_paid" | "paid",
    paymentMethod: get("paymentMethod"),
    discount: get("discount"),
    generalNotes: get("generalNotes"),
    stringingNotes: get("stringingNotes"),
    machineId: get("machineId"),
    main: {
      customerSupplied: main.customerSupplied,
      stringProductId: main.stringProductId ?? "",
      brand: main.brand,
      stringName: main.stringName,
      gauge: main.gauge,
      colour: main.colour,
      tension: main.tension,
      tensionUnit: main.tensionUnit,
      quantityUsed: main.quantityUsed ?? "",
      usageUnit: main.usageUnit,
    },
    cross: {
      customerSupplied: cross.customerSupplied,
      stringProductId: cross.stringProductId ?? "",
      brand: cross.brand,
      stringName: cross.stringName,
      gauge: cross.gauge,
      colour: cross.colour,
      tension: cross.tension,
      tensionUnit: cross.tensionUnit,
      quantityUsed: cross.quantityUsed ?? "",
      usageUnit: cross.usageUnit,
    },
    services: services.map((s) => ({ serviceName: s.serviceName, quantity: s.quantity, unitPrice: (s.unitPriceCents / 100).toFixed(2), notes: s.notes ?? "" })),
    products: readProducts(formData),
  };
}

function toInput(values: JobFormValues): JobInput {
  const mains: StringSetupInput = { role: "main", ...values.main };
  // A full bed is one continuous string threaded through the whole racket —
  // main/cross share brand/string/gauge/colour/source, but only the main
  // row carries the product link + quantity used. Deducting both would
  // double-count the same physical length against inventory (brief §16's
  // hybrid example implies two *independent* strings; a full bed is one).
  const crossSource =
    values.setupType === "full"
      ? { ...values.main, tension: values.cross.tension, tensionUnit: values.cross.tensionUnit, stringProductId: "", quantityUsed: "" }
      : values.cross;
  const crosses: StringSetupInput = { role: "cross", ...crossSource };
  const services: ServiceInput[] = values.services
    .filter((s) => s.serviceName.trim() || s.unitPrice.trim())
    .map((s) => ({
      serviceName: s.serviceName.trim() || "Service",
      quantity: s.quantity.trim() || "1",
      unitPriceCents: Math.round((Number.parseFloat(s.unitPrice) || 0) * 100),
      notes: s.notes.trim() || null,
    }));
  return {
    customerId: values.customerId,
    customerRacketId: values.customerRacketId,
    setupType: values.setupType,
    receivedOn: values.receivedOn,
    dueOn: values.dueOn || null,
    numberOfKnots: values.numberOfKnots ? Number.parseInt(values.numberOfKnots, 10) : null,
    preStretchType: values.preStretchType,
    preStretchPct: values.preStretchType === "machine" ? values.preStretchPct || null : null,
    paymentStatus: values.paymentStatus,
    paymentMethod: (values.paymentMethod || null) as JobInput["paymentMethod"],
    discountCents: Math.round((Number.parseFloat(values.discount) || 0) * 100),
    generalNotes: values.generalNotes || null,
    stringingNotes: values.stringingNotes || null,
    machineId: values.machineId || null,
    strings: [mains, crosses],
    services,
    products: values.products.map((p) => ({ productId: p.productId, quantity: Number(p.quantity), unitPriceCents: Math.round((Number.parseFloat(p.unitPrice) || 0) * 100) })),
  };
}

const GAUGE_ERROR = "Enter the gauge in mm as a single number, like 1.25, or leave it blank.";

function validateStringLine(line: JobFormValues["main"], label: string): string | null {
  if (!line.brand.trim() || !line.stringName.trim()) return `Enter the ${label} string's brand and name.`;
  if (!isValidGauge(line.gauge)) return GAUGE_ERROR;
  if (!line.tension.trim()) return `Enter the ${label} tension.`;
  if (!line.customerSupplied) {
    if (!line.stringProductId) return `Select a string from inventory for the ${label}, or mark it customer supplied.`;
    if (!line.quantityUsed.trim() || Number(line.quantityUsed) <= 0) return `Enter how much string was used for the ${label}.`;
  }
  return null;
}

function validate(values: JobFormValues): string | null {
  if (!values.customerId) return "Select a customer.";
  if (!values.customerRacketId) return "Select a racket.";
  if (!values.receivedOn) return "Date received is required.";
  for (const p of values.products) {
    if (!Number.isInteger(Number(p.quantity)) || Number(p.quantity) <= 0) return `Enter a whole number for how many of ${p.label} to add.`;
    if (Number(p.unitPrice) < 0) return `The price of ${p.label} can't be negative.`;
  }
  if (values.setupType === "hybrid") {
    return validateStringLine(values.main, "main") ?? validateStringLine(values.cross, "cross");
  }
  if (!values.main.brand.trim() || !values.main.stringName.trim()) return "Enter the string's brand and name.";
  if (!isValidGauge(values.main.gauge)) return GAUGE_ERROR;
  if (!values.main.tension.trim()) return "Enter the main tension.";
  if (!values.cross.tension.trim()) return "Enter the cross tension.";
  if (!values.main.customerSupplied) {
    if (!values.main.stringProductId) return "Select a string from inventory, or mark it customer supplied.";
    if (!values.main.quantityUsed.trim() || Number(values.main.quantityUsed) <= 0) return "Enter how much string was used.";
  }
  return null;
}

export async function createJobAction(prevState: JobFormState, formData: FormData): Promise<JobFormState> {
  const values = readValues(formData);
  const error = validate(values);
  if (error) return { status: "error", message: error, values };

  // "Also string this same setup for" (AdditionalRacketsField) — the same
  // string setup/services/notes, duplicated into a separate, independent
  // job per extra racket. Re-checked against this customer's own rackets
  // server-side (not just trusted off the form) so a stale/tampered id
  // can't create a job under the wrong customer's racket.
  const requestedAdditionalIds = new Set(
    String(formData.get("additionalRacketIds") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((id) => id && id !== values.customerRacketId),
  );
  const validAdditionalIds = requestedAdditionalIds.size
    ? (await listRacketsForCustomer(values.customerId)).map((r) => r.id).filter((id) => requestedAdditionalIds.has(id))
    : [];

  const input = toInput(values);
  const [job] = await createJobs(input, [values.customerRacketId, ...validAdditionalIds]);

  revalidatePath("/jobs");
  revalidatePath(`/customers/${values.customerId}`);
  revalidatePath(`/customers/${values.customerId}/rackets/${values.customerRacketId}`);
  for (const racketId of validAdditionalIds) {
    revalidatePath(`/customers/${values.customerId}/rackets/${racketId}`);
  }

  if (validAdditionalIds.length === 0) redirect(`/jobs/${job.id}`);
  redirect("/jobs");
}

export async function updateJobAction(jobId: string, prevState: JobFormState, formData: FormData): Promise<JobFormState> {
  const values = readValues(formData);
  const error = validate(values);
  if (error) return { status: "error", message: error, values };

  const allowStockOverride = formData.get("allowStockOverride") === "true";
  const allowPaidSaleEdit = formData.get("allowPaidSaleEdit") === "true";
  const result = await updateJob(jobId, toInput(values), { allowStockOverride, allowPaidSaleEdit });
  if (!result.ok) {
    if (result.reason === "insufficient_stock") {
      return { status: "insufficient_stock", message: "Not enough stock for the updated string usage.", shortages: result.shortages, values };
    }
    if (result.reason === "sale_locked") {
      return {
        status: "sale_locked",
        message: `This job's linked sale (${result.saleCode}) already has a payment recorded — saving will update its price and string cost to match, and recalculate its payment status against the new total.`,
        saleCode: result.saleCode,
        values,
      };
    }
    return { status: "error", message: "This job no longer exists.", values };
  }
  revalidatePath("/jobs");
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath(`/customers/${values.customerId}`);
  revalidatePath(`/customers/${values.customerId}/rackets/${values.customerRacketId}`);
  redirect(`/jobs/${jobId}`);
}

export async function changeJobStatusAction(jobId: string, status: JobStatus, allowStockOverride = false) {
  const result = await changeJobStatus(jobId, status, { allowStockOverride });
  revalidatePath("/jobs");
  revalidatePath(`/jobs/${jobId}`);
  if (result.ok) {
    revalidatePath(`/customers/${result.job.customerId}`);
    revalidatePath(`/customers/${result.job.customerId}/rackets/${result.job.customerRacketId}`);
    if (result.job.saleId) {
      revalidatePath("/sales");
      revalidatePath(`/sales/${result.job.saleId}`);
      revalidatePath("/products");
      revalidatePath("/inventory");
    }
    revalidatePath("/dashboard");
  }
  return result;
}

export async function updateJobCompletedDateAction(jobId: string, newDate: string) {
  const job = await updateJobCompletedDate(jobId, newDate);
  revalidatePath("/jobs");
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath(`/customers/${job.customerId}`);
  revalidatePath(`/customers/${job.customerId}/rackets/${job.customerRacketId}`);
  if (job.saleId) {
    revalidatePath("/sales");
    revalidatePath(`/sales/${job.saleId}`);
    revalidatePath(`/sales/${job.saleId}/receipt`);
  }
  revalidatePath("/dashboard");
  return job;
}

export async function updateJobCollectedDateAction(jobId: string, newDate: string) {
  const job = await updateJobCollectedDate(jobId, newDate);
  revalidatePath("/jobs");
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath(`/customers/${job.customerId}`);
  revalidatePath(`/customers/${job.customerId}/rackets/${job.customerRacketId}`);
  return job;
}

export async function changePaymentStatusAction(jobId: string, paymentStatus: JobPaymentStatus) {
  const job = await changePaymentStatus(jobId, paymentStatus);
  revalidatePath("/jobs");
  revalidatePath(`/jobs/${jobId}`);
  if (job) {
    revalidatePath(`/customers/${job.customerId}`);
    revalidatePath(`/customers/${job.customerId}/rackets/${job.customerRacketId}`);
  }
}

export async function setJobMachineAction(jobId: string, machineId: string | null) {
  await setJobMachine(jobId, machineId);
  revalidatePath("/jobs");
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath("/machines");
}

export interface DeleteJobResult {
  status: "deleted" | "in_use" | "error";
  message?: string;
}

export async function deleteJobAction(jobId: string): Promise<DeleteJobResult> {
  const result = await deleteJob(jobId);
  if (result === "in_use") {
    return { status: "in_use", message: "This job has related records and can't be deleted — cancel it instead." };
  }
  revalidatePath("/jobs");
  return { status: "deleted" };
}

// -- Phase 6: linked Sale actions ---------------------------------------

/** "Take payment" on a job with a linked Sale (brief §55) — records a
 * sale_payments row and lets the Sale derive its own paymentStatus from it.
 * Never touches stringJobs.paymentStatus (see changePaymentStatus's own
 * comment) — this is the only payment path once a Sale exists. */
export async function recordJobSalePaymentAction(saleId: string, jobId: string, amountCents: number, paymentMethod: PaymentMethod) {
  await recordSalePayment({ saleId, amountCents, paymentMethod });
  revalidatePath("/jobs");
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath(`/sales/${saleId}`);
  revalidatePath("/dashboard");
}

/** "Add product" on a job's linked Sale (brief §29) — a small retail item
 * bought at the same visit (an overgrip, a dampener) flows into the SAME
 * Sale instead of needing a second POS checkout. */
export async function addProductToJobSaleAction(saleId: string, jobId: string, productId: string, quantity: number) {
  const result = await addItemToSale(saleId, productId, quantity);
  revalidatePath(`/jobs/${jobId}`);
  revalidatePath(`/sales/${saleId}`);
  revalidatePath("/dashboard");
  revalidatePath("/products");
  revalidatePath("/inventory");
  return result;
}

export async function fetchProductsForJobPicker(query: string) {
  return searchProductsForPicker(query);
}

// -- picker RPCs (src/components/jobs/*) -------------------------------

export async function fetchRacketsForCustomer(customerId: string) {
  return listRacketsForCustomer(customerId);
}

export async function fetchPreviousSetup(customerRacketId: string, excludeJobId?: string) {
  return getPreviousJobForRacket(customerRacketId, excludeJobId);
}

/** Suggested string usage for a racket (specific model → string pattern →
 * global default, in that order — see getSuggestedStringUsage). Only ever
 * pre-fills the job form's editable quantity field; the actual saved
 * amount, not this suggestion, is what inventory deduction and COGS use. */
export async function fetchSuggestedStringUsage(customerRacketId: string) {
  const result = await getRacket(customerRacketId);
  if (!result) return null;
  return getSuggestedStringUsage(result.racket);
}

export async function fetchJobSetupForRepeat(jobId: string) {
  return getJobSetupForRepeat(jobId);
}

/** Quick-add from inside the New String Job workflow — reuses an existing
 * customer by phone instead of warning, unlike the full Customer form's
 * duplicate check, since this is deliberately a no-interruption fast path
 * (brief §5: "Do not make me restart the job"). */
export async function quickCreateCustomerForJob(name: string, phone: string) {
  const existing = await findCustomerByPhone(phone);
  if (existing) return existing;
  return createCustomer({ name, phone });
}

export async function quickCreateRacketForJob(customerId: string, input: RacketInput) {
  return createRacket(customerId, input);
}

/** The SportCraft Stock string picker (StringSetupSection) — search-as-you-
 * type, showing live stock (brief §18). */
export async function fetchStringProductsForPicker(query: string) {
  return searchStringProductsForPicker(query);
}

/** Quick-add a new String Product from inside the job form, same "don't
 * make me leave the job" reasoning as quickCreateRacketForJob — creates
 * only the catalogue entry, not stock (receiving stock is a separate,
 * deliberate workflow at /inventory). */
export async function quickCreateStringProductForJob(input: StringProductInput) {
  return createStringProduct(input);
}
