import { requireAdmin } from '@/lib/access';
import { listMedia, mediaPath } from '@/lib/site/store';
import { autoSortMedia, mediaLabels } from '@/lib/site/media-folders';
import { MediaLibrary } from './media-library';

export const dynamic = 'force-dynamic';
// The website-files import copies ~90 files in one server action.
export const maxDuration = 300;

export default async function MediaPage() {
  await requireAdmin('site');
  // Files copied from the website go straight into their folders (combs by function, logos…).
  await autoSortMedia(true);
  const [items, label] = await Promise.all([listMedia(), mediaLabels()]);

  return (
    <div className="mx-auto max-w-7xl space-y-8">
      <div>
        <p className="mono-tag text-[10px] text-primary mb-2">Website</p>
        <h1 className="editorial-text text-4xl">Media library</h1>
        <p className="mt-2 text-sm text-muted-foreground max-w-2xl">
          Images and videos for the website, in folders. Upload into the open folder, or straight from
          any image field in the site editor. Images and MP4/WebM videos up to 4 MB each.
        </p>
      </div>
      <MediaLibrary
        items={items.map((m) => ({
          id: m.id,
          path: mediaPath(m.id),
          filename: m.filename,
          title: label(m.filename) ?? m.filename.split('/').pop() ?? m.filename,
          folder: m.folder,
          contentType: m.contentType,
          size: m.size,
          createdAt: m.createdAt.toISOString(),
          uploadedBy: m.uploadedBy,
        }))}
      />
    </div>
  );
}
