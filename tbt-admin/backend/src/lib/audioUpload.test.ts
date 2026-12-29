import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bunnyPartStore, checkComplete, checkPart, completeAudioUpload, MAX_AUDIO_PARTS, partKey } from './audioUpload.js';

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const files = new Map<string, { body: Buffer; type?: string; length?: string }>();
// A real HTTP server standing in for Bunny Storage: put, get and delete by path.
const server = createServer((req, res) => {
  const key = decodeURIComponent(req.url!).replace('/zone/', '');
  if (req.headers.accesskey !== 'k') { res.writeHead(401).end(); return; }
  if (req.method === 'PUT') {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { files.set(key, { body: Buffer.concat(chunks), type: req.headers['content-type'], length: req.headers['content-length'] }); res.writeHead(201).end(); });
    req.on('error', () => {});
  } else if (req.method === 'DELETE') { files.delete(key); res.writeHead(200).end(); }
  else { const f = files.get(key); if (f) res.writeHead(200, { 'content-length': f.body.length }).end(f.body); else res.writeHead(404).end(); }
});
let store: ReturnType<typeof bunnyPartStore>;
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as any).port;
  store = bunnyPartStore({ hostname: 'storage', zone: 'zone', accessKey: 'k' }, ((u: string, i: any) => fetch(u.replace('https://storage', `http://127.0.0.1:${port}`), i)) as any);
});
afterAll(() => new Promise((r) => server.close(r)));

const done = (over: object = {}) => checkComplete({ uploadId: ID, parts: 3, size: 10, contentType: 'audio/mp4;codecs=mp4a.40.2', filename: 'voice.m4a', pathPrefix: 'chat-audio', ...over });

describe('checkPart / checkComplete', () => {
  it('accepts a part and refuses bad ids, numbers and empty parts', () => {
    expect(checkPart(ID, '0', 5)).toEqual({ ok: true, index: 0 });
    for (const [id, n, size] of [['../x', '0', 5], [ID, '-1', 5], [ID, String(MAX_AUDIO_PARTS), 5], [ID, undefined, 5], [ID, '', 5], [ID, '1.5', 5], [ID, '0', 0]] as const) {
      expect(checkPart(id, n, size).ok, `${id} ${n} ${size}`).toBe(false);
    }
  });
  it('takes only audio and strips the codec', () => {
    expect(done()).toMatchObject({ ok: true, contentType: 'audio/mp4', parts: 3 });
    expect(done({ contentType: 'text/html' }).ok).toBe(false);
    expect(done({ contentType: 'video/mp4' }).ok).toBe(false);
    expect(done({ parts: 0 }).ok).toBe(false);
    expect(done({ uploadId: 'x' }).ok).toBe(false);
  });
});

describe('completeAudioUpload', () => {
  const upload = async (memberId: string | null, parts: Buffer[]) => {
    for (const [i, p] of parts.entries()) await store.put(partKey({ memberId }, ID, i), p, 'audio/mp4', p.length);
  };
  it('joins a 60 MB recording byte for byte, in order, and removes the parts', async () => {
    files.clear();
    const parts = Array.from({ length: 15 }, (_, i) => Buffer.alloc(4 * 1024 * 1024, i + 1));
    await upload('m1', parts);
    const size = parts.reduce((n, p) => n + p.length, 0);
    const c = done({ parts: 15, size }); if (!c.ok) throw new Error(c.error);
    const key = await completeAudioUpload(store, { memberId: 'm1' }, c);
    expect(key).toBe(`members/m1/chat-audio/0-${ID}-voice.m4a`);
    expect([...files.keys()]).toEqual([key]);
    expect(files.get(key)!.body.equals(Buffer.concat(parts))).toBe(true);
    expect(files.get(key)).toMatchObject({ type: 'audio/mp4', length: String(size) });
    // The answer got lost and the browser asks again: same file, no error.
    expect(await completeAudioUpload(store, { memberId: 'm1' }, c)).toBe(key);
    expect([...files.keys()]).toEqual([key]);
  });
  it("can't join another member's parts", async () => {
    files.clear();
    await upload('m1', [Buffer.from('secret')]);
    const c = done({ parts: 1, size: 6 }); if (!c.ok) throw new Error(c.error);
    await expect(completeAudioUpload(store, { memberId: 'm2' }, c)).rejects.toThrow();
    await expect(completeAudioUpload(store, { memberId: null }, c)).rejects.toThrow();
  });
  it('fails, and keeps the parts for a retry, when one is missing', async () => {
    files.clear();
    await upload('m1', [Buffer.from('12345')]);
    const c = done({ parts: 2, size: 10 }); if (!c.ok) throw new Error(c.error);
    await expect(completeAudioUpload(store, { memberId: 'm1' }, c)).rejects.toThrow();
    expect(files.has(partKey({ memberId: 'm1' }, ID, 0))).toBe(true);
  });
});
