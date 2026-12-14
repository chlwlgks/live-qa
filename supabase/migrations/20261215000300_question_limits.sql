begin;

alter table liveqa.rooms drop column cooldown;

-- Keep the three latest timestamps even if a moderator deletes a question.
alter table liveqa.visitors add column ask_times timestamptz[] not null default '{}';
update liveqa.visitors v set ask_times=array(
  select created from liveqa.questions where room=v.room and actor=v.actor
    and created>clock_timestamp()-interval '30 seconds' order by created desc limit 3
) where asked>clock_timestamp()-interval '30 seconds';
alter table liveqa.visitors drop column asked;
update liveqa.rooms set revision=revision+1;

create function liveqa.question_key(body text) returns text
language sql immutable strict set search_path='' as $$
  with normalized as (select lower(normalize(body, NFKC)) as value)
  select coalesce(nullif(regexp_replace(value,
    '[[:space:][:punct:]​-‍⁠﻿…·。、「」“”‘’]+','','g'),''),value) from normalized
$$;
revoke all on function liveqa.question_key(text) from public, anon, authenticated;

create or replace function liveqa.info(r liveqa.rooms) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('code',r.code,'instance',r.instance,'title',r.title,
    'opened',r.opened,'moderated',r.moderated,'voting',r.voting,
    'selected',r.selected,'created',r.created,
    'listMode',r.list_mode,'listSort',r.list_sort,'listPage',r.list_page,'rotateFrom',r.rotate_from)
$$;

create or replace function public.qa_write(p_code text,p_instance uuid,p_token text,p_action text,p_data jsonb)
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
    -- The room lock serializes submissions, including requests from different tabs.
    wait_time:=ceil(extract(epoch from visitor.ask_times[3]+interval '30 seconds'-ts));
    if wait_time>0 then raise exception 'QUESTION_LIMIT:%',wait_time; end if;
    if exists(select from liveqa.questions where room=p_code and actor=a
        and created>ts-interval '2 minutes'
        and liveqa.question_key(body)=liveqa.question_key(body_text))
      then raise exception 'DUPLICATE'; end if;
    insert into liveqa.questions(room,actor,body,state,revision)
      values(p_code,a,body_text,case when r.moderated then 'pending' else 'published' end,r.revision+1)
      returning * into q;
    update liveqa.visitors set ask_times=array_prepend(ts,visitor.ask_times[1:2]) where room=p_code and actor=a;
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

create or replace function public.qa_manage(p_action text,p_code text default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare r liveqa.rooms; q liveqa.questions; fresh boolean:=false; new_code text; attempt integer;
begin
  perform liveqa.require_admin();
  if p_data is null or octet_length(p_data::text)>8192 then raise exception 'BAD_REQUEST'; end if;
  if p_action in ('create','edit') then
    if coalesce(length(btrim(p_data->>'title')),0) not between 1 and 60
      then raise exception 'INVALID_ROOM'; end if;
  end if;
  if p_action='create' then
    for attempt in 1..20 loop
      new_code:=lpad((('x'||left(replace(gen_random_uuid()::text,'-',''),8))::bit(32)::bigint%1000000)::text,6,'0');
      insert into liveqa.rooms(code,title,moderated,voting,opened)
        values(new_code,btrim(p_data->>'title'),
          coalesce((p_data->>'moderated')::boolean,false),coalesce((p_data->>'voting')::boolean,true),
          coalesce((p_data->>'opened')::boolean,true))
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
    update liveqa.rooms set title=btrim(p_data->>'title'),
      moderated=(p_data->>'moderated')::boolean,voting=(p_data->>'voting')::boolean where code=p_code;
    fresh:=true;
  elsif p_action='intake' then
    update liveqa.rooms set opened=(p_data->>'value')::boolean where code=p_code;
  elsif p_action='screen' then
    if p_data->>'mode'='join' then
      update liveqa.rooms set selected=null,list_mode=false,list_page=0,rotate_from=null where code=p_code;
    elsif p_data->>'mode'='list' and p_data->>'sort' in ('votes','latest')
       and (p_data->>'page')::int >= 0 then
      update liveqa.rooms set selected=null,list_mode=true,list_sort=p_data->>'sort',
        list_page=(p_data->>'page')::int,
        rotate_from=case when (p_data->>'auto')::boolean then now() end where code=p_code;
    else raise exception 'BAD_REQUEST'; end if;
  elsif p_action='clear' then
    update liveqa.rooms set selected=null,rotate_from=case when rotate_from is not null then now() end where code=p_code;
  else
    select * into q from liveqa.questions where id=(p_data->>'id')::bigint and room=p_code;
    if not found then raise exception 'QUESTION_NOT_FOUND'; end if;
    if p_action='show' and q.state='published' then
      update liveqa.rooms set selected=q.id where code=p_code;
    elsif p_action='answer' and q.state='published' then
      update liveqa.questions set answered=(p_data->>'value')::boolean,revision=r.revision+1 where id=q.id;
      if r.selected=q.id and (p_data->>'value')::boolean then
        update liveqa.rooms set selected=null,list_mode=true,
          rotate_from=case when rotate_from is not null then now() end where code=p_code;
      end if;
    elsif p_action='publish' then
      update liveqa.questions set state='published',revision=r.revision+1 where id=q.id;
    elsif p_action in ('hide','delete') then
      if p_action='delete' then delete from liveqa.questions where id=q.id;
      else update liveqa.questions set state='hidden',revision=r.revision+1 where id=q.id; end if;
      update liveqa.rooms set selected=null,rotate_from=case when rotate_from is not null then now() end where code=p_code and selected=q.id;
      fresh:=true;
    else raise exception 'BAD_REQUEST'; end if;
  end if;
  perform liveqa.bump(p_code,fresh);
  return '{}'::jsonb;
end $$;

commit;
