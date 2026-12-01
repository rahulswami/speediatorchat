import { NextRequest } from 'next/server';
import { forwardToApi } from '@/lib/api-proxy';

type Ctx = { params: { id: string } };
const path = (id: string) => `/whatsapp-accounts/${encodeURIComponent(id)}/webhook-app`;

export async function GET(_req: NextRequest, { params }: Ctx) {
  return forwardToApi(path(params.id), { method: 'GET' });
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  return forwardToApi(path(params.id), { method: 'PUT', body: await req.json() });
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  return forwardToApi(path(params.id), { method: 'DELETE' });
}
