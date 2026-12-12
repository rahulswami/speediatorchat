import { CampaignSchedulerService } from './campaign-scheduler.service';

function setup(claimed = 1) {
  const prisma = {
    campaign: {
      findMany: jest.fn(async () => [{ id: 'c1', organizationId: 'org' }]),
      updateMany: jest.fn(async (_args: { where: object; data: object }) => ({ count: claimed })),
    },
  };
  const queue = { add: jest.fn(async () => undefined) };
  return { prisma, queue, service: new CampaignSchedulerService(prisma as never, queue as never) };
}

describe('CampaignSchedulerService', () => {
  const now = new Date('2026-12-12T10:00:00Z');

  it('starts campaigns whose time has come', async () => {
    const { service, prisma, queue } = setup();
    await service.startDue(now);
    expect(prisma.campaign.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 'SCHEDULED', scheduledAt: { lte: now } } }),
    );
    expect(queue.add).toHaveBeenCalledWith('fanout', { campaignId: 'c1', organizationId: 'org' });
  });

  it('does not send one that was cancelled or already started by another worker', async () => {
    const { service, queue } = setup(0);
    await service.startDue(now);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('puts the campaign back on schedule when it could not be queued', async () => {
    const { service, prisma, queue } = setup();
    queue.add.mockRejectedValueOnce(new Error('redis down'));
    await expect(service.startDue(now)).rejects.toThrow('redis down');
    expect(prisma.campaign.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { status: 'SCHEDULED', startedAt: null } }),
    );
  });
});
