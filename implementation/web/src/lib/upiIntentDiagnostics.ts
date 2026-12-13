import { z } from "zod";
import {
  UPI_REFERENCE_REGEX,
  type UpiIntentBookingCategory,
  type UpiIntentDiagnostics,
  type UpiIntentVariant
} from "@nightlifez/shared";

export const UPI_INTENT_VARIANTS = [
  "P2M_MERCHANT",
  "STANDARD_UPI_BASELINE",
  "STANDARD_UPI_NO_TN",
  "STANDARD_UPI_PAYEE_ONLY"
] as const;
export const UPI_INTENT_BOOKING_CATEGORIES = [
  "EVENT_TICKET",
  "EXCLUSIVE_ACCESS",
  "TRIP_ADVANCE",
  "PAYMENT_ORDER",
  "UNSPECIFIED"
] as const;
export const UPI_LAUNCH_RESULTS = [
  "GENERATED",
  "LAUNCH_ATTEMPTED",
  "NO_APP",
  "BLOCKED",
  "RETURNED_TO_BROWSER"
] as const;

export type UpiLaunchResult = (typeof UPI_LAUNCH_RESULTS)[number];

/**
 * Strict allowlist schema for non-sensitive UPI intent diagnostic events.
 * Rejects extra keys or arbitrary free text so PII, phone numbers, VPAs,
 * PINs, or credentials can never enter diagnostic logs.
 */
export const upiLaunchDiagnosticSchema = z.object({
  variant: z.enum(UPI_INTENT_VARIANTS),
  amPresent: z.boolean().optional(),
  tnPresent: z.boolean(),
  trPresent: z.boolean(),
  mcPresent: z.boolean(),
  modePresent: z.boolean().optional().default(false),
  purposePresent: z.boolean().optional().default(false),
  paymentMethod: z.literal("DIRECT_UPI"),
  bookingCategory: z.enum(UPI_INTENT_BOOKING_CATEGORIES),
  attemptTimestamp: z.iso.datetime({ offset: true }),
  launchResult: z.enum(UPI_LAUNCH_RESULTS),
  correlationRef: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => UPI_REFERENCE_REGEX.test(v), "Invalid correlation reference.")
});

export type UpiLaunchDiagnosticEvent = z.infer<typeof upiLaunchDiagnosticSchema>;

export function sanitizeUpiDiagnosticEvent(input: {
  diagnostics: UpiIntentDiagnostics;
  launchResult: UpiLaunchResult;
  attemptTimestamp?: string;
}): UpiLaunchDiagnosticEvent {
  return upiLaunchDiagnosticSchema.parse({
    variant: input.diagnostics.variant,
    ...(input.diagnostics.amPresent !== undefined ? { amPresent: input.diagnostics.amPresent } : {}),
    tnPresent: input.diagnostics.tnPresent,
    trPresent: input.diagnostics.trPresent,
    mcPresent: input.diagnostics.mcPresent,
    modePresent: input.diagnostics.modePresent,
    purposePresent: input.diagnostics.purposePresent,
    paymentMethod: input.diagnostics.paymentMethod,
    bookingCategory: input.diagnostics.bookingCategory,
    attemptTimestamp: input.attemptTimestamp ?? new Date().toISOString(),
    launchResult: input.launchResult,
    correlationRef: input.diagnostics.correlationRef
  });
}

export function buildUpiIntentDiagnostics(params: {
  variant: UpiIntentVariant;
  amPresent?: boolean;
  tnPresent: boolean;
  trPresent: boolean;
  mcPresent: boolean;
  modePresent: boolean;
  purposePresent: boolean;
  bookingCategory?: UpiIntentBookingCategory;
  referenceCode: string;
}): UpiIntentDiagnostics {
  return {
    variant: params.variant,
    ...(params.amPresent !== undefined ? { amPresent: params.amPresent } : {}),
    tnPresent: params.tnPresent,
    trPresent: params.trPresent,
    mcPresent: params.mcPresent,
    modePresent: params.modePresent,
    purposePresent: params.purposePresent,
    paymentMethod: "DIRECT_UPI",
    bookingCategory: params.bookingCategory ?? "UNSPECIFIED",
    correlationRef: params.referenceCode.trim().toUpperCase()
  };
}

/**
 * Emits a structured, PII-free JSON diagnostic record for UPI one-tap experiments.
 * Returning from a UPI app (`RETURNED_TO_BROWSER`) never confirms payment.
 */
export function logUpiIntentDiagnostic(event: UpiLaunchDiagnosticEvent): UpiLaunchDiagnosticEvent {
  const validated = upiLaunchDiagnosticSchema.parse(event);
  if (process.env.NODE_ENV !== "test" || process.env.UPI_INTENT_DIAGNOSTICS_FORCE_LOG === "true") {
    console.info(
      "[upi-intent-diagnostic]",
      JSON.stringify({
        variant: validated.variant,
        optionalFields: {
          ...(validated.amPresent !== undefined ? { am: validated.amPresent } : {}),
          tn: validated.tnPresent,
          tr: validated.trPresent,
          mc: validated.mcPresent,
          mode: validated.modePresent,
          purpose: validated.purposePresent
        },
        paymentMethod: validated.paymentMethod,
        bookingCategory: validated.bookingCategory,
        attemptTimestamp: validated.attemptTimestamp,
        launchResult: validated.launchResult,
        correlationRef: validated.correlationRef,
        paymentVerified: false
      })
    );
  }
  return validated;
}
