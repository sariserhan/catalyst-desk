-- The main database can keep a copy elsewhere for the website. Both note which rows changed, and the worker carries them across.
set local search_path = desk;
alter table app_meta add column copy boolean not null default false;
create table changes (
  id bigserial primary key, tbl text not null, key jsonb not null, tries int not null default 0, at timestamptz not null default now()
);
create function note_change() returns trigger language plpgsql set search_path = desk, pg_temp as $$
declare r jsonb;
begin
  -- Rows that arrive from the other side are not sent back.
  if current_setting('desk.carried', true) = '1' then return null; end if;
  if tg_op = 'UPDATE' and old is not distinct from new then return null; end if;
  r := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  insert into changes (tbl, key) select tg_table_name, jsonb_object_agg(k, r -> k) from unnest(tg_argv) k;
  return null;
end $$;
-- The journal stays append-only. Only the website's copy may drop old decisions, because the main database keeps them all.
create or replace function refuse_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and tg_table_name = 'decisions' and current_setting('desk.carried', true) = '1'
    and exists (select 1 from desk.app_meta where copy) then return old; end if;
  raise exception '% is append-only', tg_table_name using errcode = '55000';
end $$;
drop table if exists desk_base.sim_clock;
