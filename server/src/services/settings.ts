import type { Core } from '@strapi/strapi';
import { PluginSettingsResponse } from '../../../typings';
import { PluginSettingsBodySchema } from '../utils/validate';

const getPluginStore = () => {
  return strapi.store({
    environment: '',
    type: 'plugin',
    name: 'drag-drop-content-types-strapi5',
  });
};

const defaultConfig = (): PluginSettingsResponse => ({
  body: {
    rank: 'rank',
    title: '',
    subtitle: '',
    triggerWebhooks: false,
  },
});

const normalizeStoredSettings = (config: unknown): PluginSettingsResponse => {
  const fallback = defaultConfig();
  if (!config || typeof config !== 'object') {
    return fallback;
  }

  const record = config as Record<string, unknown>;
  const candidate =
    record.body && typeof record.body === 'object' && !Array.isArray(record.body)
      ? record.body
      : record;
  const parsed = PluginSettingsBodySchema.safeParse({
    ...fallback.body,
    ...(candidate as Record<string, unknown>),
  });

  if (!parsed.success) {
    return fallback;
  }

  return {
    body: {
      rank: parsed.data.rank,
      title: parsed.data.title ?? '',
      subtitle: parsed.data.subtitle ?? '',
      triggerWebhooks: parsed.data.triggerWebhooks ?? false,
    },
  };
};

const createDefaultConfig = async () => {
  const pluginStore = getPluginStore();
  const value = defaultConfig();
  await pluginStore.set({ key: 'settings', value });
  return pluginStore.get({ key: 'settings' });
};

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async getSettings() {
    const pluginStore = getPluginStore();
    let config = await pluginStore.get({ key: 'settings' });
    if (!config) {
      config = await createDefaultConfig();
    }
    return normalizeStoredSettings(config);
  },

  async setSettings(settings) {
    const pluginStore = getPluginStore();
    const value = normalizeStoredSettings(settings);
    await pluginStore.set({ key: 'settings', value });
    return pluginStore.get({ key: 'settings' });
  },
});
