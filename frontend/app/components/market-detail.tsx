"use client";

import { useEffect, useId, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { READING_START_EVENT } from "@/lib/evidence-reading";

// 시장 막대가 가로 스크롤(overflow)이라 absolute는 잘린다 → 열 때 트리거 위치로 fixed 좌표를 계산한다.
// 헤더의 backdrop-filter가 fixed의 기준 상자가 되므로 설명은 body로 portal한다.
export default function MarketDetail({
  label,
  children,
  title = "시장 흔들림 설명",
  className = "flex-none lg:ml-auto",
  hover = false,
}: {
  label: ReactNode;
  children: ReactNode;
  title?: string;
  className?: string;
  hover?: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // 닫을 때 120ms 사라지는 모션이 끝날 때까지 남긴다(.pop-in[data-closing]의 animationend에서 뗀다)
  const [rendered, setRendered] = useState(false);
  if (open && !rendered) setRendered(true);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedByHover = useRef(false);
  const cancelClose = () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
  };
  const leave = () => {
    if (!hover) return;
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), 150);
  };
  const enter = (event: ReactPointerEvent) => {
    if (!hover || event.pointerType !== "mouse") return;
    cancelClose();
    openedByHover.current = true;
    setOpen(true);
  };
  useEffect(() => () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
  }, []);
  const [position, setPosition] = useState({ top: 0, left: 0 });

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = trigger.current!.getBoundingClientRect();
      const width = Math.min(320, window.innerWidth - 32);
      setPosition({ top: rect.bottom + 8, left: Math.max(16, Math.min(rect.left, window.innerWidth - width - 16)) });
    };
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!root.current?.contains(target) && !panel.current?.contains(target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    const readingStart = () => { cancelClose(); setOpen(false); };
    document.addEventListener(READING_START_EVENT, readingStart);
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener(READING_START_EVENT, readingStart);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={root} className={className} onPointerEnter={enter} onPointerLeave={leave}>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          cancelClose();
          const keepOpen = hover && openedByHover.current;
          openedByHover.current = false;
          setOpen(current => keepOpen || !current);
        }}
        className="flex min-h-11 min-w-11 items-center justify-center whitespace-nowrap text-xs text-body"
      >
        {label}
      </button>
      {rendered &&
        createPortal(
          <div
            ref={panel}
            data-closing={open ? undefined : ""}
            inert={!open}
            onAnimationEnd={() => { if (!open) setRendered(false); }}
            onPointerEnter={enter}
            onPointerLeave={leave}
            id={id}
            role="region"
            aria-label={title}
            style={{ top: position.top, left: position.left }}
            className="pop-in glass fixed z-50 w-[min(320px,calc(100vw-32px))] rounded-md bg-white/90 p-4 text-xs text-body"
          >
            {children}
          </div>,
          document.body,
        )}
    </div>
  );
}
