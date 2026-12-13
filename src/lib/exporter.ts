import JSZip from 'jszip';
import {
  ActivityRecord,
  DuplicateAnalysis,
  OmittedFileInfo,
  ProjectAttachment,
  ProjectFileRecord,
  ProjectRecord,
} from '../types';
import { classifyExportFile, formatBytes, redactSecretsForAI } from './safety';
import { analyzeProjectDuplicates } from './versions';

export interface ProjectExportPlan {
  project: ProjectRecord;
  exportFolder: string;
  includedFiles: ProjectFileRecord[];
  omittedFiles: OmittedFileInfo[];
  attachments: ProjectAttachment[];
}

function slugifySegment(value: string, fallback: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return cleaned || fallback;
}

export function selectProjectsForExport(
  projects: ProjectRecord[],
  selectedIds: Set<string> | null,
  includeOlderVersions: boolean,
): ProjectRecord[] {
  const scoped = selectedIds ? projects.filter((p) => selectedIds.has(p.id)) : projects;
  if (includeOlderVersions) {
    return [...scoped].sort(
      (a, b) =>
        a.accountLabel.localeCompare(b.accountLabel) ||
        a.name.localeCompare(b.name) ||
        b.versionNumber - a.versionNumber,
    );
  }

  // Default: keep only the latest successfully imported version per logical projectKey
  const latestByKey = new Map<string, ProjectRecord>();
  for (const p of scoped) {
    const existing = latestByKey.get(p.projectKey);
    if (!existing || p.versionNumber > existing.versionNumber) {
      latestByKey.set(p.projectKey, p);
    }
  }
  return Array.from(latestByKey.values()).sort(
    (a, b) => a.accountLabel.localeCompare(b.accountLabel) || a.name.localeCompare(b.name),
  );
}

export function buildExportPlan(
  selectedProjects: ProjectRecord[],
  filesByProject: Map<string, ProjectFileRecord[]>,
  attachmentsByProject: Map<string, ProjectAttachment[]>,
  includeOlderVersions = false,
): ProjectExportPlan[] {
  const usedFolders = new Set<string>();
  const plans: ProjectExportPlan[] = [];

  // Count how many versions of each projectKey are being exported
  const versionCounts = new Map<string, number>();
  for (const p of selectedProjects) {
    versionCounts.set(p.projectKey, (versionCounts.get(p.projectKey) ?? 0) + 1);
  }

  // Stable base folder per projectKey when multiple versions share a parent
  const keyBaseFolder = new Map<string, string>();

  for (const project of selectedProjects) {
    const accountSlug = slugifySegment(project.accountLabel || 'unassigned', 'account');
    const baseProjectSlug = slugifySegment(project.name || project.originalZipFilename, 'project');
    const multiVersion = includeOlderVersions && (versionCounts.get(project.projectKey) ?? 1) > 1;

    let candidateFolder: string;
    if (multiVersion) {
      let parentFolder = keyBaseFolder.get(project.projectKey);
      if (!parentFolder) {
        parentFolder = `projects/${accountSlug}/${baseProjectSlug}`;
        let c = 2;
        while (usedFolders.has(parentFolder) || Array.from(usedFolders).some((f) => f.startsWith(`${parentFolder}/`))) {
          parentFolder = `projects/${accountSlug}/${baseProjectSlug}-${c}`;
          c++;
        }
        keyBaseFolder.set(project.projectKey, parentFolder);
      }
      candidateFolder = `${parentFolder}/v${project.versionNumber}`;
      let c = 2;
      while (usedFolders.has(candidateFolder)) {
        candidateFolder = `${parentFolder}/v${project.versionNumber}-${c}`;
        c++;
      }
    } else {
      candidateFolder = `projects/${accountSlug}/${baseProjectSlug}`;
      let counter = 2;
      while (usedFolders.has(candidateFolder)) {
        candidateFolder = `projects/${accountSlug}/${baseProjectSlug}-${counter}`;
        counter++;
      }
    }
    usedFolders.add(candidateFolder);

    const files = filesByProject.get(project.id) ?? [];
    const includedFiles: ProjectFileRecord[] = [];
    const omittedFiles: OmittedFileInfo[] = [];

    for (const file of files) {
      const decision = classifyExportFile(file.path, file.textContent);
      if (decision.omit) {
        omittedFiles.push({
          path: file.path,
          reason: decision.reason ?? 'Excluded by export safety policy',
          size: file.size,
        });
      } else {
        includedFiles.push(file);
      }
    }

    const attachments = (attachmentsByProject.get(project.id) ?? []).filter((att) => {
      const check = classifyExportFile(att.name, att.textPreview);
      if (check.omit) {
        omittedFiles.push({
          path: `_attachments/${att.kind}/${att.name}`,
          reason: check.reason ?? 'Excluded attachment',
          size: att.size,
        });
        return false;
      }
      return true;
    });

    plans.push({
      project,
      exportFolder: candidateFolder,
      includedFiles,
      omittedFiles,
      attachments,
    });
  }

  return plans;
}

function extractPurposeFromReadme(readme?: string): string | null {
  if (!readme) return null;
  const lines = readme
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('```') && !l.startsWith('![') && !l.startsWith('[!['));
  if (lines.length === 0) return null;
  return lines.slice(0, 2).join(' ').slice(0, 320);
}

export function buildCaptureReportMarkdown(activities: ActivityRecord[]): string {
  const gaps = activities.filter((a) => a.result === 'failed' || a.result === 'skipped');
  const recentSuccess = activities.filter(
    (a) => a.result === 'new' || a.result === 'updated' || a.result === 'unchanged',
  );

  const lines: string[] = [
    '# Capture Report',
    '',
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Successful / Verified Captures Logged:** ${recentSuccess.length}`,
    `- **Failed or Skipped Items:** ${gaps.length}`,
    '',
  ];

  if (gaps.length === 0) {
    lines.push('No failed or skipped projects were recorded in the capture activity log.');
  } else {
    lines.push('## Failed or Skipped Projects', '');
    lines.push('| Time | Account | Project | Result | Attempts | Reason |');
    lines.push('| --- | --- | --- | --- | ---: | --- |');
    for (const g of gaps) {
      lines.push(
        `| ${g.timestamp} | ${g.accountLabel.replace(/\|/g, '\\|')} | ${g.projectName.replace(/\|/g, '\\|')} | ${g.result} | ${g.attempts} | ${(g.reason || 'Unknown reason').replace(/\|/g, '\\|')} |`,
      );
    }
  }

  lines.push('');
  return lines.join('\n');
}

export function buildProjectIndexMarkdown(
  plans: ProjectExportPlan[],
  allProjects: ProjectRecord[],
  activities: ActivityRecord[] = [],
): string {
  const duplicateMap: Map<string, DuplicateAnalysis> = analyzeProjectDuplicates(allProjects);
  const generatedAt = new Date().toISOString();
  const captureGaps = activities.filter((a) => a.result === 'failed' || a.result === 'skipped');

  const lines: string[] = [
    '# AI Studio Project Collector — PROJECT INDEX',
    '',
    `- **Generated:** ${generatedAt}`,
    `- **Included Project Versions:** ${plans.length}`,
    `- **Total Included Source Files:** ${plans.reduce((acc, p) => acc + p.includedFiles.length, 0)}`,
    `- **Total Omitted Files (Secrets / Caches / Dependencies):** ${plans.reduce((acc, p) => acc + p.omittedFiles.length, 0)}`,
    `- **Capture Gaps (Failed / Skipped):** ${captureGaps.length} (see [CAPTURE_REPORT.md](./CAPTURE_REPORT.md))`,
    '',
    '## Quick Inventory',
    '',
    '| Project | Version | Account Label | Framework | Folder Link | Entry File | Files | Size |',
    '| --- | --- | --- | --- | --- | --- | ---: | ---: |',
  ];

  for (const plan of plans) {
    const p = plan.project;
    const entryFile =
      plan.includedFiles.find((f) => f.path === p.readmePath) ??
      plan.includedFiles.find((f) => f.path === p.manifestPath) ??
      plan.includedFiles[0];
    const entryLink = entryFile
      ? `[\`${entryFile.path}\`](./${plan.exportFolder}/${entryFile.path})`
      : '—';

    lines.push(
      `| ${p.name.replace(/\|/g, '\\|')} | v${p.versionNumber}${p.isLatestVersion ? ' (latest)' : ''} | ${p.accountLabel.replace(/\|/g, '\\|')} | ${p.framework} | \`${plan.exportFolder}/\` | ${entryLink} | ${plan.includedFiles.length} | ${formatBytes(p.totalSize)} |`,
    );
  }

  lines.push('', '## Project Details', '');

  for (const plan of plans) {
    const p = plan.project;
    const dup = duplicateMap.get(p.id);
    const documentedPurpose =
      p.geminiSummary?.purpose ||
      p.metadataDescription ||
      extractPurposeFromReadme(p.readmePreview) ||
      (p.notes ? redactSecretsForAI(p.notes.trim()) : '') ||
      'Not documented in metadata.json or README.';

    const readmeIncluded = p.readmePath
      ? plan.includedFiles.find((f) => f.path === p.readmePath)
      : undefined;
    const manifestIncluded = p.manifestPath
      ? plan.includedFiles.find((f) => f.path === p.manifestPath)
      : undefined;

    lines.push(`### ${p.name} (v${p.versionNumber})`);
    lines.push('');
    lines.push(`- **Folder:** \`${plan.exportFolder}/\``);
    lines.push(
      `- **Account Label:** ${p.accountLabel}${p.googleSub ? ` (Verified Google Account ID: \`${p.googleSub}\`)` : ''}`,
    );
    lines.push(`- **Version:** v${p.versionNumber} (${p.isLatestVersion ? 'Latest' : 'Historical'})`);
    lines.push(`- **Capture Mode:** ${p.captureMode}`);
    lines.push(`- **Origin & Publish Status:** ${p.origin === 'edited' ? 'Edited locally' : 'Captured'} · ${p.publishedStatus === 'published-github' && p.publishedRepoUrl ? `Published (${p.publishedRepoUrl})` : 'Local only'}`);
    if (p.linkedRepo) {
      lines.push(`- **Linked GitHub Repo:** \`${p.linkedRepo}\` (branch \`${p.linkedBranch || 'main'}\`)`);
    }
    lines.push(`- **Framework:** ${p.framework}`);
    lines.push(`- **Original ZIP:** \`${p.originalZipFilename}\``);
    lines.push(`- **Imported:** ${p.importedAt}`);
    lines.push(`- **Content SHA-256:** \`${p.contentHash}\``);
    lines.push(`- **Purpose:** ${documentedPurpose}`);
    if (p.sourceUrl) lines.push(`- **Source Link:** ${p.sourceUrl}`);
    if (p.deploymentUrl) lines.push(`- **Deployment Link:** ${p.deploymentUrl}`);
    if (readmeIncluded) {
      lines.push(`- **README:** [${readmeIncluded.path}](./${plan.exportFolder}/${readmeIncluded.path})`);
    }
    if (manifestIncluded) {
      lines.push(`- **Manifest:** [${manifestIncluded.path}](./${plan.exportFolder}/${manifestIncluded.path})`);
    }

    if (p.geminiSummary) {
      if (p.geminiSummary.keyFeatures.length > 0) {
        lines.push(`- **Gemini Summary — Observed Features:** ${p.geminiSummary.keyFeatures.join('; ')}`);
      }
      if (p.geminiSummary.citedFiles.length > 0) {
        lines.push(
          `- **Gemini Summary Citations:** ${p.geminiSummary.citedFiles.map((f) => `\`${plan.exportFolder}/${f}\``).join(', ')}`,
        );
      }
      if (p.geminiSummary.unknowns.length > 0) {
        lines.push(`- **Unknown / Unverified:** ${p.geminiSummary.unknowns.join('; ')}`);
      }
    }

    if (dup && (dup.exactMatches.length > 0 || dup.relatedMatches.length > 0)) {
      const relatedNames = [
        ...dup.exactMatches.map((m) => `${m.name} v${m.versionNumber} (${m.accountLabel}, identical content)`),
        ...dup.relatedMatches.map((m) => `${m.project.name} v${m.project.versionNumber} (${m.project.accountLabel}, ${m.reason})`),
      ];
      lines.push(`- **Related / Duplicate Versions:** ${relatedNames.join('; ')}`);
    }

    if (plan.attachments.length > 0) {
      lines.push(
        `- **Attachments:** ${plan.attachments.map((a) => `[\`_attachments/${a.kind}/${a.name}\`](./${plan.exportFolder}/_attachments/${a.kind}/${a.name})`).join(', ')}`,
      );
    }

    if (plan.includedFiles.length > 0) {
      const keyFiles = plan.includedFiles.slice(0, 8);
      lines.push(
        `- **Files (${plan.includedFiles.length}):** ${keyFiles.map((f) => `[\`${f.path}\`](./${plan.exportFolder}/${f.path})`).join(', ')}${plan.includedFiles.length > 8 ? ` (+${plan.includedFiles.length - 8} more)` : ''}`,
      );
    }

    if (plan.omittedFiles.length > 0) {
      lines.push(`- **Omitted During Export (${plan.omittedFiles.length}):**`);
      for (const omitted of plan.omittedFiles) {
        lines.push(`  - \`${omitted.path}\` — ${omitted.reason}`);
      }
    }

    lines.push('');
  }

  if (captureGaps.length > 0) {
    lines.push('## Capture Gaps (Failed or Skipped)', '');
    for (const gap of captureGaps.slice(0, 25)) {
      lines.push(
        `- **${gap.projectName}** (${gap.accountLabel}) — ${gap.result}: ${gap.reason || 'No details recorded'}`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function buildAiHandoffPrompt(plans: ProjectExportPlan[], activities: ActivityRecord[] = []): string {
  const folderList = plans
    .map((p) => `- \`${p.exportFolder}/\` (${p.project.name} v${p.project.versionNumber} — ${p.project.accountLabel})`)
    .join('\n');
  const gapsCount = activities.filter((a) => a.result === 'failed' || a.result === 'skipped').length;

  return `# AI Handoff Prompt

You are reviewing an exported archive (\`AI_Studio_Projects.zip\`) containing ${plans.length} Google AI Studio project version(s) collected across accounts.

## Archive Structure

- \`PROJECT_INDEX.md\`: Human-readable overview of every project, account label, framework, links to real files, and version relationships.
- \`manifest.json\`: Machine-readable metadata, relative file paths per project, capture report summary, and omitted secret/cache inventory.
- \`CAPTURE_REPORT.md\`: Record of ${gapsCount} failed or skipped capture(s) so gaps are transparent.
- \`projects/<account>/<project>/\`: Sanitized source files and \`_attachments/\` for each project (credentials and secret values have been removed):
${folderList || '- (No projects selected)'}

## Instructions

1. **Review the Index & Capture Report First:** Read \`PROJECT_INDEX.md\`, \`CAPTURE_REPORT.md\`, and \`manifest.json\` to orient yourself across accounts and note any uncaptured items.
2. **Map Each Project's Features:** For each project folder, summarize its real capabilities, entry points, and dependencies based strictly on the files present. Mark anything missing or unimplemented as \`Unknown\`.
3. **Compare Versions & Related Projects:** Inspect multiple versions (if included) or related projects across accounts, note what changed, and identify the most complete implementation.
4. **Identify Reusable Components:** Spot shared UI patterns, utilities, server routes, prompts, or configurations across accounts that could be consolidated.
5. **Cite Exact Paths:** Cite exact project folders and file paths (for example, \`projects/work/inventory-app/src/App.tsx\`) for every finding.
`;
}

export function buildManifestJson(
  plans: ProjectExportPlan[],
  allProjects: ProjectRecord[],
  activities: ActivityRecord[] = [],
): string {
  const duplicateMap = analyzeProjectDuplicates(allProjects);
  const captureGaps = activities.filter((a) => a.result === 'failed' || a.result === 'skipped');

  const manifest = {
    schemaVersion: '2.0',
    generator: 'AI Studio Project Collector',
    generatedAt: new Date().toISOString(),
    projectCount: plans.length,
    captureReport: {
      failedOrSkippedCount: captureGaps.length,
      items: captureGaps.map((g) => ({
        timestamp: g.timestamp,
        accountLabel: g.accountLabel,
        projectName: g.projectName,
        result: g.result,
        attempts: g.attempts,
        reason: g.reason || null,
      })),
    },
    projects: plans.map((plan) => {
      const p = plan.project;
      const dup = duplicateMap.get(p.id);
      return {
        id: p.id,
        projectKey: p.projectKey,
        versionNumber: p.versionNumber,
        isLatestVersion: p.isLatestVersion,
        captureMode: p.captureMode,
        origin: p.origin ?? 'captured',
        publishedStatus: p.publishedStatus ?? 'local-only',
        publishedRepoUrl: p.publishedRepoUrl || null,
        name: p.name,
        accountId: p.accountId,
        accountLabel: p.accountLabel,
        googleSub: p.googleSub || null,
        linkedRepo: p.linkedRepo || null,
        linkedBranch: p.linkedBranch || null,
        originalZipFilename: p.originalZipFilename,
        importedAt: p.importedAt,
        lastVerifiedAt: p.lastVerifiedAt,
        framework: p.framework,
        contentHash: p.contentHash,
        exportFolder: plan.exportFolder,
        sourceUrl: p.sourceUrl || null,
        deploymentUrl: p.deploymentUrl || null,
        notes: p.notes ? redactSecretsForAI(p.notes) : null,
        metadata: {
          name: p.metadataName || null,
          description: p.metadataDescription || null,
        },
        repairsApplied: p.repairsApplied ?? [],
        duplicateStatus: dup?.status ?? 'unique',
        relatedProjectIds: [
          ...(dup?.exactMatches.map((m) => m.id) ?? []),
          ...(dup?.relatedMatches.map((m) => m.project.id) ?? []),
        ],
        geminiSummary: p.geminiSummary ?? null,
        includedFileCount: plan.includedFiles.length,
        includedFiles: plan.includedFiles.map((f) => `${plan.exportFolder}/${f.path}`),
        attachments: plan.attachments.map((a) => ({
          kind: a.kind,
          name: a.name,
          relativePath: `${plan.exportFolder}/_attachments/${a.kind}/${a.name}`,
          size: a.size,
        })),
        omittedFileCount: plan.omittedFiles.length,
        omittedFiles: plan.omittedFiles.map((o) => ({
          path: o.path,
          reason: o.reason,
          size: o.size,
        })),
      };
    }),
  };

  return JSON.stringify(manifest, null, 2);
}

export async function generateCombinedArchiveBlob(
  plans: ProjectExportPlan[],
  allProjects: ProjectRecord[],
  activities: ActivityRecord[] = [],
  onProgress?: (percent: number) => void,
): Promise<Blob> {
  const zip = new JSZip();

  zip.file('PROJECT_INDEX.md', buildProjectIndexMarkdown(plans, allProjects, activities));
  zip.file('manifest.json', buildManifestJson(plans, allProjects, activities));
  zip.file('AI_HANDOFF.md', buildAiHandoffPrompt(plans, activities));
  zip.file('CAPTURE_REPORT.md', buildCaptureReportMarkdown(activities));

  for (const plan of plans) {
    for (const file of plan.includedFiles) {
      zip.file(`${plan.exportFolder}/${file.path}`, file.contentBytes);
    }
    for (const att of plan.attachments) {
      zip.file(`${plan.exportFolder}/_attachments/${att.kind}/${att.name}`, att.data);
    }
  }

  return zip.generateAsync(
    {
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    },
    (metadata) => {
      onProgress?.(Math.round(metadata.percent));
    },
  );
}

export function buildGeminiExcerptPayload(
  project: ProjectRecord,
  files: ProjectFileRecord[],
): {
  id: string;
  name: string;
  accountLabel: string;
  framework: string;
  readmeExcerpt?: string;
  manifestExcerpt?: string;
  sourceExcerpts: Array<{ path: string; content: string }>;
} {
  const safeFiles = files.filter(
    (f) => !f.isBinary && f.textContent && !classifyExportFile(f.path, f.textContent).omit,
  );

  const readme = project.readmePath
    ? safeFiles.find((f) => f.path === project.readmePath)
    : safeFiles.find((f) => /^readme/i.test(f.path));

  const manifest = project.manifestPath
    ? safeFiles.find((f) => f.path === project.manifestPath)
    : safeFiles.find((f) =>
        ['package.json', 'requirements.txt', 'pyproject.toml'].includes(f.path.toLowerCase()),
      );

  const priorityFiles = safeFiles
    .filter((f) => f.path !== readme?.path && f.path !== manifest?.path)
    .filter((f) => /\.(tsx?|jsx?|py|html|md|json|vue|svelte)$/i.test(f.path))
    .sort((a, b) => {
      const score = (p: string) => {
        const lower = p.toLowerCase();
        if (lower.includes('app.') || lower.includes('main.') || lower.includes('index.') || lower.includes('server.')) {
          return 0;
        }
        if (lower.startsWith('src/') || lower.startsWith('app/')) return 1;
        return 2;
      };
      return score(a.path) - score(b.path) || a.path.localeCompare(b.path);
    })
    .slice(0, 6);

  return {
    id: project.id,
    name: project.name,
    accountLabel: project.accountLabel,
    framework: project.framework,
    readmeExcerpt: readme?.textContent ? redactSecretsForAI(readme.textContent.slice(0, 4000)) : undefined,
    manifestExcerpt: manifest?.textContent ? redactSecretsForAI(manifest.textContent.slice(0, 3000)) : undefined,
    sourceExcerpts: priorityFiles.map((f) => ({
      path: f.path,
      content: redactSecretsForAI((f.textContent ?? '').slice(0, 3500)),
    })),
  };
}
