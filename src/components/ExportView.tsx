import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileText,
  HardDriveUpload,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  ActivityRecord,
  ProjectAttachment,
  ProjectDraft,
  ProjectFileRecord,
  ProjectRecord,
} from '../types';
import { getAllAttachments, getProjectFiles } from '../lib/db';
import {
  buildAiHandoffPrompt,
  buildCaptureReportMarkdown,
  buildExportPlan,
  buildManifestJson,
  buildProjectIndexMarkdown,
  generateCombinedArchiveBlob,
  selectProjectsForExport,
} from '../lib/exporter';
import { formatBytes } from '../lib/safety';

interface ExportViewProps {
  projects: ProjectRecord[];
  activities: ActivityRecord[];
  draftsByKey: Map<string, ProjectDraft>;
  selectedProjectIds: Set<string>;
  defaultIncludeOlderVersions: boolean;
  defaultIncludeDrafts: boolean;
  onToggleSelectProject: (projectId: string) => void;
  onSelectManyProjects: (projectIds: string[], selected: boolean) => void;
  onGoToDashboard: () => void;
  onRecordExportActivity?: (exportedCount: number) => Promise<void>;
  onSaveBackupToDrive?: (params: {
    filename: string;
    blob: Blob;
    projectCount: number;
    totalFilesCount: number;
  }) => Promise<void>;
  geminiAvailable: boolean;
  showAiTools: boolean;
  onSummarizeProjects: (projectIds: string[]) => Promise<void>;
  summarizingIds: Set<string>;
  geminiError: string | null;
}

export const ExportView: React.FC<ExportViewProps> = ({
  projects,
  activities,
  draftsByKey,
  selectedProjectIds,
  defaultIncludeOlderVersions,
  defaultIncludeDrafts,
  onToggleSelectProject,
  onSelectManyProjects,
  onGoToDashboard,
  onRecordExportActivity,
  onSaveBackupToDrive,
  geminiAvailable,
  showAiTools,
  onSummarizeProjects,
  summarizingIds,
  geminiError,
}) => {
  const [exportScope, setExportScope] = useState<'selected' | 'all'>(() =>
    selectedProjectIds.size > 0 ? 'selected' : 'all',
  );
  const [includeOlderVersions, setIncludeOlderVersions] = useState(defaultIncludeOlderVersions);
  const [includeDrafts, setIncludeDrafts] = useState(defaultIncludeDrafts);
  const [previewTab, setPreviewTab] = useState<'index' | 'report' | 'handoff' | 'manifest'>('index');
  const [filesByProject, setFilesByProject] = useState<Map<string, ProjectFileRecord[]>>(new Map());
  const [attachmentsByProject, setAttachmentsByProject] = useState<Map<string, ProjectAttachment[]>>(new Map());
  const [loadingPlan, setLoadingPlan] = useState(false);

  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [showOmittedDetails, setShowOmittedDetails] = useState(false);

  useEffect(() => {
    setIncludeOlderVersions(defaultIncludeOlderVersions);
  }, [defaultIncludeOlderVersions]);

  useEffect(() => {
    setIncludeDrafts(defaultIncludeDrafts);
  }, [defaultIncludeDrafts]);

  const targetProjects = useMemo(
    () =>
      selectProjectsForExport(
        projects,
        exportScope === 'all' ? null : selectedProjectIds,
        includeOlderVersions,
      ),
    [projects, exportScope, selectedProjectIds, includeOlderVersions],
  );

  useEffect(() => {
    let cancelled = false;
    if (projects.length === 0) return;

    setLoadingPlan(true);
    Promise.all([
      Promise.all(projects.map(async (p) => [p.id, await getProjectFiles(p.id)] as const)),
      getAllAttachments(),
    ]).then(([fileEntries, allAtts]) => {
      if (cancelled) return;
      const fMap = new Map<string, ProjectFileRecord[]>(fileEntries);
      const aMap = new Map<string, ProjectAttachment[]>();
      for (const att of allAtts) {
        const list = aMap.get(att.projectId) ?? [];
        list.push(att);
        aMap.set(att.projectId, list);
      }
      setFilesByProject(fMap);
      setAttachmentsByProject(aMap);
      setLoadingPlan(false);
    });

    return () => {
      cancelled = true;
    };
  }, [projects]);

  const effectiveFilesByProject = useMemo(() => {
    if (!includeDrafts || draftsByKey.size === 0) return filesByProject;
    const next = new Map(filesByProject);
    for (const p of targetProjects) {
      if (!p.isLatestVersion) continue;
      const draft = draftsByKey.get(p.projectKey);
      if (draft && draft.files.length > 0) {
        next.set(p.id, draft.files);
      }
    }
    return next;
  }, [filesByProject, includeDrafts, draftsByKey, targetProjects]);

  const plans = useMemo(
    () => buildExportPlan(targetProjects, effectiveFilesByProject, attachmentsByProject, includeOlderVersions),
    [targetProjects, effectiveFilesByProject, attachmentsByProject, includeOlderVersions],
  );

  const indexMarkdown = useMemo(
    () => buildProjectIndexMarkdown(plans, projects, activities),
    [plans, projects, activities],
  );
  const captureReportMarkdown = useMemo(
    () => buildCaptureReportMarkdown(activities),
    [activities],
  );
  const handoffPrompt = useMemo(
    () => buildAiHandoffPrompt(plans, activities),
    [plans, activities],
  );
  const manifestJson = useMemo(
    () => buildManifestJson(plans, projects, activities),
    [plans, projects, activities],
  );

  const totalIncludedFiles = plans.reduce((sum, p) => sum + p.includedFiles.length, 0);
  const totalOmittedFiles = plans.reduce((sum, p) => sum + p.omittedFiles.length, 0);

  if (projects.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6">
        <div className="rounded-xl border border-slate-200 bg-white p-10 dark:border-slate-800 dark:bg-slate-900">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Nothing to export yet</h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600 dark:text-slate-400">
            Import at least one project ZIP or refresh a linked GitHub repository first to create a combined AI-ready ZIP archive.
          </p>
          <button
            type="button"
            onClick={onGoToDashboard}
            className="mt-6 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            Go to Dashboard
          </button>
        </div>
      </div>
    );
  }

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadZip = async () => {
    if (plans.length === 0) return;
    setExporting(true);
    setExportProgress(0);
    try {
      const blob = await generateCombinedArchiveBlob(plans, projects, activities, setExportProgress);
      triggerDownload(blob, 'AI_Studio_Projects.zip');
      await onRecordExportActivity?.(plans.length);
    } finally {
      setExporting(false);
    }
  };

  const handlePrepareDriveBackup = async () => {
    if (plans.length === 0 || !onSaveBackupToDrive) return;
    setExporting(true);
    setExportProgress(0);
    try {
      const blob = await generateCombinedArchiveBlob(plans, projects, activities, setExportProgress);
      const stamp = new Date().toISOString().slice(0, 10);
      await onSaveBackupToDrive({
        filename: `AI_Studio_Projects_${stamp}.zip`,
        blob,
        projectCount: plans.length,
        totalFilesCount: totalIncludedFiles,
      });
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadIndex = () => {
    const blob = new Blob([indexMarkdown], { type: 'text/markdown;charset=utf-8' });
    triggerDownload(blob, 'PROJECT_INDEX.md');
  };

  const handleCopyPrompt = async () => {
    await navigator.clipboard.writeText(handoffPrompt);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 2000);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI-Ready Export
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            One combined <code className="rounded bg-slate-100 px-1 py-0.5 text-xs dark:bg-slate-800 dark:text-slate-200">AI_Studio_Projects.zip</code> organized by account with <code className="rounded bg-slate-100 px-1 py-0.5 text-xs dark:bg-slate-800 dark:text-slate-200">PROJECT_INDEX.md</code>, <code className="rounded bg-slate-100 px-1 py-0.5 text-xs dark:bg-slate-800 dark:text-slate-200">CAPTURE_REPORT.md</code>, <code className="rounded bg-slate-100 px-1 py-0.5 text-xs dark:bg-slate-800 dark:text-slate-200">manifest.json</code>, and <code className="rounded bg-slate-100 px-1 py-0.5 text-xs dark:bg-slate-800 dark:text-slate-200">AI_HANDOFF.md</code>.
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <button
            type="button"
            onClick={handleCopyPrompt}
            disabled={plans.length === 0}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            {copiedPrompt ? (
              <>
                <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                Copied Prompt
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy AI Handoff
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownloadIndex}
            disabled={plans.length === 0}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            PROJECT_INDEX.md
          </button>

          <button
            type="button"
            onClick={handleDownloadZip}
            disabled={plans.length === 0 || exporting || loadingPlan}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
          >
            {exporting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Building ZIP ({exportProgress}%)...
              </>
            ) : (
              <>
                <Download className="h-4 w-4" aria-hidden="true" />
                {exportScope === 'selected'
                  ? 'Download selected projects'
                  : 'Download all projects (AI_Studio_Projects.zip)'}
              </>
            )}
          </button>

          {onSaveBackupToDrive && (
            <button
              type="button"
              onClick={handlePrepareDriveBackup}
              disabled={plans.length === 0 || exporting || loadingPlan}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-mandarin-300 bg-mandarin-50 px-4 py-2 text-xs font-medium text-mandarin-800 hover:bg-mandarin-100 disabled:opacity-50 whitespace-nowrap dark:border-mandarin-800 dark:bg-mandarin-950/40 dark:text-mandarin-200 dark:hover:bg-mandarin-950/70"
            >
              <HardDriveUpload className="h-4 w-4 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
              Save to Google Drive
            </button>
          )}
        </div>
      </div>

      {geminiError && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
          {geminiError}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Export Manifest ({plans.length} {plans.length === 1 ? 'version' : 'versions'})
              </h2>
              <div className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setExportScope('all')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    exportScope === 'all'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  All Accounts
                </button>
                <button
                  type="button"
                  onClick={() => setExportScope('selected')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    exportScope === 'selected'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Selected ({selectedProjectIds.size})
                </button>
              </div>
            </div>

            <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200">
              <input
                type="checkbox"
                checked={includeOlderVersions}
                onChange={(e) => setIncludeOlderVersions(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              Include older versions (default exports latest version only)
            </label>

            {draftsByKey.size > 0 && (
              <label className="mt-2 flex cursor-pointer items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs font-medium text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                <input
                  type="checkbox"
                  checked={includeDrafts}
                  onChange={(e) => setIncludeDrafts(e.target.checked)}
                  className="h-4 w-4 rounded border-amber-400 text-blue-600"
                />
                Use active local editor drafts ({draftsByKey.size}) in export
              </label>
            )}

            {exportScope === 'selected' && (
              <div className="mt-3 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                <span>Choose versions to bundle:</span>
                <button
                  type="button"
                  onClick={() =>
                    onSelectManyProjects(
                      projects.map((p) => p.id),
                      selectedProjectIds.size < projects.length,
                    )
                  }
                  className="font-medium text-blue-700 hover:underline dark:text-blue-400"
                >
                  {selectedProjectIds.size < projects.length ? 'Select all' : 'Clear all'}
                </button>
              </div>
            )}

            <ul className="mt-3 max-h-64 divide-y divide-slate-100 overflow-y-auto border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
              {plans.map((plan) => {
                const p = plan.project;
                const usingDraft = includeDrafts && p.isLatestVersion && draftsByKey.has(p.projectKey);
                return (
                  <li key={p.id} className="flex items-start gap-2.5 py-2.5">
                    {exportScope === 'selected' && (
                      <input
                        type="checkbox"
                        aria-label={`Include ${p.name} v${p.versionNumber}`}
                        checked={selectedProjectIds.has(p.id)}
                        onChange={() => onToggleSelectProject(p.id)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                        {p.name} · v{p.versionNumber}
                        {usingDraft && (
                          <span className="font-medium text-amber-700 dark:text-amber-400">
                            {' '}(includes local draft)
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                        <span>{p.accountLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate font-mono">{plan.exportFolder}/</span>
                        <span aria-hidden="true">·</span>
                        <span>{plan.includedFiles.length} files</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {p.publishedStatus === 'published-github' ? 'GitHub Synced' : 'Local only'}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          {geminiAvailable && showAiTools && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Gemini Summaries
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                Add feature summaries to <code className="font-mono">PROJECT_INDEX.md</code> from sanitized code excerpts.
              </p>
              <button
                type="button"
                disabled={plans.length === 0 || summarizingIds.size > 0}
                onClick={() => onSummarizeProjects(plans.map((p) => p.project.id))}
                className="mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-mandarin-300 bg-mandarin-50 px-4 py-2 text-xs font-medium text-mandarin-800 hover:bg-mandarin-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-mandarin-800 dark:bg-mandarin-950/40 dark:text-mandarin-200 dark:hover:bg-mandarin-950/70"
              >
                {summarizingIds.size > 0 ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Summarizing {summarizingIds.size} project(s)...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
                    Summarize {plans.length} Included {plans.length === 1 ? 'Project' : 'Projects'}
                  </>
                )}
              </button>
            </section>
          )}

          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Secret &amp; Cache Filtering
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowOmittedDetails((v) => !v)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                {showOmittedDetails ? 'Hide list' : 'Show list'}
              </button>
            </div>
            <div className="mt-2 text-xs text-slate-600 tabular-nums dark:text-slate-400">
              {totalIncludedFiles} files included ·{' '}
              <strong className="text-slate-900 dark:text-white">{totalOmittedFiles} files omitted</strong>
            </div>

            {showOmittedDetails && (
              <div className="mt-3 max-h-56 overflow-y-auto border-t border-slate-100 pt-3 dark:border-slate-800">
                {totalOmittedFiles === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No sensitive or cache files detected.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {plans.map((plan) =>
                      plan.omittedFiles.map((omitted) => (
                        <li
                          key={`${plan.project.id}-${omitted.path}`}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono font-medium text-slate-900 dark:text-slate-100">
                              {plan.exportFolder}/{omitted.path}
                            </span>
                            <span className="shrink-0 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                              {formatBytes(omitted.size)}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                            Omitted: {omitted.reason}
                          </div>
                        </li>
                      )),
                    )}
                  </ul>
                )}
              </div>
            )}
          </section>
        </div>

        <div className="lg:col-span-7">
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950/60 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Export Archive Preview
              </h2>
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-slate-800">
                {(
                  [
                    { id: 'index', label: 'PROJECT_INDEX.md' },
                    { id: 'report', label: 'CAPTURE_REPORT.md' },
                    { id: 'handoff', label: 'AI_HANDOFF.md' },
                    { id: 'manifest', label: 'manifest.json' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPreviewTab(tab.id)}
                    className={`rounded-md px-2.5 py-1 font-mono text-xs font-medium transition-colors whitespace-nowrap ${
                      previewTab === tab.id
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {plans.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                Select at least one project on the left to preview the combined archive files.
              </div>
            ) : (
              <pre className="max-h-[680px] overflow-auto whitespace-pre-wrap p-5 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                {previewTab === 'index'
                  ? indexMarkdown
                  : previewTab === 'report'
                    ? captureReportMarkdown
                    : previewTab === 'handoff'
                      ? handoffPrompt
                      : manifestJson}
              </pre>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
