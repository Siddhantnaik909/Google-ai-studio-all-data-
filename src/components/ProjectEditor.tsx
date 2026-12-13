import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  GitCompare,
  History,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Replace,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DiffLine, ProjectDraft, ProjectFileRecord, ProjectRecord } from '../types';
import { formatBytes, sanitizeArchivePath } from '../lib/safety';
import {
  computeSimpleLineDiff,
  createBinaryOrTextFileRecordFromBrowserFile,
  createTextFileRecord,
  generateSingleProjectZipBlob,
  tokenizeCodeLine,
} from '../lib/editorUtils';
import { deleteDraft, getDraft, getProjectFiles, saveDraft } from '../lib/db';
import { ReadmeGeneratorModal } from './ReadmeGeneratorModal';

interface ProjectEditorProps {
  project: ProjectRecord;
  allVersions: ProjectRecord[];
  initialCapturedFiles: ProjectFileRecord[];
  geminiAvailable: boolean;
  showGitHubTools: boolean;
  showAiTools: boolean;
  autosaveDelayMs?: number;
  editorTabSize?: 2 | 4;
  onClose: () => void;
  onSaveNewVersion: (draftFiles: ProjectFileRecord[]) => Promise<ProjectRecord>;
  onOpenPublishModal: (files: ProjectFileRecord[]) => void;
  onDraftStatusChange?: (hasDraft: boolean) => void;
  onDraftSaved?: (draft: ProjectDraft) => void;
  onDraftDeleted?: (projectKey: string) => void;
}

interface EditorTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  file?: ProjectFileRecord;
  children: EditorTreeNode[];
}

function buildEditorTree(
  files: ProjectFileRecord[],
  virtualFolders: string[],
  searchFilter: string,
): EditorTreeNode[] {
  const root: EditorTreeNode[] = [];
  const dirMap = new Map<string, EditorTreeNode>();
  const q = searchFilter.trim().toLowerCase();

  const ensureDir = (dirPath: string): EditorTreeNode[] => {
    const parts = dirPath.split('/').filter(Boolean);
    let current = root;
    let accum = '';
    for (const part of parts) {
      accum = accum ? `${accum}/${part}` : part;
      let node = dirMap.get(accum);
      if (!node) {
        node = { name: part, path: accum, isDir: true, children: [] };
        dirMap.set(accum, node);
        current.push(node);
      }
      current = node.children;
    }
    return current;
  };

  if (!q) {
    for (const folder of virtualFolders) {
      ensureDir(folder);
    }
  }

  for (const file of files) {
    if (q && !file.path.toLowerCase().includes(q)) continue;
    const slash = file.path.lastIndexOf('/');
    const parentChildren = slash > 0 ? ensureDir(file.path.slice(0, slash)) : root;
    const name = slash > 0 ? file.path.slice(slash + 1) : file.path;
    parentChildren.push({ name, path: file.path, isDir: false, file, children: [] });
  }

  const sortNodes = (nodes: EditorTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const n of nodes) {
      if (n.isDir) sortNodes(n.children);
    }
  };
  sortNodes(root);
  return root;
}

export const ProjectEditor: React.FC<ProjectEditorProps> = ({
  project,
  allVersions,
  initialCapturedFiles,
  geminiAvailable,
  showGitHubTools,
  showAiTools,
  autosaveDelayMs = 350,
  editorTabSize = 2,
  onClose,
  onSaveNewVersion,
  onOpenPublishModal,
  onDraftStatusChange,
  onDraftSaved,
  onDraftDeleted,
}) => {
  const [files, setFiles] = useState<ProjectFileRecord[]>(initialCapturedFiles);
  const [virtualFolders, setVirtualFolders] = useState<string[]>([]);
  const [undoStack, setUndoStack] = useState<Array<{ files: ProjectFileRecord[]; folders: string[] }>>([]);
  const [draftStatusText, setDraftStatusText] = useState<string>('Loaded captured files');
  const [hasUnsavedDraft, setHasUnsavedDraft] = useState(false);
  const [savingVersion, setSavingVersion] = useState(false);

  const [fileSearch, setFileSearch] = useState('');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => {
    const s = new Set<string>();
    for (const f of initialCapturedFiles) {
      const idx = f.path.indexOf('/');
      if (idx > 0) s.add(f.path.slice(0, idx));
    }
    return s;
  });

  const [openTabs, setOpenTabs] = useState<string[]>(() => {
    const first =
      initialCapturedFiles.find((f) => f.path === project.readmePath) ??
      initialCapturedFiles.find((f) => !f.isBinary) ??
      initialCapturedFiles[0];
    return first ? [first.path] : [];
  });
  const [activeTabPath, setActiveTabPath] = useState<string | null>(() => openTabs[0] ?? null);
  const [editorMode, setEditorMode] = useState<'code' | 'diff' | 'restore'>('code');

  const [showFindReplace, setShowFindReplace] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findCursor, setFindCursor] = useState(0);

  const [inlineAction, setInlineAction] = useState<
    | { type: 'new-file'; value: string }
    | { type: 'new-folder'; value: string }
    | { type: 'rename'; oldPath: string; isDir: boolean; value: string }
    | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const [showAiModal, setShowAiModal] = useState(false);
  const [showReadmeModal, setShowReadmeModal] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiProposal, setAiProposal] = useState<{
    filePath: string;
    originalText: string;
    updatedContent: string;
    summary: string;
    diffLines: DiffLine[];
  } | null>(null);

  const [restoreVersionId, setRestoreVersionId] = useState<string>(() => {
    const older = allVersions.find((v) => v.id !== project.id);
    return older?.id ?? project.id;
  });
  const [restoreVersionFiles, setRestoreVersionFiles] = useState<ProjectFileRecord[]>([]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightPreRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const replaceBinaryInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    getDraft(project.projectKey).then((existingDraft) => {
      if (cancelled || !existingDraft) return;
      setFiles(existingDraft.files);
      setVirtualFolders(existingDraft.virtualFolders ?? []);
      setHasUnsavedDraft(true);
      onDraftStatusChange?.(true);
      setDraftStatusText(
        `Draft restored (${new Date(existingDraft.updatedAt).toLocaleTimeString()})`,
      );
      if (existingDraft.files.length > 0) {
        setOpenTabs((prev) => {
          const valid = prev.filter((p) => existingDraft.files.some((f) => f.path === p));
          return valid.length > 0 ? valid : [existingDraft.files[0].path];
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [project.projectKey, onDraftStatusChange]);

  const isFirstMount = useRef(true);
  useEffect(() => {
    if (isFirstMount.current) {
      isFirstMount.current = false;
      return;
    }
    if (!hasUnsavedDraft) return;
    setDraftStatusText('Saving draft...');
    const timer = window.setTimeout(async () => {
      const draft: ProjectDraft = {
        projectKey: project.projectKey,
        baseProjectId: project.id,
        baseVersionNumber: project.versionNumber,
        baseContentHash: project.contentHash,
        files,
        virtualFolders,
        updatedAt: new Date().toISOString(),
      };
      await saveDraft(draft);
      setDraftStatusText(`Draft autosaved at ${new Date().toLocaleTimeString()}`);
      onDraftStatusChange?.(true);
      onDraftSaved?.(draft);
    }, autosaveDelayMs);

    return () => window.clearTimeout(timer);
  }, [
    files,
    virtualFolders,
    hasUnsavedDraft,
    project,
    autosaveDelayMs,
    onDraftStatusChange,
    onDraftSaved,
  ]);

  useEffect(() => {
    if (editorMode !== 'restore') return;
    let cancelled = false;
    getProjectFiles(restoreVersionId).then((loaded) => {
      if (!cancelled) setRestoreVersionFiles(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [editorMode, restoreVersionId]);

  const capturedMap = useMemo(
    () => new Map(initialCapturedFiles.map((f) => [f.path, f])),
    [initialCapturedFiles],
  );

  const activeFile = useMemo(
    () => files.find((f) => f.path === activeTabPath) ?? null,
    [files, activeTabPath],
  );

  const [binaryPreviewUrl, setBinaryPreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!activeFile || !activeFile.isBinary) {
      setBinaryPreviewUrl(null);
      return;
    }
    const ext = activeFile.path.split('.').pop()?.toLowerCase() ?? '';
    const mimeByExt: Record<string, string> = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      ico: 'image/x-icon',
      bmp: 'image/bmp',
      avif: 'image/avif',
      svg: 'image/svg+xml',
    };
    const mime = mimeByExt[ext];
    if (!mime) {
      setBinaryPreviewUrl(null);
      return;
    }
    const copy = new Uint8Array(activeFile.contentBytes.byteLength);
    copy.set(activeFile.contentBytes);
    const url = URL.createObjectURL(new Blob([copy.buffer], { type: mime }));
    setBinaryPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [activeFile]);

  const pushUndo = useCallback(() => {
    setUndoStack((prev) => [...prev.slice(-24), { files, folders: virtualFolders }]);
  }, [files, virtualFolders]);

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setFiles(prev.files);
    setVirtualFolders(prev.folders);
    setHasUnsavedDraft(true);
  };

  const openFileTab = (path: string) => {
    setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
    setActiveTabPath(path);
    setEditorMode('code');
  };

  const closeFileTab = (path: string) => {
    setOpenTabs((prev) => {
      const next = prev.filter((p) => p !== path);
      if (activeTabPath === path) {
        setActiveTabPath(next[next.length - 1] ?? null);
      }
      return next;
    });
  };

  const handleTextChange = async (newText: string) => {
    if (!activeFile) return;
    const updated = await createTextFileRecord(activeFile.path, newText);
    setFiles((prev) => prev.map((f) => (f.path === activeFile.path ? updated : f)));
    setHasUnsavedDraft(true);
  };

  const handleEditorKeyDown = async (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab' || !activeFile || activeFile.isBinary) return;
    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const spaces = ' '.repeat(editorTabSize);
    const currentText = activeFile.textContent ?? '';
    const nextText = currentText.slice(0, start) + spaces + currentText.slice(end);
    pushUndo();
    await handleTextChange(nextText);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.selectionStart = start + spaces.length;
        textareaRef.current.selectionEnd = start + spaces.length;
      }
    });
  };

  const handleApplyFindNext = () => {
    if (!activeFile?.textContent || !findQuery) return;
    const text = activeFile.textContent;
    let idx = text.indexOf(findQuery, findCursor);
    if (idx === -1) idx = text.indexOf(findQuery, 0);
    if (idx >= 0 && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(idx, idx + findQuery.length);
      setFindCursor(idx + findQuery.length);
    }
  };

  const handleReplaceOne = async () => {
    if (!activeFile?.textContent || !findQuery) return;
    const text = activeFile.textContent;
    const selStart = textareaRef.current?.selectionStart ?? 0;
    const selEnd = textareaRef.current?.selectionEnd ?? 0;
    const selected = text.slice(selStart, selEnd);

    pushUndo();
    if (selected === findQuery) {
      const next = text.slice(0, selStart) + replaceQuery + text.slice(selEnd);
      await handleTextChange(next);
    } else {
      const idx = text.indexOf(findQuery);
      if (idx >= 0) {
        const next = text.slice(0, idx) + replaceQuery + text.slice(idx + findQuery.length);
        await handleTextChange(next);
      }
    }
  };

  const handleReplaceAll = async () => {
    if (!activeFile?.textContent || !findQuery) return;
    pushUndo();
    const next = activeFile.textContent.split(findQuery).join(replaceQuery);
    await handleTextChange(next);
  };

  const handleCreateFileOrFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inlineAction) return;
    setActionError(null);
    const check = sanitizeArchivePath(inlineAction.value);
    if (!check.ok) {
      setActionError(check.reason);
      return;
    }

    if (inlineAction.type === 'new-file') {
      if (files.some((f) => f.path === check.path)) {
        setActionError(`File "${check.path}" already exists.`);
        return;
      }
      pushUndo();
      const created = await createTextFileRecord(check.path, '');
      setFiles((prev) => [...prev, created].sort((a, b) => a.path.localeCompare(b.path)));
      setHasUnsavedDraft(true);
      const slash = check.path.lastIndexOf('/');
      if (slash > 0) {
        setExpandedDirs((prev) => new Set(prev).add(check.path.slice(0, slash)));
      }
      openFileTab(check.path);
      setInlineAction(null);
    } else if (inlineAction.type === 'new-folder') {
      pushUndo();
      setVirtualFolders((prev) => (prev.includes(check.path) ? prev : [...prev, check.path]));
      setExpandedDirs((prev) => new Set(prev).add(check.path));
      setHasUnsavedDraft(true);
      setInlineAction(null);
    } else if (inlineAction.type === 'rename') {
      const oldPath = inlineAction.oldPath;
      const newPath = check.path;
      if (oldPath === newPath) {
        setInlineAction(null);
        return;
      }

      pushUndo();
      if (inlineAction.isDir) {
        const oldPrefix = `${oldPath}/`;
        const newPrefix = `${newPath}/`;
        setFiles((prev) =>
          prev
            .map((f) => (f.path.startsWith(oldPrefix) ? { ...f, path: newPrefix + f.path.slice(oldPrefix.length) } : f))
            .sort((a, b) => a.path.localeCompare(b.path)),
        );
        setVirtualFolders((prev) =>
          prev.map((vf) =>
            vf === oldPath ? newPath : vf.startsWith(oldPrefix) ? newPrefix + vf.slice(oldPrefix.length) : vf,
          ),
        );
        setOpenTabs((prev) =>
          prev.map((t) => (t.startsWith(oldPrefix) ? newPrefix + t.slice(oldPrefix.length) : t)),
        );
        if (activeTabPath?.startsWith(oldPrefix)) {
          setActiveTabPath(newPrefix + activeTabPath.slice(oldPrefix.length));
        }
        setExpandedDirs((prev) => new Set(prev).add(newPath));
      } else {
        if (files.some((f) => f.path === newPath)) {
          setActionError(`Target file "${newPath}" already exists.`);
          return;
        }
        setFiles((prev) =>
          prev
            .map((f) => (f.path === oldPath ? { ...f, path: newPath } : f))
            .sort((a, b) => a.path.localeCompare(b.path)),
        );
        setOpenTabs((prev) => prev.map((t) => (t === oldPath ? newPath : t)));
        if (activeTabPath === oldPath) setActiveTabPath(newPath);
      }
      setHasUnsavedDraft(true);
      setInlineAction(null);
    }
  };

  const handleDeleteNode = (targetPath: string, isDir: boolean) => {
    pushUndo();
    if (isDir) {
      const prefix = `${targetPath}/`;
      setFiles((prev) => prev.filter((f) => !f.path.startsWith(prefix)));
      setVirtualFolders((prev) => prev.filter((vf) => vf !== targetPath && !vf.startsWith(prefix)));
      setOpenTabs((prev) => prev.filter((t) => !t.startsWith(prefix)));
      if (activeTabPath?.startsWith(prefix)) setActiveTabPath(null);
    } else {
      setFiles((prev) => prev.filter((f) => f.path !== targetPath));
      closeFileTab(targetPath);
    }
    setHasUnsavedDraft(true);
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    pushUndo();
    const added: ProjectFileRecord[] = [];
    for (const f of Array.from(fileList)) {
      const folderPrefix =
        activeTabPath && activeTabPath.includes('/')
          ? `${activeTabPath.slice(0, activeTabPath.lastIndexOf('/'))}/`
          : '';
      const rec = await createBinaryOrTextFileRecordFromBrowserFile(`${folderPrefix}${f.name}`, f);
      added.push(rec);
    }
    setFiles((prev) => {
      const map = new Map(prev.map((p) => [p.path, p]));
      for (const a of added) map.set(a.path, a);
      return Array.from(map.values()).sort((a, b) => a.path.localeCompare(b.path));
    });
    setHasUnsavedDraft(true);
    if (added[0]) openFileTab(added[0].path);
  };

  const handleReplaceBinary = async (fileList: FileList | null) => {
    if (!fileList || !fileList[0] || !activeFile) return;
    pushUndo();
    const replaced = await createBinaryOrTextFileRecordFromBrowserFile(activeFile.path, fileList[0]);
    setFiles((prev) => prev.map((f) => (f.path === activeFile.path ? replaced : f)));
    setHasUnsavedDraft(true);
  };

  const handleDownloadSingleFile = (file: ProjectFileRecord) => {
    const copy = new Uint8Array(file.contentBytes.byteLength);
    copy.set(file.contentBytes);
    const url = URL.createObjectURL(new Blob([copy.buffer]));
    const a = document.createElement('a');
    a.href = url;
    a.download = file.path.split('/').pop() || 'file';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadEditedProjectZip = async () => {
    const blob = await generateSingleProjectZipBlob(project.name, files);
    const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}-edited.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSaveAsNewVersion = async () => {
    setSavingVersion(true);
    try {
      await onSaveNewVersion(files);
      await deleteDraft(project.projectKey);
      onDraftDeleted?.(project.projectKey);
      setHasUnsavedDraft(false);
      onDraftStatusChange?.(false);
      setDraftStatusText('Saved as new local version');
    } finally {
      setSavingVersion(false);
    }
  };

  const handleDiscardDraft = async () => {
    await deleteDraft(project.projectKey);
    onDraftDeleted?.(project.projectKey);
    setFiles(initialCapturedFiles);
    setVirtualFolders([]);
    setUndoStack([]);
    setHasUnsavedDraft(false);
    onDraftStatusChange?.(false);
    setConfirmDiscard(false);
    setDraftStatusText('Reverted to captured version');
  };

  const handleRevertActiveFile = () => {
    if (!activeFile) return;
    const orig = capturedMap.get(activeFile.path);
    if (!orig) return;
    pushUndo();
    setFiles((prev) => prev.map((f) => (f.path === activeFile.path ? orig : f)));
    setHasUnsavedDraft(true);
  };

  const handleRequestAiEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFile || activeFile.isBinary || !aiInstruction.trim()) return;
    setAiLoading(true);
    setAiError(null);

    try {
      const resp = await fetch('/api/gemini/edit-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: activeFile.path,
          content: activeFile.textContent ?? '',
          instruction: aiInstruction.trim(),
        }),
      });
      const data = (await resp.json()) as {
        updatedContent?: string;
        summary?: string;
        error?: string;
      };
      if (!resp.ok || typeof data.updatedContent !== 'string') {
        throw new Error(data.error || 'Failed to generate AI edit.');
      }

      const originalText = activeFile.textContent ?? '';
      setAiProposal({
        filePath: activeFile.path,
        originalText,
        updatedContent: data.updatedContent,
        summary: data.summary || 'Proposed edit',
        diffLines: computeSimpleLineDiff(originalText, data.updatedContent),
      });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI edit failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleAcceptAiProposal = async () => {
    if (!aiProposal) return;
    pushUndo();
    const updated = await createTextFileRecord(aiProposal.filePath, aiProposal.updatedContent);
    setFiles((prev) => prev.map((f) => (f.path === aiProposal.filePath ? updated : f)));
    setHasUnsavedDraft(true);
    setAiProposal(null);
    setShowAiModal(false);
    setAiInstruction('');
  };

  const draftChanges = useMemo(() => {
    const currentMap = new Map(files.map((f) => [f.path, f]));
    const allPaths = Array.from(new Set([...capturedMap.keys(), ...currentMap.keys()])).sort();
    const changes: Array<{
      path: string;
      status: 'added' | 'removed' | 'modified';
      diffLines?: DiffLine[];
      isBinary: boolean;
    }> = [];

    for (const p of allPaths) {
      const a = capturedMap.get(p);
      const b = currentMap.get(p);
      if (!a && b) {
        changes.push({
          path: p,
          status: 'added',
          isBinary: b.isBinary,
          diffLines: b.textContent?.split(/\r?\n/).slice(0, 80).map((text) => ({ type: 'add', text })),
        });
      } else if (a && !b) {
        changes.push({ path: p, status: 'removed', isBinary: a.isBinary });
      } else if (a && b && a.sha256 !== b.sha256) {
        changes.push({
          path: p,
          status: 'modified',
          isBinary: a.isBinary || b.isBinary,
          diffLines:
            !a.isBinary && !b.isBinary
              ? computeSimpleLineDiff(a.textContent ?? '', b.textContent ?? '')
              : undefined,
        });
      }
    }
    return changes;
  }, [files, capturedMap]);

  const treeNodes = useMemo(
    () => buildEditorTree(files, virtualFolders, fileSearch),
    [files, virtualFolders, fileSearch],
  );

  const findMatchesCount = useMemo(() => {
    if (!findQuery || !activeFile?.textContent) return 0;
    return activeFile.textContent.split(findQuery).length - 1;
  }, [findQuery, activeFile?.textContent]);

  const lines = useMemo(
    () => (activeFile && !activeFile.isBinary ? (activeFile.textContent ?? '').split(/\r?\n/) : []),
    [activeFile],
  );

  const renderTree = (nodes: EditorTreeNode[], depth = 0): React.ReactNode =>
    nodes.map((node) => {
      if (node.isDir) {
        const isOpen = Boolean(fileSearch.trim()) || expandedDirs.has(node.path);
        return (
          <div key={`dir-${node.path}`}>
            <div
              style={{ paddingLeft: `${depth * 12 + 6}px` }}
              className="group flex items-center justify-between gap-1 rounded py-1 pr-1 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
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
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium text-slate-700 dark:text-slate-300"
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
              <div className="hidden items-center gap-0.5 group-hover:flex">
                <button
                  type="button"
                  title="Rename folder"
                  aria-label={`Rename folder ${node.path}`}
                  onClick={() =>
                    setInlineAction({ type: 'rename', oldPath: node.path, isDir: true, value: node.path })
                  }
                  className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-700 dark:hover:text-white"
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  title="Delete folder"
                  aria-label={`Delete folder ${node.path}`}
                  onClick={() => handleDeleteNode(node.path, true)}
                  className="rounded p-1 text-slate-400 hover:bg-red-100 hover:text-red-700 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            </div>
            {isOpen && <div>{renderTree(node.children, depth + 1)}</div>}
          </div>
        );
      }

      const isActive = activeTabPath === node.path && editorMode === 'code';
      const capturedVer = capturedMap.get(node.path);
      const isModified = !capturedVer || (node.file && capturedVer.sha256 !== node.file.sha256);

      return (
        <div
          key={`file-${node.path}`}
          style={{ paddingLeft: `${depth * 12 + 22}px` }}
          className={`group flex items-center justify-between gap-1 rounded py-1 pr-1 ${
            isActive
              ? 'bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-200'
              : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <button
            type="button"
            onClick={() => openFileTab(node.path)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs"
          >
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            <span className="truncate">{node.name}</span>
            {isModified && (
              <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400" title="Modified in draft">
                M
              </span>
            )}
          </button>
          <div className="hidden items-center gap-0.5 group-hover:flex">
            <button
              type="button"
              title="Rename / Move file"
              aria-label={`Rename or move ${node.path}`}
              onClick={() =>
                setInlineAction({ type: 'rename', oldPath: node.path, isDir: false, value: node.path })
              }
              className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-700 dark:hover:text-white"
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              title="Delete file"
              aria-label={`Delete ${node.path}`}
              onClick={() => handleDeleteNode(node.path, false)}
              className="rounded p-1 text-slate-400 hover:bg-red-100 hover:text-red-700 dark:hover:bg-red-950/60 dark:hover:text-red-400"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      );
    });

  return (
    <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8">
      {/* Top Editor Header */}
      <div className="mb-4 flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Library
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold text-slate-900 dark:text-white">
              {project.name} · v{project.versionNumber} Editor
            </h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
              <span>{project.accountLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{draftStatusText}</span>
              <span aria-hidden="true">·</span>
              <span>
                {project.publishedStatus === 'published-github'
                  ? `Synced (${project.publishedRepoUrl})`
                  : 'Local draft/snapshot (not yet pushed to GitHub)'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {undoStack.length > 0 && (
            <button
              type="button"
              onClick={handleUndo}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Undo ({undoStack.length})
            </button>
          )}

          {hasUnsavedDraft && (
            confirmDiscard ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleDiscardDraft}
                  className="min-h-[38px] rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white"
                >
                  Confirm Discard
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDiscard(false)}
                  className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDiscard(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-slate-700 dark:bg-slate-800 dark:text-red-400 dark:hover:bg-red-950/40"
              >
                Discard Draft
              </button>
            )
          )}

          <button
            type="button"
            onClick={handleDownloadEditedProjectZip}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download edited project ZIP
          </button>

          {showAiTools && (
            <button
              type="button"
              onClick={() => setShowReadmeModal(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-mandarin-300 bg-mandarin-50 px-3.5 py-1.5 text-xs font-medium text-mandarin-800 hover:bg-mandarin-100 whitespace-nowrap dark:border-mandarin-800 dark:bg-mandarin-950/40 dark:text-mandarin-200 dark:hover:bg-mandarin-950/70"
            >
              <FileText className="h-3.5 w-3.5 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
              Generate README
            </button>
          )}

          {showGitHubTools && (
            <button
              type="button"
              onClick={() => onOpenPublishModal(files)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              Sync / Push GitHub
            </button>
          )}

          <button
            type="button"
            disabled={!hasUnsavedDraft || savingVersion}
            onClick={handleSaveAsNewVersion}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
          >
            {savingVersion ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Save as New Version
          </button>
        </div>
      </div>

      {/* Main Editor Workspace */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <aside className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:col-span-3">
          <div className="space-y-2.5 border-b border-slate-200 p-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Files ({files.length})
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title="New file"
                  aria-label="New file"
                  onClick={() => {
                    setActionError(null);
                    setInlineAction({ type: 'new-file', value: '' });
                  }}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <FilePlus2 className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  title="New folder"
                  aria-label="New folder"
                  onClick={() => {
                    setActionError(null);
                    setInlineAction({ type: 'new-folder', value: '' });
                  }}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <FolderPlus className="h-4 w-4" aria-hidden="true" />
                </button>
                <input
                  ref={uploadInputRef}
                  type="file"
                  multiple
                  className="sr-only"
                  aria-label="Upload files into project"
                  onChange={(e) => {
                    handleUploadFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  title="Upload files"
                  aria-label="Upload files"
                  onClick={() => uploadInputRef.current?.click()}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={fileSearch}
                onChange={(e) => setFileSearch(e.target.value)}
                aria-label="Search project files"
                placeholder="Filter files..."
                className="min-h-[34px] w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            {inlineAction && (
              <form
                onSubmit={handleCreateFileOrFolder}
                className="space-y-1.5 rounded-lg border border-blue-200 bg-blue-50/50 p-2 dark:border-blue-900 dark:bg-blue-950/40"
              >
                <label className="block text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                  {inlineAction.type === 'new-file'
                    ? 'New file path (e.g. src/helper.ts or Dockerfile)'
                    : inlineAction.type === 'new-folder'
                      ? 'New folder path (e.g. src/utils)'
                      : `Rename / Move ${inlineAction.isDir ? 'folder' : 'file'}`}
                </label>
                <input
                  type="text"
                  autoFocus
                  value={inlineAction.value}
                  onChange={(e) => setInlineAction({ ...inlineAction, value: e.target.value })}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
                {actionError && <p className="text-[11px] text-red-700 dark:text-red-400">{actionError}</p>}
                <div className="flex gap-1.5">
                  <button type="submit" className="rounded bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white">
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={() => setInlineAction(null)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="max-h-[560px] flex-1 overflow-y-auto p-2">{renderTree(treeNodes)}</div>
        </aside>

        <section className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:col-span-9">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center gap-1 overflow-x-auto">
              {openTabs.map((tabPath) => {
                const isSelected = editorMode === 'code' && activeTabPath === tabPath;
                const fileName = tabPath.split('/').pop() || tabPath;
                const current = files.find((f) => f.path === tabPath);
                const captured = capturedMap.get(tabPath);
                const dirty = !captured || (current && current.sha256 !== captured.sha256);

                return (
                  <div
                    key={tabPath}
                    className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs ${
                      isSelected
                        ? 'border-slate-300 bg-white font-medium text-slate-900 shadow-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white'
                        : 'border-transparent text-slate-600 hover:bg-slate-200/60 dark:text-slate-400 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTabPath(tabPath);
                        setEditorMode('code');
                      }}
                      title={tabPath}
                      className="max-w-[160px] truncate"
                    >
                      {fileName}
                      {dirty ? ' •' : ''}
                    </button>
                    <button
                      type="button"
                      onClick={() => closeFileTab(tabPath)}
                      aria-label={`Close tab ${fileName}`}
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-white"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-1 shrink-0 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setEditorMode('code')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  editorMode === 'code'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Editor
              </button>
              <button
                type="button"
                onClick={() => setEditorMode('diff')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  editorMode === 'diff'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <GitCompare className="h-3 w-3" aria-hidden="true" />
                Diff ({draftChanges.length})
              </button>
              <button
                type="button"
                onClick={() => setEditorMode('restore')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  editorMode === 'restore'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <History className="h-3 w-3" aria-hidden="true" />
                Restore File
              </button>
            </div>
          </div>

          {editorMode === 'code' && (
            !activeFile ? (
              <div className="p-12 text-center text-sm text-slate-500 dark:text-slate-400">
                Select a file from the tree on the left to view or edit it.
              </div>
            ) : (
              <div className="flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 text-xs dark:border-slate-800">
                  <div className="min-w-0 truncate font-mono text-slate-700 dark:text-slate-300">
                    {activeFile.path} ·{' '}
                    <span className="tabular-nums text-slate-500 dark:text-slate-400">
                      {formatBytes(activeFile.size)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!activeFile.isBinary && (
                      <>
                        <button
                          type="button"
                          onClick={() => setShowFindReplace((v) => !v)}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          Find &amp; Replace
                        </button>
                        {geminiAvailable && showAiTools && (
                          <button
                            type="button"
                            onClick={() => {
                              setAiError(null);
                              setAiProposal(null);
                              setShowAiModal(true);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-mandarin-300 bg-mandarin-50 px-2.5 py-1 text-xs font-medium text-mandarin-800 hover:bg-mandarin-100 dark:border-mandarin-800 dark:bg-mandarin-950/40 dark:text-mandarin-200 dark:hover:bg-mandarin-950/70"
                          >
                            <Sparkles className="h-3 w-3 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
                            Edit with AI
                          </button>
                        )}
                      </>
                    )}
                    {capturedMap.has(activeFile.path) &&
                      capturedMap.get(activeFile.path)?.sha256 !== activeFile.sha256 && (
                        <button
                          type="button"
                          onClick={handleRevertActiveFile}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50 dark:border-slate-700 dark:bg-slate-800 dark:text-amber-300 dark:hover:bg-amber-950/40"
                        >
                          Revert File
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => handleDownloadSingleFile(activeFile)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      Download
                    </button>
                  </div>
                </div>

                {showFindReplace && !activeFile.isBinary && (
                  <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/60">
                    <input
                      type="text"
                      value={findQuery}
                      onChange={(e) => {
                        setFindQuery(e.target.value);
                        setFindCursor(0);
                      }}
                      placeholder="Find..."
                      aria-label="Find text"
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <span className="text-slate-500 tabular-nums dark:text-slate-400">
                      {findMatchesCount} matches
                    </span>
                    <button
                      type="button"
                      onClick={handleApplyFindNext}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      Find Next
                    </button>
                    <input
                      type="text"
                      value={replaceQuery}
                      onChange={(e) => setReplaceQuery(e.target.value)}
                      placeholder="Replace with..."
                      aria-label="Replace text"
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={handleReplaceOne}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={handleReplaceAll}
                      className="rounded bg-slate-900 px-2.5 py-1 font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
                    >
                      Replace All
                    </button>
                  </div>
                )}

                {activeFile.isBinary ? (
                  <div className="space-y-4 p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                      <div className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300">
                        <ImageIcon className="h-5 w-5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">Binary Asset</div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {formatBytes(activeFile.size)} · SHA-256: {activeFile.sha256.slice(0, 16)}…
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          ref={replaceBinaryInputRef}
                          type="file"
                          className="sr-only"
                          aria-label="Replace binary asset"
                          onChange={(e) => {
                            handleReplaceBinary(e.target.files);
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => replaceBinaryInputRef.current?.click()}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                        >
                          <Replace className="h-3.5 w-3.5" aria-hidden="true" />
                          Replace Binary File
                        </button>
                      </div>
                    </div>

                    {binaryPreviewUrl ? (
                      <div className="flex justify-center rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
                        <img
                          src={binaryPreviewUrl}
                          alt={activeFile.path}
                          className="max-h-96 max-w-full object-contain"
                        />
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Inline visual preview is available for PNG, JPEG, GIF, WEBP, SVG, ICO, BMP, and AVIF images. Use Download or Replace above for other binary formats.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="relative flex h-[540px] overflow-hidden bg-white font-mono text-[13px] leading-6 dark:bg-slate-950">
                    <div
                      ref={gutterRef}
                      aria-hidden="true"
                      className="w-12 shrink-0 select-none overflow-hidden border-r border-slate-200 bg-slate-50 py-4 pr-2.5 text-right text-xs leading-6 text-slate-400 tabular-nums dark:border-slate-800 dark:bg-slate-900 dark:text-slate-500"
                    >
                      {lines.map((_, i) => (
                        <div key={i}>{i + 1}</div>
                      ))}
                    </div>

                    <div className="relative flex-1 overflow-hidden">
                      <pre
                        ref={highlightPreRef}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre p-4 font-mono text-[13px] leading-6"
                      >
                        {lines.map((line, i) => (
                          <div key={i}>
                            {tokenizeCodeLine(line, activeFile.path).map((tok, j) => (
                              <span key={j} className={tok.className}>
                                {tok.text}
                              </span>
                            ))}
                          </div>
                        ))}
                      </pre>

                      <textarea
                        ref={textareaRef}
                        value={activeFile.textContent ?? ''}
                        aria-label={`Edit ${activeFile.path}`}
                        spellCheck={false}
                        autoCapitalize="off"
                        autoCorrect="off"
                        onFocus={() => pushUndo()}
                        onKeyDown={handleEditorKeyDown}
                        onChange={(e) => handleTextChange(e.target.value)}
                        onScroll={(e) => {
                          const el = e.currentTarget;
                          if (highlightPreRef.current) {
                            highlightPreRef.current.scrollTop = el.scrollTop;
                            highlightPreRef.current.scrollLeft = el.scrollLeft;
                          }
                          if (gutterRef.current) {
                            gutterRef.current.scrollTop = el.scrollTop;
                          }
                        }}
                        className="relative h-full w-full resize-none overflow-auto whitespace-pre bg-transparent p-4 font-mono text-[13px] leading-6 text-transparent caret-slate-900 focus:outline-none selection:bg-blue-200/50 dark:caret-slate-100 dark:selection:bg-blue-500/30"
                      />
                    </div>
                  </div>
                )}
              </div>
            )
          )}

          {editorMode === 'diff' && (
            <div className="max-h-[580px] space-y-3 overflow-y-auto p-5">
              {draftChanges.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No differences yet compared to captured v{project.versionNumber}.
                </p>
              ) : (
                draftChanges.map((ch) => (
                  <div key={ch.path} className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between bg-slate-50 px-4 py-2 text-xs dark:bg-slate-950/60">
                      <span className="font-mono font-medium text-slate-900 dark:text-slate-100">{ch.path}</span>
                      <span
                        className={`font-semibold uppercase ${
                          ch.status === 'added'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : ch.status === 'removed'
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {ch.status}
                      </span>
                    </div>
                    {ch.diffLines && (
                      <pre className="max-h-60 overflow-auto p-3 font-mono text-xs leading-5">
                        {ch.diffLines.map((ln, idx) => (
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
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {editorMode === 'restore' && (
            <div className="space-y-4 p-5">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Restore any individual file from an earlier captured or saved version into your current working draft.
                </p>
                <select
                  aria-label="Choose source version to restore from"
                  value={restoreVersionId}
                  onChange={(e) => setRestoreVersionId(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  {allVersions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.versionNumber} ({v.origin === 'edited' ? 'Edited' : 'Captured'} · {new Date(v.importedAt).toLocaleDateString()})
                    </option>
                  ))}
                </select>
              </div>

              <ul className="max-h-[460px] divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {restoreVersionFiles.map((rf) => (
                  <li key={rf.path} className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs">
                    <div className="min-w-0 truncate font-mono text-slate-800 dark:text-slate-200">
                      {rf.path}{' '}
                      <span className="text-slate-400 tabular-nums dark:text-slate-500">
                        ({formatBytes(rf.size)})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        pushUndo();
                        setFiles((prev) => {
                          const map = new Map(prev.map((p) => [p.path, p]));
                          map.set(rf.path, rf);
                          return Array.from(map.values()).sort((a, b) => a.path.localeCompare(b.path));
                        });
                        setHasUnsavedDraft(true);
                        openFileTab(rf.path);
                      }}
                      className="shrink-0 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      Restore to Draft
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      {showAiModal && activeFile && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-edit-title"
        >
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div>
                <h2 id="ai-edit-title" className="text-base font-bold text-slate-900 dark:text-white">
                  Edit with AI — {activeFile.path}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Describe your edit. Review the proposed diff and accept or reject before changing your draft.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAiModal(false)}
                aria-label="Close AI edit dialog"
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <form onSubmit={handleRequestAiEdit} className="space-y-3">
                <label htmlFor="ai-edit-inst" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Instruction
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="ai-edit-inst"
                    type="text"
                    value={aiInstruction}
                    onChange={(e) => setAiInstruction(e.target.value)}
                    placeholder="e.g. Add TypeScript error handling and input validation"
                    className="min-h-[40px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                  <button
                    type="submit"
                    disabled={aiLoading || !aiInstruction.trim()}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {aiLoading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        Generating...
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        Propose Edit
                      </>
                    )}
                  </button>
                </div>
              </form>

              {aiError && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-300">
                  {aiError}
                </p>
              )}

              {aiProposal && (
                <div className="space-y-3">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200">
                    <strong>Summary:</strong> {aiProposal.summary}
                  </div>
                  <pre className="max-h-80 overflow-auto rounded-lg border border-slate-200 p-3 font-mono text-xs leading-5 dark:border-slate-800">
                    {aiProposal.diffLines.map((ln, idx) => (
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
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/60">
              <button
                type="button"
                onClick={() => setShowAiModal(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Reject
              </button>
              {aiProposal && (
                <button
                  type="button"
                  onClick={handleAcceptAiProposal}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Accept Changes
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showReadmeModal && (
        <ReadmeGeneratorModal
          project={project}
          files={files}
          geminiAvailable={geminiAvailable}
          onClose={() => setShowReadmeModal(false)}
          onApplyReadme={async (readmeContent, readmePath) => {
            pushUndo();
            const record = await createTextFileRecord(readmePath, readmeContent);
            setFiles((prev) => {
              const map = new Map(prev.map((f) => [f.path, f]));
              map.set(record.path, record);
              return Array.from(map.values()).sort((a, b) => a.path.localeCompare(b.path));
            });
            setHasUnsavedDraft(true);
            openFileTab(record.path);
          }}
        />
      )}
    </div>
  );
};
