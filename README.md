<div align="center">

<img src="./public/logo.svg" alt="AI Studio Project Collector Logo" width="76" height="76" />

<br /><br />

<img src="./docs/assets/hero-banner.svg" alt="AI Studio Project Collector Animated Hero Banner" width="100%" />

<br />

[![React 19](https://img.shields.io/badge/React-19-0ea5e9?style=for-the-badge&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-0277b5?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS v4](https://img.shields.io/badge/Tailwind_CSS-v4-38bdf8?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Firebase Firestore](https://img.shields.io/badge/Firebase-Auth_%26_Firestore-22984b?style=for-the-badge&logo=firebase&logoColor=white)](https://firebase.google.com/)
[![Google Drive](https://img.shields.io/badge/Google_Drive-Picker_%26_Backup-f96714?style=for-the-badge&logo=googledrive&logoColor=white)](https://developers.google.com/drive)
[![Gemini AI](https://img.shields.io/badge/Gemini_AI-Edits_%26_README-ecc01a?style=for-the-badge&logo=googlegemini&logoColor=0c1d2e)](https://ai.google.dev/)

<p>
  <a href="#-how-collection-works">Workflows</a> •
  <a href="#-architecture-pipeline">Pipeline</a> •
  <a href="#-capabilities-overview">Capabilities</a> •
  <a href="#-folder--file-structure">Folder Structure</a> •
  <a href="#-design-palette">Color System</a> •
  <a href="#-local-development--api">Local Setup</a> •
  <a href="#-free-cloud-deployment">Free Deploy</a>
</p>

</div>

---

## ⚡ How Collection Works

<table width="100%">
<tr>
<td width="50%" valign="top">

### Why ZIP + Drive + GitHub Bridge?
Google AI Studio Build does **not** expose a public API or OAuth scope for third-party apps to read Build projects automatically upon sign-in.

Signing in with Google verifies your account identity (`sub`), isolates projects cleanly per account, and unlocks **Cloud Firestore sync** plus **Google Drive Picker & Backups**.

1. **Import Project ZIPs:** Click **Code → Export → Download as .zip file** in AI Studio, then drop files into the header **Import project ZIPs** button or **Dashboard**.
2. **Import from Google Drive:** Pick exported `.zip` archives straight from Drive using the integrated Google Picker.
3. **Linked GitHub Repos:** Connect `owner/repo` on **Sync**, inspect remote changes, push edits back, and confirm AI Studio pulls.

</td>
<td width="50%" valign="top">

### Workspace Controls at a Glance
| Control | Where | Action |
| --- | --- | --- |
| **Account Switcher** | Top Header | Switch active Google or offline account in 1 click |
| **Import project ZIPs** | Top Header | Launch multi-ZIP OS picker from any screen |
| **KPI Cards** | Dashboard | Jump straight to Accounts, Library, Sync, or Cloud |
| **Workspace Toggles** | Settings | Show or hide GitHub, AI, and Advanced UI panels |
| **Edit with AI / README** | Editor | Propose file diffs or synthesize `README.md` drafts |
| **Drive Backup Modal** | Sync / Exports | Confirm destination email, size, and count before upload |

</td>
</tr>
</table>

---

## 🔄 Architecture Pipeline

<div align="center">
  <img src="./docs/assets/architecture-flow.svg" alt="Animated 4-Stage Collector Pipeline: Ingest, IndexedDB and Dedupe, Studio and Gemini AI, Sync and Archive" width="100%" />
</div>

---

## 🧩 Capabilities Overview

<table width="100%">
<tr>
<td width="33.3%" valign="top">

### 1. Accounts & Batch Ingest
- **Multi-Account Separation** via Firebase Auth (`select_account` prompt) and verified Google Account `sub` IDs.
- **Offline Account Labels** for quick local organization without sign-in.
- **Batch ZIP Importer** with per-file target account overrides and failure tracking.
- **SHA-256 Deduplication** prevents duplicate snapshots while resolving ambiguous updates via **Match Confirm**.

</td>
<td width="33.3%" valign="top">

### 2. Code Studio & Gemini AI
- **Nested File Tree Editor** with configurable tab indentation, autosaved drafts, and binary asset preview/replace.
- **Version Diff & Restore** (`CompareModal`) comparing any snapshot `v1..vn` and restoring individual files.
- **Edit with AI** (`POST /api/gemini/edit-file`) with line-by-line review before applying.
- **AI README Generator** (`POST /api/gemini/generate-readme`) with Gemini synthesis + deterministic fallback.

</td>
<td width="33.3%" valign="top">

### 3. Sync, Drive & Exports
- **Cross-Device Cloud Sync** via Cloud Firestore (`users/{uid}/...`) paired with offline-first **IndexedDB** (`ai_studio_project_collector_v1`).
- **Google Drive Integration** (`drive.file`, `drive.metadata.readonly`) for direct ZIP import and confirmed backups.
- **GitHub Bridge** (`PublishModal`) with commit diff review and AI Studio pull verification tracking.
- **AI-Ready Bundle** (`AI_Studio_Projects.zip`) with `PROJECT_INDEX.md`, `AI_HANDOFF.md`, and secret redaction.

</td>
</tr>
</table>

---

## 📁 Folder & File Structure

<table width="100%">
<tr>
<td width="46%" valign="top">

### Directory Tree

```text
ai-studio-project-collector/
├── docs/
│   └── assets/
│       ├── hero-banner.svg          # Animated README hero
│       └── architecture-flow.svg    # Animated 4-stage pipeline
├── public/
│   └── logo.svg                     # App icon & browser favicon
├── src/
│   ├── components/
│   │   ├── AccountsView.tsx         # Google OAuth & local labels
│   │   ├── ActivityView.tsx         # Import/sync audit log
│   │   ├── BrandLogo.tsx            # Vector workspace brand mark
│   │   ├── CompareModal.tsx         # Side-by-side version diff
│   │   ├── DashboardView.tsx        # KPIs, dropzone, quick start
│   │   ├── DriveBackupConfirmModal.tsx
│   │   ├── ExportView.tsx           # Bundle & Gemini summaries
│   │   ├── ProjectEditor.tsx        # Tree, editor, AI & restore
│   │   ├── ProjectsView.tsx         # Library search & versions
│   │   ├── PublishModal.tsx         # GitHub push diff modal
│   │   ├── ReadmeGeneratorModal.tsx # AI README diff modal
│   │   ├── SettingsView.tsx         # 4-tab workspace controls
│   │   └── SyncView.tsx             # Cloud, Drive & GitHub bridge
│   ├── lib/
│   │   ├── captureEngine.ts         # Batch ZIP import pipeline
│   │   ├── cloudSync.ts             # Firestore client sync
│   │   ├── db.ts                    # IndexedDB store & blobs
│   │   ├── editorUtils.ts           # Line diff & draft helpers
│   │   ├── exporter.ts              # AI_Studio_Projects.zip builder
│   │   ├── githubSync.ts            # GitHub REST fetch & push
│   │   ├── googleAuth.ts            # Firebase Auth + OAuth tokens
│   │   ├── googleDrive.ts           # Drive Picker & backup upload
│   │   ├── importMatcher.ts         # Similarity & match resolver
│   │   ├── safety.ts                # Secret & cache file filters
│   │   ├── versions.ts              # Version & projectKey helpers
│   │   └── zipProcessor.ts          # JSZip parse & SHA-256 hash
│   ├── App.tsx                      # Workspace shell & routing
│   ├── index.css                    # Tailwind v4 theme palette
│   ├── main.tsx                     # React 19 entry point
│   └── types.ts                     # Shared TypeScript contracts
├── server.ts                        # Express API + Vite/static host
├── render.yaml                      # Free Render web service config
├── firebase-blueprint.json          # Firestore schema blueprint
├── firebase-applet-config.json      # Firebase project binding
├── firestore.rules                  # Verified-owner security rules
├── security_spec.md                 # Security design specification
├── .env.example                     # Server env template
├── index.html                       # Document metadata & fonts
├── metadata.json                    # App capability manifest
├── package.json                     # Scripts & dependencies
├── tsconfig.json                    # TypeScript configuration
└── vite.config.ts                   # Vite 8 + Tailwind v4 config
```

</td>
<td width="54%" valign="top">

### Layer & Module Guide

| Layer | Responsibility |
| --- | --- |
| **`server.ts`** | Express server on `PORT` (`3000` default) serving `/api/health`, `/api/gemini/*`, Vite middleware in dev, and `dist/` in prod. |
| **`src/App.tsx`** | Orchestrates navigation, active account selection, header ZIP import, Firebase auth state, and cloud sync hydration. |
| **`SettingsView`** | Organized into 4 sub-tabs: **General & Controls** (live feature toggles), **Editor & Exports**, **Sync & Hosting Setup**, and **Storage & Backup**. |
| **`ProjectEditor`** | Multi-file tree explorer, autosave drafts, version switcher, binary replacement, **Edit with AI**, and **Generate README**. |
| **`SyncView`** | Unified **Cloud Firestore** status, **Google Drive Picker/Backup**, and optional **GitHub Sync Bridge**. |
| **`lib/db.ts` & `cloudSync.ts`** | Hybrid storage: heavy file blobs remain in browser **IndexedDB**, while account labels, project index, compact text drafts, mappings, and logs sync to **Firestore**. |
| **`lib/safety.ts`** | Filters `.env*`, private keys, credentials, `node_modules`, and `.git` out of archives and redacts secrets before server AI calls. |
| **`firestore.rules`** | Enforces `request.auth.token.email_verified == true` and strict `users/{uid}` ownership on every collection. |

<details>
<summary><strong>Firestore Collections Schema Summary</strong> (click to expand)</summary>

| Collection Path | Stored Data |
| --- | --- |
| `users/{uid}` | Theme, default account, refresh schedule, editor & export prefs |
| `users/{uid}/accounts/{id}` | Verified Google `sub`, email, display label, offline labels |
| `users/{uid}/projects/{id}` | Project catalog metadata, version number, SHA-256 hash, AI summary |
| `users/{uid}/drafts/{id}` | Compact active editor text snapshots (binary files stay local) |
| `users/{uid}/githubMappings/{id}` | `owner/repo`, branch, remote SHA, pull verification state (no PAT) |
| `users/{uid}/activities/{id}` | Audit history of imports, sync checks, pushes, and exports |

</details>

</td>
</tr>
</table>

---

## 🎨 Design Palette

Built around **Cloud White** & **Sky Blue** surfaces (plus night-sky Dark Mode) paired with semantic accents defined in `src/index.css`:

| Swatch | Color Role | Hex Token | Used For |
| :---: | --- | --- | --- |
| ⬜ | **Cloud White** | `#f4f9fd` / `#ffffff` | Primary light canvas, elevated workspace cards |
| 🟦 | **Sky Blue** | `#0ea5e9` / `#0277b5` | Active navigation, primary actions, focus rings |
| 🟧 | **Mandarin Orange** | `#f96714` | Google Drive Picker/Backup, Gemini AI, GitHub Push |
| 🟩 | **Forest Green** | `#22984b` / `#1b7f3e` | Verified Google accounts, Firestore sync, Pull Verified |
| 🟨 | **Crest Yellow** | `#ecc01a` / `#d6a10a` | Active editor drafts, pending matches, waiting AI pull |
| 🟥 | **Scarlet Red** | `#ef3737` / `#dc2626` | Conflicts, failed imports, clear/delete confirmations |

---

## 🛠 Local Development & API

<table width="100%">
<tr>
<td width="48%" valign="top">

### Prerequisites & Quick Start

- **Node.js** 20+ and **npm** 10+

```bash
npm install
cp .env.example .env
# Optional: add GEMINI_API_KEY in .env for AI summaries, edits, and README generation
npm run dev
```

App listens on `http://localhost:3000`.

### npm Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Runs `server.ts` (`tsx`) + Vite HMR middleware |
| `npm run build` | Bundles production client assets into `dist/` |
| `npm start` | Serves production `dist/` + `/api/*` (`tsx server.ts`) |
| `npm run lint` | Runs `tsc --noEmit` strict type check |
| `npm run clean` | Cleans `dist/` and `server.js` |

</td>
<td width="52%" valign="top">

### Server API Endpoints

| Method & Route | Purpose |
| --- | --- |
| `GET /api/health` | Health check returning `{ ok, geminiAvailable, timestamp }` |
| `GET /api/gemini/status` | Reports whether `GEMINI_API_KEY` is configured |
| `POST /api/gemini/summarize` | Grounded technical summaries for up to 15 projects |
| `POST /api/gemini/edit-file` | Proposes single-file AI edits with secret redaction |
| `POST /api/gemini/generate-readme` | Generates `README.md` via Gemini (or structured fallback) |

### Security & Secret Hygiene

- `GEMINI_API_KEY` never leaves `server.ts`; code payloads are scrubbed server-side before hitting Gemini.
- Google Drive OAuth access tokens & optional GitHub PATs remain **exclusively in runtime memory** (never persisted to `localStorage`, `IndexedDB`, or Firestore).
- Combined ZIP exports exclude `.env*`, keys, `node_modules`, and `.git`, logging every omitted path in `manifest.json`.

</td>
</tr>
</table>

---

## ☁️ Free Cloud Deployment

Both **Render** and **Koyeb** run `server.ts` on their free Node web service tiers (`process.env.PORT` is detected automatically).

<table width="100%">
<tr>
<td width="50%" valign="top">

### Option A: Render Free Web Service
*Blueprint included at `render.yaml`*

1. Push this repository to GitHub.
2. Open Render → **New → Blueprint** and connect your repo.
3. Render automatically applies:
   - **Build:** `npm install && npm run build`
   - **Start:** `npm start`
   - **Health Check:** `/api/health`
4. *(Optional)* Set `GEMINI_API_KEY` under **Environment**.

> Note: Free Render services sleep after 15 minutes of inactivity (~30s cold start).

</td>
<td width="50%" valign="top">

### Option B: Koyeb Free Web Service

1. Connect your GitHub repository in Koyeb and select a **Free** Node service.
2. Configure commands:
   - **Build:** `npm install && npm run build`
   - **Run:** `npm start`
3. Add `NODE_ENV=production` *(and optional `GEMINI_API_KEY`)*.
4. Wait for `/api/health` to report healthy on your `https://<app>.koyeb.app` domain.

</td>
</tr>
</table>

<details>
<summary><strong>Post-Deploy OAuth & Firebase Authorized Domains Checklist</strong> (click to expand)</summary>

After deploying to Render, Koyeb, or a custom domain (live copyable URLs for your active host are also available inside **Settings → Sync & Hosting Setup**):

1. **Firebase Console → Authentication → Settings → Authorized domains:** Add your deployed hostname (`your-app.onrender.com` or `your-app.koyeb.app`).
2. **Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client ID:** Add `https://your-app-domain` to **Authorized JavaScript origins** (keep `https://<firebase-authDomain>/__/auth/handler` in **Authorized redirect URIs**).

</details>
