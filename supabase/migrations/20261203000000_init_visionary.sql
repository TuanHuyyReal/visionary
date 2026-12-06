-- Visionary: conversations, messages, screenshot metadata, and the private screenshots bucket.
-- Every row belongs to one authenticated user. Row Level Security makes the database itself
-- enforce that, independent of application code.

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Lets child tables reference (id, user_id), so a child can never point at another user's session.
  unique (id, user_id)
);

create index sessions_user_updated_idx on public.sessions (user_id, updated_at desc);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  -- Insertion order. Breaks ties between messages created in the same instant (Compare mode).
  seq bigint generated always as identity,
  session_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) <= 200000),
  provider text check (provider in ('openai', 'gemini')),
  model text,
  -- Ties together the assistant answers produced for one Compare request.
  response_group_id uuid,
  input_tokens integer check (input_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  created_at timestamptz not null default now(),
  foreign key (session_id, user_id) references public.sessions (id, user_id) on delete cascade
);

create index messages_session_seq_idx on public.messages (session_id, seq);

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  message_id uuid references public.messages (id) on delete set null,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png')),
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  -- Set only when the user enabled screenshot sync and the upload succeeded.
  storage_path text,
  created_at timestamptz not null default now(),
  foreign key (session_id, user_id) references public.sessions (id, user_id) on delete cascade,
  -- A screenshot can only point into its owner's folder of the bucket.
  check (storage_path is null or storage_path like user_id::text || '/%')
);

create index attachments_session_idx on public.attachments (session_id);
create index attachments_message_idx on public.attachments (message_id);
create index attachments_user_idx on public.attachments (user_id);

-- ---------------------------------------------------------------------------------------------
-- Keep sessions.updated_at current whenever a message is added
-- ---------------------------------------------------------------------------------------------

create function public.touch_session_on_message()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.sessions
     set updated_at = now()
   where id = new.session_id
     and user_id = new.user_id;
  return new;
end;
$$;

create trigger messages_touch_session
  after insert on public.messages
  for each row execute function public.touch_session_on_message();

-- ---------------------------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------------------------

alter table public.sessions enable row level security;
alter table public.messages enable row level security;
alter table public.attachments enable row level security;

create policy sessions_owner on public.sessions
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy messages_owner on public.messages
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy attachments_owner on public.attachments
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and (
      message_id is null
      or exists (
        select 1 from public.messages m
        where m.id = message_id and m.user_id = (select auth.uid())
      )
    )
  );

-- Signed-out (anon) visitors get no access at all.
revoke all on public.sessions, public.messages, public.attachments from anon;
grant select, insert, update, delete on public.sessions, public.messages, public.attachments to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Storage: a private bucket, one folder per user (<user_id>/<session_id>/<attachment_id>.jpg)
-- ---------------------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('screenshots', 'screenshots', false, 10485760, array['image/jpeg', 'image/png'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy screenshots_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'screenshots' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy screenshots_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'screenshots' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy screenshots_update_own on storage.objects
  for update to authenticated
  using (bucket_id = 'screenshots' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'screenshots' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy screenshots_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'screenshots' and (storage.foldername(name))[1] = (select auth.uid())::text);
