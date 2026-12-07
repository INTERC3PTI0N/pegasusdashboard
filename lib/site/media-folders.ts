import 'server-only';
import { db } from '@/lib/db';
import { getSiteContent, listMedia } from './store';

/**
 * Suggested folders for media-library files, from their name and the live comb catalogue:
 * comb photos go under "Combs/<function>", then Banners, Photos, Logos, Kits, Materials, Videos.
 */

interface Catalogue {
  functions?: { id: string; name: string }[];
  products?: { model: string; name?: string; function?: string }[];
}

export interface CombInfo {
  /** "211 · Sectioning Cutting Comb" */
  label: string;
  folder: string;
}

async function catalogue(): Promise<Catalogue> {
  return ((await getSiteContent())['products.catalogue'] ?? {}) as Catalogue;
}

const COMB_FILE = /(?:^|\/)products\/([^/]+?)(?:-alt\d+)?\.[a-z0-9]+$/i;

/** Comb model → its label and folder, for files named like images/products/211.webp. */
export function combInfo(filename: string, cat: Catalogue): CombInfo | null {
  const model = COMB_FILE.exec(filename)?.[1];
  if (!model) return null;
  const p = cat.products?.find((x) => x.model.toLowerCase() === model.toLowerCase());
  const fn = cat.functions?.find((f) => f.id === p?.function);
  const alt = /-alt\d+\./i.test(filename) ? ' (alternate view)' : '';
  return {
    label: `${p?.model ?? model}${p?.name ? ` · ${p.name}` : ''}${alt}`,
    folder: `Combs/${fn?.name ?? 'Other'}`,
  };
}

export function suggestFolder(filename: string, contentType: string, cat: Catalogue): string {
  const name = filename.toLowerCase();
  const base = name.split('/').pop() ?? name;
  if (contentType.startsWith('video/')) return 'Videos';
  const comb = combInfo(filename, cat);
  if (comb) return comb.folder;
  if (base.includes('logo')) return 'Logos';
  if (/(^|\/)kits\//.test(name) || /\bkit\b/.test(base)) return 'Kits';
  if (/banner|hero|poster/.test(base)) return 'Banners';
  if (/cellulose|ecowood|wood|hard_rubber|ebonite/.test(base)) return 'Materials';
  if (/^comb\.\w+$/.test(base)) return 'Combs/Other';
  if (/salon|andrea|studio|portrait/.test(base)) return 'Photos';
  return '';
}

/** Files the library shows with a friendlier title than their file name (comb photos). */
export async function mediaLabels(): Promise<(filename: string) => string | null> {
  const cat = await catalogue();
  return (filename) => combInfo(filename, cat)?.label ?? null;
}

/**
 * Puts unsorted files into their suggested folder. Files already in a folder are left alone.
 * `importedOnly`: just the files copied from the website (named images/… or videos/…).
 */
export async function autoSortMedia(importedOnly = false): Promise<number> {
  const cat = await catalogue();
  let moved = 0;
  for (const m of await listMedia()) {
    if (m.folder) continue;
    if (importedOnly && !/^(images|videos)\//.test(m.filename)) continue;
    const folder = suggestFolder(m.filename, m.contentType, cat);
    if (!folder) continue;
    await db()`update media set folder = ${folder} where id = ${m.id} and folder = ''`;
    moved++;
  }
  return moved;
}
