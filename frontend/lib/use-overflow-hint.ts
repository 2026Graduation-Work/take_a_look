"use client";

import { useCallback, useRef } from "react";

// 가로로 넘치는 줄의 오른쪽에 더 있다는 단서(globals.css [data-more]). 끝까지 밀면 사라진다.
// 콜백 ref라 데이터를 받은 뒤 늦게 그려지는 줄에도 붙는다
export function useOverflowHint<T extends HTMLElement>() {
  const cleanup = useRef<() => void>(undefined);
  return useCallback((element: T | null) => {
    cleanup.current?.();
    cleanup.current = undefined;
    if (!element) return;
    const update = () => element.toggleAttribute("data-more", element.scrollLeft + element.clientWidth < element.scrollWidth - 1);
    update();
    element.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    cleanup.current = () => {
      element.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);
}
