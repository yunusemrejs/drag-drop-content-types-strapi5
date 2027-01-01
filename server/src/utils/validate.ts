import { z } from 'zod';

export const PLUGIN_ID = 'drag-drop-content-types-strapi5';

export const API_CONTENT_TYPE_UID = /^api::[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const LOCALE_CODE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export const MAX_START = 1_000_000;
export const MAX_LIMIT = 10_000;
export const MAX_UPDATES = 10_000;
export const MAX_UID_LENGTH = 128;
export const MAX_FIELD_LENGTH = 64;

const RANK_FIELD_TYPES = new Set(['integer', 'biginteger']);

export const CONTENT_MANAGER_ACTIONS = {
  read: 'plugin::content-manager.explorer.read',
  update: 'plugin::content-manager.explorer.update',
} as const;

export type ContentManagerAction = keyof typeof CONTENT_MANAGER_ACTIONS;

export function isApiContentTypeUid(uid: unknown): uid is string {
  return typeof uid === 'string' && uid.length <= MAX_UID_LENGTH && API_CONTENT_TYPE_UID.test(uid);
}

export function isSafeFieldName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= MAX_FIELD_LENGTH && FIELD_NAME.test(name);
}

const integerFromUnknown = (value: unknown) => {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    return Number(value.trim());
  }
  return value;
};

export const SortIndexRequestSchema = z.object({
  contentType: z.string().min(1).max(MAX_UID_LENGTH),
  start: z.preprocess(integerFromUnknown, z.number().int().min(0).max(MAX_START)),
  limit: z.preprocess(integerFromUnknown, z.number().int().min(1).max(MAX_LIMIT)),
  locale: z
    .union([z.string(), z.null(), z.undefined()])
    .optional()
    .transform((value) => {
      if (typeof value !== 'string') {
        return undefined;
      }
      const trimmed = value.trim();
      if (!trimmed || trimmed === 'null' || trimmed === 'undefined') {
        return undefined;
      }
      return trimmed;
    })
    .refine((value) => value === undefined || LOCALE_CODE.test(value), {
      message: 'Invalid locale',
    }),
  filters: z.unknown().optional(),
  rankFieldName: z.unknown().optional(),
});

export const RankUpdateSchema = z.object({
  id: z.preprocess(integerFromUnknown, z.number().int().positive()),
  rank: z.preprocess(integerFromUnknown, z.number().int()),
});

export const BatchUpdateRequestSchema = z.object({
  contentType: z.string().min(1).max(MAX_UID_LENGTH),
  updates: z.array(RankUpdateSchema).max(MAX_UPDATES),
});

export const PluginSettingsBodySchema = z.object({
  rank: z
    .string()
    .trim()
    .min(1)
    .max(MAX_FIELD_LENGTH)
    .refine((value) => FIELD_NAME.test(value), { message: 'Invalid rank field name' }),
  title: z.string().max(MAX_FIELD_LENGTH).optional().default(''),
  subtitle: z.string().max(MAX_FIELD_LENGTH).optional().default(''),
  triggerWebhooks: z.boolean().optional().default(false),
});

export type SortIndexRequest = z.infer<typeof SortIndexRequestSchema>;
export type BatchUpdateRequest = z.infer<typeof BatchUpdateRequestSchema>;
export type PluginSettingsBodyInput = z.infer<typeof PluginSettingsBodySchema>;

export function extractSettingsBody(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return payload;
  }

  const record = payload as Record<string, unknown>;
  if (record.body && typeof record.body === 'object' && !Array.isArray(record.body)) {
    return record.body;
  }

  return record;
}

type ContentTypeLike = {
  uid?: string;
  kind?: string;
  attributes?: Record<string, { type?: string } | undefined>;
};

export function getSortableContentType(
  contentTypes: Record<string, ContentTypeLike | undefined>,
  uid: string,
  rankFieldName: string
): ContentTypeLike | null {
  if (!isApiContentTypeUid(uid) || !isSafeFieldName(rankFieldName)) {
    return null;
  }

  const contentType = contentTypes[uid];
  if (!contentType || contentType.kind !== 'collectionType') {
    return null;
  }

  const attribute = contentType.attributes?.[rankFieldName];
  if (!attribute || !RANK_FIELD_TYPES.has(attribute.type ?? '')) {
    return null;
  }

  return contentType;
}
