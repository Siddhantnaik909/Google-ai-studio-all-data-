import {
  AccountLabel,
  ActivityRecord,
  CaptureMode,
  ProjectFileRecord,
  ProjectRecord,
} from '../types';
import { processZipFile, ProcessZipOptions } from './zipProcessor';

export interface IngestOutcome {
  outcome: 'new' | 'updated' | 'unchanged';
  project: ProjectRecord;
  files?: ProjectFileRecord[];
  updatedOlderVersions: ProjectRecord[];
  activity: ActivityRecord;
  warnings: string[];
  repairsApplied: string[];
}

export async function ingestZipIntoVersionedLibrary(params: {
  file: File;
  account: AccountLabel;
  existingProjects: ProjectRecord[];
  batchId?: string;
  attempts?: number;
  captureMode?: CaptureMode;
  options?: ProcessZipOptions;
  onProgress?: (percent: number) => void;
}): Promise<IngestOutcome> {
  const {
    file,
    account,
    existingProjects,
    batchId,
    attempts = 1,
    captureMode = 'manual',
    options,
    onProgress,
  } = params;

  const parsed = await processZipFile(file, account, onProgress, {
    ...options,
    captureMode,
  });

  const matchingVersions = existingProjects
    .filter((p) => p.projectKey === parsed.project.projectKey)
    .sort((a, b) => b.versionNumber - a.versionNumber);

  const now = new Date().toISOString();

  // Check if identical content already exists for this logical project (safe retry & unchanged detection)
  const exactExisting = matchingVersions.find(
    (v) => v.contentHash === parsed.project.contentHash,
  );

  if (exactExisting) {
    const refreshed: ProjectRecord = {
      ...exactExisting,
      lastVerifiedAt: now,
      sourceUrl: exactExisting.sourceUrl || parsed.project.sourceUrl,
      name: exactExisting.name || parsed.project.name,
    };

    const activity: ActivityRecord = {
      id: `act-${crypto.randomUUID()}`,
      batchId,
      timestamp: now,
      accountId: account.id,
      accountLabel: account.name,
      projectName: refreshed.name,
      projectKey: refreshed.projectKey,
      sourceUrl: refreshed.sourceUrl || undefined,
      captureMode,
      result: 'unchanged',
      versionNumber: refreshed.versionNumber,
      attempts,
      reason: 'Content hash matches existing version; kept without creating a duplicate.',
    };

    return {
      outcome: 'unchanged',
      project: refreshed,
      updatedOlderVersions: [],
      activity,
      warnings: parsed.warnings,
      repairsApplied: parsed.repairsApplied,
    };
  }

  // New version or first import
  const maxVersion = matchingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0);
  const nextVersionNumber = maxVersion + 1;
  const isUpdate = matchingVersions.length > 0;
  const latestExisting = matchingVersions[0];

  const newProject: ProjectRecord = {
    ...parsed.project,
    versionNumber: nextVersionNumber,
    isLatestVersion: true,
    // Carry forward user notes / links / deployment URL from previous latest version if present
    notes: latestExisting?.notes || parsed.project.notes,
    deploymentUrl: latestExisting?.deploymentUrl || parsed.project.deploymentUrl,
    sourceUrl: parsed.project.sourceUrl || latestExisting?.sourceUrl || '',
  };

  const updatedOlderVersions = matchingVersions
    .filter((v) => v.isLatestVersion)
    .map((v) => ({ ...v, isLatestVersion: false }));

  const outcome = isUpdate ? 'updated' : 'new';

  const activity: ActivityRecord = {
    id: `act-${crypto.randomUUID()}`,
    batchId,
    timestamp: now,
    accountId: account.id,
    accountLabel: account.name,
    projectName: newProject.name,
    projectKey: newProject.projectKey,
    sourceUrl: newProject.sourceUrl || undefined,
    captureMode,
    result: outcome,
    versionNumber: newProject.versionNumber,
    attempts,
    reason: parsed.repairsApplied.length > 0 ? parsed.repairsApplied.join(' ') : undefined,
  };

  return {
    outcome,
    project: newProject,
    files: parsed.files,
    updatedOlderVersions,
    activity,
    warnings: parsed.warnings,
    repairsApplied: parsed.repairsApplied,
  };
}
