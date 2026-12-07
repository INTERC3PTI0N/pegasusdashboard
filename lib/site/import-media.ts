import 'server-only';
import { db } from '@/lib/db';
import { docs, siteDefaults, type Content } from './schema';
import { mediaPath } from './store';
import { siteUrl } from './remote';

/**
 * Copies the images and videos bundled with the public website into the media library, then
 * points the site content at the library copies (/cms-media/<id>). Safe to run again: files
 * already imported are matched by their original path and reused.
 *
 * The website keeps its own copies, so its built-in content still works if this app is down.
 */

const SITE_FILE = /^\/(images|videos)\/[^?#\s]+\.(png|jpe?g|webp|gif|svg|avif|mp4|webm)$/i;
const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  svg: 'image/svg+xml', avif: 'image/avif', mp4: 'video/mp4', webm: 'video/webm',
};
const MAX_FILE = 4 * 1024 * 1024; // what the site's media route can send in one response

// Files on the website that no content block uses yet (kit shots, alternate product angles),
// imported too so the whole set is in the library.
const EXTRA_FILES = [
  '/images/comb.png',
  '/images/kits/essential-front.webp',
  '/images/kits/essential-grp1.webp',
  '/images/kits/essential-grp2.webp',
  '/images/kits/mastery-grp1.webp',
  '/images/kits/mastery-grp2.webp',
  '/images/pegasus_cellulose.jpg',
  '/images/pegasus_ecowood.jpg',
  '/images/pegasus_hard_rubber.jpg',
  '/images/products/141-alt1.webp',
  '/images/products/143-alt1.webp',
  '/images/products/205-alt1.webp',
  '/images/products/B3-alt1.webp',
];

interface Row {
  key: string;
  draft: Content | null;
  published: Content | null;
}

function collect(value: unknown, out: Set<string>) {
  if (typeof value === 'string') {
    if (SITE_FILE.test(value)) out.add(value);
  } else if (Array.isArray(value)) value.forEach((v) => collect(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => collect(v, out));
}

function rewrite<T>(value: T, map: Map<string, string>): T {
  if (typeof value === 'string') return (map.get(value) ?? value) as T;
  if (Array.isArray(value)) return value.map((v) => rewrite(v, map)) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v, map)])) as T;
  return value;
}

export interface ImportResult {
  imported: number;
  reused: number;
  failed: string[];
  blocks: number;
}

export async function importSiteMedia(actor: string): Promise<ImportResult> {
  const site = siteUrl();
  if (!site) throw new Error('SITE_URL is not set.');

  const rows = await db()<Row[]>`select key, draft, published from site_content`;
  const paths = new Set<string>(EXTRA_FILES);
  for (const d of docs) {
    const row = rows.find((r) => r.key === d.key);
    collect(siteDefaults[d.key], paths);
    collect(row?.published, paths);
    collect(row?.draft, paths);
  }

  // Already imported (filename = the original path without the leading slash).
  const names = [...paths].map((p) => p.slice(1));
  const existing = await db()<{ id: string; filename: string }[]>`
    select id, filename from media where filename = any(${names})`;
  const map = new Map<string, string>(existing.map((m) => [`/${m.filename}`, mediaPath(m.id)]));
  const todo = [...paths].filter((p) => !map.has(p));

  const failed: string[] = [];
  let imported = 0;
  // A few at a time: the files come from the website's CDN, the database takes one insert each.
  for (let i = 0; i < todo.length; i += 6) {
    await Promise.all(
      todo.slice(i, i + 6).map(async (path) => {
        try {
          const res = await fetch(site + path, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
          if (!res.ok) throw new Error(String(res.status));
          const data = Buffer.from(await res.arrayBuffer());
          if (data.length === 0 || data.length > MAX_FILE) throw new Error('size');
          const type = TYPES[path.split('.').pop()!.toLowerCase()];
          const [row] = await db()<{ id: string }[]>`
            insert into media (filename, content_type, size, data, uploaded_by)
            values (${path.slice(1)}, ${type}, ${data.length}, ${data}, ${actor})
            returning id`;
          map.set(path, mediaPath(row.id));
          imported++;
        } catch {
          failed.push(path);
        }
      })
    );
  }

  // Point every block at the library copies: the live version (published, or the original copy
  // for blocks never edited) is republished with a version entry; any open draft is updated too.
  let blocks = 0;
  await db().begin(async (tx) => {
    for (const d of docs) {
      const row = rows.find((r) => r.key === d.key);
      const live = row?.published ?? siteDefaults[d.key];
      const nextLive = rewrite(live, map);
      const nextDraft = row?.draft ? rewrite(row.draft, map) : null;
      const liveChanged = JSON.stringify(nextLive) !== JSON.stringify(live);
      const draftChanged = JSON.stringify(nextDraft) !== JSON.stringify(row?.draft ?? null);
      if (!liveChanged && !draftChanged) continue;
      blocks++;
      if (liveChanged) {
        await tx`
          insert into site_content (key, published, published_at, published_by)
          values (${d.key}, ${tx.json(nextLive as never)}, now(), ${actor})
          on conflict (key) do update set published = excluded.published, published_at = now(), published_by = excluded.published_by`;
        await tx`insert into site_content_versions (key, data, published_by) values (${d.key}, ${tx.json(nextLive as never)}, ${actor})`;
      }
      if (draftChanged) await tx`update site_content set draft = ${tx.json(nextDraft as never)} where key = ${d.key}`;
    }
  });

  return { imported, reused: existing.length, failed, blocks };
}
