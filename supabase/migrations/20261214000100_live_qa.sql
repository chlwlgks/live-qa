-- Private storage. Only the four explicitly granted functions form the Data API.
begin;
create schema liveqa;
revoke all on schema liveqa from public, anon, authenticated;

create table liveqa.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table liveqa.rooms (
  code text primary key check(code ~ '^[0-9]{6}$'),
  instance uuid unique not null default gen_random_uuid(),
  title text not null check(length(title) between 1 and 60),
  note text not null default '' check(length(note) <= 200),
  opened boolean not null default true,
  moderated boolean not null default false,
  voting boolean not null default true,
  cooldown integer not null default 15 check(cooldown in (5,15,30,60)),
  selected bigint,
  created timestamptz not null default now(),
  revision bigint not null default 1,
  reset_at bigint not null default 1,
  notified timestamptz
);
create table liveqa.visitors (
  room text references liveqa.rooms(code) on delete cascade,
  actor bytea not null,
  asked timestamptz,
  voted timestamptz,
  primary key (room, actor)
);
create table liveqa.questions (
  id bigint generated always as identity primary key,
  room text not null references liveqa.rooms(code) on delete cascade,
  actor bytea not null,
  body text not null check(length(body) between 1 and 300),
  state text not null check(state in ('published','pending','hidden')),
  answered boolean not null default false,
  created timestamptz not null default clock_timestamp(),
  votes integer not null default 0 check(votes >= 0),
  revision bigint not null
);
create index changed_questions on liveqa.questions(room,revision);
create index author_questions on liveqa.questions(room,actor,created desc);
create table liveqa.votes (
  question bigint references liveqa.questions(id) on delete cascade,
  actor bytea not null,
  primary key (question,actor)
);
alter table liveqa.admins enable row level security;
alter table liveqa.rooms enable row level security;
alter table liveqa.visitors enable row level security;
alter table liveqa.questions enable row level security;
alter table liveqa.votes enable row level security;
revoke all on all tables in schema liveqa from public, anon, authenticated;
revoke all on all sequences in schema liveqa from public, anon, authenticated;

create function liveqa.require_admin() returns void
language plpgsql stable set search_path='' as $$
begin
  if not exists (select from liveqa.admins where user_id=auth.uid()) then
    raise exception 'ADMIN_REQUIRED' using errcode='42501';
  end if;
end $$;

create function liveqa.fingerprint(room_id uuid, token text) returns bytea
language plpgsql immutable set search_path='' as $$
begin
  if token is null or token !~ '^[0-9a-f]{64}$' then raise exception 'INVALID_DEVICE'; end if;
  return sha256(convert_to(room_id::text || token,'UTF8'));
end $$;

-- Serialize writes per room. Realtime messages contain no data. Coalesce bursts
-- and let the clients do a trailing sync in case a second change follows.
create function liveqa.bump(c text, reset_list boolean default false) returns void
language plpgsql set search_path='' as $$
declare r liveqa.rooms; ts timestamptz := clock_timestamp();
begin
  update liveqa.rooms set revision=revision+1,
    reset_at=case when reset_list then revision+1 else reset_at end,
    notified=case when notified is null or notified < ts-interval '700 milliseconds'
      then ts else notified end
    where code=c returning * into r;
  if r.notified=ts then
    begin
      perform realtime.send('{}'::jsonb,'refresh','qa-' || r.instance, false);
    exception when others then
      -- Realtime outages must not block questions. Polling remains active.
      null;
    end;
  end if;
end $$;

create function liveqa.info(r liveqa.rooms) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('code',r.code,'instance',r.instance,'title',r.title,
    'note',r.note,'opened',r.opened,'moderated',r.moderated,'voting',r.voting,
    'cooldown',r.cooldown,'selected',r.selected,'created',r.created)
$$;

create function public.qa_rooms() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform liveqa.require_admin();
  return coalesce((select jsonb_agg(liveqa.info(r) || jsonb_build_object(
    'visitors',(select count(*) from liveqa.visitors where room=r.code),
    'count',(select count(*) from liveqa.questions where room=r.code),
    'pending',(select count(*) from liveqa.questions where room=r.code and state='pending')
  ) order by r.created desc) from liveqa.rooms r),'[]'::jsonb);
end $$;

-- A stable read keeps the cursor and list on the same PostgreSQL snapshot.
create function liveqa.snapshot(c text, a bytea, cursor_rev bigint, mode text, instance_id uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  r liveqa.rooms; full_list boolean; result jsonb; items jsonb;
  managing boolean := mode='admin';
begin
  select * into r from liveqa.rooms where code=c;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if instance_id is not null and r.instance<>instance_id then raise exception 'ROOM_NOT_FOUND'; end if;
  if not managing and cursor_rev=r.revision then return '{}'::jsonb; end if;
  result:=case when managing then jsonb_build_object(
    'visitors',(select count(*) from liveqa.visitors where room=c),
    'authors',(select count(distinct actor) from liveqa.questions where room=c),
    'voters',(select count(distinct v.actor) from liveqa.votes v join liveqa.questions q on q.id=v.question where q.room=c)
  ) else '{}'::jsonb end;
  if cursor_rev=r.revision then return result; end if;
  full_list:=mode='stage' or cursor_rev<r.reset_at or cursor_rev>r.revision;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',q.id,'body',q.body,'state',q.state,'answered',q.answered,'created',q.created,
    'votes',case when r.voting or managing then q.votes else 0 end,
    'mine',a is not null and q.actor=a,
    'voted',a is not null and r.voting and exists (
      select from liveqa.votes v where v.question=q.id and v.actor=a
    )
  ) order by q.id desc),'[]'::jsonb) into items
  from liveqa.questions q where q.room=c and (full_list or q.revision>cursor_rev)
    and (managing or q.state='published' or (q.state='pending' and q.actor=a))
    and (mode<>'stage' or q.id=r.selected);
  return result || jsonb_build_object('room',liveqa.info(r),'rev',r.revision,'full',full_list,'questions',items);
end $$;

create function public.qa_sync(p_code text,p_mode text default 'audience',p_token text default null,
    p_after bigint default 0,p_instance uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a bytea; i uuid;
begin
  if p_mode='admin' then perform liveqa.require_admin();
  elsif p_mode='audience' then
    select instance into i from liveqa.rooms where code=p_code;
    if i is null or (p_instance is not null and i<>p_instance) then raise exception 'ROOM_NOT_FOUND'; end if;
    a:=liveqa.fingerprint(i,p_token);
    if coalesce(p_after,0)=0 then
      insert into liveqa.visitors(room,actor) values(p_code,a) on conflict do nothing;
    end if;
  elsif p_mode is distinct from 'stage' then raise exception 'BAD_REQUEST';
  end if;
  return liveqa.snapshot(p_code,a,coalesce(p_after,0),p_mode,p_instance);
end $$;

create function public.qa_write(p_code text,p_instance uuid,p_token text,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r liveqa.rooms; visitor liveqa.visitors; q liveqa.questions; a bytea;
  ts timestamptz; body_text text; wait_time integer; delta integer:=0;
begin
  if p_data is null or octet_length(p_data::text)>8192 then raise exception 'BAD_REQUEST'; end if;
  a:=liveqa.fingerprint(p_instance,p_token);
  select * into r from liveqa.rooms where code=p_code and instance=p_instance for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if not r.opened then raise exception 'CLOSED'; end if;
  select * into visitor from liveqa.visitors where room=p_code and actor=a;
  if not found then raise exception 'INVALID_DEVICE'; end if;
  ts:=clock_timestamp();
  if p_action='ask' then
    body_text:=regexp_replace(p_data->>'body','^[[:space:]]+|[[:space:]]+$','','g');
    if jsonb_typeof(p_data->'body') is distinct from 'string' or length(body_text) not between 1 and 300
        or body_text !~ '[^[:space:]​‌‍﻿]' then raise exception 'INVALID_QUESTION'; end if;
    wait_time:=ceil(extract(epoch from visitor.asked+make_interval(secs=>r.cooldown)-ts));
    if wait_time>0 then raise exception 'COOLDOWN:%',wait_time; end if;
    if exists(select from liveqa.questions where room=p_code and actor=a
        and created>ts-interval '2 minutes' and lower(body)=lower(body_text))
      then raise exception 'DUPLICATE'; end if;
    insert into liveqa.questions(room,actor,body,state,revision)
      values(p_code,a,body_text,case when r.moderated then 'pending' else 'published' end,r.revision+1)
      returning * into q;
    update liveqa.visitors set asked=ts where room=p_code and actor=a;
  elsif p_action='vote' then
    if not r.voting then raise exception 'VOTING_OFF'; end if;
    select * into q from liveqa.questions where room=p_code and id=(p_data->>'id')::bigint and state='published';
    if not found then raise exception 'QUESTION_NOT_FOUND'; end if;
    if jsonb_typeof(p_data->'value') is distinct from 'boolean' then raise exception 'BAD_REQUEST'; end if;
    if (p_data->>'value')::boolean then
      insert into liveqa.votes(question,actor) values(q.id,a) on conflict do nothing;
      if found then delta:=1; end if;
    else
      delete from liveqa.votes where question=q.id and actor=a;
      if found then delta:=-1; end if;
    end if;
    if delta=0 then return '{}'::jsonb; end if;
    if ts<visitor.voted+interval '300 milliseconds' then raise exception 'SLOW_DOWN'; end if;
    update liveqa.visitors set voted=ts where room=p_code and actor=a;
    update liveqa.questions set votes=votes+delta, revision=r.revision+1 where id=q.id;
  else raise exception 'BAD_REQUEST';
  end if;
  perform liveqa.bump(p_code);
  return jsonb_build_object('id',q.id,'state',q.state);
end $$;

create function public.qa_manage(p_action text,p_code text default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare r liveqa.rooms; q liveqa.questions; fresh boolean:=false; new_code text; attempt integer;
begin
  perform liveqa.require_admin();
  if p_data is null or octet_length(p_data::text)>8192 then raise exception 'BAD_REQUEST'; end if;
  if p_action in ('create','edit') then
    if coalesce(length(btrim(p_data->>'title')),0) not between 1 and 60
       or length(p_data->>'note')>200 or (p_data->>'cooldown')::int not in (5,15,30,60)
      then raise exception 'INVALID_ROOM'; end if;
  end if;
  if p_action='create' then
    for attempt in 1..20 loop
      new_code:=lpad((('x'||left(replace(gen_random_uuid()::text,'-',''),8))::bit(32)::bigint%1000000)::text,6,'0');
      insert into liveqa.rooms(code,title,note,moderated,voting,cooldown,opened)
        values(new_code,btrim(p_data->>'title'),coalesce(btrim(p_data->>'note'),''),
          coalesce((p_data->>'moderated')::boolean,false),coalesce((p_data->>'voting')::boolean,true),
          coalesce((p_data->>'cooldown')::int,15),coalesce((p_data->>'opened')::boolean,true))
        on conflict do nothing;
      if found then return jsonb_build_object('code',new_code); end if;
    end loop;
    raise exception 'RETRY';
  end if;
  select * into r from liveqa.rooms where code=p_code and instance=(p_data->>'instance')::uuid for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  if p_action='delete_room' then
    if p_data->>'confirm' is distinct from r.code then raise exception 'BAD_REQUEST'; end if;
    perform liveqa.bump(p_code);
    delete from liveqa.rooms where code=p_code;
    return '{}'::jsonb;
  elsif p_action='edit' then
    update liveqa.rooms set title=btrim(p_data->>'title'),note=coalesce(btrim(p_data->>'note'),''),
      moderated=(p_data->>'moderated')::boolean,voting=(p_data->>'voting')::boolean,
      cooldown=(p_data->>'cooldown')::int where code=p_code;
    fresh:=true;
  elsif p_action='intake' then
    update liveqa.rooms set opened=(p_data->>'value')::boolean where code=p_code;
  elsif p_action='clear' then
    update liveqa.rooms set selected=null where code=p_code;
  else
    select * into q from liveqa.questions where id=(p_data->>'id')::bigint and room=p_code;
    if not found then raise exception 'QUESTION_NOT_FOUND'; end if;
    if p_action='show' and q.state='published' then
      update liveqa.rooms set selected=q.id where code=p_code;
    elsif p_action='answer' and q.state='published' then
      update liveqa.questions set answered=(p_data->>'value')::boolean,revision=r.revision+1 where id=q.id;
    elsif p_action='publish' then
      update liveqa.questions set state='published',revision=r.revision+1 where id=q.id;
    elsif p_action in ('hide','delete') then
      if p_action='delete' then delete from liveqa.questions where id=q.id;
      else update liveqa.questions set state='hidden',revision=r.revision+1 where id=q.id; end if;
      update liveqa.rooms set selected=null where code=p_code and selected=q.id;
      fresh:=true;
    else raise exception 'BAD_REQUEST'; end if;
  end if;
  perform liveqa.bump(p_code,fresh);
  return '{}'::jsonb;
end $$;

revoke execute on all functions in schema liveqa from public, anon, authenticated;
revoke execute on function public.qa_rooms(), public.qa_manage(text,text,jsonb),
  public.qa_sync(text,text,text,bigint,uuid),public.qa_write(text,uuid,text,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.qa_rooms(),public.qa_manage(text,text,jsonb) to authenticated;
grant execute on function public.qa_sync(text,text,text,bigint,uuid),
  public.qa_write(text,uuid,text,text,jsonb) to authenticated,anon;
notify pgrst, 'reload schema';
commit;
