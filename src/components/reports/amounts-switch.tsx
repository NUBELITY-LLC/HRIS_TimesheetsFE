import Link from "next/link";

import { SWITCH_CLASS, SwitchTrack } from "./switch-track";

export function AmountsSwitch({
  label,
  href,
  on,
}: {
  label: string;
  href: string;
  on: boolean;
}) {
  return (
    <Link
      href={href}
      role="switch"
      aria-checked={on}
      scroll={false}
      replace
      className={SWITCH_CLASS}
    >
      <span>{label}</span>
      <SwitchTrack on={on} />
    </Link>
  );
}
