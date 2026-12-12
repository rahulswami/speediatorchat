import 'reflect-metadata';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import request from 'supertest';
import { encryptToken, whatsAppClient } from '@speediator/whatsapp';
import { createFastifyAdapter, configureApp } from '../src/create-app';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

const ALL_SCOPES = ['read', 'messages', 'contacts', 'templates', 'campaigns'];

/** Talks to the real HTTP endpoint with the official MCP client, the way Claude does. */
describe('MCP server (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let url: URL;
  const clients: Client[] = [];

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication<NestFastifyApplication>(createFastifyAdapter());
    await configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = new URL('/v1/mcp', await app.getUrl());
    prisma = module.get(PrismaService);
  });

  // Deleting the organization takes everything it owns with it.
  async function clean() {
    await prisma.campaign.deleteMany();
    await prisma.organization.deleteMany();
    await prisma.user.deleteMany();
  }

  beforeEach(clean);

  afterEach(async () => {
    jest.restoreAllMocks();
    await Promise.all(clients.splice(0).map((c) => c.close()));
  });

  afterAll(async () => {
    await clean();
    await app.close();
  });

  async function org(slug: string, scopes = ALL_SCOPES) {
    const reg = await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({ name: slug, email: `${slug}@test.com`, password: 'Password123!', orgName: slug, orgSlug: slug });
    const jwt = reg.body.accessToken as string;
    const created = await request(app.getHttpServer())
      .post('/v1/api-keys')
      .set('Authorization', `Bearer ${jwt}`)
      .send({ name: 'Claude', scopes });
    expect(created.status).toBe(201);
    const { id: orgId } = await prisma.organization.findFirstOrThrow({ where: { slug } });
    const { encryptedToken, iv, authTag } = encryptToken('META-TOKEN', process.env.WHATSAPP_TOKEN_ENCRYPTION_KEY!);
    const account = await prisma.whatsappAccount.create({
      data: { organizationId: orgId, wabaId: `W-${slug}`, phoneNumberId: `P-${slug}`, displayName: slug, encryptedToken, iv, authTag, status: 'CONNECTED' },
    });
    const template = await prisma.template.create({
      data: {
        organizationId: orgId, whatsappAccountId: account.id, name: 'sale', language: 'en', category: 'MARKETING',
        status: 'APPROVED', components: [{ type: 'BODY', text: 'Hi {{1}}' }],
      },
    });
    return { orgId, jwt, key: created.body.key as string, account, template };
  }

  async function connect(key: string) {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${key}` } } }));
    clients.push(client);
    return async (name: string, args: Record<string, unknown> = {}) => {
      const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
      const text = res.content[0].text;
      return res.isError ? { error: text, data: undefined } : { error: undefined, data: JSON.parse(text) };
    };
  }

  const name = { values: { 'body.1': { source: 'contact', field: 'name', fallback: 'there' } } };
  const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();

  it('refuses callers without a working key', async () => {
    const a = await org('mcp-auth');
    const call = (auth?: string) => {
      const r = request(app.getHttpServer()).post('/v1/mcp').set('Accept', 'application/json, text/event-stream');
      return (auth ? r.set('Authorization', auth) : r).send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    };
    expect((await call()).status).toBe(401);
    expect((await call('Bearer sk_00')).status).toBe(401);
    // A dashboard login is not an API key.
    expect((await call(`Bearer ${a.jwt}`)).status).toBe(401);
    expect((await call(`Bearer ${a.key}`)).status).toBe(200);

    await prisma.organizationMember.deleteMany({ where: { organizationId: a.orgId } });
    expect((await call(`Bearer ${a.key}`)).status).toBe(401);
  });

  it('offers only the tools the key allows', async () => {
    const a = await org('mcp-scopes', ['read']);
    await connect(a.key);
    const names = (await clients[0].listTools()).tools.map((t) => t.name);
    expect(names).toContain('get_report');
    expect(names).not.toContain('send_message');
    expect(names).not.toContain('launch_campaign');
    expect(names).not.toContain('upload_contacts');
  });

  it('uploads opted-in contacts, then creates, schedules and cancels a campaign', async () => {
    const a = await org('mcp-flow');
    const call = await connect(a.key);

    const noSource = await call('upload_contacts', { contacts: [{ phone: '9876543210' }], optedIn: true });
    expect(noSource.error).toContain('optInSource');

    await prisma.contact.create({ data: { organizationId: a.orgId, phone: '919876500000', optedOut: true } });
    const up = await call('upload_contacts', {
      contacts: [{ phone: '98765 43210', name: 'Asha' }, { phone: '+919876543211' }, { phone: '9876500000' }, { phone: 'x' }],
      optedIn: true,
      optInSource: 'Website form',
      tags: ['Diwali'],
    });
    expect(up.data).toMatchObject({ created: 2, keptOptedOut: 1, skipped: [{ row: 4 }] });
    const asha = await prisma.contact.findFirstOrThrow({ where: { phone: '919876543210' } });
    expect(asha).toMatchObject({ optedIn: true, optInSource: 'Website form' });
    expect(asha.optedInAt).not.toBeNull();

    const draft = await call('create_campaign', {
      name: 'Diwali', templateId: a.template.id, audience: { mode: 'tags', tags: ['diwali'] }, variables: name,
    });
    // The opted-out contact carries the tag too, but is never counted.
    expect(draft.data).toMatchObject({ status: 'DRAFT', recipients: 2 });

    const id = draft.data.id;
    expect((await call('schedule_campaign', { campaignId: id, sendAt: '2020-01-01T00:00:00Z' })).error).toContain('future');
    expect((await call('schedule_campaign', { campaignId: id, sendAt: inAnHour() })).data).toMatchObject({ status: 'scheduled', recipientsNow: 2 });
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id } })).status).toBe('SCHEDULED');
    expect((await call('cancel_schedule', { campaignId: id })).data).toEqual({ status: 'draft' });
    expect((await call('get_campaign_report', { campaignId: id })).data).toMatchObject({ status: 'DRAFT', results: { sent: 0 } });
    expect((await call('get_report', { days: 7 })).data.contacts).toMatchObject({ total: 3, optedIn: 2, optedOut: 1 });
  });

  it('sends templates and replies only when the messaging rules allow it', async () => {
    const a = await org('mcp-send');
    const call = await connect(a.key);
    const sendTemplate = jest.spyOn(whatsAppClient, 'sendTemplate').mockResolvedValue({ messages: [{ id: 'wamid.1' }] });
    const sendText = jest.spyOn(whatsAppClient, 'sendText').mockResolvedValue({ messages: [{ id: 'wamid.2' }] });
    const contact = await prisma.contact.create({ data: { organizationId: a.orgId, phone: '919876543210', name: 'Asha' } });
    const send = { phone: '9876543210', templateId: a.template.id, variables: name };

    expect((await call('send_template', send)).error).toContain('opted in');
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(await prisma.conversation.count()).toBe(0);

    await prisma.contact.update({ where: { id: contact.id }, data: { optedIn: true } });
    const sent = await call('send_template', send);
    expect(sent.data).toMatchObject({ status: 'SENT' });
    expect(sendTemplate).toHaveBeenCalledWith(expect.objectContaining({ to: '919876543210', phoneNumberId: 'P-mcp-send' }));

    const { conversationId } = sent.data;
    expect((await call('send_message', { conversationId, text: 'Hello' })).error).toContain('Session window closed');
    expect(sendText).not.toHaveBeenCalled();

    await prisma.conversation.update({ where: { id: conversationId }, data: { sessionExpiresAt: new Date(Date.now() + 60_000) } });
    await prisma.message.create({
      data: { organizationId: a.orgId, conversationId, direction: 'INBOUND', type: 'text', content: { body: 'Price?' } },
    });
    expect((await call('send_message', { conversationId, text: 'Rs 500' })).data).toMatchObject({ status: 'SENT' });
    expect((await call('list_received_messages')).data).toMatchObject([{ text: 'Price?', from: { name: 'Asha' } }]);
    expect((await call('get_messages', { conversationId })).data.map((m: { text: string }) => m.text)).toEqual(['[template sale]', 'Price?', 'Rs 500']);
    expect((await call('list_conversations', { search: 'asha' })).data.total).toBe(1);

    await call('opt_out_contact', { phone: '9876543210' });
    expect((await call('send_template', send)).error).toContain('opted out');
  });

  it("can't see or touch another organization's data", async () => {
    const a = await org('mcp-a');
    const b = await org('mcp-b');
    const contact = await prisma.contact.create({ data: { organizationId: a.orgId, phone: '919876543210', name: 'Asha', optedIn: true } });
    const conversation = await prisma.conversation.create({
      data: { organizationId: a.orgId, contactId: contact.id, whatsappAccountId: a.account.id, sessionExpiresAt: new Date(Date.now() + 60_000) },
    });
    await prisma.message.create({
      data: { organizationId: a.orgId, conversationId: conversation.id, direction: 'INBOUND', type: 'text', content: { body: 'secret' } },
    });
    const campaign = (await (await connect(a.key))('create_campaign', {
      name: 'A', templateId: a.template.id, audience: { mode: 'all' }, variables: name,
    })).data;
    const sendText = jest.spyOn(whatsAppClient, 'sendText');
    const sendTemplate = jest.spyOn(whatsAppClient, 'sendTemplate');
    const call = await connect(b.key);

    expect((await call('list_received_messages')).data).toEqual([]);
    expect((await call('list_conversations')).data.total).toBe(0);
    expect((await call('list_contacts')).data.total).toBe(0);
    expect((await call('list_campaigns')).data).toEqual([]);
    expect((await call('list_numbers')).data).toHaveLength(1);
    expect((await call('get_messages', { conversationId: conversation.id })).error).toContain('not found');
    expect((await call('send_message', { conversationId: conversation.id, text: 'x' })).error).toContain('not found');
    expect((await call('get_campaign_report', { campaignId: campaign.id })).error).toContain('not found');
    expect((await call('launch_campaign', { campaignId: campaign.id })).error).toContain('not found');
    expect((await call('schedule_campaign', { campaignId: campaign.id, sendAt: inAnHour() })).error).toContain('not found');
    expect((await call('create_campaign', { name: 'B', templateId: a.template.id, audience: { mode: 'all' } })).error).toContain('not found');
    expect((await call('send_template', { phone: '919876543210', templateId: b.template.id, variables: name })).error).toContain('Not in your contacts');
    expect((await call('opt_out_contact', { phone: '919876543210' })).error).toContain('Not in your contacts');
    expect((await call('sync_templates', { numberId: a.account.id })).error).toContain('not found');

    // Uploading the same number makes B's own contact and leaves A's alone.
    await call('upload_contacts', { contacts: [{ phone: '919876543210', name: 'Mine' }] });
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } })).name).toBe('Asha');
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe('DRAFT');
    expect(sendText).not.toHaveBeenCalled();
    expect(sendTemplate).not.toHaveBeenCalled();
  });
});
