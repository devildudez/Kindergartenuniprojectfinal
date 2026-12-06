SPROUT HOUSE

Run locally
1. Install Node.js 20 or newer.
2. Run `npm ci`.
3. Run `npm start` and open http://127.0.0.1:8081.

The first start creates an administrator password in `.admin-password`. The server prints the login and password each time it starts.
The login is `admin@sprout.local`. To set your own password, set `ADMIN_PASSWORD` before starting.

Local records are stored in `data/`. If that database cannot start, the app leaves it untouched and uses a separate `data-recovery...` folder. That recovery database starts empty; restore `data/` from a backup to recover existing records.

To run with Docker, use `docker compose up --build`. It stores records in the `postgres_data` volume. Read the generated password with `docker compose exec app cat .admin-password`.

Use Create account to add educator accounts. Run `npm test` to check the app.
