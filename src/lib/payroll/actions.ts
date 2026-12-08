"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getDictionary } from "@/i18n/server";
import { apiRequest } from "@/lib/api/client";
import { getSessionToken, requireUser } from "@/lib/auth/session";
import { canManagePayroll } from "@/lib/users/roles";
import { isCountryCode } from "./countries";
import {
  readPayTerms,
  type PayrollRulesField,
  type PayrollRulesFormState,
  type PayTermsRowState,
  type WeeklyHoursFormState,
} from "./pay-terms";
import { readRateTerms } from "@/lib/rates/rates";

const NUMBER = /^\d{1,3}([.,]\d{1,2})?$/;
const MONEY = /^\d{1,10}([.,]\d{1,2})?$/;
const SUNDAY_PREMIUM_MAX = 200;

const RULE_FIELDS: PayrollRulesField[] = [
  "overtimeMultiplier",
  "weeklyDoubleOvertimeHours",
  "overtimeTripleMultiplier",
  "holidayMultiplier",
  "sundayPremiumPercent",
];

function readNumber(formData: FormData, field: string): number | null {
  const raw = String(formData.get(field) ?? "").trim();
  return NUMBER.test(raw) ? Number(raw.replace(",", ".")) : null;
}

export async function savePayrollRulesAction(
  _prevState: PayrollRulesFormState,
  formData: FormData,
): Promise<PayrollRulesFormState> {
  const t = await getDictionary();
  const actor = await requireUser();
  const labels = t.payrollRules;

  const values: PayrollRulesFormState["values"] = {};
  for (const field of RULE_FIELDS) {
    values[field] = String(formData.get(field) ?? "").trim();
  }

  const fail = (message: string): PayrollRulesFormState => ({
    status: "error",
    message,
    values,
  });

  if (!canManagePayroll(actor)) return fail(labels.errors.FORBIDDEN);

  const countryCode = String(formData.get("countryCode") ?? "");
  if (!isCountryCode(countryCode)) return fail(t.payTerms.errors.country);

  const multipliers = [
    ["overtimeMultiplier", labels.overtimeMultiplier],
    ["overtimeTripleMultiplier", labels.overtimeTripleMultiplier],
    ["holidayMultiplier", labels.holidayMultiplier],
  ] as const;

  const body: Record<string, number | null> = {};

  for (const [field, label] of multipliers) {
    const value = readNumber(formData, field);
    if (value === null || value < 1 || value > 10) {
      return fail(labels.errors.range(label, 1, 10));
    }
    body[field] = value;
  }

  const premium = values.sundayPremiumPercent ?? "";
  if (!/^\d{1,3}$/.test(premium) || Number(premium) > SUNDAY_PREMIUM_MAX) {
    return fail(
      labels.errors.range(labels.sundayPremiumPercent, 0, SUNDAY_PREMIUM_MAX),
    );
  }
  body.sundayMultiplier = 1 + Number(premium) / 100;

  const rawWeekly = values.weeklyDoubleOvertimeHours ?? "";
  if (rawWeekly) {
    const weekly = readNumber(formData, "weeklyDoubleOvertimeHours");
    if (weekly === null || weekly > 168) {
      return fail(
        labels.errors.range(labels.weeklyDoubleOvertimeHours, 0, 168),
      );
    }
    body.weeklyDoubleOvertimeHours = weekly;
  } else {
    body.weeklyDoubleOvertimeHours = null;
  }

  const token = await getSessionToken();
  const result = await apiRequest(`/payroll/rules/${countryCode}`, {
    method: "PUT",
    token,
    body,
  });

  if (!result.ok) {
    if (result.status === 401) redirect("/login?reason=session_expired");
    return fail(
      result.error.code === "FORBIDDEN"
        ? labels.errors.FORBIDDEN
        : labels.errors.fallback,
    );
  }

  revalidatePath("/payroll-rules");

  return { status: "success", message: labels.saved, values: null };
}

export async function updatePayTermsAction(
  _prevState: PayTermsRowState,
  formData: FormData,
): Promise<PayTermsRowState> {
  const t = await getDictionary();
  const actor = await requireUser();
  const copy = t.payTermsPage.errors;

  if (!canManagePayroll(actor)) {
    return { status: "error", message: copy.FORBIDDEN, savedAt: null };
  }

  const id = Number(formData.get("assignmentId"));
  if (!Number.isInteger(id) || id <= 0) {
    return { status: "error", message: copy.NOT_FOUND, savedAt: null };
  }

  const { terms, error } = readPayTerms(formData, t);
  if (error) return { status: "error", message: error, savedAt: null };

  const rawRate = String(formData.get("payRate") ?? "").trim();
  if (!MONEY.test(rawRate)) {
    return { status: "error", message: copy.payRateInvalid, savedAt: null };
  }

  const { ratePeriod } = readRateTerms(formData);

  const token = await getSessionToken();
  const result = await apiRequest(`/payroll/assignments/${id}`, {
    method: "PATCH",
    token,
    body: {
      ...terms,
      payRate: Number(rawRate.replace(",", ".")),
      ...(ratePeriod ? { ratePeriod } : {}),
    },
  });

  if (!result.ok) {
    if (result.status === 401) redirect("/login?reason=session_expired");
    const known = (copy as Record<string, string>)[result.error.code];
    return { status: "error", message: known ?? copy.fallback, savedAt: null };
  }

  revalidatePath("/pay-terms");

  return {
    status: "success",
    message: t.payTermsPage.saved,
    savedAt: Date.now(),
  };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKLY_HOURS_MAX = 168;

function weeklyHoursFailure(
  error: { code: string; details?: unknown },
  t: Awaited<ReturnType<typeof getDictionary>>,
): WeeklyHoursFormState {
  const copy = t.payrollRules.weeklyHours;

  if (error.code === "WEEKLY_HOURS_ABOVE_LEGAL") {
    const max = (error.details as { max?: unknown } | undefined)?.max;
    return {
      status: "error",
      message:
        typeof max === "number"
          ? copy.maxError(max)
          : copy.errors.WEEKLY_HOURS_ABOVE_LEGAL,
      field: "weeklyHours",
    };
  }

  const known = (copy.errors as Record<string, string>)[error.code];
  if (known) {
    return {
      status: "error",
      message: known,
      field:
        error.code === "WEEKLY_HOURS_DUPLICATED" ||
        error.code === "WEEKLY_HOURS_NOT_FUTURE"
          ? "effectiveFrom"
          : null,
    };
  }

  return {
    status: "error",
    message:
      error.code === "FORBIDDEN"
        ? t.payrollRules.errors.FORBIDDEN
        : t.payrollRules.errors.fallback,
    field: null,
  };
}

export async function addWeeklyHoursAction(
  _prevState: WeeklyHoursFormState,
  formData: FormData,
): Promise<WeeklyHoursFormState> {
  const t = await getDictionary();
  const actor = await requireUser();
  const copy = t.payrollRules.weeklyHours;

  if (!canManagePayroll(actor)) {
    return {
      status: "error",
      message: t.payrollRules.errors.FORBIDDEN,
      field: null,
    };
  }

  const countryCode = String(formData.get("countryCode") ?? "");
  if (!isCountryCode(countryCode)) {
    return { status: "error", message: t.payTerms.errors.country, field: null };
  }

  const effectiveFrom = String(formData.get("effectiveFrom") ?? "").trim();
  if (!ISO_DATE.test(effectiveFrom)) {
    return {
      status: "error",
      message: copy.effectiveFromRequired,
      field: "effectiveFrom",
    };
  }

  const hours = readNumber(formData, "weeklyHours");
  if (hours === null || hours < 1 || hours > WEEKLY_HOURS_MAX) {
    return {
      status: "error",
      message: t.payrollRules.errors.range(copy.hours, 1, WEEKLY_HOURS_MAX),
      field: "weeklyHours",
    };
  }

  const token = await getSessionToken();
  const result = await apiRequest(
    `/payroll/rules/${countryCode}/weekly-hours`,
    {
      method: "POST",
      token,
      body: { effectiveFrom, weeklyHours: hours },
    },
  );

  if (!result.ok) {
    if (result.status === 401) redirect("/login?reason=session_expired");
    return weeklyHoursFailure(result.error, t);
  }

  revalidatePath("/payroll-rules");

  return { status: "success", message: copy.saved, field: null };
}

export async function removeWeeklyHoursAction(
  _prevState: WeeklyHoursFormState,
  formData: FormData,
): Promise<WeeklyHoursFormState> {
  const t = await getDictionary();
  const actor = await requireUser();
  const copy = t.payrollRules.weeklyHours;

  if (!canManagePayroll(actor)) {
    return {
      status: "error",
      message: t.payrollRules.errors.FORBIDDEN,
      field: null,
    };
  }

  const countryCode = String(formData.get("countryCode") ?? "");
  const id = Number(formData.get("weeklyHoursId"));
  if (!isCountryCode(countryCode) || !Number.isInteger(id) || id <= 0) {
    return {
      status: "error",
      message: t.payrollRules.errors.fallback,
      field: null,
    };
  }

  const token = await getSessionToken();
  const result = await apiRequest(
    `/payroll/rules/${countryCode}/weekly-hours/${id}`,
    { method: "DELETE", token },
  );

  if (!result.ok) {
    if (result.status === 401) redirect("/login?reason=session_expired");
    return weeklyHoursFailure(result.error, t);
  }

  revalidatePath("/payroll-rules");

  return { status: "success", message: copy.removed, field: null };
}
