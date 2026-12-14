begin;

-- Preserve existing rooms.note data while retiring it from the API.
create or replace function liveqa.info(r liveqa.rooms) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('code',r.code,'instance',r.instance,'title',r.title,
    'opened',r.opened,'moderated',r.moderated,'voting',r.voting,
    'cooldown',r.cooldown,'selected',r.selected,'created',r.created)
$$;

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

commit;
