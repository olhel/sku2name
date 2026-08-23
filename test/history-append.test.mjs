import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendHistory,
  storeSnapshot,
  loadSnapshot,
  snapshotOfParsed,
} from '../src/ingest/history.mjs';

const snap = (skus = [], plans = []) => ({
  skus: new Map(skus.map(([guid, id, name]) => [guid, { id, name }])),
  plans: new Map(plans.map(([guid, id, name = null]) => [guid, { id, name }])),
});

const seeded = (snapshot, date = '2026-08-01') => appendHistory(null, snapshot, null, date);

/* ---------- the round trip the forward path depends on ---------- */

test('a snapshot survives being stored and reloaded', () => {
  const before = snap([['g1', 'SPE_E5', 'Microsoft 365 E5']], [['p1', 'EXO', 'Exchange Online']]);
  const after = loadSnapshot(storeSnapshot(before));
  assert.deepEqual(after.skus.get('g1'), { id: 'SPE_E5', name: 'Microsoft 365 E5' });
  assert.deepEqual(after.plans.get('p1'), { id: 'EXO', name: 'Exchange Online' });
});

// The committed history has to carry the last markdown state, because a
// refresh has nothing else to diff against. The dataset on disk is the MERGED
// one, and diffing that against a markdown-derived past would report a rename
// for every entity Microsoft's two files spell differently, all on one day.
test('appending records the snapshot for the next run to diff against', () => {
  const out = seeded(snap([['g1', 'SPE_E5', 'Microsoft 365 E5']]));
  assert.ok(out.lastSnapshot, 'without this the next refresh is blind');
  assert.deepEqual(loadSnapshot(out.lastSnapshot).skus.get('g1'), {
    id: 'SPE_E5',
    name: 'Microsoft 365 E5',
  });
});

/* ---------- what a refresh does ---------- */

test('a refresh that changed nothing appends nothing', () => {
  const state = snap([['g1', 'SPE_E5', 'Microsoft 365 E5']]);
  const first = seeded(state);
  const second = appendHistory(first, state, loadSnapshot(first.lastSnapshot), '2026-08-02');
  assert.equal(second.events.length, first.events.length);
  assert.deepEqual(second.firstSeen, first.firstSeen, 'and invents no new dates');
});

test('running twice over unchanged data is byte-stable', () => {
  // ingest re-runs on every scheduled refresh, most of which change nothing.
  // Any drift here would commit a diff on a day Microsoft published nothing.
  const state = snap([['g1', 'A', 'A'], ['g2', 'B', 'B']], [['p1', 'P', 'P']]);
  const first = seeded(state);
  const a = appendHistory(first, state, loadSnapshot(first.lastSnapshot), '2026-08-02');
  const b = appendHistory(a, state, loadSnapshot(a.lastSnapshot), '2026-08-03');
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('a genuine change is appended, dated by the caller not a clock', () => {
  const before = snap([['g1', 'SPE_E5', 'Microsoft 365 E5']]);
  const after = snap([
    ['g1', 'SPE_E5', 'Microsoft 365 E5'],
    ['g2', 'NEW_SKU', 'Something New'],
  ]);
  const first = seeded(before);
  const next = appendHistory(first, after, loadSnapshot(first.lastSnapshot), '2026-09-15');
  const added = next.events.slice(first.events.length);
  assert.equal(added.length, 1);
  assert.deepEqual(added[0], {
    date: '2026-09-15',
    type: 'sku-added',
    guid: 'g2',
    id: 'NEW_SKU',
    name: 'Something New',
  });
  assert.equal(next.firstSeen.g2, '2026-09-15');
  assert.equal(next.firstSeen.g1, '2026-08-01', 'an existing date is never rewritten');
});

test('history from the backfill is extended, not replaced', () => {
  const replayed = {
    schemaVersion: 1,
    trackedFrom: '2021-03-17',
    source: { repo: 'MicrosoftDocs/entra-docs' },
    revisions: { seen: 274, distinct: 162, unparseable: 38 },
    firstSeen: { g1: '2021-03-17' },
    events: [{ date: '2021-05-21', type: 'sku-renamed', guid: 'g1', from: 'Old', to: 'New' }],
    lastSnapshot: storeSnapshot(snap([['g1', 'A', 'New']])),
  };
  const next = appendHistory(
    replayed,
    snap([['g1', 'A', 'New'], ['g2', 'B', 'Newer']]),
    loadSnapshot(replayed.lastSnapshot),
    '2026-08-22'
  );
  assert.equal(next.trackedFrom, '2021-03-17', 'the replayed floor is preserved');
  assert.equal(next.events.length, 2, 'the replayed event survives');
  assert.equal(next.events[0].date, '2021-05-21');
  assert.equal(next.events[1].guid, 'g2');
  assert.equal(next.firstSeen.g1, '2021-03-17');
});

test('a first run with no history at all dates everything at the floor', () => {
  const out = seeded(snap([['g1', 'A', 'A'], ['g2', 'B', 'B']]), '2026-08-01');
  assert.equal(out.events.length, 0, 'nothing to compare against, so no events');
  assert.equal(out.trackedFrom, '2026-08-01');
  assert.deepEqual(out.firstSeen, { g1: '2026-08-01', g2: '2026-08-01' });
});

/* ---------- the shared basis ---------- */

test('snapshotOfParsed reduces a parse the same way for both callers', () => {
  const parsed = {
    skus: [
      {
        skuId: 'g1',
        stringIds: [{ name: 'SPE_E5', count: 1 }],
        productNames: [{ name: 'Microsoft 365 E5', count: 1 }],
      },
    ],
    planObservations: [
      { planId: 'p1', technicalName: 'EXCHANGE_S_ENTERPRISE', friendlyName: 'Exchange Online (Plan 2)' },
      { planId: 'p1', technicalName: 'EXCHANGE_S_ENTERPRISE', friendlyName: 'EXCHANGE ONLINE (PLAN 2)' },
    ],
  };
  const out = snapshotOfParsed(parsed);
  assert.deepEqual(out.skus.get('g1'), { id: 'SPE_E5', name: 'Microsoft 365 E5' });
  // Canonical rules pick between the two spellings, so a plan observed under
  // different names in different SKUs does not look renamed next refresh.
  assert.equal(out.plans.get('p1').name, 'Exchange Online (Plan 2)');
});

/* ---------- source-meta stability ---------- */

// The refresh workflow decides whether to commit with `git diff --quiet --
// data/`. ingest used to stamp a fresh fetchedAt on every run, which nothing
// reads, so data/ differed every night: it committed and redeployed the whole
// container daily over a byte-identical site, and a real Microsoft change was
// indistinguishable from a no-op in the log.
//
// This mirrors the rule ingest.mjs applies. Kept as a test because the
// consequence of it silently reverting is a daily deploy nobody notices.
const datasetMoved = (previous, next) =>
  !previous ||
  previous.datasetHash !== next.datasetHash ||
  previous.document?.lastUpdated !== next.document?.lastUpdated ||
  previous.document?.msDate !== next.document?.msDate;

const meta = (over = {}) => ({
  datasetHash: 'sha256:abc',
  document: { lastUpdated: '2026-08-19', msDate: '2026-08-18' },
  fetchedAt: '2026-08-23T05:46:41.443Z',
  ...over,
});

test('a run that changed nothing but the clock does not count as a change', () => {
  const before = meta();
  const after = meta({ fetchedAt: '2026-08-24T05:46:41.443Z' });
  assert.equal(datasetMoved(before, after), false);
});

test('a prose-only upstream edit does not count either', () => {
  // It moves the source file's hash and byte count while changing no licensing
  // fact, and the build plan is explicit that it must not cause a redeploy.
  const before = meta({ sources: { markdown: { contentHash: 'sha256:aaa', bytes: 880000 } } });
  const after = meta({ sources: { markdown: { contentHash: 'sha256:bbb', bytes: 880123 } } });
  assert.equal(datasetMoved(before, after), false);
});

test('a real data change does count', () => {
  assert.equal(datasetMoved(meta(), meta({ datasetHash: 'sha256:xyz' })), true);
});

test('either of Microsoft own document dates moving counts', () => {
  assert.equal(datasetMoved(meta(), meta({ document: { lastUpdated: '2026-09-01', msDate: '2026-08-18' } })), true);
  assert.equal(datasetMoved(meta(), meta({ document: { lastUpdated: '2026-08-19', msDate: '2026-09-01' } })), true);
});

test('a first run with nothing committed always writes', () => {
  assert.equal(datasetMoved(null, meta()), true);
});
