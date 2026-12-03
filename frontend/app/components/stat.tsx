import type { ReactElement, ReactNode } from "react";

export type StatProps = {
  label: ReactNode;
  value: string | number | ReactElement | null;
  comparison?: string;
  inline?: boolean;
};

export function Stat({ label, value, comparison, inline = false }: StatProps) {
  return (
    <span className={inline ? undefined : "flex min-w-0 flex-col gap-2"}>
      <span className={inline ? undefined : "text-xs text-muted"}>{label}</span>
      {inline && " "}
      <span className={inline ? "tabular-nums" : "text-base font-semibold tabular-nums text-ink"}>
        {value ?? "확인 불가"}
      </span>
      {comparison && <span className="block text-xs text-muted tabular-nums">{comparison}</span>}
    </span>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-x-6 gap-y-2">{children}</div>;
}
