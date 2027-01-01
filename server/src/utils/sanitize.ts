import type { Core } from '@strapi/strapi';
import { parseFilters } from './parseFilters';
import { CONTENT_MANAGER_ACTIONS, type ContentManagerAction } from './validate';

export type SanitizedQueryFn = ((
  query: Record<string, unknown>
) => Promise<Record<string, unknown>>) & {
  read?: (query: Record<string, unknown>) => Promise<Record<string, unknown>>;
  update?: (query: Record<string, unknown>) => Promise<Record<string, unknown>>;
};

export type PermissionCheckFn = ((action: string, entity?: unknown, field?: string) => boolean) & {
  read?: (entity?: unknown, field?: string) => boolean;
  update?: (entity?: unknown, field?: string) => boolean;
};

export type PermissionChecker = {
  can?: PermissionCheckFn;
  cannot?: PermissionCheckFn;
  sanitizeOutput: (
    data: Record<string, unknown>,
    options?: { action?: string }
  ) => Promise<unknown> | unknown;
  sanitizedQuery?: SanitizedQueryFn;
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const extractNonEmptyFilters = (value: unknown): Record<string, unknown> | undefined => {
  if (!isPlainRecord(value)) {
    return undefined;
  }
  return Object.keys(value).length > 0 ? value : undefined;
};

export function createPermissionChecker(
  strapi: Core.Strapi,
  userAbility: unknown,
  model: string
): PermissionChecker | null {
  try {
    const service = strapi.plugin('content-manager')?.service('permission-checker') as
      | { create: (args: { userAbility: unknown; model: string }) => PermissionChecker }
      | undefined;
    if (!service?.create || !userAbility) {
      return null;
    }
    return service.create({ userAbility, model });
  } catch {
    return null;
  }
}

export async function sanitizeSortIndexQuery(
  strapi: Core.Strapi,
  userAbility: unknown,
  model: string,
  rawFilters?: unknown
): Promise<{
  checker: PermissionChecker;
  filters?: Record<string, unknown>;
  populate?: unknown;
} | null> {
  const checker = createPermissionChecker(strapi, userAbility, model);
  if (!checker || typeof checker.sanitizedQuery?.read !== 'function') {
    return null;
  }

  if (typeof checker.cannot?.read === 'function' && checker.cannot.read()) {
    return null;
  }

  const parsedFilters = parseFilters(rawFilters);
  const queryInput: Record<string, unknown> = { populate: '*' };
  if (parsedFilters) {
    queryInput.filters = parsedFilters;
  }

  const safeQuery = await checker.sanitizedQuery.read(queryInput);
  if (!isPlainRecord(safeQuery)) {
    return null;
  }

  return {
    checker,
    filters: extractNonEmptyFilters(safeQuery.filters),
    populate: safeQuery.populate,
  };
}

export async function getBatchUpdatePermission(
  strapi: Core.Strapi,
  userAbility: unknown,
  model: string,
  rankFieldName: string
): Promise<{
  checker: PermissionChecker;
  filters?: Record<string, unknown>;
} | null> {
  const checker = createPermissionChecker(strapi, userAbility, model);
  if (!checker || typeof checker.sanitizedQuery?.update !== 'function') {
    return null;
  }

  if (typeof checker.cannot?.update === 'function') {
    if (checker.cannot.update() || checker.cannot.update(undefined, rankFieldName)) {
      return null;
    }
  }

  const safeQuery = await checker.sanitizedQuery.update({});
  if (!isPlainRecord(safeQuery)) {
    return null;
  }

  return {
    checker,
    filters: extractNonEmptyFilters(safeQuery.filters),
  };
}

export async function sanitizeEntries(
  strapi: Core.Strapi,
  userAbility: unknown,
  model: string,
  entries: unknown,
  action: ContentManagerAction = 'read',
  existingChecker?: PermissionChecker | null
): Promise<unknown[]> {
  if (!Array.isArray(entries)) {
    return [];
  }

  const checker = existingChecker ?? createPermissionChecker(strapi, userAbility, model);
  if (!checker || typeof checker.sanitizeOutput !== 'function') {
    throw new Error('Permission checker unavailable');
  }

  const sanitized: unknown[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }

    sanitized.push(
      await checker.sanitizeOutput(entry as Record<string, unknown>, {
        action: CONTENT_MANAGER_ACTIONS[action],
      })
    );
  }

  return sanitized;
}
