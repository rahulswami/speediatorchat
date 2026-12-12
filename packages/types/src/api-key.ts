import { z } from 'zod';

/** What an API key may do. `read` covers reports, chats, contacts, campaigns and templates. */
export const API_KEY_SCOPES = ['read', 'messages', 'contacts', 'templates', 'campaigns'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const CreateApiKeySchema = z.object({
  name: z.string().trim().min(1).max(100),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1).transform((s) => [...new Set(s)]),
  expiresAt: z
    .string()
    .datetime({ offset: true })
    .refine((v) => new Date(v).getTime() > Date.now(), 'Expiry must be in the future')
    .optional(),
});
export type CreateApiKeyInput = z.infer<typeof CreateApiKeySchema>;
