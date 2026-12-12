import { Module } from '@nestjs/common';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { ContactsModule } from '../contacts/contacts.module';
import { ConversationsModule } from '../conversations/conversations.module';
import { MessagesModule } from '../messages/messages.module';
import { OverviewModule } from '../overview/overview.module';
import { TemplatesModule } from '../templates/templates.module';
import { WhatsappAccountsModule } from '../whatsapp-accounts/whatsapp-accounts.module';
import { McpController } from './mcp.controller';
import { McpServerFactory } from './mcp-server.factory';

@Module({
  imports: [
    ApiKeysModule,
    CampaignsModule,
    ContactsModule,
    ConversationsModule,
    MessagesModule,
    OverviewModule,
    TemplatesModule,
    WhatsappAccountsModule,
  ],
  providers: [McpServerFactory],
  controllers: [McpController],
})
export class McpModule {}
