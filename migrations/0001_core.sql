create schema if not exists desk;
set local search_path = desk;

create table app_meta (
  id int primary key check (id = 1),
  mode text not null check (mode in ('demo','research')),
  created_at timestamptz not null default now()
);
create table sim_clock (
  id int primary key check (id = 1),
  now_at timestamptz not null, start_at timestamptz not null,
  playing boolean not null default false, seed int not null
);

-- identity
create table issuers (
  id text primary key, name text not null, cik text unique, sector text, industry text,
  kind text not null default 'operating' check (kind in ('operating','private','fund','agency','spac','unknown')),
  status text not null default 'active' check (status in ('active','bankrupt','inactive','unknown')),
  market_cap numeric, market_cap_as_of date, first_seen_at timestamptz not null
);
create table instruments (
  id text primary key, issuer_id text not null references issuers,
  symbol text not null, exchange text not null,
  security_type text not null default 'unknown'
    check (security_type in ('common','adr','fund','unit','warrant','preferred','right','note','unknown')),
  active boolean not null default true, tradable boolean,
  is_benchmark boolean not null default false, benchmark_sector text,
  valid_from timestamptz not null, valid_to timestamptz
);
create unique index instruments_live_symbol on instruments (symbol) where valid_to is null;
create index on instruments (issuer_id);
create table type_exceptions (
  instrument_id text primary key references instruments, security_type text not null,
  note text not null, reviewed_at timestamptz not null
);
create table aliases (
  id bigserial primary key, issuer_id text not null references issuers,
  kind text not null check (kind in ('name','product','subsidiary','symbol')),
  value text not null, norm text not null, source text not null,
  valid_from timestamptz not null, valid_to timestamptz, unique (issuer_id, kind, norm)
);
create index on aliases (norm);
create table relationships (
  id bigserial primary key, from_issuer text not null references issuers, to_issuer text not null references issuers,
  kind text not null check (kind in ('customer','supplier','competitor','owner','industry')),
  mechanism text not null, effect text not null check (effect in ('same','opposite','unclear')),
  source_url text, stated_on date,
  status text not null default 'lead' check (status in ('lead','verified','stale','disputed','rejected')),
  reviewed_at timestamptz, available_at timestamptz not null,
  check (from_issuer <> to_issuer), check (status <> 'verified' or source_url is not null),
  unique (from_issuer, to_issuer, kind)
);

-- sources and operations
create table sources (
  id text primary key, connector text not null, name text not null,
  tier text not null check (tier in ('primary','accountable','social','aggregate','owner')),
  url text, industry text, enabled boolean not null default true, retention_days int, terms_note text
);
create table connectors (
  id text primary key, enabled boolean not null default true, paused boolean not null default false,
  last_attempt timestamptz, last_success timestamptz, last_observation timestamptz, next_due timestamptz,
  failures int not null default 0, circuit_until timestamptz, error_kind text, error text,
  observed_lag_s int, coverage text, cursor jsonb not null default '{}'
);
create table quota_buckets (
  provider text primary key, window_start timestamptz not null, window_end timestamptz not null,
  cap int not null check (cap >= 0), provider_limit int, provider_remaining int, provider_reset timestamptz
);
create table quota_ledger (
  id bigserial primary key, provider text not null, at timestamptz not null, cost int not null check (cost > 0),
  purpose text not null, status text not null check (status in ('reserved','spent','refunded'))
);
create index on quota_ledger (provider, at);
create table fetch_runs (
  id bigserial primary key, connector text not null references connectors, started_at timestamptz not null,
  finished_at timestamptz, status text not null check (status in ('running','ok','unchanged','empty','failed','denied')),
  records int not null default 0, bytes int not null default 0, error_kind text
);
create index on fetch_runs (connector, started_at desc);
create table leases (
  name text primary key, holder text not null, token bigint not null default 1, expires_at timestamptz not null
);
create table jobs (
  id bigserial primary key, dedupe_key text not null unique, kind text not null, payload jsonb not null default '{}',
  priority int not null default 5, run_after timestamptz not null, attempts int not null default 0,
  status text not null default 'queued' check (status in ('queued','running','done','failed')), last_error text
);
create index on jobs (status, priority, run_after);
create table coverage_gaps (
  id bigserial primary key, stream text not null, from_at timestamptz not null, to_at timestamptz, reason text not null
);
create table audit_log (
  id bigserial primary key, at timestamptz not null default now(), actor text not null, action text not null, detail jsonb not null default '{}'
);

-- documents and events
create table origin_groups (
  id bigserial primary key, root_key text not null unique, first_observed_at timestamptz not null
);
create table documents (
  id bigserial primary key, source_id text not null references sources, external_id text not null, revision int not null default 1,
  supersedes_id bigint references documents, url text, title text not null, excerpt text not null default '',
  author text, form_type text, accession text,
  published_at timestamptz, published_date date,
  published_precision text not null check (published_precision in ('instant','date','unknown')), published_tz text,
  first_observed_at timestamptz not null, available_at timestamptz not null, late_backfill boolean not null default false,
  content_hash text not null, origin_group_id bigint references origin_groups,
  deleted_at timestamptz, expires_at timestamptz, meta jsonb not null default '{}',
  tsv tsvector generated always as (
    setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', excerpt), 'B')) stored,
  unique (source_id, external_id, revision),
  check ((published_precision = 'instant') = (published_at is not null)),
  check (available_at >= first_observed_at)
);
create index documents_tsv on documents using gin (tsv);
create index on documents (available_at desc);
create index on documents (origin_group_id);
create table document_issuers (
  document_id bigint not null references documents on delete cascade, issuer_id text not null references issuers,
  method text not null, status text not null default 'linked' check (status in ('linked','quarantined','rejected')),
  primary key (document_id, issuer_id)
);
create index on document_issuers (issuer_id);
create table events (
  id bigserial primary key, issuer_id text not null references issuers, family text not null, subject_key text not null,
  counterparty text, title text not null,
  relation text not null default 'direct' check (relation in ('direct','anticipation','second_order')),
  parent_event_id bigint references events, relationship_id bigint references relationships,
  stage text not null check (stage in ('unverified','reported','confirmed','denied','disputed','expired','superseded')),
  direction text not null check (direction in ('positive','negative','mixed','unknown')),
  first_public_at timestamptz, public_time_verified boolean not null default false,
  first_detected_at timestamptz not null, last_material_at timestamptz not null,
  recheck_at timestamptz, expires_at timestamptz, milestone_at timestamptz,
  unique (issuer_id, family, subject_key)
);
create index on events (last_material_at desc);
create table claims (
  id bigserial primary key, event_id bigint not null references events, document_id bigint not null references documents,
  text text not null, stage text not null, polarity text not null, facts jsonb not null default '{}',
  available_at timestamptz not null, unique (event_id, document_id)
);
create table evidence (
  id bigserial primary key, claim_id bigint not null references claims, document_id bigint not null references documents,
  origin_group_id bigint not null references origin_groups, stance text not null check (stance in ('supports','contradicts')),
  independence text not null check (independence in ('root','repeat','unknown')), available_at timestamptz not null,
  unique (claim_id, document_id)
);
create table event_transitions (
  id bigserial primary key, event_id bigint not null references events, from_stage text, to_stage text not null,
  cause text not null, document_id bigint references documents, at timestamptz not null
);
create table calendar_events (
  id bigserial primary key, issuer_id text references issuers, kind text not null, title text not null,
  on_date date not null, at timestamptz, projected boolean not null default false, binary_risk boolean not null default false,
  source_url text, added_by text not null, available_at timestamptz not null, cancelled_at timestamptz,
  unique nulls not distinct (issuer_id, kind, on_date, title)
);
create table attention (
  source_id text not null references sources, issuer_id text not null references issuers, at timestamptz not null,
  mentions int, rank int, upvotes int, prior_mentions int, prior_rank int, detail jsonb not null default '{}',
  primary key (source_id, issuer_id, at)
);
create table financial_facts (
  issuer_id text not null references issuers, concept text not null, period_start date, period_end date not null,
  value numeric not null, unit text not null, form text not null, accession text not null, filed_on date not null,
  available_at timestamptz not null, unique nulls not distinct (issuer_id, concept, period_start, period_end, accession)
);

-- market
create table sessions (
  session_date date primary key, open_at timestamptz not null, close_at timestamptz not null,
  early_close boolean not null default false, source text not null, check (close_at > open_at)
);
create table daily_bars (
  instrument_id text not null references instruments, session_date date not null, feed text not null, adjustment text not null,
  open numeric not null, high numeric not null, low numeric not null, close numeric not null, volume bigint not null,
  available_at timestamptz not null, imported boolean not null default false,
  primary key (instrument_id, feed, adjustment, session_date),
  check (low > 0 and high >= greatest(open, close, low) and low <= least(open, close) and volume >= 0)
);
create index on daily_bars (session_date);
create table intraday_bars (
  instrument_id text not null references instruments, session_date date not null, elapsed_min int not null, bar_minutes int not null,
  feed text not null, open numeric not null, high numeric not null, low numeric not null, close numeric not null,
  volume bigint not null, cum_volume bigint not null, end_at timestamptz not null, available_at timestamptz not null,
  primary key (instrument_id, feed, bar_minutes, session_date, elapsed_min)
);
create index on intraday_bars (session_date, elapsed_min);
create index on intraday_bars (instrument_id, end_at desc);
create table quotes (
  instrument_id text not null references instruments, feed text not null, bid numeric, ask numeric, last numeric,
  at timestamptz not null, received_at timestamptz not null, primary key (instrument_id, feed, at)
);
create index on quotes (instrument_id, at desc);
create table corporate_actions (
  id bigserial primary key, instrument_id text not null references instruments, kind text not null check (kind in ('split','dividend','other')),
  ex_date date not null, ratio numeric, cash numeric, resolved boolean not null default false, available_at timestamptz not null,
  unique (instrument_id, kind, ex_date)
);
create table halts (
  id bigserial primary key, symbol text not null, instrument_id text references instruments, code text not null,
  halted_at timestamptz not null, resume_at timestamptz, observed_at timestamptz not null, unique (symbol, halted_at)
);

-- decisions
create table configs (
  id bigserial primary key, hash text not null unique, params jsonb not null, reason text not null, created_at timestamptz not null
);
create table eligibility (
  as_of date not null, instrument_id text not null references instruments, eligible boolean not null, reasons text[] not null,
  prior_close numeric, median_dollar_volume numeric, range_fraction numeric, config_id bigint not null references configs,
  primary key (as_of, instrument_id)
);
create table watchlist (
  instrument_id text primary key references instruments, bucket text not null, reason text not null, priority numeric not null default 0,
  pinned boolean not null default false, live_slot boolean not null default false, slot_since timestamptz,
  alert_move numeric, added_at timestamptz not null
);
create table decisions (
  id bigserial primary key, event_id bigint not null references events, instrument_id text not null references instruments,
  decided_at timestamptz not null, state text not null, catalyst_score numeric not null, catalyst_coverage numeric not null,
  opportunity_score numeric not null, opportunity_coverage numeric not null,
  components jsonb not null, features jsonb not null, inputs jsonb not null, blockers jsonb not null, plan jsonb,
  config_id bigint not null references configs, formula_version text not null, input_hash text not null,
  supersedes_id bigint references decisions
);
create index on decisions (event_id, decided_at desc);
create index on decisions (decided_at desc);
create table annotations (
  id bigserial primary key, event_id bigint not null references events, kind text not null check (kind in ('note','challenge','link','mapping','revisit')),
  body text not null, url text, at timestamptz not null
);

-- journal
create table accounts (
  id text primary key, kind text not null check (kind in ('owner','shadow')), start_balance numeric not null, cash numeric not null
);
create table positions (
  id bigserial primary key, account_id text not null references accounts, instrument_id text not null references instruments,
  event_id bigint references events, decision_id bigint references decisions,
  kind text not null check (kind in ('paper','manual','shadow')),
  status text not null check (status in ('pending','open','exit_pending','closed','cancelled')),
  plan jsonb not null default '{}', thesis text not null default '', shares int not null check (shares > 0),
  entry_price numeric, entry_at timestamptz, exit_price numeric, exit_at timestamptz, exit_reason text, exit_note text,
  fees numeric not null default 0, realized numeric, risk_state text not null default 'hold' check (risk_state in ('hold','review','exit_review')),
  created_at timestamptz not null, config_id bigint references configs
);
create unique index one_active_position on positions (account_id) where status in ('pending','open','exit_pending');
create table orders (
  id bigserial primary key, position_id bigint not null references positions, side text not null check (side in ('buy','sell')),
  status text not null check (status in ('pending','filled','cancelled')), reason text,
  created_at timestamptz not null, eligible_at timestamptz not null, expires_at timestamptz, closed_at timestamptz
);
create table fills (
  id bigserial primary key, order_id bigint not null unique references orders, position_id bigint not null references positions,
  side text not null, shares int not null, raw_price numeric not null, price numeric not null, fee numeric not null,
  basis text not null check (basis in ('quote','bar','manual')), observed_at timestamptz not null, ambiguous boolean not null default false
);
create table position_reviews (
  id bigserial primary key, position_id bigint not null references positions, kind text not null, state text not null,
  reasons jsonb not null, note text, at timestamptz not null, dedupe_key text not null unique
);
create table shadow_observations (
  id bigserial primary key, policy text not null, instrument_id text not null references instruments, event_id bigint references events,
  at timestamptz not null, action text not null check (action in ('entered','blocked','occupied','unfilled')),
  reason text not null, features jsonb not null, config_id bigint not null references configs, position_id bigint references positions
);
create unique index shadow_once on shadow_observations (policy, instrument_id, coalesce(event_id, 0), at);
create table outcomes (
  id bigserial primary key, event_id bigint references events, policy text, instrument_id text not null references instruments,
  cohort text not null, decided_at timestamptz not null, decision_state text not null, reject_reason text, family text, relation text,
  source_tier text, anchor_at timestamptz, anchor_price numeric, spy_anchor numeric, sector_anchor numeric,
  horizons jsonb not null default '{}', mfe numeric, mae numeric, prior_close_move numeric,
  status text not null default 'tracking' check (status in ('tracking','complete','missing','unscorable')),
  config_id bigint not null references configs, unique nulls not distinct (event_id, policy, instrument_id, cohort)
);
create table equity_marks (
  account_id text not null references accounts, at timestamptz not null, equity numeric not null, cash numeric not null, primary key (account_id, at)
);

-- product
create table alerts (
  id bigserial primary key, dedupe_key text not null unique, kind text not null, severity text not null check (severity in ('info','notice','urgent')),
  title text not null, body text not null, event_id bigint references events, position_id bigint references positions,
  created_at timestamptz not null, last_at timestamptz not null, repeats int not null default 1, acked_at timestamptz
);
create table saved_searches (id bigserial primary key, name text not null unique, filter jsonb not null, created_at timestamptz not null);
create table settings (key text primary key, value jsonb not null, updated_at timestamptz not null);
create table import_batches (
  id bigserial primary key, kind text not null, content_hash text not null unique, rows int not null, at timestamptz not null
);
create table auth_sessions (
  id text primary key, created_at timestamptz not null default now(), expires_at timestamptz not null, revoked_at timestamptz
);
create table login_attempts (id bigserial primary key, bucket text not null, at timestamptz not null default now());
create index on login_attempts (bucket, at);

-- history cannot be rewritten
create function refuse_change() returns trigger language plpgsql as $$
begin raise exception '% is append-only', tg_table_name using errcode = '55000'; end $$;
create trigger frozen before update or delete on decisions for each row execute function refuse_change();
create trigger frozen before update or delete on fills for each row execute function refuse_change();
create trigger frozen before update or delete on event_transitions for each row execute function refuse_change();
create trigger frozen before update or delete on shadow_observations for each row execute function refuse_change();
create trigger frozen before update or delete on configs for each row execute function refuse_change();

-- only a demo database can be emptied
create function reset_demo() returns void language plpgsql security definer set search_path = desk, pg_temp as $$
declare t text;
begin
  if (select mode from app_meta where id = 1) is distinct from 'demo' then
    raise exception 'reset refused: not a demo database';
  end if;
  select string_agg(format('desk.%I', tablename), ', ') into t from pg_tables
    where schemaname = 'desk' and tablename not in ('app_meta','auth_sessions','login_attempts','schema_migrations');
  execute 'truncate ' || t || ' restart identity cascade';
end $$;
revoke all on function reset_demo() from public;
