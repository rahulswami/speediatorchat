import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Readable } from 'stream';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { MessagesService } from './messages.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequestUser } from '@speediator/types';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';

const SendTextSchema = z.object({ body: z.string().trim().min(1).max(4096) });
const SAFE_INLINE = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|3gpp)|audio\/[\w.+-]+|application\/pdf)$/;

const SendMediaSchema = z.object({
  kind: z.enum(['image', 'video', 'document']),
  mediaId: z.string().regex(/^\d{1,40}$/, 'Upload the file first'),
  mimeType: z.string().max(100),
  caption: z.string().trim().max(1024).optional().transform((v) => v || undefined),
  fileName: z.string().trim().max(200).optional().transform((v) => v || undefined),
});
const SendTemplateSchema = z.object({ templateId: z.string().uuid() });

@UseGuards(JwtAuthGuard)
@Controller('conversations/:conversationId/messages')
export class MessagesController {
  constructor(private readonly service: MessagesService) {}

  @Get()
  async list(
    @CurrentUser() user: RequestUser,
    @Param('conversationId') conversationId: string,
  ) {
    return this.service.list(user.orgId, conversationId);
  }

  @Post()
  async send(
    @CurrentUser() user: RequestUser,
    @Param('conversationId') conversationId: string,
    @Body(new ZodValidationPipe(SendTextSchema)) body: z.infer<typeof SendTextSchema>,
  ) {
    return this.service.sendText(user.orgId, conversationId, body.body, user.userId);
  }

  @Post('template')
  async sendTemplate(
    @CurrentUser() user: RequestUser,
    @Param('conversationId') conversationId: string,
    @Body(new ZodValidationPipe(SendTemplateSchema)) body: z.infer<typeof SendTemplateSchema>,
  ) {
    return this.service.sendTemplate(user.orgId, conversationId, body.templateId);
  }

  @Post('media')
  async sendMedia(
    @CurrentUser() user: RequestUser,
    @Param('conversationId') conversationId: string,
    @Body(new ZodValidationPipe(SendMediaSchema)) body: z.infer<typeof SendMediaSchema>,
  ) {
    return this.service.sendMedia(user.orgId, conversationId, body);
  }

  @Get(':messageId/media')
  async media(
    @CurrentUser() user: RequestUser,
    @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string,
    @Res() reply: FastifyReply,
  ) {
    const media = await this.service.openMedia(user.orgId, conversationId, messageId);
    // Customers choose what they send: only formats that can't run script open in the browser.
    const inline = SAFE_INLINE.test(media.mimeType);
    reply.header('Content-Type', inline ? media.mimeType : 'application/octet-stream');
    // Chrome won't open a PDF under a sandbox policy; PDFs can't run page script anyway.
    if (media.mimeType !== 'application/pdf' || !inline) {
      reply.header('Content-Security-Policy', "sandbox; default-src 'none'");
    }
    // A message's file never changes, so the browser may keep it.
    reply.header('Cache-Control', 'private, max-age=86400');
    reply.header('X-Content-Type-Options', 'nosniff');
    if (media.size) reply.header('Content-Length', String(media.size));
    const name = media.fileName ? `; filename*=UTF-8''${encodeURIComponent(media.fileName)}` : '';
    reply.header('Content-Disposition', `${inline ? 'inline' : 'attachment'}${name}`);
    return reply.send(Readable.fromWeb(media.body as import('stream/web').ReadableStream<Uint8Array>));
  }
}
