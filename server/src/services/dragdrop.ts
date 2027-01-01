import type { Core } from '@strapi/strapi';
import type * as StrapiTypes from '@strapi/types/dist';
import { PluginSettingsResponse, RankUpdate } from '../../../typings';
import { parseFilters } from '../utils/parseFilters';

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
    filters?: unknown
  ) {
    const indexData: {
      sort: {};
      populate: '*';
      start: number;
      limit: number;
      locale?: string;
      filters?: Record<string, unknown>;
    } = {
      sort: {},
      populate: '*',
      start,
      limit,
    };
    (indexData.sort as Record<string, string>)[rankFieldName] = 'asc';

    const normalizedLocale = typeof locale === 'string' ? locale.trim() : '';
    if (normalizedLocale && normalizedLocale !== 'null' && normalizedLocale !== 'undefined') {
      indexData.locale = normalizedLocale;
    }

    const parsedFilters = parseFilters(filters);
    if (parsedFilters) {
      indexData.filters = parsedFilters;
    }

    return await strapi.documents(contentType).findMany(indexData);
  },

  async batchUpdate(
    config: PluginSettingsResponse,
    updates: RankUpdate[],
    contentType: StrapiTypes.UID.CollectionType
  ) {
    const shouldTriggerWebhooks = config.body.triggerWebhooks;
    const sortFieldName = config.body.rank;
    const results = [];

    strapi['apiUpdate'] = true;

    try {
      for (const update of updates) {
        const allLocalizations = await strapi.db.query(contentType).findOne({
          where: { id: update.id },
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
            where: { id: entry.id },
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
