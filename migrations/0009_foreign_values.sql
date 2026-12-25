set local search_path = desk;
-- The provider labels some foreign companies' values as dollars when they are in local money, such as Equinor's in Norwegian kroner.
update issuers s set market_cap = null where market_cap is not null
  and exists (select 1 from instruments i where i.issuer_id = s.id and i.valid_to is null and i.security_type = 'adr');
