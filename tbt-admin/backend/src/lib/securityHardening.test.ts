import { describe, expect, it, vi } from 'vitest';
import { hasWebhookSecret } from './webhookSecret.js';
import { safeUploadName, safeUploadPrefix, uploadKey, uploadTypeProblem } from './uploadPolicy.js';
import { requireAdminRole } from './adminRole.js';

describe('hasWebhookSecret', () => {
  it('needs the exact secret', () => {
    expect(hasWebhookSecret('s3cret', 's3cret')).toBe(true);
    expect(hasWebhookSecret('s3cre', 's3cret')).toBe(false);
    expect(hasWebhookSecret('', 's3cret')).toBe(false);
    expect(hasWebhookSecret(undefined, 's3cret')).toBe(false);
    expect(hasWebhookSecret(['s3cret'], 's3cret')).toBe(false);
  });
  it('with no secret configured: open only outside production', () => {
    expect(hasWebhookSecret(undefined, undefined, 'production')).toBe(false);
    expect(hasWebhookSecret(undefined, '', 'production')).toBe(false);
    expect(hasWebhookSecret(undefined, undefined, 'development')).toBe(true);
  });
});

describe('uploadTypeProblem', () => {
  it('blocks types a browser would run as a page or script', () => {
    for (const t of ['text/html', 'TEXT/HTML; charset=utf-8', 'application/xhtml+xml', 'application/javascript', 'text/javascript', 'application/x-shockwave-flash']) {
      expect(uploadTypeProblem(t, false), t).not.toBeNull();
      expect(uploadTypeProblem(t, true), t).not.toBeNull();
    }
  });
  it('SVG and XML: admins only', () => {
    expect(uploadTypeProblem('image/svg+xml', false)).not.toBeNull();
    expect(uploadTypeProblem('image/svg+xml', true)).toBeNull();
    expect(uploadTypeProblem('text/xml', false)).not.toBeNull();
  });
  it('allows the files members really send', () => {
    for (const t of ['image/jpeg', 'image/png', 'video/mp4', 'audio/webm', 'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip', 'text/plain', 'application/octet-stream']) {
      expect(uploadTypeProblem(t, false), t).toBeNull();
    }
  });
  it('refuses junk', () => {
    expect(uploadTypeProblem('', false)).not.toBeNull();
    expect(uploadTypeProblem('not a type', false)).not.toBeNull();
  });
});

describe('upload keys', () => {
  it('a member always writes under their own folder', () => {
    expect(uploadKey({ filename: 'proof.pdf', pathPrefix: 'batch-1/day-3', memberId: 'm1', now: 1, nonce: 'ab' }))
      .toBe('members/m1/batch-1/day-3/1-ab-proof.pdf');
    expect(uploadKey({ filename: 'x.png', pathPrefix: '../../site-assets/logos', memberId: 'm1', now: 1 }))
      .toBe('members/m1/site-assets/logos/1-x.png');
    expect(uploadKey({ filename: 'x.png', memberId: 'm1', now: 1 })).toBe('members/m1/uploads/1-x.png');
  });
  it('admins keep their folder, cleaned', () => {
    expect(uploadKey({ filename: 'logo.svg', pathPrefix: 'site-assets/logos', now: 1 })).toBe('site-assets/logos/1-logo.svg');
    expect(uploadKey({ filename: 'a.png', pathPrefix: '/../x//y/', now: 1 })).toBe('x/y/1-a.png');
    expect(uploadKey({ filename: 'a.png', now: 1 })).toBe('admins/photos/1-a.png');
  });
  it('file names lose folders and odd characters', () => {
    expect(safeUploadName('../../etc/passwd')).toBe('passwd');
    expect(safeUploadName('C:\\x\\my file<1>.pdf')).toBe('my_file_1_.pdf');
    expect(safeUploadName('.htaccess')).toBe('htaccess');
    expect(safeUploadName('')).toBe('file');
    expect(safeUploadPrefix('..', 'f')).toBe('f');
  });
});

describe('requireAdminRole', () => {
  const run = async (role: string | undefined) => {
    const reply: any = { status: vi.fn(() => reply), send: vi.fn(() => reply) };
    await requireAdminRole()({ adminRole: role } as any, reply);
    return reply.status.mock.calls[0]?.[0] ?? 200;
  };
  it('admin and super admin pass; other roles get 403', async () => {
    expect(await run('super_admin')).toBe(200);
    expect(await run('admin')).toBe(200);
    for (const r of ['mentor', 'moderator', 'account_manager', undefined]) expect(await run(r)).toBe(403);
  });
});
