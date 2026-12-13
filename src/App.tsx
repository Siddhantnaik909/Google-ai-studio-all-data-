import { Component, ErrorInfo, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Download,
  FolderGit2,
  GitBranch,
  LayoutDashboard,
  Loader2,
  LogOut,
  Moon,
  RefreshCw,
  Settings,
  Sun,
  Upload,
  Users,
} from 'lucide-react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  AccountLabel,
  ActivityRecord,
  AppSettings,
  AttachmentKind,
  CloudSyncState,
  GeminiProjectSummary,
  GitHubMapping,
  ImportQueueItem,
  ProjectAttachment,
  ProjectDraft,
  ProjectFileRecord,
  ProjectRecord,
  SignedInGoogleProfile,
  UiControlsPreferences,
} from './types';
import {
  clearActivityLogs,
  DEFAULT_APP_SETTINGS,
  deleteAccount,
  deleteAttachment,
  deleteGitHubMapping,
  deleteProjectAndRelated,
  getAllAccounts,
  getAllActivity,
  getAllAttachments,
  getAllDrafts,
  getAllGitHubMappings,
  getAllProjects,
  getAppSettings,
  getProjectFiles,
  initializeWorkspaceAccounts,
  saveAccount,
  saveActivity,
  saveAppSettings,
  saveAttachment,
  saveDraft,
  saveGitHubMapping,
  saveProject,
  saveProjectFiles,
  saveProjectsBatch,
} from './lib/db';
import { IngestOutcome } from './lib/captureEngine';
import { analyzeProjectDuplicates } from './lib/versions';
import {
  buildExportPlan,
  buildGeminiExcerptPayload,
  generateCombinedArchiveBlob,
  selectProjectsForExport,
} from './lib/exporter';
import { commitDraftFilesAsNewVersion, createTextFileRecord } from './lib/editorUtils';
import { detectBinaryContent } from './lib/safety';
import {
  db,
  ensureGoogleDriveAccessToken,
  initGoogleAuthListener,
  signInWithGooglePicker,
  signOutGoogleWorkspace,
} from './lib/googleAuth';
import {
  cloudAddActivity,
  cloudClearActivities,
  cloudDeleteAccount,
  cloudDeleteDraft,
  cloudDeleteMapping,
  cloudDeleteProject,
  cloudUpsertAccount,
  cloudUpsertDraft,
  cloudUpsertMapping,
  cloudUpsertPrefs,
  cloudUpsertProject,
  parseCloudSyncError,
  syncWorkspaceWithFirestore,
} from './lib/cloudSync';
import {
  downloadPickedDriveZipAsFile,
  pickZipFilesFromGoogleDrive,
  uploadBackupZipToGoogleDrive,
} from './lib/googleDrive';
import {
  createDistinctNewProjectKey,
  evaluateZipMatch,
  finalizeParsedZipIngest,
  parseZipForMatching,
} from './lib/importMatcher';
import { parseRepoSlug, refreshSingleGitHubMapping } from './lib/githubSync';
import { DashboardView, GoogleLogoSvg } from './components/DashboardView';
import { AccountsView } from './components/AccountsView';
import { ProjectsView } from './components/ProjectsView';
import { SyncView } from './components/SyncView';
import { ActivityView } from './components/ActivityView';
import { ExportView } from './components/ExportView';
import { SettingsView } from './components/SettingsView';
import { ProjectEditor } from './components/ProjectEditor';
import { GitHubPublishResultPayload, PublishModal } from './components/PublishModal';
import {
  DriveBackupConfirmModal,
  PendingDriveBackupRequest,
} from './components/DriveBackupConfirmModal';

class WorkspaceErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: parseCloudSyncError(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Workspace render error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
          <div className="max-w-lg rounded-xl border border-red-200 bg-white p-6 shadow-sm dark:border-red-900/60 dark:bg-slate-900">
            <h1 className="text-lg font-bold text-red-700 dark:text-red-400">
              Something went wrong in the workspace
            </h1>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
              Your local IndexedDB projects remain intact. Error details:
            </p>
            <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-slate-100 p-3 font-mono text-[11px] text-slate-800 dark:bg-slate-950 dark:text-slate-200">
              {this.state.message}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export type AppView =
  | 'dashboard'
  | 'accounts'
  | 'projects'
  | 'sync'
  | 'activity'
  | 'exports'
  | 'settings';

const UI_PREFS_STORAGE_KEY = 'collector_ui_prefs_v1';

const DEFAULT_UI_CONTROLS: UiControlsPreferences = {
  showGitHubTools: true,
  showAiTools: true,
  showAdvancedDetails: false,
};

function loadUiControlsPrefs(): UiControlsPreferences {
  try {
    const raw = window.localStorage.getItem(UI_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_UI_CONTROLS;
    const parsed = JSON.parse(raw) as Partial<UiControlsPreferences>;
    return {
      showGitHubTools:
        typeof parsed.showGitHubTools === 'boolean'
          ? parsed.showGitHubTools
          : DEFAULT_UI_CONTROLS.showGitHubTools,
      showAiTools:
        typeof parsed.showAiTools === 'boolean'
          ? parsed.showAiTools
          : DEFAULT_UI_CONTROLS.showAiTools,
      showAdvancedDetails:
        typeof parsed.showAdvancedDetails === 'boolean'
          ? parsed.showAdvancedDetails
          : DEFAULT_UI_CONTROLS.showAdvancedDetails,
    };
  } catch {
    return DEFAULT_UI_CONTROLS;
  }
}

export default function App() {
  return (
    <WorkspaceErrorBoundary>
      <CollectorWorkspace />
    </WorkspaceErrorBoundary>
  );
}

function CollectorWorkspace() {
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<AppView>('dashboard');
  const [uiPrefs, setUiPrefs] = useState<UiControlsPreferences>(loadUiControlsPrefs);
  const headerZipInputRef = useRef<HTMLInputElement>(null);

  // Persisted IndexedDB Workspace State
  const [accounts, setAccounts] = useState<AccountLabel[]>([]);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [drafts, setDrafts] = useState<ProjectDraft[]>([]);
  const [activities, setActivities] = useState<ActivityRecord[]>([]);
  const [mappings, setMappings] = useState<GitHubMapping[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);

  // Google Sign-In & Firebase Cloud Sync State
  const [signedInProfile, setSignedInProfile] = useState<SignedInGoogleProfile | null>(null);
  const [pendingLinkProfile, setPendingLinkProfile] = useState<SignedInGoogleProfile | null>(null);
  const [firebaseUid, setFirebaseUid] = useState<string | null>(null);
  const [cloudReconciledUid, setCloudReconciledUid] = useState<string | null>(null);
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncState>({
    status: 'local-only',
    pushedUpCount: 0,
    pulledDownCount: 0,
  });
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Google Drive Picker & Backup State
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [lastDriveBackupName, setLastDriveBackupName] = useState<string | null>(null);
  const [pendingDriveBackup, setPendingDriveBackup] = useState<PendingDriveBackupRequest | null>(null);
  const [uploadingDriveBackup, setUploadingDriveBackup] = useState(false);

  // Ephemeral GitHub PAT in React JS memory only (never stored in browser storage)
  const [githubTokenInMemory, setGitHubTokenInMemory] = useState('');

  // UI Workspace State
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [selectedProjectIds, setSelectedProjectIds] = useState<Set<string>>(new Set());
  const [importQueue, setImportQueue] = useState<ImportQueueItem[]>([]);
  const itemAccountChoicesRef = useRef<Map<string, string>>(new Map());

  // GitHub Refresh State
  const [refreshingRepos, setRefreshingRepos] = useState(false);
  const [refreshingKey, setRefreshingKey] = useState<string | null>(null);
  const [lastRefreshSummary, setLastRefreshSummary] = useState<{
    timestamp: string;
    newCount: number;
    updatedCount: number;
    unchangedCount: number;
    failedCount: number;
  } | null>(null);

  // Editor & Sync-Back Modals
  const [editingTarget, setEditingTarget] = useState<{
    project: ProjectRecord;
    files: ProjectFileRecord[];
  } | null>(null);
  const [publishingTarget, setPublishingTarget] = useState<{
    project: ProjectRecord;
    files: ProjectFileRecord[];
    baseCapturedFiles?: ProjectFileRecord[];
  } | null>(null);

  // Gemini Status
  const [geminiAvailable, setGeminiAvailable] = useState(false);
  const [summarizingIds, setSummarizingIds] = useState<Set<string>>(new Set());
  const [geminiError, setGeminiError] = useState<string | null>(null);

  // Refs for async handlers & scheduled refresh
  const projectsRef = useRef<ProjectRecord[]>([]);
  projectsRef.current = projects;
  const accountsRef = useRef<AccountLabel[]>([]);
  accountsRef.current = accounts;
  const mappingsRef = useRef<GitHubMapping[]>([]);
  mappingsRef.current = mappings;
  const draftsRef = useRef<ProjectDraft[]>([]);
  draftsRef.current = drafts;
  const activitiesRef = useRef<ActivityRecord[]>([]);
  activitiesRef.current = activities;
  const settingsRef = useRef<AppSettings>(DEFAULT_APP_SETTINGS);
  settingsRef.current = settings;
  const firebaseUidRef = useRef<string | null>(null);
  firebaseUidRef.current = firebaseUid;
  const signedInProfileRef = useRef<SignedInGoogleProfile | null>(null);
  signedInProfileRef.current = signedInProfile;
  const draftSyncTimersRef = useRef<Map<string, number>>(new Map());
  const refreshingRef = useRef(false);
  const githubTokenRef = useRef('');
  githubTokenRef.current = githubTokenInMemory;

  // Apply Tailwind v4 dark class whenever settings.theme changes
  useEffect(() => {
    document.documentElement.classList.toggle('dark', settings.theme === 'dark');
  }, [settings.theme]);

  const reloadWorkspaceFromDb = useCallback(async () => {
    await initializeWorkspaceAccounts();
    const [
      loadedAccounts,
      loadedProjects,
      loadedDrafts,
      loadedActivities,
      loadedMappings,
      loadedSettings,
    ] = await Promise.all([
      getAllAccounts(),
      getAllProjects(),
      getAllDrafts(),
      getAllActivity(),
      getAllGitHubMappings(),
      getAppSettings(),
    ]);
    setAccounts(loadedAccounts);
    setProjects(loadedProjects);
    setDrafts(loadedDrafts);
    setActivities(loadedActivities);
    setMappings(loadedMappings);
    setSettings(loadedSettings);

    if (loadedAccounts.length > 0) {
      const preferred = loadedSettings.defaultAccountId;
      const validPreferred = loadedAccounts.some((a) => a.id === preferred);
      setSelectedAccountId((prev) =>
        prev && loadedAccounts.some((a) => a.id === prev)
          ? prev
          : validPreferred
            ? preferred
            : loadedAccounts[0].id,
      );
    } else {
      setSelectedAccountId('');
    }
  }, []);

  const refreshDrafts = useCallback(async () => {
    const all = await getAllDrafts();
    setDrafts(all);
  }, []);

  const runCloudWrite = useCallback(async (task: (uid: string) => Promise<void>) => {
    const uid = firebaseUidRef.current;
    if (!uid) return;
    setCloudSyncState((prev) => ({ ...prev, status: 'syncing', error: undefined }));
    try {
      await task(uid);
      setCloudSyncState((prev) => ({
        ...prev,
        status: 'synced',
        lastSyncedAt: new Date().toISOString(),
        error: undefined,
      }));
    } catch (err) {
      setCloudSyncState((prev) => ({
        ...prev,
        status: 'error',
        error: parseCloudSyncError(err),
      }));
    }
  }, []);

  const scheduleCloudDraftSync = useCallback(
    (draft: ProjectDraft) => {
      const uid = firebaseUidRef.current;
      if (!uid) return;
      const existingTimer = draftSyncTimersRef.current.get(draft.projectKey);
      if (existingTimer) {
        window.clearTimeout(existingTimer);
      }
      const timer = window.setTimeout(() => {
        draftSyncTimersRef.current.delete(draft.projectKey);
        void runCloudWrite((activeUid) => cloudUpsertDraft(activeUid, draft));
      }, 1500);
      draftSyncTimersRef.current.set(draft.projectKey, timer);
    },
    [runCloudWrite],
  );

  const runInitialCloudReconcile = useCallback(async (uid: string) => {
    setCloudSyncState((prev) => ({ ...prev, status: 'syncing', error: undefined }));
    try {
      const res = await syncWorkspaceWithFirestore(uid, {
        accounts: accountsRef.current,
        projects: projectsRef.current,
        drafts: draftsRef.current,
        mappings: mappingsRef.current,
        activities: activitiesRef.current,
        settings: settingsRef.current,
      });
      setAccounts(res.accounts);
      setProjects(res.projects);
      setDrafts(res.drafts);
      setMappings(res.mappings);
      setActivities(res.activities);
      setSettings(res.settings);
      setCloudReconciledUid(uid);
      setCloudSyncState({
        status: 'synced',
        lastSyncedAt: res.syncedAt,
        error: undefined,
        pushedUpCount: res.pushedUpCount,
        pulledDownCount: res.pulledDownCount,
      });
    } catch (err) {
      setCloudReconciledUid(uid);
      setCloudSyncState((prev) => ({
        ...prev,
        status: 'error',
        error: parseCloudSyncError(err),
      }));
    }
  }, []);

  // Hydrate workspace & Google auth listener on mount
  useEffect(() => {
    let cancelled = false;
    reloadWorkspaceFromDb()
      .catch(() => {
        // IndexedDB failed to hydrate; keep clean default UI state
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    fetch('/api/gemini/status')
      .then((res) => (res.ok ? res.json() : { available: false }))
      .then((data: { available?: boolean }) => {
        if (!cancelled) setGeminiAvailable(Boolean(data.available));
      })
      .catch(() => {
        if (!cancelled) setGeminiAvailable(false);
      });

    const unsubAuth = initGoogleAuthListener(
      async (profile, firebaseUser) => {
        if (cancelled) return;
        setSignedInProfile(profile);
        setFirebaseUid(firebaseUser.uid);

        const existingLinked = accountsRef.current.find(
          (a) => a.googleSub && a.googleSub === profile.googleSub,
        );
        if (existingLinked) {
          const refreshed: AccountLabel = {
            ...existingLinked,
            email: profile.email || existingLinked.email,
            avatarUrl: profile.avatarUrl || existingLinked.avatarUrl,
            verifiedAt: new Date().toISOString(),
          };
          await saveAccount(refreshed);
          setAccounts((prev) => prev.map((a) => (a.id === refreshed.id ? refreshed : a)));
          setSelectedAccountId(refreshed.id);
          setPendingLinkProfile(null);
        } else {
          // Signed in via Google account that has not been explicitly linked to this workspace yet
          setPendingLinkProfile(profile);
        }

        if (!cancelled) {
          void runInitialCloudReconcile(firebaseUser.uid);
        }
      },
      () => {
        if (cancelled) return;
        setSignedInProfile(null);
        setPendingLinkProfile(null);
        setFirebaseUid(null);
        setCloudReconciledUid(null);
        setCloudSyncState({
          status: 'local-only',
          pushedUpCount: 0,
          pulledDownCount: 0,
        });
      },
    );

    return () => {
      cancelled = true;
      unsubAuth();
    };
  }, [reloadWorkspaceFromDb, runInitialCloudReconcile]);

  // Real-time read-only Firestore sync listeners after initial non-destructive reconcile completes.
  // Never performs writes inside onSnapshot to prevent echo loops.
  useEffect(() => {
    if (!firebaseUid || cloudReconciledUid !== firebaseUid) return;

    const uid = firebaseUid;
    const onListenError = (err: unknown) => {
      setCloudSyncState((prev) => ({
        ...prev,
        status: 'error',
        error: parseCloudSyncError(err),
      }));
    };

    const unsubAccounts = onSnapshot(
      query(collection(db, 'users', uid, 'accounts'), where('ownerUid', '==', uid), limit(50)),
      async (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        let changed = false;
        const map = new Map(accountsRef.current.map((a) => [a.id, a]));
        for (const docSnap of snap.docs) {
          const r = docSnap.data();
          const remoteAcc: AccountLabel = {
            id: r.id,
            name: r.name,
            email: r.email,
            googleSub: r.googleSub,
            avatarUrl: r.avatarUrl,
            verifiedAt: r.verifiedAt,
            createdAt: r.createdAt,
          };
          const localAcc = map.get(remoteAcc.id);
          if (
            !localAcc ||
            localAcc.name !== remoteAcc.name ||
            localAcc.email !== remoteAcc.email ||
            localAcc.googleSub !== remoteAcc.googleSub
          ) {
            map.set(remoteAcc.id, remoteAcc);
            await saveAccount(remoteAcc);
            changed = true;
          }
        }
        if (changed) {
          setAccounts(
            Array.from(map.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
          );
        }
      },
      onListenError,
    );

    const unsubProjects = onSnapshot(
      query(collection(db, 'users', uid, 'projects'), where('ownerUid', '==', uid), limit(250)),
      async (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        const map = new Map(projectsRef.current.map((p) => [p.id, p]));
        const toSave: ProjectRecord[] = [];
        for (const docSnap of snap.docs) {
          const r = docSnap.data();
          const remoteProj = {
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
          const local = map.get(remoteProj.id);
          if (
            !local ||
            local.notes !== remoteProj.notes ||
            local.name !== remoteProj.name ||
            local.isLatestVersion !== remoteProj.isLatestVersion ||
            local.readmePreview !== remoteProj.readmePreview ||
            local.publishedStatus !== remoteProj.publishedStatus
          ) {
            map.set(remoteProj.id, remoteProj);
            toSave.push(remoteProj);
          }
        }
        if (toSave.length > 0) {
          await saveProjectsBatch(toSave);
          setProjects(
            Array.from(map.values()).sort((a, b) => b.importedAt.localeCompare(a.importedAt)),
          );
        }
      },
      onListenError,
    );

    const unsubDrafts = onSnapshot(
      query(collection(db, 'users', uid, 'drafts'), where('ownerUid', '==', uid), limit(100)),
      async (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        const map = new Map(draftsRef.current.map((d) => [d.projectKey, d]));
        let changed = false;
        for (const docSnap of snap.docs) {
          const r = docSnap.data();
          const remoteUpdatedIso = typeof r.updatedAtIso === 'string' ? r.updatedAtIso : '';
          const existing = map.get(r.projectKey);
          if (!existing || remoteUpdatedIso.localeCompare(existing.updatedAt) > 0) {
            const rawFiles = Array.isArray(r.files)
              ? (r.files as Array<{ path: string; isBinary: boolean; textContent?: string }>)
              : [];
            const rebuilt: ProjectFileRecord[] = [];
            for (const rf of rawFiles) {
              if (!rf.isBinary) {
                rebuilt.push(await createTextFileRecord(rf.path, rf.textContent ?? ''));
              } else {
                const matchBin = existing?.files.find((lf) => lf.path === rf.path && lf.isBinary);
                if (matchBin) rebuilt.push(matchBin);
              }
            }
            const nextDraft: ProjectDraft = {
              projectKey: r.projectKey,
              baseProjectId: r.baseProjectId,
              baseVersionNumber: r.baseVersionNumber,
              baseContentHash: r.baseContentHash ?? '',
              files: rebuilt,
              virtualFolders: Array.isArray(r.virtualFolders) ? (r.virtualFolders as string[]) : [],
              updatedAt: remoteUpdatedIso || new Date().toISOString(),
            };
            map.set(nextDraft.projectKey, nextDraft);
            await saveDraft(nextDraft);
            changed = true;
          }
        }
        if (changed) {
          setDrafts(Array.from(map.values()));
        }
      },
      onListenError,
    );

    const unsubMappings = onSnapshot(
      query(collection(db, 'users', uid, 'githubMappings'), where('ownerUid', '==', uid), limit(150)),
      async (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        const map = new Map(mappingsRef.current.map((m) => [m.projectKey, m]));
        let changed = false;
        for (const docSnap of snap.docs) {
          const r = docSnap.data();
          const remoteMap: GitHubMapping = {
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
          const local = map.get(remoteMap.projectKey);
          if (
            !local ||
            local.syncStatus !== remoteMap.syncStatus ||
            local.lastRemoteCommitSha !== remoteMap.lastRemoteCommitSha
          ) {
            map.set(remoteMap.projectKey, remoteMap);
            await saveGitHubMapping(remoteMap);
            changed = true;
          }
        }
        if (changed) {
          setMappings(Array.from(map.values()));
        }
      },
      onListenError,
    );

    return () => {
      unsubAccounts();
      unsubProjects();
      unsubDrafts();
      unsubMappings();
    };
  }, [firebaseUid, cloudReconciledUid]);

  const duplicateMap = useMemo(() => analyzeProjectDuplicates(projects), [projects]);

  const draftsByKey = useMemo(() => {
    const map = new Map<string, ProjectDraft>();
    for (const d of drafts) {
      map.set(d.projectKey, d);
    }
    return map;
  }, [drafts]);

  const applyIngestOutcome = useCallback(
    async (outcome: IngestOutcome) => {
      if (outcome.outcome === 'unchanged') {
        await saveProject(outcome.project);
        setProjects((prev) =>
          prev.map((p) => (p.id === outcome.project.id ? outcome.project : p)),
        );
        void runCloudWrite((uid) => cloudUpsertProject(uid, outcome.project));
      } else {
        if (outcome.updatedOlderVersions.length > 0) {
          await saveProjectsBatch(outcome.updatedOlderVersions);
        }
        await saveProject(outcome.project);
        if (outcome.files) {
          await saveProjectFiles(outcome.project.id, outcome.files);
        }
        const olderIds = new Set(outcome.updatedOlderVersions.map((v) => v.id));
        setProjects((prev) => [
          outcome.project,
          ...prev.map((p) => (olderIds.has(p.id) ? { ...p, isLatestVersion: false } : p)),
        ]);
        void runCloudWrite(async (uid) => {
          for (const older of outcome.updatedOlderVersions) {
            await cloudUpsertProject(uid, older);
          }
          await cloudUpsertProject(uid, outcome.project);
        });
      }

      await saveActivity(outcome.activity);
      setActivities((prev) => [outcome.activity, ...prev]);
      void runCloudWrite((uid) => cloudAddActivity(uid, outcome.activity));
    },
    [runCloudWrite],
  );

  // Google Sign-In / Picker / Explicit Workspace Linking
  const triggerGooglePicker = useCallback(async () => {
    setAuthError(null);
    setAuthBusy(true);
    try {
      const { profile, firebaseUser } = await signInWithGooglePicker();
      setSignedInProfile(profile);
      setFirebaseUid(firebaseUser.uid);

      const existingLinked = accountsRef.current.find(
        (a) => a.googleSub && a.googleSub === profile.googleSub,
      );
      if (existingLinked) {
        const refreshed: AccountLabel = {
          ...existingLinked,
          email: profile.email || existingLinked.email,
          avatarUrl: profile.avatarUrl || existingLinked.avatarUrl,
          verifiedAt: new Date().toISOString(),
        };
        await saveAccount(refreshed);
        setAccounts((prev) => prev.map((a) => (a.id === refreshed.id ? refreshed : a)));
        setSelectedAccountId(refreshed.id);
        setPendingLinkProfile(null);
        void runCloudWrite((uid) => cloudUpsertAccount(uid, refreshed));
      } else {
        setPendingLinkProfile(profile);
        setView('accounts');
      }
      void runInitialCloudReconcile(firebaseUser.uid);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  }, [runCloudWrite, runInitialCloudReconcile]);

  const handleSignOut = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOutGoogleWorkspace();
      setSignedInProfile(null);
      setPendingLinkProfile(null);
      setFirebaseUid(null);
      setCloudReconciledUid(null);
      setPendingDriveBackup(null);
      setCloudSyncState({
        status: 'local-only',
        pushedUpCount: 0,
        pulledDownCount: 0,
      });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign out failed.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleSyncCloudNow = useCallback(async () => {
    const uid = firebaseUidRef.current;
    if (!uid) return;
    await runInitialCloudReconcile(uid);
  }, [runInitialCloudReconcile]);

  const handleConfirmLinkGoogleAccount = useCallback(
    async (params: {
      profile: SignedInGoogleProfile;
      labelName: string;
      attachToExistingAccountId?: string;
    }) => {
      const { profile, labelName, attachToExistingAccountId } = params;
      const now = new Date().toISOString();

      if (attachToExistingAccountId) {
        const existing = accountsRef.current.find((a) => a.id === attachToExistingAccountId);
        if (!existing) return;
        const updatedAcc: AccountLabel = {
          ...existing,
          name: labelName || existing.name,
          email: profile.email || existing.email,
          googleSub: profile.googleSub,
          avatarUrl: profile.avatarUrl,
          verifiedAt: now,
        };
        await saveAccount(updatedAcc);
        setAccounts((prev) => prev.map((a) => (a.id === updatedAcc.id ? updatedAcc : a)));

        const affectedProjects = projectsRef.current
          .filter((p) => p.accountId === updatedAcc.id)
          .map((p) => ({
            ...p,
            accountLabel: updatedAcc.name,
            googleSub: profile.googleSub,
          }));
        if (affectedProjects.length > 0) {
          await saveProjectsBatch(affectedProjects);
          setProjects((prev) =>
            prev.map((p) =>
              p.accountId === updatedAcc.id
                ? { ...p, accountLabel: updatedAcc.name, googleSub: profile.googleSub }
                : p,
            ),
          );
        }

        const affectedMappings = mappingsRef.current.filter((m) => m.accountId === updatedAcc.id);
        for (const m of affectedMappings) {
          await saveGitHubMapping({ ...m, accountLabel: updatedAcc.name });
        }
        if (affectedMappings.length > 0) {
          setMappings((prev) =>
            prev.map((m) =>
              m.accountId === updatedAcc.id ? { ...m, accountLabel: updatedAcc.name } : m,
            ),
          );
        }

        setSelectedAccountId(updatedAcc.id);
        setPendingLinkProfile(null);
        void runCloudWrite(async (uid) => {
          await cloudUpsertAccount(uid, updatedAcc);
          for (const ap of affectedProjects) await cloudUpsertProject(uid, ap);
          for (const am of affectedMappings) {
            await cloudUpsertMapping(uid, { ...am, accountLabel: updatedAcc.name });
          }
        });
        return;
      }

      const newAcc: AccountLabel = {
        id: `acc-${crypto.randomUUID()}`,
        name: labelName.trim() || profile.name || profile.email,
        email: profile.email,
        googleSub: profile.googleSub,
        avatarUrl: profile.avatarUrl,
        verifiedAt: now,
        createdAt: now,
      };
      await saveAccount(newAcc);
      setAccounts((prev) => [...prev, newAcc]);
      setSelectedAccountId(newAcc.id);
      setPendingLinkProfile(null);
      void runCloudWrite((uid) => cloudUpsertAccount(uid, newAcc));
    },
    [runCloudWrite],
  );

  const handleAddLocalAccount = useCallback(
    async (name: string, email?: string) => {
      const newAccount: AccountLabel = {
        id: `acc-${crypto.randomUUID()}`,
        name: name.trim(),
        email: email?.trim() || undefined,
        createdAt: new Date().toISOString(),
      };
      await saveAccount(newAccount);
      setAccounts((prev) => [...prev, newAccount]);
      setSelectedAccountId((prev) => prev || newAccount.id);
      void runCloudWrite((uid) => cloudUpsertAccount(uid, newAccount));
      return newAccount;
    },
    [runCloudWrite],
  );

  const handleUpdateAccount = useCallback(
    async (updatedAcc: AccountLabel) => {
      await saveAccount(updatedAcc);
      setAccounts((prev) => prev.map((a) => (a.id === updatedAcc.id ? updatedAcc : a)));

      const affected = projectsRef.current.filter((p) => p.accountId === updatedAcc.id);
      let updatedProjects: ProjectRecord[] = [];
      if (affected.length > 0) {
        updatedProjects = affected.map((p) => ({
          ...p,
          accountLabel: updatedAcc.name,
          googleSub: updatedAcc.googleSub ?? p.googleSub,
        }));
        await saveProjectsBatch(updatedProjects);
        setProjects((prev) =>
          prev.map((p) =>
            p.accountId === updatedAcc.id
              ? { ...p, accountLabel: updatedAcc.name, googleSub: updatedAcc.googleSub ?? p.googleSub }
              : p,
          ),
        );
      }

      const affectedMappings = mappingsRef.current.filter((m) => m.accountId === updatedAcc.id);
      for (const m of affectedMappings) {
        await saveGitHubMapping({ ...m, accountLabel: updatedAcc.name });
      }
      if (affectedMappings.length > 0) {
        setMappings((prev) =>
          prev.map((m) =>
            m.accountId === updatedAcc.id ? { ...m, accountLabel: updatedAcc.name } : m,
          ),
        );
      }

      void runCloudWrite(async (uid) => {
        await cloudUpsertAccount(uid, updatedAcc);
        for (const up of updatedProjects) await cloudUpsertProject(uid, up);
        for (const am of affectedMappings) {
          await cloudUpsertMapping(uid, { ...am, accountLabel: updatedAcc.name });
        }
      });
    },
    [runCloudWrite],
  );

  const handleDeleteAccount = useCallback(
    async (accountId: string) => {
      await deleteAccount(accountId);
      setAccounts((prev) => {
        const remaining = prev.filter((a) => a.id !== accountId);
        if (selectedAccountId === accountId) {
          setSelectedAccountId(remaining[0]?.id ?? '');
        }
        return remaining;
      });
      void runCloudWrite((uid) => cloudDeleteAccount(uid, accountId));
    },
    [selectedAccountId, runCloudWrite],
  );

  // Multi-ZIP Import & Ambiguous Match Resolution
  const handleImportFilesSelected = useCallback(
    async (fileList: FileList | File[], initialAccountId: string) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      let targetAccount =
        accountsRef.current.find((a) => a.id === initialAccountId) ?? accountsRef.current[0];

      if (!targetAccount) {
        // Create an explicit unverified local label if user imports ZIPs before signing in or creating labels
        targetAccount = await handleAddLocalAccount('Personal');
      }

      const newItems: ImportQueueItem[] = files.map((file) => {
        const id = `imp-${crypto.randomUUID()}`;
        itemAccountChoicesRef.current.set(id, targetAccount!.id);
        return {
          id,
          file,
          accountId: targetAccount!.id,
          status: 'pending',
          progressPercent: 0,
        };
      });

      setImportQueue((prev) => [...newItems, ...prev]);

      // Track newly finalized projects inside this batch so subsequent ZIPs in the same drop detect updates/matches
      const runningProjects = [...projectsRef.current];

      for (const item of newItems) {
        setImportQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: 'processing', progressPercent: 10 } : q,
          ),
        );

        const chosenAccId = itemAccountChoicesRef.current.get(item.id) ?? item.accountId;
        const accObj =
          accountsRef.current.find((a) => a.id === chosenAccId) ?? targetAccount;

        try {
          const result = await parseZipForMatching({
            file: item.file,
            account: accObj,
            existingProjects: runningProjects,
            mappings: mappingsRef.current,
            captureMode: 'zip-import',
            onProgress: (pct) => {
              setImportQueue((prev) =>
                prev.map((q) => (q.id === item.id ? { ...q, progressPercent: pct } : q)),
              );
            },
          });

          if (result.status === 'needs-resolution') {
            setImportQueue((prev) =>
              prev.map((q) =>
                q.id === item.id
                  ? {
                      ...q,
                      status: 'needs-resolution',
                      progressPercent: 100,
                      pendingResolution: result.pending,
                      warnings:
                        result.pending.warnings.length > 0 ? result.pending.warnings : undefined,
                    }
                  : q,
              ),
            );
            continue;
          }

          await applyIngestOutcome(result.outcome);
          runningProjects.unshift(result.outcome.project);

          setImportQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? {
                    ...q,
                    status: 'success',
                    progressPercent: 100,
                    project: result.outcome.project,
                    outcome: result.outcome.outcome,
                    warnings:
                      result.outcome.warnings.length > 0 ? result.outcome.warnings : undefined,
                  }
                : q,
            ),
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unable to import ZIP file.';
          const failActivity: ActivityRecord = {
            id: `act-${crypto.randomUUID()}`,
            timestamp: new Date().toISOString(),
            accountId: accObj.id,
            accountLabel: accObj.name,
            projectName: item.file.name,
            projectKey: `${accObj.id}::zip-import::${item.file.name}`,
            captureMode: 'zip-import',
            action: 'zip-import',
            result: 'failed',
            attempts: 1,
            reason: message,
          };
          await saveActivity(failActivity);
          setActivities((prev) => [failActivity, ...prev]);
          void runCloudWrite((uid) => cloudAddActivity(uid, failActivity));

          setImportQueue((prev) =>
            prev.map((q) =>
              q.id === item.id
                ? { ...q, status: 'error', progressPercent: 0, error: message }
                : q,
            ),
          );
        }
      }
    },
    [applyIngestOutcome, handleAddLocalAccount, runCloudWrite],
  );

  const handleResolveAmbiguousZip = useCallback(
    async (itemId: string, targetProjectKey: string | 'create-new') => {
      const item = importQueue.find((q) => q.id === itemId);
      if (!item || !item.pendingResolution) return;

      const acc = accountsRef.current.find((a) => a.id === item.accountId) ?? accountsRef.current[0];
      if (!acc) return;

      const resolvedKey =
        targetProjectKey === 'create-new'
          ? createDistinctNewProjectKey(
              acc.id,
              item.pendingResolution.parsedProject.name,
              projectsRef.current,
            )
          : targetProjectKey;

      const outcome = finalizeParsedZipIngest({
        parsedProject: item.pendingResolution.parsedProject,
        files: item.pendingResolution.files,
        warnings: item.pendingResolution.warnings,
        repairsApplied: item.pendingResolution.repairsApplied,
        targetProjectKey: resolvedKey,
        account: acc,
        existingProjects: projectsRef.current,
        captureMode: 'zip-import',
      });

      await applyIngestOutcome(outcome);

      setImportQueue((prev) =>
        prev.map((q) =>
          q.id === itemId
            ? {
                ...q,
                status: 'success',
                progressPercent: 100,
                project: outcome.project,
                outcome: outcome.outcome,
                pendingResolution: undefined,
                warnings: outcome.warnings.length > 0 ? outcome.warnings : undefined,
              }
            : q,
        ),
      );
    },
    [applyIngestOutcome, importQueue],
  );

  const handleImportItemAccountChange = useCallback(
    async (itemId: string, newAccountId: string) => {
      const targetAcc = accountsRef.current.find((a) => a.id === newAccountId);
      if (!targetAcc) return;
      itemAccountChoicesRef.current.set(itemId, newAccountId);

      const existingItem = importQueue.find((q) => q.id === itemId);
      if (!existingItem) return;

      // Re-evaluate ambiguous candidates under the new account if waiting for resolution
      if (existingItem.status === 'needs-resolution' && existingItem.pendingResolution) {
        const evaluation = evaluateZipMatch({
          parsedProject: existingItem.pendingResolution.parsedProject,
          files: existingItem.pendingResolution.files,
          account: targetAcc,
          existingProjects: projectsRef.current,
          mappings: mappingsRef.current,
        });

        setImportQueue((prev) =>
          prev.map((q) =>
            q.id === itemId
              ? {
                  ...q,
                  accountId: newAccountId,
                  pendingResolution: q.pendingResolution
                    ? {
                        ...q.pendingResolution,
                        candidates: evaluation.confident ? [] : evaluation.candidates,
                      }
                    : undefined,
                }
              : q,
          ),
        );
        return;
      }

      const linkedProject = existingItem.project;
      if (linkedProject) {
        const migratedKey = linkedProject.projectKey.startsWith(`${linkedProject.accountId}::`)
          ? `${targetAcc.id}::${linkedProject.projectKey.slice(linkedProject.accountId.length + 2)}`
          : linkedProject.projectKey;

        const updated: ProjectRecord = {
          ...linkedProject,
          projectKey: linkedProject.versionNumber === 1 ? migratedKey : linkedProject.projectKey,
          accountId: targetAcc.id,
          accountLabel: targetAcc.name,
          googleSub: targetAcc.googleSub,
        };
        await saveProject(updated);
        setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        void runCloudWrite((uid) => cloudUpsertProject(uid, updated));
        setImportQueue((prev) =>
          prev.map((q) =>
            q.id === itemId
              ? { ...q, accountId: newAccountId, project: updated }
              : q,
          ),
        );
      } else {
        setImportQueue((prev) =>
          prev.map((q) => (q.id === itemId ? { ...q, accountId: newAccountId } : q)),
        );
      }
    },
    [importQueue, runCloudWrite],
  );

  // GitHub Mapping Refresh (Manual + Scheduled)
  const applyRefreshMappingOutcome = useCallback(
    async (res: Awaited<ReturnType<typeof refreshSingleGitHubMapping>>) => {
      await saveGitHubMapping(res.mapping);
      setMappings((prev) => {
        const exists = prev.some((m) => m.projectKey === res.mapping.projectKey);
        return exists
          ? prev.map((m) => (m.projectKey === res.mapping.projectKey ? res.mapping : m))
          : [res.mapping, ...prev];
      });

      if (res.outcome === 'unchanged' && res.updatedProject) {
        await saveProject(res.updatedProject);
        setProjects((prev) =>
          prev.map((p) => (p.id === res.updatedProject!.id ? res.updatedProject! : p)),
        );
      } else if (res.outcome === 'updated' && res.newProject) {
        const older = res.updatedOlderVersions ?? [];
        if (older.length > 0) {
          await saveProjectsBatch(older);
        }
        await saveProject(res.newProject);
        if (res.newFiles) {
          await saveProjectFiles(res.newProject.id, res.newFiles);
        }
        const olderIds = new Set(older.map((v) => v.id));
        setProjects((prev) => [
          res.newProject!,
          ...prev.map((p) => (olderIds.has(p.id) ? { ...p, isLatestVersion: false } : p)),
        ]);
      }

      await saveActivity(res.activity);
      setActivities((prev) => [res.activity, ...prev]);

      void runCloudWrite(async (uid) => {
        await cloudUpsertMapping(uid, res.mapping);
        if (res.outcome === 'unchanged' && res.updatedProject) {
          await cloudUpsertProject(uid, res.updatedProject);
        } else if (res.outcome === 'updated' && res.newProject) {
          for (const older of res.updatedOlderVersions ?? []) {
            await cloudUpsertProject(uid, older);
          }
          await cloudUpsertProject(uid, res.newProject);
        }
        await cloudAddActivity(uid, res.activity);
      });
    },
    [runCloudWrite],
  );

  const handleRefreshSingleMapping = useCallback(
    async (projectKey: string) => {
      const mapping = mappingsRef.current.find((m) => m.projectKey === projectKey);
      if (!mapping) return;
      const acc =
        accountsRef.current.find((a) => a.id === mapping.accountId) ??
        accountsRef.current[0] ?? {
          id: mapping.accountId,
          name: mapping.accountLabel,
          createdAt: new Date().toISOString(),
        };
      const existingDraft = draftsRef.current.find((d) => d.projectKey === projectKey);
      setRefreshingKey(projectKey);
      try {
        const res = await refreshSingleGitHubMapping({
          mapping,
          account: acc,
          existingProjects: projectsRef.current,
          existingDraft,
          token: githubTokenRef.current || undefined,
        });
        await applyRefreshMappingOutcome(res);
      } finally {
        setRefreshingKey(null);
      }
    },
    [applyRefreshMappingOutcome],
  );

  const handleRefreshLinkedProjects = useCallback(async () => {
    if (refreshingRef.current) return;
    const currentMappings = mappingsRef.current;
    if (currentMappings.length === 0) return;

    refreshingRef.current = true;
    setRefreshingRepos(true);
    let newCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    let failedCount = 0;

    try {
      const runningProjects = [...projectsRef.current];
      for (const mapping of currentMappings) {
        setRefreshingKey(mapping.projectKey);
        const acc =
          accountsRef.current.find((a) => a.id === mapping.accountId) ??
          accountsRef.current[0] ?? {
            id: mapping.accountId,
            name: mapping.accountLabel,
            createdAt: new Date().toISOString(),
          };
        const existingDraft = draftsRef.current.find((d) => d.projectKey === mapping.projectKey);
        const res = await refreshSingleGitHubMapping({
          mapping,
          account: acc,
          existingProjects: runningProjects,
          existingDraft,
          token: githubTokenRef.current || undefined,
        });
        await applyRefreshMappingOutcome(res);

        if (res.outcome === 'updated' && res.newProject) {
          runningProjects.unshift(res.newProject);
          updatedCount++;
        } else if (res.outcome === 'unchanged') {
          unchangedCount++;
        } else {
          failedCount++;
        }
      }

      setLastRefreshSummary({
        timestamp: new Date().toISOString(),
        newCount,
        updatedCount,
        unchangedCount,
        failedCount,
      });
    } finally {
      refreshingRef.current = false;
      setRefreshingKey(null);
      setRefreshingRepos(false);
    }
  }, [applyRefreshMappingOutcome]);

  // Optional background refresh interval from Settings
  useEffect(() => {
    if (settings.refreshIntervalMinutes <= 0 || mappings.length === 0) return;
    const ms = settings.refreshIntervalMinutes * 60 * 1000;
    const interval = window.setInterval(() => {
      handleRefreshLinkedProjects();
    }, ms);
    return () => window.clearInterval(interval);
  }, [settings.refreshIntervalMinutes, mappings.length, handleRefreshLinkedProjects]);

  const handleSaveMapping = useCallback(
    async (mapping: GitHubMapping) => {
      await saveGitHubMapping(mapping);
      setMappings((prev) => {
        const exists = prev.some((m) => m.projectKey === mapping.projectKey);
        return exists
          ? prev.map((m) => (m.projectKey === mapping.projectKey ? mapping : m))
          : [mapping, ...prev];
      });

      const latest = projectsRef.current.find(
        (p) => p.projectKey === mapping.projectKey && p.isLatestVersion,
      );
      let updatedProj: ProjectRecord | null = null;
      if (latest) {
        updatedProj = {
          ...latest,
          linkedRepo: mapping.repo,
          linkedBranch: mapping.branch,
          sourceUrl: mapping.sourceUrl || latest.sourceUrl,
        };
        await saveProject(updatedProj);
        setProjects((prev) => prev.map((p) => (p.id === updatedProj!.id ? updatedProj! : p)));
      }

      void runCloudWrite(async (uid) => {
        await cloudUpsertMapping(uid, mapping);
        if (updatedProj) await cloudUpsertProject(uid, updatedProj);
      });
    },
    [runCloudWrite],
  );

  const handleDeleteMapping = useCallback(
    async (projectKey: string) => {
      await deleteGitHubMapping(projectKey);
      setMappings((prev) => prev.filter((m) => m.projectKey !== projectKey));
      void runCloudWrite((uid) => cloudDeleteMapping(uid, projectKey));
    },
    [runCloudWrite],
  );

  // Project CRUD, Editor, Publish & AI Pull Confirmation
  const handleUpdateProject = useCallback(
    async (updated: ProjectRecord) => {
      await saveProject(updated);
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      void runCloudWrite((uid) => cloudUpsertProject(uid, updated));
    },
    [runCloudWrite],
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      const deleting = projectsRef.current.find((p) => p.id === projectId);
      await deleteProjectAndRelated(projectId);

      let promoted: ProjectRecord | null = null;
      setProjects((prev) => {
        const remaining = prev.filter((p) => p.id !== projectId);
        if (deleting && deleting.isLatestVersion) {
          const siblings = remaining
            .filter((p) => p.projectKey === deleting.projectKey)
            .sort((a, b) => b.versionNumber - a.versionNumber);
          if (siblings.length > 0) {
            promoted = { ...siblings[0], isLatestVersion: true };
            saveProject(promoted);
            return remaining.map((p) => (p.id === promoted!.id ? promoted! : p));
          }
        }
        return remaining;
      });

      setSelectedProjectIds((prev) => {
        const next = new Set(prev);
        next.delete(projectId);
        return next;
      });

      void runCloudWrite(async (uid) => {
        await cloudDeleteProject(uid, projectId);
        if (promoted) await cloudUpsertProject(uid, promoted);
      });
    },
    [runCloudWrite],
  );

  const handleAddAttachment = useCallback(
    async (
      projectId: string,
      file: File,
      kind: AttachmentKind,
    ): Promise<ProjectAttachment> => {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const isBinary = detectBinaryContent(file.name, bytes);
      const textPreview = !isBinary
        ? new TextDecoder('utf-8', { fatal: false }).decode(bytes).slice(0, 8000)
        : undefined;

      const attachment: ProjectAttachment = {
        id: `att-${crypto.randomUUID()}`,
        projectId,
        name: file.name,
        kind,
        mimeType: file.type || 'application/octet-stream',
        size: file.size,
        createdAt: new Date().toISOString(),
        data: bytes,
        textPreview,
      };
      await saveAttachment(attachment);
      return attachment;
    },
    [],
  );

  const handleSummarizeProjects = useCallback(
    async (projectIds: string[]) => {
      const targets = projectsRef.current.filter((p) => projectIds.includes(p.id));
      if (targets.length === 0) return;

      setGeminiError(null);
      setSummarizingIds(new Set(projectIds));

      try {
        const payloadProjects = await Promise.all(
          targets.map(async (project) => {
            const files = await getProjectFiles(project.id);
            return buildGeminiExcerptPayload(project, files);
          }),
        );

        const response = await fetch('/api/gemini/summarize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ projects: payloadProjects }),
        });

        const data = (await response.json()) as {
          summaries?: Array<Omit<GeminiProjectSummary, 'generatedAt'>>;
          error?: string;
        };

        if (!response.ok) {
          throw new Error(data.error ?? `Request failed (${response.status})`);
        }

        const now = new Date().toISOString();
        const summaryMap = new Map<string, GeminiProjectSummary>();
        for (const s of data.summaries ?? []) {
          summaryMap.set(s.projectId, { ...s, generatedAt: now });
        }

        const updatedList = projectsRef.current.map((p) => {
          const summary = summaryMap.get(p.id);
          return summary ? { ...p, geminiSummary: summary } : p;
        });
        setProjects(updatedList);
        const changedProjects = updatedList.filter((p) => summaryMap.has(p.id));
        await saveProjectsBatch(changedProjects);
        void runCloudWrite(async (uid) => {
          for (const cp of changedProjects) {
            await cloudUpsertProject(uid, cp);
          }
        });
      } catch (err) {
        setGeminiError(
          err instanceof Error ? err.message : 'Failed to summarize projects with Gemini.',
        );
      } finally {
        setSummarizingIds(new Set());
      }
    },
    [runCloudWrite],
  );

  const handleOpenEditor = useCallback(async (project: ProjectRecord) => {
    const files = await getProjectFiles(project.id);
    setEditingTarget({ project, files });
    setView('projects');
  }, []);

  const openPublishModalForProject = useCallback(
    async (project: ProjectRecord, editedOrCurrentFiles?: ProjectFileRecord[]) => {
      const draft = draftsRef.current.find((d) => d.projectKey === project.projectKey);
      const baseProject =
        projectsRef.current
          .filter((p) => p.projectKey === project.projectKey && p.origin !== 'edited')
          .sort((a, b) => b.versionNumber - a.versionNumber)[0] ?? project;

      const [baseFiles, fallbackFiles] = await Promise.all([
        getProjectFiles(baseProject.id),
        editedOrCurrentFiles ? Promise.resolve(editedOrCurrentFiles) : getProjectFiles(project.id),
      ]);
      const filesToPush =
        editedOrCurrentFiles ?? (draft && draft.files.length > 0 ? draft.files : fallbackFiles);

      setPublishingTarget({
        project,
        files: filesToPush,
        baseCapturedFiles: baseFiles,
      });
    },
    [],
  );

  const handleSaveNewVersionFromEditor = useCallback(
    async (
      baseProject: ProjectRecord,
      draftFiles: ProjectFileRecord[],
    ): Promise<ProjectRecord> => {
      const existingVersions = projectsRef.current.filter(
        (p) => p.projectKey === baseProject.projectKey,
      );
      const { newVersion, updatedOlderVersions, activity } = await commitDraftFilesAsNewVersion({
        baseProject,
        existingVersions,
        draftFiles,
      });
      activity.action = 'local-edit';

      if (updatedOlderVersions.length > 0) {
        await saveProjectsBatch(updatedOlderVersions);
      }
      await saveProject(newVersion);
      await saveProjectFiles(newVersion.id, draftFiles);
      await saveActivity(activity);

      const olderIds = new Set(updatedOlderVersions.map((v) => v.id));
      setProjects((prev) => [
        newVersion,
        ...prev.map((p) => (olderIds.has(p.id) ? { ...p, isLatestVersion: false } : p)),
      ]);
      setActivities((prev) => [activity, ...prev]);
      setEditingTarget({ project: newVersion, files: draftFiles });
      await refreshDrafts();

      void runCloudWrite(async (uid) => {
        for (const older of updatedOlderVersions) await cloudUpsertProject(uid, older);
        await cloudUpsertProject(uid, newVersion);
        await cloudAddActivity(uid, activity);
        await cloudDeleteDraft(uid, baseProject.projectKey);
      });

      return newVersion;
    },
    [refreshDrafts, runCloudWrite],
  );

  const handleApplyGeneratedReadme = useCallback(
    async (
      project: ProjectRecord,
      baseFiles: ProjectFileRecord[],
      readmeContent: string,
      readmePath: string,
    ) => {
      const existingDraft = draftsRef.current.find((d) => d.projectKey === project.projectKey);
      const sourceFiles = existingDraft?.files.length ? existingDraft.files : baseFiles;
      const newReadmeFile = await createTextFileRecord(readmePath, readmeContent);

      const fileMap = new Map(sourceFiles.map((f) => [f.path, f]));
      fileMap.set(newReadmeFile.path, newReadmeFile);
      const nextFiles = Array.from(fileMap.values()).sort((a, b) => a.path.localeCompare(b.path));

      const nextDraft: ProjectDraft = {
        projectKey: project.projectKey,
        baseProjectId: project.id,
        baseVersionNumber: project.versionNumber,
        baseContentHash: project.contentHash,
        files: nextFiles,
        virtualFolders: existingDraft?.virtualFolders ?? [],
        updatedAt: new Date().toISOString(),
      };
      await saveDraft(nextDraft);
      await refreshDrafts();
      scheduleCloudDraftSync(nextDraft);

      const updatedProject: ProjectRecord = {
        ...project,
        readmePath,
        readmePreview: readmeContent.slice(0, 12000),
      };
      await saveProject(updatedProject);
      setProjects((prev) => prev.map((p) => (p.id === updatedProject.id ? updatedProject : p)));
      void runCloudWrite((uid) => cloudUpsertProject(uid, updatedProject));
    },
    [refreshDrafts, scheduleCloudDraftSync, runCloudWrite],
  );

  const handleProjectPublished = useCallback(
    async (project: ProjectRecord, payload: GitHubPublishResultPayload) => {
      const now = new Date().toISOString();
      const updatedProject: ProjectRecord = {
        ...project,
        publishedStatus: 'published-github',
        publishedRepoUrl: payload.repoUrl,
        publishedAt: now,
        linkedRepo: payload.repo,
        linkedBranch: payload.branch,
        sourceUrl: payload.sourceUrl || project.sourceUrl,
      };
      await saveProject(updatedProject);
      setProjects((prev) => prev.map((p) => (p.id === updatedProject.id ? updatedProject : p)));
      setEditingTarget((prev) =>
        prev && prev.project.id === updatedProject.id ? { ...prev, project: updatedProject } : prev,
      );

      const existingMapping = mappingsRef.current.find(
        (m) => m.projectKey === project.projectKey,
      );
      const acc = accountsRef.current.find((a) => a.id === project.accountId);
      const nextMapping: GitHubMapping = {
        projectKey: project.projectKey,
        accountId: project.accountId,
        accountLabel: acc?.name ?? project.accountLabel,
        projectName: project.name,
        sourceUrl: payload.sourceUrl || existingMapping?.sourceUrl || project.sourceUrl || '',
        repo: parseRepoSlug(payload.repo)?.slug ?? payload.repo,
        branch: payload.branch,
        lastRemoteCommitSha: payload.commitSha,
        lastRemoteTreeSha: payload.treeSha,
        lastCheckedAt: now,
        lastPushedCommitSha: payload.commitSha,
        lastPushedAt: now,
        syncStatus: 'waiting-ai-studio-pull',
        lastError: undefined,
      };
      await saveGitHubMapping(nextMapping);
      setMappings((prev) => {
        const exists = prev.some((m) => m.projectKey === nextMapping.projectKey);
        return exists
          ? prev.map((m) => (m.projectKey === nextMapping.projectKey ? nextMapping : m))
          : [nextMapping, ...prev];
      });

      const act: ActivityRecord = {
        id: `act-${crypto.randomUUID()}`,
        timestamp: now,
        accountId: project.accountId,
        accountLabel: acc?.name ?? project.accountLabel,
        projectName: project.name,
        projectKey: project.projectKey,
        sourceUrl: nextMapping.sourceUrl || undefined,
        captureMode: 'github-refresh',
        action: 'github-push',
        result: 'pushed',
        versionNumber: project.versionNumber,
        attempts: 1,
        reason: `Pushed changes to ${nextMapping.repo}@${nextMapping.branch} (${payload.commitSha.slice(0, 7)}). Waiting for user pull inside Google AI Studio.`,
      };
      await saveActivity(act);
      setActivities((prev) => [act, ...prev]);

      void runCloudWrite(async (uid) => {
        await cloudUpsertProject(uid, updatedProject);
        await cloudUpsertMapping(uid, nextMapping);
        await cloudAddActivity(uid, act);
      });
    },
    [runCloudWrite],
  );

  const handleConfirmPullVerified = useCallback(
    async (projectKey: string) => {
      const existing = mappingsRef.current.find((m) => m.projectKey === projectKey);
      if (!existing) return;
      const now = new Date().toISOString();
      const verified: GitHubMapping = {
        ...existing,
        syncStatus: 'verified',
        verifiedSyncedAt: now,
        lastError: undefined,
      };
      await saveGitHubMapping(verified);
      setMappings((prev) => prev.map((m) => (m.projectKey === projectKey ? verified : m)));

      const act: ActivityRecord = {
        id: `act-${crypto.randomUUID()}`,
        timestamp: now,
        accountId: existing.accountId,
        accountLabel: existing.accountLabel,
        projectName: existing.projectName,
        projectKey,
        sourceUrl: existing.sourceUrl || undefined,
        captureMode: 'github-refresh',
        action: 'pull-verified',
        result: 'verified',
        attempts: 1,
        reason: `User verified pulling ${existing.repo}@${existing.branch} back into original Google AI Studio project.`,
      };
      await saveActivity(act);
      setActivities((prev) => [act, ...prev]);

      void runCloudWrite(async (uid) => {
        await cloudUpsertMapping(uid, verified);
        await cloudAddActivity(uid, act);
      });
    },
    [runCloudWrite],
  );

  const handleRecordExportActivity = useCallback(
    async (exportedCount: number) => {
      const now = new Date().toISOString();
      const acc = accountsRef.current[0];
      const act: ActivityRecord = {
        id: `act-${crypto.randomUUID()}`,
        timestamp: now,
        accountId: acc?.id ?? 'workspace',
        accountLabel: 'All Accounts',
        projectName: `AI_Studio_Projects.zip (${exportedCount} ${exportedCount === 1 ? 'project' : 'projects'})`,
        projectKey: `export::${now}`,
        captureMode: 'zip-import',
        action: 'export',
        result: 'exported',
        attempts: 1,
        reason: `Downloaded combined AI-ready archive with PROJECT_INDEX.md, manifest.json, CAPTURE_REPORT.md, and AI_HANDOFF.md.`,
      };
      await saveActivity(act);
      setActivities((prev) => [act, ...prev]);
      void runCloudWrite((uid) => cloudAddActivity(uid, act));
    },
    [runCloudWrite],
  );

  const handleUpdateSettings = useCallback(
    async (next: AppSettings) => {
      await saveAppSettings(next);
      setSettings(next);
      if (
        next.defaultAccountId &&
        next.defaultAccountId !== settingsRef.current.defaultAccountId &&
        accountsRef.current.some((a) => a.id === next.defaultAccountId)
      ) {
        setSelectedAccountId(next.defaultAccountId);
      }
      void runCloudWrite((uid) => cloudUpsertPrefs(uid, next));
    },
    [runCloudWrite],
  );

  const handleSelectActiveAccount = useCallback(
    (accountId: string) => {
      setSelectedAccountId(accountId);
      if (accountId && accountId !== settingsRef.current.defaultAccountId) {
        const nextSettings: AppSettings = {
          ...settingsRef.current,
          defaultAccountId: accountId,
        };
        void handleUpdateSettings(nextSettings);
      }
    },
    [handleUpdateSettings],
  );

  const handleUpdateUiPrefs = useCallback((next: UiControlsPreferences) => {
    setUiPrefs(next);
    try {
      window.localStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors for lightweight UI preference flags
    }
  }, []);

  const handleClearActivity = useCallback(async () => {
    await clearActivityLogs();
    setActivities([]);
    if (firebaseUidRef.current) {
      await runCloudWrite((uid) => cloudClearActivities(uid));
    }
  }, [runCloudWrite]);

  const handleBackupRestored = useCallback(async () => {
    await reloadWorkspaceFromDb();
    const uid = firebaseUidRef.current;
    if (uid) {
      await runInitialCloudReconcile(uid);
    }
  }, [reloadWorkspaceFromDb, runInitialCloudReconcile]);

  // Google Drive Picker ZIP Import
  const handleImportFromDrive = useCallback(async () => {
    setDriveError(null);
    setDriveBusy(true);
    try {
      const accessToken = await ensureGoogleDriveAccessToken();
      const picked = await pickZipFilesFromGoogleDrive(accessToken);
      if (picked.length === 0) return;

      const downloadedFiles: File[] = [];
      for (const docItem of picked) {
        const file = await downloadPickedDriveZipAsFile(accessToken, docItem);
        downloadedFiles.push(file);
      }

      await handleImportFilesSelected(downloadedFiles, selectedAccountId);

      const now = new Date().toISOString();
      const targetAcc =
        accountsRef.current.find((a) => a.id === selectedAccountId) ?? accountsRef.current[0];
      const act: ActivityRecord = {
        id: `act-${crypto.randomUUID()}`,
        timestamp: now,
        accountId: targetAcc?.id ?? 'workspace',
        accountLabel: targetAcc?.name ?? 'Google Drive',
        projectName: `${downloadedFiles.length} ${downloadedFiles.length === 1 ? 'ZIP' : 'ZIPs'} from Google Drive`,
        projectKey: `drive-import::${now}`,
        captureMode: 'zip-import',
        action: 'drive-import',
        result: 'new',
        attempts: 1,
        reason: `Picked and queued ${downloadedFiles.map((f) => f.name).join(', ')} via Google Drive Picker.`,
      };
      await saveActivity(act);
      setActivities((prev) => [act, ...prev]);
      void runCloudWrite((uid) => cloudAddActivity(uid, act));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Drive import failed.';
      setDriveError(msg);
      setAuthError(msg);
    } finally {
      setDriveBusy(false);
    }
  }, [handleImportFilesSelected, runCloudWrite, selectedAccountId]);

  // Prepare Confirmed Drive Backup (called from ExportView or SyncView)
  const handleOpenDriveBackupConfirm = useCallback(
    async (params: {
      filename: string;
      blob: Blob;
      projectCount: number;
      totalFilesCount: number;
    }) => {
      setDriveError(null);
      setPendingDriveBackup({
        filename: params.filename,
        projectCount: params.projectCount,
        totalFilesCount: params.totalFilesCount,
        archiveSizeBytes: params.blob.size,
        signedInEmail:
          signedInProfileRef.current?.email ||
          signedInProfileRef.current?.name ||
          'Sign in with Google to confirm destination account',
        archiveBlob: params.blob,
        description: `Combined archive of ${params.projectCount} AI Studio projects (${params.totalFilesCount} files) exported from AI Studio Project Collector.`,
      });
    },
    [],
  );

  const handlePrepareDriveBackupAll = useCallback(async () => {
    if (projectsRef.current.length === 0) return;
    setDriveBusy(true);
    setDriveError(null);
    try {
      const selected = selectProjectsForExport(
        projectsRef.current,
        null,
        settingsRef.current.exportIncludeOlderVersions,
      );
      const filesMap = new Map<string, ProjectFileRecord[]>();
      const attachmentsMap = new Map<string, ProjectAttachment[]>();
      const draftMap = new Map(draftsRef.current.map((d) => [d.projectKey, d]));

      const allAttachments = await getAllAttachments();
      for (const att of allAttachments) {
        const list = attachmentsMap.get(att.projectId) ?? [];
        list.push(att);
        attachmentsMap.set(att.projectId, list);
      }

      for (const proj of selected) {
        const draft = settingsRef.current.exportIncludeDrafts
          ? draftMap.get(proj.projectKey)
          : undefined;
        if (draft && proj.isLatestVersion) {
          filesMap.set(proj.id, draft.files);
        } else {
          filesMap.set(proj.id, await getProjectFiles(proj.id));
        }
      }

      const plans = buildExportPlan(
        selected,
        filesMap,
        attachmentsMap,
        settingsRef.current.exportIncludeOlderVersions,
      );
      const blob = await generateCombinedArchiveBlob(
        plans,
        projectsRef.current,
        activitiesRef.current,
      );
      const totalFilesCount = plans.reduce((acc, p) => acc + p.includedFiles.length, 0);
      await handleOpenDriveBackupConfirm({
        filename: `AI_Studio_Projects_${new Date().toISOString().slice(0, 10)}.zip`,
        blob,
        projectCount: plans.length,
        totalFilesCount,
      });
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Failed to package Drive backup archive.');
    } finally {
      setDriveBusy(false);
    }
  }, [handleOpenDriveBackupConfirm]);

  const handleConfirmDriveBackup = useCallback(async () => {
    if (!pendingDriveBackup) return;
    setUploadingDriveBackup(true);
    setDriveError(null);
    try {
      const accessToken = await ensureGoogleDriveAccessToken();
      const uploaded = await uploadBackupZipToGoogleDrive({
        accessToken,
        filename: pendingDriveBackup.filename,
        blob: pendingDriveBackup.archiveBlob,
        description: pendingDriveBackup.description,
      });

      const now = new Date().toISOString();
      const acc = accountsRef.current[0];
      const act: ActivityRecord = {
        id: `act-${crypto.randomUUID()}`,
        timestamp: now,
        accountId: acc?.id ?? 'workspace',
        accountLabel: signedInProfileRef.current?.email || 'Google Drive',
        projectName: `${uploaded.name} (${pendingDriveBackup.projectCount} projects)`,
        projectKey: `drive-backup::${now}`,
        sourceUrl: uploaded.webViewLink,
        captureMode: 'zip-import',
        action: 'drive-backup',
        result: 'exported',
        attempts: 1,
        reason: `Uploaded confirmed workspace backup archive (${pendingDriveBackup.totalFilesCount} files) to Google Drive folder "AI Studio Collector Backups".`,
      };
      await saveActivity(act);
      setActivities((prev) => [act, ...prev]);
      void runCloudWrite((uid) => cloudAddActivity(uid, act));

      setLastDriveBackupName(uploaded.name);
      setPendingDriveBackup(null);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Google Drive upload failed.');
    } finally {
      setUploadingDriveBackup(false);
    }
  }, [pendingDriveBackup, runCloudWrite]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-600 dark:bg-slate-950 dark:text-slate-300">
        <div className="flex items-center gap-2.5 text-sm font-medium">
          <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
          Loading your project collector workspace...
        </div>
      </div>
    );
  }

  const latestCount = projects.filter((p) => p.isLatestVersion).length;
  const waitingPullCount = mappings.filter(
    (m) => m.syncStatus === 'waiting-ai-studio-pull' || m.syncStatus === 'conflict',
  ).length;

  const navItems: Array<{
    id: AppView;
    label: string;
    mobileLabel: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }> = [
    { id: 'dashboard', label: 'Dashboard', mobileLabel: 'Home', icon: LayoutDashboard },
    {
      id: 'accounts',
      label: 'Accounts',
      mobileLabel: 'Accounts',
      icon: Users,
      count: accounts.length > 0 ? accounts.length : undefined,
    },
    {
      id: 'projects',
      label: 'Projects',
      mobileLabel: 'Projects',
      icon: FolderGit2,
      count: latestCount > 0 ? latestCount : undefined,
    },
    {
      id: 'sync',
      label: uiPrefs.showGitHubTools ? 'Sync' : 'Cloud & Drive',
      mobileLabel: 'Sync',
      icon: GitBranch,
      count: uiPrefs.showGitHubTools && waitingPullCount > 0 ? waitingPullCount : undefined,
    },
    {
      id: 'activity',
      label: 'Activity',
      mobileLabel: 'Activity',
      icon: Activity,
    },
    { id: 'exports', label: 'Exports', mobileLabel: 'Exports', icon: Download },
    { id: 'settings', label: 'Settings', mobileLabel: 'Settings', icon: Settings },
  ];

  const activeAccount = accounts.find((a) => a.id === selectedAccountId) ?? accounts[0] ?? null;

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Desktop Left Sidebar (240px) */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:flex">
        <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setEditingTarget(null);
              setView('dashboard');
            }}
            className="flex items-center gap-2.5 text-left"
          >
            <svg
              viewBox="0 0 28 28"
              className="h-7 w-7 shrink-0"
              aria-hidden="true"
            >
              <rect x="0" y="0" width="28" height="28" rx="7" fill="#0284c7" />
              <rect x="4" y="4" width="12" height="12" rx="3" fill="#f4f9fd" />
              <rect x="18" y="4" width="6" height="6" rx="2" fill="#f96714" />
              <rect x="18" y="12" width="6" height="6" rx="2" fill="#ecc01a" />
              <rect x="4" y="18" width="12" height="6" rx="2" fill="#1b7f3e" />
              <rect x="18" y="20" width="6" height="4" rx="1.5" fill="#dc2626" />
            </svg>
            <div>
              <span className="block font-display text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                AI Studio Collector
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                Multi-Account Workspace
              </span>
            </div>
          </button>
        </div>

        <nav aria-label="Workspace sections" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setEditingTarget(null);
                  setView(item.id);
                }}
                aria-current={active ? 'page' : undefined}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  active
                    ? 'border border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800/70 dark:bg-blue-950/60 dark:text-blue-200'
                    : 'border border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-blue-600 dark:text-blue-400' : ''
                    }`}
                    aria-hidden="true"
                  />
                  {item.label}
                </span>
                {item.count !== undefined && (
                  <span
                    className={`text-xs font-medium tabular-nums ${
                      active
                        ? 'text-blue-700 dark:text-blue-300'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Sidebar Footer: Google Profile + Quick Theme Switch */}
        <div className="space-y-3 border-t border-slate-200 p-4 dark:border-slate-800">
          {signedInProfile ? (
            <div className="flex items-center gap-2.5">
              {signedInProfile.avatarUrl ? (
                <img
                  src={signedInProfile.avatarUrl}
                  alt={signedInProfile.name}
                  className="h-8 w-8 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                />
              ) : (
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                  {signedInProfile.name.slice(0, 1).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                  {signedInProfile.name}
                </div>
                <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {signedInProfile.email}
                </div>
              </div>
              <button
                type="button"
                title="Sign out"
                aria-label="Sign out"
                onClick={handleSignOut}
                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-950/50 dark:hover:text-red-300"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={authBusy}
              onClick={triggerGooglePicker}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <GoogleLogoSvg className="h-3.5 w-3.5" />
              Sign in with Google
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              handleUpdateSettings({
                ...settings,
                theme: settings.theme === 'dark' ? 'light' : 'dark',
              })
            }
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span className="flex items-center gap-2">
              {settings.theme === 'dark' ? (
                <Moon className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
              ) : (
                <Sun className="h-3.5 w-3.5 text-mandarin-600" aria-hidden="true" />
              )}
              {settings.theme === 'dark' ? 'Dark theme' : 'Light theme'}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Switch</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setEditingTarget(null);
                  setView('dashboard');
                }}
                className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-slate-900 dark:text-white lg:hidden"
              >
                <svg
                  viewBox="0 0 28 28"
                  className="h-6 w-6 shrink-0"
                  aria-hidden="true"
                >
                  <rect x="0" y="0" width="28" height="28" rx="7" fill="#0284c7" />
                  <rect x="4" y="4" width="12" height="12" rx="3" fill="#f4f9fd" />
                  <rect x="18" y="4" width="6" height="6" rx="2" fill="#f96714" />
                  <rect x="18" y="12" width="6" height="6" rx="2" fill="#ecc01a" />
                  <rect x="4" y="18" width="12" height="6" rx="2" fill="#1b7f3e" />
                  <rect x="18" y="20" width="6" height="4" rx="1.5" fill="#dc2626" />
                </svg>
                <span>AI Studio Collector</span>
              </button>

              <div className="hidden items-center gap-2 text-xs text-slate-600 dark:text-slate-400 sm:flex">
                <span className="whitespace-nowrap">Account:</span>
                {accounts.length > 0 ? (
                  <select
                    aria-label="Active workspace account"
                    value={activeAccount?.id ?? ''}
                    onChange={(e) => handleSelectActiveAccount(e.target.value)}
                    className="min-h-[34px] max-w-[230px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                        {acc.email ? ` (${acc.email})` : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <button
                    type="button"
                    onClick={() => setView('accounts')}
                    className="font-semibold text-blue-700 hover:underline dark:text-blue-400"
                  >
                    Link an account →
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {uiPrefs.showGitHubTools && mappings.length > 0 && (
                <button
                  type="button"
                  disabled={refreshingRepos}
                  onClick={handleRefreshLinkedProjects}
                  className="hidden min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 sm:inline-flex"
                >
                  {refreshingRepos ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Refresh linked projects
                </button>
              )}

              <input
                ref={headerZipInputRef}
                type="file"
                multiple
                accept=".zip,application/zip"
                aria-label="Import project ZIPs from header"
                className="sr-only"
                onChange={(e) => {
                  if (e.target.files?.length) {
                    const targetId = selectedAccountId || accounts[0]?.id || '';
                    void handleImportFilesSelected(e.target.files, targetId);
                    e.target.value = '';
                    setEditingTarget(null);
                    setView('dashboard');
                  }
                }}
              />
              <button
                type="button"
                onClick={() => headerZipInputRef.current?.click()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Import project ZIPs
              </button>
            </div>
          </div>

          {/* Mobile 7-page Navigation */}
          <nav
            aria-label="Mobile sections"
            className="flex overflow-x-auto border-t border-slate-100 bg-slate-50/70 px-2 dark:border-slate-800 dark:bg-slate-950/60 lg:hidden"
          >
            {navItems.map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setEditingTarget(null);
                    setView(item.id);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`shrink-0 border-b-2 px-3 py-2.5 text-center text-xs font-medium whitespace-nowrap ${
                    active
                      ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                      : 'border-transparent text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {item.mobileLabel}
                  {item.count !== undefined ? ` (${item.count})` : ''}
                </button>
              );
            })}
          </nav>
        </header>

        {/* Pending Google Link Banner if user has unlinked Google session outside Accounts view */}
        {pendingLinkProfile && view !== 'accounts' && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200 sm:px-6 lg:px-8">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
              <span>
                Signed in as <strong>{pendingLinkProfile.email}</strong>. Confirm whether to add this Google account to your workspace.
              </span>
              <button
                type="button"
                onClick={() => setView('accounts')}
                className="rounded-md bg-amber-900 px-3 py-1 font-medium text-white hover:bg-amber-800 dark:bg-amber-700"
              >
                Review &amp; Link Account
              </button>
            </div>
          </div>
        )}

        <main className="flex-1">
          {view === 'dashboard' && (
            <DashboardView
              signedInProfile={signedInProfile}
              authBusy={authBusy}
              authError={authError}
              onSignInWithGoogle={triggerGooglePicker}
              onSwitchGoogleAccount={triggerGooglePicker}
              onSignOut={handleSignOut}
              accounts={accounts}
              selectedAccountId={selectedAccountId}
              onSelectAccount={handleSelectActiveAccount}
              onCreateLocalAccount={handleAddLocalAccount}
              projects={projects}
              mappings={mappings}
              activities={activities}
              settings={settings}
              importQueue={importQueue}
              onImportFilesSelected={handleImportFilesSelected}
              onImportItemAccountChange={handleImportItemAccountChange}
              onResolveAmbiguousZip={handleResolveAmbiguousZip}
              onClearImportQueue={() =>
                setImportQueue((prev) =>
                  prev.filter(
                    (q) =>
                      q.status === 'pending' ||
                      q.status === 'processing' ||
                      q.status === 'needs-resolution',
                  ),
                )
              }
              refreshingRepos={refreshingRepos}
              lastRefreshSummary={lastRefreshSummary}
              onRefreshLinkedProjects={handleRefreshLinkedProjects}
              cloudSyncState={cloudSyncState}
              onSyncCloudNow={handleSyncCloudNow}
              driveBusy={driveBusy}
              onImportFromDrive={handleImportFromDrive}
              onOpenAccounts={() => setView('accounts')}
              onOpenProjects={() => setView('projects')}
              onOpenProjectEditor={handleOpenEditor}
              onOpenSync={() => setView('sync')}
              onOpenExports={() => setView('exports')}
              onOpenSettings={() => setView('settings')}
              showGitHubTools={uiPrefs.showGitHubTools}
            />
          )}

          {view === 'accounts' && (
            <AccountsView
              signedInProfile={signedInProfile}
              pendingLinkProfile={pendingLinkProfile}
              authBusy={authBusy}
              authError={authError}
              accounts={accounts}
              projects={projects}
              activeAccountId={selectedAccountId}
              onSelectActiveAccount={handleSelectActiveAccount}
              onSignInWithGoogle={triggerGooglePicker}
              onAddAnotherGoogleAccount={triggerGooglePicker}
              onSwitchGoogleAccount={triggerGooglePicker}
              onSignOut={handleSignOut}
              onConfirmLinkGoogleAccount={handleConfirmLinkGoogleAccount}
              onCancelPendingLink={() => setPendingLinkProfile(null)}
              onAddLocalAccount={handleAddLocalAccount}
              onUpdateAccount={handleUpdateAccount}
              onDeleteAccount={handleDeleteAccount}
              showAdvancedDetails={uiPrefs.showAdvancedDetails}
              onOpenSettings={() => setView('settings')}
            />
          )}

          {view === 'projects' && editingTarget && (
            <ProjectEditor
              key={editingTarget.project.id}
              project={editingTarget.project}
              allVersions={projects
                .filter((p) => p.projectKey === editingTarget.project.projectKey)
                .sort((a, b) => b.versionNumber - a.versionNumber)}
              initialCapturedFiles={editingTarget.files}
              geminiAvailable={geminiAvailable}
              showGitHubTools={uiPrefs.showGitHubTools}
              showAiTools={uiPrefs.showAiTools}
              autosaveDelayMs={settings.autosaveDelayMs}
              editorTabSize={settings.editorTabSize}
              onClose={() => {
                setEditingTarget(null);
                refreshDrafts();
              }}
              onSaveNewVersion={(draftFiles) =>
                handleSaveNewVersionFromEditor(editingTarget.project, draftFiles)
              }
              onOpenPublishModal={(files) =>
                openPublishModalForProject(editingTarget.project, files)
              }
              onDraftStatusChange={() => {
                refreshDrafts();
              }}
              onDraftSaved={scheduleCloudDraftSync}
              onDraftDeleted={(pk) => {
                void runCloudWrite((uid) => cloudDeleteDraft(uid, pk));
              }}
            />
          )}

          {view === 'projects' && !editingTarget && (
            <ProjectsView
              projects={projects}
              accounts={accounts}
              mappings={mappings}
              duplicateMap={duplicateMap}
              draftsByKey={draftsByKey}
              selectedProjectIds={selectedProjectIds}
              onToggleSelectProject={(id) =>
                setSelectedProjectIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              onSelectManyProjects={(ids, selected) =>
                setSelectedProjectIds((prev) => {
                  const next = new Set(prev);
                  for (const id of ids) {
                    if (selected) next.add(id);
                    else next.delete(id);
                  }
                  return next;
                })
              }
              onUpdateProject={handleUpdateProject}
              onDeleteProject={handleDeleteProject}
              onAddAttachment={handleAddAttachment}
              onDeleteAttachment={deleteAttachment}
              onOpenEditor={handleOpenEditor}
              onOpenPublish={(project, files) => openPublishModalForProject(project, files)}
              onApplyGeneratedReadme={handleApplyGeneratedReadme}
              onGoToDashboard={() => setView('dashboard')}
              onGoToExport={() => setView('exports')}
              geminiAvailable={geminiAvailable}
              showGitHubTools={uiPrefs.showGitHubTools}
              showAiTools={uiPrefs.showAiTools}
              showAdvancedDetails={uiPrefs.showAdvancedDetails}
              onSummarizeProjects={handleSummarizeProjects}
              summarizingIds={summarizingIds}
              geminiError={geminiError}
            />
          )}

          {view === 'sync' && (
            <SyncView
              signedInProfile={signedInProfile}
              cloudSyncState={cloudSyncState}
              onSyncCloudNow={handleSyncCloudNow}
              onSignInWithGoogle={triggerGooglePicker}
              driveBusy={driveBusy}
              driveError={driveError}
              lastDriveBackupName={lastDriveBackupName}
              onImportFromDrive={handleImportFromDrive}
              onPrepareDriveBackupAll={handlePrepareDriveBackupAll}
              accounts={accounts}
              projects={projects}
              draftsByKey={draftsByKey}
              mappings={mappings}
              settings={settings}
              githubTokenInMemory={githubTokenInMemory}
              refreshingAll={refreshingRepos}
              refreshingKey={refreshingKey}
              onRefreshAll={handleRefreshLinkedProjects}
              onRefreshSingle={handleRefreshSingleMapping}
              onSaveMapping={handleSaveMapping}
              onDeleteMapping={handleDeleteMapping}
              onConfirmPullVerified={handleConfirmPullVerified}
              onOpenEditor={handleOpenEditor}
              onOpenPublishForProject={(proj) => openPublishModalForProject(proj)}
              showGitHubTools={uiPrefs.showGitHubTools}
              onOpenSettings={() => setView('settings')}
            />
          )}

          {view === 'activity' && (
            <ActivityView
              activities={activities}
              accounts={accounts}
              onClearActivity={handleClearActivity}
            />
          )}

          {view === 'exports' && (
            <ExportView
              projects={projects}
              activities={activities}
              draftsByKey={draftsByKey}
              selectedProjectIds={selectedProjectIds}
              defaultIncludeOlderVersions={settings.exportIncludeOlderVersions}
              defaultIncludeDrafts={settings.exportIncludeDrafts}
              onToggleSelectProject={(id) =>
                setSelectedProjectIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              onSelectManyProjects={(ids, selected) =>
                setSelectedProjectIds((prev) => {
                  const next = new Set(prev);
                  for (const id of ids) {
                    if (selected) next.add(id);
                    else next.delete(id);
                  }
                  return next;
                })
              }
              onGoToDashboard={() => setView('dashboard')}
              onRecordExportActivity={handleRecordExportActivity}
              onSaveBackupToDrive={handleOpenDriveBackupConfirm}
              geminiAvailable={geminiAvailable}
              showAiTools={uiPrefs.showAiTools}
              onSummarizeProjects={handleSummarizeProjects}
              summarizingIds={summarizingIds}
              geminiError={geminiError}
            />
          )}

          {view === 'settings' && (
            <SettingsView
              settings={settings}
              uiPrefs={uiPrefs}
              accounts={accounts}
              githubTokenInMemory={githubTokenInMemory}
              cloudSyncState={cloudSyncState}
              signedInEmail={signedInProfile?.email ?? null}
              activityCount={activities.length}
              onUpdateSettings={handleUpdateSettings}
              onUpdateUiPrefs={handleUpdateUiPrefs}
              onChangeGitHubTokenInMemory={setGitHubTokenInMemory}
              onSyncCloudNow={handleSyncCloudNow}
              onClearActivity={handleClearActivity}
              onBackupRestored={handleBackupRestored}
            />
          )}
        </main>
      </div>

      {publishingTarget && (
        <PublishModal
          project={publishingTarget.project}
          files={publishingTarget.files}
          baseCapturedFiles={publishingTarget.baseCapturedFiles}
          existingMapping={mappings.find(
            (m) => m.projectKey === publishingTarget.project.projectKey,
          )}
          sessionGitHubToken={githubTokenInMemory}
          onClose={() => setPublishingTarget(null)}
          onPublished={(payload) => handleProjectPublished(publishingTarget.project, payload)}
          onConfirmPullVerified={handleConfirmPullVerified}
        />
      )}

      {pendingDriveBackup && (
        <DriveBackupConfirmModal
          pending={pendingDriveBackup}
          uploading={uploadingDriveBackup}
          error={driveError}
          onCancel={() => {
            if (!uploadingDriveBackup) setPendingDriveBackup(null);
          }}
          onConfirm={handleConfirmDriveBackup}
        />
      )}
    </div>
  );
}
