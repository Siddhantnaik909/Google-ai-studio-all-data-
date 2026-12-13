import {
  AccountLabel,
  ActivityRecord,
  CaptureMode,
  GitHubMapping,
  PendingZipResolution,
  ProjectFileRecord,
  ProjectRecord,
} from '../types';
import { IngestOutcome } from './captureEngine';
import { processZipFile, ProcessZipOptions } from './zipProcessor';

function normalizeStem(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.zip$/i, '')
    .replace(/[-_ ]*(v?\d+(\.\d+)*|copy|backup|old|new|final|export|\(\d+\))$/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let overlap = 0;
  for (const item of setA) {
    if (setB.has(item)) overlap++;
  }
  const union = setA.size + setB.size - overlap;
  return union === 0 ? 0 : overlap / union;
}

export type ZipMatchEvaluation =
  | {
      confident: true;
      resolvedProjectKey: string;
      matchType: 'exact-hash' | 'source-url' | 'repo-link' | 'exact-metadata' | 'new-project';
    }
  | {
      confident: false;
      candidates: Array<{ project: ProjectRecord; reason: string }>;
      reason: string;
    };

/**
 * Matches an imported ZIP cleanly within the selected account's projects.
 * - Identical content hash or matching sourceUrl/AI Studio ID matches with high confidence.
 * - Unmatched or ambiguous ZIPs with similar names or overlapping file trees ask the user
 *   to choose whether to link to an existing project or create a new project.
 */
export function evaluateZipMatch(params: {
  parsedProject: ProjectRecord;
  files: ProjectFileRecord[];
  account: AccountLabel;
  existingProjects: ProjectRecord[];
  mappings: GitHubMapping[];
}): ZipMatchEvaluation {
  const { parsedProject, account, existingProjects, mappings } = params;

  const accountProjects = existingProjects.filter((p) => p.accountId === account.id);
  if (accountProjects.length === 0) {
    return {
      confident: true,
      resolvedProjectKey: parsedProject.projectKey,
      matchType: 'new-project',
    };
  }

  // 1. Exact content hash inside this account
  const exactHashMatch = accountProjects.find((p) => p.contentHash === parsedProject.contentHash);
  if (exactHashMatch) {
    return {
      confident: true,
      resolvedProjectKey: exactHashMatch.projectKey,
      matchType: 'exact-hash',
    };
  }

  // 2. Exact source URL / projectKey match in latest versions of this account
  if (parsedProject.sourceUrl) {
    const byUrl = accountProjects.find(
      (p) => p.sourceUrl && p.sourceUrl.toLowerCase() === parsedProject.sourceUrl.toLowerCase(),
    );
    if (byUrl) {
      return {
        confident: true,
        resolvedProjectKey: byUrl.projectKey,
        matchType: 'source-url',
      };
    }
  }

  // 3. Linked GitHub repo mention in package.json or metadata matching a mapping in this account
  const latestAccountProjects = accountProjects.filter((p) => p.isLatestVersion);
  const mappingMatch = latestAccountProjects.find((p) => {
    const m = mappings.find((mp) => mp.projectKey === p.projectKey);
    if (!m) return false;
    return parsedProject.manifestPreview?.toLowerCase().includes(m.repo.toLowerCase());
  });
  if (mappingMatch) {
    return {
      confident: true,
      resolvedProjectKey: mappingMatch.projectKey,
      matchType: 'repo-link',
    };
  }

  // 4. High-confidence metadata + name + file tree match (unique inside account)
  const stem = normalizeStem(parsedProject.name);
  const candidates: Array<{ project: ProjectRecord; reason: string; score: number }> = [];

  for (const candidate of latestAccountProjects) {
    const candidateStem = normalizeStem(candidate.name);
    const sameStem = Boolean(stem && candidateStem && stem === candidateStem);
    const pathOverlap = jaccard(parsedProject.filePathsSignature, candidate.filePathsSignature);
    const exactMetaName =
      Boolean(parsedProject.metadataName && candidate.metadataName) &&
      parsedProject.metadataName?.toLowerCase() === candidate.metadataName?.toLowerCase();

    if (exactMetaName && pathOverlap >= 0.55) {
      candidates.push({
        project: candidate,
        reason: `Same metadata name and ${Math.round(pathOverlap * 100)}% shared file tree`,
        score: 0.95 + pathOverlap * 0.05,
      });
    } else if (sameStem || pathOverlap >= 0.35) {
      const parts: string[] = [];
      if (sameStem) parts.push('similar project name');
      if (pathOverlap >= 0.35) parts.push(`${Math.round(pathOverlap * 100)}% shared file paths`);
      candidates.push({
        project: candidate,
        reason: parts.join(' · '),
        score: Math.max(sameStem ? 0.7 : 0, pathOverlap),
      });
    }
  }

  if (candidates.length === 1 && candidates[0].score >= 0.95) {
    return {
      confident: true,
      resolvedProjectKey: candidates[0].project.projectKey,
      matchType: 'exact-metadata',
    };
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    return {
      confident: false,
      candidates: candidates.map(({ project, reason }) => ({ project, reason })),
      reason:
        'This ZIP has no verified AI Studio project ID and shares a name or file structure with existing project(s) in this account.',
    };
  }

  // No ambiguous overlap: generate a clean unique key under this account
  const takenKeys = new Set(accountProjects.map((p) => p.projectKey));
  let finalKey = parsedProject.projectKey;
  let suffix = 2;
  while (takenKeys.has(finalKey)) {
    finalKey = `${parsedProject.projectKey}-${suffix}`;
    suffix++;
  }

  return {
    confident: true,
    resolvedProjectKey: finalKey,
    matchType: 'new-project',
  };
}

export async function parseZipForMatching(params: {
  file: File;
  account: AccountLabel;
  existingProjects: ProjectRecord[];
  mappings: GitHubMapping[];
  captureMode?: CaptureMode;
  options?: ProcessZipOptions;
  onProgress?: (percent: number) => void;
}): Promise<
  | {
      status: 'ready';
      outcome: IngestOutcome;
    }
  | {
      status: 'needs-resolution';
      pending: PendingZipResolution;
    }
> {
  const {
    file,
    account,
    existingProjects,
    mappings,
    captureMode = 'zip-import',
    options,
    onProgress,
  } = params;

  const parsed = await processZipFile(file, account, onProgress, {
    ...options,
    captureMode,
  });

  parsed.project.googleSub = account.googleSub;

  const evaluation = evaluateZipMatch({
    parsedProject: parsed.project,
    files: parsed.files,
    account,
    existingProjects,
    mappings,
  });

  if (!evaluation.confident) {
    return {
      status: 'needs-resolution',
      pending: {
        parsedProject: parsed.project,
        files: parsed.files,
        warnings: parsed.warnings,
        repairsApplied: parsed.repairsApplied,
        candidates: evaluation.candidates,
      },
    };
  }

  const outcome = finalizeParsedZipIngest({
    parsedProject: parsed.project,
    files: parsed.files,
    warnings: parsed.warnings,
    repairsApplied: parsed.repairsApplied,
    targetProjectKey: evaluation.resolvedProjectKey,
    account,
    existingProjects,
    captureMode,
  });

  return {
    status: 'ready',
    outcome,
  };
}

export function createDistinctNewProjectKey(
  accountId: string,
  projectName: string,
  existingProjects: ProjectRecord[],
): string {
  const slug =
    projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'project';
  const taken = new Set(existingProjects.map((p) => p.projectKey));
  let candidate = `${accountId}::name::${slug}`;
  let idx = 2;
  while (taken.has(candidate)) {
    candidate = `${accountId}::name::${slug}-${idx}`;
    idx++;
  }
  return candidate;
}

export function finalizeParsedZipIngest(params: {
  parsedProject: ProjectRecord;
  files: ProjectFileRecord[];
  warnings: string[];
  repairsApplied: string[];
  targetProjectKey: string;
  account: AccountLabel;
  existingProjects: ProjectRecord[];
  captureMode?: CaptureMode;
}): IngestOutcome {
  const {
    parsedProject,
    files,
    warnings,
    repairsApplied,
    targetProjectKey,
    account,
    existingProjects,
    captureMode = 'zip-import',
  } = params;

  const matchingVersions = existingProjects
    .filter((p) => p.projectKey === targetProjectKey)
    .sort((a, b) => b.versionNumber - a.versionNumber);

  const now = new Date().toISOString();

  const exactExisting = matchingVersions.find(
    (v) => v.contentHash === parsedProject.contentHash,
  );

  if (exactExisting) {
    const refreshed: ProjectRecord = {
      ...exactExisting,
      lastVerifiedAt: now,
      googleSub: account.googleSub ?? exactExisting.googleSub,
      sourceUrl: exactExisting.sourceUrl || parsedProject.sourceUrl,
      name: exactExisting.name || parsedProject.name,
    };

    const activity: ActivityRecord = {
      id: `act-${crypto.randomUUID()}`,
      timestamp: now,
      accountId: account.id,
      accountLabel: account.name,
      projectName: refreshed.name,
      projectKey: refreshed.projectKey,
      sourceUrl: refreshed.sourceUrl || undefined,
      captureMode,
      action: 'zip-import',
      result: 'unchanged',
      versionNumber: refreshed.versionNumber,
      attempts: 1,
      reason: 'Imported ZIP matches existing version content hash; refreshed verification time without duplicating.',
    };

    return {
      outcome: 'unchanged',
      project: refreshed,
      updatedOlderVersions: [],
      activity,
      warnings,
      repairsApplied,
    };
  }

  const maxVersion = matchingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0);
  const nextVersionNumber = maxVersion + 1;
  const isUpdate = matchingVersions.length > 0;
  const latestExisting = matchingVersions[0];

  const newProject: ProjectRecord = {
    ...parsedProject,
    projectKey: targetProjectKey,
    accountId: account.id,
    accountLabel: account.name,
    googleSub: account.googleSub,
    versionNumber: nextVersionNumber,
    isLatestVersion: true,
    captureMode,
    origin: 'captured',
    notes: latestExisting?.notes || parsedProject.notes,
    deploymentUrl: latestExisting?.deploymentUrl || parsedProject.deploymentUrl,
    sourceUrl: parsedProject.sourceUrl || latestExisting?.sourceUrl || '',
    linkedRepo: latestExisting?.linkedRepo,
    linkedBranch: latestExisting?.linkedBranch,
  };

  const updatedOlderVersions = matchingVersions
    .filter((v) => v.isLatestVersion)
    .map((v) => ({ ...v, isLatestVersion: false }));

  const outcome = isUpdate ? 'updated' : 'new';

  const activity: ActivityRecord = {
    id: `act-${crypto.randomUUID()}`,
    timestamp: now,
    accountId: account.id,
    accountLabel: account.name,
    projectName: newProject.name,
    projectKey: newProject.projectKey,
    sourceUrl: newProject.sourceUrl || undefined,
    captureMode,
    action: 'zip-import',
    result: outcome,
    versionNumber: newProject.versionNumber,
    attempts: 1,
    reason: repairsApplied.length > 0 ? repairsApplied.join(' ') : undefined,
  };

  return {
    outcome,
    project: newProject,
    files,
    updatedOlderVersions,
    activity,
    warnings,
    repairsApplied,
  };
}
