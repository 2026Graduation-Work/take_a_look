"use client";

import Link from "next/link";
import { useState } from "react";
import { useStockSearch } from "./use-stock-search";

// 국내 ETF 운용사 상표로 시작하거나 ETF, ETN이 들어간 검색어. 결과가 없을 때 안내 문구만 바꾼다(#552)
// 결과가 0개일 때 검색어 모양만 보고 아직 다루지 않는 상품군을 알린다(외부 호출 없음, #552 #593). 위에서부터 먼저 맞는 것
const UNSUPPORTED: [RegExp, string][] = [
  [/^(kodex|tiger|ace|sol|rise|kbstar|hanaro|arirang|plus|kosef|kiwoom|timefolio|koact|1q)(?![a-z])|etf|etn/, "ETF, ETN은"],
  [/코인|비트코인|이더리움|리플|솔라나|도지|가상자산|암호화폐|^(btc|eth|xrp|sol|doge)$/, "가상자산은"],
  [/채권|국채|국고채|회사채|공사채|금융채/, "채권은"],
  [/펀드|tdf/, "펀드는"],
  [/els|dls|elw|선물|옵션/, "ELS, ELW, 선물, 옵션은"],
  [/^[a-z]{1,5}(\.[a-z]{1,2})?$/, "해외 주식은"],
];

function unsupportedLabel(keyword: string) {
  return UNSUPPORTED.find(([pattern]) => pattern.test(keyword))?.[1];
}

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
          {unsupportedLabel(keyword) ? `${unsupportedLabel(keyword)} 아직 다루지 않아요.` : "찾는 종목이 없어요."} 현재는 코스피 종목만 제공해요.
        </p>
      )}
    </div>
  );
}
