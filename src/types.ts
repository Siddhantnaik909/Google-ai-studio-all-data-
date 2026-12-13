export interface AccountLabel {
  id: string;
  name: string;
  email?: string;
  googleSub?: string;
  avatarUrl?: string;
  verifiedAt?: string;
  createdAt: string;
}

export interface SignedInGoogleProfile {
  googleSub: string;
  name: string;
  email: string;
  avatarUrl: string;
  signedInAt: string;
}

export type AttachmentKind = 'prompt' | 'screenshot' | 'dataset' | 'other';

export interface ProjectAttachment {
  id: string;
  projectId: string;
  name: string;
  kind: AttachmentKind;
  mimeType: string;
  size: number;
  createdAt: string;
  data: Uint8Array;
  textPreview?: string;
}

export interface ProjectFileRecord {
  path: string;
  size: number;
  isBinary: boolean;
  sha256: string;
  contentBytes: Uint8Array;
  textContent?: string;
}

export interface GeminiProjectSummary {
  projectId: string;
  purpose: string;
  keyFeatures: string[];
  stackAndDependencies: string[];
  citedFiles: string[];
  unknowns: string[];
  generatedAt: string;
}

export type CaptureMode =
  | 'zip-import'
  | 'github-refresh'
  | 'local-edit'
  | 'manual'
  | 'fixture'
  | 'extension';

export interface ProjectRecord {
  id: string;
  projectKey: string;
  versionNumber: number;
  isLatestVersion: boolean;
  captureMode: CaptureMode;
  origin?: 'captured' | 'edited';
  parentVersionId?: string;
  publishedStatus?: 'local-only' | 'published-github';
  publishedRepoUrl?: string;
  publishedAt?: string;
  name: string;
  accountId: string;
  accountLabel: string;
  googleSub?: string;
  originalZipFilename: string;
  importedAt: string;
  lastVerifiedAt: string;
  framework: string;
  fileCount: number;
  totalSize: number;
  contentHash: string;
  filePathsSignature: string[];
  notes: string;
  sourceUrl: string;
  deploymentUrl: string;
  linkedRepo?: string;
  linkedBranch?: string;
  metadataName?: string;
  metadataDescription?: string;
  readmePath?: string;
  readmePreview?: string;
  manifestPath?: string;
  manifestPreview?: string;
  repairsApplied?: string[];
  geminiSummary?: GeminiProjectSummary;
}

export interface ProjectDraft {
  projectKey: string;
  baseProjectId: string;
  baseVersionNumber: number;
  baseContentHash: string;
  files: ProjectFileRecord[];
  virtualFolders: string[];
  updatedAt: string;
}

export type GitHubSyncStatus =
  | 'linked'
  | 'waiting-ai-studio-pull'
  | 'verified'
  | 'conflict';

export interface GitHubMapping {
  projectKey: string;
  accountId: string;
  accountLabel: string;
  projectName: string;
  sourceUrl: string;
  repo: string;
  branch: string;
  lastRemoteCommitSha?: string;
  lastRemoteTreeSha?: string;
  lastCheckedAt?: string;
  lastPushedCommitSha?: string;
  lastPushedAt?: string;
  syncStatus: GitHubSyncStatus;
  verifiedSyncedAt?: string;
  lastError?: string;
}

export type ThemeMode = 'light' | 'dark';

export interface AppSettings {
  theme: ThemeMode;
  defaultAccountId: string;
  refreshIntervalMinutes: 0 | 15 | 30 | 60 | 360;
  editorTabSize: 2 | 4;
  autosaveDelayMs: 350 | 1000 | 2000;
  exportIncludeOlderVersions: boolean;
  exportIncludeDrafts: boolean;
}

export interface UiControlsPreferences {
  showGitHubTools: boolean;
  showAiTools: boolean;
  showAdvancedDetails: boolean;
}

export type DuplicateStatus = 'unique' | 'exact-duplicate' | 'related-version';

export interface DuplicateAnalysis {
  status: DuplicateStatus;
  exactMatches: ProjectRecord[];
  relatedMatches: Array<{
    project: ProjectRecord;
    reason: string;
    score: number;
  }>;
}

export interface PendingZipResolution {
  parsedProject: ProjectRecord;
  files: ProjectFileRecord[];
  warnings: string[];
  repairsApplied: string[];
  candidates: Array<{ project: ProjectRecord; reason: string }>;
}

export interface ImportQueueItem {
  id: string;
  file: File;
  accountId: string;
  status: 'pending' | 'processing' | 'needs-resolution' | 'success' | 'error';
  progressPercent: number;
  project?: ProjectRecord;
  outcome?: 'new' | 'updated' | 'unchanged';
  error?: string;
  warnings?: string[];
  pendingResolution?: PendingZipResolution;
}

export type CaptureItemState =
  | 'discovered'
  | 'exporting'
  | 'downloaded'
  | 'imported'
  | 'unchanged'
  | 'updated'
  | 'failed'
  | 'skipped';

export interface CaptureItemProgress {
  projectKey: string;
  name: string;
  sourceUrl: string;
  state: CaptureItemState;
  attempts: number;
  versionNumber?: number;
  error?: string;
  repairsApplied?: string[];
}

export interface CaptureBatchSummary {
  id: string;
  accountId: string;
  accountLabel: string;
  mode: CaptureMode;
  status: 'idle' | 'running' | 'paused' | 'cancelled' | 'completed';
  pauseReason?: string;
  startedAt: string;
  finishedAt?: string;
  newCount: number;
  updatedCount: number;
  unchangedCount: number;
  failedCount: number;
  items: CaptureItemProgress[];
}

export type ActivityResult =
  | 'new'
  | 'updated'
  | 'unchanged'
  | 'failed'
  | 'skipped'
  | 'pushed'
  | 'verified'
  | 'exported';

export type ActivityActionType =
  | 'zip-import'
  | 'drive-import'
  | 'drive-backup'
  | 'github-refresh'
  | 'local-edit'
  | 'github-push'
  | 'pull-verified'
  | 'export';

export interface CloudSyncState {
  status: 'local-only' | 'syncing' | 'synced' | 'error';
  lastSyncedAt?: string;
  pushedUpCount?: number;
  pulledDownCount?: number;
  error?: string;
}

export interface ActivityRecord {
  id: string;
  batchId?: string;
  timestamp: string;
  accountId: string;
  accountLabel: string;
  projectName: string;
  projectKey: string;
  sourceUrl?: string;
  captureMode: CaptureMode;
  action?: ActivityActionType;
  result: ActivityResult;
  versionNumber?: number;
  attempts: number;
  reason?: string;
}

export interface OmittedFileInfo {
  path: string;
  reason: string;
  size: number;
}

export interface DiffLine {
  type: 'context' | 'add' | 'remove';
  text: string;
}

export interface FileComparisonEntry {
  path: string;
  status: 'added' | 'removed' | 'modified';
  sizeA?: number;
  sizeB?: number;
  isBinary: boolean;
  diffLines?: DiffLine[];
}

export interface ProjectComparisonResult {
  projectA: ProjectRecord;
  projectB: ProjectRecord;
  addedCount: number;
  removedCount: number;
  modifiedCount: number;
  unchangedCount: number;
  similarityPercent: number;
  entries: FileComparisonEntry[];
}
