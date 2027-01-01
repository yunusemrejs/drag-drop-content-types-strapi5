import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AbilityBuilder, createMongoAbility, subject } from '@casl/ability';
import { permittedFieldsOf, rulesToQuery } from '@casl/ability/extra';
import * as utils from '@strapi/utils';
import dragdropControllerFactory from '../src/controllers/dragdrop';
import dragdropServiceFactory from '../src/services/dragdrop';
import { CONTENT_MANAGER_ACTIONS } from '../src/utils/validate';

const ADMIN_USER_ALLOWED_FIELDS = ['id', 'firstname', 'lastname', 'username'];

const MODELS: Record<string, any> = {
  'api::item.item': {
    uid: 'api::item.item',
    kind: 'collectionType',
    attributes: {
      title: { type: 'string' },
      rank: { type: 'integer' },
      secretNote: { type: 'string' },
      category: {
        type: 'relation',
        relation: 'manyToOne',
        target: 'api::category.category',
      },
      secretRel: {
        type: 'relation',
        relation: 'manyToOne',
        target: 'api::secret.secret',
      },
      createdBy: {
        type: 'relation',
        relation: 'oneToOne',
        target: 'admin::user',
        private: true,
      },
      updatedBy: {
        type: 'relation',
        relation: 'oneToOne',
        target: 'admin::user',
        private: true,
      },
    },
  },
  'api::category.category': {
    uid: 'api::category.category',
    kind: 'collectionType',
    attributes: {
      name: { type: 'string' },
      createdBy: {
        type: 'relation',
        relation: 'oneToOne',
        target: 'admin::user',
        private: true,
      },
    },
  },
  'api::secret.secret': {
    uid: 'api::secret.secret',
    kind: 'collectionType',
    attributes: {
      code: { type: 'string' },
    },
  },
  'admin::user': {
    uid: 'admin::user',
    kind: 'collectionType',
    attributes: {
      id: { type: 'integer' },
      firstname: { type: 'string' },
      lastname: { type: 'string' },
      username: { type: 'string' },
      email: { type: 'email' },
      password: { type: 'password' },
      resetPasswordToken: { type: 'string' },
      registrationToken: { type: 'string' },
      roles: {
        type: 'relation',
        relation: 'manyToMany',
        target: 'admin::role',
      },
    },
  },
  'admin::role': {
    uid: 'admin::role',
    kind: 'collectionType',
    attributes: {
      name: { type: 'string' },
      code: { type: 'string' },
    },
  },
};

const getModel = (uid: string) => MODELS[uid];

function unwrapCaslQuery(obj: unknown): unknown {
  if (!obj || typeof obj !== 'object') {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map((item) => unwrapCaslQuery(item));
  }
  const acc: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    const parts = key.split('.');
    let cursor: Record<string, unknown> = acc;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!cursor[part] || typeof cursor[part] !== 'object') {
        cursor[part] = {};
      }
      cursor = cursor[part] as Record<string, unknown>;
    }
    cursor[parts[parts.length - 1]] = unwrapCaslQuery(value);
  }
  return acc;
}

/**
 * Mirrors Strapi 5's @strapi/content-manager permission-checker using the real
 * @strapi/utils traverse/sanitize visitors and @casl/ability rules evaluation.
 */
function createStrapiPermissionChecker({
  userAbility,
  model,
}: {
  userAbility: any;
  model: string;
}) {
  const schema = getModel(model);
  const traverseCtx = { schema, getModel };
  const { removeDisallowedFields, removePassword, expandWildcardPopulate } =
    utils.sanitize.visitors;

  const omitDisallowedAdminUserFields = (
    { key, attribute, schema: currentSchema }: any,
    { remove }: { remove: (k: string) => void }
  ) => {
    if (
      currentSchema.uid === 'admin::user' &&
      attribute &&
      !ADMIN_USER_ALLOWED_FIELDS.includes(key)
    ) {
      remove(key);
    }
  };

  const pickAllowedAdminUserFields = (
    { attribute, key, value }: any,
    { set }: { set: (k: string, v: unknown) => void }
  ) => {
    if (
      !attribute ||
      attribute.type !== 'relation' ||
      attribute.target !== 'admin::user' ||
      !value
    ) {
      return;
    }
    const pick = (u: Record<string, unknown>) =>
      Object.fromEntries(ADMIN_USER_ALLOWED_FIELDS.filter((f) => f in u).map((f) => [f, u[f]]));
    set(key, Array.isArray(value) ? value.map(pick) : pick(value));
  };

  const getAllowedFields = (action: string, target: unknown, includeCreators: boolean) => {
    const permitted = permittedFieldsOf(userAbility, action, target as any, {
      fieldsFrom: (rule: any) => rule.fields || [],
    });
    const hasRegistered = userAbility
      .rulesFor(action, model)
      .some((rule: any) => rule.fields != null);
    if (permitted.length === 0 && !hasRegistered) {
      return null;
    }
    const base = [...permitted, 'id', 'documentId', 'createdAt', 'updatedAt', 'publishedAt'];
    if (includeCreators) {
      base.push('createdBy', 'updatedBy');
    }
    return Array.from(new Set(base));
  };

  const runSanitizeQuery = async (query: Record<string, unknown>, action: string) => {
    const permittedFields = getAllowedFields(action, model, true);
    const out: Record<string, unknown> = structuredClone(query);

    if (out.filters) {
      const sanitizeFilters = utils.async.pipe(
        utils.traverse.traverseQueryFilters(removeDisallowedFields(permittedFields), traverseCtx),
        utils.traverse.traverseQueryFilters(omitDisallowedAdminUserFields, traverseCtx),
        utils.traverse.traverseQueryFilters(removePassword, traverseCtx),
        utils.traverse.traverseQueryFilters(({ key, value }: any, { remove }: any) => {
          if (value && typeof value === 'object' && Object.keys(value).length === 0) {
            remove(key);
          }
        }, traverseCtx)
      );
      out.filters = await sanitizeFilters(out.filters);
    }

    if (out.populate) {
      const sanitizePopulate = utils.async.pipe(
        utils.traverse.traverseQueryPopulate(expandWildcardPopulate, traverseCtx),
        utils.traverse.traverseQueryPopulate(removeDisallowedFields(permittedFields), traverseCtx),
        utils.traverse.traverseQueryPopulate(omitDisallowedAdminUserFields, traverseCtx),
        utils.traverse.traverseQueryPopulate(removePassword, traverseCtx)
      );
      out.populate = await sanitizePopulate(out.populate);
    }

    const caslQuery = rulesToQuery(
      userAbility,
      action,
      model as never,
      (rule: any) => rule.conditions
    );
    const permissionQuery = caslQuery
      ? (unwrapCaslQuery(caslQuery) as Record<string, unknown>)
      : undefined;
    if (out.filters && typeof out.filters === 'object' && !Array.isArray(out.filters)) {
      out.filters = permissionQuery ? { $and: [out.filters, permissionQuery] } : out.filters;
    } else {
      out.filters = permissionQuery;
    }
    return out;
  };

  const sanitizedQuery: any = (
    query: Record<string, unknown>,
    action = CONTENT_MANAGER_ACTIONS.read
  ) => runSanitizeQuery(query, action);
  sanitizedQuery.read = (query: Record<string, unknown>) =>
    runSanitizeQuery(query, CONTENT_MANAGER_ACTIONS.read);
  sanitizedQuery.update = (query: Record<string, unknown>) =>
    runSanitizeQuery(query, CONTENT_MANAGER_ACTIONS.update);

  const cannot: any = (action: string, entity?: unknown, field?: string) =>
    userAbility.cannot(action, entity ? subject(model, entity as any) : model, field);
  cannot.read = (entity?: unknown, field?: string) =>
    cannot(CONTENT_MANAGER_ACTIONS.read, entity, field);
  cannot.update = (entity?: unknown, field?: string) =>
    cannot(CONTENT_MANAGER_ACTIONS.update, entity, field);

  const sanitizeOutput = async (
    data: Record<string, unknown>,
    { action = CONTENT_MANAGER_ACTIONS.read } = {}
  ) => {
    const target = subject(model, data);
    const permittedFields = getAllowedFields(action, target, false);
    const sanitize = utils.async.pipe(
      utils.traverseEntity(pickAllowedAdminUserFields, traverseCtx),
      utils.traverseEntity(removeDisallowedFields(permittedFields), traverseCtx),
      utils.sanitize.sanitizers.sanitizePasswords({ schema, getModel })
    );
    return sanitize(data as any);
  };

  return {
    cannot,
    sanitizedQuery,
    sanitizeOutput,
  };
}

function buildAbility(
  rules: Array<{
    action: string;
    subject: string;
    fields?: string[];
    conditions?: Record<string, unknown>;
  }>
) {
  const { can, build } = new AbilityBuilder(createMongoAbility);
  for (const rule of rules) {
    can(rule.action, rule.subject, rule.fields, rule.conditions);
  }
  return build();
}

function createHarness(options: {
  userAbility?: unknown;
  permissionCheckerService?: unknown;
  findManyResult?: unknown[];
  dbFindOneResult?: unknown;
  dbUpdateResult?: unknown;
}) {
  const findManyCalls: Array<{ uid: string; params: Record<string, unknown> }> = [];
  const dbFindOneCalls: Array<{ uid: string; params: Record<string, unknown> }> = [];
  const dbUpdateCalls: Array<{ uid: string; params: Record<string, unknown> }> = [];

  const settingsService = {
    async getSettings() {
      return {
        body: {
          rank: 'rank',
          title: 'title',
          subtitle: '',
          triggerWebhooks: false,
        },
      };
    },
  };

  const strapi: any = {
    contentTypes: MODELS,
    documents(uid: string) {
      return {
        async findMany(params: Record<string, unknown>) {
          findManyCalls.push({ uid, params });
          return options.findManyResult ?? [];
        },
      };
    },
    db: {
      query(uid: string) {
        return {
          async findOne(params: Record<string, unknown>) {
            dbFindOneCalls.push({ uid, params });
            return options.dbFindOneResult ?? null;
          },
          async update(params: Record<string, unknown>) {
            dbUpdateCalls.push({ uid, params });
            return options.dbUpdateResult ?? null;
          },
        };
      },
    },
    plugin(name: string) {
      if (name === 'drag-drop-content-types-strapi5') {
        return {
          service(serviceName: string) {
            if (serviceName === 'settings') return settingsService;
            if (serviceName === 'dragdrop') return dragdropService;
            return undefined;
          },
        };
      }
      if (name === 'content-manager') {
        return {
          service(serviceName: string) {
            if (serviceName === 'permission-checker') {
              return options.permissionCheckerService;
            }
            return undefined;
          },
        };
      }
      return undefined;
    },
  };

  const dragdropService = dragdropServiceFactory({ strapi });
  const controller = dragdropControllerFactory({ strapi });

  const createCtx = (body: unknown) => {
    const ctx: any = {
      request: { body },
      state: { userAbility: options.userAbility },
      status: 200,
      body: undefined,
      badRequest(msg: string) {
        ctx.status = 400;
        ctx.body = { error: msg };
        return ctx.body;
      },
      forbidden(msg = 'Forbidden') {
        ctx.status = 403;
        ctx.body = { error: msg };
        return ctx.body;
      },
      throw(status: number, err: unknown) {
        ctx.status = status;
        throw err;
      },
    };
    return ctx;
  };

  return { controller, createCtx, findManyCalls, dbFindOneCalls, dbUpdateCalls };
}

const realPermissionCheckerService = {
  create: createStrapiPermissionChecker,
};

const limitedEditorAbility = buildAbility([
  {
    action: CONTENT_MANAGER_ACTIONS.read,
    subject: 'api::item.item',
    fields: ['title', 'rank'],
  },
]);

describe('sort-index filter permission sanitization', () => {
  it('strips createdBy private fields (resetPasswordToken, password, email, roles) before findMany', async () => {
    const payloads = [
      { createdBy: { resetPasswordToken: { $startsWith: 'a' } } },
      { createdBy: { password: { $contains: '$2a$' } } },
      { createdBy: { email: { $eq: 'owner@lab.invalid' } } },
      { createdBy: { roles: { code: { $eq: 'strapi-super-admin' } } } },
      { updatedBy: { resetPasswordToken: { $startsWith: '0' } } },
    ];

    for (const filters of payloads) {
      const { controller, createCtx, findManyCalls } = createHarness({
        userAbility: limitedEditorAbility,
        permissionCheckerService: realPermissionCheckerService,
        findManyResult: [{ id: 1, title: 'first', rank: 1 }],
      });

      const ctx = createCtx({
        contentType: 'api::item.item',
        start: 0,
        limit: 50,
        filters,
      });

      await controller.sortIndex(ctx);

      assert.equal(ctx.status, 200);
      assert.equal(findManyCalls.length, 1);
      assert.deepEqual(findManyCalls[0].params.filters, { $and: [{}, {}] });
      const transformed = utils.queryParams
        .createTransformer({ getModel })
        .transformQueryParams('api::item.item', findManyCalls[0].params);
      assert.deepEqual(transformed.where, { $and: [] });
      assert.equal(JSON.stringify(findManyCalls[0].params).includes('resetPasswordToken'), false);
      assert.equal(JSON.stringify(findManyCalls[0].params).includes('password'), false);
      assert.equal(JSON.stringify(findManyCalls[0].params).includes('email'), false);
      assert.equal(JSON.stringify(findManyCalls[0].params).includes('roles'), false);
    }
  });

  it('strips private creator filters nested under $and, $or, $not, and $elemMatch while preserving allowed filters', async () => {
    const { controller, createCtx, findManyCalls } = createHarness({
      userAbility: limitedEditorAbility,
      permissionCheckerService: realPermissionCheckerService,
      findManyResult: [{ id: 1, title: 'first', rank: 1 }],
    });

    const andCtx = createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 50,
      filters: {
        $and: [
          { title: { $contains: 'first' } },
          { createdBy: { resetPasswordToken: { $startsWith: 'a' } } },
        ],
      },
    });
    await controller.sortIndex(andCtx);
    assert.equal(andCtx.status, 200);
    assert.deepEqual(findManyCalls[0].params.filters, {
      $and: [{ $and: [{ title: { $contains: 'first' } }] }, {}],
    });

    const orCtx = createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 50,
      filters: {
        $or: [
          { createdBy: { email: { $eq: 'owner@lab.invalid' } } },
          { secretNote: { $startsWith: 's' } },
        ],
      },
    });
    await controller.sortIndex(orCtx);
    assert.equal(orCtx.status, 200);
    assert.equal(JSON.stringify(findManyCalls[1].params.filters).includes('email'), false);
    assert.equal(JSON.stringify(findManyCalls[1].params.filters).includes('secretNote'), false);

    const notCtx = createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 50,
      filters: {
        $not: { createdBy: { password: { $ne: '' } } },
      },
    });
    await controller.sortIndex(notCtx);
    assert.equal(notCtx.status, 200);
    assert.equal(JSON.stringify(findManyCalls[2].params.filters).includes('password'), false);

    const elemMatchCtx = createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 50,
      filters: {
        createdBy: { $elemMatch: { resetPasswordToken: { $startsWith: 'f' } } },
      },
    });
    await controller.sortIndex(elemMatchCtx);
    assert.equal(elemMatchCtx.status, 200);
    assert.equal(
      JSON.stringify(findManyCalls[3].params.filters).includes('resetPasswordToken'),
      false
    );
  });

  it('strips bracketed and dotted flat filter keys targeting createdBy private fields', async () => {
    const { controller, createCtx, findManyCalls } = createHarness({
      userAbility: limitedEditorAbility,
      permissionCheckerService: realPermissionCheckerService,
      findManyResult: [{ id: 1, title: 'first', rank: 1 }],
    });

    const bracketCtx = createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 50,
      filters: {
        'filters[createdBy][email][$eq]': 'owner@lab.invalid',
      },
    });
    await controller.sortIndex(bracketCtx);
    assert.equal(bracketCtx.status, 200);
    assert.deepEqual(findManyCalls[0].params.filters, { $and: [{}, {}] });
    assert.equal(JSON.stringify(findManyCalls[0].params).includes('email'), false);

    const mixedBracketCtx = createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 50,
      filters: {
        'filters[$and][0][title][$contains]': 'first',
        'filters[$and][1][createdBy][resetPasswordToken][$startsWith]': 'deadbeef',
      },
    });
    await controller.sortIndex(mixedBracketCtx);
    assert.equal(mixedBracketCtx.status, 200);
    assert.deepEqual(findManyCalls[1].params.filters, {
      $and: [{ $and: [{ title: { $contains: 'first' } }] }, {}],
    });

    const dottedCtx = createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 50,
      filters: {
        'filters.createdBy.roles.code.$eq': 'strapi-super-admin',
      },
    });
    await controller.sortIndex(dottedCtx);
    assert.equal(dottedCtx.status, 200);
    assert.deepEqual(findManyCalls[2].params.filters, { $and: [{}, {}] });
    assert.equal(JSON.stringify(findManyCalls[2].params).includes('roles'), false);
  });

  it('strips disallowed relations from both filters and populate and strips chained createdBy secrets', async () => {
    const editorWithCategory = buildAbility([
      {
        action: CONTENT_MANAGER_ACTIONS.read,
        subject: 'api::item.item',
        fields: ['title', 'rank', 'category'],
      },
    ]);

    const { controller, createCtx, findManyCalls } = createHarness({
      userAbility: editorWithCategory,
      permissionCheckerService: realPermissionCheckerService,
      findManyResult: [{ id: 1, title: 'first', rank: 1, secretRel: { id: 9, code: 'x' } }],
    });

    const ctx = createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 50,
      filters: {
        $and: [
          { secretRel: { code: { $eq: 'x' } } },
          { category: { createdBy: { resetPasswordToken: { $startsWith: 'a' } } } },
        ],
      },
    });
    await controller.sortIndex(ctx);

    assert.equal(ctx.status, 200);
    assert.equal(JSON.stringify(findManyCalls[0].params.filters).includes('secretRel'), false);
    assert.equal(
      JSON.stringify(findManyCalls[0].params.filters).includes('resetPasswordToken'),
      false
    );
    assert.deepEqual(findManyCalls[0].params.populate, {
      category: true,
      createdBy: true,
      updatedBy: true,
    });
    assert.deepEqual(ctx.body, [{ id: 1, title: 'first', rank: 1 }]);
  });

  it('applies row-level permission conditions from sanitizedQuery.read even without request filters', async () => {
    const creatorOnlyAbility = buildAbility([
      {
        action: CONTENT_MANAGER_ACTIONS.read,
        subject: 'api::item.item',
        fields: ['title', 'rank'],
        conditions: { 'createdBy.id': 42 },
      },
    ]);

    const { controller, createCtx, findManyCalls } = createHarness({
      userAbility: creatorOnlyAbility,
      permissionCheckerService: realPermissionCheckerService,
      findManyResult: [{ id: 1, title: 'mine', rank: 1 }],
    });

    const noFilterCtx = createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 25,
    });
    await controller.sortIndex(noFilterCtx);
    assert.equal(noFilterCtx.status, 200);
    assert.deepEqual(findManyCalls[0].params.filters, { $or: [{ createdBy: { id: 42 } }] });

    const withAllowedFilterCtx = createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 25,
      filters: { title: { $contains: 'mine' } },
    });
    await controller.sortIndex(withAllowedFilterCtx);
    assert.equal(withAllowedFilterCtx.status, 200);
    assert.deepEqual(findManyCalls[1].params.filters, {
      $and: [{ title: { $contains: 'mine' } }, { $or: [{ createdBy: { id: 42 } }] }],
    });

    const withBlockedFilterCtx = createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 25,
      filters: { createdBy: { resetPasswordToken: { $startsWith: 'a' } } },
    });
    await controller.sortIndex(withBlockedFilterCtx);
    assert.equal(withBlockedFilterCtx.status, 200);
    assert.deepEqual(findManyCalls[2].params.filters, {
      $and: [{}, { $or: [{ createdBy: { id: 42 } }] }],
    });
  });

  it('preserves normal allowed filters, sorting (rank asc), start, limit, and locale while ignoring extra request query params', async () => {
    const { controller, createCtx, findManyCalls } = createHarness({
      userAbility: limitedEditorAbility,
      permissionCheckerService: realPermissionCheckerService,
      findManyResult: [
        { id: 1, title: 'first', rank: 1, secretNote: 'hidden' },
        { id: 2, title: 'second', rank: 2, secretNote: 'hidden2' },
      ],
    });

    const ctx = createCtx({
      contentType: 'api::item.item',
      start: 10,
      limit: 25,
      locale: 'en-US',
      rankFieldName: 'id',
      sort: { createdBy: { email: 'asc' } },
      fields: ['secretNote'],
      populate: { secretRel: true },
      filters: { 'filters[title][$contains]': 'first' },
    });

    await controller.sortIndex(ctx);

    assert.equal(ctx.status, 200);
    assert.equal(findManyCalls.length, 1);
    assert.equal(findManyCalls[0].uid, 'api::item.item');
    assert.deepEqual(findManyCalls[0].params, {
      sort: { rank: 'asc' },
      populate: { createdBy: true, updatedBy: true },
      start: 10,
      limit: 25,
      locale: 'en-US',
      filters: { $and: [{ title: { $contains: 'first' } }, {}] },
    });
    assert.deepEqual(ctx.body, [
      { id: 1, title: 'first', rank: 1 },
      { id: 2, title: 'second', rank: 2 },
    ]);
  });

  it('fails closed with 403 when the permission checker or userAbility is unavailable', async () => {
    const missingService = createHarness({
      userAbility: limitedEditorAbility,
      permissionCheckerService: undefined,
    });
    const ctx1 = missingService.createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 10,
      filters: { createdBy: { email: { $eq: 'owner@lab.invalid' } } },
    });
    await missingService.controller.sortIndex(ctx1);
    assert.equal(ctx1.status, 403);
    assert.equal(missingService.findManyCalls.length, 0);

    const missingAbility = createHarness({
      userAbility: undefined,
      permissionCheckerService: realPermissionCheckerService,
    });
    const ctx2 = missingAbility.createCtx({
      contentType: 'api::item.item',
      start: 0,
      limit: 10,
    });
    await missingAbility.controller.sortIndex(ctx2);
    assert.equal(ctx2.status, 403);
    assert.equal(missingAbility.findManyCalls.length, 0);
  });
});

describe('batch-update permission hardening', () => {
  it('returns 403 when the user cannot update the configured rank field', async () => {
    const titleOnlyUpdateAbility = buildAbility([
      {
        action: CONTENT_MANAGER_ACTIONS.update,
        subject: 'api::item.item',
        fields: ['title'],
      },
    ]);

    const { controller, createCtx, dbFindOneCalls, dbUpdateCalls } = createHarness({
      userAbility: titleOnlyUpdateAbility,
      permissionCheckerService: realPermissionCheckerService,
    });

    const ctx = createCtx({
      contentType: 'api::item.item',
      updates: [{ id: 1, rank: 2 }],
    });
    await controller.batchUpdate(ctx);

    assert.equal(ctx.status, 403);
    assert.equal(dbFindOneCalls.length, 0);
    assert.equal(dbUpdateCalls.length, 0);
  });

  it('applies row-level update conditions to both findOne and update queries', async () => {
    const creatorUpdateAbility = buildAbility([
      {
        action: CONTENT_MANAGER_ACTIONS.update,
        subject: 'api::item.item',
        fields: ['title', 'rank'],
        conditions: { 'createdBy.id': 42 },
      },
    ]);

    const { controller, createCtx, dbFindOneCalls, dbUpdateCalls } = createHarness({
      userAbility: creatorUpdateAbility,
      permissionCheckerService: realPermissionCheckerService,
      dbFindOneResult: {
        id: 1,
        rank: 0,
        publishedAt: null,
        localizations: [{ id: 2, rank: 0, publishedAt: null }],
      },
      dbUpdateResult: { id: 1, rank: 5 },
    });

    const ctx = createCtx({
      contentType: 'api::item.item',
      updates: [{ id: 1, rank: 5 }],
    });
    await controller.batchUpdate(ctx);

    assert.equal(ctx.status, 200);
    assert.deepEqual(dbFindOneCalls[0].params.where, {
      $and: [{ id: 1 }, { $or: [{ createdBy: { id: 42 } }] }],
    });
    assert.deepEqual(dbUpdateCalls[0].params.where, {
      $and: [{ id: 1 }, { $or: [{ createdBy: { id: 42 } }] }],
    });
    assert.deepEqual(dbUpdateCalls[1].params.where, {
      $and: [{ id: 2 }, { $or: [{ createdBy: { id: 42 } }] }],
    });
  });

  it('keeps normal batch-update behavior unchanged for authorized users without row conditions', async () => {
    const fullUpdateAbility = buildAbility([
      {
        action: CONTENT_MANAGER_ACTIONS.update,
        subject: 'api::item.item',
        fields: ['title', 'rank'],
      },
    ]);

    const { controller, createCtx, dbFindOneCalls, dbUpdateCalls } = createHarness({
      userAbility: fullUpdateAbility,
      permissionCheckerService: realPermissionCheckerService,
      dbFindOneResult: { id: 1, rank: 0, publishedAt: null, localizations: [] },
      dbUpdateResult: { id: 1, rank: 3 },
    });

    const ctx = createCtx({
      contentType: 'api::item.item',
      updates: [{ id: 1, rank: 3 }],
    });
    await controller.batchUpdate(ctx);

    assert.equal(ctx.status, 200);
    assert.deepEqual(dbFindOneCalls[0].params.where, { id: 1 });
    assert.deepEqual(dbUpdateCalls[0].params.where, { id: 1 });
    assert.deepEqual(ctx.body, [{ id: 1, rank: 3 }]);
  });

  it('fails closed with 403 when the permission checker is unavailable for batch-update', async () => {
    const { controller, createCtx, dbFindOneCalls } = createHarness({
      userAbility: limitedEditorAbility,
      permissionCheckerService: undefined,
    });

    const ctx = createCtx({
      contentType: 'api::item.item',
      updates: [{ id: 1, rank: 3 }],
    });
    await controller.batchUpdate(ctx);

    assert.equal(ctx.status, 403);
    assert.equal(dbFindOneCalls.length, 0);
  });
});
