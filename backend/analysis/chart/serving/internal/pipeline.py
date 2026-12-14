import hashlib
import io
import json
import os
import re
import time
from datetime import datetime, timedelta
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

import lightgbm as lgb
import pandas as pd
import yaml
from shared.data.calendar import scheduled_sessions
from shared.data.providers import KrxResponseError
from shared.settings import serving_root

from .calendar import refresh_krx_trading_days
from .distribution import SampleIndex
from .features import BUILDER_ID, build_feature_frame
from .flows import collect_flows
from .hashing import canonical_hash, sha256_file
from .inference import infer_batch
from .pack import config_path, feature_cache_key, load_pack
from .prices import (
    HISTORY_SIZE,
    PRICE_BASIS_INCONSISTENT,
    PriceBasisError,
    fetch_prices,
    merge_price_history,
    price_snapshot,
)
from .progress import report
from .snapshot import build_snapshot, unavailable_snapshot
from .storage import SupabaseStore

KST = ZoneInfo("Asia/Seoul")
PRICE_REBASE_PENDING = "price_rebase_pending"
VERIFIED_PRICE_FROM = "event_basis_verified_from"


def official_day(requested=None):
    now = datetime.now(KST)
    day = pd.Timestamp(requested).date() if requested else (now.date() if now.hour >= 18 else now.date() - timedelta(days=1))
    if day > now.date() or (day == now.date() and now.hour < 18):
        raise ValueError("Requested daily data is not confirmed yet")
    return day.isoformat()


def fetch_universe(as_of, code=None):
    """pack 학습 범위 밖(리츠·인프라 등)은 빼고 로그에 남긴다."""
    from shared.data import metadata, providers

    if code:
        return metadata.fetch_current_universe(as_of, code=code, root=serving_root() / "cache/listings")
    listed = set(providers.krx.get_market_ticker_list(as_of.replace("-", ""), market="KOSPI"))
    if not 500 <= len(listed) <= 1200:
        raise ValueError("Invalid KOSPI universe size")
    verified = metadata.load_metadata({"start_date": "1900-01-01", "markets": ["KOSPI"], "include_delisted": False}, as_of)
    rows = verified.loc[verified.Code.isin(listed), ["Code", "ListingDate"]].drop_duplicates("Code").copy()
    dropped = sorted(listed - set(rows.Code))
    print(json.dumps({"event": "universe_outside_training_scope", "as_of": as_of, "count": len(dropped),
                      "codes": dropped}), flush=True)
    if not 500 <= len(rows) <= 1200:
        raise ValueError("Invalid KOSPI universe size after listing verification")
    rows["ListingDate"] = pd.to_datetime(rows.ListingDate, errors="coerce")
    if rows.ListingDate.isna().any() or rows.ListingDate.gt(pd.Timestamp(as_of)).any():
        raise ValueError("Current universe has invalid or future listing intervals")
    rows["Name"] = [providers.krx.get_market_ticker_name(item) for item in rows.Code]
    if not rows.Code.str.fullmatch(r"[0-9A-Z]{6}").all() or not rows.Name.astype(str).str.strip().all():
        raise ValueError("Invalid KOSPI universe")
    return rows[["Code", "Name", "ListingDate"]].sort_values("Code").reset_index(drop=True)


def frame_hash(frame):
    buffer = io.BytesIO()
    frame.to_parquet(buffer, index=False)
    return hashlib.sha256(buffer.getvalue()).hexdigest()


def _retry_fetch(code, start, as_of):
    # KRX sometimes serves HTML even with HTTP 200. Retry bounded reads;
    # exhausted transport/auth errors still abort publication.
    for attempt in range(3):
        try:
            return fetch_prices(code, start, as_of)
        except KrxResponseError:
            if attempt == 2:
                raise
            report("price_retry", code=code, attempt=attempt + 1, error_type="KrxResponseError")
            time.sleep(10 * (attempt + 1))


def collect(as_of, store, *, pack, golden_sha256, replay=False, code=None, historical_test=False):
    start = "2016-01-01"
    recent_start = (pd.Timestamp(as_of) - pd.Timedelta(240, unit="D")).date().isoformat()
    if replay:
        universe = store.load_universe(as_of)
        if universe.empty:
            raise ValueError("Historical date lacks an archived universe")
        days = store.load_calendar(as_of)
        if pd.Timestamp(as_of).date() not in days:
            return None
    else:
        days = refresh_krx_trading_days(start, as_of)
        if pd.Timestamp(as_of).date() not in days:
            return None
        universe = fetch_universe(as_of, code=code)
        if not historical_test:
            store.save_calendar(as_of, days)
            store.save_universe(as_of, universe)
    sessions = pd.DatetimeIndex(pd.to_datetime(sorted(days)))
    if universe.Code.duplicated().any():
        raise ValueError("Duplicate archived universe")
    flow, flow_report = (pd.DataFrame(), {"mode": "archived_inputs"}) if replay else collect_flows(days, store)
    frames, unavailable, raw_hashes, price_archives = {}, {}, {}, {}
    archive_builder = BUILDER_ID + "_" + feature_cache_key(golden_sha256)[:16]
    legacy_digest = pack.get("processing_contract", {}).get("sha256") or ""
    for row in universe.itertuples():
        code = row.Code
        try:
            basis_from = None
            if replay:
                archived = store.load_raw_prices(code, as_of)
                if archived is None:
                    raise ValueError(f"Corrected raw input archive absent for {code}/{as_of}")
                if archived.empty or archived.Date.max().date().isoformat() != as_of:
                    raise ValueError(f"Historical inputs absent for {code}/{as_of}")
                raw = archived
                listing_sessions = sessions if len(raw) >= HISTORY_SIZE else sessions[sessions >= raw.Date.min()]
            else:
                listing = pd.to_datetime(getattr(row, "ListingDate", None))
                if pd.isna(listing):
                    raise ValueError(f"Verified listing interval absent for {code}")
                listing_sessions = sessions[sessions >= listing]
                stored_history = None if historical_test else store.load_price_history(code)
                pending = stored_history is not None and stored_history.attrs.get(PRICE_REBASE_PENDING) is True
                previous = stored_history
                if previous is not None:
                    previous = previous.loc[pd.to_datetime(previous.Date).ge(listing)].copy()
                    if previous.empty:
                        previous = None
                first = max(pd.Timestamp(start), listing).date().isoformat()
                request_start = first if previous is None else max(pd.Timestamp(recent_start), listing).date().isoformat()
                fresh = _retry_fetch(code, request_start, as_of)
                if fresh.empty or fresh.Date.max().date().isoformat() != as_of:
                    unavailable[code] = "price_not_confirmed_for_session"
                    continue
                ratio, basis_from = None, fresh.Date.min()
                if previous is not None:
                    previous = previous.loc[pd.to_datetime(previous.Date).le(pd.Timestamp(as_of))]
                    stored_bound = pd.to_datetime(previous.attrs.pop(VERIFIED_PRICE_FROM, None), errors="coerce")
                    try:
                        merged, ratio = merge_price_history(previous, fresh)
                    except PriceBasisError as exc:
                        unavailable[code] = PRICE_BASIS_INCONSISTENT
                        report("price_adjustment_basis", code=code, status="unavailable",
                               reason=PRICE_BASIS_INCONSISTENT, detail=str(exc))
                        continue
                    # A rescaled prefix is not the verified event basis; keep the old bound only when closes still match.
                    if ratio is None and pd.notna(stored_bound):
                        old_close = previous.set_index("Date").Close
                        new_close = fresh.set_index("Date").Close
                        overlap = old_close.index.intersection(new_close.index)
                        if not overlap.empty and old_close.loc[overlap].astype(float).eq(new_close.loc[overlap]).all():
                            basis_from = min(stored_bound, basis_from)
                    fresh = merged
                fresh = fresh.sort_values("Date").reset_index(drop=True)
                full_upsert = ratio is not None or pending
                if full_upsert and not pending:
                    # A partial DB write needs a full retry even if the provider returns to the stored basis.
                    pending_history = stored_history.copy(deep=False)
                    pending_history.attrs[PRICE_REBASE_PENDING] = True
                    store.save_price_history(code, pending_history)
                prices = fresh if full_upsert else fresh.loc[fresh.Date.ge(pd.Timestamp(recent_start))]
                store.upsert_prices(code, prices)
                raw = fresh
                raw["Code"] = code
                raw = raw.drop(columns=[c for c in raw if c.startswith(("Individual_", "Institution_", "Foreign_"))], errors="ignore")
                if not flow.empty:
                    raw = raw.merge(flow.loc[flow.Code.eq(code)].drop(columns="Code"),
                                    on="Date", how="left", validate="one_to_one")
                raw.attrs.pop(PRICE_REBASE_PENDING, None)
                if not historical_test:
                    stored = raw.copy(deep=False)
                    stored.attrs[VERIFIED_PRICE_FROM] = basis_from.date().isoformat()
                    store.save_price_history(code, stored)
                if full_upsert:
                    report("price_adjustment_basis", code=code, status="rebased", ratio=ratio if ratio is not None else 1.,
                           upsert_rows=len(prices), upsert_requests=(len(prices) + 499) // 500)
            raw = raw.sort_values("Date").reset_index(drop=True)
            if raw.empty or raw.Date.max().date().isoformat() != as_of:
                unavailable[code] = "price_not_confirmed_for_session"
                continue
            archived_digest = raw.attrs.get("input_sha256") if replay else None
            digest = archived_digest or frame_hash(raw)
            prices = price_snapshot(raw, as_of, listing_sessions, digest, replay=replay, basis_from=basis_from)
            if archived_digest:
                current = store.load_features(code, as_of, archive_builder, digest)
                if current is None and re.fullmatch(r"[a-f0-9]{64}", legacy_digest):
                    legacy_builder = BUILDER_ID + "_" + legacy_digest[:16]
                    current = store.load_features(code, as_of, legacy_builder, digest)
                if current is None:
                    raise ValueError(f"Archived compatible feature input absent for {code}/{as_of}")
            else:
                features = build_feature_frame(raw, days)
                current = features.loc[pd.to_datetime(features.Date).eq(pd.Timestamp(as_of))]
            if len(current) != 1 or not pd.notna(current.iloc[0].Sigma):
                unavailable[code] = "feature_row_missing"
                continue
            if not replay and not historical_test:
                archive = raw.tail(HISTORY_SIZE + 1).copy()
                archive.attrs = {"input_sha256": digest}
                if "event_basis" in prices:
                    archive.attrs["event_basis"] = prices["event_basis"]
                if hasattr(store, "save_raw_price_panel"):
                    price_archives[code] = archive
                else:
                    store.save_raw_prices(code, as_of, archive)
            if not replay and not hasattr(store, "upload_feature_panel"):
                store.upload_features(code, as_of, archive_builder, digest, current)
            frames[code] = (prices, current.iloc[0].to_dict(), current)
            raw_hashes[code] = digest
        except ValueError as exc:
            if replay:
                raise
            if not str(exc).startswith(("KRX prices unavailable", "Price providers exhausted:")):
                raise
            unavailable[code] = "price_source_unavailable"
    if not frames:
        raise ValueError("No confirmed stock inputs; previous batch retained")
    flow_report["complete_current_rows"] = sum(
        all(pd.notna(row.get(f"flow_{investor}_{window}"))
            for investor in ("individual", "institution", "foreign") for window in (1, 5, 20))
        for _, row, _ in frames.values())
    if price_archives:
        store.save_raw_price_panel(as_of, price_archives)
    if not replay and hasattr(store, "upload_feature_panel"):
        store.upload_feature_panel(as_of, archive_builder, raw_hashes, frames)
    return universe, frames, unavailable, raw_hashes, flow_report


def build_batch(as_of, pack, paths, universe, frames, unavailable, raw_hashes, flow_report=None):
    names = dict(zip(universe.Code, universe.Name))
    codes = sorted(names)
    batch_id = canonical_hash({"as_of": as_of, "pack_id": pack["pack_id"],
                               "output_policy": "winning_class_contribution_hist2_price_events_v3",
                               "builder": pack["feature_builder_id"], "names": names,
                               "raw_hashes": raw_hashes, "unavailable": unavailable,
                               "price_outputs": {code: canonical_hash(prices)
                                                 for code, (prices, _, _) in frames.items()}})
    snapshots = []
    for horizon in (5, 20):
        item = pack["horizons"][f"h{horizon}"]
        model_path, samples_path = paths[horizon]
        model = lgb.Booster(model_file=str(model_path))
        flow_names = [name for name in model.feature_name() if name.startswith("flow_")]
        incomplete = {code for code, (_, row, _) in frames.items()
                      if any(pd.isna(row.get(name)) for name in flow_names)}
        selected = [code for code in frames if code not in incomplete]
        current = pd.DataFrame([frames[code][1] for code in selected])
        predictions = infer_batch(model, current) if selected else []
        by_code = dict(zip(selected, predictions))
        history = SampleIndex(pd.read_parquet(samples_path))
        for code in codes:
            if code in unavailable or code in incomplete:
                snapshots.append(unavailable_snapshot(
                    code=code, stock_name=names[code], as_of=as_of, horizon=horizon,
                    pack_id=pack["pack_id"], batch_id=batch_id,
                    reason=unavailable.get(code, "flow_window_incomplete"), model_sha256=item["model_sha256"],
                    samples_sha256=item["samples_sha256"], config_sha256=canonical_hash(pack),
                    prices=frames[code][0] if code in incomplete else None,
                    prices_sha256=raw_hashes.get(code)))
                continue
            prices, row, _ = frames[code]
            scores, contributions, features_hash, contribution_total = by_code[code]
            target = max(range(3), key=lambda i: scores[("down", "neutral", "up")[i]])
            sigma, close = float(row["Sigma"]), float(row["Close"])
            up, down = (item["label_barriers"][key] for key in ("up_mult", "down_mult"))
            inference = {"status": "available", "reason": None, "scores": scores,
                         "score_event": "class_2_upper_barrier_first", "close": close,
                         "sigma": sigma, "barriers": {"up": close * (1 + up * sigma),
                                                       "down": close * (1 - down * sigma)},
                         "contribution_space": f"class_{target}_raw_margin", "features": contributions,
                         "contribution_abs_sum": contribution_total}
            distribution = history.distribution(horizon=horizon, score=scores["up"], sigma=sigma, as_of=as_of)
            snapshots.append(build_snapshot(
                code=code, stock_name=names[code], as_of=as_of, horizon=horizon,
                pack_id=pack["pack_id"], batch_id=batch_id, inference=inference,
                distribution=distribution,
                prices=prices,
                sources={"model_sha256": item["model_sha256"], "features_sha256": features_hash,
                         "prices_sha256": raw_hashes[code], "cases_sha256": item["samples_sha256"],
                         "config_sha256": canonical_hash(pack)}))
    batch = {"id": batch_id, "as_of": as_of, "pack_id": pack["pack_id"],
             "release_h5": pack["pack_id"] + ":h5", "release_h20": pack["pack_id"] + ":h20",
             "expected_stock_codes": codes, "status": "staging",
             "result": {"snapshot_count": len(snapshots), "unavailable_count": sum(s["inference"]["status"] == "unavailable" for s in snapshots),
                        "flows": flow_report or {}}}
    return batch, snapshots


def run(args):
    root = serving_root()
    root.mkdir(parents=True, exist_ok=True)
    as_of = official_day(args.as_of)
    historical_test = getattr(args, "historical_test", False)
    if historical_test:
        require_local_url(os.environ.get("SUPABASE_URL", ""))
        if not args.dry_run or args.publish:
            raise ValueError("--historical-test is dry-run only")
        if as_of == datetime.now(KST).date().isoformat():
            raise ValueError("--historical-test requires a past date")
    pack, paths, golden_sha256 = active_pack(root)
    if pack["feature_builder_id"] != BUILDER_ID:
        raise ValueError("Daily inference requires a pack matching the corrected feature builder")
    # Automatic runs have no archived universe on weekends or exchange holidays.
    # Explicit historical requests must still satisfy the archive requirements.
    sessions = scheduled_sessions(pd.Timestamp("2016-01-01"), pd.Timestamp(as_of))
    backup = not args.as_of and getattr(args, "backup", False)
    if not args.as_of and pd.Timestamp(as_of) not in sessions:
        if not backup:
            print(json.dumps({"event": "holiday", "as_of": as_of, "pack_id": pack["pack_id"]}))
            return
        # 12/11: a delayed backup run started on Saturday evening and took Saturday as its day.
        as_of = sessions[-1].date().isoformat()
    store = SupabaseStore()
    if backup:
        published = store.last_published_as_of()
        if published is not None and published >= as_of:
            print(json.dumps({"event": "already_published", "as_of": as_of, "pack_id": pack["pack_id"]}))
            return
    # Automatic runs collect live, even when a delayed schedule starts after midnight KST
    replay = getattr(args, "replay", False) or (bool(args.as_of) and as_of != official_day(None) and not historical_test)
    collected = collect(as_of, store, pack=pack, golden_sha256=golden_sha256, replay=replay, code=args.code if historical_test else None,
                        historical_test=historical_test)
    if collected is None:
        print(json.dumps({"event": "holiday", "as_of": as_of, "pack_id": pack["pack_id"]}))
        return
    batch, snapshots = build_batch(as_of, pack, paths, *collected)
    if historical_test:
        batch["result"]["historical_test"] = True
    out = root / "batches" / batch["id"]
    out.mkdir(parents=True, exist_ok=True)
    (out / "batch.json").write_text(json.dumps(batch, ensure_ascii=False, indent=2))
    (out / "snapshots.json").write_text(json.dumps(snapshots, ensure_ascii=False))
    if args.publish:
        store.publish(batch, snapshots, pack)
        try:
            from shared.data.providers import krx

            from .market import market_status_row
            store.upsert_market_status(market_status_row(krx, as_of))
        except Exception as exc:
            print(json.dumps({"event": "market_status", "status": "failed", "error_type": type(exc).__name__}))
    print(json.dumps({"event": "published" if args.publish else ("historical_test" if historical_test else "dry_run"), "as_of": as_of,
                      "pack_id": pack["pack_id"], "stock_count": len(batch["expected_stock_codes"]),
                      "batch_id": batch["id"], **batch["result"]}))


def require_local_url(url):
    parsed = urlparse(url)
    if parsed.scheme != "http" or parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise ValueError("local_preview requires a loopback HTTP Supabase URL")


def run_preview(args):
    if not re.fullmatch(r"[0-9A-Z]{6}", args.code):
        raise ValueError("Invalid stock code")
    if not args.compute_only:
        require_local_url(os.environ.get("SUPABASE_URL", ""))
    root = serving_root()
    config = yaml.safe_load(config_path().read_text())["active_pack"]
    pack_dir = root / "packs" / config["pack_id"]
    pack, paths, golden_sha256 = load_pack(pack_dir, golden_sha256=config.get("golden_sha256"))
    if pack["feature_builder_id"] == BUILDER_ID:
        dataset = root / "inputs"
        input_path = dataset / "raw" / f"{args.code}.parquet"
        input_manifest = json.loads(input_path.with_suffix(".manifest.json").read_text())
        expected_key = feature_cache_key(golden_sha256)
        if "feature_cache_key" in input_manifest:
            valid_key = input_manifest["feature_cache_key"] == expected_key
        else:
            legacy_key = input_manifest.get("processing_contract_sha256")
            valid_key = bool(legacy_key) and legacy_key in (expected_key, pack["processing_contract"].get("sha256"))
        if (input_manifest["source_sha256"] != sha256_file(input_path)
                or not valid_key
                or input_manifest["pack_id"] != pack["pack_id"]):
            raise ValueError("Operational preview input provenance mismatch")
        raw = pd.read_parquet(input_path)
        if "PriceBasis" not in raw or not raw.PriceBasis.eq("krx_raw_ohlc_uniform_close_ratio_v1").all():
            raise ValueError("Corrected pack requires verified corrected raw prices")
        raw["Date"] = pd.to_datetime(raw.Date)
        as_of = pd.Timestamp(args.as_of or raw.Date.max())
        raw = raw.loc[raw.Date.le(as_of)].sort_values("Date").reset_index(drop=True)
        if raw.empty or raw.Date.max() != as_of:
            raise ValueError("Requested date is absent from corrected inputs")
        name = str(raw.iloc[-1].Name)
        calendar = json.loads((pack_dir / "calendar.json").read_text())
        sessions = pd.DatetimeIndex(pd.to_datetime(calendar["trading_days"]))
        current = build_feature_frame(raw, set(sessions.date))
        current = current.loc[current.Date.eq(as_of)]
        if len(current) != 1 or not pd.notna(current.iloc[0].Sigma):
            raise ValueError("No complete corrected feature row")
        as_of = as_of.date().isoformat()
    else:
        raise ValueError("Preview requires a pack compatible with the shared builder")
    digest = frame_hash(raw)
    universe = pd.DataFrame({"Code": [args.code], "Name": [name]})
    prices = price_snapshot(raw, as_of, sessions[sessions >= raw.Date.min()], digest)
    if not args.compute_only:
        store = SupabaseStore()
        store.save_universe(as_of, universe)
        store.upsert_prices(args.code, raw)
        store.upload_features(args.code, as_of, pack["feature_builder_id"], digest, current)
    frames = {args.code: (prices, current.iloc[0].to_dict(), current)}
    batch, snapshots = build_batch(as_of, pack, paths, universe, frames, {}, {args.code: digest})
    out = root / "batches" / batch["id"]
    out.mkdir(parents=True, exist_ok=True)
    (out / "batch.json").write_text(json.dumps(batch, ensure_ascii=False, indent=2))
    (out / "snapshots.json").write_text(json.dumps(snapshots, ensure_ascii=False))
    if args.publish:
        SupabaseStore().publish(batch, snapshots, pack)
    event = "local_preview_published" if args.publish else (
        "local_preview_computed" if args.compute_only else "local_preview_staged")
    print(json.dumps({"event": event,
                      "as_of": as_of, "stock_code": args.code, "batch_id": batch["id"],
                      "sample_counts": {str(item["horizon"]): item["distribution"]["sample_count"]
                                        for item in snapshots}}))


def data_root():
    return serving_root()


def active_pack(root=None):
    config = yaml.safe_load(config_path().read_text())["active_pack"]
    return load_pack((root or data_root()) / "packs" / config["pack_id"], golden_sha256=config.get("golden_sha256"))


def write_batch(root, batch, snapshots):
    out = root / "batches" / batch["id"]
    out.mkdir(parents=True, exist_ok=True)
    (out / "batch.json").write_text(json.dumps(batch, ensure_ascii=False, indent=2))
    (out / "snapshots.json").write_text(json.dumps(snapshots, ensure_ascii=False))
