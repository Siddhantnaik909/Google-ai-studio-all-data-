import JSZip from 'jszip';
import { AccountLabel, CaptureMode, ProjectFileRecord, ProjectRecord } from '../types';
import {
  detectBinaryContent,
  MAX_EXPANDED_BYTES,
  MAX_SINGLE_FILE_BYTES,
  MAX_ZIP_ENTRIES,
  sanitizeArchivePath,
} from './safety';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function yieldToMain(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function stripSharedTopFolder(paths: string[]): string | null {
  if (paths.length === 0) return null;
  const firstSegments = new Set<string>();
  let allNested = true;

  for (const p of paths) {
    const slash = p.indexOf('/');
    if (slash === -1) {
      allNested = false;
      break;
    }
    firstSegments.add(p.slice(0, slash));
    if (firstSegments.size > 1) break;
  }

  if (!allNested || firstSegments.size !== 1) return null;
  const candidate = Array.from(firstSegments)[0];
  const commonCodeRoots = new Set([
    'src',
    'app',
    'pages',
    'components',
    'public',
    'lib',
    'server',
    'api',
    'tests',
  ]);
  if (commonCodeRoots.has(candidate.toLowerCase())) {
    return null;
  }
  return candidate;
}

function cleanNameFromFilename(filename: string): string {
  return (
    filename
      .replace(/\.zip$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Untitled Project'
  );
}

export function normalizeSourceUrl(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl.trim());
    u.hash = '';
    const keepParams = new URLSearchParams();
    for (const [k, v] of u.searchParams.entries()) {
      if (['id', 'project'].includes(k.toLowerCase())) {
        keepParams.set(k, v);
      }
    }
    u.search = keepParams.toString();
    return u.toString().replace(/\/+$/, '');
  } catch {
    return rawUrl.trim();
  }
}

export function deriveProjectKey(params: {
  accountId: string;
  sourceUrl?: string;
  externalProjectKey?: string;
  projectName: string;
}): string {
  const normUrl = normalizeSourceUrl(params.sourceUrl);
  if (normUrl) {
    const driveMatch = normUrl.match(/\/(?:apps\/drive|apps|prompts)\/([A-Za-z0-9_-]{6,})/);
    if (driveMatch) {
      return `${params.accountId}::id::${driveMatch[1]}`;
    }
    return `${params.accountId}::url::${normUrl.toLowerCase()}`;
  }
  if (params.externalProjectKey?.trim()) {
    return `${params.accountId}::id::${params.externalProjectKey.trim()}`;
  }
  const slug = params.projectName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${params.accountId}::name::${slug || 'untitled'}`;
}

function extractReadmeTitleAndSummary(readme?: string): { title?: string; summary?: string } {
  if (!readme) return {};
  const lines = readme.split(/\r?\n/).map((l) => l.trim());
  let title: string | undefined;
  let summary: string | undefined;

  for (const line of lines) {
    if (!line) continue;
    if (!title && line.startsWith('#')) {
      const cleaned = line.replace(/^#+\s*/, '').trim();
      if (cleaned) title = cleaned.slice(0, 120);
      continue;
    }
    if (!summary && !line.startsWith('#') && !line.startsWith('```') && !line.startsWith('![')) {
      summary = line.slice(0, 240);
      break;
    }
  }
  return { title, summary };
}

function detectFramework(files: ProjectFileRecord[]): string {
  const byLowerPath = new Map<string, ProjectFileRecord>();
  for (const f of files) {
    byLowerPath.set(f.path.toLowerCase(), f);
  }

  const pkgFile = byLowerPath.get('package.json');
  if (pkgFile?.textContent) {
    try {
      const pkg = JSON.parse(pkgFile.textContent) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (deps['next']) return 'Next.js';
      if (deps['@angular/core']) return 'Angular';
      if (deps['nuxt']) return 'Nuxt';
      if (deps['svelte'] || deps['@sveltejs/kit']) return 'Svelte';
      if (deps['vue']) return 'Vue';
      if (deps['react'] && deps['vite']) return 'React + Vite';
      if (deps['react']) return 'React';
      if (deps['express']) return 'Node / Express';
      if (deps['vite']) return 'Vite';
      return 'Node.js';
    } catch {
      // ignore invalid package.json
    }
  }

  if (byLowerPath.has('requirements.txt') || byLowerPath.has('pyproject.toml')) {
    return 'Python';
  }
  if (byLowerPath.has('cargo.toml')) return 'Rust';
  if (byLowerPath.has('go.mod')) return 'Go';
  if (files.some((f) => f.path.endsWith('.tsx') || f.path.endsWith('.jsx'))) return 'React';
  if (files.some((f) => f.path.endsWith('.py'))) return 'Python';
  if (byLowerPath.has('index.html')) return 'Static HTML';
  if (files.some((f) => f.path.endsWith('.ts'))) return 'TypeScript';
  return 'General';
}

export interface ProcessZipOptions {
  projectKey?: string;
  sourceUrl?: string;
  displayName?: string;
  captureMode?: CaptureMode;
}

export interface ProcessZipResult {
  project: ProjectRecord;
  files: ProjectFileRecord[];
  warnings: string[];
  repairsApplied: string[];
}

export async function processZipFile(
  file: File,
  account: AccountLabel,
  onProgress?: (percent: number) => void,
  options?: ProcessZipOptions,
): Promise<ProcessZipResult> {
  onProgress?.(5);
  const warnings: string[] = [];
  const repairsApplied: string[] = [];

  if (file.size === 0) {
    throw new Error('ZIP file is empty (0 bytes).');
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw new Error('Could not read file from disk.');
  }

  onProgress?.(15);
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error(
      'Corrupt or unsupported ZIP archive. Re-export the project from Google AI Studio and try again.',
    );
  }

  const allEntries = Object.values(zip.files).filter((entry) => !entry.dir);
  if (allEntries.length === 0) {
    throw new Error('Archive contains no files.');
  }
  if (allEntries.length > MAX_ZIP_ENTRIES) {
    throw new Error(
      `Archive has ${allEntries.length.toLocaleString()} entries, exceeding the ${MAX_ZIP_ENTRIES.toLocaleString()} entry safety limit.`,
    );
  }

  let normalizedSlashes = false;
  const sanitizedEntries: Array<{ entry: JSZip.JSZipObject; path: string }> = [];
  for (const entry of allEntries) {
    const rawEntryName =
      (entry as JSZip.JSZipObject & { unsafeOriginalName?: string }).unsafeOriginalName ??
      entry.name;
    if (rawEntryName.startsWith('__MACOSX/') || rawEntryName === '__MACOSX') {
      continue;
    }
    if (rawEntryName.includes('\\')) {
      normalizedSlashes = true;
    }
    const check = sanitizeArchivePath(rawEntryName);
    if (!check.ok) {
      throw new Error(check.reason);
    }
    sanitizedEntries.push({ entry, path: check.path });
  }

  if (normalizedSlashes) {
    repairsApplied.push('Normalized Windows path separators to POSIX paths.');
  }

  if (sanitizedEntries.length === 0) {
    throw new Error('Archive contains no importable project files.');
  }

  const sharedRoot = stripSharedTopFolder(sanitizedEntries.map((e) => e.path));
  if (sharedRoot) {
    repairsApplied.push(`Stripped extra enclosing folder "${sharedRoot}/" while keeping source files intact.`);
  }

  const normalizedEntries = sanitizedEntries.map((item) => ({
    entry: item.entry,
    path: sharedRoot ? item.path.slice(sharedRoot.length + 1) : item.path,
  }));

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const files: ProjectFileRecord[] = [];
  let totalExpandedBytes = 0;

  for (let i = 0; i < normalizedEntries.length; i++) {
    const { entry, path } = normalizedEntries[i];
    const bytes = await entry.async('uint8array');

    if (bytes.byteLength > MAX_SINGLE_FILE_BYTES) {
      throw new Error(
        `File "${path}" is ${(bytes.byteLength / (1024 * 1024)).toFixed(1)} MB, exceeding the ${MAX_SINGLE_FILE_BYTES / (1024 * 1024)} MB per-file safety limit.`,
      );
    }

    totalExpandedBytes += bytes.byteLength;
    if (totalExpandedBytes > MAX_EXPANDED_BYTES) {
      throw new Error(
        `Expanded archive size exceeded the ${MAX_EXPANDED_BYTES / (1024 * 1024)} MB safety limit.`,
      );
    }

    const isBinary = detectBinaryContent(path, bytes);
    const sha256 = await sha256Hex(bytes);
    const textContent = isBinary ? undefined : decoder.decode(bytes);

    files.push({
      path,
      size: bytes.byteLength,
      isBinary,
      sha256,
      contentBytes: bytes,
      textContent,
    });

    if (i % 20 === 0) {
      const pct = 20 + Math.round(((i + 1) / normalizedEntries.length) * 65);
      onProgress?.(pct);
      await yieldToMain();
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  onProgress?.(90);

  const hashPayload = files.map((f) => `${f.path}:${f.sha256}`).join('\n');
  const contentHash = await sha256Hex(new TextEncoder().encode(hashPayload));

  let metadataName: string | undefined;
  let metadataDescription: string | undefined;

  const metaFile = files.find((f) => f.path.toLowerCase() === 'metadata.json');
  if (metaFile?.textContent) {
    try {
      const parsed = JSON.parse(metaFile.textContent) as { name?: unknown; description?: unknown };
      if (typeof parsed.name === 'string' && parsed.name.trim()) {
        metadataName = parsed.name.trim();
      }
      if (typeof parsed.description === 'string' && parsed.description.trim()) {
        metadataDescription = parsed.description.trim();
      }
    } catch {
      warnings.push('metadata.json could not be parsed; repaired display metadata from fallback sources.');
      repairsApplied.push('Synthesized display metadata because metadata.json had invalid JSON.');
    }
  }

  const pkgFile = files.find((f) => f.path.toLowerCase() === 'package.json');
  let pkgName: string | undefined;
  if (pkgFile?.textContent) {
    try {
      const parsed = JSON.parse(pkgFile.textContent) as { name?: unknown };
      if (
        typeof parsed.name === 'string' &&
        parsed.name.trim() &&
        !['react-example', 'vite-react-starter', 'my-app', 'app'].includes(parsed.name.trim().toLowerCase())
      ) {
        pkgName = parsed.name.trim();
      }
    } catch {
      // ignore
    }
  }

  const readmeFile = files.find((f) => /^readme(\.(md|txt|markdown))?$/i.test(f.path));
  const manifestFile = files.find((f) =>
    ['package.json', 'requirements.txt', 'pyproject.toml', 'cargo.toml', 'go.mod'].includes(
      f.path.toLowerCase(),
    ),
  );

  const readmeInfo = extractReadmeTitleAndSummary(readmeFile?.textContent);

  if (!metadataName) {
    const repairedSource = options?.displayName
      ? 'captured project title'
      : pkgName
        ? 'package.json'
        : readmeInfo.title
          ? 'README heading'
          : 'ZIP filename';
    repairsApplied.push(`Repaired missing display name from ${repairedSource}.`);
  }

  const projectName =
    metadataName ||
    options?.displayName?.trim() ||
    pkgName ||
    readmeInfo.title ||
    cleanNameFromFilename(file.name);

  const resolvedDescription = metadataDescription ?? readmeInfo.summary ?? '';
  const framework = detectFramework(files);
  const now = new Date().toISOString();
  const normalizedUrl = normalizeSourceUrl(options?.sourceUrl);

  const projectKey = deriveProjectKey({
    accountId: account.id,
    sourceUrl: normalizedUrl,
    externalProjectKey: options?.projectKey,
    projectName,
  });

  const project: ProjectRecord = {
    id: `proj-${crypto.randomUUID()}`,
    projectKey,
    versionNumber: 1,
    isLatestVersion: true,
    captureMode: options?.captureMode ?? 'manual',
    name: projectName,
    accountId: account.id,
    accountLabel: account.name,
    originalZipFilename: file.name,
    importedAt: now,
    lastVerifiedAt: now,
    framework,
    fileCount: files.length,
    totalSize: totalExpandedBytes,
    contentHash,
    filePathsSignature: files.map((f) => f.path),
    notes: resolvedDescription,
    sourceUrl: normalizedUrl,
    deploymentUrl: '',
    metadataName,
    metadataDescription,
    readmePath: readmeFile?.path,
    readmePreview: readmeFile?.textContent?.slice(0, 12000),
    manifestPath: manifestFile?.path,
    manifestPreview: manifestFile?.textContent?.slice(0, 12000),
    repairsApplied: repairsApplied.length > 0 ? repairsApplied : undefined,
  };

  onProgress?.(100);
  return { project, files, warnings, repairsApplied };
}
