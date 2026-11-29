alter table dyna_cash.stores add column if not exists code_vault_id uuid;
CREATE OR REPLACE FUNCTION public.dyna_cash_api(p_action text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 s text := p_data->>'site_ean';
 e text := p_data->>'ean';
 k text := p_data->>'token';
 c text;
 tid uuid;
 rowp dyna_cash.store_prices%rowtype;
 st dyna_cash.stores%rowtype;
 amount numeric;
 nowt timestamptz;
 result jsonb;
 new_hash text;
 valid_code boolean;
 attempt_count integer;
 attempt_window timestamptz;
 vault_id uuid;
begin
 if p_action = 'admin_stores' then
   return coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from (select a.site_ean,a.name,a.enabled,(select count(*) from dyna_cash.terminals t where t.site_ean=a.site_ean and t.revoked_at is null) as terminals,(select count(*) from dyna_cash.store_prices p where p.site_ean=a.site_ean) as prices from dyna_cash.stores a) x),'[]'::jsonb);
 end if;
 if s is null or s !~ '^[0-9]{8,14}$' then raise exception 'EAN magasin invalide'; end if;
 if p_action = 'admin_store' then
   if length(trim(coalesce(p_data->>'name',''))) not between 1 and 150 then raise exception 'Nom invalide'; end if;
   c := encode(extensions.gen_random_bytes(16),'hex');
   insert into dyna_cash.stores(site_ean,name,enabled,code_hash) values(s,trim(p_data->>'name'),coalesce((p_data->>'enabled')::boolean,true),extensions.crypt(c,extensions.gen_salt('bf',10)))
   on conflict(site_ean) do nothing;
   if found then
     vault_id := vault.create_secret(c, null, 'Dyna Cash association code');
     update dyna_cash.stores set code_vault_id=vault_id where site_ean=s;
     return jsonb_build_object('code',c);
   end if;
   update dyna_cash.stores set name=trim(p_data->>'name'),enabled=coalesce((p_data->>'enabled')::boolean,true) where site_ean=s;
   return jsonb_build_object('ok',true);
 end if;
 if p_action = 'admin_code' then
   if p_data ? 'code' then
     if jsonb_typeof(p_data->'code') is distinct from 'string' then raise exception 'Code invalide'; end if;
     c := trim(p_data->>'code');
     if length(c) not between 8 and 64 or c ~ '[[:cntrl:]]' then raise exception 'Le code doit contenir 8 à 64 caractères sans caractère de contrôle'; end if;
     new_hash := 'v2:' || extensions.crypt(encode(extensions.digest(c,'sha256'),'hex'),extensions.gen_salt('bf',10));
   else
     c := encode(extensions.gen_random_bytes(16),'hex');
     new_hash := extensions.crypt(c,extensions.gen_salt('bf',10));
   end if;
   update dyna_cash.stores set code_hash=new_hash,enroll_failures=0,enroll_window=null where site_ean=s returning code_vault_id into vault_id;
   if not found then raise exception 'Magasin inconnu'; end if;
   if vault_id is null then
     vault_id := vault.create_secret(c, null, 'Dyna Cash association code');
     update dyna_cash.stores set code_vault_id=vault_id where site_ean=s;
   else
     perform vault.update_secret(vault_id,c);
   end if;
   return jsonb_build_object('code',c);
 end if;
 if p_action = 'admin_reveal_code' then
   select code_vault_id into vault_id from dyna_cash.stores where site_ean=s for share;
   if not found then raise exception 'Magasin inconnu'; end if;
   if vault_id is null then return jsonb_build_object('available',false); end if;
   select decrypted_secret into c from vault.decrypted_secrets where id=vault_id;
   if c is null then return jsonb_build_object('available',false); end if;
   return jsonb_build_object('available',true,'code',c);
 end if;
 if p_action = 'admin_terminals' then
   return coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (select id,created_at,revoked_at from dyna_cash.terminals where site_ean=s) x),'[]'::jsonb);
 end if;
 if p_action = 'admin_revoke' then
   update dyna_cash.terminals set revoked_at=now() where site_ean=s and id=(p_data->>'id')::uuid and revoked_at is null;
   return jsonb_build_object('ok',found);
 end if;
 if p_action = 'admin_prices' then
   return coalesce((select jsonb_agg(to_jsonb(x)) from (select ean,price_ttc,registered_at,verified_at from dyna_cash.store_prices where site_ean=s and (e is null or ean=e) order by verified_at desc,ean limit 200) x),'[]'::jsonb);
 end if;
 if p_action = 'admin_history' then
   return coalesce((select jsonb_agg(to_jsonb(x)) from (select price_ttc,registered_at from dyna_cash.price_history where site_ean=s and ean=e order by id desc limit 100) x),'[]'::jsonb);
 end if;
 if p_action = 'enroll' then
   select * into st from dyna_cash.stores where site_ean=s and enabled for update;
   if st.site_ean is null then raise exception 'Association refusée' using errcode='28000'; end if;
   nowt := clock_timestamp();
   attempt_window := st.enroll_window;
   attempt_count := st.enroll_failures;
   if attempt_window is null or attempt_window <= nowt - interval '1 minute' then
     attempt_window := nowt; attempt_count := 0;
   end if;
   if attempt_count >= 10 then return jsonb_build_object('error','enrollment_rate_limit'); end if;
   c := trim(coalesce(p_data->>'code',''));
   valid_code := false;
   if left(st.code_hash,3)='v2:' then
     if length(c) between 8 and 64 and c !~ '[[:cntrl:]]' then
       valid_code := extensions.crypt(encode(extensions.digest(c,'sha256'),'hex'),substring(st.code_hash from 4)) = substring(st.code_hash from 4);
     end if;
   else
     c := lower(c);
     if c ~ '^[0-9a-f]{32}$' then valid_code := extensions.crypt(c,st.code_hash)=st.code_hash; end if;
   end if;
   if not coalesce(valid_code,false) then
     update dyna_cash.stores set enroll_failures=attempt_count+1,enroll_window=attempt_window where site_ean=s;
     return jsonb_build_object('error','association_refused');
   end if;
   update dyna_cash.stores set enroll_failures=0,enroll_window=null where site_ean=s;
   k := encode(extensions.gen_random_bytes(32),'hex');
   insert into dyna_cash.terminals(site_ean,token_hash) values(s,encode(extensions.digest(k,'sha256'),'hex')) returning id into tid;
   return jsonb_build_object('token',k,'terminal_id',tid);
 end if;
 if k is null or k !~ '^[0-9a-f]{64}$' then raise exception 'Terminal non autorisé' using errcode='28000'; end if;
 select t.id into tid from dyna_cash.terminals t join dyna_cash.stores a on a.site_ean=t.site_ean where t.site_ean=s and t.token_hash=encode(extensions.digest(k,'sha256'),'hex') and t.revoked_at is null and a.enabled for share of t,a;
 if tid is null then raise exception 'Terminal non autorisé' using errcode='28000'; end if;
 if e is null or e !~ '^[0-9]{8,14}$' then raise exception 'EAN article invalide'; end if;
 if p_action='history_page' then
   return coalesce((select jsonb_agg(to_jsonb(x) order by x.id desc) from
     (select id::text as cursor, id,price_ttc,registered_at from dyna_cash.price_history
      where site_ean=s and ean=e and (p_data->>'before' is null or id < (p_data->>'before')::bigint)
      order by id desc limit 250) x),'[]'::jsonb);
 end if;
 if p_action not in ('get','save','verify') then raise exception 'Action inconnue'; end if;
 perform pg_advisory_xact_lock(hashtextextended(s||':'||e,0));
 select * into rowp from dyna_cash.store_prices where site_ean=s and ean=e;
 if p_action <> 'get' then
   if rowp.site_ean is not null and (p_data->>'expected_verified_at' is null or rowp.verified_at <> (p_data->>'expected_verified_at')::timestamptz) then raise exception 'Prix modifié : actualisez avant de confirmer' using errcode='40001'; end if;
   if rowp.site_ean is null and p_data->>'expected_verified_at' is not null then raise exception 'Prix modifié : actualisez' using errcode='40001'; end if;
   nowt := clock_timestamp();
   if p_action='verify' then
     if rowp.site_ean is null then raise exception 'Aucun prix à vérifier'; end if;
     update dyna_cash.store_prices set verified_at=nowt,terminal_id=tid where site_ean=s and ean=e returning * into rowp;
   else
     if coalesce(p_data->>'price_ttc','') !~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' then raise exception 'Prix TTC invalide'; end if;
     amount := (p_data->>'price_ttc')::numeric;
     if rowp.site_ean is null or rowp.price_ttc<>amount then
       insert into dyna_cash.store_prices(site_ean,ean,price_ttc,registered_at,verified_at,terminal_id) values(s,e,amount,nowt,nowt,tid)
       on conflict(site_ean,ean) do update set price_ttc=excluded.price_ttc,registered_at=excluded.registered_at,verified_at=excluded.verified_at,terminal_id=excluded.terminal_id returning * into rowp;
       insert into dyna_cash.price_history(site_ean,ean,price_ttc,registered_at,terminal_id) values(s,e,amount,nowt,tid);
     else
       update dyna_cash.store_prices set verified_at=nowt,terminal_id=tid where site_ean=s and ean=e returning * into rowp;
     end if;
   end if;
 end if;
 result := jsonb_build_object('price',case when rowp.site_ean is null then null else jsonb_build_object('price_ttc',rowp.price_ttc,'registered_at',rowp.registered_at,'verified_at',rowp.verified_at) end,'history',coalesce((select jsonb_agg(to_jsonb(x)) from (select price_ttc,registered_at from dyna_cash.price_history where site_ean=s and ean=e order by id desc limit 100) x),'[]'::jsonb));
 return result;
end;
$function$
;
revoke all on function public.dyna_cash_api(text,jsonb) from public,anon,authenticated;
grant execute on function public.dyna_cash_api(text,jsonb) to service_role;
