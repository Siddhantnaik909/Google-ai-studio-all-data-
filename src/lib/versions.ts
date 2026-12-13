import {
  DiffLine,
  DuplicateAnalysis,
  FileComparisonEntry,
  ProjectComparisonResult,
  ProjectFileRecord,
  ProjectRecord,
} from '../types';

function normalizeProjectStem(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.zip$/i, '')
    .replace(/[-_ ]*(v?\d+(\.\d+)*|copy|backup|old|new|final|export|\(\d+\))$/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function tokenSimilarity(a: string, b: string): number {
  const tokensA = normalizeProjectStem(a).split(/\s+/).filter(Boolean);
  const tokensB = normalizeProjectStem(b).split(/\s+/).filter(Boolean);
  return jaccardSimilarity(tokensA, tokensB);
}

export function analyzeProjectDuplicates(
  allProjects: ProjectRecord[],
): Map<string, DuplicateAnalysis> {
  const map = new Map<string, DuplicateAnalysis>();

  for (const project of allProjects) {
    const exactMatches: ProjectRecord[] = [];
    const relatedMatches: Array<{ project: ProjectRecord; reason: string; score: number }> = [];

    for (const other of allProjects) {
      if (other.id === project.id) continue;

      if (other.contentHash === project.contentHash) {
        exactMatches.push(other);
        continue;
      }

      const stemA = normalizeProjectStem(project.name);
      const stemB = normalizeProjectStem(other.name);
      const zipStemA = normalizeProjectStem(project.originalZipFilename);
      const zipStemB = normalizeProjectStem(other.originalZipFilename);

      const pathScore = jaccardSimilarity(project.filePathsSignature, other.filePathsSignature);
      const nameScore = Math.max(
        stemA && stemA === stemB ? 1 : tokenSimilarity(project.name, other.name),
        zipStemA && zipStemA === zipStemB ? 1 : 0,
      );

      if (nameScore >= 0.75 || pathScore >= 0.45) {
        const reasons: string[] = [];
        if (nameScore >= 0.75) reasons.push('similar name');
        if (pathScore >= 0.45) reasons.push(`${Math.round(pathScore * 100)}% shared file tree`);
        relatedMatches.push({
          project: other,
          reason: reasons.join(' & '),
          score: Math.max(nameScore, pathScore),
        });
      }
    }

    relatedMatches.sort((a, b) => b.score - a.score);

    const status =
      exactMatches.length > 0
        ? 'exact-duplicate'
        : relatedMatches.length > 0
          ? 'related-version'
          : 'unique';

    map.set(project.id, {
      status,
      exactMatches,
      relatedMatches,
    });
  }

  return map;
}

function computeLineDiff(textA: string, textB: string): DiffLine[] {
  const linesA = textA.split(/\r?\n/);
  const linesB = textB.split(/\r?\n/);

  // Cap LCS matrix on very large files to keep UI instant
  if (linesA.length > 450 || linesB.length > 450) {
    const out: DiffLine[] = [];
    const maxLen = Math.min(Math.max(linesA.length, linesB.length), 180);
    for (let i = 0; i < maxLen; i++) {
      const a = linesA[i];
      const b = linesB[i];
      if (a === b && a !== undefined) {
        out.push({ type: 'context', text: a });
      } else {
        if (a !== undefined) out.push({ type: 'remove', text: a });
        if (b !== undefined) out.push({ type: 'add', text: b });
      }
    }
    if (linesA.length > maxLen || linesB.length > maxLen) {
      out.push({ type: 'context', text: '... (diff truncated for large file) ...' });
    }
    return out;
  }

  const m = linesA.length;
  const n = linesB.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (linesA[i] === linesB[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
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
      result.push({ type: 'remove', text: linesA[i] });
      i++;
    } else {
      result.push({ type: 'add', text: linesB[j] });
      j++;
    }
  }
  while (i < m) {
    result.push({ type: 'remove', text: linesA[i++] });
  }
  while (j < n) {
    result.push({ type: 'add', text: linesB[j++] });
  }
  return result;
}

export function compareProjects(
  projectA: ProjectRecord,
  filesA: ProjectFileRecord[],
  projectB: ProjectRecord,
  filesB: ProjectFileRecord[],
): ProjectComparisonResult {
  const mapA = new Map(filesA.map((f) => [f.path, f]));
  const mapB = new Map(filesB.map((f) => [f.path, f]));
  const allPaths = Array.from(new Set([...mapA.keys(), ...mapB.keys()])).sort();

  const entries: FileComparisonEntry[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let modifiedCount = 0;
  let unchangedCount = 0;

  for (const path of allPaths) {
    const fileA = mapA.get(path);
    const fileB = mapB.get(path);

    if (!fileA && fileB) {
      addedCount++;
      entries.push({
        path,
        status: 'added',
        sizeB: fileB.size,
        isBinary: fileB.isBinary,
        diffLines: fileB.textContent
          ? fileB.textContent.split(/\r?\n/).slice(0, 120).map((text) => ({ type: 'add', text }))
          : undefined,
      });
    } else if (fileA && !fileB) {
      removedCount++;
      entries.push({
        path,
        status: 'removed',
        sizeA: fileA.size,
        isBinary: fileA.isBinary,
        diffLines: fileA.textContent
          ? fileA.textContent.split(/\r?\n/).slice(0, 120).map((text) => ({ type: 'remove', text }))
          : undefined,
      });
    } else if (fileA && fileB) {
      if (fileA.sha256 === fileB.sha256) {
        unchangedCount++;
      } else {
        modifiedCount++;
        entries.push({
          path,
          status: 'modified',
          sizeA: fileA.size,
          sizeB: fileB.size,
          isBinary: fileA.isBinary || fileB.isBinary,
          diffLines:
            !fileA.isBinary && !fileB.isBinary && fileA.textContent !== undefined && fileB.textContent !== undefined
              ? computeLineDiff(fileA.textContent, fileB.textContent)
              : undefined,
        });
      }
    }
  }

  const totalUnion = allPaths.length;
  const similarityPercent = totalUnion === 0 ? 100 : Math.round((unchangedCount / totalUnion) * 100);

  return {
    projectA,
    projectB,
    addedCount,
    removedCount,
    modifiedCount,
    unchangedCount,
    similarityPercent,
    entries,
  };
}
