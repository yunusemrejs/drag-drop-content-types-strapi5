const adminRouteConfig = {
  policies: ['admin::isAuthenticatedAdmin'],
};

export default {
  type: 'admin',
  routes: [
    {
      method: 'GET',
      path: '/welcome',
      handler: 'dragdrop.welcome',
      config: adminRouteConfig,
    },
    {
      method: 'POST',
      path: '/sort-index',
      handler: 'dragdrop.sortIndex',
      config: {
        policies: [
          'admin::isAuthenticatedAdmin',
          {
            name: 'plugin::drag-drop-content-types-strapi5.has-content-manager-permission',
            config: { action: 'read' },
          },
        ],
      },
    },
    {
      method: 'PUT',
      path: '/batch-update',
      handler: 'dragdrop.batchUpdate',
      config: {
        policies: [
          'admin::isAuthenticatedAdmin',
          {
            name: 'plugin::drag-drop-content-types-strapi5.has-content-manager-permission',
            config: { action: 'update' },
          },
        ],
      },
    },
  ],
};
