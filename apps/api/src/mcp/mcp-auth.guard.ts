import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiKeysService } from '../api-keys/api-keys.service';

/** Who is calling, taken only from the API key. Tools never accept an organization id. */
export interface McpCaller {
  keyId: string;
  organizationId: string;
  userId: string;
  scopes: string[];
}

export type McpRequest = FastifyRequest & { mcpCaller: McpCaller };

@Injectable()
export class McpAuthGuard implements CanActivate {
  constructor(private readonly apiKeys: ApiKeysService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<McpRequest>();
    const key = /^Bearer\s+(sk_[0-9a-f]+)$/i.exec(req.headers.authorization ?? '')?.[1];
    try {
      if (!key) throw new UnauthorizedException('Send your Speediator API key as "Authorization: Bearer sk_…"');
      const apiKey = await this.apiKeys.validateKey(key);
      req.mcpCaller = {
        keyId: apiKey.id,
        organizationId: apiKey.organizationId,
        userId: apiKey.createdBy,
        scopes: apiKey.scopes,
      };
      return true;
    } catch (err) {
      if (err instanceof UnauthorizedException) http.getResponse<FastifyReply>().header('WWW-Authenticate', 'Bearer');
      throw err;
    }
  }
}

/** Limits each key on its own: Claude's servers share IP addresses between all customers. */
@Injectable()
export class McpThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, unknown>): Promise<string> {
    return `mcp:${(req as unknown as McpRequest).mcpCaller.keyId}`;
  }
}
