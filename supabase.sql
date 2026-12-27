-- Supabase > SQL Editor'de bir kez çalıştır.
-- Moderatör hesabı: Authentication > Users > Add user, e-posta: moderator@analizmasasi.local
-- Siteye girerken kullanıcı adı: moderator
create table public.turnuva (
  id int primary key check (id = 1),
  data jsonb not null default '{}'::jsonb
);

insert into public.turnuva (id) values (1);

alter table public.turnuva enable row level security;

revoke all on public.turnuva from anon, authenticated;
grant select on public.turnuva to anon, authenticated;
grant update on public.turnuva to authenticated;

create policy "herkes okur" on public.turnuva
  for select to anon, authenticated using (true);

create policy "moderator gunceller" on public.turnuva
  for update to authenticated
  using ((select auth.jwt() ->> 'email') = 'moderator@analizmasasi.local')
  with check ((select auth.jwt() ->> 'email') = 'moderator@analizmasasi.local');
