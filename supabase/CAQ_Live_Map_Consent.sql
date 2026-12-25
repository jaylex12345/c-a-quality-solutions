-- CAQ optional map consent. Run in staging first; keep ROLLBACK for rehearsal.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
ALTER TABLE public.caq_live_driver_locations ADD COLUMN IF NOT EXISTS map_consented boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.caq_gps_driver(p_actor uuid,p_delivery uuid,p_session uuid,p_action text,p_lat double precision,p_lon double precision,p_accuracy double precision)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.bookings%rowtype; d public.deliveries%rowtype; r public.drivers%rowtype;
 ref text; loc public.caq_live_driver_locations%rowtype;
BEGIN
 IF p_actor IS NULL OR p_delivery IS NULL OR p_session IS NULL OR p_action IS NULL THEN RETURN false; END IF;
 -- A stop can remove only this caller's own lease, even if assignment has ended.
 IF p_action='stop' THEN
  DELETE FROM public.caq_live_driver_locations WHERE actor_auth_id=p_actor AND delivery_id=p_delivery AND session_id=p_session;
  RETURN true;
 END IF;
 IF p_action NOT IN ('start','update') OR p_lat IS NULL OR p_lon IS NULL OR p_accuracy IS NULL
 OR NOT(p_lat BETWEEN -90 AND 90 AND p_lon BETWEEN -180 AND 180 AND p_accuracy BETWEEN 0 AND 10000) THEN RETURN false; END IF;
 SELECT tracking_number INTO ref FROM public.deliveries WHERE id=p_delivery;
 IF NOT FOUND OR ref IS NULL THEN RETURN false; END IF;
 SELECT * INTO b FROM public.bookings WHERE tracking_number=ref FOR SHARE;
 IF NOT FOUND OR b.source IS DISTINCT FROM 'website_pay_after' OR b.booking_status IS DISTINCT FROM 'Dispatched'
 OR b.caq_quote_approved_at IS NULL OR b.estimated_price IS NULL OR b.estimated_price<=0 OR b.stripe_invoice_id IS NOT NULL
 OR (SELECT count(*) FROM public.bookings WHERE tracking_number=ref)<>1 THEN RETURN false; END IF;
 SELECT * INTO d FROM public.deliveries WHERE id=p_delivery FOR SHARE;
 IF NOT FOUND OR d.tracking_number IS DISTINCT FROM b.tracking_number OR d.source IS DISTINCT FROM 'website_pay_after'
 OR d.booking_status IS DISTINCT FROM 'Dispatched' OR d.assignment_status IS DISTINCT FROM 'Assigned'
 OR d.driver_id IS NULL OR d.caq_assigned_at IS NULL OR d.caq_assigned_by IS NULL
 OR d.status IS NULL OR d.status NOT IN ('Assigned','Picked Up','In Transit','Out for Delivery')
 OR COALESCE(d.caq_pod_state,'') IN ('Submitted','Verified') OR d.delivered_at IS NOT NULL OR d.caq_completed_by IS NOT NULL
 OR (SELECT count(*) FROM public.deliveries WHERE tracking_number=ref)<>1 THEN RETURN false; END IF;
 -- Serialize all leases per driver, including attempts from two different jobs.
 SELECT * INTO r FROM public.drivers WHERE id=d.driver_id FOR UPDATE;
 IF NOT FOUND OR r.auth_user_id IS DISTINCT FROM p_actor OR r.is_active IS DISTINCT FROM true
 OR r.account_status IS DISTINCT FROM 'Active' OR r.role IS DISTINCT FROM 'Driver' THEN RETURN false; END IF;
 PERFORM 1 FROM auth.users u WHERE u.id=p_actor AND u.email_confirmed_at IS NOT NULL
 AND lower(u.email)=lower(r.email) AND lower(u.email) NOT IN ('james@caqualitysolutions.com','alexisbright@caqualitysolutions.com')
 AND NOT EXISTS(SELECT 1 FROM public.admin_users a WHERE a.id=u.id) FOR SHARE OF u;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO loc FROM public.caq_live_driver_locations WHERE driver_id=r.id FOR UPDATE;
 IF p_action='start' THEN
  IF FOUND AND loc.updated_at>now()-interval '90 seconds' THEN RETURN false; END IF;
  INSERT INTO public.caq_live_driver_locations(driver_id,delivery_id,actor_auth_id,session_id,latitude,longitude,accuracy_m,started_at,updated_at,map_consented)
  VALUES(r.id,d.id,p_actor,p_session,p_lat,p_lon,p_accuracy,now(),now(),false)
  ON CONFLICT(driver_id) DO UPDATE SET delivery_id=EXCLUDED.delivery_id,actor_auth_id=EXCLUDED.actor_auth_id,
  session_id=EXCLUDED.session_id,latitude=EXCLUDED.latitude,longitude=EXCLUDED.longitude,accuracy_m=EXCLUDED.accuracy_m,
  started_at=now(),updated_at=now(),map_consented=false;
  RETURN true;
 END IF;
 IF NOT FOUND OR loc.session_id IS DISTINCT FROM p_session OR loc.delivery_id IS DISTINCT FROM d.id
 OR loc.actor_auth_id IS DISTINCT FROM p_actor OR loc.updated_at<=now()-interval '90 seconds'
 OR loc.started_at<=now()-interval '10 minutes' THEN RETURN false; END IF;
 -- Server-side rate limit; accept no faster than 20 seconds without changing coordinates.
 IF loc.updated_at>now()-interval '20 seconds' THEN RETURN true; END IF;
 UPDATE public.caq_live_driver_locations SET latitude=p_lat,longitude=p_lon,accuracy_m=p_accuracy,updated_at=now() WHERE driver_id=r.id;
 RETURN true;
END $$;


-- Existing clients can share coordinates but cannot opt into Google Maps.
-- Only the authenticated server's newly consented start calls this wrapper.
CREATE OR REPLACE FUNCTION public.caq_gps_driver_map_start(p_actor uuid,p_delivery uuid,p_session uuid,p_action text,p_lat double precision,p_lon double precision,p_accuracy double precision)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_action IS DISTINCT FROM 'start' THEN RETURN false; END IF;
 IF public.caq_gps_driver(p_actor,p_delivery,p_session,p_action,p_lat,p_lon,p_accuracy) IS DISTINCT FROM true THEN RETURN false; END IF;
 UPDATE public.caq_live_driver_locations SET map_consented=true
 WHERE actor_auth_id=p_actor AND delivery_id=p_delivery AND session_id=p_session;
 IF NOT FOUND THEN RAISE EXCEPTION 'New consented lease missing'; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.caq_gps_driver_map_start(uuid,uuid,uuid,text,double precision,double precision,double precision) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.caq_gps_driver_map_start(uuid,uuid,uuid,text,double precision,double precision,double precision) TO service_role;

CREATE OR REPLACE FUNCTION public.caq_gps_owner(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.admin_users a JOIN auth.users u ON u.id=a.id
 WHERE a.id=p_actor AND a.role='super_admin' AND lower(a.status)='active' AND u.email_confirmed_at IS NOT NULL
 AND lower(u.email)=lower(a.email) AND lower(u.email) IN ('james@caqualitysolutions.com','alexisbright@caqualitysolutions.com'))
 THEN RETURN NULL; END IF;
 DELETE FROM public.caq_live_driver_locations WHERE updated_at<=now()-interval '90 seconds' OR started_at<=now()-interval '10 minutes';
 SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.updated_at DESC),'[]'::jsonb) INTO result FROM (
  SELECT d.tracking_number AS reference,r.name AS driver_name,l.latitude,l.longitude,l.accuracy_m,l.updated_at,l.started_at,l.map_consented
  FROM public.caq_live_driver_locations l JOIN public.deliveries d ON d.id=l.delivery_id AND d.driver_id=l.driver_id
  JOIN public.drivers r ON r.id=l.driver_id AND r.auth_user_id=l.actor_auth_id
  JOIN auth.users u ON u.id=r.auth_user_id
  JOIN public.bookings b ON b.tracking_number=d.tracking_number
  WHERE d.source='website_pay_after' AND d.booking_status='Dispatched' AND d.assignment_status='Assigned'
  AND d.status IN ('Assigned','Picked Up','In Transit','Out for Delivery') AND COALESCE(d.caq_pod_state,'') NOT IN ('Submitted','Verified')
  AND d.delivered_at IS NULL AND d.caq_completed_by IS NULL AND b.source='website_pay_after' AND b.booking_status='Dispatched'
  AND r.is_active IS TRUE AND r.account_status='Active' AND r.role='Driver' AND u.email_confirmed_at IS NOT NULL
  AND lower(u.email)=lower(r.email) AND lower(u.email) NOT IN ('james@caqualitysolutions.com','alexisbright@caqualitysolutions.com')
  AND NOT EXISTS(SELECT 1 FROM public.admin_users a WHERE a.id=u.id)
  AND l.updated_at>now()-interval '90 seconds' AND l.started_at>now()-interval '10 minutes'
  ORDER BY l.updated_at DESC LIMIT 100
 ) s;
 RETURN result;
END $$;


DO $checks$
BEGIN
 IF has_function_privilege('anon','public.caq_gps_driver_map_start(uuid,uuid,uuid,text,double precision,double precision,double precision)','EXECUTE')
 OR has_function_privilege('authenticated','public.caq_gps_driver_map_start(uuid,uuid,uuid,text,double precision,double precision,double precision)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.caq_gps_driver_map_start(uuid,uuid,uuid,text,double precision,double precision,double precision)','EXECUTE')
 THEN RAISE EXCEPTION 'Map RPC privileges invalid'; END IF;
 IF public.caq_gps_driver_map_start(NULL,NULL,NULL,'start',0,0,1) IS DISTINCT FROM false
 OR public.caq_gps_driver_map_start(NULL,NULL,NULL,'update',0,0,1) IS DISTINCT FROM false
 OR public.caq_gps_owner(NULL) IS NOT NULL THEN RAISE EXCEPTION 'Unauthorized map request accepted'; END IF;
END $checks$;
ROLLBACK;
SELECT 'CAQ MAP CONSENT REHEARSAL PASSED' AS result;
