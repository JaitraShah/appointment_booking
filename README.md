# University Mentorship Demo

Minimal Express + MySQL demo that serves static HTML from `public/` and exposes JSON endpoints under `/api` for session booking, alumni selection, and essay-review submission.

## Features

- Student login/registration (existing flow)
- Book a session (`POST /api/sessions`)
- Select an alumni reviewer (`POST /api/students/:id/select-alumni`)
- Submit an essay for review (`POST /api/essay-reviews`)
- Home page widgets (quick stats, recent activity) driven by `GET /api/overview`
- Profile summaries for advisors, alumni, and students (`GET /api/profile/*` routes)
- Static UI in `public/index.html` with helper script `public/js/app-integrations.js`

## Stack

- Node.js + Express
- MySQL via `mysql2/promise`
- Plain HTML/CSS/JS (no templating engine)

## Project Structure

```
university-basic/
├── server.js                 # Express app (serves static + API)
├── public/                   # Static assets (HTML, CSS, JS)
├── src/
│   ├── db/
│   │   ├── connection.js    # Shared MySQL pool helper
│   │   └── schema.sql       # Idempotent schema delta
│   └── routes/
│       └── api.js           # /api endpoints
└── package.json
```

## Data Model Additions

`src/db/schema.sql` ensures these tables/columns exist:

- `sessions` – adds `topic`, `start_time_full`, `end_time_full`, `duration_minutes`, index on `(advisor_id, start_time_full)`.
- `essay_reviews` – stores student → alumni review requests.
- `alumni_selection` – remembers the most recent alumni chosen per student.

## Environment Variables

Defaults (used when `.env` is absent):

```
DB_HOST=localhost
DB_USER=root
DB_PASS=root
DB_NAME=campus_portal
```

Consumed in `src/db/connection.js`.

## Scripts

- `npm install` – install dependencies
- `npm start` – start the Express server (applies schema, retries port if busy)

Once running, visit the logged URL (typically `http://localhost:3000/` or the next free port).

Refer to `SETUP.md` for step-by-step setup/testing guidance.

