-- A saved copy of the freshly seeded demo, so reset does not have to replay it.
set local search_path = desk;
create schema if not exists desk_base;
create function demo_tables() returns setof text language sql stable set search_path = desk, pg_temp as $$
  select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'desk' and c.relkind = 'r'
    and c.relname not in ('app_meta','auth_sessions','login_attempts','schema_migrations') order by c.oid $$;
create function demo_columns(t text) returns text language sql stable set search_path = desk, pg_temp as $$
  select string_agg(quote_ident(attname), ', ' order by attnum) from pg_attribute where attrelid = format('desk.%I', t)::regclass and attnum > 0 and not attisdropped and attgenerated = '' $$;
create function save_demo_base() returns void language plpgsql security definer set search_path = desk, pg_temp as $$
declare t text;
begin
  if (select mode from app_meta where id = 1) is distinct from 'demo' then raise exception 'refused: not a demo database'; end if;
  for t in select demo_tables() loop
    execute format('drop table if exists desk_base.%I', t);
    execute format('create table desk_base.%I as select %s from desk.%I', t, demo_columns(t), t);
  end loop;
end $$;
create function restore_demo_base() returns boolean language plpgsql security definer set search_path = desk, pg_temp as $$
declare t text; s record; top bigint;
begin
  if (select mode from app_meta where id = 1) is distinct from 'demo' then raise exception 'refused: not a demo database'; end if;
  if to_regclass('desk_base.sim_clock') is null then return false; end if;
  perform reset_demo();
  for t in select demo_tables() loop
    execute format('insert into desk.%I (%s) select %s from desk_base.%I', t, demo_columns(t), demo_columns(t), t);
  end loop;
  for s in select c.table_name, c.column_name, pg_get_serial_sequence(format('desk.%I', c.table_name), c.column_name) seq from information_schema.columns c where c.table_schema = 'desk' and c.column_default like 'nextval%' loop
    execute format('select max(%I) from desk.%I', s.column_name, s.table_name) into top;
    perform setval(s.seq::regclass, coalesce(top, 1), top is not null);
  end loop;
  return true;
end $$;
revoke all on function save_demo_base(), restore_demo_base() from public;
