import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  GitCompare,
  GitCommitHorizontal,
  History,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AccountLabel,
  AttachmentKind,
  DuplicateAnalysis,
  GitHubMapping,
  ProjectAttachment,
  ProjectComparisonResult,
  ProjectDraft,
  ProjectFileRecord,
  ProjectRecord,
} from '../types';
import { formatBytes, isValidHttpUrl } from '../lib/safety';
import { getAttachmentsForProject, getProjectFiles } from '../lib/db';
import { compareProjects } from '../lib/versions';
import { generateSingleProjectZipBlob } from '../lib/editorUtils';
import { CompareModal } from './CompareModal';
import { ReadmeGeneratorModal } from './ReadmeGeneratorModal';

interface ProjectsViewProps {
  projects: ProjectRecord[];
  accounts: AccountLabel[];
  mappings: GitHubMapping[];
  duplicateMap: Map<string, DuplicateAnalysis>;
  draftsByKey: Map<string, ProjectDraft>;
  selectedProjectIds: Set<string>;
  onToggleSelectProject: (projectId: string) => void;
  onSelectManyProjects: (projectIds: string[], selected: boolean) => void;
  onUpdateProject: (project: ProjectRecord) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onAddAttachment: (projectId: string, file: File, kind: AttachmentKind) => Promise<ProjectAttachment>;
  onDeleteAttachment: (attachmentId: string) => Promise<void>;
  onOpenEditor: (project: ProjectRecord) => void;
  onOpenPublish: (project: ProjectRecord, files: ProjectFileRecord[]) => void;
  onApplyGeneratedReadme?: (
    project: ProjectRecord,
    baseFiles: ProjectFileRecord[],
    readmeContent: string,
    readmePath: string,
  ) => Promise<void>;
  onGoToDashboard: () => void;
  onGoToExport: () => void;
  geminiAvailable: boolean;
  showGitHubTools: boolean;
  showAiTools: boolean;
  showAdvancedDetails: boolean;
  onSummarizeProjects: (projectIds: string[]) => Promise<void>;
  summarizingIds: Set<string>;
  geminiError: string | null;
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  file?: ProjectFileRecord;
  children: TreeNode[];
}

function buildFileTree(files: ProjectFileRecord[]): TreeNode[] {
  const root: TreeNode[] = [];
  const dirMap = new Map<string, TreeNode>();

  for (const file of files) {
    const parts = file.path.split('/');
    let currentChildren = root;
    let accumPath = '';

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      accumPath = accumPath ? `${accumPath}/${part}` : part;
      const isLast = i === parts.length - 1;

      if (isLast) {
        currentChildren.push({
          name: part,
          path: file.path,
          isDir: false,
          file,
          children: [],
        });
      } else {
        let dirNode = dirMap.get(accumPath);
        if (!dirNode) {
          dirNode = {
            name: part,
            path: accumPath,
            isDir: true,
            children: [],
          };
          dirMap.set(accumPath, dirNode);
          currentChildren.push(dirNode);
        }
        currentChildren = dirNode.children;
      }
    }
  }

  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const node of nodes) {
      if (node.isDir) sortNodes(node.children);
    }
  };
  sortNodes(root);
  return root;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  accounts,
  mappings,
  duplicateMap,
  draftsByKey,
  selectedProjectIds,
  onToggleSelectProject,
  onSelectManyProjects,
  onUpdateProject,
  onDeleteProject,
  onAddAttachment,
  onDeleteAttachment,
  onOpenEditor,
  onOpenPublish,
  onApplyGeneratedReadme,
  onGoToDashboard,
  onGoToExport,
  geminiAvailable,
  showGitHubTools,
  showAiTools,
  showAdvancedDetails,
  onSummarizeProjects,
  summarizingIds,
  geminiError,
}) => {
  const [search, setSearch] = useState('');
  const [accountFilter, setAccountFilter] = useState('all');
  const [frameworkFilter, setFrameworkFilter] = useState('all');
  const [duplicateFilter, setDuplicateFilter] = useState<'all' | 'any-version' | 'exact' | 'related' | 'unique'>('all');
  const [latestOnly, setLatestOnly] = useState(true);
  const [showExtraFilters, setShowExtraFilters] = useState(false);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);

  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [detailTab, setDetailTab] = useState<'overview' | 'files' | 'attachments' | 'versions'>('overview');

  const [activeFiles, setActiveFiles] = useState<ProjectFileRecord[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
  const [activeAttachments, setActiveAttachments] = useState<ProjectAttachment[]>([]);

  const [editName, setEditName] = useState('');
  const [editAccountId, setEditAccountId] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editSourceUrl, setEditSourceUrl] = useState('');
  const [editDeploymentUrl, setEditDeploymentUrl] = useState('');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const [attachmentKind, setAttachmentKind] = useState<AttachmentKind>('prompt');
  const [attachmentUrls, setAttachmentUrls] = useState<Map<string, string>>(new Map());

  const [comparison, setComparison] = useState<ProjectComparisonResult | null>(null);
  const [comparingId, setComparingId] = useState<string | null>(null);
  const [showReadmeModal, setShowReadmeModal] = useState(false);
  const [copiedHash, setCopiedHash] = useState(false);

  const searchId = useId();
  const accFilterId = useId();
  const fwFilterId = useId();
  const dupFilterId = useId();

  const accountById = useMemo(() => {
    const map = new Map<string, AccountLabel>();
    for (const acc of accounts) {
      map.set(acc.id, acc);
    }
    return map;
  }, [accounts]);

  const mappingByKey = useMemo(() => {
    const map = new Map<string, GitHubMapping>();
    for (const m of mappings) {
      map.set(m.projectKey, m);
    }
    return map;
  }, [mappings]);

  const versionsByKey = useMemo(() => {
    const map = new Map<string, ProjectRecord[]>();
    for (const p of projects) {
      const list = map.get(p.projectKey) ?? [];
      list.push(p);
      map.set(p.projectKey, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => b.versionNumber - a.versionNumber);
    }
    return map;
  }, [projects]);

  const frameworks = useMemo(() => {
    const set = new Set(projects.map((p) => p.framework));
    return Array.from(set).sort();
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (latestOnly && !p.isLatestVersion) return false;
      if (accountFilter !== 'all' && p.accountId !== accountFilter) return false;
      if (frameworkFilter !== 'all' && p.framework !== frameworkFilter) return false;

      const dup = duplicateMap.get(p.id);
      if (duplicateFilter === 'any-version' && dup?.status === 'unique') return false;
      if (duplicateFilter === 'exact' && dup?.status !== 'exact-duplicate') return false;
      if (duplicateFilter === 'related' && dup?.status !== 'related-version') return false;
      if (duplicateFilter === 'unique' && dup?.status !== 'unique') return false;

      if (!q) return true;
      const acc = accountById.get(p.accountId);
      return (
        p.name.toLowerCase().includes(q) ||
        p.accountLabel.toLowerCase().includes(q) ||
        (acc?.email ?? '').toLowerCase().includes(q) ||
        p.notes.toLowerCase().includes(q) ||
        p.sourceUrl.toLowerCase().includes(q) ||
        p.originalZipFilename.toLowerCase().includes(q) ||
        p.framework.toLowerCase().includes(q) ||
        (p.linkedRepo ?? '').toLowerCase().includes(q)
      );
    });
  }, [projects, latestOnly, search, accountFilter, frameworkFilter, duplicateFilter, duplicateMap, accountById]);

  const activeProject = useMemo(() => {
    if (projects.length === 0) return null;
    if (activeProjectId) {
      const found = projects.find((p) => p.id === activeProjectId);
      if (found) return found;
    }
    return filteredProjects[0] ?? projects[0] ?? null;
  }, [projects, filteredProjects, activeProjectId]);

  const activeVersionHistory = useMemo(() => {
    if (!activeProject) return [];
    return versionsByKey.get(activeProject.projectKey) ?? [activeProject];
  }, [activeProject, versionsByKey]);

  useEffect(() => {
    if (!activeProject) {
      setActiveFiles([]);
      setActiveAttachments([]);
      return;
    }

    setEditName(activeProject.name);
    setEditAccountId(activeProject.accountId);
    setEditNotes(activeProject.notes);
    setEditSourceUrl(activeProject.sourceUrl);
    setEditDeploymentUrl(activeProject.deploymentUrl);
    setConfirmDelete(false);
    setSaveNotice(null);

    let cancelled = false;
    setLoadingFiles(true);

    Promise.all([
      getProjectFiles(activeProject.id),
      getAttachmentsForProject(activeProject.id),
    ]).then(([files, attachments]) => {
      if (cancelled) return;
      setActiveFiles(files);
      setActiveAttachments(attachments);

      const defaultFile =
        files.find((f) => f.path === activeProject.readmePath) ??
        files.find((f) => f.path === activeProject.manifestPath) ??
        files.find((f) => !f.isBinary) ??
        files[0];
      setSelectedFilePath(defaultFile?.path ?? null);

      const topDirs = new Set<string>();
      for (const f of files) {
        const firstSlash = f.path.indexOf('/');
        if (firstSlash > 0) topDirs.add(f.path.slice(0, firstSlash));
      }
      setExpandedDirs(topDirs);
      setLoadingFiles(false);
    });

    return () => {
      cancelled = true;
    };
  }, [activeProject?.id]);

  useEffect(() => {
    const urlMap = new Map<string, string>();
    for (const att of activeAttachments) {
      if (att.mimeType.startsWith('image/')) {
        const copy = new Uint8Array(att.data.byteLength);
        copy.set(att.data);
        const blob = new Blob([copy.buffer], { type: att.mimeType });
        urlMap.set(att.id, URL.createObjectURL(blob));
      }
    }
    setAttachmentUrls(urlMap);
    return () => {
      for (const url of urlMap.values()) {
        URL.revokeObjectURL(url);
      }
    };
  }, [activeAttachments]);

  const fileTree = useMemo(() => buildFileTree(activeFiles), [activeFiles]);
  const selectedFile = useMemo(
    () => activeFiles.find((f) => f.path === selectedFilePath) ?? null,
    [activeFiles, selectedFilePath],
  );

  if (projects.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6">
        <div className="rounded-xl border border-slate-200 bg-white p-10 dark:border-slate-800 dark:bg-slate-900">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            No projects imported yet
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600 dark:text-slate-400">
            Import your exported Google AI Studio project ZIPs or link a GitHub repository to inspect files, edit code, track versions, and build your combined AI archive.
          </p>
          <button
            type="button"
            onClick={onGoToDashboard}
            className="mt-6 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            Import Project ZIPs
          </button>
        </div>
      </div>
    );
  }

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    const acc = accounts.find((a) => a.id === editAccountId);
    const updated: ProjectRecord = {
      ...activeProject,
      name: editName.trim() || activeProject.name,
      accountId: acc ? acc.id : activeProject.accountId,
      accountLabel: acc ? acc.name : activeProject.accountLabel,
      googleSub: acc ? acc.googleSub : activeProject.googleSub,
      notes: editNotes,
      sourceUrl: editSourceUrl.trim(),
      deploymentUrl: editDeploymentUrl.trim(),
    };
    await onUpdateProject(updated);
    setSaveNotice('Saved');
    setTimeout(() => setSaveNotice(null), 2000);
  };

  const handleCompare = async (otherProject: ProjectRecord) => {
    if (!activeProject) return;
    setComparingId(otherProject.id);
    try {
      const otherFiles = await getProjectFiles(otherProject.id);
      const result = compareProjects(activeProject, activeFiles, otherProject, otherFiles);
      setComparison(result);
    } finally {
      setComparingId(null);
    }
  };

  const handleAttachmentUpload = async (files: FileList | null) => {
    if (!files || !activeProject) return;
    for (const file of Array.from(files)) {
      const saved = await onAddAttachment(activeProject.id, file, attachmentKind);
      setActiveAttachments((prev) => [...prev, saved]);
    }
  };

  const handleRemoveAttachment = async (attId: string) => {
    await onDeleteAttachment(attId);
    setActiveAttachments((prev) => prev.filter((a) => a.id !== attId));
  };

  const visibleIds = filteredProjects.map((p) => p.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedProjectIds.has(id));
  const activeDup = activeProject ? duplicateMap.get(activeProject.id) : undefined;
  const activeDraft = activeProject ? draftsByKey.get(activeProject.projectKey) : undefined;
  const activeMapping = activeProject ? mappingByKey.get(activeProject.projectKey) : undefined;
  const activeAccount = activeProject ? accountById.get(activeProject.accountId) : undefined;
  const logicalCount = new Set(projects.map((p) => p.projectKey)).size;

  const handleDownloadProjectZip = async () => {
    if (!activeProject) return;
    const filesToZip =
      activeDraft && activeDraft.files.length > 0 ? activeDraft.files : activeFiles;
    const blob = await generateSingleProjectZipBlob(activeProject.name, filesToZip);
    const slug =
      activeProject.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'project';
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slug}-v${activeProject.versionNumber}${activeDraft ? '-draft' : ''}.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const renderTree = (nodes: TreeNode[], depth = 0): React.ReactNode =>
    nodes.map((node) => {
      if (node.isDir) {
        const isOpen = Boolean(expandedDirs.has(node.path));
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() =>
                setExpandedDirs((prev) => {
                  const next = new Set(prev);
                  if (next.has(node.path)) next.delete(node.path);
                  else next.add(node.path);
                  return next;
                })
              }
              style={{ paddingLeft: `${depth * 14 + 8}px` }}
              className="flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {isOpen ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              )}
              {isOpen ? (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              ) : (
                <Folder className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              )}
              <span className="truncate">{node.name}</span>
            </button>
            {isOpen && <div>{renderTree(node.children, depth + 1)}</div>}
          </div>
        );
      }

      const isSelected = selectedFilePath === node.path;
      return (
        <button
          key={node.path}
          type="button"
          onClick={() => setSelectedFilePath(node.path)}
          style={{ paddingLeft: `${depth * 14 + 26}px` }}
          className={`flex w-full items-center justify-between gap-2 rounded py-1 pr-2 text-left text-xs transition-colors ${
            isSelected
              ? 'bg-blue-50 font-medium text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
              : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="truncate">{node.name}</span>
          </span>
          <span className="shrink-0 text-[11px] text-slate-400 tabular-nums dark:text-slate-500">
            {node.file ? formatBytes(node.file.size) : ''}
          </span>
        </button>
      );
    });

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Project Library
          </h1>
          <p className="mt-0.5 text-sm text-slate-600 tabular-nums dark:text-slate-400">
            {logicalCount} {logicalCount === 1 ? 'project' : 'projects'} · {projects.length} total captured {projects.length === 1 ? 'version' : 'versions'}
            {accountFilter === 'all' && accounts.length > 1 && ' · Showing all accounts cleanly separated'}
            {selectedProjectIds.size > 0 && ` · ${selectedProjectIds.size} selected`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedProjectIds.size > 0 && (
            <>
              {geminiAvailable && showAiTools && (
                <button
                  type="button"
                  disabled={summarizingIds.size > 0}
                  onClick={() => onSummarizeProjects(Array.from(selectedProjectIds))}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-mandarin-300 bg-mandarin-50 px-3.5 py-2 text-xs font-medium text-mandarin-800 hover:bg-mandarin-100 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap dark:border-mandarin-800 dark:bg-mandarin-950/40 dark:text-mandarin-200 dark:hover:bg-mandarin-950/70"
                >
                  {summarizingIds.size > 0 ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
                  )}
                  Summarize ({selectedProjectIds.size})
                </button>
              )}
              <button
                type="button"
                onClick={onGoToExport}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export Selected ({selectedProjectIds.size})
              </button>
            </>
          )}
        </div>
      </div>

      {geminiError && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
          {geminiError}
        </div>
      )}

      {/* Search & Filters */}
      <div className="mb-5 space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <label htmlFor={searchId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Search library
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
                placeholder="Name, account, notes..."
                className="min-h-[40px] w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder:text-slate-500"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor={accFilterId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Account
            </label>
            <select
              id={accFilterId}
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              <option value="all">All accounts</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                  {acc.email ? ` (${acc.email})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end gap-2 lg:col-span-4">
            <label className="flex min-h-[40px] flex-1 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-800 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200">
              <input
                type="checkbox"
                checked={latestOnly}
                onChange={(e) => setLatestOnly(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              Latest only
            </label>
            {!showAdvancedDetails && (
              <button
                type="button"
                onClick={() => setShowExtraFilters((v) => !v)}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                {showExtraFilters ? 'Fewer filters' : 'More filters'}
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${showExtraFilters ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>
        </div>

        {(showAdvancedDetails || showExtraFilters) && (
          <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 dark:border-slate-800">
            <div>
              <label htmlFor={fwFilterId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Framework
              </label>
              <select
                id={fwFilterId}
                value={frameworkFilter}
                onChange={(e) => setFrameworkFilter(e.target.value)}
                className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="all">All frameworks</option>
                {frameworks.map((fw) => (
                  <option key={fw} value={fw}>
                    {fw}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor={dupFilterId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Similarity
              </label>
              <select
                id={dupFilterId}
                value={duplicateFilter}
                onChange={(e) => setDuplicateFilter(e.target.value as typeof duplicateFilter)}
                className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="all">All projects</option>
                <option value="any-version">Duplicates &amp; related</option>
                <option value="exact">Exact matches</option>
                <option value="related">Related trees</option>
                <option value="unique">Unique</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Main Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className={`lg:col-span-7 ${mobileDetailOpen ? 'hidden lg:block' : 'block'}`}>
          <div className="mb-2 flex items-center justify-between px-1 text-xs text-slate-600 dark:text-slate-400">
            <span className="tabular-nums">
              Showing {filteredProjects.length} {latestOnly ? 'latest projects' : 'project versions'}
            </span>
            {filteredProjects.length > 0 && (
              <button
                type="button"
                onClick={() => onSelectManyProjects(visibleIds, !allVisibleSelected)}
                className="font-medium text-blue-700 hover:underline dark:text-blue-400"
              >
                {allVisibleSelected ? 'Deselect visible' : 'Select all visible'}
              </button>
            )}
          </div>

          {filteredProjects.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              No projects match your current search or filters.
            </div>
          ) : (
            <>
              <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                      <th className="w-10 px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label="Select all visible projects"
                          checked={allVisibleSelected}
                          onChange={(e) => onSelectManyProjects(visibleIds, e.target.checked)}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600"
                        />
                      </th>
                      <th className="px-3 py-3">Project</th>
                      <th className="px-3 py-3">Account</th>
                      <th className="px-3 py-3">Version</th>
                      <th className="px-3 py-3">Framework</th>
                      <th className="px-3 py-3 text-right">Files</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredProjects.map((project) => {
                      const isActive = activeProject?.id === project.id;
                      const isChecked = selectedProjectIds.has(project.id);
                      const versionCount = (versionsByKey.get(project.projectKey) ?? []).length;
                      const hasDraft = draftsByKey.has(project.projectKey);
                      const mapping = mappingByKey.get(project.projectKey);
                      const acc = accountById.get(project.accountId);

                      return (
                        <tr
                          key={project.id}
                          onClick={() => setActiveProjectId(project.id)}
                          className={`cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-blue-50/70 dark:bg-blue-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <td className="px-3 py-3 align-top" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              aria-label={`Select ${project.name}`}
                              checked={isChecked}
                              onChange={() => onToggleSelectProject(project.id)}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                            />
                          </td>
                          <td className="px-3 py-3 align-top">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {project.name}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                              <span className="max-w-[180px] truncate">{project.originalZipFilename}</span>
                              {project.origin === 'edited' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-medium text-blue-700 dark:text-blue-400">Edited locally</span>
                                </>
                              )}
                              {hasDraft && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-medium text-amber-700 dark:text-amber-400">Local draft</span>
                                </>
                              )}
                              {mapping?.syncStatus === 'waiting-ai-studio-pull' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-medium text-amber-700 dark:text-amber-400">Waiting AI Studio pull</span>
                                </>
                              )}
                              {mapping?.syncStatus === 'conflict' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-medium text-red-700 dark:text-red-400">Conflict</span>
                                </>
                              )}
                              {(mapping?.syncStatus === 'verified' ||
                                (!mapping && project.publishedStatus === 'published-github')) && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                                    {mapping?.syncStatus === 'verified' ? 'Sync verified' : 'Published'}
                                  </span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3 align-top text-xs text-slate-700 dark:text-slate-300">
                            <div className="font-medium whitespace-nowrap">{project.accountLabel}</div>
                            {acc?.email && (
                              <div className="max-w-[160px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {acc.email}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3 align-top text-xs text-slate-700 tabular-nums whitespace-nowrap dark:text-slate-300">
                            v{project.versionNumber}
                            {versionCount > 1 && (
                              <span className="text-slate-400 dark:text-slate-500"> ({versionCount} total)</span>
                            )}
                          </td>
                          <td className="px-3 py-3 align-top text-xs text-slate-700 whitespace-nowrap dark:text-slate-300">
                            {project.framework}
                          </td>
                          <td
                            className="px-3 py-3 align-top text-right text-xs text-slate-600 tabular-nums whitespace-nowrap dark:text-slate-400"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-2">
                              <span>{project.fileCount}</span>
                              <button
                                type="button"
                                onClick={() => onOpenEditor(project)}
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                              >
                                Edit
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="space-y-3 lg:hidden">
                {filteredProjects.map((project) => {
                  const isChecked = selectedProjectIds.has(project.id);
                  const versionCount = (versionsByKey.get(project.projectKey) ?? []).length;
                  const hasDraft = draftsByKey.has(project.projectKey);
                  const acc = accountById.get(project.accountId);

                  return (
                    <article
                      key={project.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${project.name}`}
                          checked={isChecked}
                          onChange={() => onToggleSelectProject(project.id)}
                          className="mt-1 h-5 w-5 rounded border-slate-300 text-blue-600"
                        />
                        <div className="min-w-0 flex-1">
                          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                            {project.name}
                          </h2>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-600 tabular-nums dark:text-slate-400">
                            <span>
                              {project.accountLabel}
                              {acc?.email ? ` (${acc.email})` : ''}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>v{project.versionNumber} ({versionCount} saved)</span>
                            <span aria-hidden="true">·</span>
                            <span>{project.framework}</span>
                            <span aria-hidden="true">·</span>
                            <span>{project.fileCount} files</span>
                            {hasDraft && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-medium text-amber-700 dark:text-amber-400">
                                  Local draft active
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenEditor(project)}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
                        >
                          <Code2 className="h-4 w-4" aria-hidden="true" />
                          Open Editor
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveProjectId(project.id);
                            setMobileDetailOpen(true);
                          }}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          Inspect Details
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Right Details Panel */}
        {activeProject && (
          <aside
            aria-label="Project details"
            className={`lg:col-span-5 ${mobileDetailOpen ? 'block' : 'hidden lg:block'}`}
          >
            <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              {mobileDetailOpen && (
                <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800 lg:hidden">
                  <button
                    type="button"
                    onClick={() => setMobileDetailOpen(false)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-blue-700 dark:text-blue-400"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    Back to Projects
                  </button>
                </div>
              )}

              <div className="border-b border-slate-200 p-5 dark:border-slate-800">
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-bold text-slate-900 dark:text-white">
                    {activeProject.name} · v{activeProject.versionNumber}
                  </h2>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    <span>
                      {activeProject.accountLabel}
                      {activeAccount?.email ? ` (${activeAccount.email})` : ''}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{activeProject.framework}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeProject.fileCount} files</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(activeProject.totalSize)}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-600 dark:text-slate-300">
                    <span>
                      {activeProject.origin === 'edited' ? 'Edited locally' : 'Captured snapshot'}
                    </span>
                    {activeMapping && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 font-mono">
                          <GitBranch className="h-3 w-3" aria-hidden="true" />
                          {activeMapping.repo}@{activeMapping.branch}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>
                      {activeMapping?.syncStatus === 'waiting-ai-studio-pull'
                        ? 'Waiting for AI Studio pull'
                        : activeMapping?.syncStatus === 'conflict'
                          ? 'Conflict detected'
                          : activeMapping?.syncStatus === 'verified'
                            ? 'AI Studio pull verified'
                            : activeProject.publishedStatus === 'published-github' && activeProject.publishedRepoUrl
                              ? `Published (${activeProject.publishedRepoUrl})`
                              : 'Local only (not published to GitHub)'}
                    </span>
                  </div>
                </div>

                {/* Primary Project Actions */}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenEditor(activeProject)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                  >
                    <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Open in Editor
                  </button>
                  <button
                    type="button"
                    disabled={loadingFiles}
                    onClick={handleDownloadProjectZip}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    {activeDraft ? 'Download Draft ZIP' : 'Download Project ZIP'}
                  </button>
                  {showGitHubTools && (
                    <button
                      type="button"
                      disabled={loadingFiles}
                      onClick={() =>
                        onOpenPublish(
                          activeProject,
                          activeDraft && activeDraft.files.length > 0 ? activeDraft.files : activeFiles,
                        )
                      }
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                    >
                      <GitCommitHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                      Sync / Push GitHub
                    </button>
                  )}
                </div>

                {activeDraft && (
                  <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                    {activeProject.versionNumber > activeDraft.baseVersionNumber ? (
                      <>
                        <strong>Newer captured version (v{activeProject.versionNumber}) arrived</strong> while you have an autosaved local draft based on v{activeDraft.baseVersionNumber}. Both are preserved — open the Editor to inspect or save without losing your draft.
                      </>
                    ) : (
                      <>
                        <strong>Local draft active</strong> (autosaved {new Date(activeDraft.updatedAt).toLocaleString()}). Open in Editor to continue editing or save as v{activeProject.versionNumber + 1}.
                      </>
                    )}
                  </div>
                )}

                <div role="tablist" aria-label="Project detail sections" className="mt-4 flex gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                  {(
                    [
                      { id: 'overview', label: 'Overview' },
                      { id: 'files', label: `Files (${activeProject.fileCount})` },
                      { id: 'attachments', label: `Files+ (${activeAttachments.length})` },
                      { id: 'versions', label: `Versions (${activeVersionHistory.length})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      role="tab"
                      type="button"
                      aria-selected={detailTab === tab.id}
                      onClick={() => setDetailTab(tab.id)}
                      className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        detailTab === tab.id
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-5">
                {detailTab === 'overview' && (
                  <div className="space-y-6">
                    {activeProject.repairsApplied && activeProject.repairsApplied.length > 0 && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                        <span className="font-semibold text-slate-900 dark:text-white">Automatic import repairs: </span>
                        {activeProject.repairsApplied.join(' ')}
                      </div>
                    )}

                    <form onSubmit={handleSaveMetadata} className="space-y-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor="edit-proj-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Project name
                          </label>
                          <input
                            id="edit-proj-name"
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          />
                        </div>
                        <div>
                          <label htmlFor="edit-proj-account" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Account label
                          </label>
                          <select
                            id="edit-proj-account"
                            value={editAccountId}
                            onChange={(e) => setEditAccountId(e.target.value)}
                            className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                          >
                            {accounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                {acc.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label htmlFor="edit-proj-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Notes
                        </label>
                        <textarea
                          id="edit-proj-notes"
                          rows={2}
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Purpose, prompts used, or reminders..."
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor="edit-proj-source" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            AI Studio source link
                          </label>
                          <div className="mt-1 flex items-center gap-1.5">
                            <input
                              id="edit-proj-source"
                              type="url"
                              value={editSourceUrl}
                              onChange={(e) => setEditSourceUrl(e.target.value)}
                              placeholder="https://aistudio.google.com/..."
                              className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            />
                            {isValidHttpUrl(editSourceUrl) && (
                              <a
                                href={editSourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="Open source link"
                                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        </div>

                        <div>
                          <label htmlFor="edit-proj-deploy" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Deployment link
                          </label>
                          <div className="mt-1 flex items-center gap-1.5">
                            <input
                              id="edit-proj-deploy"
                              type="url"
                              value={editDeploymentUrl}
                              onChange={(e) => setEditDeploymentUrl(e.target.value)}
                              placeholder="https://..."
                              className="min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            />
                            {isValidHttpUrl(editDeploymentUrl) && (
                              <a
                                href={editDeploymentUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label="Open deployment link"
                                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-2">
                          <button
                            type="submit"
                            className="inline-flex min-h-[38px] items-center justify-center rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
                          >
                            Save Changes
                          </button>
                          {saveNotice && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              {saveNotice}
                            </span>
                          )}
                        </div>

                        {confirmDelete ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onDeleteProject(activeProject.id)}
                              className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(false)}
                              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(true)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline dark:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Delete Version
                          </button>
                        )}
                      </div>
                    </form>

                    <div className="border-t border-slate-200 pt-3 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setShowTechnicalDetails((v) => !v)}
                        className="flex w-full items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                      >
                        <span>Technical Metadata ({activeProject.originalZipFilename})</span>
                        <ChevronDown
                          className={`h-3.5 w-3.5 transition-transform ${showAdvancedDetails || showTechnicalDetails ? 'rotate-180' : ''}`}
                          aria-hidden="true"
                        />
                      </button>

                      {(showAdvancedDetails || showTechnicalDetails) && (
                        <div className="mt-2.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                          <div className="flex justify-between gap-2">
                            <span className="text-slate-500">Original source</span>
                            <span className="truncate font-mono text-slate-800 dark:text-slate-200">
                              {activeProject.originalZipFilename}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-slate-500">Imported</span>
                            <span className="tabular-nums text-slate-800 dark:text-slate-200">
                              {new Date(activeProject.importedAt).toLocaleString()}
                            </span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-slate-500">Last verified</span>
                            <span className="tabular-nums text-slate-800 dark:text-slate-200">
                              {new Date(activeProject.lastVerifiedAt).toLocaleString()}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-500">Content SHA-256</span>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(activeProject.contentHash);
                                setCopiedHash(true);
                                setTimeout(() => setCopiedHash(false), 1500);
                              }}
                              className="inline-flex items-center gap-1 font-mono text-slate-800 hover:text-blue-700 dark:text-slate-200 dark:hover:text-blue-400"
                            >
                              {activeProject.contentHash.slice(0, 14)}…
                              {copiedHash ? (
                                <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {showAiTools && (geminiAvailable || activeProject.geminiSummary) && (
                      <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            Gemini Code Summary
                          </h3>
                          {geminiAvailable && (
                            <button
                              type="button"
                              disabled={summarizingIds.has(activeProject.id)}
                              onClick={() => onSummarizeProjects([activeProject.id])}
                              className="inline-flex items-center gap-1 rounded-md border border-mandarin-300 bg-mandarin-50 px-2.5 py-1 text-xs font-medium text-mandarin-800 hover:bg-mandarin-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-mandarin-800 dark:bg-mandarin-950/40 dark:text-mandarin-200 dark:hover:bg-mandarin-950/70"
                            >
                              {summarizingIds.has(activeProject.id) ? (
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Sparkles className="h-3 w-3 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
                              )}
                              {activeProject.geminiSummary ? 'Refresh Summary' : 'Summarize'}
                            </button>
                          )}
                        </div>

                        {activeProject.geminiSummary && (
                          <div className="mt-2.5 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                            <p className="font-medium text-slate-900 dark:text-white">
                              {activeProject.geminiSummary.purpose}
                            </p>
                            {activeProject.geminiSummary.keyFeatures.length > 0 && (
                              <ul className="list-disc space-y-0.5 pl-4">
                                {activeProject.geminiSummary.keyFeatures.map((feat, i) => (
                                  <li key={i}>{feat}</li>
                                ))}
                              </ul>
                            )}
                            {activeProject.geminiSummary.citedFiles.length > 0 && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                Cited files: {activeProject.geminiSummary.citedFiles.join(', ')}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {(showAiTools || activeProject.readmePreview) && (
                      <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {activeProject.readmePath ? `README Preview (${activeProject.readmePath})` : 'README Preview'}
                          </h3>
                          {showAiTools && onApplyGeneratedReadme && (
                            <button
                              type="button"
                              disabled={loadingFiles}
                              onClick={() => setShowReadmeModal(true)}
                              className="inline-flex items-center gap-1 rounded-md border border-mandarin-300 bg-mandarin-50 px-2.5 py-1 text-xs font-medium text-mandarin-800 hover:bg-mandarin-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-mandarin-800 dark:bg-mandarin-950/40 dark:text-mandarin-200 dark:hover:bg-mandarin-950/70"
                            >
                              <Sparkles className="h-3 w-3 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
                              Generate README
                            </button>
                          )}
                        </div>
                        {activeProject.readmePreview ? (
                          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200">
                            {activeProject.readmePreview}
                          </pre>
                        ) : (
                          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                            No README file found in this archive.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {detailTab === 'files' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-950/60 dark:text-slate-400">
                      <span>Plain-text read-only viewer. Imported files are never executed.</span>
                      {activeProject.manifestPath && (
                        <button
                          type="button"
                          onClick={() => setSelectedFilePath(activeProject.manifestPath!)}
                          className="font-medium text-blue-700 hover:underline whitespace-nowrap dark:text-blue-400"
                        >
                          Jump to {activeProject.manifestPath}
                        </button>
                      )}
                    </div>

                    {loadingFiles ? (
                      <div className="flex items-center gap-2 py-6 text-xs text-slate-500 dark:text-slate-400">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        Loading file tree...
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="max-h-52 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-950">
                          {renderTree(fileTree)}
                        </div>

                        {selectedFile && (
                          <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
                            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                              <span className="truncate font-mono font-medium text-slate-800 dark:text-slate-200">
                                {selectedFile.path}
                              </span>
                              <span className="shrink-0 text-slate-500 tabular-nums dark:text-slate-400">
                                {formatBytes(selectedFile.size)}
                              </span>
                            </div>
                            {selectedFile.isBinary ? (
                              <div className="p-4 text-xs text-slate-600 dark:text-slate-400">
                                Binary asset ({formatBytes(selectedFile.size)}). SHA-256:{' '}
                                <code className="font-mono">{selectedFile.sha256.slice(0, 16)}…</code>
                              </div>
                            ) : (
                              <pre className="max-h-80 overflow-auto bg-white p-3 font-mono text-xs leading-5 text-slate-800 dark:bg-slate-950 dark:text-slate-200">
                                {selectedFile.textContent ?? ''}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {detailTab === 'attachments' && (
                  <div className="space-y-4">
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Attach separate build prompts, screenshots, or sample datasets to keep everything alongside this project version.
                    </p>

                    <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60 sm:flex-row sm:items-center">
                      <select
                        aria-label="Attachment type"
                        value={attachmentKind}
                        onChange={(e) => setAttachmentKind(e.target.value as AttachmentKind)}
                        className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      >
                        <option value="prompt">Build Prompt</option>
                        <option value="screenshot">Screenshot</option>
                        <option value="dataset">Sample Dataset</option>
                        <option value="other">Other File</option>
                      </select>

                      <input
                        ref={attachmentInputRef}
                        type="file"
                        multiple
                        className="sr-only"
                        aria-label="Upload project attachments"
                        onChange={(e) => {
                          handleAttachmentUpload(e.target.files);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => attachmentInputRef.current?.click()}
                        className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                      >
                        <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                        Attach Files
                      </button>
                    </div>

                    {activeAttachments.length === 0 ? (
                      <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                        No separate files attached yet.
                      </p>
                    ) : (
                      <ul className="space-y-3">
                        {activeAttachments.map((att) => {
                          const imgUrl = attachmentUrls.get(att.id);
                          return (
                            <li
                              key={att.id}
                              className="rounded-lg border border-slate-200 p-3 dark:border-slate-800"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-900 dark:text-white">
                                    {imgUrl ? (
                                      <ImageIcon className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                    ) : (
                                      <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                    )}
                                    <span className="truncate">{att.name}</span>
                                  </div>
                                  <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                    {att.kind} · {formatBytes(att.size)}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveAttachment(att.id)}
                                  aria-label={`Remove ${att.name}`}
                                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </div>
                              {imgUrl && (
                                <img
                                  src={imgUrl}
                                  alt={att.name}
                                  className="mt-2 max-h-48 w-full rounded border border-slate-100 bg-slate-50 object-contain dark:border-slate-800 dark:bg-slate-950"
                                />
                              )}
                              {att.textPreview && (
                                <pre className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 font-mono text-[11px] text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                                  {att.textPreview}
                                </pre>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}

                {detailTab === 'versions' && (
                  <div className="space-y-5">
                    <div>
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                        <History className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                        Version History ({activeVersionHistory.length})
                      </h3>
                      <ul className="mt-2 space-y-2">
                        {activeVersionHistory.map((ver) => {
                          const isCurrent = ver.id === activeProject.id;
                          return (
                            <li
                              key={ver.id}
                              className={`flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between ${
                                isCurrent
                                  ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30'
                                  : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900 tabular-nums dark:text-white">
                                  v{ver.versionNumber} {ver.isLatestVersion ? '(Latest)' : '(Previous)'}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                                  {new Date(ver.importedAt).toLocaleString()} · {ver.fileCount} files · {ver.contentHash.slice(0, 10)}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {!isCurrent && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => setActiveProjectId(ver.id)}
                                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                    >
                                      Inspect
                                    </button>
                                    <button
                                      type="button"
                                      disabled={comparingId === ver.id}
                                      onClick={() => handleCompare(ver)}
                                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                    >
                                      <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                                      Compare
                                    </button>
                                  </>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>

                    {activeDup && (activeDup.exactMatches.length > 0 || activeDup.relatedMatches.length > 0) && (
                      <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                        {activeDup.exactMatches.length > 0 && (
                          <div>
                            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                              Identical Content Across Accounts / Files
                            </h3>
                            <ul className="mt-2 space-y-2">
                              {activeDup.exactMatches.map((match) => (
                                <li
                                  key={match.id}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/50 p-3 dark:border-amber-900 dark:bg-amber-950/30"
                                >
                                  <div className="min-w-0">
                                    <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                                      {match.name} · v{match.versionNumber}
                                    </div>
                                    <div className="text-[11px] text-slate-600 dark:text-slate-400">
                                      {match.accountLabel}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={comparingId === match.id}
                                    onClick={() => handleCompare(match)}
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                  >
                                    Compare
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {activeDup.relatedMatches.length > 0 && (
                          <div>
                            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                              Related Projects
                            </h3>
                            <ul className="mt-2 space-y-2">
                              {activeDup.relatedMatches.map(({ project: match, reason }) => (
                                <li
                                  key={match.id}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
                                >
                                  <div className="min-w-0">
                                    <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                                      {match.name} · v{match.versionNumber}
                                    </div>
                                    <div className="text-[11px] text-slate-600 dark:text-slate-400">
                                      {match.accountLabel} · {reason}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={comparingId === match.id}
                                    onClick={() => handleCompare(match)}
                                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                                  >
                                    Compare
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </aside>
        )}
      </div>

      {comparison && (
        <CompareModal
          comparison={comparison}
          onClose={() => setComparison(null)}
          onDeleteProject={onDeleteProject}
        />
      )}

      {showReadmeModal && activeProject && onApplyGeneratedReadme && (
        <ReadmeGeneratorModal
          project={activeProject}
          files={
            draftsByKey.get(activeProject.projectKey)?.files ?? activeFiles
          }
          geminiAvailable={geminiAvailable}
          onClose={() => setShowReadmeModal(false)}
          onApplyReadme={async (readmeContent, readmePath) => {
            await onApplyGeneratedReadme(activeProject, activeFiles, readmeContent, readmePath);
            setSaveNotice(`Saved ${readmePath} to draft`);
            setTimeout(() => setSaveNotice(null), 2500);
          }}
        />
      )}
    </div>
  );
};
