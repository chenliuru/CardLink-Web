-- E1.6.6 three synthetic actors. Execute the whole DO block. On success the inner block rolls back.
do $exercise$
declare
 tag text:=gen_random_uuid()::text;
 own text:='test-owner-'||tag; src text:='test-source-'||tag; dst text:='test-target-'||tag;
 o text:=jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text;
 a text:=jsonb_build_object('sub',src,'role','authenticated','is_anonymous',false)::text;
 b text:=jsonb_build_object('sub',dst,'role','authenticated','is_anonymous',false)::text;
 car uuid; h uuid; inv uuid; stock uuid; bill uuid; parcel uuid;
 p jsonb; r jsonb; q jsonb; tx jsonb; offer jsonb; first_offer jsonb; ticket jsonb; paid jsonb;
 arrival timestamptz; due_time timestamptz; blocked boolean; phase text:='init';
 pic text:='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAoAEADASIAAhEBAxEB/8QAGwABAAICAwAAAAAAAAAAAAAAAAQFAgMBBgf/xAAtEAABBAIBAgQDCQAAAAAAAAABAAIDBAUREhMxBhQiQSFRcTI2UmFzgZGhsf/EABcBAQADAAAAAAAAAAAAAAAAAAABAwT/xAAdEQEBAAMAAgMAAAAAAAAAAAABAAIDERIxQVFh/9oADAMBAAIRAxEAPwD2ZEUS7dkp8OFGza5730A08dfPk4KQV4Sloqih4gZkIW2I8ddZXcxzxM9rA3Q38nE+2uy5p503mwSRYnICKfiWyubHxAPufXvX7Kx1ZnenqVsiq5M7EJ5oq9K5bEDuEj4IwWtd7j4kbI/Lawv59uOY6WXGX3QtDdytYzj6ta7uB7nXbuhqzXnJW6KLSuPuB5fRs1eOtdcNHL6cXFSlWiPGRERRKg8PfcmH9CT/AFy1eHIJRisdIc3Jx6LD5fjFrsPT9nf97XYI68MMAgihjZEBoRtaA0D6KKzCYmKRskeLpsewgtc2uwEEdiDpaXdi+X69+H7lU24mUfO3cXnI6+nvkmgk4vjMg7j5tJI9iss3Zfd8E+akj6b5mQPcz8JL2nSuJMZj5puvLQrPl3vm6Fpd/OlulhiniMU0TJIzrbXtBB0dj4FDdiOLz0y2IiLNIiIkiIiSIiJIiIkv/9k=';
begin
 begin
  insert into public.cl_beta_allowed(uid) values(own),(src),(dst);
  insert into public.cl_profiles(uid,nickname) values(own,'模拟车主'),(src,'模拟原车员'),(dst,'模拟接位人');
  perform set_config('request.jwt.claims',o,true);
  perform public.cl_web_e13('payment.save',jsonb_build_object('ownerUid',own,'revision','empty','label','模拟收款',
    'codes',jsonb_build_array(jsonb_build_object('name','模拟码','image',pic)),'commandId',gen_random_uuid()));
  p:=jsonb_build_object('request_id',gen_random_uuid(),'title','模拟转位验收','artist','测试团','set_count',1,'total_cents',600,
    'members','[{"name":"A","price_cents":100},{"name":"B","price_cents":200},{"name":"C","price_cents":300}]'::jsonb,
    'price_mode','manual','seat_rule','queue','return_rule','before_formed','cutoff',now()+interval '7 days','storage_days',30,'storage_mode','separate');
  car:=(public.cl_web_b1('create',p)->>'id')::uuid;
  perform public.cl_web_d2('rules.save',jsonb_build_object('revision',0,'regions','["新疆"]'::jsonb,'base_cents',600,
    'remote_cents',1200,'per_card',false,'unit_cents',0,'catalog','[{"name":"模拟卡套","unit_cents":50}]'::jsonb,'days',7,'commandId',gen_random_uuid()));
  inv:=(public.cl_web_b2('detail',jsonb_build_object('id',car))->>'invite')::uuid;
  perform set_config('request.jwt.claims',a,true);
  perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
  p:=jsonb_build_object('carId',car,'quantities','{"A":1,"B":1,"C":1}'::jsonb,'commandId',gen_random_uuid());
  r:=public.cl_web_b2('claims.preview',p);
  perform public.cl_web_b2('claims.confirm',p||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
  select id into strict h from public.cl_web_claims where car_id=car and user_uid=src;
  perform set_config('request.jwt.claims',o,true);
  perform public.cl_web_c2('sets.lock',jsonb_build_object('carId',car,'setIds','[1]'::jsonb,'keepOpen',true,
    'dueAt',now()+interval '7 days','instruction','模拟付款','commandId',gen_random_uuid()));
  select id into strict bill from public.cl_web_bills where car_id=car and user_uid=src;
  phase:='extras';
  for p in select value from jsonb_array_elements('[{"title":"模拟按张","price":100,"method":"card","basis":"total"},{"title":"模拟按人","price":655,"method":"person","basis":"unit"}]'::jsonb)
  loop
   p:=p||jsonb_build_object('carId',car,'claimIds',jsonb_build_array(h),'dueAt',now()+interval '7 days','instruction','模拟原单私有备注');
   r:=public.cl_web_e11('extra.preview',p);
   perform public.cl_web_e11('extra.issue',p||jsonb_build_object('expected',r,'amounts',jsonb_build_object(r->0->>'ref',r->0->'suggested'),'commandId',gen_random_uuid()));
  end loop;
  phase:='arrival';
  perform public.cl_web_d1('progress.add',jsonb_build_object('carId',car,'stage','ORDERED','orderProof',pic,'commandId',gen_random_uuid()));
  perform public.cl_web_d1('progress.add',jsonb_build_object('carId',car,'stage','IN_TRANSIT','commandId',gen_random_uuid()));
  perform public.cl_web_d1('progress.add',jsonb_build_object('carId',car,'stage','ARRIVED','arrivedAt',now()-interval '1 day','commandId',gen_random_uuid()));
  select id,arrived_at,storage_due_at into strict stock,arrival,due_time from public.cl_web_arrivals where car_id=car and member_name='A';
  -- End of shared scenario setup.
  phase:='invitation';
  perform set_config('request.jwt.claims',a,true);
  p:=jsonb_build_object('claimId',h,'members','["A"]'::jsonb);
  q:=public.cl_web_e165('quote',p);
  if jsonb_array_length(q#>'{0,extras}') is distinct from 2 or q::text like '%模拟原单私有备注%' then raise exception 'quote';end if;
  p:=p||jsonb_build_object('expectedQuote',q);
  ticket:=public.cl_web_e165('create',p||jsonb_build_object('commandId',gen_random_uuid()));
  perform public.cl_web_e165('withdraw',jsonb_build_object('id',ticket->'id','commandId',gen_random_uuid()));
  perform set_config('request.jwt.claims',b,true);
  blocked:=false;
  begin
   perform public.cl_web_e165('invite.preview',jsonb_build_object('invite',ticket->'invite'));
  exception when others then blocked:=sqlerrm like '%邀请无效%';end;
  if not blocked then raise exception 'withdrawn invite';end if;
  perform set_config('request.jwt.claims',a,true);
  ticket:=public.cl_web_e165('create',p||jsonb_build_object('commandId',gen_random_uuid()));
  perform set_config('request.jwt.claims',b,true);
  r:=public.cl_web_e165('invite.preview',jsonb_build_object('invite',ticket->'invite'));
  if r->'quote' is distinct from q then raise exception 'invite preview';end if;
  perform public.cl_web_e165('accept',jsonb_build_object('invite',ticket->'invite','expectedQuote',q,'commandId',gen_random_uuid()));
  select jsonb_agg(coalesce((v->>'move')::int,200) order by n),jsonb_agg(coalesce((v->>'move')::int,234) order by n)
   into first_offer,offer from jsonb_array_elements(q#>'{0,extras}') with ordinality f(v,n);
  if not (offer @> '[34,234]'::jsonb) then raise exception 'rounding';end if;
  phase:='allocation';
  perform set_config('request.jwt.claims',o,true);
  tx:=jsonb_build_object('id',ticket->'id','expectedQuote',q,'version',0,'offer',first_offer);
  perform public.cl_web_e165('allocate',tx||jsonb_build_object('commandId',gen_random_uuid()));
  tx:=tx||'{"version":1}'::jsonb;
  perform set_config('request.jwt.claims',a,true);
  perform public.cl_web_e165('confirm',tx||jsonb_build_object('commandId',gen_random_uuid()));
  perform set_config('request.jwt.claims',o,true);
  perform public.cl_web_e165('allocate',tx||jsonb_build_object('offer',offer,'commandId',gen_random_uuid()));
  perform set_config('request.jwt.claims',b,true);
  blocked:=false;
  begin
   perform public.cl_web_e165('confirm',tx||jsonb_build_object('commandId',gen_random_uuid()));
  exception when others then blocked:=sqlerrm like '%版本%';end;
  if not blocked then raise exception 'stale allocation';end if;
  tx:=tx||jsonb_build_object('offer',offer,'version',2);
  perform public.cl_web_e165('confirm',tx||jsonb_build_object('commandId',gen_random_uuid()));
  perform set_config('request.jwt.claims',o,true);
  blocked:=false;
  begin
   perform public.cl_web_e165('approve',tx||jsonb_build_object('commandId',gen_random_uuid()));
  exception when others then blocked:=sqlerrm like '%双方%';end;
  if not blocked then raise exception 'missing source confirmation';end if;
  perform set_config('request.jwt.claims',a,true);
  perform public.cl_web_e165('confirm',tx||jsonb_build_object('commandId',gen_random_uuid()));
  phase:='approval';
  perform set_config('request.jwt.claims',o,true);
  if public.cl_web_c24('notifications.listRole','{"view":"owner"}')->>'transfer_count' is distinct from '1' then raise exception 'todo';end if;
  tx:=tx||jsonb_build_object('commandId',gen_random_uuid());
  r:=public.cl_web_e165('approve',tx);
  if r->>'state' is distinct from 'APPROVED' or public.cl_web_e165('approve',tx) is distinct from r then raise exception 'approval retry';end if;
  if not exists(select from public.cl_web_arrivals where id=stock and user_uid=dst and arrived_at=arrival and storage_due_at=due_time)
   or (select sum(active_cents) from public.cl_web_bills where car_id=car and user_uid=src) is distinct from 987
   or (select sum(active_cents) from public.cl_web_bills where car_id=car and user_uid=dst) is distinct from 368
   then raise exception 'handoff';end if;
  perform set_config('request.jwt.claims',a,true);
  blocked:=false;
  begin
   perform public.cl_web_d2('parcel.preview',jsonb_build_object('ids',jsonb_build_array(stock)));
  exception when others then blocked:=sqlerrm like '%自己的%';end;
  if not blocked then raise exception 'source still able to request';end if;
  phase:='batch';
  perform set_config('request.jwt.claims',b,true);
  select jsonb_agg(id) into q from public.cl_web_bills where car_id=car and user_uid=dst;
  if jsonb_array_length(q) is distinct from 3 or public.cl_web_c2('bills.list','{"view":"member"}')::text like '%模拟原单私有备注%'
   then raise exception 'recipient bills';end if;
  paid:=public.cl_web_c24('batch.submit',jsonb_build_object('billIds',q,'submittedCents',368,'image',pic,'commandId',gen_random_uuid()));
  perform set_config('request.jwt.claims',o,true);
  perform public.cl_web_c24('batch.review',jsonb_build_object('batchId',paid->'batch_id','decision','APPROVED','commandId',gen_random_uuid()));
  if (select sum(confirmed_cents) from public.cl_web_bills where car_id=car and user_uid=dst) is distinct from 368 then raise exception 'amount';end if;
  phase:='parcel';
  perform set_config('request.jwt.claims',b,true);
  p:=jsonb_build_object('ids',jsonb_build_array(stock));
  r:=public.cl_web_d2('parcel.preview',p);
  paid:=public.cl_web_d2('parcel.create',p||jsonb_build_object('stockIds',r->'stockIds','ruleRevision',1,'quantities','[1]'::jsonb,
   'province','北京','recipient','模拟收件人','phone','00000000000','address','模拟街道一号','expectedCents',650,'payCents',650,'image',pic,'commandId',gen_random_uuid()));
  perform set_config('request.jwt.claims',o,true);
  select v into strict r from jsonb_array_elements(public.cl_web_c2('bills.list','{"view":"owner"}')) v where v->>'id'=paid->>'bill_id';
  perform public.cl_web_c2('proof.review',jsonb_build_object('billId',paid->'bill_id','proofId',r#>'{proofs,0,id}','expectedCents',650,'decision','APPROVED','commandId',gen_random_uuid()));
  phase:='delivery';
  r:=public.cl_web_d2('parcel.list','{"view":"owner"}')->0;
  parcel:=(r->>'id')::uuid;
  perform public.cl_web_d2('parcel.pack',p||jsonb_build_object('id',parcel,'revision',r->'revision','commandId',gen_random_uuid()));
  r:=public.cl_web_d2('parcel.list','{"view":"owner"}')->0;
  perform public.cl_web_d2('parcel.ship',jsonb_build_object('id',parcel,'revision',r->'revision','carrier','模拟快递','tracking','TEST166','commandId',gen_random_uuid()));
  perform set_config('request.jwt.claims',b,true);
  r:=public.cl_web_d2('parcel.list','{"view":"member"}')->0;
  perform public.cl_web_d2('parcel.receive',jsonb_build_object('id',parcel,'revision',r->'revision','commandId',gen_random_uuid()));
  perform set_config('request.jwt.claims',o,true);
  if public.cl_web_d2('parcel.list','{"view":"owner"}')#>>'{0,received_at}' is null or
   not exists(select from jsonb_array_elements(public.cl_web_c24('notifications.listRole','{"view":"owner"}')->'rows') v where v->>'kind'='SHIP_RECEIVED')
   then raise exception 'receipt';end if;
  phase:='done';
  raise exception using errcode='ZX166',message='rollback';
 exception when sqlstate 'ZX166' then
  if phase<>'done' then raise;end if;
 end;
 if exists(select from public.cl_beta_allowed where uid in (own,src,dst))
  or exists(select from public.cl_profiles where uid in (own,src,dst))
  or exists(select from public.cl_web_cars where id=car)
  or exists(select from public.cl_web_bills where owner_uid=own)
  or exists(select from public.cl_web_transfers where owner_uid=own)
  or exists(select from public.cl_web_d2_parcels where owner_uid=own)
  or exists(select from public.cl_web_notifications where recipient_uid in (own,src,dst))
  then raise exception 'rollback check failed';end if;
end $exercise$;
