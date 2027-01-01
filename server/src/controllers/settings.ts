import type { Core } from '@strapi/strapi';
import { PluginSettingsBodySchema, extractSettingsBody } from '../utils/validate';

const isValidationFailure = (err: unknown) => {
  const name = (err as { name?: string } | undefined)?.name;
  return name === 'ZodError' || name === 'ValidationError';
};

export default ({ strapi }: { strapi: Core.Strapi }) => ({
  async getSettings(ctx) {
    const settingService = strapi.plugin('drag-drop-content-types-strapi5').service('settings');

    try {
      ctx.body = await settingService.getSettings();
    } catch (err) {
      ctx.throw(500, err);
    }
  },

  async setSettings(ctx) {
    const settingService = strapi.plugin('drag-drop-content-types-strapi5').service('settings');

    try {
      const body = PluginSettingsBodySchema.parse(extractSettingsBody(ctx.request.body));
      await settingService.setSettings({ body });
      ctx.body = await settingService.getSettings();
    } catch (err) {
      if (isValidationFailure(err)) {
        return ctx.badRequest('Invalid settings');
      }
      ctx.throw(500, err);
    }
  },
});
