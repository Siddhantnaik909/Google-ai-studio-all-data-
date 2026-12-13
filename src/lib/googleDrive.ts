export interface PickedDriveZipFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
}

export interface UploadedDriveBackupResult {
  id: string;
  name: string;
  webViewLink?: string;
}

interface GooglePickerDoc {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
}

interface GooglePickerCallbackData {
  action: string;
  docs?: GooglePickerDoc[];
}

declare global {
  interface Window {
    gapi?: {
      load: (api: string, callback: () => void) => void;
    };
    google?: {
      picker?: {
        Action: {
          PICKED: string;
          CANCEL: string;
        };
        ViewId: {
          DOCS: string;
          FOLDERS: string;
        };
        Feature: {
          MULTISELECT_ENABLED: string;
        };
        DocsView: new (viewId: string) => {
          setIncludeFolders: (flag: boolean) => unknown;
          setSelectFolderEnabled: (flag: boolean) => unknown;
          setMimeTypes: (mimeTypes: string) => unknown;
        };
        PickerBuilder: new () => {
          addView: (view: unknown) => unknown;
          enableFeature: (feature: string) => unknown;
          setOAuthToken: (token: string) => unknown;
          setCallback: (cb: (data: GooglePickerCallbackData) => void) => unknown;
          setOrigin: (origin: string) => unknown;
          setTitle: (title: string) => unknown;
          build: () => { setVisible: (visible: boolean) => void };
        };
      };
    };
  }
}

let pickerScriptPromise: Promise<void> | null = null;

function ensureGooglePickerLoaded(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Picker is only available in the browser.'));
  }
  if (window.google?.picker) {
    return Promise.resolve();
  }
  if (pickerScriptPromise) {
    return pickerScriptPromise;
  }

  pickerScriptPromise = new Promise<void>((resolve, reject) => {
    const existingScript = document.querySelector('script[src="https://apis.google.com/js/api.js"]');
    const onScriptLoaded = () => {
      if (!window.gapi) {
        pickerScriptPromise = null;
        reject(new Error('Google API loader failed to initialize.'));
        return;
      }
      window.gapi.load('picker', () => {
        if (window.google?.picker) {
          resolve();
        } else {
          pickerScriptPromise = null;
          reject(new Error('Google Picker library failed to load.'));
        }
      });
    };

    if (existingScript) {
      if (window.gapi) {
        onScriptLoaded();
      } else {
        existingScript.addEventListener('load', onScriptLoaded, { once: true });
        existingScript.addEventListener(
          'error',
          () => {
            pickerScriptPromise = null;
            reject(new Error('Failed to load Google Picker script.'));
          },
          { once: true },
        );
      }
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = onScriptLoaded;
    script.onerror = () => {
      pickerScriptPromise = null;
      reject(new Error('Failed to load Google Picker script from apis.google.com.'));
    };
    document.head.appendChild(script);
  });

  return pickerScriptPromise;
}

function getPickerOrigin(): string {
  if (window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0) {
    return window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1];
  }
  return window.location.origin;
}

/**
 * Opens Google Picker filtered for exported AI Studio .zip files (multi-select enabled).
 * Never uses a developer key, per Google Picker API guidance.
 */
export async function pickZipFilesFromGoogleDrive(
  accessToken: string,
): Promise<PickedDriveZipFile[]> {
  await ensureGooglePickerLoaded();
  const pickerNs = window.google?.picker;
  if (!pickerNs) {
    throw new Error('Google Picker SDK is unavailable.');
  }

  return new Promise<PickedDriveZipFile[]>((resolve, reject) => {
    try {
      const docsView = new pickerNs.DocsView(pickerNs.ViewId.DOCS);
      docsView.setIncludeFolders(true);
      docsView.setMimeTypes('application/zip,application/x-zip-compressed,multipart/x-zip');

      const builder = new pickerNs.PickerBuilder();
      builder.setTitle('Select Google AI Studio Project ZIPs');
      builder.addView(docsView);
      builder.enableFeature(pickerNs.Feature.MULTISELECT_ENABLED);
      builder.setOAuthToken(accessToken);
      builder.setOrigin(getPickerOrigin());
      builder.setCallback((data: GooglePickerCallbackData) => {
        if (data.action === pickerNs.Action.PICKED) {
          const picked = (data.docs ?? []).map((doc) => ({
            id: doc.id,
            name: doc.name.endsWith('.zip') ? doc.name : `${doc.name}.zip`,
            mimeType: doc.mimeType || 'application/zip',
            sizeBytes: doc.sizeBytes,
          }));
          resolve(picked);
        } else if (data.action === pickerNs.Action.CANCEL) {
          resolve([]);
        }
      });

      const picker = builder.build();
      picker.setVisible(true);
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Could not open Google Drive Picker.'));
    }
  });
}

/**
 * Streams a picked Drive ZIP into a browser File so it enters the standard multi-ZIP collector queue.
 */
export async function downloadPickedDriveZipAsFile(
  accessToken: string,
  picked: PickedDriveZipFile,
): Promise<File> {
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(picked.id)}?alt=media`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (!resp.ok) {
    if (resp.status === 401 || resp.status === 403) {
      throw new Error(
        `Google Drive authorization expired or lacks permission for "${picked.name}". Re-sign in and try again.`,
      );
    }
    throw new Error(`Failed to download "${picked.name}" from Google Drive (HTTP ${resp.status}).`);
  }

  const blob = await resp.blob();
  return new File([blob], picked.name, {
    type: 'application/zip',
    lastModified: Date.now(),
  });
}

async function ensureCollectorBackupFolderId(accessToken: string): Promise<string | null> {
  const q = encodeURIComponent(
    "name = 'AI Studio Collector Backups' and mimeType = 'application/vnd.google-apps.folder' and trashed = false",
  );
  const searchResp = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=1`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
  if (searchResp.ok) {
    const data = (await searchResp.json()) as { files?: Array<{ id: string; name: string }> };
    if (data.files && data.files[0]?.id) {
      return data.files[0].id;
    }
  }

  const createResp = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: 'AI Studio Collector Backups',
      mimeType: 'application/vnd.google-apps.folder',
      description: 'Combined project archives backed up from AI Studio Project Collector.',
    }),
  });
  if (!createResp.ok) return null;
  const created = (await createResp.json()) as { id?: string };
  return created.id ?? null;
}

/**
 * Uploads an archive blob to the signed-in user's Google Drive (`drive.file`).
 * MUST only be called after explicit user confirmation in the UI.
 */
export async function uploadBackupZipToGoogleDrive(params: {
  accessToken: string;
  filename: string;
  blob: Blob;
  description: string;
}): Promise<UploadedDriveBackupResult> {
  const folderId = await ensureCollectorBackupFolderId(params.accessToken);

  const metadata: Record<string, unknown> = {
    name: params.filename,
    mimeType: 'application/zip',
    description: params.description,
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  const boundary = `ai_collector_${crypto.randomUUID().replace(/-/g, '')}`;
  const metadataPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/zip\r\n\r\n`;
  const closingPart = `\r\n--${boundary}--`;

  const bodyBlob = new Blob([metadataPart, params.blob, closingPart]);

  const uploadResp = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: bodyBlob,
    },
  );

  if (!uploadResp.ok) {
    const errBody = await uploadResp.text().catch(() => '');
    if (uploadResp.status === 401 || uploadResp.status === 403) {
      throw new Error(
        'Google Drive write permission is missing or expired. Re-sign in with Google and approve Drive access.',
      );
    }
    throw new Error(`Google Drive backup upload failed (HTTP ${uploadResp.status}): ${errBody.slice(0, 200)}`);
  }

  return (await uploadResp.json()) as UploadedDriveBackupResult;
}
