-- Install in the dedicated PaperClaw project. One row per account, no prompt or secret storage.
begin;
create schema if not exists paperclaw_private;
revoke all on schema paperclaw_private from public, anon, authenticated;
grant usage on schema paperclaw_private to service_role;

create table if not exists paperclaw_private.chat_usage (
    user_id uuid primary key references auth.users(id) on delete cascade,
    usage_day date not null,
    day_count integer not null,
    usage_minute timestamp not null,
    minute_count integer not null
);
alter table paperclaw_private.chat_usage enable row level security;
revoke all on paperclaw_private.chat_usage from public, anon, authenticated;
grant select, insert, update on paperclaw_private.chat_usage to service_role;

create or replace function public.paperclaw_claim_chat(account_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
    now_utc timestamp := timezone('UTC', statement_timestamp());
    current_minute timestamp := date_trunc('minute', now_utc);
begin
    insert into paperclaw_private.chat_usage as existing
        (user_id, usage_day, day_count, usage_minute, minute_count)
    values (account_id, now_utc::date, 1, current_minute, 1)
    on conflict (user_id) do update set
        usage_day = greatest(existing.usage_day, excluded.usage_day),
        day_count = case when existing.usage_day < excluded.usage_day then 1 else existing.day_count + 1 end,
        usage_minute = greatest(existing.usage_minute, excluded.usage_minute),
        minute_count = case when existing.usage_minute < excluded.usage_minute then 1 else existing.minute_count + 1 end
    where (existing.usage_day < excluded.usage_day or existing.day_count < 60)
      and (existing.usage_minute < excluded.usage_minute or existing.minute_count < 5);
    return found;
end;
$$;
revoke all on function public.paperclaw_claim_chat(uuid) from public, anon, authenticated;
grant execute on function public.paperclaw_claim_chat(uuid) to service_role;
commit;
