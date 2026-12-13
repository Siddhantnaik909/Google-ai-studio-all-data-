import React, { useEffect, useMemo, useState } from 'react';
import { Check, FileText, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';
import { DiffLine, ProjectFileRecord, ProjectRecord } from '../types';
import { computeSimpleLineDiff } from '../lib/editorUtils';

interface ReadmeGeneratorModalProps {
  project: ProjectRecord;
  files: ProjectFileRecord[];
  geminiAvailable: boolean;
  onClose: () => void;
  onApplyReadme: (readmeContent: string, readmePath: string) => Promise<void>;
}

export const ReadmeGeneratorModal: React.FC<ReadmeGeneratorModalProps> = ({
  project,
  files,
  geminiAvailable,
  onClose,
  onApplyReadme,
}) => {
  const existingReadmeFile = useMemo(
    () =>
      files.find((f) => f.path.toLowerCase() === 'readme.md') ??
      files.find((f) => f.path === project.readmePath) ??
      null,
    [files, project.readmePath],
  );

  const targetPath = existingReadmeFile?.path ?? 'README.md';
  const originalReadmeText = existingReadmeFile?.textContent ?? '';

  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [mode, setMode] = useState<'gemini' | 'template' | null>(null);
  const [generatedContent, setGeneratedContent] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'diff' | 'preview'>('diff');

  const runGeneration = async () => {
    setLoading(true);
    setError(null);
    try {
      const manifestFile =
        files.find((f) => f.path === project.manifestPath) ??
        files.find((f) => f.path.toLowerCase().endsWith('package.json'));

      const sourceExcerpts = files
        .filter((f) => !f.isBinary && f.path !== targetPath && f.path !== manifestFile?.path)
        .slice(0, 6)
        .map((f) => ({
          path: f.path,
          content: (f.textContent ?? '').slice(0, 3500),
        }));

      const resp = await fetch('/api/gemini/generate-readme', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName: project.name,
          accountLabel: project.accountLabel,
          framework: project.framework,
          manifestExcerpt: manifestFile?.textContent ?? project.manifestPreview,
          existingReadme: originalReadmeText || undefined,
          filePaths: files.map((f) => f.path),
          sourceExcerpts,
        }),
      });

      const data = (await resp.json()) as {
        readmeContent?: string;
        summary?: string;
        mode?: 'gemini' | 'template';
        error?: string;
      };

      if (!resp.ok || typeof data.readmeContent !== 'string') {
        throw new Error(data.error || 'Failed to generate README.');
      }

      setGeneratedContent(data.readmeContent);
      setSummary(data.summary ?? 'Generated README.md');
      setMode(data.mode ?? (geminiAvailable ? 'gemini' : 'template'));
      setViewMode(originalReadmeText ? 'diff' : 'preview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not generate README.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runGeneration();
  }, []);

  const diffLines: DiffLine[] = useMemo(() => {
    if (generatedContent === null) return [];
    return computeSimpleLineDiff(originalReadmeText, generatedContent);
  }, [originalReadmeText, generatedContent]);

  const handleConfirmApply = async () => {
    if (generatedContent === null) return;
    setApplying(true);
    try {
      await onApplyReadme(generatedContent, targetPath);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply generated README.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="readme-gen-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2 id="readme-gen-title" className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
              <Sparkles className="h-4 w-4 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
              Generate README — {project.name}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Synthesizes grounded Markdown for <code className="font-mono">{targetPath}</code> with a diff review before updating your draft.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close README generator"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-14 text-xs text-slate-600 dark:text-slate-300">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" aria-hidden="true" />
              <span>
                Analyzing {files.length} files &amp; manifest to draft {targetPath}...
              </span>
            </div>
          ) : (
            <>
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">
                  {error}
                </div>
              )}

              {generatedContent !== null && (
                <>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {mode === 'gemini' ? 'Gemini AI synthesis' : 'Structured local synthesis'}:{' '}
                      </span>
                      {summary}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                        <button
                          type="button"
                          onClick={() => setViewMode('diff')}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                            viewMode === 'diff'
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          Diff vs Current
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode('preview')}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                            viewMode === 'preview'
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          Raw Markdown
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={runGeneration}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        Regenerate
                      </button>
                    </div>
                  </div>

                  {viewMode === 'diff' ? (
                    <pre className="max-h-[420px] overflow-auto rounded-lg border border-slate-200 bg-white p-3 font-mono text-xs leading-5 dark:border-slate-800 dark:bg-slate-950">
                      {diffLines.map((ln, idx) => (
                        <div
                          key={idx}
                          className={
                            ln.type === 'add'
                              ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200'
                              : ln.type === 'remove'
                                ? 'bg-red-50 text-red-900 dark:bg-red-950/60 dark:text-red-200'
                                : 'text-slate-600 dark:text-slate-400'
                          }
                        >
                          <span className="inline-block w-5 select-none text-slate-400 dark:text-slate-500">
                            {ln.type === 'add' ? '+' : ln.type === 'remove' ? '-' : ' '}
                          </span>
                          {ln.text}
                        </div>
                      ))}
                    </pre>
                  ) : (
                    <textarea
                      value={generatedContent}
                      onChange={(e) => setGeneratedContent(e.target.value)}
                      aria-label="Edit generated README markdown"
                      className="h-[420px] w-full rounded-lg border border-slate-300 bg-white p-4 font-mono text-xs leading-6 text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  )}
                </>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            Writes only to your local/cloud editor draft — captured versions remain preserved.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Discard
            </button>
            <button
              type="button"
              disabled={loading || applying || generatedContent === null}
              onClick={handleConfirmApply}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {applying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Apply to Draft ({targetPath})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
