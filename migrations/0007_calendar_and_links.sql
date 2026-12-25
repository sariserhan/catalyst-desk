set local search_path = desk;
-- A provider may withdraw a date it supplied. A date the owner removed stays removed.
alter table calendar_events add column cancelled_by text check (cancelled_by in ('owner', 'provider'));
update calendar_events set cancelled_by = 'owner' where cancelled_at is not null;
create index on calendar_events (added_by, on_date) where cancelled_at is null;
create index on relationships (to_issuer);
-- the saved demo copy predates this column, so the next reset rebuilds it
drop table if exists desk_base.sim_clock;
