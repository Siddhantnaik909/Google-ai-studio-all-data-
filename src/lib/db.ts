import {
  AccountLabel,
  ActivityRecord,
  AppSettings,
  CaptureBatchSummary,
  GitHubMapping,
  ProjectAttachment,
  ProjectDraft,
  ProjectFileRecord,
  ProjectRecord,
} from '../types';

export const DB_NAME = 'ai_studio_project_collector_v1';
export const DB_VERSION = 4;

const STORE_ACCOUNTS = 'accounts';
const STORE_PROJECTS = 'projects';
const STORE_PROJECT_FILES = 'projectFiles';
const STORE_ATTACHMENTS = 'attachments';
const STORE_ACTIVITY = 'activityLogs';
const STORE_BATCHES = 'captureBatches';
const STORE_DRAFTS = 'projectDrafts';
const STORE_META = 'meta';
const STORE_GITHUB_MAPPINGS = 'githubMappings';

const META_SETTINGS_KEY = 'app_settings';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'light',
  defaultAccountId: '',
  refreshIntervalMinutes: 0,
  editorTabSize: 2,
  autosaveDelayMs: 350,
  exportIncludeOlderVersions: false,
  exportIncludeDrafts: true,
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_ACCOUNTS)) {
        db.createObjectStore(STORE_ACCOUNTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PROJECT_FILES)) {
        db.createObjectStore(STORE_PROJECT_FILES, { keyPath: 'projectId' });
      }
      if (!db.objectStoreNames.contains(STORE_ATTACHMENTS)) {
        const store = db.createObjectStore(STORE_ATTACHMENTS, { keyPath: 'id' });
        store.createIndex('byProjectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ACTIVITY)) {
        db.createObjectStore(STORE_ACTIVITY, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BATCHES)) {
        db.createObjectStore(STORE_BATCHES, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        db.createObjectStore(STORE_DRAFTS, { keyPath: 'projectKey' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_GITHUB_MAPPINGS)) {
        db.createObjectStore(STORE_GITHUB_MAPPINGS, { keyPath: 'projectKey' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });

  return dbPromise;
}

function runTx<T>(
  storeNames: string | string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => Promise<T> | IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        let result: T;

        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction error'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));

        const res = executor(tx);
        if (res instanceof IDBRequest) {
          res.onsuccess = () => {
            result = res.result;
          };
          res.onerror = () => reject(res.error ?? new Error('IndexedDB request failed'));
        } else {
          res
            .then((val) => {
              result = val;
            })
            .catch(reject);
        }
      }),
  );
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

/**
 * Non-destructive account hydration: preserves ALL existing user accounts, labels,
 * projects, versions, and associations across schema updates.
 * On a completely empty workspace, does not fabricate signed-in Google accounts.
 */
export async function initializeWorkspaceAccounts(): Promise<AccountLabel[]> {
  return getAllAccounts();
}

export async function getAllAccounts(): Promise<AccountLabel[]> {
  const list = await runTx<AccountLabel[]>(STORE_ACCOUNTS, 'readonly', (tx) =>
    tx.objectStore(STORE_ACCOUNTS).getAll(),
  );
  return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function saveAccount(account: AccountLabel): Promise<void> {
  await runTx(STORE_ACCOUNTS, 'readwrite', (tx) =>
    tx.objectStore(STORE_ACCOUNTS).put(account),
  );
}

export async function deleteAccount(accountId: string): Promise<void> {
  await runTx(STORE_ACCOUNTS, 'readwrite', (tx) =>
    tx.objectStore(STORE_ACCOUNTS).delete(accountId),
  );
}

export async function getAllProjects(): Promise<ProjectRecord[]> {
  const raw = await runTx<ProjectRecord[]>(STORE_PROJECTS, 'readonly', (tx) =>
    tx.objectStore(STORE_PROJECTS).getAll(),
  );
  const list = raw.map((p) => ({
    ...p,
    projectKey: p.projectKey || `${p.accountId}::legacy::${p.name.toLowerCase()}`,
    versionNumber: p.versionNumber ?? 1,
    isLatestVersion: p.isLatestVersion ?? true,
    captureMode: p.captureMode ?? 'zip-import',
    origin: p.origin ?? (p.captureMode === 'local-edit' ? 'edited' : 'captured'),
    publishedStatus: p.publishedStatus ?? 'local-only',
    lastVerifiedAt: p.lastVerifiedAt || p.importedAt,
  }));
  return list.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
}

export async function saveProject(project: ProjectRecord): Promise<void> {
  await runTx(STORE_PROJECTS, 'readwrite', (tx) =>
    tx.objectStore(STORE_PROJECTS).put(project),
  );
}

export async function saveProjectsBatch(projects: ProjectRecord[]): Promise<void> {
  if (projects.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(STORE_PROJECTS, 'readwrite');
  const store = tx.objectStore(STORE_PROJECTS);
  for (const p of projects) {
    store.put(p);
  }
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save projects'));
  });
}

export async function deleteProjectAndRelated(projectId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([STORE_PROJECTS, STORE_PROJECT_FILES, STORE_ATTACHMENTS], 'readwrite');
  tx.objectStore(STORE_PROJECTS).delete(projectId);
  tx.objectStore(STORE_PROJECT_FILES).delete(projectId);

  const attachmentStore = tx.objectStore(STORE_ATTACHMENTS);
  const index = attachmentStore.index('byProjectId');
  const keys = await requestToPromise(index.getAllKeys(projectId));
  for (const key of keys) {
    attachmentStore.delete(key);
  }

  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to delete project'));
  });
}

export async function saveProjectFiles(projectId: string, files: ProjectFileRecord[]): Promise<void> {
  await runTx(STORE_PROJECT_FILES, 'readwrite', (tx) =>
    tx.objectStore(STORE_PROJECT_FILES).put({ projectId, files }),
  );
}

export async function getProjectFiles(projectId: string): Promise<ProjectFileRecord[]> {
  const record = await runTx<{ projectId: string; files: ProjectFileRecord[] } | undefined>(
    STORE_PROJECT_FILES,
    'readonly',
    (tx) => tx.objectStore(STORE_PROJECT_FILES).get(projectId),
  );
  return record?.files ?? [];
}

export async function getAllAttachments(): Promise<ProjectAttachment[]> {
  return runTx<ProjectAttachment[]>(STORE_ATTACHMENTS, 'readonly', (tx) =>
    tx.objectStore(STORE_ATTACHMENTS).getAll(),
  );
}

export async function getAttachmentsForProject(projectId: string): Promise<ProjectAttachment[]> {
  return runTx<ProjectAttachment[]>(STORE_ATTACHMENTS, 'readonly', (tx) =>
    tx.objectStore(STORE_ATTACHMENTS).index('byProjectId').getAll(projectId),
  );
}

export async function saveAttachment(attachment: ProjectAttachment): Promise<void> {
  await runTx(STORE_ATTACHMENTS, 'readwrite', (tx) =>
    tx.objectStore(STORE_ATTACHMENTS).put(attachment),
  );
}

export async function deleteAttachment(attachmentId: string): Promise<void> {
  await runTx(STORE_ATTACHMENTS, 'readwrite', (tx) =>
    tx.objectStore(STORE_ATTACHMENTS).delete(attachmentId),
  );
}

export async function getAllActivity(): Promise<ActivityRecord[]> {
  const list = await runTx<ActivityRecord[]>(STORE_ACTIVITY, 'readonly', (tx) =>
    tx.objectStore(STORE_ACTIVITY).getAll(),
  );
  return list.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export async function saveActivity(record: ActivityRecord): Promise<void> {
  await runTx(STORE_ACTIVITY, 'readwrite', (tx) =>
    tx.objectStore(STORE_ACTIVITY).put(record),
  );
}

export async function clearActivityLogs(): Promise<void> {
  await runTx(STORE_ACTIVITY, 'readwrite', (tx) =>
    tx.objectStore(STORE_ACTIVITY).clear(),
  );
}

export async function getAllCaptureBatches(): Promise<CaptureBatchSummary[]> {
  const list = await runTx<CaptureBatchSummary[]>(STORE_BATCHES, 'readonly', (tx) =>
    tx.objectStore(STORE_BATCHES).getAll(),
  );
  return list.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

export async function saveCaptureBatch(batch: CaptureBatchSummary): Promise<void> {
  await runTx(STORE_BATCHES, 'readwrite', (tx) =>
    tx.objectStore(STORE_BATCHES).put(batch),
  );
}

export async function getAllDrafts(): Promise<ProjectDraft[]> {
  return runTx<ProjectDraft[]>(STORE_DRAFTS, 'readonly', (tx) =>
    tx.objectStore(STORE_DRAFTS).getAll(),
  );
}

export async function getDraft(projectKey: string): Promise<ProjectDraft | undefined> {
  return runTx<ProjectDraft | undefined>(STORE_DRAFTS, 'readonly', (tx) =>
    tx.objectStore(STORE_DRAFTS).get(projectKey),
  );
}

export async function saveDraft(draft: ProjectDraft): Promise<void> {
  await runTx(STORE_DRAFTS, 'readwrite', (tx) =>
    tx.objectStore(STORE_DRAFTS).put(draft),
  );
}

export async function deleteDraft(projectKey: string): Promise<void> {
  await runTx(STORE_DRAFTS, 'readwrite', (tx) =>
    tx.objectStore(STORE_DRAFTS).delete(projectKey),
  );
}

export async function getAllGitHubMappings(): Promise<GitHubMapping[]> {
  return runTx<GitHubMapping[]>(STORE_GITHUB_MAPPINGS, 'readonly', (tx) =>
    tx.objectStore(STORE_GITHUB_MAPPINGS).getAll(),
  );
}

export async function getGitHubMapping(projectKey: string): Promise<GitHubMapping | undefined> {
  return runTx<GitHubMapping | undefined>(STORE_GITHUB_MAPPINGS, 'readonly', (tx) =>
    tx.objectStore(STORE_GITHUB_MAPPINGS).get(projectKey),
  );
}

export async function saveGitHubMapping(mapping: GitHubMapping): Promise<void> {
  await runTx(STORE_GITHUB_MAPPINGS, 'readwrite', (tx) =>
    tx.objectStore(STORE_GITHUB_MAPPINGS).put(mapping),
  );
}

export async function deleteGitHubMapping(projectKey: string): Promise<void> {
  await runTx(STORE_GITHUB_MAPPINGS, 'readwrite', (tx) =>
    tx.objectStore(STORE_GITHUB_MAPPINGS).delete(projectKey),
  );
}

export async function getMetaValue<T = unknown>(key: string): Promise<T | undefined> {
  const row = await runTx<{ key: string; value: T } | undefined>(STORE_META, 'readonly', (tx) =>
    tx.objectStore(STORE_META).get(key),
  );
  return row?.value;
}

export async function setMetaValue<T = unknown>(key: string, value: T): Promise<void> {
  await runTx(STORE_META, 'readwrite', (tx) =>
    tx.objectStore(STORE_META).put({ key, value }),
  );
}

export async function getAppSettings(): Promise<AppSettings> {
  const saved = await getMetaValue<Partial<AppSettings>>(META_SETTINGS_KEY);
  return {
    ...DEFAULT_APP_SETTINGS,
    ...(saved ?? {}),
  };
}

export async function saveAppSettings(settings: AppSettings): Promise<void> {
  await setMetaValue(META_SETTINGS_KEY, settings);
}

export interface StorageUsageSummary {
  usageBytes: number | null;
  quotaBytes: number | null;
  counts: {
    accounts: number;
    projects: number;
    drafts: number;
    attachments: number;
    mappings: number;
    activities: number;
  };
}

export async function getStorageUsageSummary(): Promise<StorageUsageSummary> {
  const db = await openDb();
  const tx = db.transaction(
    [
      STORE_ACCOUNTS,
      STORE_PROJECTS,
      STORE_DRAFTS,
      STORE_ATTACHMENTS,
      STORE_GITHUB_MAPPINGS,
      STORE_ACTIVITY,
    ],
    'readonly',
  );

  const [accounts, projects, drafts, attachments, mappings, activities] = await Promise.all([
    requestToPromise(tx.objectStore(STORE_ACCOUNTS).count()),
    requestToPromise(tx.objectStore(STORE_PROJECTS).count()),
    requestToPromise(tx.objectStore(STORE_DRAFTS).count()),
    requestToPromise(tx.objectStore(STORE_ATTACHMENTS).count()),
    requestToPromise(tx.objectStore(STORE_GITHUB_MAPPINGS).count()),
    requestToPromise(tx.objectStore(STORE_ACTIVITY).count()),
  ]);

  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage ?? null;
      quotaBytes = est.quota ?? null;
    } catch {
      // ignore if blocked
    }
  }

  return {
    usageBytes,
    quotaBytes,
    counts: { accounts, projects, drafts, attachments, mappings, activities },
  };
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

interface SerializedFileRecord {
  path: string;
  size: number;
  isBinary: boolean;
  sha256: string;
  contentBase64: string;
  textContent?: string;
}

interface SerializedAttachment {
  id: string;
  projectId: string;
  name: string;
  kind: ProjectAttachment['kind'];
  mimeType: string;
  size: number;
  createdAt: string;
  dataBase64: string;
  textPreview?: string;
}

export interface WorkspaceBackupPayload {
  schemaVersion: '3.0';
  exportedAt: string;
  accounts: AccountLabel[];
  projects: ProjectRecord[];
  projectFiles: Array<{ projectId: string; files: SerializedFileRecord[] }>;
  attachments: SerializedAttachment[];
  drafts: Array<Omit<ProjectDraft, 'files'> & { files: SerializedFileRecord[] }>;
  githubMappings: GitHubMapping[];
  activities: ActivityRecord[];
  settings: AppSettings;
}

export async function exportWorkspaceBackupJson(): Promise<string> {
  const db = await openDb();
  const tx = db.transaction(
    [
      STORE_ACCOUNTS,
      STORE_PROJECTS,
      STORE_PROJECT_FILES,
      STORE_ATTACHMENTS,
      STORE_DRAFTS,
      STORE_GITHUB_MAPPINGS,
      STORE_ACTIVITY,
    ],
    'readonly',
  );

  const [accounts, projects, rawProjectFiles, rawAttachments, rawDrafts, githubMappings, activities, settings] =
    await Promise.all([
      requestToPromise(tx.objectStore(STORE_ACCOUNTS).getAll()) as Promise<AccountLabel[]>,
      requestToPromise(tx.objectStore(STORE_PROJECTS).getAll()) as Promise<ProjectRecord[]>,
      requestToPromise(tx.objectStore(STORE_PROJECT_FILES).getAll()) as Promise<
        Array<{ projectId: string; files: ProjectFileRecord[] }>
      >,
      requestToPromise(tx.objectStore(STORE_ATTACHMENTS).getAll()) as Promise<ProjectAttachment[]>,
      requestToPromise(tx.objectStore(STORE_DRAFTS).getAll()) as Promise<ProjectDraft[]>,
      requestToPromise(tx.objectStore(STORE_GITHUB_MAPPINGS).getAll()) as Promise<GitHubMapping[]>,
      requestToPromise(tx.objectStore(STORE_ACTIVITY).getAll()) as Promise<ActivityRecord[]>,
      getAppSettings(),
    ]);

  const serializeFile = (f: ProjectFileRecord): SerializedFileRecord => ({
    path: f.path,
    size: f.size,
    isBinary: f.isBinary,
    sha256: f.sha256,
    contentBase64: uint8ToBase64(f.contentBytes),
    textContent: f.textContent,
  });

  const payload: WorkspaceBackupPayload = {
    schemaVersion: '3.0',
    exportedAt: new Date().toISOString(),
    accounts,
    projects,
    projectFiles: rawProjectFiles.map((pf) => ({
      projectId: pf.projectId,
      files: pf.files.map(serializeFile),
    })),
    attachments: rawAttachments.map((att) => ({
      id: att.id,
      projectId: att.projectId,
      name: att.name,
      kind: att.kind,
      mimeType: att.mimeType,
      size: att.size,
      createdAt: att.createdAt,
      dataBase64: uint8ToBase64(att.data),
      textPreview: att.textPreview,
    })),
    drafts: rawDrafts.map((d) => ({
      ...d,
      files: d.files.map(serializeFile),
    })),
    githubMappings,
    activities,
    settings,
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Non-destructive restore: merges accounts, projects, files, drafts, GitHub mappings,
 * activity logs, and settings into IndexedDB without wiping existing records or touching secrets.
 */
export async function importWorkspaceBackupJson(
  rawJson: string,
): Promise<{
  accountsRestored: number;
  projectsRestored: number;
  draftsRestored: number;
  mappingsRestored: number;
}> {
  let parsed: Partial<WorkspaceBackupPayload>;
  try {
    parsed = JSON.parse(rawJson) as Partial<WorkspaceBackupPayload>;
  } catch {
    throw new Error('Invalid JSON backup file.');
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.projects)) {
    throw new Error('Backup file is missing required workspace collections.');
  }

  const deserializeFile = (f: SerializedFileRecord): ProjectFileRecord => ({
    path: f.path,
    size: f.size,
    isBinary: Boolean(f.isBinary),
    sha256: f.sha256,
    contentBytes: base64ToUint8(f.contentBase64),
    textContent: f.textContent,
  });

  const db = await openDb();
  const tx = db.transaction(
    [
      STORE_ACCOUNTS,
      STORE_PROJECTS,
      STORE_PROJECT_FILES,
      STORE_ATTACHMENTS,
      STORE_DRAFTS,
      STORE_GITHUB_MAPPINGS,
      STORE_ACTIVITY,
      STORE_META,
    ],
    'readwrite',
  );

  const accounts = Array.isArray(parsed.accounts) ? parsed.accounts : [];
  const projects = Array.isArray(parsed.projects) ? parsed.projects : [];
  const projectFiles = Array.isArray(parsed.projectFiles) ? parsed.projectFiles : [];
  const attachments = Array.isArray(parsed.attachments) ? parsed.attachments : [];
  const drafts = Array.isArray(parsed.drafts) ? parsed.drafts : [];
  const githubMappings = Array.isArray(parsed.githubMappings) ? parsed.githubMappings : [];
  const activities = Array.isArray(parsed.activities) ? parsed.activities : [];

  for (const acc of accounts) {
    tx.objectStore(STORE_ACCOUNTS).put(acc);
  }
  for (const proj of projects) {
    tx.objectStore(STORE_PROJECTS).put(proj);
  }
  for (const pf of projectFiles) {
    tx.objectStore(STORE_PROJECT_FILES).put({
      projectId: pf.projectId,
      files: Array.isArray(pf.files) ? pf.files.map(deserializeFile) : [],
    });
  }
  for (const att of attachments) {
    tx.objectStore(STORE_ATTACHMENTS).put({
      id: att.id,
      projectId: att.projectId,
      name: att.name,
      kind: att.kind,
      mimeType: att.mimeType,
      size: att.size,
      createdAt: att.createdAt,
      data: base64ToUint8(att.dataBase64),
      textPreview: att.textPreview,
    });
  }
  for (const d of drafts) {
    tx.objectStore(STORE_DRAFTS).put({
      ...d,
      files: Array.isArray(d.files) ? d.files.map(deserializeFile) : [],
    });
  }
  for (const m of githubMappings) {
    tx.objectStore(STORE_GITHUB_MAPPINGS).put(m);
  }
  for (const a of activities) {
    tx.objectStore(STORE_ACTIVITY).put(a);
  }
  if (parsed.settings) {
    tx.objectStore(STORE_META).put({
      key: META_SETTINGS_KEY,
      value: {
        ...DEFAULT_APP_SETTINGS,
        ...parsed.settings,
      },
    });
  }

  return new Promise((resolve, reject) => {
    tx.oncomplete = () =>
      resolve({
        accountsRestored: accounts.length,
        projectsRestored: projects.length,
        draftsRestored: drafts.length,
        mappingsRestored: githubMappings.length,
      });
    tx.onerror = () => reject(tx.error ?? new Error('Failed to restore workspace backup.'));
  });
}
