set local search_path = desk;
-- A note is kept until its evidence changes. This records which decision its explanation was about, so an old explanation is hidden.
alter table analyses add column rules_hash text not null default '';
-- the saved demo copy predates this column, so the next reset rebuilds it
drop table if exists desk_base.sim_clock;
