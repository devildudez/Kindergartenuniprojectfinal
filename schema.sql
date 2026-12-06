CREATE TABLE IF NOT EXISTS staff (
 id serial PRIMARY KEY, name text NOT NULL, email text UNIQUE NOT NULL, digest text NOT NULL,
 role text NOT NULL DEFAULT 'EDUCATOR' CHECK(role IN ('ADMIN','EDUCATOR'))
);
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
