# AI Studio Project Collector

Organize, inspect, compare, edit, sync, and back up your Google AI Studio Build projects across multiple Google accounts in a single Cloud White & Sky Blue workspace.

---

## How Collection Works (Quick Start)

Google AI Studio Build does **not** expose a public API or OAuth scope for third-party web applications to read or export Build projects directly on sign-in. Signing in with Google verifies your account identity, unlocks cross-device Cloud Firestore sync, and enables Google Drive integration.

Bring projects into the collector using any of these workflows:

1. **Import Project ZIPs (Primary):** In Google AI Studio, open a Build project and click **Code → Export → Download as .zip file**, then drop one or multiple `.zip` archives into **Import project ZIPs** on the Dashboard.
2. **Import from Google Drive:** Pick exported `.zip` files directly from Google Drive using the **Google Drive Picker** without downloading them locally first.
3. **Linked GitHub Repositories:** Push your AI Studio project to GitHub, connect `owner/repo` in the **Sync** page, and run one-click or scheduled **Refresh linked projects** checks.

---

## Key Features

- **Multi-Account Google Sign-In & Separation**
  - Sign in via Firebase Auth (`select_account` picker), switch accounts, and explicitly link multiple Google accounts (`Personal`, `Work`, secondary accounts) under verified Google Account IDs (`sub`).
  - Same-name projects under different accounts remain strictly separated, while also supporting offline local account labels.
- **Batch ZIP Importer, Deduplication & Version History**
  - Drop multiple `.zip` archives at once, assign a batch target account, override per-file accounts, track individual failures, and confirm ambiguous matches before creating a new version (`v1`, `v2`, ...) or new project.
  - SHA-256 content hashing avoids duplicate versions on unchanged imports and highlights exact or related matches across accounts.
- **Google Drive Picker & Confirmed Backups**
  - Import `.zip` files directly from Google Drive (`drive.metadata.readonly` / `drive.file`).
  - Save combined AI-ready archive backups into the `AI Studio Collector Backups` Drive folder behind an explicit confirmation modal (`DriveBackupConfirmModal`) displaying account email, filename, project count, and archive size.
- **Cross-Device Firebase Cloud Sync + Offline-First IndexedDB**
  - Full project file blobs and attachments stay local in **IndexedDB** (`ai_studio_project_collector_v1`).
  - Account labels, project catalog metadata, version history, active text drafts (size-bounded), GitHub mappings, preferences, and activity logs sync across devices via **Cloud Firestore** under `users/{uid}/...` protected by verified-owner `firestore.rules`.
- **In-App Code Editor, AI Edits & AI README Generator**
  - Browse nested file trees, edit source/config/Markdown files with autosaved drafts, preview or replace binary assets, compare version diffs, restore individual files from older versions, or use **Edit with AI** (`POST /api/gemini/edit-file`).
  - Generate grounded project `README.md` drafts from manifests and source excerpts (`POST /api/gemini/generate-readme`, powered by Gemini when `GEMINI_API_KEY` is set or structured local synthesis otherwise) and review a line-by-line diff before applying to your draft.
- **GitHub Sync Bridge & Combined AI-Ready Export (`AI_Studio_Projects.zip`)**
  - Push local edits back to a linked GitHub repository after reviewing diffs, then pull inside Google AI Studio and click **Confirm AI Studio Pull Verified**.
  - Export selected projects or all accounts together into `AI_Studio_Projects.zip` with `PROJECT_INDEX.md`, `CAPTURE_REPORT.md`, `manifest.json`, `AI_HANDOFF.md`, and automated secret/cache filtering (`.env`, credentials, `node_modules`, `.git`).
- **Light & Dark Workspace Themes**
  - Crisp **Cloud White** and **Sky Blue** light mode plus deep night-sky dark mode, paired with semantic **Mandarin Orange** (Google Drive & AI actions), **Forest Green** (verified sync), **Crest Yellow** (active drafts & pending pulls), and **Scarlet Red** (conflicts & errors).

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), JSZip, Lucide Icons, Firebase Web SDK (Auth + Firestore), Google Picker API
- **Backend (`server.ts`):** Express API serving `/api/*` alongside Vite middleware in development or static `dist/` in production, plus `@google/genai` for optional Gemini enrichment

---

## Project Structure

```text
.
├── server.ts                  # Express server (port 3000 default), Gemini endpoints, Vite/static serving
├── index.html                 # App entry point, fonts, metadata
├── render.yaml                # Free Render Web Service deployment blueprint
├── firebase-blueprint.json    # Firestore schema blueprint
├── firestore.rules            # Owner-verified Firestore security rules
└── src/
    ├── App.tsx                # Workspace shell, Auth/Cloud Sync orchestration, modals
    ├── index.css              # Tailwind v4 theme palette & base contrast styles
    ├── types.ts               # Shared TypeScript models
    ├── components/            # Dashboard, Accounts, Projects, ProjectEditor, Sync, Activity, Exports, Settings, Modals
    └── lib/                   # IndexedDB store, Cloud Firestore sync, ZIP parser/exporter, GitHub sync, Google Auth/Drive
```

---

## Local Development

### Prerequisites

- Node.js 20+
- npm 10+

### Setup

```bash
npm install
cp .env.example .env
# Optional: set GEMINI_API_KEY in .env for AI summaries, AI file edits, and AI README generation
npm run dev
```

The app runs on `http://localhost:3000`.

### Available Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Starts `server.ts` on `PORT` (default `3000`) with Vite dev middleware |
| `npm run build` | Builds the client bundle into `dist/` |
| `npm start` | Runs `NODE_ENV=production tsx server.ts` serving `dist/` and `/api/*` |
| `npm run lint` | Runs `tsc --noEmit` TypeScript verification |
| `npm run clean` | Removes `dist/` and compiled `server.js` |

### Server API Endpoints

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Health check returning `{ ok, geminiAvailable, timestamp }` |
| `GET /api/gemini/status` | Reports whether `GEMINI_API_KEY` is configured on the server |
| `POST /api/gemini/summarize` | Generates grounded summaries for up to 15 projects (secrets redacted) |
| `POST /api/gemini/edit-file` | Proposes an AI edit for a single file (secrets redacted) |
| `POST /api/gemini/generate-readme` | Generates a `README.md` via Gemini or structured fallback when unconfigured |

---

## Security & Secret Hygiene

- `GEMINI_API_KEY` stays strictly server-side (`process.env`) and source payloads are redacted before leaving `/api/gemini/*`.
- Google Drive OAuth access tokens (`drive.file`, `drive.metadata.readonly`) and optional GitHub Personal Access Tokens live **strictly in runtime JavaScript memory** and are never written to `localStorage`, `sessionStorage`, `IndexedDB`, or Firestore.
- Exported archives automatically omit `.env*`, credential files, private keys, and dependency/cache directories and list every omitted path in the export manifest.
- Firestore rules (`firestore.rules`) require `request.auth.token.email_verified == true` and strict document ownership under `users/{uid}`.

---

## Free Cloud Deployment (Render & Koyeb)

Both **Render** and **Koyeb** support `server.ts` on their free Node web service tiers (reading `process.env.PORT` automatically).

### Option A: Render Free Web Service (Blueprint Included)

1. Push this repository to GitHub.
2. In Render, choose **New → Blueprint** and select the repo (`render.yaml` configures `plan: free`, `buildCommand: npm install && npm run build`, `startCommand: npm start`, and `healthCheckPath: /api/health`).
3. *(Optional)* Add `GEMINI_API_KEY` under Render **Environment** for Gemini features.
4. Copy your deployed `https://<service>.onrender.com` URL and add it to the Authorized Domains checklist below.

> Free Render instances sleep after 15 minutes of inactivity (~30s cold start on first request).

### Option B: Koyeb Free Web Service

1. Connect your GitHub repository in Koyeb and choose a **Free** Node instance.
2. Set **Build command:** `npm install && npm run build`
3. Set **Run command:** `npm start`
4. Set environment variable `NODE_ENV=production` and *(optional)* `GEMINI_API_KEY`.
5. Wait for `/api/health` to pass and add your `https://<app>.koyeb.app` URL to the Authorized Domains checklist below.

### Post-Deploy OAuth & Firebase Authorized Domains Checklist

After deploying (exact values for your current instance are also shown inside **Accounts** and **Settings** in the app):

1. **Firebase Console → Authentication → Settings → Authorized domains:** Add your deployed domain (`your-app.onrender.com` or `your-app.koyeb.app`).
2. **Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client ID:** Add `https://your-app-domain` to **Authorized JavaScript origins** (keep `https://<firebase-authDomain>/__/auth/handler` in **Authorized redirect URIs**).
