import {
  AccountLabel,
  ActivityRecord,
  FileComparisonEntry,
  GitHubMapping,
  OmittedFileInfo,
  ProjectDraft,
  ProjectFileRecord,
  ProjectRecord,
} from '../types';
import { computeProjectContentHash, computeSha256Hex, computeSimpleLineDiff } from './editorUtils';
import {
  classifyExportFile,
  detectBinaryContent,
  MAX_SINGLE_FILE_BYTES,
  MAX_ZIP_ENTRIES,
  sanitizeArchivePath,
} from './safety';

export type FetchLike = typeof fetch;

export interface ParsedRepoSlug {
  owner: string;
  repo: string;
  slug: string;
}

export function parseRepoSlug(raw: string): ParsedRepoSlug | null {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const match = cleaned.match(/^([^/\s]+)\/([^/\s]+)$/);
  if (!match) return null;
  return {
    owner: match[1],
    repo: match[2],
    slug: `${match[1]}/${match[2]}`,
  };
}

function buildGitHubHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };
  if (token?.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

function base64ToUint8(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function shouldSkipGitHubRefreshPath(normalizedPath: string): boolean {
  const parts = normalizedPath.split('/');
  return parts.some(
    (seg, idx) =>
      idx < parts.length - 1 &&
      (seg === '.git' || seg === 'node_modules' || seg === '.next' || seg === 'dist'),
  );
}

export interface RemoteGitHubSnapshot {
  repo: string;
  branch: string;
  commitSha: string;
  treeSha: string;
  files: ProjectFileRecord[];
  blobShaByPath: Map<string, string>;
  contentHash: string;
}

export async function fetchGitHubBranchSnapshot(params: {
  repo: string;
  branch: string;
  token?: string;
  fetchFn?: FetchLike;
}): Promise<RemoteGitHubSnapshot> {
  const parsed = parseRepoSlug(params.repo);
  if (!parsed) {
    throw new Error(`Invalid GitHub repository format "${params.repo}". Expected owner/repo.`);
  }
  const branch = params.branch.trim() || 'main';
  const fetchFn = params.fetchFn ?? fetch;
  const headers = buildGitHubHeaders(params.token);

  const refResp = await fetchFn(
    `https://api.github.com/repos/${parsed.slug}/git/ref/heads/${encodeURIComponent(branch)}`,
    { headers },
  );
  if (!refResp.ok) {
    const body = (await refResp.json().catch(() => ({}))) as { message?: string };
    throw new Error(
      body.message || `Could not fetch branch "${branch}" in ${parsed.slug} (${refResp.status}).`,
    );
  }
  const refData = (await refResp.json()) as { object: { sha: string } };
  const commitSha = refData.object.sha;

  const commitResp = await fetchFn(
    `https://api.github.com/repos/${parsed.slug}/git/commits/${commitSha}`,
    { headers },
  );
  if (!commitResp.ok) {
    throw new Error(`Could not inspect remote commit ${commitSha.slice(0, 8)} (${commitResp.status}).`);
  }
  const commitData = (await commitResp.json()) as { tree: { sha: string } };
  const treeSha = commitData.tree.sha;

  const treeResp = await fetchFn(
    `https://api.github.com/repos/${parsed.slug}/git/trees/${treeSha}?recursive=1`,
    { headers },
  );
  if (!treeResp.ok) {
    throw new Error(`Could not inspect remote repository tree (${treeResp.status}).`);
  }
  const treeData = (await treeResp.json()) as {
    tree: Array<{ path: string; type: string; sha: string; size?: number }>;
    truncated?: boolean;
  };

  const blobItems = treeData.tree.filter((entry) => entry.type === 'blob');
  if (blobItems.length > MAX_ZIP_ENTRIES) {
    throw new Error(
      `Remote repository contains ${blobItems.length} files, exceeding the ${MAX_ZIP_ENTRIES} entry safety limit.`,
    );
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const files: ProjectFileRecord[] = [];
  const blobShaByPath = new Map<string, string>();

  for (const item of blobItems) {
    const check = sanitizeArchivePath(item.path);
    if (!check.ok || shouldSkipGitHubRefreshPath(check.path)) continue;
    if ((item.size ?? 0) > MAX_SINGLE_FILE_BYTES) continue;

    const blobResp = await fetchFn(
      `https://api.github.com/repos/${parsed.slug}/git/blobs/${item.sha}`,
      { headers },
    );
    if (!blobResp.ok) {
      throw new Error(`Failed reading "${check.path}" from GitHub (${blobResp.status}).`);
    }
    const blobData = (await blobResp.json()) as { content: string; encoding: string };
    const bytes =
      blobData.encoding === 'base64'
        ? base64ToUint8(blobData.content)
        : new TextEncoder().encode(blobData.content ?? '');

    const isBinary = detectBinaryContent(check.path, bytes);
    const sha256 = await computeSha256Hex(bytes);
    const textContent = isBinary ? undefined : decoder.decode(bytes);

    blobShaByPath.set(check.path, item.sha);
    files.push({
      path: check.path,
      size: bytes.byteLength,
      isBinary,
      sha256,
      contentBytes: bytes,
      textContent,
    });
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  const contentHash = await computeProjectContentHash(files);

  return {
    repo: parsed.slug,
    branch,
    commitSha,
    treeSha,
    files,
    blobShaByPath,
    contentHash,
  };
}

export interface RefreshMappingOutcome {
  mapping: GitHubMapping;
  outcome: 'unchanged' | 'updated' | 'failed';
  updatedProject?: ProjectRecord;
  newProject?: ProjectRecord;
  newFiles?: ProjectFileRecord[];
  updatedOlderVersions?: ProjectRecord[];
  draftConflictNotice?: string;
  activity: ActivityRecord;
}

export async function refreshSingleGitHubMapping(params: {
  mapping: GitHubMapping;
  account: AccountLabel;
  existingProjects: ProjectRecord[];
  existingDraft?: ProjectDraft;
  token?: string;
  fetchFn?: FetchLike;
}): Promise<RefreshMappingOutcome> {
  const { mapping, account, existingProjects, existingDraft, token, fetchFn } = params;
  const now = new Date().toISOString();

  const matchingVersions = existingProjects
    .filter((p) => p.projectKey === mapping.projectKey)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  const latestVersion = matchingVersions[0];

  try {
    const snapshot = await fetchGitHubBranchSnapshot({
      repo: mapping.repo,
      branch: mapping.branch,
      token,
      fetchFn,
    });

    const exactExisting = matchingVersions.find((v) => v.contentHash === snapshot.contentHash);

    if (exactExisting) {
      const updatedProject: ProjectRecord = {
        ...exactExisting,
        lastVerifiedAt: now,
        linkedRepo: snapshot.repo,
        linkedBranch: snapshot.branch,
      };
      const updatedMapping: GitHubMapping = {
        ...mapping,
        lastRemoteCommitSha: snapshot.commitSha,
        lastRemoteTreeSha: snapshot.treeSha,
        lastCheckedAt: now,
        lastError: undefined,
      };

      const activity: ActivityRecord = {
        id: `act-${crypto.randomUUID()}`,
        timestamp: now,
        accountId: account.id,
        accountLabel: account.name,
        projectName: updatedProject.name,
        projectKey: mapping.projectKey,
        sourceUrl: mapping.sourceUrl || updatedProject.sourceUrl || undefined,
        captureMode: 'github-refresh',
        action: 'github-refresh',
        result: 'unchanged',
        versionNumber: updatedProject.versionNumber,
        attempts: 1,
        reason: `GitHub ${snapshot.repo}@${snapshot.branch} (${snapshot.commitSha.slice(0, 7)}) matches local files; no duplicate version created.`,
      };

      return {
        mapping: updatedMapping,
        outcome: 'unchanged',
        updatedProject,
        activity,
      };
    }

    // Remote files changed relative to all existing captured/saved versions
    const maxVersion = matchingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0);
    const nextVersionNumber = maxVersion + 1;
    const readmeFile = snapshot.files.find((f) => /^readme(\.(md|txt|markdown))?$/i.test(f.path));
    const manifestFile = snapshot.files.find((f) =>
      ['package.json', 'requirements.txt', 'pyproject.toml', 'cargo.toml', 'go.mod'].includes(
        f.path.toLowerCase(),
      ),
    );

    const newProject: ProjectRecord = {
      ...(latestVersion ?? {
        id: `proj-${crypto.randomUUID()}`,
        projectKey: mapping.projectKey,
        versionNumber: 1,
        isLatestVersion: true,
        captureMode: 'github-refresh',
        name: mapping.projectName,
        accountId: account.id,
        accountLabel: account.name,
        googleSub: account.googleSub,
        originalZipFilename: `${snapshot.repo.replace('/', '-')}-${snapshot.branch}.git`,
        importedAt: now,
        lastVerifiedAt: now,
        framework: 'General',
        fileCount: snapshot.files.length,
        totalSize: snapshot.files.reduce((sum, f) => sum + f.size, 0),
        contentHash: snapshot.contentHash,
        filePathsSignature: snapshot.files.map((f) => f.path),
        notes: '',
        sourceUrl: mapping.sourceUrl || '',
        deploymentUrl: '',
      }),
      id: `proj-${crypto.randomUUID()}`,
      versionNumber: nextVersionNumber,
      isLatestVersion: true,
      captureMode: 'github-refresh',
      origin: 'captured',
      publishedStatus: 'published-github',
      publishedRepoUrl: `https://github.com/${snapshot.repo}`,
      linkedRepo: snapshot.repo,
      linkedBranch: snapshot.branch,
      importedAt: now,
      lastVerifiedAt: now,
      fileCount: snapshot.files.length,
      totalSize: snapshot.files.reduce((sum, f) => sum + f.size, 0),
      contentHash: snapshot.contentHash,
      filePathsSignature: snapshot.files.map((f) => f.path),
      readmePath: readmeFile?.path,
      readmePreview: readmeFile?.textContent?.slice(0, 12000),
      manifestPath: manifestFile?.path,
      manifestPreview: manifestFile?.textContent?.slice(0, 12000),
    };

    const updatedOlderVersions = matchingVersions
      .filter((v) => v.isLatestVersion)
      .map((v) => ({ ...v, isLatestVersion: false }));

    const hasOpenDraft = Boolean(existingDraft && existingDraft.files.length > 0);
    const updatedMapping: GitHubMapping = {
      ...mapping,
      lastRemoteCommitSha: snapshot.commitSha,
      lastRemoteTreeSha: snapshot.treeSha,
      lastCheckedAt: now,
      syncStatus: hasOpenDraft ? 'conflict' : mapping.syncStatus,
      lastError: undefined,
    };

    const draftConflictNotice = hasOpenDraft
      ? `Imported remote commit ${snapshot.commitSha.slice(0, 7)} as v${nextVersionNumber} while preserving your active local draft untouched.`
      : undefined;

    const activity: ActivityRecord = {
      id: `act-${crypto.randomUUID()}`,
      timestamp: now,
      accountId: account.id,
      accountLabel: account.name,
      projectName: newProject.name,
      projectKey: mapping.projectKey,
      sourceUrl: newProject.sourceUrl || undefined,
      captureMode: 'github-refresh',
      action: 'github-refresh',
      result: 'updated',
      versionNumber: nextVersionNumber,
      attempts: 1,
      reason:
        draftConflictNotice ||
        `Captured updated commit ${snapshot.commitSha.slice(0, 7)} from ${snapshot.repo}@${snapshot.branch} as v${nextVersionNumber}.`,
    };

    return {
      mapping: updatedMapping,
      outcome: 'updated',
      newProject,
      newFiles: snapshot.files,
      updatedOlderVersions,
      draftConflictNotice,
      activity,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'GitHub repository refresh failed.';
    const failedMapping: GitHubMapping = {
      ...mapping,
      lastCheckedAt: now,
      lastError: message,
    };
    const activity: ActivityRecord = {
      id: `act-${crypto.randomUUID()}`,
      timestamp: now,
      accountId: account.id,
      accountLabel: account.name,
      projectName: mapping.projectName,
      projectKey: mapping.projectKey,
      sourceUrl: mapping.sourceUrl || undefined,
      captureMode: 'github-refresh',
      action: 'github-refresh',
      result: 'failed',
      attempts: 1,
      reason: message,
    };

    return {
      mapping: failedMapping,
      outcome: 'failed',
      activity,
    };
  }
}

export interface PrePushInspectionResult {
  snapshot: RemoteGitHubSnapshot;
  safeLocalFiles: ProjectFileRecord[];
  omittedLocalFiles: OmittedFileInfo[];
  remoteMoved: boolean;
  conflictPaths: string[];
  hasConflicts: boolean;
  diffEntries: FileComparisonEntry[];
}

export async function inspectPrePushDiffAndConflicts(params: {
  repo: string;
  branch: string;
  localFiles: ProjectFileRecord[];
  baseCapturedFiles?: ProjectFileRecord[];
  lastKnownRemoteCommitSha?: string;
  token?: string;
  fetchFn?: FetchLike;
}): Promise<PrePushInspectionResult> {
  const snapshot = await fetchGitHubBranchSnapshot({
    repo: params.repo,
    branch: params.branch,
    token: params.token,
    fetchFn: params.fetchFn,
  });

  const safeLocalFiles: ProjectFileRecord[] = [];
  const omittedLocalFiles: OmittedFileInfo[] = [];

  for (const f of params.localFiles) {
    const check = classifyExportFile(f.path, f.textContent);
    if (check.omit) {
      omittedLocalFiles.push({
        path: f.path,
        reason: check.reason ?? 'Excluded by safety filter',
        size: f.size,
      });
    } else {
      safeLocalFiles.push(f);
    }
  }

  const remoteMap = new Map(snapshot.files.map((f) => [f.path, f]));
  const localMap = new Map(safeLocalFiles.map((f) => [f.path, f]));
  const baseMap = new Map((params.baseCapturedFiles ?? []).map((f) => [f.path, f]));

  const remoteMoved = Boolean(
    params.lastKnownRemoteCommitSha && snapshot.commitSha !== params.lastKnownRemoteCommitSha,
  );

  const conflictPaths: string[] = [];
  const allPaths = Array.from(new Set([...remoteMap.keys(), ...localMap.keys()])).sort();
  const diffEntries: FileComparisonEntry[] = [];

  for (const path of allPaths) {
    const remote = remoteMap.get(path);
    const local = localMap.get(path);
    const base = baseMap.get(path);

    // Conflict if remote differs from base AND local differs from remote
    const remoteChangedSinceBase = base
      ? !remote || remote.sha256 !== base.sha256
      : Boolean(remote);
    const localChangedSinceBase = base
      ? !local || local.sha256 !== base.sha256
      : Boolean(local);

    if (remote && local && remote.sha256 !== local.sha256) {
      if ((params.baseCapturedFiles && remoteChangedSinceBase && localChangedSinceBase) || remoteMoved) {
        conflictPaths.push(path);
      }
      diffEntries.push({
        path,
        status: 'modified',
        sizeA: remote.size,
        sizeB: local.size,
        isBinary: remote.isBinary || local.isBinary,
        diffLines:
          !remote.isBinary &&
          !local.isBinary &&
          remote.textContent !== undefined &&
          local.textContent !== undefined
            ? computeSimpleLineDiff(remote.textContent, local.textContent)
            : undefined,
      });
    } else if (!remote && local) {
      diffEntries.push({
        path,
        status: 'added',
        sizeB: local.size,
        isBinary: local.isBinary,
        diffLines: local.textContent
          ? local.textContent.split(/\r?\n/).slice(0, 120).map((text) => ({ type: 'add', text }))
          : undefined,
      });
    } else if (remote && !local) {
      if (params.baseCapturedFiles && remoteChangedSinceBase) {
        conflictPaths.push(path);
      }
      diffEntries.push({
        path,
        status: 'removed',
        sizeA: remote.size,
        isBinary: remote.isBinary,
        diffLines: remote.textContent
          ? remote.textContent.split(/\r?\n/).slice(0, 120).map((text) => ({ type: 'remove', text }))
          : undefined,
      });
    }
  }

  return {
    snapshot,
    safeLocalFiles,
    omittedLocalFiles,
    remoteMoved,
    conflictPaths: Array.from(new Set(conflictPaths)),
    hasConflicts: remoteMoved || conflictPaths.length > 0,
    diffEntries,
  };
}

export async function pushProjectToGitHub(params: {
  repo: string;
  branch: string;
  commitMessage: string;
  safeLocalFiles: ProjectFileRecord[];
  snapshot: RemoteGitHubSnapshot;
  token: string;
  fetchFn?: FetchLike;
}): Promise<{ newCommitSha: string; newTreeSha: string; repoUrl: string }> {
  const parsed = parseRepoSlug(params.repo);
  if (!parsed) {
    throw new Error('Invalid GitHub repository format. Expected owner/repo.');
  }
  const branch = params.branch.trim() || 'main';
  const fetchFn = params.fetchFn ?? fetch;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.token.trim()}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };

  const remoteByPath = new Map(params.snapshot.files.map((f) => [f.path, f]));
  const treeEntries: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string }> = [];

  for (const file of params.safeLocalFiles) {
    const existingRemote = remoteByPath.get(file.path);
    const existingBlobSha = params.snapshot.blobShaByPath.get(file.path);
    if (existingRemote && existingBlobSha && existingRemote.sha256 === file.sha256) {
      treeEntries.push({
        path: file.path,
        mode: '100644',
        type: 'blob',
        sha: existingBlobSha,
      });
      continue;
    }

    const blobResp = await fetchFn(`https://api.github.com/repos/${parsed.slug}/git/blobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        content: file.isBinary ? uint8ToBase64(file.contentBytes) : file.textContent ?? '',
        encoding: file.isBinary ? 'base64' : 'utf-8',
      }),
    });
    if (!blobResp.ok) {
      throw new Error(`Failed uploading "${file.path}" to GitHub (${blobResp.status}).`);
    }
    const blobData = (await blobResp.json()) as { sha: string };
    treeEntries.push({
      path: file.path,
      mode: '100644',
      type: 'blob',
      sha: blobData.sha,
    });
  }

  // Construct complete tree reflecting additions, edits, and removals cleanly
  const treeResp = await fetchFn(`https://api.github.com/repos/${parsed.slug}/git/trees`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      tree: treeEntries,
    }),
  });
  if (!treeResp.ok) {
    throw new Error(`Failed creating GitHub tree (${treeResp.status}).`);
  }
  const treeData = (await treeResp.json()) as { sha: string };

  const newCommitResp = await fetchFn(`https://api.github.com/repos/${parsed.slug}/git/commits`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message: params.commitMessage.trim() || 'Sync edited project from AI Studio Project Collector',
      tree: treeData.sha,
      parents: [params.snapshot.commitSha],
    }),
  });
  if (!newCommitResp.ok) {
    throw new Error(`Failed creating GitHub commit (${newCommitResp.status}).`);
  }
  const newCommitData = (await newCommitResp.json()) as { sha: string };

  const updateRefResp = await fetchFn(
    `https://api.github.com/repos/${parsed.slug}/git/refs/heads/${encodeURIComponent(branch)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ sha: newCommitData.sha }),
    },
  );
  if (!updateRefResp.ok) {
    const errBody = (await updateRefResp.json().catch(() => ({}))) as { message?: string };
    throw new Error(
      errBody.message || `Failed updating branch "${branch}" (${updateRefResp.status}).`,
    );
  }

  return {
    newCommitSha: newCommitData.sha,
    newTreeSha: treeData.sha,
    repoUrl: `https://github.com/${parsed.slug}`,
  };
}
