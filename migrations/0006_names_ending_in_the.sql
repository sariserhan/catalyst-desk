set local search_path = desk;
-- "Southern Company (The)" was stored as "southern the", which matched "Norfolk Southern: The Merger".
insert into aliases (issuer_id, kind, value, norm, source, valid_from)
  select issuer_id, kind, value, regexp_replace(norm, ' the$', ''), source, valid_from from aliases
  where kind = 'name' and valid_to is null and norm ~ '.{3} the$' on conflict do nothing;
update aliases set valid_to = now() where kind = 'name' and valid_to is null and norm ~ '.{3} the$';
-- the saved demo copy predates the simulated market values, so the next reset rebuilds it
drop table if exists desk_base.sim_clock;
