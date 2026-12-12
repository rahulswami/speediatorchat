import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { CAMPAIGN_FANOUT_QUEUE } from '../consumers/campaign-fanout.consumer';

const CHECK_EVERY_MS = 30_000;

/**
 * Starts campaigns whose scheduled time has come. The database is checked rather than a
 * delayed queue job, so rescheduling or cancelling is just a row update and nothing is lost
 * if Redis is cleared or the worker was down at the scheduled time.
 */
@Injectable()
export class CampaignSchedulerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(CampaignSchedulerService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(CAMPAIGN_FANOUT_QUEUE) private readonly fanoutQueue: Queue,
  ) {}

  onApplicationBootstrap() {
    const check = () =>
      this.startDue().catch((err: Error) => this.logger.error(`Scheduled campaign check failed: ${err.message}`));
    void check();
    this.timer = setInterval(check, CHECK_EVERY_MS);
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  async startDue(now = new Date()) {
    const due = await this.prisma.campaign.findMany({
      where: { status: 'SCHEDULED', scheduledAt: { lte: now } },
      select: { id: true, organizationId: true },
      orderBy: { scheduledAt: 'asc' },
      take: 100,
    });

    for (const { id, organizationId } of due) {
      // Conditions are repeated so a second worker, or someone cancelling or rescheduling
      // right now, can't make the campaign go out twice or against their wishes.
      const { count } = await this.prisma.campaign.updateMany({
        where: { id, organizationId, status: 'SCHEDULED', scheduledAt: { lte: now } },
        data: { status: 'RUNNING', startedAt: now },
      });
      if (!count) continue;
      try {
        await this.fanoutQueue.add('fanout', { campaignId: id, organizationId });
        this.logger.log(`Campaign ${id}: started on schedule`);
      } catch (err) {
        await this.prisma.campaign.updateMany({
          where: { id, organizationId, status: 'RUNNING' },
          data: { status: 'SCHEDULED', startedAt: null },
        });
        throw err;
      }
    }
  }
}
