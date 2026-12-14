begin;

-- A selected question takes priority over the room's base screen.
alter table liveqa.rooms
  add column list_mode boolean not null default false,
  add column list_sort text not null default 'votes' check (list_sort in ('votes','latest')),
  add column list_page integer not null default 0 check (list_page >= 0),
  add column rotate_from timestamptz;
create or replace function liveqa.info(r liveqa.rooms) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('code',r.code,'instance',r.instance,'title',r.title,
    'opened',r.opened,'moderated',r.moderated,'voting',r.voting,
    'cooldown',r.cooldown,'selected',r.selected,'created',r.created,
    'listMode',r.list_mode,'listSort',r.list_sort,'listPage',r.list_page,'rotateFrom',r.rotate_from)
$$;

-- A stable read keeps the cursor and list on the same PostgreSQL snapshot.
create or replace function liveqa.snapshot(c text, a bytea, cursor_rev bigint, mode text, instance_id uuid)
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
    and (mode<>'stage' or q.id=r.selected
         or (r.selected is null and r.list_mode and q.state='published' and not q.answered));
  return result || jsonb_build_object('room',liveqa.info(r),'rev',r.revision,'full',full_list,'questions',items);
end $$;

create or replace function public.qa_manage(p_action text,p_code text default null,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare r liveqa.rooms; q liveqa.questions; fresh boolean:=false; new_code text; attempt integer;
begin
  perform liveqa.require_admin();
  if p_data is null or octet_length(p_data::text)>8192 then raise exception 'BAD_REQUEST'; end if;
  if p_action in ('create','edit') then
    if coalesce(length(btrim(p_data->>'title')),0) not between 1 and 60
       or (p_data->>'cooldown')::int not in (5,15,30,60)
      then raise exception 'INVALID_ROOM'; end if;
  end if;
  if p_action='create' then
    for attempt in 1..20 loop
      new_code:=lpad((('x'||left(replace(gen_random_uuid()::text,'-',''),8))::bit(32)::bigint%1000000)::text,6,'0');
      insert into liveqa.rooms(code,title,moderated,voting,cooldown,opened)
        values(new_code,btrim(p_data->>'title'),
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
    update liveqa.rooms set title=btrim(p_data->>'title'),
      moderated=(p_data->>'moderated')::boolean,voting=(p_data->>'voting')::boolean,
      cooldown=(p_data->>'cooldown')::int where code=p_code;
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
