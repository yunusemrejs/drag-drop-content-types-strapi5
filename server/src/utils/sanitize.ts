import type { Core } from '@strapi/strapi';
import { CONTENT_MANAGER_ACTIONS, type ContentManagerAction } from './validate';

type PermissionChecker = {
  sanitizeOutput: (
    data: Record<string, unknown>,
    options?: { action?: string }
  ) => Promise<unknown> | unknown;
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

export async function sanitizeEntries(
  strapi: Core.Strapi,
  userAbility: unknown,
  model: string,
  entries: unknown,
  action: ContentManagerAction = 'read'
): Promise<unknown[]> {
  if (!Array.isArray(entries)) {
    return [];
  }

  const checker = createPermissionChecker(strapi, userAbility, model);
  const sanitized: unknown[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }

    if (checker) {
      sanitized.push(
        await checker.sanitizeOutput(entry as Record<string, unknown>, {
          action: CONTENT_MANAGER_ACTIONS[action],
        })
      );
      continue;
    }

    const contentType = strapi.contentType(model as any);
    sanitized.push(await strapi.contentAPI.sanitize.output(entry, contentType));
  }

  return sanitized;
}
