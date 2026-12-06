'use client';

import { useEffect, useState, useRef } from 'react';
import { Send, Check, CheckCheck, Clock, AlertCircle, Sparkles, Paperclip, X, Loader2 } from 'lucide-react';
import { uploadFile } from '@/lib/upload';
import {
  MessageContent,
  messagePreview,
  dayLabel,
  timeOf,
  fullTimestamp,
  listTimestamp,
  type InboxMessage,
} from './message-content';

interface Conversation {
  id: string;
  status: string;
  lastMessageAt: string | null;
  sessionExpiresAt: string | null;
  whatsappAccountId: string;
  contact: { id: string; phone: string; name: string | null };
  whatsappAccount?: { id: string; displayName: string; displayPhoneNumber: string | null };
  messages: Array<{ id: string; type?: string; content: InboxMessage['content']; direction: string }>;
}

interface Template {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  whatsappAccountId: string;
}

/** Free-form replies are only allowed within 24h of the customer's last message. */
function isSessionOpen(c: Conversation | null) {
  return !!c?.sessionExpiresAt && new Date(c.sessionExpiresAt).getTime() > Date.now();
}

async function errorFrom(res: Response, fallback: string) {
  const data = await res.json().catch(() => ({}));
  if (typeof data.message === 'string') return data.message;
  const first = Object.values(data).flat()[0];
  return typeof first === 'string' ? first : fallback;
}

type Message = InboxMessage;

// What the inbox can send, with Meta's limits for each.
const ATTACH_TYPES: Record<string, { kind: 'image' | 'video' | 'document'; maxMb: number }> = {
  'image/jpeg': { kind: 'image', maxMb: 5 },
  'image/png': { kind: 'image', maxMb: 5 },
  'video/mp4': { kind: 'video', maxMb: 16 },
  'application/pdf': { kind: 'document', maxMb: 16 },
};

/** "Dmaasa · +91 96677 66779": the business number a chat came in on. */
function numberLabel(c: Conversation) {
  const a = c.whatsappAccount;
  if (!a) return '';
  return a.displayPhoneNumber ? `${a.displayName} · ${a.displayPhoneNumber}` : a.displayName;
}

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case 'PENDING':
      return <Clock className="w-3 h-3" aria-label="Sending" />;
    case 'SENT':
      return <Check className="w-3 h-3" aria-label="Sent" />;
    case 'DELIVERED':
      return <CheckCheck className="w-3 h-3" aria-label="Delivered" />;
    case 'READ':
      return <CheckCheck className="w-3 h-3 text-sky-300" aria-label="Read" />;
    case 'FAILED':
      return <AlertCircle className="w-3 h-3 text-red-300" aria-label="Failed" />;
    default:
      return null;
  }
}

const SOURCE_LABEL: Record<string, string> = {
  BUSINESS_APP: 'Sent from WhatsApp Business app',
  HISTORY: 'Imported from WhatsApp Business app',
};

export default function InboxPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [sendError, setSendError] = useState('');
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [loadError, setLoadError] = useState('');
  const [attachment, setAttachment] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  async function loadConversations() {
    const res = await fetch('/api/conversations', { cache: 'no-store' });
    if (!res.ok) {
      setLoadError(await errorFrom(res, 'Could not load conversations'));
      return;
    }
    setLoadError('');
    const data = await res.json();
    const items: Conversation[] = data.items ?? [];
    setConversations(items);
    // Keep the open conversation's window and status current.
    setSelected((cur) => (cur ? items.find((c) => c.id === cur.id) ?? cur : cur));
  }

  async function loadMessages(conversationId: string) {
    const res = await fetch(`/api/conversations/${conversationId}/messages`, { cache: 'no-store' });
    if (res.ok) setMessages(await res.json());
  }

  useEffect(() => {
    loadConversations();
    fetch('/api/templates?status=APPROVED', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : []))
      .then(setTemplates);
    const interval = setInterval(loadConversations, 5000);
    return () => clearInterval(interval);
  }, []);

  const selectedId = selected?.id;
  useEffect(() => {
    if (!selectedId) return;
    setSendError('');
    setTemplateId('');
    setAttachment(null);
    setMessages([]);
    loadMessages(selectedId);
    const interval = setInterval(() => loadMessages(selectedId), 5000);
    return () => clearInterval(interval);
  }, [selectedId]);

  // Only scroll when a message arrives, not on every 5-second refresh.
  const lastMessageId = messages[messages.length - 1]?.id;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [lastMessageId]);

  function pickAttachment(file: File | undefined) {
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;
    const type = ATTACH_TYPES[file.type];
    if (!type) return setSendError('Attach a JPG or PNG image, an MP4 video or a PDF.');
    if (file.size > type.maxMb * 1024 * 1024) return setSendError(`That file is too large. The limit is ${type.maxMb} MB.`);
    setSendError('');
    setAttachment(file);
  }

  async function sendAttachment(conversation: Conversation, file: File, caption: string) {
    const uploaded = await uploadFile<{ id: string; fileName: string }>(
      `/api/whatsapp/accounts/${conversation.whatsappAccountId}/media`,
      file,
    );
    const kind = ATTACH_TYPES[file.type].kind;
    const res = await fetch(`/api/conversations/${conversation.id}/messages/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind,
        mediaId: uploaded.id,
        mimeType: file.type,
        caption: caption || undefined,
        fileName: kind === 'document' ? file.name : undefined,
      }),
    });
    if (!res.ok) throw new Error(await errorFrom(res, 'File not sent'));
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || (!reply.trim() && !attachment)) return;
    setSending(true);
    try {
      if (attachment) {
        // The typed text goes with the file as its caption.
        await sendAttachment(selected, attachment, reply.trim());
        setAttachment(null);
      } else {
        const res = await fetch(`/api/conversations/${selected.id}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: reply }),
        });
        if (!res.ok) throw new Error(await errorFrom(res, 'Message not sent'));
      }
      setReply('');
      setSendError('');
      await loadMessages(selected.id);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  async function sendTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !templateId) return;
    setSending(true);
    try {
      const res = await fetch(`/api/conversations/${selected.id}/messages/template`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId }),
      });
      if (!res.ok) throw new Error(await errorFrom(res, 'Template not sent'));
      setTemplateId('');
      setSendError('');
      await loadMessages(selected.id);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  async function suggestReply() {
    if (!selected) return;
    setSuggesting(true);
    try {
      const res = await fetch(`/api/conversations/${selected.id}/suggest-reply`, { method: 'POST' });
      if (res.ok) {
        const { suggestion } = await res.json();
        if (suggestion) setReply(suggestion);
      }
    } finally {
      setSuggesting(false);
    }
  }

  const sessionOpen = isSessionOpen(selected);
  const numberTemplates = templates.filter((t) => t.whatsappAccountId === selected?.whatsappAccountId);

  return (
    <div className="flex h-full">
      {/* Conversation list */}
      <div className="w-72 border-r bg-background overflow-y-auto">
        <div className="h-14 border-b flex items-center px-4">
          <h2 className="font-semibold">Inbox</h2>
        </div>
        {loadError ? (
          <p className="p-4 text-sm text-destructive">{loadError}</p>
        ) : conversations.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">
            No conversations yet. They appear when a customer messages your WhatsApp number or you send a campaign.
          </p>
        ) : (
          conversations.map((c) => (
            <button
              key={c.id}
              onClick={() => setSelected(c)}
              className={`w-full text-left px-4 py-3 border-b hover:bg-muted/40 transition-colors ${
                selected?.id === c.id ? 'bg-primary/10' : ''
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-sm truncate">
                  {c.contact.name ?? c.contact.phone}
                </span>
                <span className="text-xs text-muted-foreground shrink-0 ml-2" title={c.lastMessageAt ? fullTimestamp(new Date(c.lastMessageAt)) : undefined}>
                  {listTimestamp(c.lastMessageAt)}
                </span>
              </div>
              <p className="text-xs text-muted-foreground truncate mt-0.5">
                {messagePreview(c.messages[0])}
              </p>
              {c.whatsappAccount && (
                <p className="mt-1 text-[10px] text-muted-foreground truncate" title={`Received on ${numberLabel(c)}`}>
                  <span className="inline-block bg-muted rounded px-1.5 py-0.5 max-w-full truncate align-bottom">
                    To {numberLabel(c)}
                  </span>
                </p>
              )}
            </button>
          ))
        )}
      </div>

      {/* Message thread */}
      <div className="flex-1 flex flex-col">
        {!selected ? (
          <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">
            Select a conversation
          </div>
        ) : (
          <>
            <div className="h-14 border-b flex items-center px-6 bg-background">
              <div>
                <p className="font-semibold text-sm">{selected.contact.name ?? selected.contact.phone}</p>
                <p className="text-xs text-muted-foreground">
                  {selected.contact.phone}
                  {selected.whatsappAccount && <> · on your number {numberLabel(selected)}</>}
                </p>
              </div>
              <div className={`ml-auto text-xs px-2 py-0.5 rounded-full ${
                sessionOpen ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'
              }`}>
                {sessionOpen
                  ? `Reply window open until ${dayLabel(new Date(selected.sessionExpiresAt!))}, ${timeOf(new Date(selected.sessionExpiresAt!))}`
                  : 'Reply window closed: send a template'}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-3">
              {messages.map((msg, i) => {
                const at = new Date(msg.createdAt);
                const day = dayLabel(at);
                const newDay = i === 0 || dayLabel(new Date(messages[i - 1].createdAt)) !== day;
                const outbound = msg.direction === 'OUTBOUND';
                const media = ['image', 'video', 'sticker', 'document', 'audio'].includes(msg.type);
                return (
                  <div key={msg.id}>
                    {newDay && (
                      <div className="flex justify-center my-3">
                        <span className="text-[11px] bg-muted text-muted-foreground rounded-full px-3 py-0.5">{day}</span>
                      </div>
                    )}
                    <div className={`flex ${outbound ? 'justify-end' : 'justify-start'}`}>
                      <div className={`${media ? 'max-w-sm' : 'max-w-md'} flex flex-col ${outbound ? 'items-end' : 'items-start'}`}>
                        <div
                          className={`rounded-lg text-sm ${media ? 'p-1.5' : 'px-3 py-2'} ${
                            outbound ? 'bg-primary text-primary-foreground' : 'bg-muted'
                          } ${msg.type === 'revoked' || msg.type === 'media_placeholder' ? 'italic opacity-80' : ''}`}
                        >
                          <MessageContent msg={msg} conversationId={selected.id} />
                          <div
                            className={`flex items-center justify-end gap-1 mt-1 text-[10px] ${media ? 'px-1.5' : ''} ${outbound ? 'opacity-80' : 'text-muted-foreground'}`}
                            title={fullTimestamp(at)}
                          >
                            {timeOf(at)}
                            {outbound && <StatusIcon status={msg.status} />}
                          </div>
                        </div>
                        {msg.source && SOURCE_LABEL[msg.source] && (
                          <span className="text-[10px] text-muted-foreground mt-0.5">{SOURCE_LABEL[msg.source]}</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>

            {sendError && (
              <p className="px-4 pt-2 text-xs text-destructive border-t bg-background">{sendError}</p>
            )}
            {sessionOpen ? (
              <form onSubmit={sendReply} className={`${sendError ? '' : 'border-t'} bg-background px-4 py-3`}>
                {attachment && (
                  <div className="flex items-center gap-2 mb-2 text-xs border rounded-md px-2 py-1.5 w-fit max-w-full bg-muted/40">
                    <Paperclip className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{attachment.name}</span>
                    <span className="text-muted-foreground shrink-0">{(attachment.size / 1024 / 1024).toFixed(1)} MB</span>
                    <button type="button" aria-label="Remove attachment" onClick={() => setAttachment(null)} disabled={sending}>
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                <div className="flex gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  className="sr-only"
                  accept={Object.keys(ATTACH_TYPES).join(',')}
                  onChange={(e) => pickAttachment(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={sending}
                  title="Attach a photo, video or PDF"
                  aria-label="Attach a photo, video or PDF"
                  className="border rounded-md px-2 py-2 hover:bg-muted transition-colors disabled:opacity-50"
                >
                  <Paperclip className="w-4 h-4" />
                </button>
                <input
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder={attachment ? 'Add a caption (optional)…' : 'Type a message…'}
                  maxLength={attachment ? 1024 : 4096}
                  disabled={sending}
                  className="flex-1 border rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={suggestReply}
                  disabled={suggesting}
                  title="AI suggest reply"
                  className="border rounded-md px-2 py-2 hover:bg-muted transition-colors disabled:opacity-50"
                >
                  <Sparkles className="w-4 h-4 text-violet-500" />
                </button>
                <button
                  type="submit"
                  disabled={(!reply.trim() && !attachment) || sending}
                  className="bg-primary text-primary-foreground px-3 py-2 rounded-md disabled:opacity-50"
                >
                  {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                </button>
                </div>
              </form>
            ) : (
              <form onSubmit={sendTemplate} className={`${sendError ? '' : 'border-t'} bg-background px-4 py-3 space-y-2`}>
                <p className="text-xs text-muted-foreground">
                  WhatsApp only allows approved templates more than 24 hours after the customer&apos;s last message.
                </p>
                <div className="flex gap-2">
                  <select
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value)}
                    className="flex-1 border rounded-md px-3 py-2 text-sm bg-background"
                  >
                    <option value="">
                      {numberTemplates.length ? 'Choose an approved template…' : 'No approved templates for this number'}
                    </option>
                    {numberTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.language}) · {t.category.toLowerCase()}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={!templateId || sending}
                    className="bg-primary text-primary-foreground px-3 py-2 rounded-md disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
