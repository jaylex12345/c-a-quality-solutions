-- LOCAL CAQ-STAGING ONLY. Synthetic fixtures; all changes are rolled back.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $test$
DECLARE
 owner_id uuid; actor uuid:=gen_random_uuid(); driver_id uuid; customer_id uuid;
 booking_id uuid; delivery_id uuid; s1 uuid:=gen_random_uuid(); s2 uuid:=gen_random_uuid();
 s3 uuid:=gen_random_uuid(); s4 uuid:=gen_random_uuid(); ref text:='CAQ-MAP-TEST-'||gen_random_uuid()::text;
 mail text:='map-test-'||gen_random_uuid()::text||'@example.invalid';
 data jsonb;
BEGIN
 SELECT a.id INTO owner_id FROM public.admin_users a JOIN auth.users u ON u.id=a.id
 WHERE a.role='super_admin' AND lower(a.status)='active' AND u.email_confirmed_at IS NOT NULL
 AND lower(u.email)=lower(a.email) AND lower(u.email) IN ('james@caqualitysolutions.com','alexisbright@caqualitysolutions.com') LIMIT 1;
 IF owner_id IS NULL THEN
  IF EXISTS(SELECT 1 FROM auth.users WHERE lower(email)='james@caqualitysolutions.com') THEN
   RAISE EXCEPTION 'Staging owner exists but is not an eligible active owner; no fixture changes committed';
  END IF;
  owner_id:=gen_random_uuid();
  INSERT INTO auth.users(id,email,aud,role,email_confirmed_at,created_at,updated_at)
   VALUES(owner_id,'james@caqualitysolutions.com','authenticated','authenticated',now(),now(),now());
  INSERT INTO public.admin_users(id,email,full_name,role,status)
   VALUES(owner_id,'james@caqualitysolutions.com','Synthetic staging owner','super_admin','active');
 END IF;
 INSERT INTO auth.users(id,email,aud,role,email_confirmed_at,created_at,updated_at)
 VALUES(actor,mail,'authenticated','authenticated',now(),now(),now());
 IF public.caq_driver_enroll(owner_id,actor,'Synthetic Map Driver',mail) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Synthetic driver enrollment failed';
 END IF;
 SELECT id INTO driver_id FROM public.drivers WHERE auth_user_id=actor;
 INSERT INTO public.customers(business_name,contact_person,email,phone,account_status)
 VALUES('Synthetic map customer','Synthetic map customer',mail,'5550100','Active') RETURNING id INTO customer_id;
 INSERT INTO public.bookings(booking_request_id,customer_id,tracking_number,customer_name,customer_email,customer_phone,package_type,pickup_address,destination_address,estimated_distance_miles,estimated_price,delivery_date,status,booking_status,payment_status,source,invoice_status,caq_quote_approved_at,caq_quote_acceptance_reference)
 VALUES(gen_random_uuid(),customer_id,ref,'Synthetic map customer',mail,'5550100','Standard Courier','Synthetic pickup','Synthetic dropoff',10,82.50,current_date,'Pending','Pending Dispatch','Pending','website_pay_after','not_created',now(),'Synthetic staging acceptance') RETURNING id INTO booking_id;
 IF public.caq_owner_delivery(booking_id,'promote','',owner_id) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Synthetic booking promotion failed';
 END IF;
 SELECT id INTO delivery_id FROM public.deliveries WHERE tracking_number=ref;
 IF public.caq_dispatch_assign(owner_id,booking_id,delivery_id,driver_id) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Synthetic driver assignment failed';
 END IF;
 IF public.caq_gps_driver(actor,delivery_id,s1,'start',39,-77,40) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Private start failed'; END IF;
 data:=public.caq_gps_owner(owner_id);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(data) x WHERE x->>'reference'=ref AND x->'map_consented'='false'::jsonb) THEN RAISE EXCEPTION 'Private location was not list-only'; END IF;
 IF public.caq_gps_owner(actor) IS NOT NULL THEN RAISE EXCEPTION 'Driver gained owner location access'; END IF;
 IF public.caq_gps_driver_map_start(actor,delivery_id,s1,'update',39,-77,40) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Consent escalation via update accepted'; END IF;
 IF public.caq_gps_driver(actor,delivery_id,s1,'stop',NULL,NULL,NULL) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Private stop failed'; END IF;
 IF public.caq_gps_driver_map_start(actor,delivery_id,s2,'start',39,-77,40) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Map consent start failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.caq_gps_owner(owner_id)) x WHERE x->>'reference'=ref AND x->'map_consented'='true'::jsonb) THEN RAISE EXCEPTION 'Map consent not recorded'; END IF;
 UPDATE public.caq_live_driver_locations l SET updated_at=now()-interval '30 seconds' WHERE l.session_id=s2;
 IF public.caq_gps_driver(actor,delivery_id,s2,'update',39.01,-77.01,35) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Consented update failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.caq_live_driver_locations l WHERE l.session_id=s2 AND l.map_consented AND l.latitude=39.01) THEN RAISE EXCEPTION 'Update lost consent or coordinates'; END IF;
 UPDATE public.caq_live_driver_locations SET updated_at=now()-interval '91 seconds' WHERE session_id=s2;
 IF public.caq_gps_driver(actor,delivery_id,s3,'start',39,-77,40) IS DISTINCT FROM true THEN RAISE EXCEPTION 'New private lease could not replace stale lease'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.caq_live_driver_locations l WHERE l.session_id=s3 AND NOT l.map_consented) THEN RAISE EXCEPTION 'Old consent leaked into new session'; END IF;
 UPDATE public.caq_live_driver_locations SET updated_at=now()-interval '91 seconds' WHERE session_id=s3;
 data:=public.caq_gps_owner(owner_id);
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(data) x WHERE x->>'reference'=ref) OR EXISTS(SELECT 1 FROM public.caq_live_driver_locations WHERE session_id=s3) THEN RAISE EXCEPTION 'Expired location retained'; END IF;
 IF public.caq_gps_driver_map_start(actor,delivery_id,s4,'start',39,-77,40) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Final consented start failed'; END IF;
 IF public.caq_gps_driver(actor,delivery_id,s4,'stop',NULL,NULL,NULL) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Stop rejected'; END IF;
 IF EXISTS(SELECT 1 FROM public.caq_live_driver_locations WHERE session_id=s4) THEN RAISE EXCEPTION 'Stop failed to remove location'; END IF;
 RAISE NOTICE 'PASS: private start, owner auth, consent upgrade blocked, explicit start, update, lease replacement, expiry and stop';
END $test$;
ROLLBACK;
SELECT 'CAQ STAGING MAP CONSENT TEST PASSED - ALL FIXTURES ROLLED BACK' AS result;
