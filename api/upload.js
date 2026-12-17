// Hands the browser a short-lived token so a file goes straight to private storage (no size squeeze through the server).
import { handleUpload } from '@vercel/blob/client';

export async function POST(request) {
  try {
    const body = await request.json();
    const out = await handleUpload({
      body, request,
      onBeforeGenerateToken: async pathname => {
        if (!/^files\/[^/]{1,200}$/.test(pathname)) throw new Error('Bad file name');
        return { addRandomSuffix: true, maximumSizeInBytes: 100 * 1024 * 1024 };
      },
    });
    return Response.json(out);
  } catch (e) {
    return Response.json({ error: e.message }, { status: 400 });
  }
}
