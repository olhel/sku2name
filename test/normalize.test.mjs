import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDataset } from '../src/ingest/normalize.mjs';

const SKU_GUID = 'aaaaaaaa-0000-4000-8000-000000000001';
const REAL_PLAN = '11111111-0000-4000-8000-000000000001';
// Stands in for 3227bcb2-8448-4f81-b3c2-8c2074e15a2a, the SKU GUID of
// Microsoft_Viva_Sales, which Microsoft also lists in the friendly-names
// column of the M365_Copilot row.
const STRAY_SKU_GUID = 'bbbbbbbb-0000-4000-8000-000000000002';

const observation = (planId, technicalName, friendlyName) => ({
  planId,
  technicalName,
  friendlyName,
  source: 'md',
  retiredUpstream: false,
});

const merged = (planObservations) => ({
  skus: [
    {
      skuId: SKU_GUID,
      stringIds: [{ name: 'SHARED', count: 1 }],
      productNames: [{ name: 'Shared Product', count: 1 }],
      servicePlanIds: [REAL_PLAN],
      sources: ['md'],
      edgeSources: {},
    },
  ],
  planObservations,
  incompatibilityGroups: [],
  document: {},
  issues: [],
  quirks: [],
  counts: {},
});

test('a stray GUID in the friendly-names column does not mint a service plan', () => {
  const out = normalizeDataset(
    merged([
      observation(REAL_PLAN, 'REAL_PLAN', 'Real Plan'),
      // Friendly name only, no technical name, and no SKU includes it.
      observation(STRAY_SKU_GUID, null, 'Microsoft Sales Copilot'),
    ])
  );
  const ids = out.servicePlans.map((p) => p.planId);
  assert.ok(ids.includes(REAL_PLAN));
  assert.ok(
    !ids.includes(STRAY_SKU_GUID),
    'a friendly-only observation must not bring a plan into being'
  );
});

test('a plan with no SKUs survives when it has a technical name', () => {
  // PURVIEW_DISCOVERY is real, is named in the technical column, and is
  // currently in zero SKUs. Dropping it would lose a genuine page.
  const orphanButNamed = '33333333-0000-4000-8000-000000000003';
  const out = normalizeDataset(
    merged([
      observation(REAL_PLAN, 'REAL_PLAN', 'Real Plan'),
      observation(orphanButNamed, 'PURVIEW_DISCOVERY', 'Purview Discovery'),
    ])
  );
  const plan = out.servicePlans.find((p) => p.planId === orphanButNamed);
  assert.ok(plan, 'a named plan in zero SKUs is still a plan');
  assert.equal(plan.technicalName, 'PURVIEW_DISCOVERY');
});

test('a friendly-only observation still names a plan that exists', () => {
  const out = normalizeDataset(
    merged([
      observation(REAL_PLAN, 'REAL_PLAN', null),
      observation(REAL_PLAN, null, 'Real Plan'),
    ])
  );
  const plan = out.servicePlans.find((p) => p.planId === REAL_PLAN);
  assert.equal(plan.technicalName, 'REAL_PLAN');
  assert.equal(plan.friendlyName, 'Real Plan', 'the friendly column still contributes a display name');
});

test('no service plan ever reaches the renderer without a name', () => {
  const out = normalizeDataset(
    merged([
      observation(REAL_PLAN, 'REAL_PLAN', 'Real Plan'),
      observation(STRAY_SKU_GUID, null, 'Stray'),
    ])
  );
  for (const plan of out.servicePlans) {
    assert.ok(
      plan.technicalName || plan.friendlyName,
      `plan ${plan.planId} has neither name and would render "(null)"`
    );
  }
});

/* ---------- former names, reconstructed from Microsoft's git history ---------- */

const history = (events) => ({ schemaVersion: 1, trackedFrom: '2021-03-17', firstSeen: {}, events });

test('a name Microsoft no longer uses becomes a searchable alias', () => {
  // The whole point. Somebody holding a 2022 contract for the old name gets
  // nothing today, because Microsoft's reference carries only the current one.
  const out = normalizeDataset(merged([observation(REAL_PLAN, 'REAL_PLAN', 'Real Plan')]), {
    history: history([
      { date: '2021-05-21', type: 'sku-renamed', guid: SKU_GUID, from: 'Office 365 Advanced Threat Protection', to: 'Shared Product' },
    ]),
  });
  assert.deepEqual(out.skus[0].renamedFrom.map((r) => r.name), ['Office 365 Advanced Threat Protection']);
});

test('a former name the scorer can already reach is not shipped twice', () => {
  // The client squashes to [a-z0-9] before matching, so an ALL CAPS retitling
  // is already reachable through the current name and would be pure index
  // weight. 134 of the 241 renames in the history are of exactly this kind.
  const out = normalizeDataset(merged([observation(REAL_PLAN, 'REAL_PLAN', 'Real Plan')]), {
    history: history([
      { date: '2022-09-01', type: 'sku-retitled', guid: SKU_GUID, from: 'SHARED PRODUCT', to: 'Shared Product' },
      { date: '2022-09-01', type: 'sku-retitled', guid: SKU_GUID, from: 'shared-product', to: 'Shared Product' },
    ]),
  });
  assert.deepEqual(out.skus[0].renamedFrom.map((r) => r.name), [], 'both squash to the current name');
});

test('the filter is by reachability, not by event type', () => {
  // A "retitled" event can still carry an unreachable spelling, and a
  // "renamed" one can be redundant. Judging on the squashed form gets both
  // right without trusting the classification.
  const out = normalizeDataset(merged([observation(REAL_PLAN, 'REAL_PLAN', 'Real Plan')]), {
    history: history([
      { date: '2021-01-01', type: 'sku-retitled', guid: SKU_GUID, from: 'Shared Producto', to: 'Shared Product' },
      { date: '2021-02-01', type: 'sku-renamed', guid: SKU_GUID, from: 'Shared  Product', to: 'Shared Product' },
    ]),
  });
  assert.deepEqual(out.skus[0].renamedFrom.map((r) => r.name), ['Shared Producto']);
});

test('a plan picks up its former names too', () => {
  const out = normalizeDataset(merged([observation(REAL_PLAN, 'REAL_PLAN', 'Real Plan')]), {
    history: history([
      { date: '2021-05-21', type: 'plan-renamed', guid: REAL_PLAN, from: 'Ye Olde Plan', to: 'Real Plan' },
    ]),
  });
  const plan = out.servicePlans.find((p) => p.planId === REAL_PLAN);
  assert.deepEqual(plan.renamedFrom.map((r) => r.name), ['Ye Olde Plan']);
});

test('a GUID renamed repeatedly keeps every distinct spelling, oldest first', () => {
  // Microsoft flip-flopped several names across 2021, so the same GUID can
  // carry more than one dead spelling and the order must not depend on event
  // order.
  const out = normalizeDataset(merged([observation(REAL_PLAN, 'REAL_PLAN', 'Real Plan')]), {
    history: history([
      { date: '2021-05-21', type: 'sku-renamed', guid: SKU_GUID, from: 'Zebra Name', to: 'Shared Product' },
      { date: '2021-06-21', type: 'sku-renamed', guid: SKU_GUID, from: 'Alpha Name', to: 'Shared Product' },
      { date: '2021-07-21', type: 'sku-renamed', guid: SKU_GUID, from: 'Zebra Name', to: 'Shared Product' },
    ]),
  });
  assert.deepEqual(out.skus[0].renamedFrom.map((r) => r.name), ['Zebra Name', 'Alpha Name']);
});

test('no history at all is fine, the field is simply empty', () => {
  const out = normalizeDataset(merged([observation(REAL_PLAN, 'REAL_PLAN', 'Real Plan')]));
  assert.deepEqual(out.skus[0].renamedFrom.map((r) => r.name), []);
  assert.deepEqual(out.servicePlans[0].renamedFrom, []);
});
