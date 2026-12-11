CREATE TABLE IF NOT EXISTS staff (
 id serial PRIMARY KEY, name text NOT NULL, email text UNIQUE NOT NULL, digest text NOT NULL,
 role text NOT NULL DEFAULT 'EDUCATOR' CHECK(role IN ('ADMIN','EDUCATOR','PARENT'))
);
ALTER TABLE staff DROP CONSTRAINT IF EXISTS staff_role_check;
ALTER TABLE staff ADD CONSTRAINT staff_role_check CHECK(role IN ('ADMIN','EDUCATOR','PARENT'));
CREATE TABLE IF NOT EXISTS sessions (
 token text PRIMARY KEY, staff_id integer NOT NULL REFERENCES staff(id), expires timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS groups (
 id text PRIMARY KEY, name text NOT NULL UNIQUE
);
INSERT INTO groups(id,name) VALUES ('1','Acorns'),('2','Sunflowers') ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS children (
 id serial PRIMARY KEY, name text NOT NULL, birthdate date NOT NULL CHECK(birthdate<=CURRENT_DATE),
 group_id text NOT NULL REFERENCES groups(id), status text NOT NULL CHECK(status IN ('Enrolled','Waitlisted')),
 guardian text NOT NULL, email text NOT NULL, waiting_since date NOT NULL DEFAULT CURRENT_DATE
);
CREATE TABLE IF NOT EXISTS parent_children (
 parent_id integer NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
 child_id integer NOT NULL REFERENCES children(id) ON DELETE CASCADE,
 PRIMARY KEY(parent_id, child_id)
);
CREATE TABLE IF NOT EXISTS invoices (
 id serial PRIMARY KEY,
 child_id integer NOT NULL REFERENCES children(id) ON DELETE CASCADE,
 invoice_month text NOT NULL,
 amount numeric(8,2) NOT NULL DEFAULT 0,
 status text NOT NULL DEFAULT 'Due' CHECK(status IN ('Due','Paid')),
 UNIQUE(child_id, invoice_month)
);
CREATE TABLE IF NOT EXISTS attendance (
 child_id integer NOT NULL REFERENCES children(id) ON DELETE CASCADE,
 attendance_date date NOT NULL,
 status text NOT NULL CHECK(status IN ('Present','Absent','Not recorded')),
 PRIMARY KEY(child_id, attendance_date)
);
