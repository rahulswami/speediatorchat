import { whatsAppClient, WhatsAppApiError } from '@speediator/whatsapp';
import { MessagesService } from './messages.service';

const future = () => new Date(Date.now() + 60 * 60 * 1000);

function setup(over: { contact?: object; sessionExpiresAt?: Date | null; message?: object | null } = {}) {
  const created: Array<Record<string, unknown>> = [];
  const prisma = {
    conversation: {
      findFirst: jest.fn(async ({ where }: { where: { organizationId: string } }) =>
        where.organizationId === 'org'
          ? {
              id: 'c1',
              whatsappAccountId: 'acc',
              sessionExpiresAt: over.sessionExpiresAt === undefined ? future() : over.sessionExpiresAt,
              contact: { phone: '919876543210', optedOut: false, ...over.contact },
              whatsappAccount: { status: 'CONNECTED', phoneNumberId: 'PN' },
            }
          : null),
      update: jest.fn(),
    },
    message: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { created.push(data); return data; }),
      findFirst: jest.fn(async ({ where }: { where: { organizationId: string } }) =>
        where.organizationId === 'org' && over.message !== null
          ? {
              id: 'm1',
              type: 'image',
              content: { id: '555', mime_type: 'image/jpeg' },
              conversation: { whatsappAccount: { id: 'acc', phoneNumberId: 'PN' } },
              ...over.message,
            }
          : null),
    },
  };
  const accounts = { getDecryptedToken: jest.fn(async () => 'TOKEN') };
  return { service: new MessagesService(prisma as never, accounts as never), created, prisma };
}

describe('MessagesService.sendMedia', () => {
  afterEach(() => jest.restoreAllMocks());
  const pdf = { kind: 'document' as const, mediaId: '123', mimeType: 'application/pdf', caption: 'Price list', fileName: 'prices.pdf' };

  it('sends an uploaded document and records it like an inbound file', async () => {
    const send = jest.spyOn(whatsAppClient, 'sendMedia').mockResolvedValue({ messages: [{ id: 'wamid.M' }] });
    const { service, created } = setup();
    await service.sendMedia('org', 'c1', pdf);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ kind: 'document', mediaId: '123', fileName: 'prices.pdf', to: '919876543210' }));
    expect(created[0]).toMatchObject({
      type: 'document',
      metaMessageId: 'wamid.M',
      content: { id: '123', mime_type: 'application/pdf', caption: 'Price list', filename: 'prices.pdf' },
    });
  });

  it.each([
    ['the reply window is closed', { sessionExpiresAt: new Date(Date.now() - 1000) }, 'Session window closed'],
    ['the contact opted out', { contact: { optedOut: true } }, 'opted out'],
  ])('refuses when %s', async (_name, over, message) => {
    const send = jest.spyOn(whatsAppClient, 'sendMedia');
    const { service } = setup(over);
    await expect(service.sendMedia('org', 'c1', pdf)).rejects.toThrow(message);
    expect(send).not.toHaveBeenCalled();
  });

  it("can't send into another organization's conversation", async () => {
    const { service } = setup();
    await expect(service.sendMedia('other-org', 'c1', pdf)).rejects.toThrow('Conversation not found');
  });
});

describe('MessagesService.openMedia', () => {
  afterEach(() => jest.restoreAllMocks());
  const body = new ReadableStream<Uint8Array>();

  it("downloads the message's file with the number's token", async () => {
    const download = jest.spyOn(whatsAppClient, 'downloadMedia').mockResolvedValue({ body, mimeType: 'image/jpeg', size: 10 });
    const { service } = setup();
    const media = await service.openMedia('org', 'c1', 'm1');
    expect(download).toHaveBeenCalledWith({ mediaId: '555', accessToken: 'TOKEN' });
    expect(media).toMatchObject({ mimeType: 'image/jpeg', size: 10 });
  });

  it("won't serve another organization's file", async () => {
    const download = jest.spyOn(whatsAppClient, 'downloadMedia');
    const { service, prisma } = setup();
    await expect(service.openMedia('other-org', 'c1', 'm1')).rejects.toThrow('Message not found');
    expect(prisma.message.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'other-org' }) }));
    expect(download).not.toHaveBeenCalled();
  });

  it('says a text message has no file', async () => {
    const { service } = setup({ message: { type: 'text', content: { body: 'hi' } } });
    await expect(service.openMedia('org', 'c1', 'm1')).rejects.toThrow('no file');
  });

  it('explains when WhatsApp has expired the file', async () => {
    jest.spyOn(whatsAppClient, 'downloadMedia').mockRejectedValue(new WhatsAppApiError(404, {}));
    const { service } = setup();
    await expect(service.openMedia('org', 'c1', 'm1')).rejects.toThrow('kept for 7 days');
  });
});
