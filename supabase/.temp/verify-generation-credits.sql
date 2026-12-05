begin;

insert into public.users(id,email,full_name,credit)
values('credit-test-user','credit-test@example.invalid','Credit Test',100);
insert into public.projects(id,user_id,title,prompt,art,seconds,ratio,hue,shared)
values('11111111-1111-4111-8111-111111111111','credit-test-user','Credit test','Original prompt','ember',5,'16:9',0,false);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"credit-test-user","role":"authenticated"}',true);
select * from public.queue_project_generation('11111111-1111-4111-8111-111111111111',null,false);
select * from public.queue_project_generation('11111111-1111-4111-8111-111111111111',null,false);
do $$
begin
  if (select credit from public.users where id='credit-test-user')<>80 then raise exception 'initial charge was not 20'; end if;
  if (select count(*) from public.credit_transactions where user_id='credit-test-user')<>1 then raise exception 'duplicate request charged twice'; end if;
end $$;

reset role;
select public.fail_project_generation('11111111-1111-4111-8111-111111111111',(select run_id from public.project_generations where project_id='11111111-1111-4111-8111-111111111111'),'fixture failure');
do $$ begin if (select credit from public.users where id='credit-test-user')<>100 then raise exception 'failure did not refund'; end if; end $$;

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"credit-test-user","role":"authenticated"}',true);
select * from public.queue_project_generation('11111111-1111-4111-8111-111111111111',null,true);
reset role;
select public.complete_project_generation('11111111-1111-4111-8111-111111111111',(select run_id from public.project_generations where project_id='11111111-1111-4111-8111-111111111111'),'export default function MotionVideo(){} export const videoConfig={}');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"credit-test-user","role":"authenticated"}',true);
select * from public.queue_project_generation('11111111-1111-4111-8111-111111111111','Make the typography larger',false);
select * from public.queue_project_generation('11111111-1111-4111-8111-111111111111','Make the typography larger',false);
do $$
begin
  if (select credit from public.users where id='credit-test-user')<>65 then raise exception 'modification charge was not 15'; end if;
  if (select count(*) from public.credit_transactions where user_id='credit-test-user')<>3 then raise exception 'modification duplicate charged twice'; end if;
end $$;
reset role;
select public.fail_project_generation('11111111-1111-4111-8111-111111111111',(select run_id from public.project_generations where project_id='11111111-1111-4111-8111-111111111111'),'fixture modification failure');
do $$ begin if (select credit from public.users where id='credit-test-user')<>80 then raise exception 'modification failure did not refund'; end if; end $$;

update public.users set credit=10 where id='credit-test-user';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"credit-test-user","role":"authenticated"}',true);
do $$
begin
  begin
    perform public.queue_project_generation('11111111-1111-4111-8111-111111111111',null,true);
    raise exception 'insufficient credits were accepted';
  exception when raise_exception then
    if sqlerrm<>'insufficient_credits' then raise; end if;
  end;
end $$;

reset role;
rollback;
select 'generation credit checks passed' as result;
