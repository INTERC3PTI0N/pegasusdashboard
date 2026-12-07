import { getMediaFile, getMediaRange } from '@/lib/site/store';

const CHUNK = 4 * 1024 * 1024; // stays under Vercel's 4.5 MB response limit

const headers = (contentType: string, length: number) => ({
  'Content-Type': contentType,
  'Content-Length': String(length),
  'Accept-Ranges': 'bytes',
  // Files never change once uploaded: cache forever, in browsers and on Vercel's CDN.
  'Cache-Control': 'public, max-age=31536000, immutable',
  'CDN-Cache-Control': 'public, max-age=31536000, immutable',
  'X-Content-Type-Options': 'nosniff',
});

/** Uploaded website images/videos (public). Supports byte ranges, which Safari needs for video. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response('Not found', { status: 404 });

  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (!m || (!m[1] && !m[2])) {
    const file = await getMediaFile(id);
    if (!file) return new Response('Not found', { status: 404 });
    return new Response(new Uint8Array(file.data), { headers: headers(file.contentType, file.data.length) });
  }

  const head = await getMediaRange(id, 0, 0);
  if (!head) return new Response('Not found', { status: 404 });
  const size = head.size;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  let end = m[1] && m[2] ? Number(m[2]) : size - 1;
  end = Math.min(end, start + CHUNK - 1, size - 1);
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  const part = await getMediaRange(id, start, end - start + 1);
  if (!part) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(part.chunk), {
    status: 206,
    headers: { ...headers(head.contentType, part.chunk.length), 'Content-Range': `bytes ${start}-${end}/${size}` },
  });
}
