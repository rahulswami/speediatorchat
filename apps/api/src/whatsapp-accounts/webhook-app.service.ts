import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { encryptToken, WhatsAppApiError, type WhatsAppOnboardingClient } from '@speediator/whatsapp';
import { PrismaService } from '../prisma/prisma.service';
import { WHATSAPP_ONBOARDING_CLIENT } from './embedded-signup.service';

type AppClient = Pick<WhatsAppOnboardingClient, 'verifyAppCredentials'>;

/**
 * A business's own Meta app for one of its numbers. The secret is encrypted like access
 * tokens and never returned; the API only ever says which app is set.
 */
@Injectable()
export class WebhookAppService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(WHATSAPP_ONBOARDING_CLIENT) private readonly meta: AppClient,
  ) {}

  /** What the business needs to point its own app at Speediator. */
  async get(organizationId: string, id: string) {
    const account = await this.prisma.whatsappAccount.findFirst({
      where: { id, organizationId },
      select: { webhookAppId: true, verifyToken: true, webhookAppSignupConfigId: true },
    });
    if (!account) throw new NotFoundException('Account not found');
    // This number's own verify token, so a business never needs our platform-wide one.
    return {
      appId: account.webhookAppId,
      verifyToken: account.verifyToken,
      signupConfigId: account.webhookAppSignupConfigId,
    };
  }

  async set(organizationId: string, id: string, input: { appId: string; appSecret: string }) {
    const current = await this.prisma.whatsappAccount.findFirst({
      where: { id, organizationId },
      select: { id: true, webhookAppId: true },
    });
    if (!current) throw new NotFoundException('Account not found');
    const account = current;

    let app: { id: string; name?: string };
    try {
      app = await this.meta.verifyAppCredentials(input.appId, input.appSecret);
    } catch (err) {
      if (err instanceof WhatsAppApiError && err.status < 500) {
        throw new BadRequestException('Meta did not accept this App ID and App secret. Copy both again from App settings → Basic.');
      }
      throw err;
    }

    const enc = encryptToken(input.appSecret, this.config.get<string>('WHATSAPP_TOKEN_ENCRYPTION_KEY')!);
    await this.prisma.whatsappAccount.update({
      where: { id: account.id },
      data: {
        webhookAppId: app.id,
        webhookAppSecret: enc.encryptedToken,
        webhookAppSecretIv: enc.iv,
        webhookAppSecretTag: enc.authTag,
        // A configuration belongs to one app.
        ...(app.id !== current.webhookAppId ? { webhookAppSignupConfigId: null } : {}),
      },
    });
    return { configured: true, appId: app.id, appName: app.name ?? null };
  }

  async clear(organizationId: string, id: string) {
    const account = await this.prisma.whatsappAccount.findFirst({ where: { id, organizationId }, select: { id: true } });
    if (!account) throw new NotFoundException('Account not found');
    await this.prisma.whatsappAccount.update({
      where: { id: account.id },
      data: {
        webhookAppId: null,
        webhookAppSecret: null,
        webhookAppSecretIv: null,
        webhookAppSecretTag: null,
        webhookAppSignupConfigId: null,
      },
    });
  }

  /** The app's Embedded Signup configuration ID (public, like the app ID), or null to remove it. */
  async setSignupConfig(organizationId: string, id: string, configId: string | null) {
    const account = await this.prisma.whatsappAccount.findFirst({
      where: { id, organizationId },
      select: { id: true, webhookAppId: true },
    });
    if (!account) throw new NotFoundException('Account not found');
    if (configId && !account.webhookAppId) {
      throw new BadRequestException("Save the business's App ID and App secret first");
    }
    await this.prisma.whatsappAccount.update({
      where: { id: account.id },
      data: { webhookAppSignupConfigId: configId },
    });
    return { signupConfigId: configId };
  }
}
