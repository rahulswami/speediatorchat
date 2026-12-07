import { NextRequest } from 'next/server';
import { forwardToApi } from '@/lib/api-proxy';

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  return forwardToApi(`/whatsapp-accounts/${encodeURIComponent(params.id)}/webhook-app/signup-config`, {
    method: 'PUT',
    body: await req.json(),
  });
}
