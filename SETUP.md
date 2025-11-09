# Setup & Usage Guide

Step-by-step instructions to get the mentorship demo running locally and verify the new flows.

## 1. Prerequisites

- Node.js 18+ (Node 22 tested)
- MySQL server accessible with:
  - host: `localhost`
  - user: `root`
  - password: `root`
  - database: `campus_portal` (created automatically if missing)

If you use different credentials, export them before starting the server (e.g. PowerShell `setx DB_USER myuser`).

## 2. Install dependencies

```powershell
cd "C:\Users\jaitr\OneDrive\Desktop\sem 5\fwd\university-basic"
npm install
```

## 3. Start the server

```powershell
npm start
```

- On first boot the app creates the database (if needed) and runs `src/db/schema.sql`.
- The server auto-retries the port if 3000 is busy; watch the console for the actual URL (e.g. `http://localhost:3001/`).

## 4. Explore the home page

Open the logged URL in a browser. The landing page now includes:
- “What this site is for” summary
- Quick Stats (sessions this week, reviews submitted, etc.)
- Recent Activity feed (last sessions/reviews)
- Three action forms: Book Session, Select Alumni, Submit Essay

IDs for demo testing (from in-memory lists):
- Students: `1`, `2`
- Advisors: `5`, `6`
- Alumni: `3`, `4`

## 5. Try the flows

1. **Book a session** – fill the form and submit. You should see a success banner, updated quick stats, and the advisor summary showing counts for upcoming/past sessions.
2. **Select alumni** – choose a student/alumni pair. The latest selection is stored and reflected in the student summary.
3. **Submit essay** – the alumni dropdown autofills with the latest selection (if student matches) but can be overridden. Submission adds to recent activity and the alumni summary (status counts).

## 6. Inspect API endpoints (optional)

Example via PowerShell `Invoke-WebRequest` or curl:

- `GET /api/overview`
- `GET /api/profile/advisor/5`
- `GET /api/profile/alumni/3`
- `GET /api/profile/student/1`

These responses confirm the database writes and feed the UI widgets.

## 7. Stop the server

- Press `Ctrl + C` in the terminal running `npm start`.

## Troubleshooting

- **“Cannot find module './src/db/connection'”** – ensure you are running commands inside the `university-basic` folder where the new `src/` directory lives.
- **MySQL auth errors** – double-check DB credentials or export `DB_HOST`, `DB_USER`, `DB_PASS`, `DB_NAME` before starting the server.
- **Port already in use** – the app automatically tries the next free port; just use the URL printed in the console.

