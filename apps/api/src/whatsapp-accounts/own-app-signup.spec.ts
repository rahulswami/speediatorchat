import { decryptToken, encryptToken } from '@speediator/whatsapp';
import { EmbeddedSignupService } from './embedded-signup.service';
import { WebhookAppService } from './webhook-app.service';

const KEY = '0'.repeat(64);
const secret = encryptToken('dmaasa-secret', KEY);

function setup(over: Record<string, unknown> = {}) {
  let row: Record<string, unknown> = {
    id: 'acc',
    organizationId: 'org',
    wabaId: 'WABA',
    phoneNumberId: 'PN',
    displayName: 'Dmaasa',
    displayPhoneNumber: '+91 96677 66779',
    isOnBizApp: false,
    registeredAt: new Date(),
    webhooksSubscribedAt: new Date(),
    webhookAppId: '777',
    webhookAppSecret: secret.encryptedToken,
    webhookAppSecretIv: secret.iv,
    webhookAppSecretTag: secret.authTag,
    webhookAppSignupConfigId: '999',
    ...over,
  };
  const match = (where: { id?: string; organizationId?: string }) =>
    where.organizationId === row.organizationId && (!where.id || where.id === row.id);
  const prisma = {
    whatsappAccount: {
      findFirst: jest.fn(async ({ where }: { where: { id?: string; organizationId?: string } }) => (match(where) ? row : null)),
      findFirstOrThrow: jest.fn(async () => row),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        row = { ...row, ...data };
        return row;
      }),
    },
  };
  const meta = {
    exchangeCodeForToken: jest.fn(async () => 'NEW_TOKEN'),
    getPhoneNumber: jest.fn(async (id: string) => ({ id, platform_type: 'CLOUD_API' })),
    listPhoneNumbers: jest.fn(),
    subscribeAppToWaba: jest.fn(async () => undefined),
    registerPhoneNumber: jest.fn(),
    requestSmbAppDataSync: jest.fn(),
  };
  const config = { get: (k: string) => ({ WHATSAPP_TOKEN_ENCRYPTION_KEY: KEY, WHATSAPP_API_VERSION: 'v20.0' })[k] };
  return {
    service: new EmbeddedSignupService(prisma as never, config as never, meta as never),
    meta,
    prisma,
    row: () => row,
  };
}

describe("Reconnecting a number through the business's own app", () => {
  it("exchanges the code with that app's secret, replaces the token and subscribes again", async () => {
    const { service, meta, row } = setup();
    await service.reconnectWithOwnApp('org', 'acc', { code: 'c', wabaId: 'WABA', phoneNumberId: 'PN' });
    expect(meta.exchangeCodeForToken).toHaveBeenCalledWith({ code: 'c', appId: '777', appSecret: 'dmaasa-secret' });
    expect(decryptToken({ encryptedToken: row().encryptedToken as string, iv: row().iv as string, authTag: row().authTag as string }, KEY)).toBe('NEW_TOKEN');
    expect(meta.subscribeAppToWaba).toHaveBeenCalledWith('WABA', 'NEW_TOKEN');
    expect(meta.registerPhoneNumber).not.toHaveBeenCalled();
  });

  it('refuses a different number picked in the Facebook window, keeping the old token', async () => {
    const { service, prisma } = setup();
    await expect(service.reconnectWithOwnApp('org', 'acc', { code: 'c', wabaId: 'WABA', phoneNumberId: 'OTHER' })).rejects.toThrow('different number');
    expect(prisma.whatsappAccount.update).not.toHaveBeenCalled();
  });

  it('needs the app and its configuration saved first', async () => {
    const { service, meta } = setup({ webhookAppSignupConfigId: null });
    await expect(service.reconnectWithOwnApp('org', 'acc', { code: 'c', wabaId: 'WABA' })).rejects.toThrow('configuration');
    expect(meta.exchangeCodeForToken).not.toHaveBeenCalled();
  });

  it("can't reconnect or read another organization's number", async () => {
    const { service, meta } = setup();
    await expect(service.reconnectWithOwnApp('other-org', 'acc', { code: 'c', wabaId: 'WABA' })).rejects.toThrow('Account not found');
    await expect(service.ownAppConfig('other-org', 'acc')).rejects.toThrow('Account not found');
    expect(meta.exchangeCodeForToken).not.toHaveBeenCalled();
  });

  it('gives the browser the app and configuration IDs, never the secret', async () => {
    const { service } = setup();
    const config = await service.ownAppConfig('org', 'acc');
    expect(config).toEqual({ enabled: true, appId: '777', configId: '999', graphApiVersion: 'v20.0' });
  });
});

describe('Saving the configuration ID', () => {
  it('needs the business app saved first', async () => {
    const prisma = { whatsappAccount: { findFirst: jest.fn(async () => ({ id: 'acc', webhookAppId: null })), update: jest.fn() } };
    const service = new WebhookAppService(prisma as never, { get: () => KEY } as never, {} as never);
    await expect(service.setSignupConfig('org', 'acc', '999')).rejects.toThrow('App ID and App secret');
    expect(prisma.whatsappAccount.update).not.toHaveBeenCalled();
  });
});
