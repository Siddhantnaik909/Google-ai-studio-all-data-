export const MAX_ZIP_ENTRIES = 3500;
export const MAX_EXPANDED_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_SINGLE_FILE_BYTES = 15 * 1024 * 1024; // 15 MB

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'tiff', 'avif',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'wav', 'ogg', 'mp4', 'webm', 'mov',
  'pdf', 'zip', 'tar', 'gz', '7z', 'rar',
  'exe', 'dll', 'so', 'dylib', 'wasm', 'bin', 'dat',
  'sqlite', 'db', 'pyc', 'class',
]);

const DEPENDENCY_OR_CACHE_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  '.svelte-kit',
  'dist',
  'build',
  'out',
  '.cache',
  '.parcel-cache',
  '.turbo',
  '.vite',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.angular',
  '.output',
  'coverage',
]);

const CREDENTIAL_FILENAMES = new Set([
  'serviceaccountkey.json',
  'service-account.json',
  'credentials.json',
  'secrets.json',
  'secrets.yaml',
  'secrets.yml',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.htpasswd',
  '.dockercfg',
  'id_rsa',
  'id_ed25519',
  'id_dsa',
  'id_ecdsa',
]);

const CREDENTIAL_EXTENSIONS = new Set([
  'pem',
  'key',
  'p12',
  'pfx',
  'jks',
  'keystore',
  'ppk',
  'kdbx',
]);

const PLACEHOLDER_VALUE_PATTERNS: RegExp[] = [
  /^$/,
  /^['"]?['"]?$/,
  /^['"]?(my|your|placeholder|example|sample|changeme|change_me|replace_me|todo|xxx|redacted|none|null|undefined)[a-z0-9_\-.]*['"]?$/i,
  /^['"]?<[^>]+>['"]?$/,
  /^['"]?\$\{[^}]+\}['"]?$/,
  /^['"]?https?:\/\/(localhost|127\.0\.0\.1|example\.com)[^\s'"]*['"]?$/i,
  /^['"]?(true|false|development|production|test|\d{1,5})['"]?$/i,
];

const SENSITIVE_KEY_NAME = /(key|secret|token|password|passwd|pwd|credential|private|auth|cert|webhook|dsn|connection_string|api)/i;

const KNOWN_SECRET_VALUE_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{35}/,
  /sk-[A-Za-z0-9]{20,}/,
  /ghp_[A-Za-z0-9]{20,}/,
  /xox[baprs]-[A-Za-z0-9-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

export function sanitizeArchivePath(rawPath: string): { ok: true; path: string } | { ok: false; reason: string } {
  if (!rawPath || typeof rawPath !== 'string') {
    return { ok: false, reason: 'Empty archive entry path.' };
  }
  if (rawPath.includes('\0')) {
    return { ok: false, reason: 'Path contains null byte.' };
  }

  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    return { ok: false, reason: `Unsafe absolute path rejected: ${rawPath}` };
  }
  if (normalized.length > 320) {
    return { ok: false, reason: `Archive path exceeds maximum length: ${rawPath.slice(0, 60)}...` };
  }

  const rawSegments = normalized.split('/');
  const cleanSegments: string[] = [];
  for (const segment of rawSegments) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      return { ok: false, reason: `Unsafe path traversal ("..") rejected: ${rawPath}` };
    }
    cleanSegments.push(segment);
  }

  if (cleanSegments.length === 0) {
    return { ok: false, reason: 'Empty normalized path.' };
  }

  return { ok: true, path: cleanSegments.join('/') };
}

export function detectBinaryContent(path: string, bytes: Uint8Array): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (BINARY_EXTENSIONS.has(ext)) {
    return true;
  }
  const sampleLen = Math.min(bytes.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) {
      return true;
    }
  }
  return false;
}

export function isEnvTemplateFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  return (
    lower === '.env.example' ||
    lower === '.env.template' ||
    lower === '.env.sample' ||
    lower.endsWith('.env.example') ||
    lower.endsWith('.env.template') ||
    lower.endsWith('.env.sample')
  );
}

export function isEnvFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  return lower === '.env' || lower.startsWith('.env.');
}

function stripInlineEnvComment(val: string): string {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  const hashIndex = trimmed.indexOf(' #');
  return (hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed).trim();
}

export function isSafeEnvTemplate(textContent: string): { safe: boolean; reason?: string } {
  const lines = textContent.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) {
      continue;
    }
    const key = trimmed.slice(0, eqIndex).replace(/^export\s+/, '').trim();
    const rawValue = trimmed.slice(eqIndex + 1);
    const value = stripInlineEnvComment(rawValue);

    for (const secretPattern of KNOWN_SECRET_VALUE_PATTERNS) {
      if (secretPattern.test(value)) {
        return { safe: false, reason: `Template contains a real secret value for ${key}` };
      }
    }

    if (value === '') {
      continue;
    }

    const matchesPlaceholder = PLACEHOLDER_VALUE_PATTERNS.some((pattern) => pattern.test(value));
    if (!matchesPlaceholder) {
      if (SENSITIVE_KEY_NAME.test(key) || value.length >= 12) {
        return { safe: false, reason: `Environment template contains non-placeholder value for ${key}` };
      }
    }
  }
  return { safe: true };
}

export function envFileHasValues(textContent: string): boolean {
  const lines = textContent.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) {
      continue;
    }
    const value = stripInlineEnvComment(trimmed.slice(eqIndex + 1));
    if (value.length > 0) {
      return true;
    }
  }
  return false;
}

export function classifyExportFile(
  filePath: string,
  textContent?: string,
): { omit: boolean; reason?: string } {
  const segments = filePath.split('/');
  const filename = segments[segments.length - 1] ?? '';
  const lowerFilename = filename.toLowerCase();
  const ext = lowerFilename.includes('.') ? lowerFilename.split('.').pop() ?? '' : '';

  if (lowerFilename === '.ds_store' || lowerFilename === 'thumbs.db') {
    return { omit: true, reason: 'OS metadata file' };
  }

  for (let i = 0; i < segments.length - 1; i++) {
    const dir = segments[i];
    if (DEPENDENCY_OR_CACHE_DIRS.has(dir)) {
      if (dir === 'node_modules' || dir === '.venv' || dir === 'venv') {
        return { omit: true, reason: `Dependency directory (${dir}/)` };
      }
      if (dir === '.git') {
        return { omit: true, reason: 'Git repository metadata (.git/)' };
      }
      return { omit: true, reason: `Generated build or cache directory (${dir}/)` };
    }
  }

  if (CREDENTIAL_EXTENSIONS.has(ext)) {
    return { omit: true, reason: `Private key or certificate file (.${ext})` };
  }

  if (
    CREDENTIAL_FILENAMES.has(lowerFilename) ||
    lowerFilename.startsWith('client_secret') ||
    lowerFilename.startsWith('firebase-adminsdk') ||
    (lowerFilename.includes('credential') && ext === 'json') ||
    (lowerFilename.includes('service-account') && ext === 'json')
  ) {
    return { omit: true, reason: 'Credential or secret configuration file' };
  }

  if (isEnvFile(filename)) {
    if (isEnvTemplateFile(filename)) {
      if (textContent === undefined) {
        return { omit: true, reason: 'Unreadable environment template file' };
      }
      const check = isSafeEnvTemplate(textContent);
      if (!check.safe) {
        return { omit: true, reason: check.reason ?? 'Environment template contains non-placeholder values' };
      }
      return { omit: false };
    }
    if (textContent === undefined || envFileHasValues(textContent)) {
      return { omit: true, reason: 'Environment file containing values' };
    }
    return { omit: true, reason: 'Environment file (.env)' };
  }

  if (textContent) {
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(textContent)) {
      return { omit: true, reason: 'Contains embedded private key block' };
    }
    if (
      ext === 'json' &&
      /"type"\s*:\s*"service_account"/.test(textContent) &&
      /"private_key"\s*:/.test(textContent)
    ) {
      return { omit: true, reason: 'Service account JSON credential' };
    }
  }

  return { omit: false };
}

export function redactSecretsForAI(text: string): string {
  let output = text;
  output = output.replace(/AIza[0-9A-Za-z\-_]{35}/g, '[REDACTED_API_KEY]');
  output = output.replace(/sk-[A-Za-z0-9]{20,}/g, '[REDACTED_SECRET_KEY]');
  output = output.replace(/ghp_[A-Za-z0-9]{20,}/g, '[REDACTED_GITHUB_TOKEN]');
  output = output.replace(/xox[baprs]-[A-Za-z0-9-]{10,}/g, '[REDACTED_SLACK_TOKEN]');
  output = output.replace(
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    '[REDACTED_PRIVATE_KEY]',
  );
  output = output.replace(
    /((?:api[_-]?key|secret|token|password|private[_-]?key)\s*[:=]\s*['"`]?)[A-Za-z0-9_\-./+=]{16,}(['"`]?)/gi,
    '$1[REDACTED]$2',
  );
  return output;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  return `${val < 10 && i > 0 ? val.toFixed(1) : Math.round(val)} ${units[i]}`;
}

export function isValidHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
