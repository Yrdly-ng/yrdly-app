-- Restore the Phase 1-3 service-booking schema that predates the tracked
-- Phase 4 migrations. Phase 4A/B/C/D then add staff, payments, quotes and appeals.

DO $$ BEGIN
  CREATE TYPE public.booking_status AS ENUM (
    'requested', 'confirmed', 'completed', 'cancelled', 'late_cancelled', 'no_show'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.strike_type_enum AS ENUM ('late_cancellation', 'no_show');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.strike_party_enum AS ENUM ('customer', 'provider');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.service_offerings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  price numeric,
  price_is_from boolean NOT NULL DEFAULT false,
  category text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.provider_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  day_of_week integer NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time time NOT NULL,
  end_time time NOT NULL,
  is_available boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_availability_times CHECK (start_time < end_time)
);

CREATE TABLE IF NOT EXISTS public.availability_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  date date NOT NULL,
  is_blackout boolean NOT NULL DEFAULT true,
  custom_start_time time,
  custom_end_time time,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  service_id uuid NOT NULL REFERENCES public.service_offerings(id) ON DELETE RESTRICT,
  appointment_time timestamptz NOT NULL,
  end_time timestamptz NOT NULL,
  status public.booking_status NOT NULL DEFAULT 'requested',
  notes text,
  cancelled_by uuid REFERENCES public.users(id),
  cancelled_at timestamptz,
  strike_type public.strike_type_enum,
  strike_party public.strike_party_enum,
  reminder_24h_sent boolean NOT NULL DEFAULT false,
  reminder_2h_sent boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_active_interval_valid CHECK (
    status NOT IN ('requested', 'confirmed') OR
    (appointment_time IS NOT NULL AND end_time IS NOT NULL AND end_time > appointment_time)
  )
);

CREATE INDEX IF NOT EXISTS idx_service_offerings_business_id ON public.service_offerings(business_id);
CREATE INDEX IF NOT EXISTS idx_provider_availability_business_id ON public.provider_availability(business_id);
CREATE INDEX IF NOT EXISTS idx_availability_exceptions_business_id ON public.availability_exceptions(business_id);
CREATE INDEX IF NOT EXISTS idx_bookings_customer_id ON public.bookings(customer_id);
CREATE INDEX IF NOT EXISTS idx_bookings_business_id ON public.bookings(business_id);
CREATE INDEX IF NOT EXISTS idx_bookings_appointment_time ON public.bookings(appointment_time);

ALTER TABLE public.service_offerings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_availability ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.availability_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners manage service offerings" ON public.service_offerings;
CREATE POLICY "Owners manage service offerings" ON public.service_offerings FOR ALL
USING (auth.uid() IN (SELECT b.owner_id FROM public.businesses b WHERE b.id = service_offerings.business_id))
WITH CHECK (auth.uid() IN (SELECT b.owner_id FROM public.businesses b WHERE b.id = service_offerings.business_id));

DROP POLICY IF EXISTS "Public read service offerings" ON public.service_offerings;
CREATE POLICY "Public read service offerings" ON public.service_offerings FOR SELECT
USING (is_active = true OR auth.uid() IN (SELECT b.owner_id FROM public.businesses b WHERE b.id = service_offerings.business_id));

DROP POLICY IF EXISTS "Owners manage provider availability" ON public.provider_availability;
CREATE POLICY "Owners manage provider availability" ON public.provider_availability FOR ALL
USING (auth.uid() IN (SELECT b.owner_id FROM public.businesses b WHERE b.id = provider_availability.business_id))
WITH CHECK (auth.uid() IN (SELECT b.owner_id FROM public.businesses b WHERE b.id = provider_availability.business_id));

DROP POLICY IF EXISTS "Public read provider availability" ON public.provider_availability;
CREATE POLICY "Public read provider availability" ON public.provider_availability FOR SELECT USING (true);

DROP POLICY IF EXISTS "Owners manage availability exceptions" ON public.availability_exceptions;
CREATE POLICY "Owners manage availability exceptions" ON public.availability_exceptions FOR ALL
USING (auth.uid() IN (SELECT b.owner_id FROM public.businesses b WHERE b.id = availability_exceptions.business_id))
WITH CHECK (auth.uid() IN (SELECT b.owner_id FROM public.businesses b WHERE b.id = availability_exceptions.business_id));

DROP POLICY IF EXISTS "Public read availability exceptions" ON public.availability_exceptions;
CREATE POLICY "Public read availability exceptions" ON public.availability_exceptions FOR SELECT USING (true);

DROP POLICY IF EXISTS "Customers and Providers update bookings" ON public.bookings;
CREATE POLICY "Customers and Providers update bookings" ON public.bookings FOR UPDATE
USING (
  auth.uid() = customer_id OR
  auth.uid() IN (SELECT b.owner_id FROM public.businesses b WHERE b.id = bookings.business_id)
);

DROP POLICY IF EXISTS "Users view own bookings as customer or provider" ON public.bookings;
CREATE POLICY "Users view own bookings as customer or provider" ON public.bookings FOR SELECT
USING (
  auth.uid() = customer_id OR
  auth.uid() IN (SELECT b.owner_id FROM public.businesses b WHERE b.id = bookings.business_id)
);
