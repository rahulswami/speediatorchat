import { Controller, Delete, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyReply } from 'fastify';
import { McpAuthGuard, McpThrottlerGuard, type McpRequest } from './mcp-auth.guard';
import { McpServerFactory } from './mcp-server.factory';

/**
 * MCP over Streamable HTTP, so Claude can work with one organization's Speediator account.
 * Stateless: every request carries the API key and gets its own server, so it works with any
 * number of API instances and a revoked key stops at once.
 */
@Controller('mcp')
export class McpController {
  constructor(private readonly servers: McpServerFactory) {}

  @Post()
  @UseGuards(McpAuthGuard, McpThrottlerGuard)
  async handle(@Req() req: McpRequest, @Res() reply: FastifyReply) {
    const server = this.servers.create(req.mcpCaller);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    // The transport writes the response itself.
    reply.hijack();
    await transport.handleRequest(req.raw, reply.raw, req.body);
  }

  // Without sessions there is no stream to open or end; the MCP spec asks for 405 here.
  @Get()
  @HttpCode(405)
  noStream() {
    return { message: 'Method not allowed' };
  }

  @Delete()
  @HttpCode(405)
  noSession() {
    return { message: 'Method not allowed' };
  }
}
