// Serves an uploaded file from private storage to a signed-in visitor.
import { get } from '@vercel/blob';

const INLINE = /^(application\/pdf|image\/(png|jpeg|gif|webp))$/;

export async function GET(request) {
  const p = new URL(request.url).searchParams.get('p') || '';
  if (!/^files\/[^/]+$/.test(p)) return new Response('Not found', { status: 404 });
  const r = await get(p, { access: 'private' }).catch(() => null);
  if (!r || r.statusCode !== 200) return new Response('Not found', { status: 404 });
  const type = r.blob.contentType || 'application/octet-stream';
  const name = p.slice(6).replace(/[^\w.\- ]/g, '_');
  return new Response(r.stream, { headers: {
    'content-type': INLINE.test(type) ? type : 'application/octet-stream',
    'content-disposition': `${INLINE.test(type) ? 'inline' : 'attachment'}; filename="${name}"`,
    'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store',
  } });
}
