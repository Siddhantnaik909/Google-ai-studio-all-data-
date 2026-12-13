import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitCommitHorizontal,
  GitCompare,
  Loader2,
  X,
} from 'lucide-react';
import { GitHubMapping, ProjectFileRecord, ProjectRecord } from '../types';
import {
  inspectPrePushDiffAndConflicts,
  PrePushInspectionResult,
  pushProjectToGitHub,
} from '../lib/githubSync';
import { formatBytes, isValidHttpUrl } from '../lib/safety';

export interface GitHubPublishResultPayload {
  repo: string;
  branch: string;
  repoUrl: string;
  commitSha: string;
  treeSha: string;
  sourceUrl: string;
}

interface PublishModalProps {
  project: ProjectRecord;
  files: ProjectFileRecord[];
  baseCapturedFiles?: ProjectFileRecord[];
  existingMapping?: GitHubMapping;
  sessionGitHubToken?: string;
  onClose: () => void;
  onPublished: (payload: GitHubPublishResultPayload) => Promise<void>;
  onConfirmPullVerified: (projectKey: string) => Promise<void>;
}

export const PublishModal: React.FC<PublishModalProps> = ({
  project,
  files,
  baseCapturedFiles,
  existingMapping,
  sessionGitHubToken = '',
  onClose,
  onPublished,
  onConfirmPullVerified,
}) => {
  const [repoSlug, setRepoSlug] = useState(() => {
    if (existingMapping?.repo) return existingMapping.repo;
    if (project.linkedRepo) return project.linkedRepo;
    if (project.publishedRepoUrl) {
      const m = project.publishedRepoUrl.match(/github\.com\/([^/]+\/[^/]+)/);
      if (m) return m[1];
    }
    return '';
  });
  const [branch, setBranch] = useState(existingMapping?.branch || project.linkedBranch || 'main');
  const [sourceUrl, setSourceUrl] = useState(
    existingMapping?.sourceUrl || project.sourceUrl || '',
  );
  const [commitMessage, setCommitMessage] = useState(
    `Sync ${project.name} (v${project.versionNumber}) from AI Studio Project Collector`,
  );
  // Strictly kept in React memory for this explicit action; never persisted
  const [token, setToken] = useState(sessionGitHubToken);

  const [inspecting, setInspecting] = useState(false);
  const [inspection, setInspection] = useState<PrePushInspectionResult | null>(null);
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set());
  const [ackConflicts, setAckConflicts] = useState(false);

  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pushResult, setPushResult] = useState<GitHubPublishResultPayload | null>(null);
  const [pullVerified, setPullVerified] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleInspectRemote = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setAckConflicts(false);

    const cleanedRepo = repoSlug
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '');
    if (!/^[^/\s]+\/[^/\s]+$/.test(cleanedRepo)) {
      setError('Enter an explicit GitHub repository in owner/repo format (for example, octocat/my-app).');
      return;
    }

    setInspecting(true);
    try {
      const result = await inspectPrePushDiffAndConflicts({
        repo: cleanedRepo,
        branch: branch.trim() || 'main',
        localFiles: files,
        baseCapturedFiles,
        lastKnownRemoteCommitSha: existingMapping?.lastRemoteCommitSha,
        token: token.trim() || undefined,
      });
      setInspection(result);
      setExpandedPaths(new Set(result.diffEntries.slice(0, 3).map((d) => d.path)));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not inspect remote GitHub repository.',
      );
    } finally {
      setInspecting(false);
    }
  };

  const handleConfirmPush = async () => {
    if (!inspection) return;
    setError(null);
    if (!token.trim()) {
      setError('Enter a GitHub Personal Access Token with Contents write access to push this commit.');
      return;
    }
    if (inspection.hasConflicts && !ackConflicts) {
      setError('Acknowledge the detected remote conflicts before pushing.');
      return;
    }

    setPublishing(true);
    try {
      const res = await pushProjectToGitHub({
        repo: inspection.snapshot.repo,
        branch: inspection.snapshot.branch,
        commitMessage,
        safeLocalFiles: inspection.safeLocalFiles,
        snapshot: inspection.snapshot,
        token: token.trim(),
      });

      const payload: GitHubPublishResultPayload = {
        repo: inspection.snapshot.repo,
        branch: inspection.snapshot.branch,
        repoUrl: res.repoUrl,
        commitSha: res.newCommitSha,
        treeSha: res.newTreeSha,
        sourceUrl: sourceUrl.trim(),
      };
      await onPublished(payload);
      setPushResult(payload);
      setToken('');
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} Your local draft was preserved untouched.`
          : 'GitHub push failed. Your local draft was preserved untouched.',
      );
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="publish-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2 id="publish-modal-title" className="text-lg font-bold text-slate-900 dark:text-white">
              Sync Edits Back via Linked GitHub Repository
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Inspect remote GitHub changes, review diffs and conflicts, confirm push, then pull into your original Google AI Studio project.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close publish dialog"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {pushResult ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100 space-y-3">
                <div className="flex items-center gap-2 font-semibold">
                  {pullVerified ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <GitCommitHorizontal className="h-5 w-5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                  )}
                  {pullVerified
                    ? 'AI Studio Pull Verified'
                    : 'Pushed to GitHub — Waiting for AI Studio pull'}
                </div>

                <p className="text-xs leading-relaxed">
                  Commit <code className="font-mono">{pushResult.commitSha.slice(0, 7)}</code> pushed to{' '}
                  <a
                    href={pushResult.repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium underline"
                  >
                    {pushResult.repo}@{pushResult.branch}
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                  .
                </p>

                {!pullVerified && (
                  <p className="text-xs leading-relaxed">
                    Google AI Studio does not auto-apply external commits silently. Open your original AI Studio project, pull/sync from this repository, and confirm below once updated.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {isValidHttpUrl(pushResult.sourceUrl) && (
                    <a
                      href={pushResult.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-50 dark:border-amber-700 dark:bg-slate-900 dark:text-slate-100"
                    >
                      Open Original AI Studio Project
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                  {!pullVerified && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onConfirmPullVerified(project.projectKey);
                        setPullVerified(true);
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Confirm AI Studio Pull Verified
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={handleInspectRemote} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="gh-repo" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    GitHub repository (owner/repo)
                  </label>
                  <input
                    id="gh-repo"
                    type="text"
                    value={repoSlug}
                    onChange={(e) => {
                      setRepoSlug(e.target.value);
                      setInspection(null);
                    }}
                    placeholder="owner/repository"
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="gh-branch" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Target branch
                  </label>
                  <input
                    id="gh-branch"
                    type="text"
                    value={branch}
                    onChange={(e) => {
                      setBranch(e.target.value);
                      setInspection(null);
                    }}
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="gh-source-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Original Google AI Studio project link
                  </label>
                  <input
                    id="gh-source-url"
                    type="url"
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    placeholder="https://aistudio.google.com/apps/..."
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="gh-token" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    GitHub Personal Access Token (memory-only)
                  </label>
                  <input
                    id="gh-token"
                    type="password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="github_pat_..."
                    autoComplete="off"
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="gh-commit" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Commit message
                </label>
                <input
                  id="gh-commit"
                  type="text"
                  value={commitMessage}
                  onChange={(e) => setCommitMessage(e.target.value)}
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={inspecting || publishing}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-4 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  {inspecting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Checking Remote Repository...
                    </>
                  ) : (
                    <>
                      <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                      {inspection ? 'Re-check Remote Diff' : 'Check Remote & Preview Diff'}
                    </>
                  )}
                </button>
              </div>

              {inspection && (
                <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                    <span>
                      Remote HEAD:{' '}
                      <code className="font-mono font-semibold">
                        {inspection.snapshot.commitSha.slice(0, 7)}
                      </code>{' '}
                      · {inspection.diffEntries.length} changed{' '}
                      {inspection.diffEntries.length === 1 ? 'file' : 'files'} ·{' '}
                      {inspection.omittedLocalFiles.length} secret/cache paths omitted
                    </span>
                  </div>

                  {inspection.hasConflicts && (
                    <div className="rounded-xl border border-red-300 bg-red-50 p-3.5 text-xs text-red-950 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-100 space-y-2">
                      <div className="flex items-center gap-2 font-semibold">
                        <AlertTriangle className="h-4 w-4 text-red-700 dark:text-red-400" aria-hidden="true" />
                        Remote Conflicts Detected
                      </div>
                      <p>
                        {inspection.remoteMoved
                          ? 'The remote branch received newer commit(s) since your last tracked sync. '
                          : ''}
                        {inspection.conflictPaths.length > 0
                          ? `Conflicting modified files: ${inspection.conflictPaths.join(', ')}.`
                          : 'Review the diff below carefully before pushing.'}
                      </p>
                      <label className="flex cursor-pointer items-center gap-2 font-medium">
                        <input
                          type="checkbox"
                          checked={ackConflicts}
                          onChange={(e) => setAckConflicts(e.target.checked)}
                          className="h-4 w-4 rounded border-red-400 text-red-600"
                        />
                        I reviewed the diff and confirm pushing my local draft over these remote changes
                      </label>
                    </div>
                  )}

                  {inspection.diffEntries.length === 0 ? (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                      Remote branch already matches your sanitized local files ({inspection.safeLocalFiles.length} files).
                    </div>
                  ) : (
                    <div className="max-h-72 space-y-2 overflow-y-auto">
                      {inspection.diffEntries.map((entry) => {
                        const isOpen = expandedPaths.has(entry.path);
                        return (
                          <div
                            key={entry.path}
                            className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedPaths((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(entry.path)) next.delete(entry.path);
                                  else next.add(entry.path);
                                  return next;
                                })
                              }
                              className="flex w-full items-center justify-between gap-2 bg-slate-50 px-3 py-2 text-left text-xs dark:bg-slate-800/60"
                            >
                              <div className="flex min-w-0 items-center gap-1.5">
                                {isOpen ? (
                                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                                )}
                                <span className="truncate font-mono font-medium text-slate-900 dark:text-slate-100">
                                  {entry.path}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 tabular-nums">
                                <span
                                  className={`font-semibold uppercase ${
                                    entry.status === 'added'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : entry.status === 'removed'
                                        ? 'text-red-700 dark:text-red-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  {entry.status}
                                </span>
                                {entry.sizeB !== undefined && (
                                  <span className="text-slate-500 dark:text-slate-400">
                                    {formatBytes(entry.sizeB)}
                                  </span>
                                )}
                              </div>
                            </button>
                            {isOpen && entry.diffLines && (
                              <pre className="max-h-48 overflow-auto bg-white p-2.5 font-mono text-[11px] leading-5 dark:bg-slate-950">
                                {entry.diffLines.map((ln, idx) => (
                                  <div
                                    key={idx}
                                    className={
                                      ln.type === 'add'
                                        ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
                                        : ln.type === 'remove'
                                          ? 'bg-red-50 text-red-900 dark:bg-red-950/50 dark:text-red-200'
                                          : 'text-slate-600 dark:text-slate-400'
                                    }
                                  >
                                    <span className="inline-block w-4 select-none opacity-60">
                                      {ln.type === 'add' ? '+' : ln.type === 'remove' ? '-' : ' '}
                                    </span>
                                    {ln.text}
                                  </div>
                                ))}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {error && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">
                  {error}
                </p>
              )}
            </form>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            {pushResult ? 'Done' : 'Cancel'}
          </button>
          {!pushResult && (
            <button
              type="button"
              disabled={!inspection || publishing || (inspection.hasConflicts && !ackConflicts)}
              onClick={handleConfirmPush}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {publishing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Pushing commit...
                </>
              ) : (
                <>
                  <GitCommitHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  Confirm &amp; Push to GitHub
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
