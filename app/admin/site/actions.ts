'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/access';
import { getDocDef } from '@/lib/site/schema';
import {
  saveDraft,
  publish,
  discardDraft,
  restoreToDraft,
  getAllDocStates,
  addMedia,
  deleteMedia,
  listMedia,
  mediaPath,
  moveMedia,
  renameMediaFolder,
  cleanFolder,
  updateLead,
  deleteLead,
  audit,
  type LeadStatus,
} from '@/lib/site/store';
import { revalidateSite } from '@/lib/site/remote';
import { importSiteMedia } from '@/lib/site/import-media';
import { autoSortMedia, mediaLabels } from '@/lib/site/media-folders';

type Result = { ok: true; message: string } | { ok: false; message: string };

function knownKey(key: string) {
  if (!getDocDef(key)) throw new Error('Unknown content block');
}

export async function saveDocDraft(key: string, data: unknown): Promise<Result> {
  const admin = await requireAdmin('site');
  knownKey(key);
  await saveDraft(key, data, admin.email);
  await audit(admin, 'site.save_draft', key);
  revalidatePath('/admin/site', 'layout');
  return { ok: true, message: 'Draft saved. Not live until you publish.' };
}

async function afterPublish(keys: string[]): Promise<string> {
  revalidatePath('/admin/site', 'layout');
  const refreshed = await revalidateSite();
  return refreshed
    ? `Published ${keys.length === 1 ? 'and live' : `${keys.length} blocks — live`} on the website now.`
    : `Published. The website picks it up within 5 minutes (couldn't reach it to refresh instantly).`;
}

export async function publishDoc(key: string, data?: unknown): Promise<Result> {
  const admin = await requireAdmin('site');
  knownKey(key);
  if (data !== undefined) await saveDraft(key, data, admin.email); // save + publish in one click
  if (!(await publish(key, admin.email))) return { ok: false, message: 'Nothing to publish — no unpublished changes.' };
  await audit(admin, 'site.publish', key);
  return { ok: true, message: await afterPublish([key]) };
}

export async function publishAllDrafts(): Promise<Result> {
  const admin = await requireAdmin('site');
  const drafts = (await getAllDocStates()).filter((d) => d.hasDraft).map((d) => d.key);
  if (drafts.length === 0) return { ok: false, message: 'There are no drafts to publish.' };
  for (const key of drafts) await publish(key, admin.email);
  await audit(admin, 'site.publish_all', drafts.join(', '), { count: drafts.length });
  return { ok: true, message: await afterPublish(drafts) };
}

export async function discardDocDraft(key: string): Promise<Result> {
  const admin = await requireAdmin('site');
  knownKey(key);
  await discardDraft(key);
  await audit(admin, 'site.discard_draft', key);
  revalidatePath('/admin/site', 'layout');
  return { ok: true, message: 'Draft discarded — showing the live version.' };
}

export async function restoreDocVersion(key: string, versionId: string): Promise<Result> {
  const admin = await requireAdmin('site');
  knownKey(key);
  if (versionId !== 'original' && !/^\d+$/.test(versionId)) return { ok: false, message: 'Unknown version.' };
  await restoreToDraft(key, versionId, admin.email);
  await audit(admin, 'site.restore_version', key, { version: versionId });
  revalidatePath('/admin/site', 'layout');
  return { ok: true, message: 'Loaded into the draft. Review it, then publish to make it live.' };
}

// ── Media ───────────────────────────────────────────────────────────────────

const MAX_UPLOAD = 4 * 1024 * 1024; // Vercel caps request bodies at 4.5 MB
const ALLOWED = /^(image\/(png|jpe?g|webp|gif|svg\+xml|avif)|video\/(mp4|webm))$/;

export async function uploadMedia(formData: FormData): Promise<{ ok: boolean; message: string; paths: string[] }> {
  const admin = await requireAdmin('site');
  const files = formData.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  const folder = cleanFolder(formData.get('folder'));
  if (files.length === 0) return { ok: false, message: 'Choose a file to upload.', paths: [] };

  const paths: string[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    if (!ALLOWED.test(file.type) || file.size > MAX_UPLOAD) {
      skipped.push(file.name);
      continue;
    }
    const id = await addMedia(
      { filename: file.name.slice(0, 200), contentType: file.type, data: Buffer.from(await file.arrayBuffer()) },
      admin.email,
      folder
    );
    paths.push(mediaPath(id));
    await audit(admin, 'media.upload', file.name, { id, size: file.size, folder });
  }
  revalidatePath('/admin/media');
  const note = skipped.length ? ` Skipped ${skipped.join(', ')} (images or MP4/WebM up to 4 MB only).` : '';
  return { ok: paths.length > 0, message: `Uploaded ${paths.length} file${paths.length === 1 ? '' : 's'}.${note}`, paths };
}

export async function deleteMediaItem(id: string): Promise<Result> {
  const admin = await requireAdmin('site');
  const name = await deleteMedia(id);
  if (!name) return { ok: false, message: 'File not found.' };
  await audit(admin, 'media.delete', name, { id });
  revalidatePath('/admin/media');
  return { ok: true, message: `Deleted ${name}.` };
}

/** Copies the website's bundled images/videos into the library and points the content at them. */
export async function importWebsiteMedia(): Promise<Result> {
  const admin = await requireAdmin('site');
  try {
    const r = await importSiteMedia(admin.email);
    await autoSortMedia();
    await audit(admin, 'media.import', 'website files', { ...r });
    revalidatePath('/admin/media');
    revalidatePath('/admin/site');
    const synced = r.blocks > 0 && (await revalidateSite());
    const parts = [
      `Imported ${r.imported} file${r.imported === 1 ? '' : 's'}${r.reused ? ` (${r.reused} already in the library)` : ''}.`,
      r.blocks
        ? `${r.blocks} section${r.blocks === 1 ? '' : 's'} now use the library copies${synced ? ' and are live' : '; the website picks them up within 5 minutes'}.`
        : 'All site content already uses the library.',
    ];
    if (r.failed.length) parts.push(`Could not copy: ${r.failed.join(', ')}. Run it again to retry.`);
    return { ok: r.failed.length === 0, message: parts.join(' ') };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Import failed.' };
  }
}

export async function moveMediaItems(ids: string[], folder: string): Promise<Result> {
  const admin = await requireAdmin('site');
  const clean = cleanFolder(folder);
  const ok = ids.filter((id) => /^[0-9a-f-]{36}$/.test(id)).slice(0, 500);
  if (ok.length === 0) return { ok: false, message: 'Select files to move.' };
  const n = await moveMedia(ok, clean);
  await audit(admin, 'media.move', clean || 'Unsorted', { count: n });
  revalidatePath('/admin/media');
  return { ok: true, message: `Moved ${n} file${n === 1 ? '' : 's'} to ${clean || 'Unsorted'}.` };
}

export async function renameFolder(from: string, to: string): Promise<Result> {
  const admin = await requireAdmin('site');
  const a = cleanFolder(from);
  const b = cleanFolder(to);
  if (!a || !b) return { ok: false, message: 'Give the folder a name.' };
  const n = await renameMediaFolder(a, b);
  await audit(admin, 'media.folder', `${a} → ${b}`, { count: n });
  revalidatePath('/admin/media');
  return { ok: true, message: `Renamed ${a} to ${b} (${n} file${n === 1 ? '' : 's'}).` };
}

/** Files the website uses keep their paths; only the library grouping changes. */
export async function sortMediaIntoFolders(): Promise<Result> {
  const admin = await requireAdmin('site');
  const n = await autoSortMedia();
  await audit(admin, 'media.sort', 'unsorted files', { count: n });
  revalidatePath('/admin/media');
  return { ok: true, message: n ? `Sorted ${n} file${n === 1 ? '' : 's'} into folders.` : 'Nothing left to sort automatically.' };
}

export async function listMediaForPicker() {
  await requireAdmin('site');
  const label = await mediaLabels();
  return (await listMedia()).map((m) => ({
    path: mediaPath(m.id),
    filename: m.filename,
    label: label(m.filename) ?? m.filename.split('/').pop() ?? m.filename,
    folder: m.folder,
    contentType: m.contentType,
  }));
}

// ── Enquiries ───────────────────────────────────────────────────────────────

export async function saveLead(id: string, status: LeadStatus, notes: string): Promise<Result> {
  const admin = await requireAdmin('enquiries');
  if (!['new', 'contacted', 'closed'].includes(status)) return { ok: false, message: 'Invalid status.' };
  await updateLead(id, status, notes.slice(0, 4000));
  await audit(admin, 'lead.update', `lead #${id}`, { status });
  revalidatePath('/admin/enquiries');
  return { ok: true, message: 'Saved.' };
}

export async function removeLead(id: string): Promise<Result> {
  const admin = await requireAdmin('enquiries');
  await deleteLead(id);
  await audit(admin, 'lead.delete', `lead #${id}`);
  revalidatePath('/admin/enquiries');
  return { ok: true, message: 'Enquiry deleted.' };
}
