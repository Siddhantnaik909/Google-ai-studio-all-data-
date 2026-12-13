import React, { useId, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Cloud,
  FolderGit2,
  GitBranch,
  HardDriveDownload,
  HelpCircle,
  Loader2,
  LogOut,
  RefreshCw,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  AccountLabel,
  ActivityRecord,
  AppSettings,
  CloudSyncState,
  GitHubMapping,
  ImportQueueItem,
  ProjectRecord,
  SignedInGoogleProfile,
} from '../types';
import { formatBytes } from '../lib/safety';

export const GoogleLogoSvg: React.FC<{ className?: string }> = ({ className = 'h-4 w-4' }) => (
  <svg className={className} viewBox="0 0 48 48" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

interface DashboardViewProps {
  signedInProfile: SignedInGoogleProfile | null;
  authBusy: boolean;
  authError: string | null;
  onSignInWithGoogle: () => Promise<void>;
  onSwitchGoogleAccount: () => Promise<void>;
  onSignOut: () => Promise<void>;

  accounts: AccountLabel[];
  selectedAccountId: string;
  onSelectAccount: (accountId: string) => void;
  onCreateLocalAccount: (name: string) => Promise<AccountLabel>;

  projects: ProjectRecord[];
  mappings: GitHubMapping[];
  activities: ActivityRecord[];
  settings: AppSettings;

  importQueue: ImportQueueItem[];
  onImportFilesSelected: (files: FileList | File[], accountId: string) => void;
  onImportItemAccountChange: (itemId: string, accountId: string) => void;
  onResolveAmbiguousZip: (itemId: string, targetProjectKey: string | 'create-new') => Promise<void>;
  onClearImportQueue: () => void;

  refreshingRepos: boolean;
  lastRefreshSummary: {
    timestamp: string;
    newCount: number;
    updatedCount: number;
    unchangedCount: number;
    failedCount: number;
  } | null;
  onRefreshLinkedProjects: () => Promise<void>;

  cloudSyncState: CloudSyncState;
  onSyncCloudNow: () => Promise<void>;
  driveBusy: boolean;
  onImportFromDrive: () => Promise<void>;

  onOpenAccounts: () => void;
  onOpenProjects: () => void;
  onOpenProjectEditor: (project: ProjectRecord) => void;
  onOpenSync: () => void;
  onOpenExports: () => void;
  onOpenSettings: () => void;
  showGitHubTools: boolean;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  signedInProfile,
  authBusy,
  authError,
  onSignInWithGoogle,
  onSwitchGoogleAccount,
  onSignOut,
  accounts,
  selectedAccountId,
  onSelectAccount,
  onCreateLocalAccount,
  projects,
  mappings,
  activities,
  settings,
  importQueue,
  onImportFilesSelected,
  onImportItemAccountChange,
  onResolveAmbiguousZip,
  onClearImportQueue,
  refreshingRepos,
  lastRefreshSummary,
  onRefreshLinkedProjects,
  cloudSyncState,
  onSyncCloudNow,
  driveBusy,
  onImportFromDrive,
  onOpenAccounts,
  onOpenProjects,
  onOpenProjectEditor,
  onOpenSync,
  onOpenExports,
  onOpenSettings,
  showGitHubTools,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showExportHelp, setShowExportHelp] = useState(false);
  const [quickLabelName, setQuickLabelName] = useState('');
  const [creatingLabel, setCreatingLabel] = useState(false);
  const [resolutionSelection, setResolutionSelection] = useState<Map<string, string>>(new Map());

  const batchAccSelectId = useId();
  const quickLabelId = useId();

  const latestProjects = projects.filter((p) => p.isLatestVersion);
  const verifiedAccountsCount = accounts.filter((a) => Boolean(a.googleSub)).length;
  const waitingPullCount = mappings.filter(
    (m) => m.syncStatus === 'waiting-ai-studio-pull',
  ).length;
  const conflictCount = mappings.filter((m) => m.syncStatus === 'conflict').length;
  const recentProjects = latestProjects.slice(0, 6);

  const ensureAccountAndPickFiles = async (fileList: FileList | File[]) => {
    let targetId = selectedAccountId || accounts[0]?.id;
    if (!targetId) {
      const created = await onCreateLocalAccount(
        signedInProfile?.name || 'Personal',
      );
      targetId = created.id;
      onSelectAccount(created.id);
    }
    onImportFilesSelected(fileList, targetId);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      {/* Top Header & Google Sign-In Status */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 dark:border-slate-800 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Workspace Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Import Google AI Studio ZIPs, switch accounts, and sync your workspace across devices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {signedInProfile ? (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2 dark:border-slate-800 dark:bg-slate-900">
              {signedInProfile.avatarUrl ? (
                <img
                  src={signedInProfile.avatarUrl}
                  alt={signedInProfile.name}
                  className="h-8 w-8 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                  {signedInProfile.name.slice(0, 1).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {signedInProfile.name}
                </div>
                <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {signedInProfile.email}
                </div>
              </div>
              <div className="flex items-center gap-1.5 border-l border-slate-200 pl-3 dark:border-slate-800">
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={onSwitchGoogleAccount}
                  className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  Switch account
                </button>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={onSignOut}
                  aria-label="Sign out of Google"
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={authBusy}
              onClick={onSignInWithGoogle}
              className="inline-flex min-h-[44px] items-center gap-2.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 shadow-xs transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {authBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <GoogleLogoSvg className="h-4 w-4" />
              )}
              Sign in with Google
            </button>
          )}
        </div>
      </div>

      {authError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{authError}</span>
        </div>
      )}

      {/* Summary Metrics Strip */}
      <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${showGitHubTools ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <button
          type="button"
          onClick={onOpenAccounts}
          className="rounded-xl border border-slate-200 border-t-2 border-t-blue-500 bg-white p-4 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/30 dark:border-slate-800 dark:border-t-blue-400 dark:bg-slate-900 dark:hover:bg-slate-800/80"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Linked Accounts</span>
            <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          </div>
          <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums dark:text-white">
            {accounts.length}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {verifiedAccountsCount} Google-verified · {accounts.length - verifiedAccountsCount} local
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenProjects}
          className="rounded-xl border border-slate-200 border-t-2 border-t-mandarin-500 bg-white p-4 text-left transition-colors hover:border-mandarin-300 hover:bg-mandarin-50/30 dark:border-slate-800 dark:border-t-mandarin-400 dark:bg-slate-900 dark:hover:bg-slate-800/80"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Project Library</span>
            <FolderGit2 className="h-4 w-4 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
          </div>
          <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums dark:text-white">
            {latestProjects.length}
          </div>
          <div className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {projects.length} saved versions
          </div>
        </button>

        {showGitHubTools && (
          <button
            type="button"
            onClick={onOpenSync}
            className="rounded-xl border border-slate-200 border-t-2 border-t-emerald-600 bg-white p-4 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50/30 dark:border-slate-800 dark:border-t-emerald-400 dark:bg-slate-900 dark:hover:bg-slate-800/80"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Linked GitHub Repos</span>
              <GitBranch className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums dark:text-white">
              {mappings.length}
            </div>
            <div className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {waitingPullCount} waiting pull · {conflictCount} conflicts
            </div>
          </button>
        )}

        <div
          className={`rounded-xl border border-slate-200 border-t-2 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 ${
            cloudSyncState.status === 'error'
              ? 'border-t-red-600 dark:border-t-red-500'
              : cloudSyncState.status === 'synced'
                ? 'border-t-emerald-600 dark:border-t-emerald-400'
                : 'border-t-amber-400 dark:border-t-amber-400'
          }`}
        >
          <button
            type="button"
            onClick={onOpenSync}
            className="w-full text-left"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
              <span>Cloud Sync</span>
              <Cloud
                className={`h-4 w-4 ${
                  cloudSyncState.status === 'error'
                    ? 'text-red-600 dark:text-red-400'
                    : cloudSyncState.status === 'synced'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                }`}
                aria-hidden="true"
              />
            </div>
            <div className="mt-1 truncate text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
              {cloudSyncState.status === 'syncing'
                ? 'Syncing to Firestore...'
                : cloudSyncState.status === 'synced'
                  ? 'Cloud synced'
                  : cloudSyncState.status === 'error'
                    ? 'Cloud sync needs attention'
                    : 'Local IndexedDB mode'}
            </div>
          </button>
          <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
            <span className="truncate">
              {cloudSyncState.lastSyncedAt
                ? `Synced ${new Date(cloudSyncState.lastSyncedAt).toLocaleTimeString()}`
                : lastRefreshSummary
                  ? `${lastRefreshSummary.updatedCount} repo updates`
                  : activities[0]
                    ? `${activities[0].projectName} (${activities[0].result})`
                    : 'Sign in with Google to sync'}
            </span>
            {signedInProfile && (
              <button
                type="button"
                onClick={onSyncCloudNow}
                className="shrink-0 font-medium text-blue-700 hover:underline dark:text-blue-400"
              >
                Sync now
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Two-Column Collection Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Primary Import Project ZIPs + Queue */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Import Project ZIPs
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Drop multiple exported Google AI Studio ZIP files at once and assign an account for the batch or per file.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowExportHelp((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
              {showExportHelp ? 'Hide export steps' : 'How to export ZIPs'}
            </button>
          </div>

          {showExportHelp && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 space-y-1.5">
              <div className="font-semibold text-slate-900 dark:text-white">
                Why ZIP imports &amp; GitHub refresh?
              </div>
              <p>
                Google AI Studio does not provide a public official API for external apps to list or export Build projects directly. Google sign-in verifies your account identity here; project files come strictly from your exported ZIPs or linked GitHub repositories.
              </p>
              <ol className="list-decimal pl-4 space-y-0.5">
                <li>Open a Build project in Google AI Studio under the desired Google account.</li>
                <li>
                  Click <strong>Code → Export → Download as .zip file</strong> (or push your project to a linked GitHub repository).
                </li>
                <li>Select that account below and drop one or more ZIPs into this collector.</li>
              </ol>
            </div>
          )}

          {/* Batch Target Account Selector */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/50">
            <label
              htmlFor={batchAccSelectId}
              className="text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Batch account target
            </label>
            {accounts.length > 0 ? (
              <div className="flex items-center gap-2">
                <select
                  id={batchAccSelectId}
                  value={selectedAccountId}
                  onChange={(e) => onSelectAccount(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name}
                      {acc.email ? ` (${acc.email})` : ''}
                      {acc.googleSub ? ' · Verified Google' : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={onOpenAccounts}
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Accounts
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id={quickLabelId}
                  type="text"
                  value={quickLabelName}
                  onChange={(e) => setQuickLabelName(e.target.value)}
                  placeholder="Account label (e.g. Personal)"
                  aria-label="New account label"
                  className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={creatingLabel}
                  onClick={async () => {
                    const label = quickLabelName.trim() || 'Personal';
                    setCreatingLabel(true);
                    try {
                      const created = await onCreateLocalAccount(label);
                      onSelectAccount(created.id);
                      setQuickLabelName('');
                    } finally {
                      setCreatingLabel(false);
                    }
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  Create Label
                </button>
              </div>
            )}
          </div>

          {/* Drag & Drop ZIP Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setIsDragging(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                ensureAccountAndPickFiles(e.dataTransfer.files);
              }
            }}
            className={`rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
              isDragging
                ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/30'
                : 'border-slate-300 bg-slate-50/60 dark:border-slate-700 dark:bg-slate-800/40'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".zip,application/zip"
              aria-label="Import project ZIPs"
              className="sr-only"
              onChange={(e) => {
                if (e.target.files?.length) {
                  ensureAccountAndPickFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              Drag and drop Google AI Studio <code className="font-mono text-xs">.zip</code> archives here
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Batch progress, content hashing, version matching, and error isolation per file
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                Import project ZIPs
              </button>
              <button
                type="button"
                disabled={driveBusy}
                onClick={onImportFromDrive}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-mandarin-300 bg-mandarin-50 px-4 py-2.5 text-sm font-medium text-mandarin-800 transition-colors hover:bg-mandarin-100 disabled:opacity-60 dark:border-mandarin-800 dark:bg-mandarin-950/40 dark:text-mandarin-200 dark:hover:bg-mandarin-950/70"
              >
                {driveBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
                ) : (
                  <HardDriveDownload className="h-4 w-4 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
                )}
                Import from Google Drive
              </button>
            </div>
          </div>

          {/* Batch Queue & Ambiguous Resolution */}
          {importQueue.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                <span className="font-medium">Import Queue ({importQueue.length})</span>
                <button
                  type="button"
                  onClick={onClearImportQueue}
                  className="font-medium hover:text-slate-900 dark:hover:text-white"
                >
                  Clear finished
                </button>
              </div>
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {importQueue.map((item) => {
                  const pending = item.pendingResolution;
                  const chosenTarget =
                    resolutionSelection.get(item.id) ??
                    pending?.candidates[0]?.project.projectKey ??
                    'create-new';

                  return (
                    <li key={item.id} className="p-3.5 space-y-2.5">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            {item.status === 'processing' && (
                              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600" aria-hidden="true" />
                            )}
                            {item.status === 'success' && (
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                            )}
                            {item.status === 'error' && (
                              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                            )}
                            {item.status === 'needs-resolution' && (
                              <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                            )}
                            <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {item.project
                                ? `${item.project.name} (v${item.project.versionNumber})`
                                : pending
                                  ? `${pending.parsedProject.name} (Match Confirmation Needed)`
                                  : item.file.name}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                            {item.file.name} · {formatBytes(item.file.size)}
                            {item.outcome && ` · ${item.outcome}`}
                            {item.status === 'processing' && ` · ${item.progressPercent}%`}
                          </div>
                          {item.error && (
                            <p className="mt-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">
                              {item.error}
                            </p>
                          )}
                        </div>

                        {accounts.length > 0 && (
                          <select
                            aria-label={`Account for ${item.file.name}`}
                            value={item.accountId}
                            onChange={(e) => onImportItemAccountChange(item.id, e.target.value)}
                            className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          >
                            {accounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                {acc.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      {/* Ambiguous match prompt */}
                      {item.status === 'needs-resolution' && pending && (
                        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100 space-y-2">
                          <div className="font-semibold">
                            Choose whether to link this ZIP to an existing project or create a new one:
                          </div>
                          <select
                            aria-label={`Resolve match for ${item.file.name}`}
                            value={chosenTarget}
                            onChange={(e) =>
                              setResolutionSelection((prev) => {
                                const next = new Map(prev);
                                next.set(item.id, e.target.value);
                                return next;
                              })
                            }
                            className="min-h-[36px] w-full rounded-lg border border-amber-300 bg-white px-2.5 text-xs text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-slate-100"
                          >
                            {pending.candidates.map((c) => (
                              <option key={c.project.projectKey} value={c.project.projectKey}>
                                Link as new version of "{c.project.name}" (v{c.project.versionNumber} · {c.reason})
                              </option>
                            ))}
                            <option value="create-new">
                              Create as a distinct new project ("{pending.parsedProject.name}")
                            </option>
                          </select>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => onResolveAmbiguousZip(item.id, 'create-new')}
                              className="min-h-[34px] rounded-lg border border-amber-300 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-amber-700 dark:bg-slate-900 dark:text-slate-100"
                            >
                              Create New Project
                            </button>
                            <button
                              type="button"
                              onClick={() => onResolveAmbiguousZip(item.id, chosenTarget)}
                              className="min-h-[34px] rounded-lg bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                            >
                              Apply Choice
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>

        {/* Right: Linked GitHub Refresh (when enabled) + Quick Navigation */}
        <div className="space-y-6 lg:col-span-5">
          {showGitHubTools && (
            mappings.length === 0 ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs dark:border-slate-800 dark:bg-slate-900">
                <span className="text-slate-600 dark:text-slate-400">
                  No GitHub repositories linked yet.
                </span>
                <button
                  type="button"
                  onClick={onOpenSync}
                  className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
                >
                  Link in Sync
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                      Linked GitHub Repositories
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Refresh linked repos in one click.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={refreshingRepos}
                    onClick={onRefreshLinkedProjects}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${refreshingRepos ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {refreshingRepos ? 'Refreshing...' : 'Refresh all'}
                  </button>
                </div>

                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {mappings.slice(0, 5).map((m) => (
                    <li key={m.projectKey} className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-slate-900 dark:text-slate-100">
                          {m.projectName}
                        </div>
                        <div className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {m.accountLabel} · {m.repo}@{m.branch}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-[11px] font-semibold ${
                          m.syncStatus === 'waiting-ai-studio-pull'
                            ? 'text-amber-700 dark:text-amber-400'
                            : m.syncStatus === 'conflict'
                              ? 'text-red-700 dark:text-red-400'
                              : m.syncStatus === 'verified'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {m.syncStatus === 'waiting-ai-studio-pull'
                          ? 'Waiting AI pull'
                          : m.syncStatus === 'conflict'
                            ? 'Draft conflict'
                            : m.syncStatus === 'verified'
                              ? 'Pull verified'
                              : 'Linked'}
                      </span>
                    </li>
                  ))}
                </ul>

                <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                  >
                    Token &amp; Schedule Settings
                  </button>
                  <button
                    type="button"
                    onClick={onOpenSync}
                    className="font-medium text-blue-700 hover:underline dark:text-blue-400"
                  >
                    Manage Sync →
                  </button>
                </div>
              </section>
            )
          )}

          {/* Recent Projects Preview */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Recent Projects
              </h2>
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={onOpenProjects}
                  className="font-medium text-blue-700 hover:underline dark:text-blue-400"
                >
                  All Projects ({latestProjects.length})
                </button>
                <button
                  type="button"
                  onClick={onOpenExports}
                  className="font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                >
                  Export AI ZIP
                </button>
              </div>
            </div>

            {recentProjects.length === 0 ? (
              <p className="py-4 text-xs text-slate-500 dark:text-slate-400">
                No projects imported yet. Import your first Google AI Studio project ZIP on the left.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {recentProjects.map((proj) => (
                  <li key={proj.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-slate-900 dark:text-slate-100">
                        {proj.name} · v{proj.versionNumber}
                      </div>
                      <div className="truncate text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        {proj.accountLabel} · {proj.framework} · {proj.fileCount} files
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenProjectEditor(proj)}
                      className="min-h-[32px] shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                    >
                      Edit
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
