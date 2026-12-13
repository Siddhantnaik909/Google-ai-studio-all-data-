import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  AccountLabel,
  ActivityRecord,
  AppSettings,
  GitHubMapping,
  ProjectDraft,
  ProjectFileRecord,
  ProjectRecord,
} from '../types';
import { auth, db } from './googleAuth';
import {
  saveAccount,
  saveActivity,
  saveAppSettings,
  saveDraft,
  saveGitHubMapping,
  saveProjectsBatch,
} from './db';
import { createTextFileRecord } from './editorUtils';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: rawMessage,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function parseCloudSyncError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('Quota exceeded')) {
    return 'Cloud Firestore daily free-tier quota exceeded (resets at midnight Pacific). Local IndexedDB changes remain intact.';
  }
  try {
    const parsed = JSON.parse(msg) as Partial<FirestoreErrorInfo>;
    if (parsed?.error) {
      if (parsed.error.includes('Quota exceeded')) {
        return 'Cloud Firestore daily free-tier quota exceeded (resets at midnight Pacific). Local IndexedDB changes remain intact.';
      }
      return `${parsed.operationType ?? 'sync'} failed (${parsed.path ?? 'firestore'}): ${parsed.error}`;
    }
  } catch {
    // Plain error string
  }
  return msg;
}

export async function toSafeFirestoreDocId(rawKey: string): Promise<string> {
  if (/^[a-zA-Z0-9_-]{1,120}$/.test(rawKey)) {
    return rawKey;
  }
  const encoded = new TextEncoder().encode(rawKey);
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
  const hex = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `k_${hex.slice(0, 48)}`;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function buildCloudAccountDoc(ownerUid: string, acc: AccountLabel) {
  return stripUndefined({
    id: acc.id.slice(0, 128),
    ownerUid,
    name: (acc.name || 'Account').slice(0, 160),
    email: acc.email ? acc.email.slice(0, 256) : undefined,
    googleSub: acc.googleSub ? acc.googleSub.slice(0, 160) : undefined,
    avatarUrl: acc.avatarUrl ? acc.avatarUrl.slice(0, 1024) : undefined,
    verifiedAt: acc.verifiedAt ? acc.verifiedAt.slice(0, 64) : undefined,
    createdAt: (acc.createdAt || new Date().toISOString()).slice(0, 64),
    updatedAt: serverTimestamp(),
  });
}

function buildCloudProjectDoc(ownerUid: string, docId: string, p: ProjectRecord) {
  return stripUndefined({
    id: docId,
    ownerUid,
    projectKey: p.projectKey.slice(0, 320),
    versionNumber: Math.max(1, Number(p.versionNumber) || 1),
    isLatestVersion: Boolean(p.isLatestVersion),
    captureMode: (p.captureMode || 'zip-import').slice(0, 64),
    origin: p.origin,
    parentVersionId: p.parentVersionId ? p.parentVersionId.slice(0, 180) : undefined,
    publishedStatus: p.publishedStatus,
    publishedRepoUrl: p.publishedRepoUrl ? p.publishedRepoUrl.slice(0, 512) : undefined,
    publishedAt: p.publishedAt ? p.publishedAt.slice(0, 64) : undefined,
    name: (p.name || 'Untitled Project').slice(0, 200),
    accountId: (p.accountId || 'workspace').slice(0, 160),
    accountLabel: (p.accountLabel || 'Workspace').slice(0, 160),
    googleSub: p.googleSub ? p.googleSub.slice(0, 160) : undefined,
    originalZipFilename: (p.originalZipFilename || 'archive.zip').slice(0, 260),
    importedAt: (p.importedAt || new Date().toISOString()).slice(0, 64),
    lastVerifiedAt: (p.lastVerifiedAt || p.importedAt || new Date().toISOString()).slice(0, 64),
    framework: (p.framework || 'Unknown').slice(0, 120),
    fileCount: Math.max(0, Number(p.fileCount) || 0),
    totalSize: Math.max(0, Number(p.totalSize) || 0),
    contentHash: (p.contentHash || 'none').slice(0, 128),
    filePathsSignature: (p.filePathsSignature ?? []).slice(0, 500).map((s) => String(s).slice(0, 260)),
    notes: (p.notes ?? '').slice(0, 8000),
    sourceUrl: (p.sourceUrl ?? '').slice(0, 1024),
    deploymentUrl: (p.deploymentUrl ?? '').slice(0, 1024),
    linkedRepo: p.linkedRepo ? p.linkedRepo.slice(0, 260) : undefined,
    linkedBranch: p.linkedBranch ? p.linkedBranch.slice(0, 160) : undefined,
    metadataName: p.metadataName ? p.metadataName.slice(0, 200) : undefined,
    metadataDescription: p.metadataDescription ? p.metadataDescription.slice(0, 2000) : undefined,
    readmePath: p.readmePath ? p.readmePath.slice(0, 260) : undefined,
    readmePreview: p.readmePreview ? p.readmePreview.slice(0, 8000) : undefined,
    manifestPath: p.manifestPath ? p.manifestPath.slice(0, 260) : undefined,
    manifestPreview: p.manifestPreview ? p.manifestPreview.slice(0, 4000) : undefined,
    repairsApplied: p.repairsApplied ? p.repairsApplied.slice(0, 50).map((r) => String(r).slice(0, 240)) : undefined,
    geminiSummary: p.geminiSummary,
    updatedAt: serverTimestamp(),
  });
}

interface CloudSerializedFile {
  path: string;
  size: number;
  isBinary: boolean;
  sha256: string;
  textContent?: string;
}

function buildCloudDraftDoc(ownerUid: string, draftId: string, draft: ProjectDraft) {
  const MAX_FILES = 200;
  const MAX_TEXT_PER_FILE = 48_000;
  const MAX_TOTAL_BYTES = 750_000;

  let skippedBinaryOrLarge = false;
  let runningBytes = 0;
  const serializedFiles: CloudSerializedFile[] = [];

  for (const f of draft.files.slice(0, MAX_FILES)) {
    if (f.isBinary) {
      skippedBinaryOrLarge = true;
      serializedFiles.push({
        path: f.path.slice(0, 260),
        size: f.size,
        isBinary: true,
        sha256: f.sha256.slice(0, 128),
      });
      continue;
    }

    const text = f.textContent ?? '';
    if (text.length > MAX_TEXT_PER_FILE || runningBytes + text.length > MAX_TOTAL_BYTES) {
      skippedBinaryOrLarge = true;
      continue;
    }
    runningBytes += text.length;
    serializedFiles.push({
      path: f.path.slice(0, 260),
      size: f.size,
      isBinary: false,
      sha256: f.sha256.slice(0, 128),
      textContent: text,
    });
  }

  if (draft.files.length > MAX_FILES) {
    skippedBinaryOrLarge = true;
  }

  return stripUndefined({
    draftId,
    ownerUid,
    projectKey: draft.projectKey.slice(0, 320),
    baseProjectId: draft.baseProjectId.slice(0, 180),
    baseVersionNumber: Math.max(1, Number(draft.baseVersionNumber) || 1),
    baseContentHash: (draft.baseContentHash || '').slice(0, 128),
    updatedAtIso: (draft.updatedAt || new Date().toISOString()).slice(0, 64),
    fileCount: draft.files.length,
    skippedBinaryOrLarge,
    files: serializedFiles,
    virtualFolders: (draft.virtualFolders ?? []).slice(0, 100).map((vf) => vf.slice(0, 260)),
    updatedAt: serverTimestamp(),
  });
}

function buildCloudMappingDoc(ownerUid: string, mappingId: string, m: GitHubMapping) {
  return stripUndefined({
    mappingId,
    ownerUid,
    projectKey: m.projectKey.slice(0, 320),
    accountId: (m.accountId || 'workspace').slice(0, 160),
    accountLabel: (m.accountLabel || 'Workspace').slice(0, 160),
    projectName: (m.projectName || 'Project').slice(0, 200),
    sourceUrl: (m.sourceUrl ?? '').slice(0, 1024),
    repo: m.repo.slice(0, 260),
    branch: (m.branch || 'main').slice(0, 160),
    lastRemoteCommitSha: m.lastRemoteCommitSha?.slice(0, 128),
    lastRemoteTreeSha: m.lastRemoteTreeSha?.slice(0, 128),
    lastCheckedAt: m.lastCheckedAt?.slice(0, 64),
    lastPushedCommitSha: m.lastPushedCommitSha?.slice(0, 128),
    lastPushedAt: m.lastPushedAt?.slice(0, 64),
    syncStatus: m.syncStatus,
    verifiedSyncedAt: m.verifiedSyncedAt?.slice(0, 64),
    lastError: m.lastError?.slice(0, 1000),
    updatedAt: serverTimestamp(),
  });
}

function buildCloudActivityDoc(ownerUid: string, actId: string, a: ActivityRecord) {
  return stripUndefined({
    id: actId,
    ownerUid,
    timestamp: (a.timestamp || new Date().toISOString()).slice(0, 64),
    accountId: (a.accountId || 'workspace').slice(0, 160),
    accountLabel: (a.accountLabel || 'Workspace').slice(0, 160),
    projectName: (a.projectName || 'Activity').slice(0, 200),
    projectKey: (a.projectKey || actId).slice(0, 320),
    sourceUrl: a.sourceUrl?.slice(0, 1024),
    captureMode: (a.captureMode || 'zip-import').slice(0, 64),
    action: a.action?.slice(0, 64),
    result: (a.result || 'unchanged').slice(0, 64),
    versionNumber: a.versionNumber,
    attempts: Math.max(1, Number(a.attempts) || 1),
    reason: a.reason?.slice(0, 1000),
    updatedAt: serverTimestamp(),
  });
}

export async function cloudUpsertPrefs(uid: string, settings: AppSettings): Promise<void> {
  const path = `users/${uid}`;
  try {
    await setDoc(doc(db, 'users', uid), {
      ownerUid: uid,
      theme: settings.theme,
      defaultAccountId: (settings.defaultAccountId || '').slice(0, 160),
      refreshIntervalMinutes: settings.refreshIntervalMinutes,
      editorTabSize: settings.editorTabSize,
      autosaveDelayMs: settings.autosaveDelayMs,
      exportIncludeOlderVersions: Boolean(settings.exportIncludeOlderVersions),
      exportIncludeDrafts: Boolean(settings.exportIncludeDrafts),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function cloudUpsertAccount(uid: string, acc: AccountLabel): Promise<void> {
  const safeId = await toSafeFirestoreDocId(acc.id);
  const path = `users/${uid}/accounts/${safeId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'accounts', safeId), buildCloudAccountDoc(uid, { ...acc, id: safeId }));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function cloudDeleteAccount(uid: string, accountId: string): Promise<void> {
  const safeId = await toSafeFirestoreDocId(accountId);
  const path = `users/${uid}/accounts/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'accounts', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function cloudUpsertProject(uid: string, project: ProjectRecord): Promise<void> {
  const safeId = await toSafeFirestoreDocId(project.id);
  const path = `users/${uid}/projects/${safeId}`;
  try {
    await setDoc(
      doc(db, 'users', uid, 'projects', safeId),
      buildCloudProjectDoc(uid, safeId, project),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function cloudDeleteProject(uid: string, projectId: string): Promise<void> {
  const safeId = await toSafeFirestoreDocId(projectId);
  const path = `users/${uid}/projects/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function cloudUpsertDraft(uid: string, draft: ProjectDraft): Promise<void> {
  const draftId = await toSafeFirestoreDocId(draft.projectKey);
  const path = `users/${uid}/drafts/${draftId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'drafts', draftId), buildCloudDraftDoc(uid, draftId, draft));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function cloudDeleteDraft(uid: string, projectKey: string): Promise<void> {
  const draftId = await toSafeFirestoreDocId(projectKey);
  const path = `users/${uid}/drafts/${draftId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'drafts', draftId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function cloudUpsertMapping(uid: string, mapping: GitHubMapping): Promise<void> {
  const mappingId = await toSafeFirestoreDocId(mapping.projectKey);
  const path = `users/${uid}/githubMappings/${mappingId}`;
  try {
    await setDoc(
      doc(db, 'users', uid, 'githubMappings', mappingId),
      buildCloudMappingDoc(uid, mappingId, mapping),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function cloudDeleteMapping(uid: string, projectKey: string): Promise<void> {
  const mappingId = await toSafeFirestoreDocId(projectKey);
  const path = `users/${uid}/githubMappings/${mappingId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'githubMappings', mappingId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function cloudAddActivity(uid: string, activity: ActivityRecord): Promise<void> {
  const actId = await toSafeFirestoreDocId(activity.id);
  const path = `users/${uid}/activities/${actId}`;
  try {
    await setDoc(
      doc(db, 'users', uid, 'activities', actId),
      buildCloudActivityDoc(uid, actId, activity),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function cloudClearActivities(uid: string): Promise<void> {
  const path = `users/${uid}/activities`;
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'activities'), where('ownerUid', '==', uid), limit(250)),
    );
    await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export interface CloudReconcileResult {
  accounts: AccountLabel[];
  projects: ProjectRecord[];
  drafts: ProjectDraft[];
  mappings: GitHubMapping[];
  activities: ActivityRecord[];
  settings: AppSettings;
  pushedUpCount: number;
  pulledDownCount: number;
  syncedAt: string;
}

/**
 * Bidirectional non-destructive reconciliation between IndexedDB and Cloud Firestore:
 * - Any local account/project/draft/mapping/activity absent remotely is synced up.
 * - Any remote item absent locally (or newer remotely) is merged down cleanly into IndexedDB.
 */
export async function syncWorkspaceWithFirestore(
  uid: string,
  localState: {
    accounts: AccountLabel[];
    projects: ProjectRecord[];
    drafts: ProjectDraft[];
    mappings: GitHubMapping[];
    activities: ActivityRecord[];
    settings: AppSettings;
  },
): Promise<CloudReconcileResult> {
  let pushedUpCount = 0;
  let pulledDownCount = 0;

  // 1. User Prefs
  const prefsPath = `users/${uid}`;
  let mergedSettings = localState.settings;
  try {
    const prefsSnap = await getDoc(doc(db, 'users', uid));
    if (prefsSnap.exists()) {
      const r = prefsSnap.data();
      mergedSettings = {
        theme: r.theme === 'dark' ? 'dark' : 'light',
        defaultAccountId: typeof r.defaultAccountId === 'string' ? r.defaultAccountId : localState.settings.defaultAccountId,
        refreshIntervalMinutes: ([0, 15, 30, 60, 360].includes(r.refreshIntervalMinutes)
          ? r.refreshIntervalMinutes
          : localState.settings.refreshIntervalMinutes) as AppSettings['refreshIntervalMinutes'],
        editorTabSize: r.editorTabSize === 4 ? 4 : 2,
        autosaveDelayMs: ([350, 1000, 2000].includes(r.autosaveDelayMs)
          ? r.autosaveDelayMs
          : localState.settings.autosaveDelayMs) as AppSettings['autosaveDelayMs'],
        exportIncludeOlderVersions:
          typeof r.exportIncludeOlderVersions === 'boolean'
            ? r.exportIncludeOlderVersions
            : localState.settings.exportIncludeOlderVersions,
        exportIncludeDrafts:
          typeof r.exportIncludeDrafts === 'boolean'
            ? r.exportIncludeDrafts
            : localState.settings.exportIncludeDrafts,
      };
      await saveAppSettings(mergedSettings);
    } else {
      await cloudUpsertPrefs(uid, localState.settings);
      pushedUpCount++;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, prefsPath);
  }

  // 2. Accounts
  const accountsPath = `users/${uid}/accounts`;
  let remoteAccounts: AccountLabel[] = [];
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'accounts'), where('ownerUid', '==', uid), limit(50)),
    );
    remoteAccounts = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.id,
        name: data.name,
        email: data.email,
        googleSub: data.googleSub,
        avatarUrl: data.avatarUrl,
        verifiedAt: data.verifiedAt,
        createdAt: data.createdAt,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, accountsPath);
  }

  const accountMap = new Map<string, AccountLabel>(localState.accounts.map((a) => [a.id, a]));
  for (const remoteAcc of remoteAccounts) {
    const localAcc = accountMap.get(remoteAcc.id);
    if (!localAcc) {
      accountMap.set(remoteAcc.id, remoteAcc);
      await saveAccount(remoteAcc);
      pulledDownCount++;
    } else if (!localAcc.googleSub && remoteAcc.googleSub) {
      accountMap.set(remoteAcc.id, remoteAcc);
      await saveAccount(remoteAcc);
      pulledDownCount++;
    }
  }
  const remoteAccountIds = new Set(remoteAccounts.map((a) => a.id));
  for (const localAcc of localState.accounts) {
    if (!remoteAccountIds.has(localAcc.id)) {
      await cloudUpsertAccount(uid, localAcc);
      pushedUpCount++;
    }
  }

  // 3. Projects
  const projectsPath = `users/${uid}/projects`;
  let remoteProjects: ProjectRecord[] = [];
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'projects'), where('ownerUid', '==', uid), limit(250)),
    );
    remoteProjects = snap.docs.map((d) => {
      const r = d.data();
      return {
        id: r.id,
        projectKey: r.projectKey,
        versionNumber: r.versionNumber,
        isLatestVersion: Boolean(r.isLatestVersion),
        captureMode: r.captureMode,
        origin: r.origin,
        parentVersionId: r.parentVersionId,
        publishedStatus: r.publishedStatus,
        publishedRepoUrl: r.publishedRepoUrl,
        publishedAt: r.publishedAt,
        name: r.name,
        accountId: r.accountId,
        accountLabel: r.accountLabel,
        googleSub: r.googleSub,
        originalZipFilename: r.originalZipFilename,
        importedAt: r.importedAt,
        lastVerifiedAt: r.lastVerifiedAt,
        framework: r.framework,
        fileCount: r.fileCount,
        totalSize: r.totalSize,
        contentHash: r.contentHash,
        filePathsSignature: Array.isArray(r.filePathsSignature) ? r.filePathsSignature : [],
        notes: r.notes ?? '',
        sourceUrl: r.sourceUrl ?? '',
        deploymentUrl: r.deploymentUrl ?? '',
        linkedRepo: r.linkedRepo,
        linkedBranch: r.linkedBranch,
        metadataName: r.metadataName,
        metadataDescription: r.metadataDescription,
        readmePath: r.readmePath,
        readmePreview: r.readmePreview,
        manifestPath: r.manifestPath,
        manifestPreview: r.manifestPreview,
        repairsApplied: r.repairsApplied,
        geminiSummary: r.geminiSummary,
      } as ProjectRecord;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, projectsPath);
  }

  const projectMap = new Map<string, ProjectRecord>(localState.projects.map((p) => [p.id, p]));
  const pulledProjectsToPersist: ProjectRecord[] = [];
  for (const rp of remoteProjects) {
    if (!projectMap.has(rp.id)) {
      projectMap.set(rp.id, rp);
      pulledProjectsToPersist.push(rp);
      pulledDownCount++;
    }
  }
  if (pulledProjectsToPersist.length > 0) {
    await saveProjectsBatch(pulledProjectsToPersist);
  }
  const remoteProjectIds = new Set(remoteProjects.map((p) => p.id));
  for (const lp of localState.projects) {
    const safeId = await toSafeFirestoreDocId(lp.id);
    if (!remoteProjectIds.has(lp.id) && !remoteProjectIds.has(safeId)) {
      await cloudUpsertProject(uid, lp);
      pushedUpCount++;
    }
  }

  // 4. Drafts (sync text edits safely across devices)
  const draftsPath = `users/${uid}/drafts`;
  let remoteDraftsRaw: Array<{
    projectKey: string;
    baseProjectId: string;
    baseVersionNumber: number;
    baseContentHash: string;
    updatedAtIso: string;
    files: CloudSerializedFile[];
    virtualFolders: string[];
  }> = [];
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'drafts'), where('ownerUid', '==', uid), limit(100)),
    );
    remoteDraftsRaw = snap.docs.map((d) => {
      const r = d.data();
      return {
        projectKey: r.projectKey,
        baseProjectId: r.baseProjectId,
        baseVersionNumber: r.baseVersionNumber,
        baseContentHash: r.baseContentHash ?? '',
        updatedAtIso: r.updatedAtIso,
        files: Array.isArray(r.files) ? (r.files as CloudSerializedFile[]) : [],
        virtualFolders: Array.isArray(r.virtualFolders) ? (r.virtualFolders as string[]) : [],
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, draftsPath);
  }

  const draftMap = new Map<string, ProjectDraft>(localState.drafts.map((d) => [d.projectKey, d]));
  for (const rd of remoteDraftsRaw) {
    const existingLocal = draftMap.get(rd.projectKey);
    const shouldPullRemote =
      !existingLocal || rd.updatedAtIso.localeCompare(existingLocal.updatedAt) > 0;
    if (shouldPullRemote) {
      const rebuiltFiles: ProjectFileRecord[] = [];
      for (const rf of rd.files) {
        if (!rf.isBinary) {
          rebuiltFiles.push(await createTextFileRecord(rf.path, rf.textContent ?? ''));
        } else {
          const matchingLocalBinary = existingLocal?.files.find(
            (lf) => lf.path === rf.path && lf.isBinary,
          );
          if (matchingLocalBinary) {
            rebuiltFiles.push(matchingLocalBinary);
          }
        }
      }
      const reconstructed: ProjectDraft = {
        projectKey: rd.projectKey,
        baseProjectId: rd.baseProjectId,
        baseVersionNumber: rd.baseVersionNumber,
        baseContentHash: rd.baseContentHash,
        files: rebuiltFiles,
        virtualFolders: rd.virtualFolders,
        updatedAt: rd.updatedAtIso,
      };
      draftMap.set(rd.projectKey, reconstructed);
      await saveDraft(reconstructed);
      pulledDownCount++;
    }
  }
  for (const ld of localState.drafts) {
    const matchRemote = remoteDraftsRaw.find((r) => r.projectKey === ld.projectKey);
    if (!matchRemote || ld.updatedAt.localeCompare(matchRemote.updatedAtIso) > 0) {
      await cloudUpsertDraft(uid, ld);
      pushedUpCount++;
    }
  }

  // 5. GitHub Mappings
  const mappingsPath = `users/${uid}/githubMappings`;
  let remoteMappings: GitHubMapping[] = [];
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'githubMappings'), where('ownerUid', '==', uid), limit(150)),
    );
    remoteMappings = snap.docs.map((d) => {
      const r = d.data();
      return {
        projectKey: r.projectKey,
        accountId: r.accountId,
        accountLabel: r.accountLabel,
        projectName: r.projectName,
        sourceUrl: r.sourceUrl ?? '',
        repo: r.repo,
        branch: r.branch,
        lastRemoteCommitSha: r.lastRemoteCommitSha,
        lastRemoteTreeSha: r.lastRemoteTreeSha,
        lastCheckedAt: r.lastCheckedAt,
        lastPushedCommitSha: r.lastPushedCommitSha,
        lastPushedAt: r.lastPushedAt,
        syncStatus: r.syncStatus,
        verifiedSyncedAt: r.verifiedSyncedAt,
        lastError: r.lastError,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, mappingsPath);
  }

  const mappingMap = new Map<string, GitHubMapping>(localState.mappings.map((m) => [m.projectKey, m]));
  for (const rm of remoteMappings) {
    if (!mappingMap.has(rm.projectKey)) {
      mappingMap.set(rm.projectKey, rm);
      await saveGitHubMapping(rm);
      pulledDownCount++;
    }
  }
  const remoteMappingKeys = new Set(remoteMappings.map((m) => m.projectKey));
  for (const lm of localState.mappings) {
    if (!remoteMappingKeys.has(lm.projectKey)) {
      await cloudUpsertMapping(uid, lm);
      pushedUpCount++;
    }
  }

  // 6. Activities (pull missing recent logs, push recent local up to 25 newest if missing)
  const activitiesPath = `users/${uid}/activities`;
  let remoteActivities: ActivityRecord[] = [];
  try {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'activities'), where('ownerUid', '==', uid), limit(100)),
    );
    remoteActivities = snap.docs.map((d) => {
      const r = d.data();
      return {
        id: r.id,
        timestamp: r.timestamp,
        accountId: r.accountId,
        accountLabel: r.accountLabel,
        projectName: r.projectName,
        projectKey: r.projectKey,
        sourceUrl: r.sourceUrl,
        captureMode: r.captureMode,
        action: r.action,
        result: r.result,
        versionNumber: r.versionNumber,
        attempts: r.attempts,
        reason: r.reason,
      } as ActivityRecord;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, activitiesPath);
  }

  const activityMap = new Map<string, ActivityRecord>(localState.activities.map((a) => [a.id, a]));
  for (const ra of remoteActivities) {
    if (!activityMap.has(ra.id)) {
      activityMap.set(ra.id, ra);
      await saveActivity(ra);
      pulledDownCount++;
    }
  }
  const remoteActivityIds = new Set(remoteActivities.map((a) => a.id));
  for (const la of localState.activities.slice(0, 25)) {
    const safeId = await toSafeFirestoreDocId(la.id);
    if (!remoteActivityIds.has(la.id) && !remoteActivityIds.has(safeId)) {
      await cloudAddActivity(uid, la);
      pushedUpCount++;
    }
  }

  return {
    accounts: Array.from(accountMap.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    projects: Array.from(projectMap.values()).sort((a, b) => b.importedAt.localeCompare(a.importedAt)),
    drafts: Array.from(draftMap.values()),
    mappings: Array.from(mappingMap.values()),
    activities: Array.from(activityMap.values()).sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    settings: mergedSettings,
    pushedUpCount,
    pulledDownCount,
    syncedAt: new Date().toISOString(),
  };
}
