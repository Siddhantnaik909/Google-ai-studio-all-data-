import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Trash2, X } from 'lucide-react';
import { FileComparisonEntry, ProjectComparisonResult } from '../types';
import { formatBytes } from '../lib/safety';

interface CompareModalProps {
  comparison: ProjectComparisonResult;
  onClose: () => void;
  onDeleteProject: (projectId: string) => Promise<void>;
}

export const CompareModal: React.FC<CompareModalProps> = ({
  comparison,
  onClose,
  onDeleteProject,
}) => {
  const [filter, setFilter] = useState<'all' | 'added' | 'removed' | 'modified'>('all');
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => {
    const firstFew = comparison.entries.slice(0, 3).map((e) => e.path);
    return new Set(firstFew);
  });
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const toggleExpand = (path: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const filteredEntries: FileComparisonEntry[] = comparison.entries.filter((entry) => {
    if (filter === 'all') return true;
    return entry.status === filter;
  });

  const handleConfirmDelete = async (id: string) => {
    setDeleting(true);
    try {
      await onDeleteProject(id);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-dialog-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <h2 id="compare-dialog-title" className="text-lg font-bold text-slate-900 dark:text-white">
              Compare Project Versions
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Base: <strong className="font-semibold text-slate-900 dark:text-white">{comparison.projectA.name}</strong> ({comparison.projectA.accountLabel})
              <span className="mx-2 text-slate-400">vs</span>
              Compared: <strong className="font-semibold text-slate-900 dark:text-white">{comparison.projectB.name}</strong> ({comparison.projectB.accountLabel})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comparison dialog"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Summary Metrics & Filter Bar */}
        <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/60 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-slate-700 tabular-nums dark:text-slate-300">
            <span>{comparison.similarityPercent}% identical files</span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-emerald-700 dark:text-emerald-400">+{comparison.addedCount} added</span>
            <span className="text-red-700 dark:text-red-400">-{comparison.removedCount} removed</span>
            <span className="text-amber-700 dark:text-amber-400">{comparison.modifiedCount} modified</span>
            <span className="text-slate-500 dark:text-slate-400">{comparison.unchangedCount} unchanged</span>
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
            {(['all', 'modified', 'added', 'removed'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                  filter === tab
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {/* Diff Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {comparison.entries.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center dark:border-slate-800 dark:bg-slate-950/50">
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                Both imports are byte-for-byte identical ({comparison.unchangedCount} files).
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Both versions are preserved by default. If you only need one copy, you can remove one below.
              </p>
            </div>
          ) : filteredEntries.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No files match the "{filter}" filter.
            </p>
          ) : (
            <div className="space-y-3">
              {filteredEntries.map((entry) => {
                const isExpanded = expandedPaths.has(entry.path);
                const statusText =
                  entry.status === 'added'
                    ? 'Added in compared'
                    : entry.status === 'removed'
                      ? 'Only in base'
                      : 'Modified';
                const statusColor =
                  entry.status === 'added'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : entry.status === 'removed'
                      ? 'text-red-700 dark:text-red-400'
                      : 'text-amber-700 dark:text-amber-400';

                return (
                  <div key={entry.path} className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                    <button
                      type="button"
                      onClick={() => toggleExpand(entry.path)}
                      aria-expanded={isExpanded}
                      className="flex w-full items-center justify-between gap-3 bg-slate-50/70 px-4 py-2.5 text-left hover:bg-slate-100/80 focus-visible:outline-2 focus-visible:outline-blue-600 dark:bg-slate-800/60 dark:hover:bg-slate-800"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                        )}
                        <span className="truncate font-mono text-xs font-medium text-slate-900 dark:text-slate-100">{entry.path}</span>
                      </div>
                      <div className="flex items-center gap-3 text-xs tabular-nums shrink-0">
                        <span className={`font-medium ${statusColor}`}>{statusText}</span>
                        {entry.sizeA !== undefined && entry.sizeB !== undefined && (
                          <span className="text-slate-500 dark:text-slate-400">
                            {formatBytes(entry.sizeA)} → {formatBytes(entry.sizeB)}
                          </span>
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="border-t border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950">
                        {entry.isBinary ? (
                          <p className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                            Binary file — line-level diff unavailable.
                          </p>
                        ) : entry.diffLines && entry.diffLines.length > 0 ? (
                          <pre className="max-h-72 overflow-x-auto overflow-y-auto p-3 font-mono text-xs leading-5">
                            {entry.diffLines.map((line, idx) => (
                              <div
                                key={idx}
                                className={
                                  line.type === 'add'
                                    ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200'
                                    : line.type === 'remove'
                                      ? 'bg-red-50 text-red-900 dark:bg-red-950/60 dark:text-red-200'
                                      : 'text-slate-600 dark:text-slate-400'
                                }
                              >
                                <span className="inline-block w-5 select-none text-slate-400 dark:text-slate-500">
                                  {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                                </span>
                                {line.text}
                              </div>
                            ))}
                          </pre>
                        ) : (
                          <p className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">Empty file.</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Decision Controls */}
        <div className="flex flex-col gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950/60 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Both versions are preserved by default. Remove one only if you do not need it.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {confirmRemoveId ? (
              <>
                <span className="text-xs font-medium text-red-700 dark:text-red-400">
                  Remove "{confirmRemoveId === comparison.projectA.id ? comparison.projectA.name : comparison.projectB.name}"?
                </span>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => handleConfirmDelete(confirmRemoveId)}
                  className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                >
                  {deleting ? 'Removing...' : 'Confirm Remove'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRemoveId(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmRemoveId(comparison.projectB.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-red-950/50 dark:hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove "{comparison.projectB.name}"
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
                >
                  Keep Both Versions
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
