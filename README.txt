SPROUT HOUSE

Start the app
1. Install Node.js 20 or newer.
2. Open a terminal in this folder and run: npm ci
3. Run: npm start
4. Open http://127.0.0.1:8081

The terminal prints the administrator email and password every time the server starts.
Email: admin@sprout.local
The generated password is saved locally and stays the same across restarts.
To choose your own password instead, set ADMIN_PASSWORD before running npm start.
The password must have at least 8 characters.
On macOS/Linux: ADMIN_PASSWORD='your-password' npm start
On Windows PowerShell: $env:ADMIN_PASSWORD='your-password'; npm start

To stop the server, press Ctrl+C. Your records stay in the data folder.
Use Create account on the sign-in page to add an educator account.

Optional: run npm test to check the app. Tests use a temporary database.
