import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import type { FastifyRequest } from 'fastify';
import { decryptToken } from '@speediator/whatsapp';
import { PrismaService } from '../../prisma/prisma.service';
import { webhookApps } from '../meta-apps';

/**
 * Who signed a webhook. Our own apps (from the server's environment) may send for any number.
 * A business's own app, saved on its numbers, may only send for the numbers that use it:
 * whoever entered that secret could otherwise sign webhooks for another tenant's number.
 */
export type WebhookSigner =
  | { scope: 'platform' }
  | { scope: 'app'; appId: string; accountIds: string[] };

export const WEBHOOK_SIGNER = 'webhookSigner';

function matches(signature: Buffer, secret: string, rawBody: Buffer) {
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`);
  return signature.length === expected.length && timingSafeEqual(signature, expected);
}

@Injectable()
export class WebhookSignatureGuard implements CanActivate {
  private readonly logger = new Logger(WebhookSignatureGuard.name);

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const signature = (request.headers as Record<string, string>)['x-hub-signature-256'];
    const setSigner = (signer: WebhookSigner) => {
      (request as unknown as Record<string, WebhookSigner>)[WEBHOOK_SIGNER] = signer;
    };

    if (!signature) {
      this.logger.warn('Missing X-Hub-Signature-256 header');
      throw new ForbiddenException('Missing webhook signature');
    }

    // rawBody is attached to the underlying IncomingMessage by the content-type parser
    const rawBody: Buffer | undefined =
      (request.raw as unknown as { rawBody?: Buffer }).rawBody ??
      (request as unknown as { rawBody?: Buffer }).rawBody;
    const sig = Buffer.from(signature);

    // Our own apps first: they carry almost all traffic, so businesses' apps are only
    // loaded when none of ours signed the request.
    const platformSecrets = webhookApps(this.config).map((a) => a.secret);
    if (rawBody && platformSecrets.some((secret) => matches(sig, secret, rawBody))) {
      setSigner({ scope: 'platform' });
      return true;
    }

    const businessApps = await this.businessApps();
    if (!platformSecrets.length && !businessApps.length) {
      // Without a secret anyone could post fake messages, so production refuses them.
      // Local development may run without one to replay sample payloads.
      if (this.config.get<string>('NODE_ENV') === 'production') {
        this.logger.error('WHATSAPP_APP_SECRET is not set; rejecting webhook');
        throw new ForbiddenException('Webhook signature cannot be verified');
      }
      this.logger.warn('WHATSAPP_APP_SECRET is not set; skipping signature check outside production');
      setSigner({ scope: 'platform' });
      return true;
    }

    if (!rawBody) {
      throw new ForbiddenException('Raw body unavailable for signature verification');
    }
    const app = businessApps.find((a) => matches(sig, a.secret, rawBody));
    if (app) {
      setSigner({ scope: 'app', appId: app.appId, accountIds: app.accountIds });
      return true;
    }

    this.logger.warn('Webhook signature matches none of the configured Meta app secrets');
    throw new ForbiddenException('Invalid webhook signature');
  }

  /** Apps saved on numbers, each with the numbers it may send webhooks for. */
  private async businessApps() {
    const rows = await this.prisma.whatsappAccount.findMany({
      where: { webhookAppId: { not: null }, webhookAppSecret: { not: null } },
      select: { id: true, webhookAppId: true, webhookAppSecret: true, webhookAppSecretIv: true, webhookAppSecretTag: true },
    });
    if (!rows.length) return [];

    const key = this.config.get<string>('WHATSAPP_TOKEN_ENCRYPTION_KEY')!;
    const apps = new Map<string, { appId: string; secret: string; accountIds: string[] }>();
    for (const r of rows) {
      let secret: string;
      try {
        secret = decryptToken(
          { encryptedToken: r.webhookAppSecret!, iv: r.webhookAppSecretIv!, authTag: r.webhookAppSecretTag! },
          key,
        );
      } catch {
        this.logger.error(`Could not decrypt the webhook app secret for account ${r.id}`);
        continue;
      }
      // Two numbers may share an app; group them, keeping different secrets apart.
      const k = `${r.webhookAppId}:${secret}`;
      const app = apps.get(k) ?? { appId: r.webhookAppId!, secret, accountIds: [] };
      app.accountIds.push(r.id);
      apps.set(k, app);
    }
    return [...apps.values()];
  }
}
