import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Headers,
  HttpCode,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { WhatsappAccountsService } from './whatsapp-accounts.service';
import { EmbeddedSignupService } from './embedded-signup.service';
import { ConnectionCheckService } from './connection-check.service';
import { WebhookAppService } from './webhook-app.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequestUser } from '@speediator/types';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { readUploadedFile } from '../common/uploaded-file';

const ConnectAccountSchema = z.object({
  wabaId: z.string().min(1),
  phoneNumberId: z.string().min(1),
  displayName: z.string().min(1),
  accessToken: z.string().min(1),
});

const metaId = z.string().regex(/^\d+$/, 'Expected a numeric Meta ID').max(32);
const EmbeddedSignupSchema = z.object({
  code: z.string().min(1).max(2048),
  wabaId: metaId,
  phoneNumberId: metaId.optional(),
  businessId: metaId.optional(),
  event: z.enum(['FINISH', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING']),
});

const WebhookAppSchema = z.object({
  appId: metaId,
  // Meta app secrets are 32 hex characters.
  appSecret: z.string().trim().regex(/^[a-f0-9]{32}$/i, 'App secret: the 32-character value from App settings → Basic'),
});

const SignupConfigSchema = z.object({ configId: metaId.nullable() });

const OwnAppSignupSchema = z.object({
  code: z.string().min(1).max(2048),
  wabaId: metaId,
  phoneNumberId: metaId.optional(),
});

@UseGuards(JwtAuthGuard)
@Controller('whatsapp-accounts')
export class WhatsappAccountsController {
  constructor(
    private readonly service: WhatsappAccountsService,
    private readonly embeddedSignup: EmbeddedSignupService,
    private readonly connectionCheck: ConnectionCheckService,
    private readonly webhookApp: WebhookAppService,
  ) {}

  @Post(':id/check')
  @HttpCode(200)
  async check(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.connectionCheck.check(user.orgId, id);
  }

  /** The business's own Meta app, when its webhooks come from that app instead of ours. */
  @Get(':id/webhook-app')
  async getWebhookApp(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.webhookApp.get(user.orgId, id);
  }

  @Put(':id/webhook-app')
  async setWebhookApp(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(WebhookAppSchema)) body: z.infer<typeof WebhookAppSchema>,
  ) {
    return this.webhookApp.set(user.orgId, id, body);
  }

  @Put(':id/webhook-app/signup-config')
  async setSignupConfig(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SignupConfigSchema)) body: z.infer<typeof SignupConfigSchema>,
  ) {
    return this.webhookApp.setSignupConfig(user.orgId, id, body.configId);
  }

  /** Opens Embedded Signup as the business's own app, to replace this number's token. */
  @Get(':id/own-app-signup')
  async ownAppSignupConfig(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.embeddedSignup.ownAppConfig(user.orgId, id);
  }

  @Post(':id/own-app-signup')
  @HttpCode(200)
  async reconnectWithOwnApp(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(OwnAppSignupSchema)) body: z.infer<typeof OwnAppSignupSchema>,
  ) {
    return this.embeddedSignup.reconnectWithOwnApp(user.orgId, id, body);
  }

  @Delete(':id/webhook-app')
  @HttpCode(204)
  async clearWebhookApp(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    await this.webhookApp.clear(user.orgId, id);
  }

  /** Raw file body; see readUploadedFile for the headers it needs. */
  @Post(':id/media')
  @HttpCode(200)
  async uploadMedia(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Headers() headers: Record<string, string>,
    @Body() body: unknown,
  ) {
    return this.service.uploadMedia(user.orgId, id, readUploadedFile(body, headers));
  }

  @Get('embedded-signup/config')
  embeddedSignupConfig() {
    return this.embeddedSignup.getPublicConfig();
  }

  @Post('embedded-signup')
  async completeEmbeddedSignup(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(EmbeddedSignupSchema)) body: z.infer<typeof EmbeddedSignupSchema>,
  ) {
    const { event, ...ids } = body;
    return this.embeddedSignup.complete(user.orgId, {
      ...ids,
      coexistence: event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
    });
  }

  @Post(':id/finish-setup')
  @HttpCode(200)
  async finishSetup(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.embeddedSignup.retrySetup(user.orgId, id);
  }

  @Post()
  async connect(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(ConnectAccountSchema)) body: z.infer<typeof ConnectAccountSchema>,
  ) {
    return this.service.connect(user.orgId, body);
  }

  @Get()
  async list(@CurrentUser() user: RequestUser) {
    return this.service.list(user.orgId);
  }

  @Delete(':id')
  @HttpCode(204)
  async disconnect(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    await this.service.disconnect(user.orgId, id);
  }
}
