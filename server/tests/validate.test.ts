import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BatchUpdateRequestSchema,
  PluginSettingsBodySchema,
  SortIndexRequestSchema,
  extractSettingsBody,
  getSortableContentType,
  isApiContentTypeUid,
  isSafeFieldName,
} from '../src/utils/validate';
import hasContentManagerPermission from '../src/policies/has-content-manager-permission';

const contentTypes = {
  'api::article.article': {
    uid: 'api::article.article',
    kind: 'collectionType',
    attributes: {
      title: { type: 'string' },
      rank: { type: 'integer' },
    },
  },
  'api::homepage.homepage': {
    uid: 'api::homepage.homepage',
    kind: 'singleType',
    attributes: {
      rank: { type: 'integer' },
    },
  },
  'admin::user': {
    uid: 'admin::user',
    kind: 'collectionType',
    attributes: {
      email: { type: 'email' },
    },
  },
  'plugin::users-permissions.user': {
    uid: 'plugin::users-permissions.user',
    kind: 'collectionType',
    attributes: {
      email: { type: 'email' },
    },
  },
};

describe('content type allowlist', () => {
  it('accepts api collection UIDs and rejects internal UIDs', () => {
    assert.equal(isApiContentTypeUid('api::article.article'), true);
    assert.equal(isApiContentTypeUid('admin::user'), false);
    assert.equal(isApiContentTypeUid('plugin::users-permissions.user'), false);
    assert.equal(isApiContentTypeUid('plugin::users-permissions.role'), false);
    assert.equal(isApiContentTypeUid('api::article.article;drop'), false);
  });

  it('requires a collection type that has the configured integer rank field', () => {
    assert.ok(getSortableContentType(contentTypes, 'api::article.article', 'rank'));
    assert.equal(getSortableContentType(contentTypes, 'api::homepage.homepage', 'rank'), null);
    assert.equal(getSortableContentType(contentTypes, 'admin::user', 'rank'), null);
    assert.equal(getSortableContentType(contentTypes, 'plugin::users-permissions.user', 'rank'), null);
    assert.equal(getSortableContentType(contentTypes, 'api::article.article', 'title'), null);
    assert.equal(getSortableContentType(contentTypes, 'api::missing.missing', 'rank'), null);
  });

  it('rejects unsafe field names', () => {
    assert.equal(isSafeFieldName('rank'), true);
    assert.equal(isSafeFieldName('rank;drop'), false);
    assert.equal(isSafeFieldName('../rank'), false);
  });
});

describe('request validation', () => {
  it('parses a valid sort-index payload', () => {
    const parsed = SortIndexRequestSchema.parse({
      contentType: 'api::article.article',
      start: 0,
      limit: 10,
      locale: 'en',
    });
    assert.equal(parsed.contentType, 'api::article.article');
    assert.equal(parsed.start, 0);
    assert.equal(parsed.limit, 10);
    assert.equal(parsed.locale, 'en');
  });

  it('rejects invalid sort-index bounds and locale values', () => {
    assert.throws(() =>
      SortIndexRequestSchema.parse({
        contentType: 'api::article.article',
        start: -1,
        limit: 10,
      })
    );
    assert.throws(() =>
      SortIndexRequestSchema.parse({
        contentType: 'api::article.article',
        start: 0,
        limit: 0,
      })
    );
    assert.throws(() =>
      SortIndexRequestSchema.parse({
        contentType: 'api::article.article',
        start: 0,
        limit: 10001,
      })
    );
    assert.throws(() =>
      SortIndexRequestSchema.parse({
        contentType: 'api::article.article',
        start: 0,
        limit: 10,
        locale: 'en_US;drop',
      })
    );
  });

  it('requires positive integer ids and integer ranks for batch updates', () => {
    const parsed = BatchUpdateRequestSchema.parse({
      contentType: 'api::article.article',
      updates: [{ id: 1, rank: 0 }],
    });
    assert.deepEqual(parsed.updates, [{ id: 1, rank: 0 }]);

    assert.throws(() =>
      BatchUpdateRequestSchema.parse({
        contentType: 'api::article.article',
        updates: [{ id: 1.5, rank: 1 }],
      })
    );
    assert.throws(() =>
      BatchUpdateRequestSchema.parse({
        contentType: 'api::article.article',
        updates: [{ id: 1, rank: Number.NaN }],
      })
    );
  });

  it('normalizes plugin settings and rejects unsafe rank field names', () => {
    const body = PluginSettingsBodySchema.parse(
      extractSettingsBody({
        method: 'POST',
        body: { rank: 'rank', title: 'title', subtitle: '', triggerWebhooks: true },
      })
    );
    assert.equal(body.rank, 'rank');
    assert.equal(body.triggerWebhooks, true);

    assert.throws(() => PluginSettingsBodySchema.parse({ rank: 'rank;drop' }));
  });
});

describe('content-manager permission policy', () => {
  it('denies internal UIDs even when the ability would allow them', () => {
    const allowed = hasContentManagerPermission(
      {
        request: { body: { contentType: 'admin::user' } },
        state: { userAbility: { can: () => true } },
      },
      { action: 'read' }
    );
    assert.equal(allowed, false);
  });

  it('requires the matching content-manager action for api content types', () => {
    const calls: Array<[string, string | undefined]> = [];
    const allowed = hasContentManagerPermission(
      {
        request: { body: { contentType: 'api::article.article' } },
        state: {
          userAbility: {
            can: (action, subject) => {
              calls.push([action, subject]);
              return action === 'plugin::content-manager.explorer.update';
            },
          },
        },
      },
      { action: 'update' }
    );

    assert.equal(allowed, true);
    assert.deepEqual(calls, [['plugin::content-manager.explorer.update', 'api::article.article']]);
  });
});
