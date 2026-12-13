import JSZip from 'jszip';
import {
  ActivityRecord,
  DiffLine,
  ProjectFileRecord,
  ProjectRecord,
} from '../types';
import { detectBinaryContent, sanitizeArchivePath } from './safety';

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computeProjectContentHash(files: ProjectFileRecord[]): Promise<string> {
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  const payload = sorted.map((f) => `${f.path}:${f.sha256}`).join('\n');
  return computeSha256Hex(new TextEncoder().encode(payload));
}

export async function createTextFileRecord(
  rawPath: string,
  text: string,
): Promise<ProjectFileRecord> {
  const check = sanitizeArchivePath(rawPath);
  if (!check.ok) {
    throw new Error(check.reason);
  }
  const bytes = new TextEncoder().encode(text);
  const sha256 = await computeSha256Hex(bytes);
  return {
    path: check.path,
    size: bytes.byteLength,
    isBinary: false,
    sha256,
    contentBytes: bytes,
    textContent: text,
  };
}

export async function createBinaryOrTextFileRecordFromBrowserFile(
  targetPath: string,
  file: File,
): Promise<ProjectFileRecord> {
  const check = sanitizeArchivePath(targetPath);
  if (!check.ok) {
    throw new Error(check.reason);
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const isBinary = detectBinaryContent(check.path, bytes);
  const sha256 = await computeSha256Hex(bytes);
  const textContent = isBinary ? undefined : new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return {
    path: check.path,
    size: bytes.byteLength,
    isBinary,
    sha256,
    contentBytes: bytes,
    textContent,
  };
}

export async function commitDraftFilesAsNewVersion(params: {
  baseProject: ProjectRecord;
  existingVersions: ProjectRecord[];
  draftFiles: ProjectFileRecord[];
}): Promise<{
  newVersion: ProjectRecord;
  updatedOlderVersions: ProjectRecord[];
  activity: ActivityRecord;
}> {
  const { baseProject, existingVersions, draftFiles } = params;
  const sortedFiles = [...draftFiles].sort((a, b) => a.path.localeCompare(b.path));
  const contentHash = await computeProjectContentHash(sortedFiles);
  const maxVersion = existingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0);
  const nextVersionNumber = maxVersion + 1;
  const now = new Date().toISOString();

  const readmeFile = sortedFiles.find((f) => /^readme(\.(md|txt|markdown))?$/i.test(f.path));
  const manifestFile = sortedFiles.find((f) =>
    ['package.json', 'requirements.txt', 'pyproject.toml', 'cargo.toml', 'go.mod'].includes(
      f.path.toLowerCase(),
    ),
  );

  const newVersion: ProjectRecord = {
    ...baseProject,
    id: `proj-${crypto.randomUUID()}`,
    versionNumber: nextVersionNumber,
    isLatestVersion: true,
    captureMode: 'local-edit',
    origin: 'edited',
    parentVersionId: baseProject.id,
    publishedStatus: 'local-only',
    publishedRepoUrl: undefined,
    publishedAt: undefined,
    importedAt: now,
    lastVerifiedAt: now,
    fileCount: sortedFiles.length,
    totalSize: sortedFiles.reduce((acc, f) => acc + f.size, 0),
    contentHash,
    filePathsSignature: sortedFiles.map((f) => f.path),
    readmePath: readmeFile?.path,
    readmePreview: readmeFile?.textContent?.slice(0, 12000),
    manifestPath: manifestFile?.path,
    manifestPreview: manifestFile?.textContent?.slice(0, 12000),
    repairsApplied: undefined,
  };

  const updatedOlderVersions = existingVersions
    .filter((v) => v.isLatestVersion)
    .map((v) => ({ ...v, isLatestVersion: false }));

  const activity: ActivityRecord = {
    id: `act-${crypto.randomUUID()}`,
    timestamp: now,
    accountId: newVersion.accountId,
    accountLabel: newVersion.accountLabel,
    projectName: newVersion.name,
    projectKey: newVersion.projectKey,
    sourceUrl: newVersion.sourceUrl || undefined,
    captureMode: 'local-edit',
    result: 'updated',
    versionNumber: nextVersionNumber,
    attempts: 1,
    reason: `Saved local editor draft as v${nextVersionNumber} (original captured version preserved).`,
  };

  return { newVersion, updatedOlderVersions, activity };
}

export async function generateSingleProjectZipBlob(
  projectName: string,
  files: ProjectFileRecord[],
): Promise<Blob> {
  const zip = new JSZip();
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  for (const file of sorted) {
    zip.file(file.path, file.contentBytes);
  }
  if (sorted.length === 0) {
    zip.file('README.md', `# ${projectName}\n`);
  }
  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

export function computeSimpleLineDiff(textA: string, textB: string): DiffLine[] {
  const linesA = textA.split(/\r?\n/);
  const linesB = textB.split(/\r?\n/);

  if (linesA.length > 450 || linesB.length > 450) {
    const out: DiffLine[] = [];
    const maxLen = Math.min(Math.max(linesA.length, linesB.length), 220);
    for (let i = 0; i < maxLen; i++) {
      const a = linesA[i];
      const b = linesB[i];
      if (a === b && a !== undefined) out.push({ type: 'context', text: a });
      else {
        if (a !== undefined) out.push({ type: 'remove', text: a });
        if (b !== undefined) out.push({ type: 'add', text: b });
      }
    }
    return out;
  }

  const m = linesA.length;
  const n = linesB.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (linesA[i] === linesB[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
    }
  }

  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (linesA[i] === linesB[j]) {
      result.push({ type: 'context', text: linesA[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'remove', text: linesA[i++] });
    } else {
      result.push({ type: 'add', text: linesB[j++] });
    }
  }
  while (i < m) result.push({ type: 'remove', text: linesA[i++] });
  while (j < n) result.push({ type: 'add', text: linesB[j++] });
  return result;
}

export interface HighlightToken {
  text: string;
  className: string;
}

const CODE_KEYWORDS = new Set([
  'import', 'from', 'export', 'default', 'function', 'const', 'let', 'var',
  'return', 'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'try',
  'catch', 'finally', 'throw', 'async', 'await', 'type', 'interface', 'class',
  'extends', 'implements', 'new', 'true', 'false', 'null', 'undefined', 'def',
  'in', 'not', 'and', 'or', 'pass', 'with', 'as', 'yield',
]);

export function tokenizeCodeLine(line: string, filePath: string): HighlightToken[] {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'md' || ext === 'markdown') {
    if (/^\s*#{1,6}\s/.test(line)) {
      return [{ text: line, className: 'font-semibold text-blue-700 dark:text-blue-400' }];
    }
    if (/^\s*[-*+]\s/.test(line) || /^\s*\d+\.\s/.test(line)) {
      return [{ text: line, className: 'text-slate-800 dark:text-slate-200' }];
    }
  }

  const tokens: HighlightToken[] = [];
  const regex = /(\/\/.*$|#.*$|"(?:\\.|[^"])*"|'(?:\\.|[^'])*'|`(?:\\.|[^`])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        text: line.slice(lastIndex, match.index),
        className: 'text-slate-700 dark:text-slate-300',
      });
    }
    const word = match[0];
    if (word.startsWith('//') || (word.startsWith('#') && ['py', 'sh', 'yaml', 'yml', 'toml', 'env', ''].includes(ext))) {
      tokens.push({ text: word, className: 'text-slate-400 dark:text-slate-500 italic' });
    } else if (word.startsWith('"') || word.startsWith("'") || word.startsWith('`')) {
      tokens.push({ text: word, className: 'text-emerald-700 dark:text-emerald-400' });
    } else if (/^\d/.test(word)) {
      tokens.push({ text: word, className: 'text-amber-700 dark:text-amber-300' });
    } else if (CODE_KEYWORDS.has(word)) {
      tokens.push({ text: word, className: 'font-medium text-blue-700 dark:text-blue-400' });
    } else {
      tokens.push({ text: word, className: 'text-slate-900 dark:text-slate-100' });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push({ text: line.slice(lastIndex), className: 'text-slate-700 dark:text-slate-300' });
  }
  return tokens.length > 0 ? tokens : [{ text: ' ', className: '' }];
}
