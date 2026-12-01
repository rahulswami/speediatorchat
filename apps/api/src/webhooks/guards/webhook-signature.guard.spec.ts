import { ForbiddenException } from '@nestjs/common';
import { createHmac } from 'crypto';
import { encryptToken } from '@speediator/whatsapp';
import { WebhookSignatureGuard, WEBHOOK_SIGNER } from './webhook-signature.guard';
import { parseClientApps } from '../meta-apps';

const KEY = '0'.repeat(64);

function contextFor(headers: Record<string, string>, rawBody?: Buffer) {
  const request: Record<string, unknown> = { headers, raw: { rawBody } };
  return { ctx: { switchToHttp: () => ({ getRequest: () => request }) } as never, request };
}

/** `apps` are business apps saved on numbers: [accountId, appId, secret]. */
function guardWith(env: Record<string, string | undefined>, apps: Array<[string, string, string]> = []) {
  const rows = apps.map(([id, appId, secret]) => {
    const enc = encryptToken(secret, KEY);
    return { id, webhookAppId: appId, webhookAppSecret: enc.encryptedToken, webhookAppSecretIv: enc.iv, webhookAppSecretTag: enc.authTag };
  });
  const findMany = jest.fn(async () => rows);
  const config = { get: (k: string) => ({ WHATSAPP_TOKEN_ENCRYPTION_KEY: KEY, ...env })[k] };
  return { guard: new WebhookSignatureGuard(config as never, { whatsappAccount: { findMany } } as never), findMany };
}

describe('WebhookSignatureGuard', () => {
  const body = Buffer.from('{"entry":[]}');
  const sign = (secret: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

  async function run(guard: WebhookSignatureGuard, secret: string) {
    const { ctx, request } = contextFor({ 'x-hub-signature-256': sign(secret) }, body);
    await guard.canActivate(ctx);
    return request[WEBHOOK_SIGNER];
  }

  it('accepts a correctly signed request from our own app, without loading business apps', async () => {
    const { guard, findMany } = guardWith({ WHATSAPP_APP_SECRET: 's3cret', NODE_ENV: 'production' });
    expect(await run(guard, 's3cret')).toEqual({ scope: 'platform' });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('rejects a wrong signature', async () => {
    const { guard } = guardWith({ WHATSAPP_APP_SECRET: 's3cret', NODE_ENV: 'production' });
    await expect(run(guard, 'other')).rejects.toThrow(ForbiddenException);
  });

  it('rejects every webhook in production when no secret is configured anywhere', async () => {
    const { guard } = guardWith({ WHATSAPP_APP_SECRET: undefined, NODE_ENV: 'production' });
    await expect(run(guard, 'anything')).rejects.toThrow(ForbiddenException);
  });

  it('still allows unsigned replays in local development without a secret', async () => {
    const { guard } = guardWith({ WHATSAPP_APP_SECRET: undefined, NODE_ENV: 'development' });
    const { ctx } = contextFor({ 'x-hub-signature-256': 'sha256=x' }, body);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
  });

  it('accepts apps listed in WHATSAPP_CLIENT_APPS as platform apps', async () => {
    const { guard } = guardWith({ WHATSAPP_APP_SECRET: 'ours', WHATSAPP_CLIENT_APPS: '111:theirs, 222:another', NODE_ENV: 'production' });
    expect(await run(guard, 'theirs')).toEqual({ scope: 'platform' });
    await expect(run(guard, 'stranger')).rejects.toThrow(ForbiddenException);
  });

  it("limits a business's own app to the numbers it is saved on", async () => {
    const { guard } = guardWith({ WHATSAPP_APP_SECRET: 'ours', NODE_ENV: 'production' }, [
      ['acc-1', '777', 'dmaasa-secret'],
      ['acc-2', '777', 'dmaasa-secret'],
      ['acc-3', '888', 'other-secret'],
    ]);
    expect(await run(guard, 'dmaasa-secret')).toEqual({ scope: 'app', appId: '777', accountIds: ['acc-1', 'acc-2'] });
    expect(await run(guard, 'other-secret')).toEqual({ scope: 'app', appId: '888', accountIds: ['acc-3'] });
  });

  it('verifies business apps in production even without a platform secret', async () => {
    const { guard } = guardWith({ NODE_ENV: 'production' }, [['acc-1', '777', 'dmaasa-secret']]);
    expect(await run(guard, 'dmaasa-secret')).toEqual({ scope: 'app', appId: '777', accountIds: ['acc-1'] });
    await expect(run(guard, 'forged')).rejects.toThrow(ForbiddenException);
  });
});

describe('parseClientApps', () => {
  it('reads appId:secret pairs and rejects anything else', () => {
    expect(parseClientApps('111:abc, 222:def')).toEqual([{ id: '111', secret: 'abc' }, { id: '222', secret: 'def' }]);
    expect(parseClientApps('')).toEqual([]);
    expect(parseClientApps('abc')).toBeNull();
    expect(parseClientApps('111:')).toBeNull();
  });
});
