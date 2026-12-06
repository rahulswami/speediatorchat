'use client';

import { useState } from 'react';
import { FileText, Download, MapPin, ImageOff } from 'lucide-react';

export interface InboxMessage {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  type: string;
  content: {
    body?: string;
    caption?: string;
    templateName?: string;
    id?: string;
    filename?: string;
    mime_type?: string;
    latitude?: number;
    longitude?: number;
    name?: string;
    address?: string;
    [key: string]: unknown;
  };
  status: string;
  source?: 'PLATFORM' | 'BUSINESS_APP' | 'HISTORY';
  createdAt: string;
}

const MEDIA_LABEL: Record<string, string> = {
  image: 'Photo',
  video: 'Video',
  audio: 'Voice message',
  document: 'Document',
  sticker: 'Sticker',
  location: 'Location',
};

/** One line describing a message, for the conversation list. */
export function messagePreview(msg?: { type?: string; content?: InboxMessage['content'] }): string {
  if (!msg) return '—';
  const c = msg.content ?? {};
  if (msg.type === 'revoked') return 'This message was deleted';
  if (msg.type === 'media_placeholder') return 'Media from the WhatsApp Business app';
  if (msg.type === 'template' || c.templateName) return `Template: ${c.templateName ?? 'message'}`;
  if (msg.type && MEDIA_LABEL[msg.type]) {
    const extra = c.caption ?? c.filename ?? c.name;
    return extra ? `${MEDIA_LABEL[msg.type]}: ${extra}` : MEDIA_LABEL[msg.type];
  }
  return c.body ?? (msg.type ? `[${msg.type}]` : '—');
}

function Unavailable({ label }: { label: string }) {
  return (
    <span className="flex items-center gap-1.5 text-xs opacity-80">
      <ImageOff className="w-4 h-4" /> {label} is no longer available on WhatsApp
    </span>
  );
}

/** The body of a message bubble: text, or the image, video, audio, document or location. */
export function MessageContent({ msg, conversationId }: { msg: InboxMessage; conversationId: string }) {
  const [failed, setFailed] = useState(false);
  const c = msg.content ?? {};
  const src = `/api/conversations/${conversationId}/messages/${msg.id}/media`;
  const hasFile = typeof c.id === 'string';
  const caption = c.caption ? <p className="mt-1.5 whitespace-pre-wrap break-words">{c.caption}</p> : null;

  switch (msg.type) {
    case 'image':
    case 'sticker':
      if (!hasFile || failed) return <>{<Unavailable label={MEDIA_LABEL[msg.type]} />}{caption}</>;
      return (
        <>
          <a href={src} target="_blank" rel="noreferrer">
            <img
              src={src}
              alt={c.caption ?? MEDIA_LABEL[msg.type]}
              loading="lazy"
              onError={() => setFailed(true)}
              className={`rounded-md object-cover ${msg.type === 'sticker' ? 'w-32 h-32' : 'max-h-72 w-full'}`}
            />
          </a>
          {caption}
        </>
      );
    case 'video':
      if (!hasFile || failed) return <>{<Unavailable label="Video" />}{caption}</>;
      return (
        <>
          <video src={src} controls preload="metadata" onError={() => setFailed(true)} className="rounded-md max-h-72 w-full bg-black" />
          {caption}
        </>
      );
    case 'audio':
      if (!hasFile || failed) return <Unavailable label="Voice message" />;
      return <audio src={src} controls preload="none" onError={() => setFailed(true)} className="w-60 max-w-full" />;
    case 'document': {
      if (!hasFile) return <>{<Unavailable label="Document" />}{caption}</>;
      const name = c.filename ?? 'Document';
      const ext = name.includes('.') ? name.split('.').pop()!.toUpperCase() : (c.mime_type?.split('/')[1] ?? '').toUpperCase();
      return (
        <>
          <a
            href={src}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 rounded-md bg-black/5 border border-black/10 px-2.5 py-2 hover:opacity-90 min-w-48"
          >
            <FileText className="w-6 h-6 shrink-0" />
            <span className="flex-1 min-w-0">
              <span className="block truncate font-medium">{name}</span>
              {ext && <span className="block text-[10px] opacity-70">{ext}</span>}
            </span>
            <Download className="w-4 h-4 shrink-0 opacity-80" />
          </a>
          {caption}
        </>
      );
    }
    case 'location': {
      if (typeof c.latitude !== 'number' || typeof c.longitude !== 'number') return <span>Location</span>;
      return (
        <a
          href={`https://www.google.com/maps?q=${c.latitude},${c.longitude}`}
          target="_blank"
          rel="noreferrer"
          className="flex items-start gap-1.5 underline-offset-2 hover:underline"
        >
          <MapPin className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{c.name ?? c.address ?? `${c.latitude.toFixed(5)}, ${c.longitude.toFixed(5)}`}</span>
        </a>
      );
    }
    case 'revoked':
      return <span>This message was deleted</span>;
    case 'media_placeholder':
      return <span>Media from the WhatsApp Business app</span>;
    case 'template':
      return <span>Template: {c.templateName ?? 'message'}</span>;
    default:
      return <span className="whitespace-pre-wrap break-words">{c.body ?? c.caption ?? `[${msg.type}]`}</span>;
  }
}

/** "Today", "Yesterday", or a full date, for the separators between days. */
export function dayLabel(date: Date): string {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
}

export const timeOf = (date: Date) => date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

export const fullTimestamp = (date: Date) =>
  date.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });

/** Time for today's conversations, "Yesterday", or a short date in the conversation list. */
export function listTimestamp(value: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  const label = dayLabel(date);
  if (label === 'Today') return timeOf(date);
  if (label === 'Yesterday') return label;
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : '2-digit' });
}
