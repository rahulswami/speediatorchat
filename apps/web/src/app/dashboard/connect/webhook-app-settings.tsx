'use client';

import { useEffect, useState } from 'react';
import { Copy, Check, KeyRound } from 'lucide-react';
import { OwnAppReconnect } from './own-app-reconnect';

interface Props {
  accountId: string;
  onChanged: () => void;
}

interface Settings {
  appId: string | null;
  verifyToken: string;
  signupConfigId: string | null;
}

const field = 'w-full border rounded-md px-3 py-2 text-sm bg-background font-mono';

/** Where Meta should send webhooks: the API's public address, as the browser sees it. */
function callbackUrl() {
  const configured = process.env.NEXT_PUBLIC_API_URL;
  if (configured && !configured.includes('localhost')) return `${configured.replace(/\/$/, '')}/v1/webhooks/whatsapp`;
  const { protocol, hostname, host } = window.location;
  const apiHost = hostname.startsWith('app.') ? `api.${hostname.slice(4)}` : host;
  return `${protocol}//${apiHost}/v1/webhooks/whatsapp`;
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="text-xs text-muted-foreground mb-0.5">{label}</p>
      <div className="flex gap-1">
        <input readOnly value={value} className={`${field} text-xs`} onFocus={(e) => e.target.select()} />
        <button
          type="button"
          aria-label={`Copy ${label}`}
          onClick={() => navigator.clipboard.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
          className="border rounded-md px-2"
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
      </div>
    </div>
  );
}

/**
 * For a number owned by another business: that business's own Meta app sends its webhooks.
 * Speediator accepts a webhook signed by this app only for the numbers it is saved on.
 */
export function WebhookAppSettings({ accountId, onChanged }: Props) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [editing, setEditing] = useState(false);
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    fetch(`/api/whatsapp/accounts/${accountId}/webhook-app`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((s: Settings | null) => {
        setSettings(s);
        if (s && !s.appId) setEditing(true);
      });
  }, [accountId]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNote('');
    try {
      const res = await fetch(`/api/whatsapp/accounts/${accountId}/webhook-app`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appId: appId.trim(), appSecret: appSecret.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = typeof data.message === 'string' ? data.message : Object.values(data).flat().find((v) => typeof v === 'string');
        throw new Error((msg as string) ?? 'Could not save the app');
      }
      setSettings((s) => (s ? { ...s, appId: data.appId, signupConfigId: data.appId === s.appId ? s.signupConfigId : null } : s));
      setNote(`Saved. Meta confirmed the app${data.appName ? ` "${data.appName}"` : ''}.`);
      setAppId('');
      setAppSecret('');
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm("Stop accepting webhooks from this business's app for this number?")) return;
    setError('');
    const res = await fetch(`/api/whatsapp/accounts/${accountId}/webhook-app`, { method: 'DELETE' });
    if (!res.ok) return setError('Could not remove the app');
    setSettings((s) => (s ? { ...s, appId: null, signupConfigId: null } : s));
    setEditing(true);
    setNote('');
    onChanged();
  }

  if (!settings) return <p className="text-xs text-muted-foreground mt-3">Loading…</p>;

  return (
    <div className="mt-3 rounded-md border bg-muted/20 p-4 space-y-3 text-sm">
      <div className="flex items-start gap-2">
        <KeyRound className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" />
        <div>
          <p className="font-medium">Business&apos;s own Meta app</p>
          <p className="text-xs text-muted-foreground">
            For a number whose WhatsApp account belongs to another business. Meta only sends customer
            messages to apps owned by that business, so its app sends them here.
          </p>
        </div>
      </div>

      <ol className="text-xs space-y-1 list-decimal pl-5 text-muted-foreground">
        <li>In the business&apos;s app: WhatsApp → Configuration → Webhook → Edit, and paste these two values:</li>
      </ol>
      <div className="grid sm:grid-cols-2 gap-2">
        <CopyField label="Callback URL" value={callbackUrl()} />
        <CopyField label="Verify token (this number only)" value={settings.verifyToken} />
      </div>
      <ol start={2} className="text-xs space-y-1 list-decimal pl-5 text-muted-foreground">
        <li>Under Webhook fields → Manage, subscribe to <code>messages</code>.</li>
        <li>Subscribe the app to the WhatsApp account (subscribed_apps), using a token from that app.</li>
        <li>Enter the app&apos;s ID and secret below (App settings → Basic).</li>
      </ol>

      {settings.appId && !editing ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border rounded-md bg-background px-3 py-2">
          <span className="text-xs">
            Using app <span className="font-mono">{settings.appId}</span> · secret saved (encrypted)
          </span>
          <div className="flex gap-2">
            <button type="button" onClick={() => setEditing(true)} className="text-xs border rounded-md px-2 py-1">Replace</button>
            <button type="button" onClick={remove} className="text-xs border rounded-md px-2 py-1 text-destructive">Remove</button>
          </div>
        </div>
      ) : (
        <form onSubmit={save} className="space-y-2">
          <div className="grid sm:grid-cols-2 gap-2">
            <input required inputMode="numeric" value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="App ID" className={field} aria-label="App ID" />
            <input required type="password" autoComplete="off" value={appSecret} onChange={(e) => setAppSecret(e.target.value)} placeholder="App secret" className={field} aria-label="App secret" />
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={saving} className="text-xs bg-primary text-primary-foreground rounded-md px-3 py-1.5 disabled:opacity-60">
              {saving ? 'Checking with Meta…' : 'Save app'}
            </button>
            {settings.appId && (
              <button type="button" onClick={() => setEditing(false)} className="text-xs border rounded-md px-3 py-1.5">Cancel</button>
            )}
          </div>
        </form>
      )}
      {note && <p className="text-xs text-green-700">{note}</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}

      {settings.appId && !editing && (
        <OwnAppReconnect
          accountId={accountId}
          appId={settings.appId}
          signupConfigId={settings.signupConfigId}
          onSaved={(signupConfigId) => setSettings((s) => (s ? { ...s, signupConfigId } : s))}
          onReconnected={onChanged}
        />
      )}
    </div>
  );
}
