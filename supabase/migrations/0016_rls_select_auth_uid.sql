-- RLS 정책의 auth.uid()를 (select auth.uid())로 감싼다. 행마다 함수를 부르지 않고 문장마다 한 번 계산한다.
-- 정책 이름, 명령, 대상 역할, 조건의 뜻은 그대로다(ALTER POLICY는 USING과 WITH CHECK만 바꾼다).
-- 참고: Supabase 문서 "RLS Performance and Best Practices"(Call functions with select), docs/perf/2026-12-baseline.md 3번.
-- 0008 delete_my_account()의 auth.uid()는 정책이 아니라 함수 안에서 한 번 부르므로 그대로 둔다.

alter policy users_owner_select on public.users
  using ((select auth.uid()) = auth_user_id);
alter policy users_owner_insert on public.users
  with check ((select auth.uid()) = auth_user_id);
alter policy users_owner_update on public.users
  using ((select auth.uid()) = auth_user_id)
  with check ((select auth.uid()) = auth_user_id);

alter policy ips_profiles_owner_select on public.ips_profiles
  using (
    exists (
      select 1 from public.users as app_user
      where app_user.id = ips_profiles.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );
alter policy ips_profiles_owner_insert on public.ips_profiles
  with check (
    exists (
      select 1 from public.users as app_user
      where app_user.id = ips_profiles.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );
alter policy ips_profiles_owner_update on public.ips_profiles
  using (
    exists (
      select 1 from public.users as app_user
      where app_user.id = ips_profiles.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.users as app_user
      where app_user.id = ips_profiles.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );

alter policy avoided_assets_owner_select on public.avoided_assets
  using (
    exists (
      select 1 from public.users as app_user
      where app_user.id = avoided_assets.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );
alter policy avoided_assets_owner_insert on public.avoided_assets
  with check (
    exists (
      select 1 from public.users as app_user
      where app_user.id = avoided_assets.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );
alter policy avoided_assets_owner_update on public.avoided_assets
  using (
    exists (
      select 1 from public.users as app_user
      where app_user.id = avoided_assets.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.users as app_user
      where app_user.id = avoided_assets.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );

alter policy portfolio_holdings_owner_select on public.portfolio_holdings
  using (
    exists (
      select 1 from public.users as app_user
      where app_user.id = portfolio_holdings.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );
alter policy portfolio_holdings_owner_insert on public.portfolio_holdings
  with check (
    exists (
      select 1 from public.users as app_user
      where app_user.id = portfolio_holdings.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );
alter policy portfolio_holdings_owner_update on public.portfolio_holdings
  using (
    exists (
      select 1 from public.users as app_user
      where app_user.id = portfolio_holdings.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.users as app_user
      where app_user.id = portfolio_holdings.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );

alter policy watchlist_owner_select on public.watchlist
  using (
    exists (
      select 1 from public.users as app_user
      where app_user.id = watchlist.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );
alter policy watchlist_owner_insert on public.watchlist
  with check (
    exists (
      select 1 from public.users as app_user
      where app_user.id = watchlist.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );
alter policy watchlist_owner_update on public.watchlist
  using (
    exists (
      select 1 from public.users as app_user
      where app_user.id = watchlist.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.users as app_user
      where app_user.id = watchlist.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );

alter policy stock_notes_owner_all on public.stock_notes
  using (
    exists (
      select 1 from public.users as app_user
      where app_user.id = stock_notes.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.users as app_user
      where app_user.id = stock_notes.user_id
        and app_user.auth_user_id = (select auth.uid())
    )
  );
