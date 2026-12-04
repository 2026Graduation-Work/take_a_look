"use client";

import Link from "next/link";
import { useState } from "react";
import { useStockSearch } from "./use-stock-search";

// 국내 ETF 운용사 상표로 시작하거나 ETF, ETN이 들어간 검색어. 결과가 없을 때 안내 문구만 바꾼다(#552)
const FUND_QUERY = /^(kodex|tiger|ace|sol|rise|kbstar|hanaro|arirang|plus|kosef|kiwoom|timefolio|koact|1q)(?![a-z])|etf|etn/;

export default function StockSearch({ query, onQueryChange }: { query: string; onQueryChange: (value: string) => void }) {
  const { matches, loaded } = useStockSearch(query);
  const [open, setOpen] = useState(false);
  const keyword = query.trim().toLowerCase();

  return (
    <div
      className="relative w-full min-w-0 sm:max-w-[280px]"
      onFocus={() => setOpen(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => event.key === "Escape" && setOpen(false)}
    >
      <input
        type="search"
        value={query}
        onChange={(event) => {
          onQueryChange(event.target.value);
          setOpen(true);
        }}
        placeholder="종목명 또는 코드 검색"
        aria-label="종목 검색"
        className="box-border h-11 w-full min-w-0 rounded-md bg-track px-4 text-sm text-ink outline-none focus:bg-white focus:ring-2 focus:ring-brand/30"
      />
      {open && matches.length > 0 && (
        <ul aria-label="종목 검색 결과" className="glass absolute inset-x-0 top-12 z-50 m-0 list-none overflow-hidden rounded-md bg-white/90 p-0 py-1">
          {matches.map(({ code, name }) => (
            <li key={code}>
              <Link
                href={`/stocks/${code}`}
                className="flex min-h-11 items-center justify-between gap-3 px-4 text-sm text-ink hover:bg-field hover:no-underline"
              >
                <span className="truncate">{name}</span>
                <span className="flex-none text-xs text-muted tabular-nums">{code}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {open && keyword && loaded && matches.length === 0 && (
        <p role="status" className="glass absolute inset-x-0 top-12 z-50 m-0 rounded-md bg-white/90 px-4 py-3 text-sm text-body">
          {FUND_QUERY.test(keyword) ? "ETF, ETN은 아직 다루지 않아요." : "찾는 종목이 없어요."} 현재는 코스피 종목만 제공해요.
        </p>
      )}
    </div>
  );
}
