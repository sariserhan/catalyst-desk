set local search_path = desk;
-- Wording from the optional local model, kept apart from decisions. Nothing that scores, blocks or trades reads it.
drop table narratives;
create table analyses (
  id bigserial primary key, event_id bigint not null references events, decision_id bigint not null references decisions,
  input_hash text not null, model text not null, status text not null check (status in ('ok','rejected','failed')),
  body jsonb, reason text, dropped jsonb not null default '[]', attempts int not null default 1, ms int not null, at timestamptz not null,
  unique (event_id, input_hash, model), check ((status = 'ok') = (body is not null))
);
create index on analyses (at);
-- the saved demo copy predates this table, so the next reset rebuilds it
drop table if exists desk_base.sim_clock;
-- when a source removes a document, or its retention ends, wording that quotes it goes too
create function purge_analyses() returns trigger language plpgsql set search_path = desk, pg_temp as $$
begin
  delete from analyses a using claims c where c.document_id = new.id and a.event_id = c.event_id;
  return null;
end $$;
create trigger purge_analyses after update of deleted_at on documents for each row when (old.deleted_at is null and new.deleted_at is not null) execute function purge_analyses();
