import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

interface SummarizeProjectInput {
  id: string;
  name: string;
  accountLabel: string;
  framework: string;
  readmeExcerpt?: string;
  manifestExcerpt?: string;
  sourceExcerpts: Array<{ path: string; content: string }>;
}

const SERVER_SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{35}/g,
  /sk-[A-Za-z0-9]{20,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /(api[_-]?key|secret|token|password|private[_-]?key)\s*[:=]\s*['"`]?[A-Za-z0-9_\-./+=]{16,}['"`]?/gi,
];

function redactSecretsServerSide(input: string): string {
  let output = input;
  for (const pattern of SERVER_SECRET_PATTERNS) {
    output = output.replace(pattern, '[REDACTED]');
  }
  return output;
}

function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

function buildAsciiFolderTree(filePaths: string[], maxEntries = 45): string {
  interface TreeNode {
    children: Map<string, TreeNode>;
    isFile: boolean;
  }
  const root: TreeNode = { children: new Map(), isFile: false };
  const sorted = [...filePaths].sort((a, b) => a.localeCompare(b)).slice(0, maxEntries);

  for (const rawPath of sorted) {
    const parts = rawPath.split('/').filter(Boolean);
    let curr = root;
    parts.forEach((part, idx) => {
      if (!curr.children.has(part)) {
        curr.children.set(part, { children: new Map(), isFile: idx === parts.length - 1 });
      }
      curr = curr.children.get(part)!;
    });
  }

  const lines: string[] = ['.'];
  const render = (node: TreeNode, prefix: string) => {
    const entries = [...node.children.entries()].sort((a, b) => {
      const aDir = a[1].children.size > 0 && !a[1].isFile;
      const bDir = b[1].children.size > 0 && !b[1].isFile;
      if (aDir !== bDir) return aDir ? -1 : 1;
      return a[0].localeCompare(b[0]);
    });
    entries.forEach(([name, child], idx) => {
      const isLast = idx === entries.length - 1;
      const branch = isLast ? '└── ' : '├── ';
      const suffix = child.children.size > 0 && !child.isFile ? '/' : '';
      lines.push(`${prefix}${branch}${name}${suffix}`);
      if (child.children.size > 0) {
        render(child, prefix + (isLast ? '    ' : '│   '));
      }
    });
  };
  render(root, '');
  if (filePaths.length > maxEntries) {
    lines.push(`└── ... (+${filePaths.length - maxEntries} more files)`);
  }
  return lines.join('\n');
}

function buildDeterministicReadme(input: {
  projectName: string;
  accountLabel: string;
  framework: string;
  manifestExcerpt?: string;
  filePaths: string[];
}): string {
  const folderTree = buildAsciiFolderTree(input.filePaths);
  let depsRows = '| *(none detected)* | — |';
  let scriptsRows = '| `npm run dev` | Start local development server |\n| `npm run build` | Build production bundle |';
  let installSnippet = 'npm install\nnpm run dev';
  let depCount = 0;

  if (input.manifestExcerpt) {
    try {
      const pkg = JSON.parse(input.manifestExcerpt) as {
        dependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };
      const depEntries = Object.entries(pkg.dependencies ?? {});
      depCount = depEntries.length;
      if (depEntries.length > 0) {
        depsRows = depEntries
          .slice(0, 16)
          .map(([d, v]) => `| \`${d}\` | \`${v}\` |`)
          .join('\n');
      }
      const scriptEntries = Object.entries(pkg.scripts ?? {});
      if (scriptEntries.length > 0) {
        scriptsRows = scriptEntries
          .slice(0, 10)
          .map(([k, cmd]) => `| \`npm run ${k}\` | \`${cmd}\` |`)
          .join('\n');
      }
      if (pkg.scripts?.dev) {
        installSnippet = 'npm install\nnpm run dev';
      } else if (pkg.scripts?.start) {
        installSnippet = 'npm install\nnpm start';
      }
    } catch {
      // keep default sections when manifest isn't JSON
    }
  }

  return [
    `<div align="center">`,
    '',
    `# ${input.projectName}`,
    '',
    `**${input.framework}** • Collected from Google AI Studio workspace **${input.accountLabel}**`,
    '',
    `</div>`,
    '',
    '---',
    '',
    '## Overview & Snapshot',
    '',
    '| Property | Value | Role |',
    '| --- | --- | --- |',
    `| **Framework** | \`${input.framework}\` | Primary runtime / UI stack |`,
    `| **Workspace Account** | ${input.accountLabel} | Source Google AI Studio workspace |`,
    `| **Tracked Files** | ${input.filePaths.length} files | Captured project snapshot |`,
    `| **Dependencies** | ${depCount} packages | Declared in manifest |`,
    '',
    '## Folder & File Structure',
    '',
    '```text',
    folderTree,
    '```',
    '',
    '## Dependencies & Scripts',
    '',
    '<table width="100%">',
    '<tr>',
    '<td width="50%" valign="top">',
    '',
    '### Packages',
    '',
    '| Package | Version |',
    '| --- | --- |',
    depsRows,
    '',
    '</td>',
    '<td width="50%" valign="top">',
    '',
    '### Commands',
    '',
    '| Script | Command |',
    '| --- | --- |',
    scriptsRows,
    '',
    '</td>',
    '</tr>',
    '</table>',
    '',
    '## Local Setup',
    '',
    '```bash',
    installSnippet,
    '```',
    '',
    '## Environment Variables',
    '',
    '- Configure any required runtime secrets (such as `GEMINI_API_KEY`) in `.env` or your hosting dashboard before starting.',
    '',
  ].join('\n');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      geminiAvailable: isGeminiConfigured(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/gemini/status', (_req: Request, res: Response) => {
    res.json({
      available: isGeminiConfigured(),
    });
  });

  app.post('/api/gemini/summarize', async (req: Request, res: Response) => {
    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'Gemini API key is not configured on this server. Import, search, and export work without Gemini.',
      });
      return;
    }

    const rawProjects = req.body?.projects;
    if (!Array.isArray(rawProjects) || rawProjects.length === 0) {
      res.status(400).json({ error: 'Select at least one project to summarize.' });
      return;
    }

    if (rawProjects.length > 15) {
      res.status(400).json({ error: 'Please summarize at most 15 projects per request.' });
      return;
    }

    const sanitizedProjects: SummarizeProjectInput[] = [];
    for (const item of rawProjects) {
      if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') {
        res.status(400).json({ error: 'Invalid project payload.' });
        return;
      }
      const excerpts = Array.isArray(item.sourceExcerpts)
        ? item.sourceExcerpts
            .slice(0, 8)
            .filter((e: unknown): e is { path: string; content: string } =>
              Boolean(
                e &&
                  typeof (e as { path?: unknown }).path === 'string' &&
                  typeof (e as { content?: unknown }).content === 'string',
              ),
            )
            .map((e: { path: string; content: string }) => ({
              path: e.path.slice(0, 260),
              content: redactSecretsServerSide(e.content.slice(0, 4500)),
            }))
        : [];

      sanitizedProjects.push({
        id: item.id.slice(0, 120),
        name: item.name.slice(0, 200),
        accountLabel: typeof item.accountLabel === 'string' ? item.accountLabel.slice(0, 120) : 'Unassigned',
        framework: typeof item.framework === 'string' ? item.framework.slice(0, 120) : 'Unknown',
        readmeExcerpt:
          typeof item.readmeExcerpt === 'string'
            ? redactSecretsServerSide(item.readmeExcerpt.slice(0, 4500))
            : undefined,
        manifestExcerpt:
          typeof item.manifestExcerpt === 'string'
            ? redactSecretsServerSide(item.manifestExcerpt.slice(0, 3500))
            : undefined,
        sourceExcerpts: excerpts,
      });
    }

    try {
      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const promptPayload = JSON.stringify(sanitizedProjects, null, 2);

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Analyze these sanitized project excerpts and produce grounded technical summaries for each projectId:\n\n${promptPayload}`,
        config: {
          systemInstruction:
            'You are a careful software archivist summarizing exported Google AI Studio projects. ' +
            'Rely strictly on the provided README excerpts, dependency manifests, and source excerpts. ' +
            'Cite exact file paths in citedFiles and inline where relevant. ' +
            'Never invent features, APIs, or architecture not shown in the excerpts. ' +
            'For any aspect that cannot be confirmed from the provided files (such as backend logic, deployment setup, or purpose when no README/code clarifies it), explicitly record it in unknowns or state "Unknown". Keep summaries concise and factual.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summaries: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    projectId: { type: Type.STRING },
                    purpose: { type: Type.STRING, description: 'Concise 1-2 sentence summary grounded in cited files, or Unknown.' },
                    keyFeatures: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: 'Observed capabilities citing exact file paths.',
                    },
                    stackAndDependencies: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: 'Observed libraries or frameworks from manifest/imports.',
                    },
                    citedFiles: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: 'Exact file paths used as evidence.',
                    },
                    unknowns: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: 'Details that remain unknown from the provided excerpts.',
                    },
                  },
                  required: ['projectId', 'purpose', 'keyFeatures', 'stackAndDependencies', 'citedFiles', 'unknowns'],
                },
              },
            },
            required: ['summaries'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to summarize projects with Gemini.';
      console.error('Gemini summarize error:', message);
      res.status(502).json({
        error: `Gemini summarization failed: ${message}`,
      });
    }
  });

  app.post('/api/gemini/edit-file', async (req: Request, res: Response) => {
    if (!isGeminiConfigured()) {
      res.status(503).json({
        error: 'Gemini API key is not configured on this server.',
      });
      return;
    }

    const filePath = typeof req.body?.filePath === 'string' ? req.body.filePath.slice(0, 260) : '';
    const content = typeof req.body?.content === 'string' ? req.body.content.slice(0, 40000) : '';
    const instruction = typeof req.body?.instruction === 'string' ? req.body.instruction.slice(0, 1500) : '';

    if (!filePath || !instruction.trim()) {
      res.status(400).json({ error: 'Provide both filePath and an editing instruction.' });
      return;
    }

    const safeContent = redactSecretsServerSide(content);

    try {
      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `File path: ${filePath}\nInstruction: ${instruction}\n\nCurrent file content:\n\`\`\`\n${safeContent}\n\`\`\``,
        config: {
          systemInstruction:
            'You are a precise code and document editor. Apply only the requested change to the provided file content. ' +
            'Return the complete updated file text in updatedContent (do not wrap in markdown code fences) and a brief 1-sentence summary of the change in summary. ' +
            'Never invent external API keys or credentials.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              updatedContent: { type: Type.STRING },
              summary: { type: Type.STRING },
            },
            required: ['updatedContent', 'summary'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as { updatedContent?: string; summary?: string };
      if (typeof parsed.updatedContent !== 'string') {
        throw new Error('Model did not return updated file text.');
      }
      res.json({
        updatedContent: parsed.updatedContent,
        summary: parsed.summary || 'Proposed edit generated.',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to generate file edit with Gemini.';
      console.error('Gemini edit-file error:', message);
      res.status(502).json({ error: `Edit with AI failed: ${message}` });
    }
  });

  app.post('/api/gemini/generate-readme', async (req: Request, res: Response) => {
    const projectName =
      typeof req.body?.projectName === 'string' && req.body.projectName.trim()
        ? req.body.projectName.trim().slice(0, 200)
        : 'Untitled Project';
    const accountLabel =
      typeof req.body?.accountLabel === 'string' && req.body.accountLabel.trim()
        ? req.body.accountLabel.trim().slice(0, 120)
        : 'Workspace';
    const framework =
      typeof req.body?.framework === 'string' && req.body.framework.trim()
        ? req.body.framework.trim().slice(0, 120)
        : 'Web App';
    const manifestExcerpt =
      typeof req.body?.manifestExcerpt === 'string'
        ? redactSecretsServerSide(req.body.manifestExcerpt.slice(0, 4500))
        : undefined;
    const existingReadme =
      typeof req.body?.existingReadme === 'string'
        ? redactSecretsServerSide(req.body.existingReadme.slice(0, 6000))
        : undefined;
    const filePaths = Array.isArray(req.body?.filePaths)
      ? req.body.filePaths
          .filter((p: unknown): p is string => typeof p === 'string')
          .slice(0, 120)
          .map((p: string) => p.slice(0, 260))
      : [];
    const sourceExcerpts = Array.isArray(req.body?.sourceExcerpts)
      ? req.body.sourceExcerpts
          .slice(0, 8)
          .filter((e: unknown): e is { path: string; content: string } =>
            Boolean(
              e &&
                typeof (e as { path?: unknown }).path === 'string' &&
                typeof (e as { content?: unknown }).content === 'string',
            ),
          )
          .map((e: { path: string; content: string }) => ({
            path: e.path.slice(0, 260),
            content: redactSecretsServerSide(e.content.slice(0, 4000)),
          }))
      : [];

    if (!isGeminiConfigured()) {
      const readmeContent = buildDeterministicReadme({
        projectName,
        accountLabel,
        framework,
        manifestExcerpt,
        filePaths,
      });
      res.json({
        readmeContent,
        summary: 'Generated structured README from project files and manifest (Gemini API key not configured).',
        mode: 'template',
      });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const payload = JSON.stringify(
        {
          projectName,
          accountLabel,
          framework,
          manifestExcerpt,
          existingReadme,
          filePaths,
          sourceExcerpts,
        },
        null,
        2,
      );

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Generate a visually structured, production-ready README.md for this project using ONLY facts observable in the payload:\n\n${payload}`,
        config: {
          systemInstruction:
            'You are a senior developer documentation designer writing a clean, scannable README.md. ' +
            'Use polished GitHub-compatible layout formatting: centered header/badges, multi-column comparison or feature tables (Markdown tables or clean HTML <table width="100%"> columns), ' +
            'an indented ASCII folder & file structure tree grounded in filePaths, a clear Tech Stack & Dependencies table, Local Setup & Commands, Environment Variables, and Deployment Notes when grounded in the payload. ' +
            'Never invent API keys, fake URLs, or nonexistent npm scripts. Return raw Markdown in readmeContent and a 1-sentence explanation in summary.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              readmeContent: { type: Type.STRING },
              summary: { type: Type.STRING },
            },
            required: ['readmeContent', 'summary'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as { readmeContent?: string; summary?: string };
      if (typeof parsed.readmeContent !== 'string' || !parsed.readmeContent.trim()) {
        throw new Error('Model returned empty README content.');
      }
      res.json({
        readmeContent: parsed.readmeContent,
        summary: parsed.summary || 'Generated README.md with Gemini.',
        mode: 'gemini',
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to generate README with Gemini.';
      console.error('Gemini generate-readme error:', message);
      res.json({
        readmeContent: buildDeterministicReadme({
          projectName,
          accountLabel,
          framework,
          manifestExcerpt,
          filePaths,
        }),
        summary: `Gemini unavailable (${message}); generated README from local project files instead.`,
        mode: 'template',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*all', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
