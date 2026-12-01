import { BadRequestException, NotFoundException } from '@nestjs/common';
import { decryptToken, WhatsAppApiError } from '@speediator/whatsapp';
import { WebhookAppService } from './webhook-app.service';

const KEY = '0'.repeat(64);

describe('WebhookAppService', () => {
  const update = jest.fn();
  const prisma = {
    whatsappAccount: {
      findFirst: jest.fn(async ({ where }: { where: { id: string; organizationId: string } }) =>
        where.id === 'acc' && where.organizationId === 'org' ? { id: 'acc' } : null),
      update,
    },
  };
  const config = { get: () => KEY };
  const service = (verify: () => Promise<{ id: string; name?: string }>) =>
    new WebhookAppService(prisma as never, config as never, { verifyAppCredentials: verify } as never);

  beforeEach(() => update.mockReset());

  it('saves the app with the secret encrypted, and never returns the secret', async () => {
    const result = await service(async () => ({ id: '777', name: 'Dmaasa' })).set('org', 'acc', { appId: '777', appSecret: 'a'.repeat(32) });
    expect(result).toEqual({ configured: true, appId: '777', appName: 'Dmaasa' });
    const data = update.mock.calls[0][0].data;
    expect(data.webhookAppSecret).not.toContain('a'.repeat(32));
    expect(decryptToken({ encryptedToken: data.webhookAppSecret, iv: data.webhookAppSecretIv, authTag: data.webhookAppSecretTag }, KEY)).toBe('a'.repeat(32));
  });

  it('refuses an app ID and secret Meta does not accept, saving nothing', async () => {
    const reject = async () => { throw new WhatsAppApiError(400, { error: { message: 'Invalid OAuth access token' } }); };
    await expect(service(reject).set('org', 'acc', { appId: '777', appSecret: 'b'.repeat(32) })).rejects.toThrow(BadRequestException);
    expect(update).not.toHaveBeenCalled();
  });

  it("cannot change another organization's number", async () => {
    await expect(service(async () => ({ id: '777' })).set('other-org', 'acc', { appId: '777', appSecret: 'c'.repeat(32) })).rejects.toThrow(NotFoundException);
    await expect(service(async () => ({ id: '777' })).clear('other-org', 'acc')).rejects.toThrow(NotFoundException);
    expect(update).not.toHaveBeenCalled();
  });
});
