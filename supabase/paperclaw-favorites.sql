-- Account-scoped references to papers in the public Pages catalog.
begin;

create table public.paperclaw_favorites (
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    paper_key text not null check (
        char_length(paper_key) <= 96 and paper_key ~ '^[a-z0-9]+(-[a-z0-9]+)*-[0-9]{4}[|][a-f0-9]{24}$'
    ),
    primary key (user_id, paper_key)
);

alter table public.paperclaw_favorites enable row level security;
revoke all on public.paperclaw_favorites from public, anon, authenticated;
grant select, insert, delete on public.paperclaw_favorites to authenticated;

create policy favorites_select_owned on public.paperclaw_favorites
    for select to authenticated using (user_id = (select auth.uid()));
create policy favorites_insert_owned on public.paperclaw_favorites
    for insert to authenticated with check (user_id = (select auth.uid()));
create policy favorites_delete_owned on public.paperclaw_favorites
    for delete to authenticated using (user_id = (select auth.uid()));

commit;
