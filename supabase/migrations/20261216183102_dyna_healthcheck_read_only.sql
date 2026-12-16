-- Sonde de disponibilité sans lecture de données métier.
create function public.dyna_healthcheck()
returns boolean
language sql stable security invoker
set search_path = ''
as $$ select true $$;
revoke all on function public.dyna_healthcheck() from public, anon, authenticated;
grant execute on function public.dyna_healthcheck() to anon, authenticated;
