import type { Core } from '@strapi/strapi';

const bootstrap = async ({ strapi }: { strapi: Core.Strapi }) => {
  await strapi.service('admin::permission').actionProvider.registerMany([
    {
      section: 'plugins',
      displayName: 'Access the plugin',
      uid: 'read',
      pluginName: 'drag-drop-content-types-strapi5',
    },
  ]);
};

export default bootstrap;
