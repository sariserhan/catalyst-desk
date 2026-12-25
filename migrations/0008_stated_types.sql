set local search_path = desk;
-- What a second source says a listing is, kept only while the exchange's own file does not say.
alter table instruments add column stated_type text check (stated_type in ('common', 'adr', 'fund', 'unit', 'warrant', 'preferred', 'right', 'note'));
-- the saved demo copy predates this column, so the next reset rebuilds it
drop table if exists desk_base.sim_clock;
