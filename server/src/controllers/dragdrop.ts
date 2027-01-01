import type { Core } from '@strapi/strapi';
import { PluginSettingsResponse } from '../../../typings';
import {
  getBatchUpdatePermission,
  sanitizeEntries,
  sanitizeSortIndexQuery,
} from '../utils/sanitize';
import {
  BatchUpdateRequestSchema,
  SortIndexRequestSchema,
  getSortableContentType,
} from '../utils/validate';

const isValidationFailure = (err: unknown) => {
  const name = (err as { name?: string } | undefined)?.name;
  return name === 'ZodError' || name === 'ValidationError';
};

const controller = ({ strapi }: { strapi: Core.Strapi }) => ({
  async welcome(ctx) {
    const dragdropService = strapi.plugin('drag-drop-content-types-strapi5').service('dragdrop');

    try {
      ctx.body = await dragdropService.getWelcomeMessage();
    } catch (err) {
      ctx.throw(500, err);
    }
  },

  async sortIndex(ctx) {
    const settingService = strapi.plugin('drag-drop-content-types-strapi5').service('settings');
    const dragdropService = strapi.plugin('drag-drop-content-types-strapi5').service('dragdrop');

    try {
      const config: PluginSettingsResponse = await settingService.getSettings();
      const rankFieldName = config?.body?.rank;
      const payload = SortIndexRequestSchema.parse(ctx.request.body);
      const contentType = getSortableContentType(
        strapi.contentTypes as any,
        payload.contentType,
        rankFieldName
      );

      if (!contentType) {
        return ctx.badRequest('Invalid request');
      }

      const sanitized = await sanitizeSortIndexQuery(
        strapi,
        ctx.state.userAbility,
        payload.contentType,
        payload.filters
      );

      if (!sanitized) {
        return ctx.forbidden();
      }

      const entries = await dragdropService.sortIndex(
        payload.contentType,
        payload.start,
        payload.limit,
        payload.locale,
        rankFieldName,
        sanitized.filters,
        sanitized.populate
      );

      ctx.body = await sanitizeEntries(
        strapi,
        ctx.state.userAbility,
        payload.contentType,
        entries,
        'read',
        sanitized.checker
      );
    } catch (err) {
      if (isValidationFailure(err)) {
        return ctx.badRequest('Invalid request');
      }
      ctx.throw(500, err);
    }
  },

  async batchUpdate(ctx) {
    const settingService = strapi.plugin('drag-drop-content-types-strapi5').service('settings');
    const dragdropService = strapi.plugin('drag-drop-content-types-strapi5').service('dragdrop');

    try {
      const config: PluginSettingsResponse = await settingService.getSettings();
      const rankFieldName = config?.body?.rank;
      const payload = BatchUpdateRequestSchema.parse(ctx.request.body);
      const contentType = getSortableContentType(
        strapi.contentTypes as any,
        payload.contentType,
        rankFieldName
      );

      if (!contentType) {
        return ctx.badRequest('Invalid request');
      }

      const permission = await getBatchUpdatePermission(
        strapi,
        ctx.state.userAbility,
        payload.contentType,
        rankFieldName
      );

      if (!permission) {
        return ctx.forbidden();
      }

      ctx.body = await dragdropService.batchUpdate(
        config,
        payload.updates,
        payload.contentType,
        permission.filters
      );
    } catch (err) {
      if (isValidationFailure(err)) {
        return ctx.badRequest('Invalid request');
      }
      ctx.throw(500, err);
    }
  },
});

export default controller;
