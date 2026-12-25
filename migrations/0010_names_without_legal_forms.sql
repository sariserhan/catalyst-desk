set local search_path = desk;
-- "Novo Nordisk A/S" was stored as "novo nordisk a s", which no headline says. Names that would become too short to mean anything stay as they are.
with named as (
  select id, issuer_id, value, source, valid_from, norm,
    regexp_replace(norm, '( (s a b de c v|s a c i f y a|s a a|s p a|s a|n v|b v|a s|a g|p l c|sociedad anonima|sa|nv|se|ag|ab|asa|oyj|tbk|publ))+$', '') short
  from aliases where kind = 'name' and source = 'directory' and valid_to is null
), shorter as (
  select * from named where short <> norm and length(short) >= 3
), added as (
  insert into aliases (issuer_id, kind, value, norm, source, valid_from)
    select issuer_id, 'name', value, short, source, valid_from from shorter on conflict do nothing
)
update aliases a set valid_to = now() from shorter s where a.id = s.id;
