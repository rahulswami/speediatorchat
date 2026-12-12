import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsappAccountsService } from '../whatsapp-accounts/whatsapp-accounts.service';
import { whatsAppClient, WhatsAppApiError, type MediaKind } from '@speediator/whatsapp';
import { rethrowMetaError } from '../common/meta-error';
import { MessageDirection, MessageStatus } from '@speediator/prisma';
import { buildSendComponents, type TemplateVariables } from '@speediator/types';

const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document', 'sticker']);

export interface OutboundMedia {
  kind: MediaKind;
  mediaId: string;
  mimeType: string;
  caption?: string;
  fileName?: string;
}

const CONTACT_WITH_ATTRIBUTES = { include: { attributes: { select: { key: true, value: true } } } } as const;

interface TemplateRecipient {
  name: string | null;
  phone: string;
  optedIn: boolean;
  optedOut: boolean;
  attributes: Array<{ key: string; value: string }>;
}

const OPT_OUT_KEYWORDS = /^(stop|unsubscribe|opt\s*out)$/i;

@Injectable()
export class MessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly waAccountsService: WhatsappAccountsService,
  ) {}

  async list(organizationId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, organizationId },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');

    return this.prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** The newest messages of a conversation, oldest first. */
  async listLatest(organizationId: string, conversationId: string, limit: number) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, organizationId },
      select: { id: true },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    const newestFirst = await this.prisma.message.findMany({
      where: { conversationId, organizationId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return newestFirst.reverse();
  }

  /** What customers sent since a given time, across every conversation, newest first. */
  async listReceived(organizationId: string, opts: { since: Date; limit: number }) {
    return this.prisma.message.findMany({
      where: { organizationId, direction: MessageDirection.INBOUND, createdAt: { gte: opts.since } },
      orderBy: { createdAt: 'desc' },
      take: opts.limit,
      include: {
        conversation: {
          select: {
            contact: { select: { name: true, phone: true } },
            whatsappAccount: { select: { displayName: true, displayPhoneNumber: true } },
          },
        },
      },
    });
  }

  /** A conversation that may get a free-form reply: connected number, open window, not opted out. */
  private async replyableConversation(organizationId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, organizationId },
      include: { contact: true, whatsappAccount: true },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');

    if (conversation.whatsappAccount.status !== 'CONNECTED') {
      throw new BadRequestException(
        conversation.whatsappAccount.status === 'DISCONNECTED'
          ? 'This WhatsApp number was disconnected. Connect it again from the Connect page.'
          : 'This WhatsApp number has not finished setup. Finish it on the Connect page.',
      );
    }

    // Enforce 24-hour session window
    if (!conversation.sessionExpiresAt || conversation.sessionExpiresAt < new Date()) {
      throw new BadRequestException('Session window closed. Only template messages can be sent.');
    }

    if (conversation.contact.optedOut) {
      throw new BadRequestException('Contact has opted out');
    }

    const accessToken = await this.waAccountsService.getDecryptedToken(organizationId, conversation.whatsappAccountId);
    return { conversation, accessToken };
  }

  private async recordOutbound(organizationId: string, conversationId: string, type: string, content: object, metaMessageId?: string) {
    const sentAt = new Date();
    const message = await this.prisma.message.create({
      data: {
        conversationId,
        organizationId,
        direction: MessageDirection.OUTBOUND,
        type,
        content,
        metaMessageId,
        status: MessageStatus.SENT,
        sentAt,
      },
    });
    await this.prisma.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: sentAt } });
    return message;
  }

  async sendText(organizationId: string, conversationId: string, body: string, _userId: string) {
    const { conversation, accessToken } = await this.replyableConversation(organizationId, conversationId);
    const result = await whatsAppClient
      .sendText({
        phoneNumberId: conversation.whatsappAccount.phoneNumberId,
        accessToken,
        to: conversation.contact.phone,
        body,
      })
      .catch(rethrowMetaError('WhatsApp rejected the message'));
    return this.recordOutbound(organizationId, conversationId, 'text', { body }, result.messages?.[0]?.id);
  }

  /** Sends a file uploaded to this conversation's number (see POST whatsapp-accounts/:id/media). */
  async sendMedia(organizationId: string, conversationId: string, media: OutboundMedia) {
    const { conversation, accessToken } = await this.replyableConversation(organizationId, conversationId);
    const result = await whatsAppClient
      .sendMedia({
        phoneNumberId: conversation.whatsappAccount.phoneNumberId,
        accessToken,
        to: conversation.contact.phone,
        kind: media.kind,
        mediaId: media.mediaId,
        caption: media.caption,
        fileName: media.fileName,
      })
      .catch(rethrowMetaError('WhatsApp rejected the file'));
    // Same shape Meta uses for inbound media, so the inbox shows both the same way.
    const content = {
      id: media.mediaId,
      mime_type: media.mimeType,
      ...(media.caption ? { caption: media.caption } : {}),
      ...(media.fileName ? { filename: media.fileName } : {}),
    };
    return this.recordOutbound(organizationId, conversationId, media.kind, content, result.messages?.[0]?.id);
  }

  /** Streams a message's image, video, audio or document from Meta, for this organization only. */
  async openMedia(organizationId: string, conversationId: string, messageId: string) {
    const message = await this.prisma.message.findFirst({
      where: { id: messageId, conversationId, organizationId },
      include: { conversation: { include: { whatsappAccount: { select: { id: true, phoneNumberId: true } } } } },
    });
    if (!message) throw new NotFoundException('Message not found');
    const content = (message.content ?? {}) as { id?: unknown; mime_type?: unknown; filename?: unknown };
    if (!MEDIA_TYPES.has(message.type) || typeof content.id !== 'string') {
      throw new NotFoundException('This message has no file');
    }

    const accessToken = await this.waAccountsService.getDecryptedToken(organizationId, message.conversation.whatsappAccount.id);
    const media = await whatsAppClient
      .downloadMedia({ mediaId: content.id, accessToken })
      .catch((err) => {
        if (err instanceof WhatsAppApiError && (err.status === 404 || err.status === 400)) {
          throw new NotFoundException('WhatsApp no longer has this file. Received files are kept for 7 days.');
        }
        throw err;
      })
      .catch(rethrowMetaError('Could not get the file from WhatsApp'));
    return {
      ...media,
      mimeType: typeof content.mime_type === 'string' && content.mime_type ? content.mime_type.split(';')[0] : media.mimeType,
      fileName: typeof content.filename === 'string' ? content.filename : undefined,
    };
  }

  /**
   * The only kind of message allowed once the 24-hour window has closed. Marketing
   * templates additionally need the contact's opt-in.
   */
  async sendTemplate(organizationId: string, conversationId: string, templateId: string, variables?: TemplateVariables) {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, organizationId },
      include: { contact: CONTACT_WITH_ATTRIBUTES, whatsappAccount: true },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    const { contact, whatsappAccount: account } = conversation;
    const sent = await this.deliverTemplate(organizationId, contact, account, templateId, variables);
    return this.recordOutbound(organizationId, conversationId, 'template', sent.content, sent.metaMessageId);
  }

  /** Sends to a contact who may not have a conversation yet, from the number the template belongs to. */
  async sendTemplateToContact(organizationId: string, contactId: string, templateId: string, variables?: TemplateVariables) {
    const [contact, template] = await Promise.all([
      this.prisma.contact.findFirst({ where: { id: contactId, organizationId }, ...CONTACT_WITH_ATTRIBUTES }),
      this.prisma.template.findFirst({ where: { id: templateId, organizationId }, include: { whatsappAccount: true } }),
    ]);
    if (!contact) throw new NotFoundException('Contact not found');
    if (!template) throw new NotFoundException('Template not found');

    const sent = await this.deliverTemplate(organizationId, contact, template.whatsappAccount, templateId, variables);

    // Created only after WhatsApp accepts, so a failed send leaves no empty thread behind.
    const key = { organizationId, contactId, whatsappAccountId: template.whatsappAccountId };
    const conversation =
      (await this.prisma.conversation.findFirst({
        where: key,
        orderBy: [{ status: 'asc' }, { lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      })) ?? (await this.prisma.conversation.create({ data: { ...key, status: 'RESOLVED' } }));
    return this.recordOutbound(organizationId, conversation.id, 'template', sent.content, sent.metaMessageId);
  }

  /** Every check a template send needs, then the send itself. */
  private async deliverTemplate(
    organizationId: string,
    contact: TemplateRecipient,
    account: { id: string; status: string; phoneNumberId: string },
    templateId: string,
    variables: TemplateVariables = { values: {} },
  ) {
    if (account.status !== 'CONNECTED') {
      throw new BadRequestException('This WhatsApp number is not connected. Check it on the Connect page.');
    }

    const template = await this.prisma.template.findFirst({ where: { id: templateId, organizationId } });
    if (!template) throw new NotFoundException('Template not found');
    if (template.status !== 'APPROVED') throw new BadRequestException('Only approved templates can be sent');
    if (template.whatsappAccountId !== account.id) {
      throw new BadRequestException('This template belongs to a different WhatsApp number');
    }
    if (contact.optedOut) throw new BadRequestException('Contact has opted out');
    if (template.category === 'MARKETING' && !contact.optedIn) {
      throw new BadRequestException('Marketing templates can only be sent to contacts who opted in');
    }

    const { components, missing } = buildSendComponents(template.components, variables, {
      name: contact.name,
      phone: contact.phone,
      attributes: Object.fromEntries(contact.attributes.map((a) => [a.key, a.value])),
    });
    if (missing.length) throw new BadRequestException(`This template needs a value for: ${missing.join(', ')}`);

    const accessToken = await this.waAccountsService.getDecryptedToken(organizationId, account.id);
    const result = await whatsAppClient
      .sendTemplate({
        phoneNumberId: account.phoneNumberId,
        accessToken,
        to: contact.phone,
        templateName: template.name,
        languageCode: template.language,
        components,
      })
      .catch(rethrowMetaError('WhatsApp rejected the message'));
    return {
      content: { templateName: template.name, language: template.language },
      metaMessageId: result.messages?.[0]?.id,
    };
  }

  async updateStatus(metaMessageId: string, status: MessageStatus, timestamps: {
    deliveredAt?: Date;
    readAt?: Date;
  }) {
    await this.prisma.message.updateMany({
      where: { metaMessageId },
      data: { status, ...timestamps },
    });
  }

  async createInbound(data: {
    organizationId: string;
    conversationId: string;
    metaMessageId: string;
    type: string;
    content: object;
  }) {
    return this.prisma.message.create({
      data: {
        conversationId: data.conversationId,
        organizationId: data.organizationId,
        direction: MessageDirection.INBOUND,
        type: data.type,
        content: data.content,
        metaMessageId: data.metaMessageId,
        status: MessageStatus.DELIVERED,
      },
    });
  }

  isOptOutMessage(text: string): boolean {
    return OPT_OUT_KEYWORDS.test(text.trim());
  }
}

/** Shows Meta's reason (e.g. "Re-engagement message") instead of a bare server error. */
