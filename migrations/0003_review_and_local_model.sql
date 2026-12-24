set local search_path = desk;
-- feeds the owner approved, on top of the built-in registry
alter table sources add column added_by text not null default 'system' check (added_by in ('system','owner'));
alter table sources add column issuer_id text references issuers;
-- wording from the optional local model; decisions never read this table
create table narratives (
  id bigserial primary key, decision_id bigint not null references decisions, model text not null,
  body jsonb not null, at timestamptz not null, unique (decision_id, model)
);
create index on corporate_actions (ex_date);
-- the saved demo copy predates these columns, so the next reset rebuilds it
drop table if exists desk_base.sim_clock;
