import React, { useId, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Check,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  AccountLabel,
  ProjectRecord,
  SignedInGoogleProfile,
} from '../types';
import { getOAuthDiagnosticsInfo } from '../lib/googleAuth';
import { GoogleLogoSvg } from './DashboardView';

interface AccountsViewProps {
  signedInProfile: SignedInGoogleProfile | null;
  pendingLinkProfile: SignedInGoogleProfile | null;
  authBusy: boolean;
  authError: string | null;
  accounts: AccountLabel[];
  projects: ProjectRecord[];
  activeAccountId: string;
  onSelectActiveAccount: (accountId: string) => void;
  onSignInWithGoogle: () => Promise<void>;
  onAddAnotherGoogleAccount: () => Promise<void>;
  onSwitchGoogleAccount: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onConfirmLinkGoogleAccount: (params: {
    profile: SignedInGoogleProfile;
    labelName: string;
    attachToExistingAccountId?: string;
  }) => Promise<void>;
  onCancelPendingLink: () => void;
  onAddLocalAccount: (name: string, email?: string) => Promise<AccountLabel>;
  onUpdateAccount: (account: AccountLabel) => Promise<void>;
  onDeleteAccount: (accountId: string) => Promise<void>;
  showAdvancedDetails: boolean;
  onOpenSettings: () => void;
}

export const AccountsView: React.FC<AccountsViewProps> = ({
  signedInProfile,
  pendingLinkProfile,
  authBusy,
  authError,
  accounts,
  projects,
  activeAccountId,
  onSelectActiveAccount,
  onSignInWithGoogle,
  onAddAnotherGoogleAccount,
  onSwitchGoogleAccount,
  onSignOut,
  onConfirmLinkGoogleAccount,
  onCancelPendingLink,
  onAddLocalAccount,
  onUpdateAccount,
  onDeleteAccount,
  showAdvancedDetails,
  onOpenSettings,
}) => {
  const [linkLabel, setLinkLabel] = useState('');
  const [attachTargetId, setAttachTargetId] = useState<string>('new');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [localName, setLocalName] = useState('');
  const [localEmail, setLocalEmail] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [showOfflineForm, setShowOfflineForm] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const linkLabelId = useId();
  const localNameId = useId();
  const localEmailId = useId();

  const diagnostics = getOAuthDiagnosticsInfo();

  const projectCountByAccount = new Map<string, number>();
  for (const p of projects) {
    if (p.isLatestVersion) {
      projectCountByAccount.set(p.accountId, (projectCountByAccount.get(p.accountId) ?? 0) + 1);
    }
  }

  const legacyUnverifiedAccounts = accounts.filter((a) => !a.googleSub);

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 dark:border-slate-800 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Google Accounts &amp; Labels
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Link Google accounts to keep each account&apos;s projects separated.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowOfflineForm((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {showOfflineForm ? 'Hide Offline Form' : 'Offline Label'}
          </button>
          {!signedInProfile ? (
            <button
              type="button"
              disabled={authBusy}
              onClick={onSignInWithGoogle}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
            >
              <GoogleLogoSvg className="h-4 w-4" />
              Sign in with Google
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={authBusy}
                onClick={onAddAnotherGoogleAccount}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                Add another Google account
              </button>
              <button
                type="button"
                disabled={authBusy}
                onClick={onSwitchGoogleAccount}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Switch account
              </button>
              <button
                type="button"
                disabled={authBusy}
                onClick={onSignOut}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign out
              </button>
            </>
          )}
        </div>
      </div>

      {authError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">
          {authError}
        </div>
      )}

      {/* Pending Explicit Link Confirmation */}
      {pendingLinkProfile && (
        <section
          aria-label="Confirm linking Google account to workspace"
          className="rounded-xl border-2 border-blue-600 bg-blue-50/70 p-5 dark:border-blue-500 dark:bg-blue-950/30 space-y-4"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              {pendingLinkProfile.avatarUrl ? (
                <img
                  src={pendingLinkProfile.avatarUrl}
                  alt={pendingLinkProfile.name}
                  className="h-11 w-11 rounded-full border border-slate-200 object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-600 text-sm font-bold text-white">
                  {pendingLinkProfile.name.slice(0, 1).toUpperCase()}
                </div>
              )}
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Confirm Linking Signed-In Google Account
                </h2>
                <p className="text-xs text-slate-700 dark:text-slate-300">
                  {pendingLinkProfile.name} · {pendingLinkProfile.email} · Verified ID{' '}
                  <code className="font-mono">{pendingLinkProfile.googleSub}</code>
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {legacyUnverifiedAccounts.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Link mode
                </label>
                <select
                  value={attachTargetId}
                  onChange={(e) => setAttachTargetId(e.target.value)}
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="new">Create new linked workspace account</option>
                  {legacyUnverifiedAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      Verify &amp; attach to existing label "{acc.name}" ({projectCountByAccount.get(acc.id) ?? 0} projects)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor={linkLabelId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Workspace label
              </label>
              <input
                id={linkLabelId}
                type="text"
                value={
                  attachTargetId !== 'new'
                    ? accounts.find((a) => a.id === attachTargetId)?.name ?? ''
                    : linkLabel || pendingLinkProfile.name
                }
                disabled={attachTargetId !== 'new'}
                onChange={(e) => setLinkLabel(e.target.value)}
                placeholder="e.g. Work or Personal"
                className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={onCancelPendingLink}
              className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              Do Not Link
            </button>
            <button
              type="button"
              onClick={async () => {
                const chosenLabel =
                  attachTargetId !== 'new'
                    ? accounts.find((a) => a.id === attachTargetId)?.name ?? pendingLinkProfile.name
                    : linkLabel.trim() || pendingLinkProfile.name;
                await onConfirmLinkGoogleAccount({
                  profile: pendingLinkProfile,
                  labelName: chosenLabel,
                  attachToExistingAccountId: attachTargetId !== 'new' ? attachTargetId : undefined,
                });
                setLinkLabel('');
                setAttachTargetId('new');
              }}
              className="min-h-[38px] rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
            >
              Link Account to Workspace
            </button>
          </div>
        </section>
      )}

      {/* Current Session Card */}
      {signedInProfile && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3.5">
              {signedInProfile.avatarUrl ? (
                <img
                  src={signedInProfile.avatarUrl}
                  alt={signedInProfile.name}
                  className="h-12 w-12 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-600 text-base font-bold text-white">
                  {signedInProfile.name.slice(0, 1).toUpperCase()}
                </div>
              )}
              <div>
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                  <span>{signedInProfile.name}</span>
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  {signedInProfile.email} · Verified Google ID:{' '}
                  <code className="font-mono">{signedInProfile.googleSub}</code>
                </div>
              </div>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Active browser session
            </div>
          </div>
        </section>
      )}

      {/* Workspace Linked Accounts List */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <section
          className={`rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-4 ${
            showOfflineForm || showAdvancedDetails ? 'lg:col-span-8' : 'lg:col-span-12'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Workspace Accounts ({accounts.length})
            </h2>
            {!showAdvancedDetails && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-400"
              >
                OAuth URLs &amp; hosting settings are in Settings →
              </button>
            )}
          </div>

          {accounts.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center dark:border-slate-800 dark:bg-slate-800/40">
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                No accounts linked yet
              </p>
              <p className="mx-auto mt-1 max-w-md text-xs text-slate-600 dark:text-slate-400">
                Click <strong>Sign in with Google</strong> above to verify and link each Google account into this collector workspace.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {accounts.map((acc) => {
                const count = projectCountByAccount.get(acc.id) ?? 0;
                const isSelected = activeAccountId === acc.id;
                const isEditing = editingId === acc.id;

                return (
                  <li
                    key={acc.id}
                    className={`p-4 transition-colors ${
                      isSelected ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                    }`}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-center gap-3 min-w-0">
                        {acc.avatarUrl ? (
                          <img
                            src={acc.avatarUrl}
                            alt={acc.name}
                            className="h-9 w-9 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-xs font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            {acc.name.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          {isEditing ? (
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                aria-label="Edit account label"
                                className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!editName.trim()) return;
                                  await onUpdateAccount({ ...acc, name: editName.trim() });
                                  setEditingId(null);
                                }}
                                className="min-h-[34px] rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="min-h-[34px] rounded-lg border border-slate-300 px-2.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900 dark:text-white">
                                {acc.name}
                              </span>
                              {acc.googleSub ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                  Verified Google ID
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  · Local label
                                </span>
                              )}
                            </div>
                          )}

                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                            <span>{acc.email || 'No email'}</span>
                            <span aria-hidden="true">·</span>
                            <span>{count} {count === 1 ? 'project' : 'projects'}</span>
                            {showAdvancedDetails && acc.googleSub && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-[11px]">ID: {acc.googleSub}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onSelectActiveAccount(acc.id)}
                          className={`min-h-[34px] rounded-lg border px-3 text-xs font-medium ${
                            isSelected
                              ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {isSelected ? 'Default Target' : 'Use as Default'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Rename ${acc.name}`}
                          onClick={() => {
                            setEditingId(acc.id);
                            setEditName(acc.name);
                          }}
                          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        {count === 0 && (
                          <button
                            type="button"
                            aria-label={`Remove ${acc.name}`}
                            onClick={() => onDeleteAccount(acc.id)}
                            className="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-700 dark:text-slate-400 dark:hover:bg-red-950/50 dark:hover:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Optional Right Column: Offline Local Label + Advanced OAuth Config */}
        {(showOfflineForm || showAdvancedDetails) && (
          <div className="space-y-6 lg:col-span-4">
            {showOfflineForm && (
              <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Add Offline Account Label
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  For offline ZIP imports before signing in with Google.
                </p>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setLocalError(null);
                    const trimmed = localName.trim();
                    if (!trimmed) {
                      setLocalError('Enter an account label name.');
                      return;
                    }
                    if (accounts.some((a) => a.name.toLowerCase() === trimmed.toLowerCase())) {
                      setLocalError(`Account "${trimmed}" already exists.`);
                      return;
                    }
                    const created = await onAddLocalAccount(
                      trimmed,
                      localEmail.trim() || undefined,
                    );
                    onSelectActiveAccount(created.id);
                    setLocalName('');
                    setLocalEmail('');
                    setShowOfflineForm(false);
                  }}
                  className="space-y-2.5"
                >
                  <div>
                    <label htmlFor={localNameId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Label name
                    </label>
                    <input
                      id={localNameId}
                      type="text"
                      value={localName}
                      onChange={(e) => setLocalName(e.target.value)}
                      placeholder="e.g. Client Sandbox"
                      className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor={localEmailId} className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Email (optional)
                    </label>
                    <input
                      id={localEmailId}
                      type="email"
                      value={localEmail}
                      onChange={(e) => setLocalEmail(e.target.value)}
                      placeholder="name@gmail.com"
                      className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </div>
                  {localError && <p className="text-xs text-red-700 dark:text-red-400">{localError}</p>}
                  <button
                    type="submit"
                    className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add Local Label
                  </button>
                </form>
              </section>
            )}

            {showAdvancedDetails && (
              <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  OAuth Origins &amp; Redirect URLs
                </h2>
                <div className="space-y-2 text-[11px]">
                  {[
                    { key: 'dev', label: 'Deployed Dev Origin', val: diagnostics.deployedDevOrigin },
                    { key: 'shared', label: 'Deployed Shared Origin', val: diagnostics.deployedSharedOrigin },
                    { key: 'current', label: 'Current Browser Origin', val: diagnostics.currentOrigin },
                    { key: 'redir', label: 'Authorized Redirect URI', val: diagnostics.firebaseRedirectHandler },
                  ].map((row) => (
                    <div
                      key={row.key}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-800/50"
                    >
                      <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                        <span className="font-medium">{row.label}</span>
                        <button
                          type="button"
                          onClick={() => copyText(row.key, row.val)}
                          className="inline-flex items-center gap-1 text-blue-700 hover:underline dark:text-blue-400"
                        >
                          {copiedKey === row.key ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          {copiedKey === row.key ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <div className="mt-0.5 break-all font-mono text-slate-800 dark:text-slate-200">
                        {row.val}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
