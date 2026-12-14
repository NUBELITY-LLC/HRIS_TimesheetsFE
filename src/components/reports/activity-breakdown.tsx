"use client";

import {
  setShowActivities,
  useShowActivities,
} from "@/lib/reports/show-activities";

import { SWITCH_CLASS, SwitchTrack } from "./switch-track";

export function ActivityBreakdownSwitch({ label }: { label: string }) {
  const showAll = useShowActivities();

  return (
    <button
      type="button"
      role="switch"
      aria-checked={showAll}
      onClick={() => setShowActivities(!showAll)}
      className={SWITCH_CLASS}
    >
      <span>{label}</span>
      <SwitchTrack on={showAll} />
    </button>
  );
}

export function DayBreakdownRows({ children }: { children: React.ReactNode }) {
  return useShowActivities() ? <>{children}</> : null;
}
