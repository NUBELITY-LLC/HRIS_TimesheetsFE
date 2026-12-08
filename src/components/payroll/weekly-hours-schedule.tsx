"use client";

import { useActionState, useId, useState, type FormEvent } from "react";

import {
  AlertIcon,
  PlusIcon,
  SpinnerIcon,
  TrashIcon,
} from "@/components/icons";
import { useFeedbackSlot } from "@/components/ui/feedback-scope";
import { useConfirmedSubmit } from "@/components/ui/use-confirm";
import { useDictionary, useLocale } from "@/i18n/provider";
import { submitKeepingValues } from "@/lib/forms/submit";
import {
  addWeeklyHoursAction,
  removeWeeklyHoursAction,
} from "@/lib/payroll/actions";
import {
  DEFAULT_WEEKLY_HOURS,
  INITIAL_WEEKLY_HOURS_FORM_STATE,
  weeklyHoursAt,
  type LegalWeeklyHours,
  type WeeklyHoursEntry,
  type WeeklyHoursField,
  type WeeklyHoursFormState,
} from "@/lib/payroll/pay-terms";
import { todayISO } from "@/lib/reports/range";
import {
  addDays,
  formatShortDate,
  fromISODate,
  toISODate,
} from "@/lib/timesheets/week";

const INPUT_CLASS =
  "rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink transition-colors focus:border-brand-600 focus:ring-2 focus:ring-brand-100 focus:outline-none disabled:bg-surface-muted disabled:text-ink-muted aria-invalid:border-danger-600";

const LABEL_CLASS =
  "block text-[10px] font-semibold tracking-wide text-ink-muted uppercase";

const HOURS_PATTERN = /^\d{1,3}([.,]\d{1,2})?$/;
const WEEKLY_HOURS_MAX = 168;

type RowStatus = "CURRENT" | "SCHEDULED" | "PAST";

const STATUS_CLASS: Record<RowStatus, string> = {
  CURRENT: "bg-success-50 text-success-700",
  SCHEDULED: "bg-brand-50 text-brand-700",
  PAST: "bg-surface-muted text-ink-muted",
};

type Row = WeeklyHoursEntry & { until: string | null; status: RowStatus };

type FieldError = { field: WeeklyHoursField | null; message: string };

function shiftISO(value: string, days: number): string {
  const date = fromISODate(value);
  return date ? toISODate(addDays(date, days)) : value;
}

function byDate<T extends { effectiveFrom: string }>(
  left: T,
  right: T,
): number {
  return left.effectiveFrom.localeCompare(right.effectiveFrom);
}

function buildRows(entries: WeeklyHoursEntry[], today: string): Row[] {
  const sorted = [...entries].sort(byDate);

  return sorted.map((entry, index) => {
    const next = sorted[index + 1];
    const until = next ? shiftISO(next.effectiveFrom, -1) : null;
    const status: RowStatus =
      entry.effectiveFrom > today
        ? "SCHEDULED"
        : until !== null && until < today
          ? "PAST"
          : "CURRENT";

    return { ...entry, until, status };
  });
}

function legalBreach(
  row: Row,
  legal: LegalWeeklyHours[],
): { from: string | null; max: number } | null {
  const atStart = weeklyHoursAt(legal, row.effectiveFrom);
  if (atStart && row.weeklyHours > atStart.weeklyHours) {
    return { from: null, max: atStart.weeklyHours };
  }

  const later = legal
    .filter(
      (item) =>
        item.effectiveFrom > row.effectiveFrom &&
        (row.until === null || item.effectiveFrom <= row.until) &&
        row.weeklyHours > item.weeklyHours,
    )
    .sort(byDate)[0];

  return later ? { from: later.effectiveFrom, max: later.weeklyHours } : null;
}

function RemoveWeeklyHours({
  countryCode,
  row,
}: {
  countryCode: string;
  row: Row;
}) {
  const t = useDictionary();
  const locale = useLocale();
  const [state, formAction, isPending] = useActionState(
    removeWeeklyHoursAction,
    INITIAL_WEEKLY_HOURS_FORM_STATE,
  );
  const feedback = useFeedbackSlot();
  const { guard, dialog } = useConfirmedSubmit();
  const label = t.payrollRules.weeklyHours.removeLabel(
    row.weeklyHours,
    formatShortDate(row.effectiveFrom, locale),
  );

  return (
    <form
      onSubmit={submitKeepingValues(
        feedback.track(formAction),
        guard({
          title: t.confirmations.removeWeeklyHours.title,
          body: t.confirmations.removeWeeklyHours.body,
          confirmLabel: t.confirmations.removeWeeklyHours.confirm,
          tone: "danger",
        }),
      )}
      className="flex items-center gap-2"
    >
      {dialog}
      <input type="hidden" name="countryCode" value={countryCode} />
      <input type="hidden" name="weeklyHoursId" value={row.id} />
      {feedback.visible && state.status === "error" && state.message ? (
        <span role="alert" className="text-xs text-danger-600">
          {state.message}
        </span>
      ) : null}
      <button
        type="submit"
        disabled={isPending}
        title={label}
        aria-label={label}
        className="grid size-8 place-items-center rounded-md text-ink-muted transition-colors hover:bg-danger-50 hover:text-danger-600 focus-visible:ring-2 focus-visible:ring-brand-100 focus-visible:outline-none disabled:opacity-50"
      >
        {isPending ? (
          <SpinnerIcon className="size-4 animate-spin" />
        ) : (
          <TrashIcon className="size-4" />
        )}
      </button>
    </form>
  );
}

function NewLimitForm({
  countryCode,
  legal,
  today,
  state,
  showServerState,
  formAction,
  isPending,
}: {
  countryCode: string;
  legal: LegalWeeklyHours[];
  today: string;
  state: WeeklyHoursFormState;
  showServerState: boolean;
  formAction: (data: FormData) => void;
  isPending: boolean;
}) {
  const t = useDictionary();
  const copy = t.payrollRules.weeklyHours;
  const { guard, dialog } = useConfirmedSubmit();
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [hours, setHours] = useState("");
  const [submitError, setSubmitError] = useState<FieldError | null>(null);
  const [dismissedState, setDismissedState] =
    useState<WeeklyHoursFormState | null>(null);
  const baseId = useId();
  const ids = {
    heading: `${baseId}-heading`,
    effectiveFrom: `${baseId}-from`,
    weeklyHours: `${baseId}-hours`,
    hint: `${baseId}-hint`,
    error: `${baseId}-error`,
  };

  const legalMax = fromISODate(effectiveFrom)
    ? (weeklyHoursAt(legal, effectiveFrom)?.weeklyHours ?? null)
    : null;
  const trimmedHours = hours.trim();
  const numericHours = HOURS_PATTERN.test(trimmedHours)
    ? Number(trimmedHours.replace(",", "."))
    : null;
  const overMax =
    legalMax !== null && numericHours !== null && numericHours > legalMax;

  const serverError: FieldError | null =
    showServerState &&
    state !== dismissedState &&
    state.status === "error" &&
    state.message
      ? { field: state.field ?? null, message: state.message }
      : null;
  const error: FieldError | null =
    overMax && legalMax !== null
      ? { field: "weeklyHours", message: copy.maxError(legalMax) }
      : (submitError ?? serverError);

  const describedBy = (field: WeeklyHoursField, hint?: string) =>
    [hint, error?.field === field ? ids.error : null]
      .filter(Boolean)
      .join(" ") || undefined;

  const editField = () => {
    setSubmitError(null);
    setDismissedState(state);
  };

  const validate = (event: FormEvent<HTMLFormElement>) => {
    const fail = (field: WeeklyHoursField, message: string) => {
      event.preventDefault();
      setSubmitError({ field, message });
    };

    if (!fromISODate(effectiveFrom)) {
      return fail("effectiveFrom", copy.effectiveFromRequired);
    }
    if (effectiveFrom <= today) return fail("effectiveFrom", copy.futureDate);
    if (
      numericHours === null ||
      numericHours < 1 ||
      numericHours > WEEKLY_HOURS_MAX
    ) {
      return fail(
        "weeklyHours",
        t.payrollRules.errors.range(copy.hours, 1, WEEKLY_HOURS_MAX),
      );
    }
    if (overMax && legalMax !== null) {
      return fail("weeklyHours", copy.maxError(legalMax));
    }

    setSubmitError(null);
  };

  const confirmGuard = guard({
    title: t.confirmations.addWeeklyHours.title,
    body: t.confirmations.addWeeklyHours.body,
    confirmLabel: t.confirmations.addWeeklyHours.confirm,
  });

  return (
    <form
      aria-labelledby={ids.heading}
      onSubmit={submitKeepingValues(formAction, (event) => {
        validate(event);
        if (!event.defaultPrevented) confirmGuard(event);
      })}
      className="space-y-3 border-t border-line pt-4"
      noValidate
    >
      {dialog}
      <h3 id={ids.heading} className="text-sm font-semibold text-ink">
        {copy.newLimit}
      </h3>
      <input type="hidden" name="countryCode" value={countryCode} />

      <div className="flex flex-wrap items-start gap-3">
        <div className="space-y-1">
          <label htmlFor={ids.effectiveFrom} className={LABEL_CLASS}>
            {copy.effectiveFrom}
          </label>
          <input
            id={ids.effectiveFrom}
            name="effectiveFrom"
            type="date"
            min={shiftISO(today, 1)}
            required
            value={effectiveFrom}
            onChange={(event) => {
              setEffectiveFrom(event.target.value);
              editField();
            }}
            disabled={isPending}
            aria-invalid={error?.field === "effectiveFrom" || undefined}
            aria-describedby={describedBy("effectiveFrom")}
            className={`w-44 ${INPUT_CLASS}`}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor={ids.weeklyHours} className={LABEL_CLASS}>
            {copy.hours}
          </label>
          <input
            id={ids.weeklyHours}
            name="weeklyHours"
            type="text"
            inputMode="decimal"
            maxLength={6}
            required
            value={hours}
            onChange={(event) => {
              setHours(event.target.value);
              editField();
            }}
            disabled={isPending}
            aria-invalid={error?.field === "weeklyHours" || undefined}
            aria-describedby={describedBy(
              "weeklyHours",
              legalMax !== null ? ids.hint : undefined,
            )}
            className={`w-28 tabular-nums ${INPUT_CLASS}`}
          />
          {legalMax !== null ? (
            <p id={ids.hint} className="text-xs text-ink-muted">
              {copy.maxHint(legalMax)}
            </p>
          ) : null}
        </div>

        <div className="space-y-1">
          <span aria-hidden="true" className={`invisible ${LABEL_CLASS}`}>
            {copy.hours}
          </span>
          <button
            type="submit"
            disabled={isPending || overMax}
            className="flex h-[38px] items-center gap-1.5 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-700 focus-visible:ring-2 focus-visible:ring-brand-100 focus-visible:outline-none disabled:opacity-50"
          >
            {isPending ? (
              <SpinnerIcon className="size-4 animate-spin" />
            ) : (
              <PlusIcon className="size-4" />
            )}
            {copy.add}
          </button>
        </div>
      </div>

      {error ? (
        <p
          id={ids.error}
          role="alert"
          className="flex items-center gap-1.5 text-xs text-danger-600"
        >
          <AlertIcon className="size-3.5 shrink-0" />
          {error.message}
        </p>
      ) : null}
      {showServerState && state.status === "success" && state.message ? (
        <p role="status" className="text-xs text-success-700">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

export function WeeklyHoursSchedule({
  countryCode,
  entries,
  legal,
}: {
  countryCode: string;
  entries: WeeklyHoursEntry[];
  legal: LegalWeeklyHours[];
}) {
  const t = useDictionary();
  const copy = t.payrollRules.weeklyHours;
  const locale = useLocale();
  const [state, formAction, isPending] = useActionState(
    addWeeklyHoursAction,
    INITIAL_WEEKLY_HOURS_FORM_STATE,
  );
  const feedback = useFeedbackSlot();
  const [seenState, setSeenState] = useState(state);
  const [formKey, setFormKey] = useState(0);
  const headingId = useId();

  if (state !== seenState) {
    setSeenState(state);
    if (state.status === "success") setFormKey((current) => current + 1);
  }

  const today = todayISO();
  const rows = buildRows(entries, today);
  const currentHours =
    weeklyHoursAt(entries, today)?.weeklyHours ?? DEFAULT_WEEKLY_HOURS;
  const legalToday = weeklyHoursAt(legal, today)?.weeklyHours ?? null;
  const nextLegal = legal
    .filter((item) => item.effectiveFrom > today)
    .sort(byDate)[0];
  const limitOnNextLegal = nextLegal
    ? (weeklyHoursAt(entries, nextLegal.effectiveFrom)?.weeklyHours ??
      DEFAULT_WEEKLY_HOURS)
    : null;
  const legalDrop =
    nextLegal &&
    limitOnNextLegal !== null &&
    limitOnNextLegal > nextLegal.weeklyHours
      ? nextLegal
      : null;
  const date = (value: string) => formatShortDate(value, locale);

  return (
    <section
      aria-labelledby={headingId}
      className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-muted px-5 py-3.5">
        <h2 id={headingId} className="text-sm font-semibold text-ink">
          {copy.title}
        </h2>
        <dl className="flex items-center gap-4 text-xs">
          <div className="flex items-baseline gap-1.5">
            <dt className="text-ink-muted">{copy.current}</dt>
            <dd className="font-semibold text-ink tabular-nums">
              {copy.hoursValue(currentHours)}
            </dd>
          </div>
          {legalToday !== null ? (
            <div className="flex items-baseline gap-1.5">
              <dt className="text-ink-muted">{copy.legalMax}</dt>
              <dd className="font-semibold text-ink tabular-nums">
                {copy.hoursValue(legalToday)}
              </dd>
            </div>
          ) : null}
        </dl>
      </div>

      <div className="space-y-4 p-5">
        {legalDrop ? (
          <p className="flex items-start gap-2 rounded-lg border border-warn-200 bg-warn-50 px-3 py-2.5 text-sm text-warn-700">
            <AlertIcon className="mt-0.5 size-4 shrink-0" />
            {copy.legalDrop(
              date(legalDrop.effectiveFrom),
              legalDrop.weeklyHours,
            )}
          </p>
        ) : null}

        {rows.length ? (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {rows.map((row) => {
              const muted = row.status === "PAST";
              const breach = muted ? null : legalBreach(row, legal);

              return (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
                >
                  <span
                    className={`w-14 shrink-0 text-base font-semibold tabular-nums ${
                      muted ? "text-ink-muted" : "text-ink"
                    }`}
                  >
                    {copy.hoursValue(row.weeklyHours)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm ${muted ? "text-ink-muted" : "text-ink-soft"}`}
                    >
                      {row.until
                        ? copy.range(date(row.effectiveFrom), date(row.until))
                        : copy.since(date(row.effectiveFrom))}
                    </p>
                    {breach ? (
                      <p className="mt-0.5 flex items-center gap-1 text-xs font-medium text-danger-700">
                        <AlertIcon className="size-3.5 shrink-0" />
                        {breach.from
                          ? copy.exceedsFrom(date(breach.from), breach.max)
                          : copy.exceeds(breach.max)}
                      </p>
                    ) : null}
                  </div>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_CLASS[row.status]}`}
                  >
                    {copy.status[row.status]}
                  </span>
                  {row.status === "SCHEDULED" ? (
                    <RemoveWeeklyHours countryCode={countryCode} row={row} />
                  ) : (
                    <span aria-hidden="true" className="size-8" />
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rounded-lg border border-dashed border-line px-4 py-3 text-sm text-ink-muted">
            {copy.empty}
          </p>
        )}

        <NewLimitForm
          key={formKey}
          countryCode={countryCode}
          legal={legal}
          today={today}
          state={state}
          showServerState={feedback.visible}
          formAction={feedback.track(formAction)}
          isPending={isPending}
        />
      </div>
    </section>
  );
}
