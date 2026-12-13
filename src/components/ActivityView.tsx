import React, { useId, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Search, Trash2 } from 'lucide-react';
import { AccountLabel, ActivityRecord, ActivityResult } from '../types';

interface ActivityViewProps {
  activities: ActivityRecord[];
  accounts: AccountLabel[];
  onClearActivity: () => Promise<void>;
}

const RESULT_LABELS: Record<ActivityResult, { label: string; className: string }> = {
  new: { label: 'New', className: 'text-emerald-700 dark:text-emerald-400' },
  updated: { label: 'Updated', className: 'text-blue-700 dark:text-blue-400' },
  unchanged: { label: 'Unchanged', className: 'text-slate-600 dark:text-slate-400' },
  failed: { label: 'Failed', className: 'text-red-700 dark:text-red-400' },
  skipped: { label: 'Skipped', className: 'text-amber-700 dark:text-amber-400' },
  pushed: { label: 'Pushed to GitHub', className: 'text-mandarin-700 dark:text-mandarin-400' },
  verified: { label: 'Pull Verified', className: 'text-emerald-700 dark:text-emerald-400' },
  exported: { label: 'Exported', className: 'text-blue-700 dark:text-blue-400' },
};

function formatSourceMode(item: ActivityRecord): string {
  if (item.action === 'drive-import') return 'Drive Import';
  if (item.action === 'drive-backup') return 'Drive Backup';
  if (item.action === 'github-refresh' || item.captureMode === 'github-refresh') return 'GitHub Refresh';
  if (item.action === 'github-push') return 'GitHub Push';
  if (item.action === 'pull-verified') return 'AI Studio Pull';
  if (item.action === 'export') return 'Archive Export';
  if (item.captureMode === 'local-edit') return 'Local Edit';
  if (item.captureMode === 'extension') return 'Workspace Update';
  return 'ZIP Import';
}

export const ActivityView: React.FC<ActivityViewProps> = ({
  activities,
  accounts,
  onClearActivity,
}) => {
  const [search, setSearch] = useState('');
  const [accountFilter, setAccountFilter] = useState('all');
  const [resultFilter, setResultFilter] = useState<'all' | ActivityResult>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  const searchId = useId();
  const accId = useId();
  const resId = useId();

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activities.filter((a) => {
      if (accountFilter !== 'all' && a.accountId !== accountFilter) return false;
      if (resultFilter !== 'all' && a.result !== resultFilter) return false;
      if (!q) return true;
      return (
        a.projectName.toLowerCase().includes(q) ||
        a.accountLabel.toLowerCase().includes(q) ||
        (a.reason ?? '').toLowerCase().includes(q)
      );
    });
  }, [activities, search, accountFilter, resultFilter]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Activity History
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Audit trail of ZIP imports, GitHub refreshes, editor saves, sync pushes, pull verifications, exports, and failure reasons.
          </p>
        </div>

        {activities.length > 0 && (
          <div className="flex items-center gap-2">
            {confirmClear ? (
              <>
                <button
                  type="button"
                  onClick={async () => {
                    await onClearActivity();
                    setConfirmClear(false);
                  }}
                  className="min-h-[38px] rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                >
                  Confirm Clear Log
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear Activity
              </button>
            )}
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="mb-5 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-3">
        <div>
          <label htmlFor={searchId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Search activity
          </label>
          <div className="relative mt-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id={searchId}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Project name or details..."
              className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>
        </div>

        <div>
          <label htmlFor={accId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Account
          </label>
          <select
            id={accId}
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <option value="all">All accounts</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={resId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Result
          </label>
          <select
            id={resId}
            value={resultFilter}
            onChange={(e) => setResultFilter(e.target.value as 'all' | ActivityResult)}
            className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <option value="all">All results</option>
            <option value="new">New</option>
            <option value="updated">Updated</option>
            <option value="unchanged">Unchanged</option>
            <option value="pushed">Pushed to GitHub</option>
            <option value="verified">Pull Verified</option>
            <option value="exported">Exported</option>
            <option value="failed">Failed</option>
            <option value="skipped">Skipped</option>
          </select>
        </div>
      </div>

      {activities.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            No activity recorded yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-600 dark:text-slate-400">
            Import project ZIPs, refresh linked GitHub repositories, or push edits to see timestamps, outcomes, and error details here.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          No activity records match your filters.
        </div>
      ) : (
        <>
          <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Account</th>
                  <th className="px-4 py-3">Project</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Result</th>
                  <th className="px-4 py-3">Details / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((item) => {
                  const meta = RESULT_LABELS[item.result] ?? {
                    label: item.result,
                    className: 'text-slate-600',
                  };
                  return (
                    <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-3 text-xs text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-400">
                        {new Date(item.timestamp).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-slate-800 whitespace-nowrap dark:text-slate-200">
                        {item.accountLabel}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-slate-900 dark:text-white">
                        {item.projectName}
                        {item.versionNumber ? ` · v${item.versionNumber}` : ''}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap dark:text-slate-400">
                        {formatSourceMode(item)}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 ${meta.className}`}>
                          {item.result === 'failed' || item.result === 'skipped' ? (
                            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                        {item.reason || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 lg:hidden">
            {filtered.map((item) => {
              const meta = RESULT_LABELS[item.result] ?? {
                label: item.result,
                className: 'text-slate-600',
              };
              return (
                <article
                  key={item.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {item.projectName}
                        {item.versionNumber ? ` · v${item.versionNumber}` : ''}
                      </h2>
                      <div className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                        {item.accountLabel} · {formatSourceMode(item)} · {new Date(item.timestamp).toLocaleString()}
                      </div>
                    </div>
                    <span className={`text-xs font-semibold shrink-0 ${meta.className}`}>
                      {meta.label}
                    </span>
                  </div>
                  {item.reason && (
                    <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">{item.reason}</p>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
