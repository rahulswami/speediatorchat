'use client';

import { useEffect, useState } from 'react';
import { Facebook, Loader2 } from 'lucide-react';
import {
  loadFacebookSdk,
  runEmbeddedSignup,
  SignupCancelled,
  type EmbeddedSignupConfig,
  type FbSdk,
} from './embedded-signup';

interface Props {
  accountId: string;
  appId: string;
  signupConfigId: string | null;
  onSaved: (configId: string | null) => void;
  onReconnected: () => void;
}

const field = 'w-full border rounded-md px-3 py-2 text-sm bg-background font-mono';

async function messageFrom(res: Response, fallback: string) {
  const data = await res.json().catch(() => ({}));
  if (typeof data.message === 'string') return data.message;
  const first = Object.values(data).flat().find((v) => typeof v === 'string');
  return (first as string | undefined) ?? fallback;
}

/**
 * Replaces the number's token with one from the business's own app, through that app's
 * Embedded Signup. Tokens from Embedded Signup carry access a plain system-user token may not.
 */
export function OwnAppReconnect({ accountId, appId, signupConfigId, onSaved, onReconnected }: Props) {
  const [configInput, setConfigInput] = useState('');
  const [editing, setEditing] = useState(!signupConfigId);
  const [config, setConfig] = useState<EmbeddedSignupConfig | null>(null);
  const [sdk, setSdk] = useState<FbSdk | null>(null);
  const [busy, setBusy] = useState<'save' | 'facebook' | 'finishing' | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  // Load Facebook before the click: browsers block popups that don't open within it.
  useEffect(() => {
    if (!signupConfigId) return;
    let cancelled = false;
    fetch(`/api/whatsapp/accounts/${accountId}/own-app-signup`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(async (c: EmbeddedSignupConfig | null) => {
        if (cancelled || !c?.enabled) return;
        setConfig(c);
        setSdk(await loadFacebookSdk(c));
      })
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [accountId, signupConfigId]);

  async function saveConfig(configId: string | null) {
    setBusy('save');
    setError('');
    try {
      const res = await fetch(`/api/whatsapp/accounts/${accountId}/webhook-app/signup-config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ configId }),
      });
      if (!res.ok) throw new Error(await messageFrom(res, 'Could not save the configuration ID'));
      onSaved(configId);
      setConfigInput('');
      setEditing(!configId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function reconnect() {
    if (!sdk || !config) return;
    setError('');
    setNote('');
    setBusy('facebook');
    try {
      const result = await runEmbeddedSignup(sdk, config);
      setBusy('finishing');
      const res = await fetch(`/api/whatsapp/accounts/${accountId}/own-app-signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: result.code, wabaId: result.wabaId, phoneNumberId: result.phoneNumberId }),
      });
      if (!res.ok) throw new Error(await messageFrom(res, 'Could not reconnect the number'));
      const account = (await res.json()) as { status?: string; lastSetupError?: string | null };
      setNote(
        account.status === 'CONNECTED'
          ? "Reconnected. This number now sends with the business's own app. Run Check connection to confirm."
          : `Token replaced, but setup stopped: ${account.lastSetupError ?? 'see the number above'}.`,
      );
      onReconnected();
    } catch (err) {
      if (!(err instanceof SignupCancelled)) setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="border-t pt-3 space-y-2">
      <p className="font-medium">Reconnect through this app</p>
      <p className="text-xs text-muted-foreground">
        Gets this number a new token from app <span className="font-mono">{appId}</span> using its WhatsApp Embedded
        Signup, and sends with it from then on. Before you start, in that app:
      </p>
      <ul className="text-xs text-muted-foreground list-disc pl-5 space-y-0.5">
        <li>Set the Embedded Signup configuration&apos;s token expiration to <strong>Never</strong>.</li>
        <li>
          Add <code>{typeof window !== 'undefined' ? window.location.hostname : 'this domain'}</code> to App settings → Basic
          → App domains, and to Facebook Login for Business → Settings → Allowed domains for the JavaScript SDK.
        </li>
      </ul>

      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveConfig(configInput.trim());
          }}
          className="flex gap-2"
        >
          <input
            required
            inputMode="numeric"
            pattern="\d+"
            value={configInput}
            onChange={(e) => setConfigInput(e.target.value)}
            placeholder="Embedded Signup configuration ID"
            aria-label="Embedded Signup configuration ID"
            className={field}
          />
          <button type="submit" disabled={busy === 'save'} className="text-xs bg-primary text-primary-foreground rounded-md px-3 py-1.5 shrink-0 disabled:opacity-60">
            Save
          </button>
          {signupConfigId && (
            <button type="button" onClick={() => setEditing(false)} className="text-xs border rounded-md px-3 py-1.5 shrink-0">Cancel</button>
          )}
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 border rounded-md bg-background px-3 py-2">
          <span className="text-xs">
            Configuration <span className="font-mono">{signupConfigId}</span>
          </span>
          <div className="flex gap-2">
            <button type="button" onClick={() => setEditing(true)} className="text-xs border rounded-md px-2 py-1">Change</button>
            <button type="button" onClick={() => saveConfig(null)} disabled={busy === 'save'} className="text-xs border rounded-md px-2 py-1 text-destructive">Remove</button>
          </div>
        </div>
      )}

      {signupConfigId && !editing && (
        <>
          <button
            type="button"
            onClick={reconnect}
            disabled={!sdk || busy !== null}
            className="flex items-center gap-2 text-xs bg-[#1877F2] text-white rounded-md px-3 py-2 disabled:opacity-60"
          >
            {busy === 'facebook' || busy === 'finishing' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Facebook className="w-4 h-4" />}
            {busy === 'facebook' ? 'Waiting for Facebook…' : busy === 'finishing' ? 'Replacing the token…' : 'Reconnect with Facebook as this app'}
          </button>
          <p className="text-xs text-muted-foreground">
            In the Facebook window, pick the same business, WhatsApp account and this same number. Its chats, templates and
            campaigns stay as they are.
          </p>
        </>
      )}
      {note && <p className="text-xs text-green-700">{note}</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
