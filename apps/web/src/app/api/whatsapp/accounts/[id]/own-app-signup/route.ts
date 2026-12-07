import { NextRequest } from 'next/server';
import { forwardToApi } from '@/lib/api-proxy';

type Ctx = { params: { id: string } };
const path = (id: string) => `/whatsapp-accounts/${encodeURIComponent(id)}/own-app-signup`;

export async function GET(_req: NextRequest, { params }: Ctx) {
  return forwardToApi(path(params.id), { method: 'GET' });
}

export async function POST(req: NextRequest, { params }: Ctx) {
  return forwardToApi(path(params.id), { method: 'POST', body: await req.json() });
}
