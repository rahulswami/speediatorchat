'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Plus, Trash2, Copy, Check } from 'lucide-react';
import { API_KEY_SCOPES, type ApiKeyScope } from '@speediator/types';
import { ConnectClaude } from './connect-claude';

const SCOPE_LABELS: Record<ApiKeyScope, { label: string; hint: string }> = {
  read: { label: 'Read', hint: 'Reports, chats, contacts, templates and campaigns' },
  messages: { label: 'Send messages', hint: 'Reply to chats and send templates to one contact' },
  contacts: { label: 'Contacts', hint: 'Upload contacts and record opt-in or opt-out' },
  templates: { label: 'Templates', hint: 'Submit templates to Meta and refresh their status' },
  campaigns: { label: 'Campaigns', hint: 'Create, schedule, send and pause campaigns' },
};

type ApiKey = {
  id: string;
  name: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
};

export default function ApiKeysPage() {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<{ name: string; scopes: ApiKeyScope[] }>({ name: '', scopes: ['read'] });
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function load() {
    const data = await fetch('/api/api-keys').then((r) => r.json());
    setKeys(Array.isArray(data) ? data : []);
  }

  useEffect(() => {
    load().finally(() => setLoading(false));
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError('');
    const res = await fetch('/api/api-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: form.name, scopes: form.scopes }),
    });
    const data = await res.json().catch(() => ({}));
    if (data.key) {
      setNewKey(data.key);
      await load();
      setShowForm(false);
      setForm({ name: '', scopes: ['read'] });
    } else {
      setError(
        res.status === 403
          ? 'Only an owner or admin can create API keys.'
          : typeof data.message === 'string' ? data.message : 'Could not create the key.',
      );
    }
    setCreating(false);
  }

  async function revoke(id: string) {
    if (!confirm('Revoke this API key? This cannot be undone.')) return;
    await fetch(`/api/api-keys/${id}`, { method: 'DELETE' });
    await load();
  }

  async function copyKey() {
    if (!newKey) return;
    await navigator.clipboard.writeText(newKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="p-6 max-w-2xl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold">API Keys</h1>
          <p className="text-sm text-muted-foreground mt-1">Let Claude or your own software use this account</p>
        </div>
        <Button size="sm" className="gap-2" onClick={() => setShowForm(true)}>
          <Plus className="w-4 h-4" /> Create key
        </Button>
      </div>

      {newKey && (
        <div className="border border-green-200 bg-green-50 rounded-lg p-4 mb-6">
          <p className="text-sm font-medium text-green-800 mb-2">Your new API key — save it now, it won&apos;t be shown again</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 break-all bg-white border rounded px-3 py-2 text-sm font-mono text-green-900">{newKey}</code>
            <Button size="sm" variant="outline" className="gap-1" onClick={copyKey}>
              {copied ? <Check className="w-3 h-3 text-green-600" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <Button size="sm" variant="ghost" className="mt-2 text-xs" onClick={() => setNewKey(null)}>
            Dismiss
          </Button>
        </div>
      )}

      {showForm && (
        <form onSubmit={create} className="border rounded-lg p-4 mb-6 space-y-3">
          <div className="space-y-1">
            <Label htmlFor="keyname">Key name</Label>
            <Input
              id="keyname"
              placeholder="e.g. Production integration"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">What it may do</legend>
            {API_KEY_SCOPES.map((scope) => (
              <label key={scope} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={form.scopes.includes(scope)}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      scopes: e.target.checked ? [...form.scopes, scope] : form.scopes.filter((s) => s !== scope),
                    })
                  }
                />
                <span>
                  {SCOPE_LABELS[scope].label}
                  <span className="block text-xs text-muted-foreground">{SCOPE_LABELS[scope].hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={creating || form.scopes.length === 0}>
              {creating ? 'Creating…' : 'Create'}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setShowForm(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="text-sm text-muted-foreground">Loading…</div>
      ) : keys.length === 0 ? (
        <p className="text-sm text-muted-foreground">No API keys yet.</p>
      ) : (
        <div className="border rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Name</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Can do</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Last used</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {keys.map((k) => (
                <tr key={k.id} className="hover:bg-muted/30">
                  <td className="px-4 py-3 font-medium">{k.name}</td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {k.scopes.map((s) => SCOPE_LABELS[s as ApiKeyScope]?.label ?? s).join(', ')}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleDateString() : 'Never'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive h-7 w-7 p-0"
                      onClick={() => revoke(k.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConnectClaude />
    </div>
  );
}
