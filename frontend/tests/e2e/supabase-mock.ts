import type { Page, Route } from "@playwright/test";

export const SUPABASE_URL = process.env.PLAYWRIGHT_SUPABASE_URL ?? "http://127.0.0.1:54321";

interface MockUser {
  id: string;
  name?: string;
  email: string;
  password: string;
}

function session(user: MockUser) {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: `access-${user.id}`,
    refresh_token: `refresh-${user.id}`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: now + 3600,
    user: authUser(user),
  };
}

function authUser(user: MockUser) {
  return {
    id: user.id,
    aud: "authenticated",
    role: "authenticated",
    email: user.email,
    app_metadata: { provider: "email" },
    user_metadata: user.name ? { full_name: user.name } : {},
    created_at: new Date().toISOString(),
  };
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

// profile을 주면 "준비됨" 상태, 없으면 설문 필요 상태.
export async function mockSupabaseAuth(
  page: Page,
  { profile, notesTableMissing = false }: { profile?: unknown; notesTableMissing?: boolean } = {},
) {
  const users = new Map<string, MockUser>();
  let current: MockUser | null = null;
  const calls: string[] = [];
  const tables: Record<string, Map<string, Record<string, unknown>>> = { watchlist: new Map(), stock_notes: new Map(), portfolio_holdings: new Map() };
  const holdingErrors = { read: false, upsert: false, remove: false };

  await page.route(`${SUPABASE_URL}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    calls.push(`${request.method()} ${url.pathname}`);
    if (url.pathname === "/auth/v1/signup") {
      const { email, password, data } = request.postDataJSON() as { email: string; password: string; data?: { full_name?: string } };
      const user = { id: `user-${users.size + 1}`, email, password, name: data?.full_name };
      users.set(email, user);
      current = user;
      return json(route, session(user));
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
      const { email, password } = request.postDataJSON() as { email: string; password: string };
      const user = users.get(email);
      if (!user || user.password !== password) {
        return json(route, { error: "invalid_grant", error_description: "Invalid login credentials" }, 400);
      }
      current = user;
      return json(route, session(user));
    }
    if (url.pathname === "/auth/v1/user") {
      return current ? json(route, authUser(current)) : json(route, { message: "no user" }, 401);
    }
    if (url.pathname === "/auth/v1/logout") {
      current = null;
      return route.fulfill({ status: 204 });
    }
    if (url.pathname === "/rest/v1/rpc/delete_my_account") {
      if (current) users.delete(current.email);
      current = null;
      return route.fulfill({ status: 204 });
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      const method = request.method();
      if (table === "users" && method === "GET") {
        return json(route, profile && current ? [{ id: `app-${current.id}`, display_name: "테스터" }] : []);
      }
      if (table === "ips_profiles" && method === "GET") {
        // 실제 DB처럼 저장 때 채우는 열(save-profile.ts)을 함께 돌려준다. surveyed_at은 NOT NULL
        const payload = profile as { timestamp: string; investor_profile: { profile_type: string }; style_axes: unknown } | undefined;
        return json(route, payload ? [{
          surveyed_at: payload.timestamp,
          profile_type: payload.investor_profile.profile_type,
          max_risk_tier: payload.investor_profile.profile_type === "stable" ? 4 : 2,
          style_axes: payload.style_axes,
          profile_payload: payload,
        }] : []);
      }
      if (table === "stocks" && method === "GET") return json(route, [{ code: "005935", name: "삼성전자우" }, { code: "000660", name: "SK하이닉스" }]);
      // 0006 마이그레이션 적용 전 DB: PostgREST가 모르는 테이블
      if (table === "stock_notes" && notesTableMissing) {
        return json(route, { code: "PGRST205", message: "Could not find the table 'public.stock_notes'" }, 404);
      }
      const rows = tables[table];
      if (rows) {
        const eq = (key: string) => url.searchParams.get(key)?.replace(/^eq\./, "");
        if (method === "GET") {
          if (table === "portfolio_holdings" && holdingErrors.read) return json(route, { message: "holding read failed" }, 400);
          const active = eq("is_active");
          return json(route, [...rows.values()].filter((row) =>
            (active === undefined || String(row.is_active) === active) && (eq("user_id") === undefined || row.user_id === eq("user_id"))));
        }
        if (method === "POST") {
          if (table === "portfolio_holdings" && holdingErrors.upsert) return json(route, { message: "holding write failed" }, 503);
          const body = request.postDataJSON() as Record<string, unknown> | Record<string, unknown>[];
          for (const row of Array.isArray(body) ? body : [body]) rows.set(String(row.stock_code), { ...rows.get(String(row.stock_code)), ...row });
          return route.fulfill({ status: 201 });
        }
        if (method === "PATCH") {
          if (table === "portfolio_holdings" && holdingErrors.remove) return json(route, { message: "holding removal failed" }, 503);
          const excluded = url.searchParams.get("stock_code")?.match(/^not\.in\.\((.*)\)$/)?.[1].split(",") ?? [];
          for (const [key, row] of rows) {
            if (row.user_id === eq("user_id") && !excluded.includes(String(row.stock_code))) {
              rows.set(key, { ...row, ...request.postDataJSON() });
            }
          }
          return route.fulfill({ status: 204 });
        }
        if (method === "DELETE") {
          rows.delete(eq("stock_code") ?? "");
          return route.fulfill({ status: 204 });
        }
      }
      return json(route, method === "GET" ? [] : {});
    }
    return json(route, {});
  });
  return { calls, tables, holdingErrors };
}
