-- Run with C2 migration inside one rollback transaction before deployment.
begin;
do $test$
declare suf text:=replace(gen_random_uuid()::text,'-',''); own text:='c2-owner-'||suf; member1 text:='c2-member1-'||suf; member2 text:='c2-member2-'||suf; visitor text:='c2-visitor-'||suf;
 cid uuid; payload jsonb; inv uuid; q jsonb; p jsonb; r jsonb; bill1 uuid; bill2 uuid; claim1 uuid; claim2 uuid; blocked boolean; cmd uuid; deadline timestamptz:=now()+interval '1 day'; cnt int; proof1 uuid; proof2 uuid; old_proof uuid; img text; rev bigint; onecar uuid;
begin
 insert into public.cl_beta_allowed(uid) values(own),(member1),(member2),(visitor);
 insert into public.cl_profiles(uid,nickname) values(own,'测试车主'),(member1,'车员甲'),(member2,'车员乙'),(visitor,'浏览者');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
 payload:=jsonb_build_object('request_id',gen_random_uuid(),'title','C2 回滚测试','artist','测试团','set_count',3,'total_cents',1000,'members','[{"name":"1","price_cents":600},{"name":"2","price_cents":400}]'::jsonb,'price_mode','manual','seat_rule','queue','return_rule','before_formed','cutoff',now()+interval '7 days','storage_days',30,'storage_mode','latest');
 cid:=(public.cl_web_b1('create',payload)->>'id')::uuid;
 inv:=(public.cl_web_b2('detail',jsonb_build_object('id',cid))->>'invite')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',member1,'role','authenticated','is_anonymous',false)::text,true);
 perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
 q:=jsonb_build_object('carId',cid,'quantities','{"1":3}'::jsonb,'commandId',gen_random_uuid());
 r:=public.cl_web_b2('claims.preview',q);
 perform public.cl_web_b2('claims.confirm',q||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
 perform set_config('request.jwt.claims',jsonb_build_object('sub',member2,'role','authenticated','is_anonymous',false)::text,true);
 perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
 q:=jsonb_build_object('carId',cid,'quantities','{"2":3}'::jsonb,'commandId',gen_random_uuid());
 r:=public.cl_web_b2('claims.preview',q);
 perform public.cl_web_b2('claims.confirm',q||jsonb_build_object('revision',r->'revision','digest',r->'digest'));
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);

 -- Invalid deadline must not leave a locked set or bill.
 p:=jsonb_build_object('carId',cid,'setIds','[1,2]'::jsonb,'dueAt',now()-interval '1 day','commandId',gen_random_uuid());
 blocked:=false;begin perform public.cl_web_c2('sets.lock',p);exception when others then blocked:=sqlerrm='付款截止时间或说明无效';end;if not blocked then raise exception 'Invalid deadline accepted';end if;
 if exists(select 1 from public.cl_web_sets x where x.car_id=cid and x.state='locked') then raise exception 'Invalid lock persisted';end if;
 p:=p||jsonb_build_object('dueAt',deadline,'commandId',gen_random_uuid());
 r:=public.cl_web_c2('sets.lock',p);
 if r->'billing'->>'issued'<>'2' or r->'billing'->>'count'<>'4' then raise exception 'Auto bills wrong %',r;end if;
 if public.cl_web_c2('sets.lock',p) is distinct from r then raise exception 'Lock retry failed';end if;
 select count(*) into cnt from public.cl_web_bill_lines l join public.cl_web_bills x on x.id=l.bill_id where x.car_id=cid;
 if cnt<>4 then raise exception 'Repeated lines';end if;
 select x.id into bill1 from public.cl_web_bills x where x.car_id=cid and x.user_uid=member1;
 select x.id into bill2 from public.cl_web_bills x where x.car_id=cid and x.user_uid=member2;
 if not exists(select 1 from public.cl_web_bills x where x.id=bill1 and x.active_cents=1200 and x.status='UNPAID') then raise exception 'Incorrect automatic amount';end if;
 -- Use a small synthetic JPEG; never use actual payment information.
 img:='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAMAAwDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD12iiigD//2Q==';
 perform set_config('request.jwt.claims',jsonb_build_object('sub',member1,'role','authenticated','is_anonymous',false)::text,true);
 r:=public.cl_web_c2('bills.list',jsonb_build_object('view','member','carId',cid));if jsonb_array_length(r)<>1 then raise exception 'Bill isolation';end if;
 blocked:=false;begin perform public.cl_web_c2('proof.submit',jsonb_build_object('billId',bill2,'expectedCents',800,'image',img,'commandId',gen_random_uuid()));exception when others then blocked:=sqlerrm='无权操作此账单';end;if not blocked then raise exception 'Foreign proof submission allowed';end if;
 blocked:=false;begin perform public.cl_web_c2('proof.submit',jsonb_build_object('billId',bill1,'expectedCents',1200,'image','invalid','commandId',gen_random_uuid()));exception when others then blocked:=sqlerrm='凭证图片无效或过大';end;if not blocked then raise exception 'Invalid image accepted';end if;
 p:=jsonb_build_object('billId',bill1,'expectedCents',1200,'image',img,'commandId',gen_random_uuid());
 r:=public.cl_web_c2('proof.submit',p);proof1:=(r->>'proof_id')::uuid;old_proof:=proof1;
 if public.cl_web_c2('proof.submit',p) is distinct from r then raise exception 'Proof idempotency';end if;
 blocked:=false;begin perform public.cl_web_c2('proof.submit',p||jsonb_build_object('commandId',gen_random_uuid()));exception when others then blocked:=sqlerrm='当前账单不可提交凭证';end;if not blocked then raise exception 'Duplicate pending proof';end if;
 if public.cl_web_c2('proof.get',jsonb_build_object('proofId',proof1))->>'image'<>img then raise exception 'JPEG roundtrip failed';end if;
 r:=public.cl_web_c2('bills.list',jsonb_build_object('view','member','carId',cid));if r->0->>'status'<>'PENDING_REVIEW' or r->0->'proofs'->0->>'id'<>proof1::text or r::text like '%base64%' then raise exception 'Pending metadata wrong';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',visitor,'role','authenticated','is_anonymous',false)::text,true);
 perform public.cl_web_b2('join',jsonb_build_object('invite',inv));
 blocked:=false;begin perform public.cl_web_c2('proof.get',jsonb_build_object('proofId',proof1));exception when others then blocked:=sqlerrm='无权查看该付款凭证';end;if not blocked then raise exception 'Visitor image leak';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',member2,'role','authenticated','is_anonymous',false)::text,true);
 blocked:=false;begin perform public.cl_web_c2('proof.get',jsonb_build_object('proofId',proof1));exception when others then blocked:=sqlerrm='无权查看该付款凭证';end;if not blocked then raise exception 'Other participant image leak';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
 if public.cl_web_c2('proof.get',jsonb_build_object('proofId',proof1))->>'image'<>img then raise exception 'Owner cannot retrieve image';end if;
 p:=jsonb_build_object('billId',bill1,'proofId',proof1,'expectedCents',1200,'decision','REJECTED','note','模拟驳回','commandId',gen_random_uuid());
 perform public.cl_web_c2('proof.review',p);
 if not exists(select 1 from public.cl_web_bills x where x.id=bill1 and x.status='REJECTED') then raise exception 'Rejection failed';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',member1,'role','authenticated','is_anonymous',false)::text,true);
 r:=public.cl_web_c2('proof.submit',jsonb_build_object('billId',bill1,'expectedCents',1200,'image',img,'commandId',gen_random_uuid()));proof2:=(r->>'proof_id')::uuid;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
 blocked:=false;begin perform public.cl_web_c2('proof.review',p||jsonb_build_object('decision','APPROVED','commandId',gen_random_uuid()));exception when others then blocked:=sqlerrm='该凭证已处理，请刷新';end;if not blocked then raise exception 'Outdated proof reviewed';end if;
 -- Cancel one line while reviewing: preserve original evidence and require private explanation.
 select x.id into claim1 from public.cl_web_claims x where x.car_id=cid and x.user_uid=member1 and x.set_no=1;
 perform public.cl_web_b2('orders.cancel',jsonb_build_object('carId',cid,'claimId',claim1,'reason','模拟取消','commandId',gen_random_uuid()));
 p:=jsonb_build_object('billId',bill1,'proofId',proof2,'expectedCents',600,'decision','APPROVED','note','已私下处理原付款','commandId',gen_random_uuid());
 perform public.cl_web_c2('proof.review',p);
 if not exists(select 1 from public.cl_web_bills x where x.id=bill1 and x.status='PAID' and x.active_cents=600 and x.confirmed_cents=1200 and x.private_resolution='PENDING') then raise exception 'Cancellation/review history lost';end if;
 if (select count(*) from public.cl_web_payment_proofs x where x.bill_id=bill1)<>2 then raise exception 'Evidence history lost';end if;
 if has_table_privilege('authenticated','public.cl_web_payment_proofs','SELECT') or has_function_privilege('anon','public.cl_web_c2(text,jsonb)','EXECUTE') then raise exception 'Proof grants leaked';end if;
 -- A fully cancelled car must preserve original bills/proofs and never reopen.
 select revision into rev from public.cl_web_cars where id=cid;
 p:=jsonb_build_object('carId',cid,'targetCount',0,'revision',rev,'reason','模拟整车取消','commandId',gen_random_uuid());
 blocked:=false; begin
  perform public.cl_web_b2('sets.reduce',p||jsonb_build_object('revision',rev-1));
 exception when others then blocked:=sqlerrm='车次状态已变化，请刷新后重新确认';end;
 if not blocked then raise exception 'Stale cancellation accepted';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',member1,'role','authenticated','is_anonymous',false)::text,true);
 blocked:=false;begin perform public.cl_web_b2('sets.reduce',p);exception when others then blocked:=sqlerrm='FORBIDDEN';end;
 if not blocked then raise exception 'Non-owner cancelled car';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',own,'role','authenticated','is_anonymous',false)::text,true);
 r:=public.cl_web_b2('sets.reduce',p);
 if r->>'target_count'<>'0' or (select set_count from public.cl_web_cars where id=cid)<>0 then raise exception 'Car not closed';end if;
 if public.cl_web_b2('sets.reduce',p) is distinct from r then raise exception 'Cancellation retry failed';end if;
 if exists(select 1 from public.cl_web_sets where car_id=cid and state<>'cancelled') or exists(select 1 from public.cl_web_claims where car_id=cid and status='ACTIVE') then raise exception 'Residual active sets or claims';end if;
 if not exists(select 1 from public.cl_web_bills x where x.id=bill1 and x.status='PAID' and x.active_cents=0 and x.confirmed_cents=1200 and x.private_resolution='PENDING') then raise exception 'Paid history lost';end if;
 if not exists(select 1 from public.cl_web_bills x where x.id=bill2 and x.status='CANCELLED' and x.active_cents=0) then raise exception 'Unpaid bill not cancelled';end if;
 if (select count(*) from public.cl_web_payment_proofs x where x.bill_id=bill1)<>2 then raise exception 'Proof history lost';end if;
 blocked:=false;begin perform public.cl_web_b2('sets.expand',jsonb_build_object('carId',cid,'addCount',1,'commandId',gen_random_uuid()));exception when others then blocked:=sqlerrm='CAR_CLOSED';end;
 if not blocked then raise exception 'Cancelled car reopened';end if;
 blocked:=false;begin perform public.cl_web_b2('claims.preview',jsonb_build_object('carId',cid,'quantities','{"1":1}'::jsonb));exception when others then blocked:=sqlerrm='CAR_CLOSED';end;
 if not blocked then raise exception 'Cancelled car admitted claim';end if;
 -- Single-set cancellation through manual selection.
 onecar:=(public.cl_web_b1('create',payload||jsonb_build_object('request_id',gen_random_uuid(),'set_count',1))->>'id')::uuid;
 select revision into rev from public.cl_web_cars where id=onecar;
 r:=public.cl_web_b2('sets.reduce',jsonb_build_object('carId',onecar,'setIds','[1]'::jsonb,'revision',rev,'reason','单套取消','commandId',gen_random_uuid()));
 if r->>'target_count'<>'0' then raise exception 'Single manual cancellation failed';end if;
end $test$;
select 'C2 lock, proof and cancel-all regression passed; rollback' as result;
rollback;
