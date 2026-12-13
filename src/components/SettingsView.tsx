import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Database,
  Download,
  Moon,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { AccountLabel, AppSettings, CloudSyncState, UiControlsPreferences } from '../types';
import {
  exportWorkspaceBackupJson,
  getStorageUsageSummary,
  importWorkspaceBackupJson,
  StorageUsageSummary,
} from '../lib/db';
import { getOAuthDiagnosticsInfo } from '../lib/googleAuth';
import { formatBytes } from '../lib/safety';

type SettingsTabId = 'general' | 'editor' | 'sync' | 'storage';

interface SettingsViewProps {
  settings: AppSettings;
  uiPrefs: UiControlsPreferences;
  accounts: AccountLabel[];
  githubTokenInMemory: string;
  cloudSyncState?: CloudSyncState;
  signedInEmail?: string | null;
  activityCount: number;
  onUpdateSettings: (next: AppSettings) => Promise<void>;
  onUpdateUiPrefs: (next: UiControlsPreferences) => void;
  onChangeGitHubTokenInMemory: (token: string) => void;
  onSyncCloudNow: () => Promise<void>;
  onClearActivity: () => Promise<void>;
  onBackupRestored: () => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  uiPrefs,
  accounts,
  githubTokenInMemory,
  cloudSyncState,
  signedInEmail,
  activityCount,
  onUpdateSettings,
  onUpdateUiPrefs,
  onChangeGitHubTokenInMemory,
  onSyncCloudNow,
  onClearActivity,
  onBackupRestored,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('general');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const diag = getOAuthDiagnosticsInfo();

  const copyValue = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const [storageSummary, setStorageSummary] = useState<StorageUsageSummary | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [busyBackup, setBusyBackup] = useState(false);
  const [confirmClearLog, setConfirmClearLog] = useState(false);

  const restoreInputRef = useRef<HTMLInputElement>(null);
  const defAccId = useId();
  const refreshId = useId();
  const ghTokenId = useId();

  useEffect(() => {
    getStorageUsageSummary().then(setStorageSummary).catch(() => {});
  }, [activityCount]);

  const handleDownloadBackup = async () => {
    setBusyBackup(true);
    setBackupError(null);
    setBackupNotice(null);
    try {
      const json = await exportWorkspaceBackupJson();
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ai-studio-collector-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setBackupNotice('Workspace backup downloaded (OAuth and GitHub tokens excluded).');
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Backup export failed.');
    } finally {
      setBusyBackup(false);
    }
  };

  const handleRestoreFile = async (file: File | undefined) => {
    if (!file) return;
    setBusyBackup(true);
    setBackupError(null);
    setBackupNotice(null);
    try {
      const text = await file.text();
      const stats = await importWorkspaceBackupJson(text);
      await onBackupRestored();
      const updatedUsage = await getStorageUsageSummary();
      setStorageSummary(updatedUsage);
      setBackupNotice(
        `Restored non-destructively: ${stats.accountsRestored} accounts, ${stats.projectsRestored} project versions, ${stats.draftsRestored} drafts, ${stats.mappingsRestored} GitHub mappings.`,
      );
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Could not restore workspace backup.');
    } finally {
      setBusyBackup(false);
    }
  };

  const tabs: Array<{ id: SettingsTabId; label: string }> = [
    { id: 'general', label: 'General & Controls' },
    { id: 'editor', label: 'Editor & Exports' },
    { id: 'sync', label: 'Sync & Hosting Setup' },
    { id: 'storage', label: 'Storage & Backup' },
  ];

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Settings
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Control visible tools, theme, account defaults, sync tokens, hosting origins, and backups from one place.
        </p>

        <div
          role="tablist"
          aria-label="Settings categories"
          className="mt-4 flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-900"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[38px] flex-1 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-blue-700 shadow-xs dark:bg-slate-800 dark:text-blue-300'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === 'general' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Theme & Default Account */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Appearance &amp; Account Target
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Changes apply immediately across the workspace.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onUpdateSettings({ ...settings, theme: 'light' })}
                aria-pressed={settings.theme === 'light'}
                className={`flex min-h-[46px] items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors ${
                  settings.theme === 'light'
                    ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <Sun className="h-4 w-4 text-mandarin-600" aria-hidden="true" />
                Cloud Light
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ ...settings, theme: 'dark' })}
                aria-pressed={settings.theme === 'dark'}
                className={`flex min-h-[46px] items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors ${
                  settings.theme === 'dark'
                    ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <Moon className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                Slate Dark
              </button>
            </div>

            <div>
              <label htmlFor={defAccId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Default account target
              </label>
              <select
                id={defAccId}
                value={settings.defaultAccountId}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, defaultAccountId: e.target.value })
                }
                className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="">First available account</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                    {acc.email ? ` (${acc.email})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </section>

          {/* Workspace Feature Controls */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Workspace Visibility Controls
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Keep everyday views focused by toggling rarely used sections on or off.
            </p>

            <div className="space-y-3">
              {[
                {
                  key: 'showGitHubTools' as const,
                  title: 'GitHub repo sync & push tools',
                  desc: 'Shows GitHub repo linking, refresh actions, and push controls across Dashboard, Projects, Editor, and Sync.',
                },
                {
                  key: 'showAiTools' as const,
                  title: 'AI code summaries, file edits & README helper',
                  desc: 'Shows Gemini summarization, inline AI code editing, and README generator buttons when configured.',
                },
                {
                  key: 'showAdvancedDetails' as const,
                  title: 'Technical details & extra filters',
                  desc: 'Shows SHA-256 hashes, OAuth URL diagnostics on Accounts, and always-expanded library filters.',
                },
              ].map((item) => {
                const enabled = uiPrefs[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    onClick={() =>
                      onUpdateUiPrefs({
                        ...uiPrefs,
                        [item.key]: !enabled,
                      })
                    }
                    className={`flex w-full items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition-colors ${
                      enabled
                        ? 'border-blue-200 bg-blue-50/50 dark:border-blue-900/60 dark:bg-blue-950/30'
                        : 'border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        {item.title}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {item.desc}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                        enabled
                          ? 'bg-blue-600 text-white'
                          : 'border border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {enabled ? 'Shown' : 'Hidden'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {activeTab === 'editor' && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Editor &amp; Export Defaults
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Defaults used when opening the code editor and building combined AI archives.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Editor indent size
              </label>
              <select
                value={settings.editorTabSize}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    editorTabSize: Number(e.target.value) as 2 | 4,
                  })
                }
                className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value={2}>2 spaces</option>
                <option value={4}>4 spaces</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Draft autosave delay
              </label>
              <select
                value={settings.autosaveDelayMs}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    autosaveDelayMs: Number(e.target.value) as AppSettings['autosaveDelayMs'],
                  })
                }
                className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value={350}>Fast (350 ms)</option>
                <option value={1000}>Balanced (1 second)</option>
                <option value={2000}>Relaxed (2 seconds)</option>
              </select>
            </div>
          </div>

          <div className="space-y-2.5 border-t border-slate-100 pt-4 dark:border-slate-800">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-200">
              <input
                type="checkbox"
                checked={settings.exportIncludeOlderVersions}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    exportIncludeOlderVersions: e.target.checked,
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              Include older captured versions in combined AI archive exports by default
            </label>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-800 dark:text-slate-200">
              <input
                type="checkbox"
                checked={settings.exportIncludeDrafts}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    exportIncludeDrafts: e.target.checked,
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              Include active local editor drafts in combined exports by default
            </label>
          </div>
        </section>
      )}

      {activeTab === 'sync' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* GitHub Session Token & Schedule */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                GitHub Sync Credentials &amp; Schedule
              </h2>

              <div>
                <label htmlFor={ghTokenId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  GitHub Personal Access Token (memory-only)
                </label>
                <input
                  id={ghTokenId}
                  type="password"
                  value={githubTokenInMemory}
                  onChange={(e) => onChangeGitHubTokenInMemory(e.target.value)}
                  placeholder="github_pat_..."
                  autoComplete="off"
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Kept only in active browser memory for private repos and pushes; never saved to IndexedDB or Firestore.
                </p>
              </div>

              <div>
                <label htmlFor={refreshId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Automatic background refresh interval
                </label>
                <select
                  id={refreshId}
                  value={settings.refreshIntervalMinutes}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      refreshIntervalMinutes: Number(e.target.value) as AppSettings['refreshIntervalMinutes'],
                    })
                  }
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value={0}>Off (Manual refresh only)</option>
                  <option value={15}>Every 15 minutes</option>
                  <option value={30}>Every 30 minutes</option>
                  <option value={60}>Every 60 minutes</option>
                  <option value={360}>Every 6 hours</option>
                </select>
              </div>
            </section>

            {/* Cloud Firestore Sync Status */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Cloud className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    Firebase Cloud Sync
                  </h2>
                </div>
                {cloudSyncState && (
                  <span
                    className={`text-xs font-semibold ${
                      cloudSyncState.status === 'synced'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : cloudSyncState.status === 'error'
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {cloudSyncState.status === 'synced'
                      ? 'Synced'
                      : cloudSyncState.status === 'error'
                        ? 'Attention needed'
                        : cloudSyncState.status === 'syncing'
                          ? 'Syncing...'
                          : 'Local Only'}
                  </span>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300 space-y-1">
                <div>
                  Database ID: <code className="font-mono">{diag.firestoreDatabaseId}</code>
                </div>
                <div>
                  {signedInEmail
                    ? cloudSyncState?.lastSyncedAt
                      ? `Last synced ${new Date(cloudSyncState.lastSyncedAt).toLocaleString()} (${signedInEmail})`
                      : `Connected as ${signedInEmail}`
                    : 'Sign in with Google on the Dashboard or Accounts tab to sync across devices.'}
                </div>
              </div>

              {signedInEmail && (
                <button
                  type="button"
                  disabled={cloudSyncState?.status === 'syncing'}
                  onClick={onSyncCloudNow}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${cloudSyncState?.status === 'syncing' ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  Sync Cloud Now
                </button>
              )}
            </section>
          </div>

          {/* Free Hosting & OAuth Setup Diagnostics */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Free Node Hosting (Render &amp; Koyeb) &amp; OAuth Origins
                </h2>
              </div>
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Blueprint: <code className="font-mono">render.yaml</code>
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/60 space-y-1.5">
                <div className="font-semibold text-slate-900 dark:text-white">
                  Render Free Web Service
                </div>
                <ol className="list-decimal space-y-1 pl-4 text-slate-600 dark:text-slate-300">
                  <li>Push repo to GitHub &rarr; choose <strong>New &rarr; Blueprint</strong> in Render (<code className="font-mono">render.yaml</code>).</li>
                  <li>Build: <code className="font-mono">npm install &amp;&amp; npm run build</code> · Start: <code className="font-mono">npm start</code></li>
                  <li>Optional AI key: set <code className="font-mono">GEMINI_API_KEY</code> in Environment Variables.</li>
                </ol>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/60 space-y-1.5">
                <div className="font-semibold text-slate-900 dark:text-white">
                  Koyeb Free Web Service
                </div>
                <ol className="list-decimal space-y-1 pl-4 text-slate-600 dark:text-slate-300">
                  <li>Connect GitHub repo in Koyeb and pick a <strong>Free</strong> Node instance.</li>
                  <li>Build: <code className="font-mono">npm install &amp;&amp; npm run build</code> · Run: <code className="font-mono">npm start</code></li>
                  <li>Add your <code className="font-mono">*.onrender.com</code> or <code className="font-mono">*.koyeb.app</code> domain to Firebase Authorized Domains.</li>
                </ol>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
              {[
                { key: 'origin', label: 'Current Browser Origin', value: diag.currentOrigin },
                { key: 'authDomain', label: 'Firebase Auth Domain', value: diag.authDomain },
                { key: 'redirect', label: 'OAuth Redirect URI', value: diag.firebaseRedirectHandler },
                { key: 'clientId', label: 'OAuth Client ID', value: diag.oAuthClientId },
                { key: 'devOrigin', label: 'Deployed Dev Origin', value: diag.deployedDevOrigin },
                { key: 'sharedOrigin', label: 'Deployed Shared Origin', value: diag.deployedSharedOrigin },
              ].map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      {row.label}
                    </div>
                    <div className="truncate font-mono text-[11px] text-slate-900 dark:text-slate-100">
                      {row.value}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyValue(row.key, row.value)}
                    aria-label={`Copy ${row.label}`}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    {copiedKey === row.key ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {activeTab === 'storage' && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Storage &amp; Workspace Backup
            </h2>
          </div>

          {storageSummary && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 tabular-nums dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300 space-y-1.5">
              <div>
                Stored locally: {storageSummary.counts.accounts} accounts · {storageSummary.counts.projects} versions · {storageSummary.counts.drafts} drafts · {storageSummary.counts.mappings} GitHub links · {activityCount} activity events
              </div>
              {storageSummary.usageBytes !== null && (
                <div className="text-slate-500 dark:text-slate-400">
                  Browser storage used: {formatBytes(storageSummary.usageBytes)}
                  {storageSummary.quotaBytes ? ` of ${formatBytes(storageSummary.quotaBytes)}` : ''}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              disabled={busyBackup}
              onClick={handleDownloadBackup}
              className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export Backup (.json)
            </button>

            <input
              ref={restoreInputRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              aria-label="Restore workspace JSON backup"
              onChange={(e) => {
                handleRestoreFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={busyBackup}
              onClick={() => restoreInputRef.current?.click()}
              className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Restore Backup (.json)
            </button>
          </div>

          {activityCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              <span className="text-xs text-slate-600 dark:text-slate-400">
                Activity history ({activityCount} recorded events across IndexedDB &amp; Firestore)
              </span>
              {confirmClearLog ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await onClearActivity();
                      setConfirmClearLog(false);
                      setBackupNotice('Cleared activity history from local storage and Cloud Firestore.');
                    }}
                    className="min-h-[36px] rounded-lg bg-red-600 px-3 text-xs font-medium text-white hover:bg-red-700"
                  >
                    Confirm Clear History
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearLog(false)}
                    className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearLog(true)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-slate-700 dark:bg-slate-800 dark:text-red-400 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear Activity History
                </button>
              )}
            </div>
          )}

          {backupNotice && (
            <p className="flex items-start gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{backupNotice}</span>
            </p>
          )}
          {backupError && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
              {backupError}
            </p>
          )}
        </section>
      )}
    </div>
  );
};
