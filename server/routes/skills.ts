import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { Router } from 'express';
import JSZip from 'jszip';
import { appRoot } from '../lib/environment';

export const MEMOLAB_PACK_SKILL_ID = 'memolab-pack';
const SKILL_DIR = resolve(appRoot, 'skills', MEMOLAB_PACK_SKILL_ID);

export interface SkillFileEntry {
  path: string;
  size: number;
}

export interface SkillBundleMetadata {
  id: string;
  name: string;
  slashCommand: string;
  description: string;
  fileCount: number;
  totalBytes: number;
  zipBytes: number;
  downloadUrl: string;
  skillMdUrl: string;
  files: SkillFileEntry[];
}

interface CachedSkillArchive {
  zipBuffer: Buffer;
  skillMd: string;
  metadata: SkillBundleMetadata;
}

let cachedArchive: CachedSkillArchive | null = null;

async function collectFiles(dir: string, prefix = ''): Promise<Array<{ relPath: string; absPath: string; size: number }>> {
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const out: Array<{ relPath: string; absPath: string; size: number }> = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const absPath = join(dir, entry.name);
    const relPath = prefix ? posix.join(prefix, entry.name) : entry.name;
    if (entry.isDirectory()) {
      out.push(...(await collectFiles(absPath, relPath)));
    } else if (entry.isFile()) {
      const info = await stat(absPath);
      out.push({ relPath, absPath, size: info.size });
    }
  }
  return out;
}

function extractDescriptionFromSkillMd(markdown: string): string {
  const fmMatch = markdown.match(/^---\s*\n([\s\S]*?)\n---/);
  if (!fmMatch) return 'Package any codebase into a native, interactive MemoLab document bundle.';
  const descMatch = fmMatch[1].match(/^description:\s*(?:>-?\s*\n([\s\S]*?)(?=\n[a-zA-Z0-9_-]+:|\s*$)|(.+))$/m);
  if (!descMatch) return 'Package any codebase into a native, interactive MemoLab document bundle.';
  const raw = descMatch[1] ?? descMatch[2] ?? '';
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');
}

export async function getMemolabPackArchive(): Promise<CachedSkillArchive> {
  if (cachedArchive && process.env.NODE_ENV === 'production') {
    return cachedArchive;
  }
  if (!existsSync(SKILL_DIR)) {
    throw new Error(`Skill directory not found: ${SKILL_DIR}`);
  }

  const collected = await collectFiles(SKILL_DIR);
  const zip = new JSZip();
  let skillMd = '';
  let totalBytes = 0;

  for (const file of collected) {
    const content = await readFile(file.absPath);
    totalBytes += file.size;
    if (file.relPath === 'SKILL.md') {
      skillMd = content.toString('utf8');
    }
    const isScript = file.relPath.endsWith('.sh') || file.relPath.endsWith('.mjs');
    zip.file(posix.join(MEMOLAB_PACK_SKILL_ID, file.relPath), content, {
      unixPermissions: isScript ? 0o755 : 0o644,
    });
  }

  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
    platform: 'UNIX',
  });

  const metadata: SkillBundleMetadata = {
    id: MEMOLAB_PACK_SKILL_ID,
    name: 'MemoLab Pack',
    slashCommand: '/memolab-pack',
    description: extractDescriptionFromSkillMd(skillMd),
    fileCount: collected.length,
    totalBytes,
    zipBytes: zipBuffer.byteLength,
    downloadUrl: `/api/public/skills/${MEMOLAB_PACK_SKILL_ID}.zip`,
    skillMdUrl: `/api/public/skills/${MEMOLAB_PACK_SKILL_ID}/SKILL.md`,
    files: collected.map((f) => ({ path: `${MEMOLAB_PACK_SKILL_ID}/${f.relPath}`, size: f.size })),
  };

  cachedArchive = { zipBuffer, skillMd, metadata };
  return cachedArchive;
}

export function createSkillsRouter() {
  const router = Router();

  router.get(`/${MEMOLAB_PACK_SKILL_ID}`, async (_req, res) => {
    try {
      const archive = await getMemolabPackArchive();
      res.set('Cache-Control', 'public, max-age=300').json(archive.metadata);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not load MemoLab Pack skill metadata' });
    }
  });

  router.get(`/${MEMOLAB_PACK_SKILL_ID}.zip`, async (_req, res) => {
    try {
      const archive = await getMemolabPackArchive();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${MEMOLAB_PACK_SKILL_ID}.zip"`);
      res.setHeader('Content-Length', String(archive.zipBuffer.byteLength));
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(archive.zipBuffer);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not build MemoLab Pack skill archive' });
    }
  });

  router.get(`/${MEMOLAB_PACK_SKILL_ID}/SKILL.md`, async (_req, res) => {
    try {
      const archive = await getMemolabPackArchive();
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', 'inline; filename="SKILL.md"');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(archive.skillMd);
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not load SKILL.md' });
    }
  });

  return router;
}

export default createSkillsRouter();
