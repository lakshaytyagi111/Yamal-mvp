# Yamal

Yamal is a local, single-user, voice-first CRM demo for field sales teams. Capture an interaction in plain English, Hinglish, or Hindi, review the extracted fields, then explicitly save it.

The product requirements and acceptance criteria are in [`setup.txt`](./setup.txt); see [`docs/demo-script.md`](./docs/demo-script.md) for a quick walkthrough.

## Run the MVP

On Windows, install Docker Desktop and use its Linux-container mode (the WSL 2 backend is recommended). From PowerShell in this folder, run:

```powershell
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000). No API keys or `.env` file are needed. Named volumes preserve each service's SQLite data across restarts. Stop the stack with `docker compose down`; use `docker compose down -v` only when you want to erase demo data.

## Local development

Install Node.js 20 or newer, then run these commands from PowerShell:

```powershell
npm install
npm run build
npm test
```

If `npm install` needs to compile `better-sqlite3` locally, install Python 3 and Visual Studio Build Tools with the **Desktop development with C++** workload.

Each package has its own `dev` script. Services default to ports 4001–4005; the gateway uses port 3000. Configure upstream URLs with environment variables when running services outside Compose.

## Architecture

The gateway is the only public service. It serves the React application, proxies `/api` requests, and aggregates Home data. Extraction is stateless; Customer, Deal, Follow-up, and Interaction each own an independent SQLite database. The rule-based extraction provider has no external dependencies.

This MVP deliberately has no authentication and is intended for local demos only. Do not expose it to an untrusted network.

## Extraction limitations

Rules support common English and Hinglish patterns, Devanagari follow-up phrases, Indian currency units, and relative dates. Natural-language parsing is best effort; uncertain or ambiguous fields are shown for review and must not be silently treated as certain.
