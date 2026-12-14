"use client";

import { useState, type CSSProperties } from "react";

export default function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  className = "",
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
  className?: string;
}) {
  // 흰 면은 사용자가 누른 뒤에만 미끄러진다(첫 화면에서 저장된 값으로 바뀔 때는 바로)
  const [touched, setTouched] = useState(false);
  const index = Math.max(0, options.findIndex(([id]) => id === value));
  return (
    <div
      role="tablist"
      aria-label={label}
      data-touched={touched || undefined}
      style={{ "--count": options.length, "--index": index } as CSSProperties}
      className={`segmented ${className}`}
    >
      <span aria-hidden className="segmented-thumb" />
      {options.map(([id, text]) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} onClick={() => { setTouched(true); onChange(id); }}>
          {text}
        </button>
      ))}
    </div>
  );
}
