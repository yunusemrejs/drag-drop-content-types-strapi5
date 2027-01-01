import type { Core } from '@strapi/strapi';
import type * as StrapiTypes from '@strapi/types/dist';
import { PluginSettingsResponse, RankUpdate } from '../../../typings';

const dragdrop = ({ strapi }: { strapi: Core.Strapi }) => ({
  getWelcomeMessage() {
    return {
      body: 'Welcome to Strapi 🚀',
    };
  },

  async sortIndex(
    contentType: StrapiTypes.UID.CollectionType,
    start: number,
    limit: number,
    locale: string | undefined,
    rankFieldName: string,
    filters?: Record<string, unknown>,
    populate?: unknown
  ) {
    const indexData: {
      sort: {};
      populate?: any;
      start: number;
      limit: number;
      locale?: string;
      filters?: Record<string, unknown>;
    } = {
      sort: {},
      start,
      limit,
    };
    (indexData.sort as Record<string, string>)[rankFieldName] = 'asc';

    if (populate !== undefined) {
      indexData.populate = populate;
    }

    const normalizedLocale = typeof locale === 'string' ? locale.trim() : '';
    if (normalizedLocale && normalizedLocale !== 'null' && normalizedLocale !== 'undefined') {
      indexData.locale = normalizedLocale;
    }

    if (
      filters &&
      typeof filters === 'object' &&
      !Array.isArray(filters) &&
      Object.keys(filters).length > 0
    ) {
      indexData.filters = filters;
    }

    return await strapi.documents(contentType).findMany(indexData);
  },

  async batchUpdate(
    config: PluginSettingsResponse,
    updates: RankUpdate[],
    contentType: StrapiTypes.UID.CollectionType,
    permissionFilters?: Record<string, unknown>
  ) {
    const shouldTriggerWebhooks = config.body.triggerWebhooks;
    const sortFieldName = config.body.rank;
    const results = [];
    const hasPermissionFilters =
      Boolean(permissionFilters) &&
      typeof permissionFilters === 'object' &&
      !Array.isArray(permissionFilters) &&
      Object.keys(permissionFilters as Record<string, unknown>).length > 0;
    const buildWhere = (id: number) =>
      hasPermissionFilters ? { $and: [{ id }, permissionFilters] } : { id };

    strapi['apiUpdate'] = true;

    try {
      for (const update of updates) {
        const allLocalizations = await strapi.db.query(contentType).findOne({
          where: buildWhere(update.id),
          populate: ['localizations'],
        });

        if (!allLocalizations) {
          continue;
        }

        const { localizations, ...origin } = allLocalizations;
        const localizedEntries = Array.isArray(localizations) ? localizations : [];

        for (const entry of [origin, ...localizedEntries]) {
          if (!entry?.id) {
            continue;
          }

          const wasPublished = entry.publishedAt !== null;

          const updatedEntry = await strapi.db.query(contentType).update({
            where: buildWhere(entry.id),
            data: {
              [sortFieldName]: update.rank,
              publishedAt: wasPublished ? new Date() : entry.publishedAt,
            },
          });

          if (updatedEntry?.id) {
            results.push(updatedEntry);
          }
        }

        if (shouldTriggerWebhooks) {
          const info: Record<string, unknown> = {
            model: contentType.split('.').at(-1),
            entry: {
              id: origin.id,
              documentId: origin.documentId,
              [sortFieldName]: update.rank,
            },
          };

          await strapi.get('webhookRunner').executeListener({
            event: 'entry.update',
            info,
          });
        }
      }
    } finally {
      strapi['apiUpdate'] = undefined;
    }

    return results.map((entry) => ({
      id: entry.id,
      rank: entry[sortFieldName],
    }));
  },
});

export default dragdrop;
