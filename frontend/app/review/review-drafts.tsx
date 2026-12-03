"use client";

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import { AUTH_UPDATED_EVENT } from "@/lib/auth";
import { STORAGE_KEYS } from "@/lib/storage-keys";

type FormName = "decision" | "review" | "price";
type Fields = Readonly<Partial<Record<string, string>>>;
type Drafts = Partial<Record<FormName, Fields>>;

const EMPTY_FIELDS: Fields = {};
const EMPTY_DRAFTS: Drafts = {};
const draftsByPage = new Map<string, Drafts>();
const listeners = new Set<() => void>();
let watchingAuth = false;

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  if (!watchingAuth) {
    watchingAuth = true;
    function clear() {
      draftsByPage.clear();
      notify();
    }
    window.addEventListener(AUTH_UPDATED_EVENT, clear);
    window.addEventListener("storage", (event) => {
      if (event.key === STORAGE_KEYS.demoSession || event.key === null) clear();
    });
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function read(page: string) {
  return draftsByPage.get(page) ?? EMPTY_DRAFTS;
}

function discard(page: string) {
  if (draftsByPage.delete(page)) notify();
}

export const PageDrafts = createContext({ page: "", drafts: EMPTY_DRAFTS });

export function useDraftProtection(page: string) {
  const drafts = useSyncExternalStore(subscribe, () => read(page), () => EMPTY_DRAFTS);
  const dirty = Object.keys(drafts).length > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const confirmNavigation = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
        !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const { origin, pathname, search } = window.location;
      const destination = new URL(link.href);
      if (destination.origin !== origin || (destination.pathname === pathname && destination.search === search)) return;
      if (window.confirm("저장하지 않은 내용이 지워져요. 다른 화면으로 이동할까요?")) {
        discard(page);
      } else {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", confirmNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", confirmNavigation, true);
    };
  }, [dirty, page]);
  return { page, drafts };
}

export function useDraft(form: FormName) {
  const { page, drafts } = useContext(PageDrafts);
  const fields = drafts[form] ?? EMPTY_FIELDS;

  function set(name: string, value: string) {
    const drafts = read(page);
    draftsByPage.set(page, { ...drafts, [form]: { ...drafts[form], [name]: value } });
    notify();
  }

  function clear() {
    const drafts = read(page);
    if (drafts[form] !== fields) return;
    const remaining = { ...drafts };
    delete remaining[form];
    if (Object.keys(remaining).length) draftsByPage.set(page, remaining);
    else draftsByPage.delete(page);
    notify();
  }

  return { fields, set, clear, discardPage: () => discard(page) };
}

export const DraftFields = createContext<Pick<ReturnType<typeof useDraft>, "fields" | "set"> | null>(null);

export function useDraftInput(name: string, initial = "") {
  const draft = useContext(DraftFields);
  return {
    name,
    value: draft?.fields[name] ?? initial,
    onChange: (event: { currentTarget: { value: string } }) => draft?.set(name, event.currentTarget.value),
  };
}
