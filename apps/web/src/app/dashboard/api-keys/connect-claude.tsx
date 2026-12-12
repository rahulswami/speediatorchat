'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';

const MCP_URL = `${process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'}/v1/mcp`;
const HEADER = 'Authorization: Bearer YOUR_KEY';

function CopyLine({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-2">
      <code className="flex-1 break-all rounded border bg-muted/40 px-3 py-2 text-xs">{text}</code>
      <Button
        size="sm"
        variant="outline"
        aria-label={`Copy ${label}`}
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? <Check className="h-3 w-3 text-green-600" /> : <Copy className="h-3 w-3" />}
      </Button>
    </div>
  );
}

export function ConnectClaude() {
  return (
    <section className="mt-8 space-y-4 border-t pt-6 text-sm">
      <div>
        <h2 className="text-base font-semibold">Connect Claude</h2>
        <p className="mt-1 text-muted-foreground">
          Ask Claude to read chats, reply, upload opted-in contacts, create templates, run campaigns and report on
          results. First create a key above, then put it in place of YOUR_KEY.
        </p>
      </div>
      <div className="space-y-2">
        <h3 className="font-medium">Claude app or claude.ai</h3>
        <p className="text-muted-foreground">
          Add a custom connector in Claude’s connector settings with this address, and add the request header below it.
        </p>
        <CopyLine text={MCP_URL} label="connector address" />
        <CopyLine text={HEADER} label="request header" />
      </div>
      <div className="space-y-2">
        <h3 className="font-medium">Claude Code</h3>
        <p className="text-muted-foreground">Run this in a terminal.</p>
        <CopyLine text={`claude mcp add --transport http speediator ${MCP_URL} --header "${HEADER}"`} label="Claude Code command" />
      </div>
      <p className="text-xs text-muted-foreground">
        Anyone with the key can use it, so treat it like a password. Opt-in, opt-out and 24-hour rules apply to Claude
        as they do here. Revoke the key to disconnect Claude.
      </p>
    </section>
  );
}
