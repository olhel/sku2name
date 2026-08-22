import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSearchIndexes } from '../src/render/search-index.mjs';

const sku = (over = {}) => ({
  skuId: '53818b1b-4a27-454b-8896-0dba576410e6',
  stringId: 'PROJECTPROFESSIONAL',
  productName: 'Planner and Project Plan 3',
  slug: 'projectprofessional',
  servicePlanIds: ['p1'],
  aliases: { productName: [], stringId: [] },
  renamedFrom: [],
  ...over,
});

const build = (record) =>
  JSON.parse(buildSearchIndexes({ skus: [record], servicePlans: [], reverse: new Map() }).main);

/* ---------- the two lists have different jobs ---------- */

test('a former name is matchable and shown', () => {
  const idx = build(sku({ renamedFrom: [{ name: 'Project Plan 3', until: '2024-11-13' }] }));
  assert.deepEqual(idx.sku.f[0], ['Project Plan 3']);
  assert.ok(!(idx.sku.a[0] || []).includes('Project Plan 3'), 'not duplicated into the plain list');
});

// Microsoft published "Microsoft Teams Phone Resoure Account" for two years.
// Somebody may have copied it, so it must still find the page, but a result
// row must never present it as a name the product had.
test('an upstream typo is matchable but never shown', () => {
  const idx = build(
    sku({
      productName: 'Microsoft Teams Phone Resource Account',
      renamedFrom: [{ name: 'Microsoft Teams Phone Resoure Account', until: '2024-07-24', likelyTypo: true }],
    })
  );
  assert.ok((idx.sku.a[0] || []).includes('Microsoft Teams Phone Resoure Account'), 'still searchable');
  assert.equal(idx.sku.f[0], undefined, 'and nowhere in the shown list');
});

test('the two kinds separate cleanly when both are present', () => {
  const idx = build(
    sku({
      renamedFrom: [
        { name: 'PROJECT ONLINE PROFESSIONAL', until: '2021-08-19' },
        { name: 'Planner and Project Plann 3', until: '2024-01-01', likelyTypo: true },
      ],
    })
  );
  assert.deepEqual(idx.sku.f[0], ['PROJECT ONLINE PROFESSIONAL']);
  assert.ok((idx.sku.a[0] || []).includes('Planner and Project Plann 3'));
});

test('current alternate spellings stay in the plain list', () => {
  const idx = build(sku({ aliases: { productName: ['PLANNER AND PROJECT PLAN 3'], stringId: [] } }));
  assert.deepEqual(idx.sku.a[0], ['PLANNER AND PROJECT PLAN 3']);
  assert.equal(idx.sku.f[0], undefined, 'a current spelling is not a former name');
});

test('an entity with no history adds nothing to either list', () => {
  const idx = build(sku());
  assert.equal(idx.sku.a[0], undefined);
  assert.equal(idx.sku.f[0], undefined);
});
