-- MEQ Wheels Essential Production Tables, Official Fleet & Smart Future Reservations

CREATE TABLE IF NOT EXISTS branches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    code VARCHAR(20) NOT NULL UNIQUE,
    phone VARCHAR(20),
    email VARCHAR(100),
    address TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    custom_id VARCHAR(50) NOT NULL UNIQUE,
    name VARCHAR(150) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    alternate_phone VARCHAR(20),
    email VARCHAR(150),
    address TEXT NOT NULL,
    verification_status VARCHAR(20) NOT NULL DEFAULT 'verified',
    notes TEXT,
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    registration_date TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS vehicles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    custom_id VARCHAR(50) NOT NULL UNIQUE,
    registration_number VARCHAR(50) NOT NULL UNIQUE,
    brand VARCHAR(100) NOT NULL,
    model VARCHAR(100) NOT NULL,
    category VARCHAR(50) NOT NULL,
    rental_price NUMERIC(10,2) NOT NULL,
    security_deposit NUMERIC(10,2) NOT NULL DEFAULT 1000.00,
    status VARCHAR(20) NOT NULL DEFAULT 'available',
    branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS bookings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    custom_id VARCHAR(50) NOT NULL UNIQUE,
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
    booking_type VARCHAR(20) NOT NULL DEFAULT 'immediate',
    pickup_date DATE NOT NULL,
    pickup_time TIME NOT NULL DEFAULT '10:00:00',
    return_date DATE NOT NULL,
    return_time TIME NOT NULL DEFAULT '10:00:00',
    pickup_at TIMESTAMPTZ,
    return_at TIMESTAMPTZ,
    hold_expires_at TIMESTAMPTZ,
    rental_duration INTEGER NOT NULL DEFAULT 1,
    rental_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
    security_deposit NUMERIC(10,2) NOT NULL DEFAULT 0,
    extra_charges_json JSONB,
    extra_charges_total NUMERIC(10,2) NOT NULL DEFAULT 0,
    pickup_drop_charges NUMERIC(10,2) NOT NULL DEFAULT 0,
    total_payable NUMERIC(10,2) NOT NULL DEFAULT 0,
    advance_payment NUMERIC(10,2) NOT NULL DEFAULT 0,
    amount_paid NUMERIC(10,2) NOT NULL DEFAULT 0,
    outstanding_balance NUMERIC(10,2) NOT NULL DEFAULT 0,
    payment_status VARCHAR(20) NOT NULL DEFAULT 'unpaid',
    status VARCHAR(20) NOT NULL DEFAULT 'future_booking',
    vehicles_json JSONB,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Non-destructive extension for existing bookings tables
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS booking_type VARCHAR(20) NOT NULL DEFAULT 'immediate';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS pickup_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS return_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS hold_expires_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_status VARCHAR(20) NOT NULL DEFAULT 'unpaid';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS vehicles_json JSONB;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS extra_charges_json JSONB;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS extra_charges_total NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS pickup_drop_charges NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS total_payable NUMERIC(10,2) NOT NULL DEFAULT 0;

-- Backfill pickup_at / return_at and total_payable on any existing bookings safely
UPDATE bookings
SET pickup_at = COALESCE(pickup_at, (pickup_date + pickup_time)::timestamptz),
    return_at = COALESCE(return_at, (return_date + return_time)::timestamptz)
WHERE pickup_at IS NULL OR return_at IS NULL;

UPDATE bookings
SET extra_charges_total = COALESCE(extra_charges_total, 0),
    pickup_drop_charges = COALESCE(pickup_drop_charges, 0),
    total_payable = COALESCE(rental_amount, 0) + COALESCE(security_deposit, 0) + COALESCE(extra_charges_total, 0) + COALESCE(pickup_drop_charges, 0)
WHERE total_payable IS NULL OR total_payable = 0;

CREATE INDEX IF NOT EXISTS idx_bookings_vehicle_window ON bookings(vehicle_id, pickup_at, return_at);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_hold_expires ON bookings(hold_expires_at);
CREATE INDEX IF NOT EXISTS idx_bookings_type ON bookings(booking_type);

CREATE TABLE IF NOT EXISTS payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    custom_id VARCHAR(50) NOT NULL UNIQUE,
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
    amount NUMERIC(10,2) NOT NULL DEFAULT 0,
    payment_method VARCHAR(20) NOT NULL DEFAULT 'upi',
    transaction_reference VARCHAR(100) NOT NULL,
    payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
    payment_type VARCHAR(20) NOT NULL DEFAULT 'rental',
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Atomic Vehicle Reservation Function (Prevents concurrent double-booking)
DROP FUNCTION IF EXISTS reserve_vehicle_atomic(
    VARCHAR, VARCHAR, VARCHAR, TEXT[], VARCHAR, DATE, TIME, DATE, TIME,
    TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, NUMERIC, NUMERIC, NUMERIC,
    NUMERIC, VARCHAR, VARCHAR, JSONB, TEXT, VARCHAR
);

CREATE OR REPLACE FUNCTION reserve_vehicle_atomic(
    p_custom_id VARCHAR,
    p_customer_custom_id VARCHAR,
    p_vehicle_custom_id VARCHAR,
    p_vehicle_custom_ids TEXT[],
    p_booking_type VARCHAR,
    p_pickup_date DATE,
    p_pickup_time TIME,
    p_return_date DATE,
    p_return_time TIME,
    p_pickup_at TIMESTAMPTZ,
    p_return_at TIMESTAMPTZ,
    p_hold_expires_at TIMESTAMPTZ,
    p_rental_duration INTEGER,
    p_rental_amount NUMERIC,
    p_security_deposit NUMERIC,
    p_advance_payment NUMERIC,
    p_outstanding_balance NUMERIC,
    p_payment_status VARCHAR,
    p_status VARCHAR,
    p_vehicles_json JSONB,
    p_notes TEXT,
    p_exclude_custom_id VARCHAR DEFAULT NULL,
    p_extra_charges_json JSONB DEFAULT NULL,
    p_extra_charges_total NUMERIC DEFAULT 0,
    p_pickup_drop_charges NUMERIC DEFAULT 0,
    p_total_payable NUMERIC DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_customer_id UUID;
    v_primary_vehicle_id UUID;
    v_vid_text TEXT;
    v_vehicle_rec RECORD;
    v_conflict RECORD;
    v_blocks_availability BOOLEAN;
BEGIN
    SELECT id INTO v_customer_id FROM customers WHERE custom_id = p_customer_custom_id;
    IF v_customer_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Customer not found in database.');
    END IF;

    SELECT id INTO v_primary_vehicle_id FROM vehicles WHERE custom_id = p_vehicle_custom_id;
    IF v_primary_vehicle_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'Primary vehicle not found in database.');
    END IF;

    v_blocks_availability := (
        p_status IN ('confirmed', 'active', 'future_booking')
        OR (p_status = 'hold' AND (p_hold_expires_at IS NULL OR p_hold_expires_at > now()))
    );

    -- Lock each requested vehicle row in deterministic order to serialize concurrent reservations
    FOR v_vid_text IN
        SELECT DISTINCT unnest(
            CASE
                WHEN p_vehicle_custom_ids IS NOT NULL AND array_length(p_vehicle_custom_ids, 1) > 0
                THEN p_vehicle_custom_ids
                ELSE ARRAY[p_vehicle_custom_id]
            END
        ) ORDER BY 1
    LOOP
        SELECT id, custom_id, brand, model, registration_number, status
        INTO v_vehicle_rec
        FROM vehicles
        WHERE custom_id = v_vid_text
        FOR UPDATE;

        IF v_vehicle_rec.id IS NULL THEN
            RETURN jsonb_build_object('ok', false, 'error', format('Vehicle %s not found.', v_vid_text));
        END IF;

        IF v_vehicle_rec.status IN ('maintenance', 'inactive') THEN
            RETURN jsonb_build_object(
                'ok', false,
                'error', format('Vehicle %s %s (%s) is currently in %s and cannot be booked.',
                    v_vehicle_rec.brand, v_vehicle_rec.model, v_vehicle_rec.registration_number, v_vehicle_rec.status)
            );
        END IF;

        IF v_blocks_availability THEN
            SELECT
                b.custom_id AS booking_id,
                b.status AS booking_status,
                b.pickup_date,
                b.pickup_time,
                b.return_date,
                b.return_time,
                c.custom_id AS customer_custom_id,
                c.name AS customer_name,
                c.phone AS customer_phone
            INTO v_conflict
            FROM bookings b
            JOIN customers c ON c.id = b.customer_id
            WHERE (p_exclude_custom_id IS NULL OR b.custom_id <> p_exclude_custom_id)
              AND (
                  b.vehicle_id = v_vehicle_rec.id
                  OR (
                      b.vehicles_json IS NOT NULL
                      AND EXISTS (
                          SELECT 1 FROM jsonb_array_elements(b.vehicles_json) elem
                          WHERE elem->>'vehicleId' = v_vehicle_rec.custom_id
                      )
                  )
              )
              AND (
                  b.status IN ('confirmed', 'active', 'future_booking')
                  OR (b.status = 'hold' AND (b.hold_expires_at IS NULL OR b.hold_expires_at > now()))
              )
              AND COALESCE(b.pickup_at, (b.pickup_date + b.pickup_time)::timestamptz) < p_return_at
              AND COALESCE(b.return_at, (b.return_date + b.return_time)::timestamptz) > p_pickup_at
            LIMIT 1;

            IF FOUND THEN
                RETURN jsonb_build_object(
                    'ok', false,
                    'conflict', jsonb_build_object(
                        'bookingId', v_conflict.booking_id,
                        'status', v_conflict.booking_status,
                        'vehicleId', v_vehicle_rec.custom_id,
                        'vehicleName', format('%s %s', v_vehicle_rec.brand, v_vehicle_rec.model),
                        'vehicleRegistration', v_vehicle_rec.registration_number,
                        'customerId', v_conflict.customer_custom_id,
                        'customerName', v_conflict.customer_name,
                        'customerPhone', v_conflict.customer_phone,
                        'pickupDate', v_conflict.pickup_date,
                        'pickupTime', v_conflict.pickup_time,
                        'returnDate', v_conflict.return_date,
                        'returnTime', v_conflict.return_time
                    )
                );
            END IF;
        END IF;
    END LOOP;

    INSERT INTO bookings (
        custom_id, customer_id, vehicle_id, booking_type,
        pickup_date, pickup_time, return_date, return_time,
        pickup_at, return_at, hold_expires_at,
        rental_duration, rental_amount, security_deposit,
        extra_charges_json, extra_charges_total, pickup_drop_charges, total_payable,
        advance_payment, amount_paid, outstanding_balance,
        payment_status, status, vehicles_json, notes
    )
    VALUES (
        p_custom_id, v_customer_id, v_primary_vehicle_id, COALESCE(p_booking_type, 'immediate'),
        p_pickup_date, p_pickup_time, p_return_date, p_return_time,
        p_pickup_at, p_return_at, p_hold_expires_at,
        p_rental_duration, p_rental_amount, p_security_deposit,
        p_extra_charges_json,
        COALESCE(p_extra_charges_total, 0),
        COALESCE(p_pickup_drop_charges, 0),
        COALESCE(p_total_payable, COALESCE(p_rental_amount, 0) + COALESCE(p_security_deposit, 0) + COALESCE(p_extra_charges_total, 0) + COALESCE(p_pickup_drop_charges, 0)),
        p_advance_payment, p_advance_payment, p_outstanding_balance,
        COALESCE(p_payment_status, 'unpaid'), COALESCE(p_status, 'future_booking'), p_vehicles_json, p_notes
    )
    ON CONFLICT (custom_id) DO UPDATE SET
        customer_id = EXCLUDED.customer_id,
        vehicle_id = EXCLUDED.vehicle_id,
        booking_type = EXCLUDED.booking_type,
        pickup_date = EXCLUDED.pickup_date,
        pickup_time = EXCLUDED.pickup_time,
        return_date = EXCLUDED.return_date,
        return_time = EXCLUDED.return_time,
        pickup_at = EXCLUDED.pickup_at,
        return_at = EXCLUDED.return_at,
        hold_expires_at = EXCLUDED.hold_expires_at,
        rental_duration = EXCLUDED.rental_duration,
        rental_amount = EXCLUDED.rental_amount,
        security_deposit = EXCLUDED.security_deposit,
        extra_charges_json = EXCLUDED.extra_charges_json,
        extra_charges_total = EXCLUDED.extra_charges_total,
        pickup_drop_charges = EXCLUDED.pickup_drop_charges,
        total_payable = EXCLUDED.total_payable,
        advance_payment = EXCLUDED.advance_payment,
        amount_paid = EXCLUDED.amount_paid,
        outstanding_balance = EXCLUDED.outstanding_balance,
        payment_status = EXCLUDED.payment_status,
        status = EXCLUDED.status,
        vehicles_json = EXCLUDED.vehicles_json,
        notes = EXCLUDED.notes,
        updated_at = timezone('utc'::text, now());

    RETURN jsonb_build_object('ok', true, 'bookingId', p_custom_id);
END;
$$;

-- Grant privileges to anon and authenticated roles
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON FUNCTION reserve_vehicle_atomic TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated;

-- Row Level Security
ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all for branches" ON branches;
CREATE POLICY "Allow all for branches" ON branches FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for customers" ON customers;
CREATE POLICY "Allow all for customers" ON customers FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for vehicles" ON vehicles;
CREATE POLICY "Allow all for vehicles" ON vehicles FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for bookings" ON bookings;
CREATE POLICY "Allow all for bookings" ON bookings FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for payments" ON payments;
CREATE POLICY "Allow all for payments" ON payments FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Seed Initial Hub
INSERT INTO branches (name, code, phone, email, address, is_active)
VALUES ('MEQ Wheels Bengaluru Hub', 'BLR-IND', '+91 98765 43210', 'hub.indiranagar@meqwheels.in', '100ft Road, Indiranagar, Bengaluru, Karnataka 560038', true)
ON CONFLICT (code) DO NOTHING;

-- Seed Official MEQ Wheels 14-Vehicle Fleet
INSERT INTO vehicles (custom_id, registration_number, brand, model, category, rental_price, security_deposit, status, notes)
VALUES
('VH-001', 'MH30AH6494', 'Honda', 'Activa 2G', 'Scooter', 479, 1000, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹1,879 | Monthly: ₹4,784'),
('VH-002', 'MH14HC8750', 'Honda', 'Activa 6G', 'Scooter', 549, 1000, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹2,149 | Monthly: ₹5,744'),
('VH-003', 'MH12LC8010', 'Yamaha', 'Fascino 125', 'Scooter', 549, 1000, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹2,149 | Monthly: ₹5,744'),
('VH-004', 'MH12VM4279', 'TVS', 'Raider 125', 'Motorcycle', 679, 1500, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹2,449 | Monthly: ₹6,749'),
('VH-005', 'MH12GT7946', 'Honda', 'Shine 125', 'Motorcycle', 649, 1500, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹2,349 | Monthly: ₹6,449'),
('VH-006', 'MH12PW2447', 'Yamaha', 'R15 V4', 'Sport', 979, 2500, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹4,779 | Monthly: ₹12,499'),
('VH-007', 'MH12XP200', 'Hero', 'Xpulse 200 4V', 'Motorcycle', 949, 2000, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹4,779 | Monthly: ₹11,449'),
('VH-008', 'MH47AQ5461', 'Royal Enfield', 'Classic 350', 'Cruiser', 1149, 2500, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹5,449 | Monthly: ₹12,779'),
('VH-009', 'MH12XR1114', 'Royal Enfield', 'Hunter 350', 'Motorcycle', 1179, 2500, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹5,749 | Monthly: ₹13,779'),
('VH-010', 'MH12WY6443', 'Royal Enfield', 'Meteor 350', 'Cruiser', 1349, 3000, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹6,449 | Monthly: ₹13,779'),
('VH-011', 'MH12SP400', 'Triumph', 'Speed 400', 'Sport', 1449, 3500, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹7,449 | Monthly: ₹16,449'),
('VH-012', 'MH12QV0205', 'BMW', 'G310 R', 'Sport', 1479, 3500, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹8,449 | Monthly: ₹20,449'),
('VH-013', 'GJ02EQ9763', 'Royal Enfield', 'Himalayan 450', 'Cruiser', 1779, 4000, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹9,449 | Monthly: ₹27,779'),
('VH-014', 'MH12CG650', 'Royal Enfield', 'Continental GT 650', 'Sport', 2249, 4000, 'available', 'Daily KM: 150 - 200 KM | Weekly: ₹10,779 | Monthly: ₹32,449')
ON CONFLICT (custom_id) DO UPDATE SET
  registration_number = EXCLUDED.registration_number,
  rental_price = EXCLUDED.rental_price,
  security_deposit = EXCLUDED.security_deposit,
  notes = EXCLUDED.notes;
