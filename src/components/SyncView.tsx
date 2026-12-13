import React, { useId, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Code2,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  HardDriveDownload,
  HardDriveUpload,
  Info,
  Link2,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  AccountLabel,
  AppSettings,
  CloudSyncState,
  GitHubMapping,
  ProjectDraft,
  ProjectRecord,
  SignedInGoogleProfile,
} from '../types';
import { parseRepoSlug } from '../lib/githubSync';
import { isValidHttpUrl } from '../lib/safety';

interface SyncViewProps {
  signedInProfile: SignedInGoogleProfile | null;
  cloudSyncState: CloudSyncState;
  onSyncCloudNow: () => Promise<void>;
  onSignInWithGoogle: () => Promise<void>;
  driveBusy: boolean;
  driveError: string | null;
  lastDriveBackupName: string | null;
  onImportFromDrive: () => Promise<void>;
  onPrepareDriveBackupAll: () => Promise<void>;
  accounts: AccountLabel[];
  projects: ProjectRecord[];
  draftsByKey: Map<string, ProjectDraft>;
  mappings: GitHubMapping[];
  settings: AppSettings;
  githubTokenInMemory: string;
  refreshingAll: boolean;
  refreshingKey: string | null;
  onRefreshAll: () => Promise<void>;
  onRefreshSingle: (projectKey: string) => Promise<void>;
  onSaveMapping: (mapping: GitHubMapping) => Promise<void>;
  onDeleteMapping: (projectKey: string) => Promise<void>;
  onConfirmPullVerified: (projectKey: string) => Promise<void>;
  onOpenEditor: (project: ProjectRecord) => void;
  onOpenPublishForProject: (project: ProjectRecord) => void;
  showGitHubTools: boolean;
  onOpenSettings: () => void;
}

export const SyncView: React.FC<SyncViewProps> = ({
  signedInProfile,
  cloudSyncState,
  onSyncCloudNow,
  onSignInWithGoogle,
  driveBusy,
  driveError,
  lastDriveBackupName,
  onImportFromDrive,
  onPrepareDriveBackupAll,
  accounts,
  projects,
  draftsByKey,
  mappings,
  settings,
  githubTokenInMemory,
  refreshingAll,
  refreshingKey,
  onRefreshAll,
  onRefreshSingle,
  onSaveMapping,
  onDeleteMapping,
  onConfirmPullVerified,
  onOpenEditor,
  onOpenPublishForProject,
  showGitHubTools,
  onOpenSettings,
}) => {
  const latestProjects = projects.filter((p) => p.isLatestVersion);

  const [selectedProjectKey, setSelectedProjectKey] = useState<string>(
    () => latestProjects[0]?.projectKey ?? '',
  );
  const [repoInput, setRepoInput] = useState('');
  const [branchInput, setBranchInput] = useState('main');
  const [sourceUrlInput, setSourceUrlInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [showLinkForm, setShowLinkForm] = useState(() => mappings.length === 0);

  const projectSelectId = useId();

  const handleSelectProjectForLink = (key: string) => {
    setSelectedProjectKey(key);
    const proj = latestProjects.find((p) => p.projectKey === key);
    const existing = mappings.find((m) => m.projectKey === key);
    setRepoInput(existing?.repo ?? proj?.linkedRepo ?? '');
    setBranchInput(existing?.branch ?? proj?.linkedBranch ?? 'main');
    setSourceUrlInput(existing?.sourceUrl ?? proj?.sourceUrl ?? '');
  };

  const handleSaveLinkForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const proj = latestProjects.find((p) => p.projectKey === selectedProjectKey);
    if (!proj) {
      setFormError('Select a project to link.');
      return;
    }
    const parsedRepo = parseRepoSlug(repoInput);
    if (!parsedRepo) {
      setFormError('Enter a valid GitHub repository in owner/repo format.');
      return;
    }
    const existing = mappings.find((m) => m.projectKey === proj.projectKey);
    const acc = accounts.find((a) => a.id === proj.accountId);

    await onSaveMapping({
      projectKey: proj.projectKey,
      accountId: proj.accountId,
      accountLabel: acc?.name ?? proj.accountLabel,
      projectName: proj.name,
      sourceUrl: sourceUrlInput.trim() || proj.sourceUrl,
      repo: parsedRepo.slug,
      branch: branchInput.trim() || 'main',
      lastRemoteCommitSha: existing?.lastRemoteCommitSha,
      lastRemoteTreeSha: existing?.lastRemoteTreeSha,
      lastCheckedAt: existing?.lastCheckedAt,
      lastPushedCommitSha: existing?.lastPushedCommitSha,
      lastPushedAt: existing?.lastPushedAt,
      syncStatus: existing?.syncStatus ?? 'linked',
      verifiedSyncedAt: existing?.verifiedSyncedAt,
    });
    setRepoInput('');
    setSourceUrlInput('');
    setShowLinkForm(false);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 dark:border-slate-800 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {showGitHubTools ? 'Sync & Cloud Drive' : 'Cloud & Google Drive'}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {showGitHubTools
              ? 'Sync across devices with Firestore, import or back up via Google Drive, and track linked GitHub repos.'
              : 'Sync across devices with Cloud Firestore and import or back up ZIPs with Google Drive.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showGitHubTools && latestProjects.length > 0 && (
            <button
              type="button"
              onClick={() => setShowLinkForm((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              {showLinkForm ? 'Hide Link Form' : 'Link Repository'}
            </button>
          )}
          {showGitHubTools && (
            <button
              type="button"
              disabled={refreshingAll || mappings.length === 0}
              onClick={onRefreshAll}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-4 w-4 ${refreshingAll ? 'animate-spin' : ''}`} aria-hidden="true" />
              {refreshingAll ? 'Refreshing...' : 'Refresh linked projects'}
            </button>
          )}
        </div>
      </div>

      {/* Unified Cloud Sync + Google Drive Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Firebase Cloud Sync Across Devices
              </h2>
            </div>
            <span
              className={`text-xs font-semibold ${
                cloudSyncState.status === 'synced'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : cloudSyncState.status === 'error'
                    ? 'text-red-700 dark:text-red-400'
                    : cloudSyncState.status === 'syncing'
                      ? 'text-blue-700 dark:text-blue-400'
                      : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {cloudSyncState.status === 'synced'
                ? 'Synced'
                : cloudSyncState.status === 'error'
                  ? 'Error'
                  : cloudSyncState.status === 'syncing'
                    ? 'Syncing...'
                    : 'Local Only'}
            </span>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400">
            Accounts, project indexes, version histories, GitHub mappings, preferences, and lightweight text drafts sync securely under your verified Google user ID. Binary assets &amp; full ZIP payloads stay cached in IndexedDB and Google Drive.
          </p>

          {cloudSyncState.error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">
              {cloudSyncState.error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
            <span className="text-slate-500 tabular-nums dark:text-slate-400">
              {signedInProfile
                ? cloudSyncState.lastSyncedAt
                  ? `Last synced ${new Date(cloudSyncState.lastSyncedAt).toLocaleString()} (${cloudSyncState.pushedUpCount ?? 0} up · ${cloudSyncState.pulledDownCount ?? 0} down)`
                  : `Signed in as ${signedInProfile.email}`
                : 'Sign in with Google to enable cross-device sync'}
            </span>

            {signedInProfile ? (
              <button
                type="button"
                disabled={cloudSyncState.status === 'syncing'}
                onClick={onSyncCloudNow}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${cloudSyncState.status === 'syncing' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Sync Cloud Now
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignInWithGoogle}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                Sign in with Google
              </button>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 border-t-2 border-t-mandarin-500 bg-white p-5 dark:border-slate-800 dark:border-t-mandarin-400 dark:bg-slate-900 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <HardDriveDownload className="h-4 w-4 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Google Drive Picker &amp; Archive Backup
              </h2>
            </div>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {signedInProfile ? signedInProfile.email : 'Not signed in'}
            </span>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400">
            Select exported <code className="font-mono">.zip</code> archives straight from Google Drive without downloading first, or save a combined AI-ready archive backup into your Drive folder (confirmation required before write).
          </p>

          {driveError && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">
              {driveError}
            </p>
          )}
          {lastDriveBackupName && (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
              Saved Drive backup: <span className="font-mono font-semibold">{lastDriveBackupName}</span>
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              disabled={driveBusy}
              onClick={onImportFromDrive}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-mandarin-300 bg-mandarin-50 px-3.5 py-1.5 text-xs font-medium text-mandarin-800 hover:bg-mandarin-100 disabled:opacity-50 dark:border-mandarin-800 dark:bg-mandarin-950/40 dark:text-mandarin-200 dark:hover:bg-mandarin-950/70"
            >
              <HardDriveDownload className="h-3.5 w-3.5 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
              Pick ZIPs from Drive
            </button>
            <button
              type="button"
              disabled={driveBusy || latestProjects.length === 0}
              onClick={onPrepareDriveBackupAll}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-mandarin-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-mandarin-700 disabled:opacity-50"
            >
              <HardDriveUpload className="h-3.5 w-3.5" aria-hidden="true" />
              Save Workspace Backup to Drive
            </button>
          </div>
        </section>
      </div>

      {!showGitHubTools ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 text-xs dark:border-slate-800 dark:bg-slate-900">
          <span className="text-slate-600 dark:text-slate-400">
            GitHub repo linking and push tools are hidden in Workspace Controls.
          </span>
          <button
            type="button"
            onClick={onOpenSettings}
            className="font-semibold text-blue-700 hover:underline dark:text-blue-400 whitespace-nowrap"
          >
            Enable in Settings →
          </button>
        </div>
      ) : (
        <>
          {/* Compact GitHub Token & Schedule Bar */}
          <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <Info className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>
                {githubTokenInMemory
                  ? 'GitHub token loaded in session memory'
                  : 'No GitHub token set (needed only for private repos or pushing edits)'}
                {' · '}
                {settings.refreshIntervalMinutes > 0
                  ? `Auto-refresh every ${settings.refreshIntervalMinutes} min`
                  : 'Manual refresh only'}
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="shrink-0 font-semibold text-blue-700 hover:underline dark:text-blue-400"
            >
              Configure GitHub Token &amp; Schedule in Settings →
            </button>
          </div>

          {/* Link Project ↔ GitHub Repository Form */}
          {showLinkForm && latestProjects.length > 0 && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Link Project to GitHub Repository
              </h2>
              <form onSubmit={handleSaveLinkForm} className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                <div className="lg:col-span-3">
                  <label htmlFor={projectSelectId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Project (Account)
                  </label>
                  <select
                    id={projectSelectId}
                    value={selectedProjectKey}
                    onChange={(e) => handleSelectProjectForLink(e.target.value)}
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {latestProjects.map((p) => (
                      <option key={p.projectKey} value={p.projectKey}>
                        {p.name} ({p.accountLabel})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="lg:col-span-3">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    GitHub repository
                  </label>
                  <input
                    type="text"
                    value={repoInput}
                    onChange={(e) => setRepoInput(e.target.value)}
                    placeholder="owner/repository"
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>

                <div className="lg:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Branch
                  </label>
                  <input
                    type="text"
                    value={branchInput}
                    onChange={(e) => setBranchInput(e.target.value)}
                    placeholder="main"
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>

                <div className="lg:col-span-3">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Original AI Studio URL
                  </label>
                  <input
                    type="url"
                    value={sourceUrlInput}
                    onChange={(e) => setSourceUrlInput(e.target.value)}
                    placeholder="https://aistudio.google.com/apps/..."
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>

                <div className="flex items-end lg:col-span-1">
                  <button
                    type="submit"
                    className="inline-flex min-h-[38px] w-full items-center justify-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700"
                  >
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Save
                  </button>
                </div>
              </form>
              {formError && <p className="mt-2 text-xs text-red-700 dark:text-red-400">{formError}</p>}
            </section>
          )}

          {/* Linked Mappings List */}
          {mappings.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
              <GitBranch className="mx-auto h-7 w-7 text-slate-400" aria-hidden="true" />
              <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
                No GitHub repositories linked
              </h2>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-600 dark:text-slate-400">
                Link a project above to track remote updates or push edited files back to GitHub.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {mappings.map((mapping) => {
                const proj = latestProjects.find((p) => p.projectKey === mapping.projectKey);
                const draft = draftsByKey.get(mapping.projectKey);
                const isRefreshingThis = refreshingKey === mapping.projectKey;

                return (
                  <article
                    key={mapping.projectKey}
                    className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3"
                  >
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-bold text-slate-900 dark:text-white">
                            {mapping.projectName}
                          </h2>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            · {mapping.accountLabel}
                          </span>
                          {proj && (
                            <span className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
                              · v{proj.versionNumber}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                          <a
                            href={`https://github.com/${mapping.repo}/tree/${encodeURIComponent(mapping.branch)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-blue-700 hover:underline dark:text-blue-400"
                          >
                            <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                            {mapping.repo}@{mapping.branch}
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                          {mapping.lastRemoteCommitSha && (
                            <span className="font-mono text-[11px] tabular-nums">
                              HEAD {mapping.lastRemoteCommitSha.slice(0, 7)}
                            </span>
                          )}
                          {mapping.lastCheckedAt && (
                            <span className="tabular-nums">
                              Checked {new Date(mapping.lastCheckedAt).toLocaleString()}
                            </span>
                          )}
                        </div>

                        {isValidHttpUrl(mapping.sourceUrl) && (
                          <div className="text-xs">
                            <a
                              href={mapping.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-600 hover:text-blue-700 hover:underline dark:text-slate-400 dark:hover:text-blue-400"
                            >
                              Original AI Studio project: {mapping.sourceUrl}
                              <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            </a>
                          </div>
                        )}
                      </div>

                      {/* Action Buttons */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isRefreshingThis || refreshingAll}
                          onClick={() => onRefreshSingle(mapping.projectKey)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                        >
                          {isRefreshingThis ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          Refresh
                        </button>

                        {proj && (
                          <>
                            <button
                              type="button"
                              onClick={() => onOpenEditor(proj)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                            >
                              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Editor
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenPublishForProject(proj)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                            >
                              <GitCommitHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                              Review &amp; Push
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          aria-label={`Remove GitHub link for ${mapping.projectName}`}
                          onClick={() => onDeleteMapping(mapping.projectKey)}
                          className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/50 dark:hover:text-red-300"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {/* Status Banners */}
                    {mapping.syncStatus === 'waiting-ai-studio-pull' && (
                      <div className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <div className="font-semibold">
                            Waiting for AI Studio pull
                          </div>
                          <p className="mt-0.5 text-amber-900 dark:text-amber-200">
                            Commit {mapping.lastPushedCommitSha?.slice(0, 7) ?? ''} pushed to{' '}
                            <span className="font-mono">{mapping.repo}</span>. Pull changes inside Google AI Studio, then confirm below.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {isValidHttpUrl(mapping.sourceUrl) && (
                            <a
                              href={mapping.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-400 bg-white px-3 text-xs font-medium text-slate-900 hover:bg-slate-50 dark:border-amber-700 dark:bg-slate-900 dark:text-slate-100"
                            >
                              Open Original Project
                              <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => onConfirmPullVerified(mapping.projectKey)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-700 px-3 text-xs font-medium text-white hover:bg-emerald-800"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Confirm AI Studio Pull Verified
                          </button>
                        </div>
                      </div>
                    )}

                    {mapping.syncStatus === 'conflict' && (
                      <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <div>
                          <span className="font-semibold">Remote changes arrived while local draft is active: </span>
                          Your open draft ({draft?.files.length ?? 0} files) was preserved untouched. Review diffs in the Editor or when pushing to GitHub.
                        </div>
                      </div>
                    )}

                    {mapping.syncStatus === 'verified' && mapping.verifiedSyncedAt && (
                      <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        AI Studio pull verified {new Date(mapping.verifiedSyncedAt).toLocaleString()}
                      </div>
                    )}

                    {draft && mapping.syncStatus !== 'conflict' && (
                      <div className="text-xs text-amber-700 dark:text-amber-400">
                        Local editor draft active ({draft.files.length} files · updated {new Date(draft.updatedAt).toLocaleTimeString()})
                      </div>
                    )}

                    {mapping.lastError && (
                      <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">
                        Last refresh error: {mapping.lastError}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
