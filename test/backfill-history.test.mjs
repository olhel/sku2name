import test from 'node:test';
import assert from 'node:assert/strict';
import {
  snapshotOf,
  diffSnapshots,
  isCosmeticRename,
  datasetSignature,
} from '../scripts/backfill-history.mjs';

const snap = (skus = [], plans = []) => ({
  skus: new Map(skus.map(([guid, id, name]) => [guid, { id, name }])),
  plans: new Map(plans.map(([guid, id, name = null]) => [guid, { id, name }])),
});

/* ---------- cosmetic against genuine ---------- */

// In September 2022 Microsoft retitled 90 SKUs from ALL CAPS to Title Case in
// one editorial pass. Across the whole history 231 of the 494 renames are of
// this kind, and reporting them as product renames would bury the 263 real
// ones.
test('case, dash style and spacing are not renames', () => {
  assert.equal(isCosmeticRename('AZURE ACTIVE DIRECTORY BASIC', 'Azure Active Directory Basic'), true);
  assert.equal(isCosmeticRename('Dynamics 365 Operations – Device', 'Dynamics 365 Operations - Device'), true);
  assert.equal(isCosmeticRename('Office  365   E3', 'Office 365 E3'), true);
});

test('a real rename is not mistaken for an editorial one', () => {
  assert.equal(
    isCosmeticRename('Microsoft Defender Advanced Threat Protection', 'MICROSOFT DEFENDER FOR ENDPOINT'),
    false,
    'ALL CAPS on one side must not hide a genuine rename'
  );
  assert.equal(
    isCosmeticRename('Office 365 Advanced Threat Protection (Plan 1)', 'Microsoft Defender for Office 365 (Plan 1)'),
    false
  );
});

test('the two kinds land in different event types', () => {
  const before = snap([['g1', 'SPE_E5', 'MICROSOFT 365 E5'], ['g2', 'ATP', 'Office 365 ATP']]);
  const after = snap([['g1', 'SPE_E5', 'Microsoft 365 E5'], ['g2', 'ATP', 'Microsoft Defender for Office 365']]);
  const types = Object.fromEntries(diffSnapshots(before, after, '2022-09-01').map((e) => [e.guid, e.type]));
  assert.equal(types.g1, 'sku-retitled');
  assert.equal(types.g2, 'sku-renamed');
});

/* ---------- the ordinary events ---------- */

test('an added SKU carries what it is, so the feed needs no second lookup', () => {
  const events = diffSnapshots(snap(), snap([['g1', 'SPE_E5', 'Microsoft 365 E5']]), '2023-03-01');
  assert.deepEqual(events, [
    { date: '2023-03-01', type: 'sku-added', guid: 'g1', id: 'SPE_E5', name: 'Microsoft 365 E5' },
  ]);
});

test('a removed SKU is reported with its last known name', () => {
  const events = diffSnapshots(snap([['g1', 'OLD', 'Old Thing']]), snap(), '2024-01-01');
  assert.equal(events[0].type, 'sku-removed');
  assert.equal(events[0].name, 'Old Thing');
});

test('an unchanged revision produces no events', () => {
  const one = snap([['g1', 'SPE_E5', 'Microsoft 365 E5']], [['p1', 'EXCHANGE_S_ENTERPRISE']]);
  const two = snap([['g1', 'SPE_E5', 'Microsoft 365 E5']], [['p1', 'EXCHANGE_S_ENTERPRISE']]);
  assert.deepEqual(diffSnapshots(one, two, '2024-01-01'), []);
});

/* ---------- reclassification, the event the other three miss ---------- */

// MCOSMS2 verbatim. It was a SKU from 3 to 19 August 2026 and is now a service
// plan inside MCOPSTN2 with the same GUID. Reported as a removal it would say
// Microsoft withdrew something it did not.
test('a GUID moving from SKU to service plan is one event, not two', () => {
  const before = snap([['g1', 'MCOSMS2', 'Skype for Business PSTN']]);
  const after = snap([], [['g1', 'MCOSMS2']]);
  const events = diffSnapshots(before, after, '2026-08-19');
  assert.equal(events.length, 1, 'not a removal plus an addition');
  assert.equal(events[0].type, 'sku-to-plan');
  assert.equal(events[0].guid, 'g1');
});

test('and the reverse direction is recognised too', () => {
  const before = snap([], [['g1', 'THING']]);
  const after = snap([['g1', 'THING', 'The Thing']]);
  const events = diffSnapshots(before, after, '2026-08-03');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'sku-from-plan');
});

test('a plain plan addition is still reported as one', () => {
  const events = diffSnapshots(snap(), snap([], [['p1', 'NEW_PLAN']]), '2025-01-01');
  assert.deepEqual(events, [
    { date: '2025-01-01', type: 'plan-added', guid: 'p1', id: 'NEW_PLAN', name: null },
  ]);
});

/* ---------- collapsing no-op revisions ---------- */

test('the signature ignores ordering, so only real change registers', () => {
  const a = snap([['g1', 'A', 'A'], ['g2', 'B', 'B']], [['p1', 'P']]);
  const b = snap([['g2', 'B', 'B'], ['g1', 'A', 'A']], [['p1', 'P']]);
  assert.equal(datasetSignature(a), datasetSignature(b));
});

test('the signature changes when a name changes', () => {
  const a = snap([['g1', 'A', 'Old']]);
  const b = snap([['g1', 'A', 'New']]);
  assert.notEqual(datasetSignature(a), datasetSignature(b));
});

/* ---------- reading a real revision ---------- */

test('snapshotOf reads a markdown revision into GUID-keyed maps', () => {
  const markdown = [
    '---',
    'title: test',
    '---',
    '# Product names and service plan identifiers for licensing',
    '',
    '| Product name | String ID | GUID | Service plans included | Service plans included (friendly names) |',
    '| --- | --- | --- | --- | --- |',
    '| Microsoft 365 E5 | SPE_E5 | 11111111-1111-1111-1111-111111111111 | EXCHANGE_S_ENTERPRISE (22222222-2222-2222-2222-222222222222) | Exchange Online (Plan 2) (22222222-2222-2222-2222-222222222222) |',
    '',
    '## Next steps',
  ].join('\n');
  const out = snapshotOf(markdown);
  assert.equal(out.skus.size, 1);
  assert.deepEqual(out.skus.get('11111111-1111-1111-1111-111111111111'), {
    id: 'SPE_E5',
    name: 'Microsoft 365 E5',
  });
  assert.ok(out.plans.has('22222222-2222-2222-2222-222222222222'));
});

test('a plan rename is separated from a plan retitling too', () => {
  const before = snap([], [['p1', 'ATP', 'Office 365 Advanced Threat Protection'], ['p2', 'X', 'THE THING']]);
  const after = snap([], [['p1', 'ATP', 'Microsoft Defender for Office 365'], ['p2', 'X', 'The Thing']]);
  const types = Object.fromEntries(diffSnapshots(before, after, '2021-05-21').map((e) => [e.guid, e.type]));
  assert.equal(types.p1, 'plan-renamed');
  assert.equal(types.p2, 'plan-retitled');
});
