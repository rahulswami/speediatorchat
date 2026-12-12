import { Controller, Get, Post, Delete, Body, Param, UseGuards, HttpCode } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CreateApiKeySchema, type CreateApiKeyInput, type RequestUser } from '@speediator/types';
import { ApiKeysService } from './api-keys.service';

@Controller('api-keys')
@UseGuards(JwtAuthGuard)
export class ApiKeysController {
  constructor(private readonly service: ApiKeysService) {}

  @Post()
  // A key can message every customer and keeps working until revoked, so agents can't make one.
  @UseGuards(RolesGuard)
  @Roles('OWNER', 'ADMIN')
  create(
    @CurrentUser() user: RequestUser,
    @Body(new ZodValidationPipe(CreateApiKeySchema)) body: CreateApiKeyInput,
  ) {
    return this.service.create(user.orgId, user.userId, body);
  }

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.service.list(user.orgId);
  }

  @Delete(':id')
  @HttpCode(204)
  revoke(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.revoke(user.orgId, id);
  }
}
