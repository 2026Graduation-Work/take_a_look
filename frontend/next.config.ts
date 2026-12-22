import type { NextConfig } from "next";

// 화면 CSP는 처음 연 문서 것이 화면 이동 내내 쓰이므로 화면마다 다르게 두지 않는다.
const SUPABASE = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const dev = process.env.NODE_ENV !== "production";

const PAGE_CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "worker-src 'self'",
  `connect-src 'self' ${SUPABASE} ${SUPABASE.replace(/^https/, "wss")}${dev ? " ws:" : ""}`,
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const headers = (csp: string) => [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: headers(PAGE_CSP) }];
  },
  // 전용 개발 페이지를 운영에서 없는 경로로 돌려 스트리밍 응답에도 404를 보장한다.
  async rewrites() {
    return dev ? [] : {
      beforeFiles: ["/lab/backtest"].map((source) => ({ source, destination: "/_dev-only-not-found" })),
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
