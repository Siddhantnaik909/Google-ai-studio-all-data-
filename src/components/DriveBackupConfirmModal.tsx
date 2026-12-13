import React from 'react';
import { HardDriveUpload, Loader2, ShieldAlert, X } from 'lucide-react';
import { formatBytes } from '../lib/safety';

export interface PendingDriveBackupRequest {
  filename: string;
  projectCount: number;
  totalFilesCount: number;
  archiveSizeBytes: number;
  signedInEmail: string;
  archiveBlob: Blob;
  description: string;
}

interface DriveBackupConfirmModalProps {
  pending: PendingDriveBackupRequest;
  uploading: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export const DriveBackupConfirmModal: React.FC<DriveBackupConfirmModalProps> = ({
  pending,
  uploading,
  error,
  onCancel,
  onConfirm,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-backup-confirm-title"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <HardDriveUpload className="h-5 w-5 text-mandarin-600 dark:text-mandarin-400" aria-hidden="true" />
            <h2 id="drive-backup-confirm-title" className="text-base font-bold text-slate-900 dark:text-white">
              Confirm Save Backup to Google Drive
            </h2>
          </div>
          <button
            type="button"
            disabled={uploading}
            onClick={onCancel}
            aria-label="Cancel Drive backup"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs text-slate-700 dark:text-slate-300">
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              This action writes a new backup archive into your Google Drive folder{' '}
              <strong className="font-semibold">AI Studio Collector Backups</strong>. Confirm the details below before uploading.
            </span>
          </div>

          <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <dt className="font-medium text-slate-500 dark:text-slate-400">Google account</dt>
              <dd className="font-semibold text-slate-900 dark:text-white">{pending.signedInEmail}</dd>
            </div>
            <div className="flex items-center justify-between px-3.5 py-2.5">
              <dt className="font-medium text-slate-500 dark:text-slate-400">Backup filename</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-white">{pending.filename}</dd>
            </div>
            <div className="flex items-center justify-between px-3.5 py-2.5 tabular-nums">
              <dt className="font-medium text-slate-500 dark:text-slate-400">Projects included</dt>
              <dd className="font-semibold text-slate-900 dark:text-white">
                {pending.projectCount} {pending.projectCount === 1 ? 'project' : 'projects'} ({pending.totalFilesCount} files)
              </dd>
            </div>
            <div className="flex items-center justify-between px-3.5 py-2.5 tabular-nums">
              <dt className="font-medium text-slate-500 dark:text-slate-400">Archive size</dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-white">
                {formatBytes(pending.archiveSizeBytes)}
              </dd>
            </div>
          </dl>

          {error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-200">
              {error}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950/60">
          <button
            type="button"
            disabled={uploading}
            onClick={onCancel}
            className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={uploading}
            onClick={onConfirm}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-mandarin-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-mandarin-700 disabled:opacity-50"
          >
            {uploading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Uploading to Drive...
              </>
            ) : (
              <>
                <HardDriveUpload className="h-3.5 w-3.5" aria-hidden="true" />
                Confirm &amp; Save Backup
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
