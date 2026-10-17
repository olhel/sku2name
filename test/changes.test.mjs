import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPublishable,
  describe as describeEvent,
  groupByDate,
  renderChangesPage,
  netChanges,
} from '../src/render/page-changes.mjs';

const ev = (over) => ({ date: '2026-08-19', type: 'sku-added', guid: 'g1', id: 'SPE_E5', name: 'Microsoft 365 E5', ...over });

/* ---------- what never reaches the page ---------- */

// In September 2022 Microsoft retitled 90 SKUs from ALL CAPS to Title Case in
// one editorial pass. 231 of the 1,754 events are of that kind, and publishing
// them would bury the real changes and read as machine-generated.
test('editorial retitlings are not published', () => {
  assert.equal(isPublishable(ev({ type: 'sku-retitled' })), false);
  assert.equal(isPublishable(ev({ type: 'plan-retitled' })), false);
  assert.equal(isPublishable(ev({ type: 'sku-renamed' })), true);
  assert.equal(isPublishable(ev({ type: 'plan-renamed' })), true);
});

/* ---------- how each event reads ---------- */

test('every published event type has wording', () => {
  for (const type of ['sku-added', 'sku-removed', 'sku-renamed', 'sku-to-plan', 'sku-from-plan', 'plan-added', 'plan-removed', 'plan-renamed']) {
    const shape = describeEvent(ev({ type }));
    assert.ok(shape && shape.label, type);
    assert.ok(shape.group === 'sku' || shape.group === 'plan', type);
  }
});

// MCOPSTN_5 was documented from March 2021, removed in May 2024, came back in
// March 2026, went again that August and returned weeks later. Calling the
// last of those "Added" would contradict the "First documented" line on its
// own page.
test('a SKU that was documented before is said to have returned', () => {
  assert.equal(describeEvent(ev({ date: '2026-08-19' }), '2021-03-17').label, 'Returned');
  assert.equal(describeEvent(ev({ date: '2026-08-19' }), '2026-08-19').label, 'Added');
  assert.equal(describeEvent(ev({ date: '2026-08-19' }), undefined).label, 'Added');
});

test('a reclassification reads as what it is, not as a removal', () => {
  assert.equal(describeEvent(ev({ type: 'sku-to-plan' })).label, 'Became a service plan');
  assert.equal(describeEvent(ev({ type: 'sku-from-plan' })).label, 'Became a SKU');
});

/* ---------- ordering ---------- */

test('days run newest first', () => {
  const days = groupByDate([
    ev({ date: '2021-05-21', guid: 'a' }),
    ev({ date: '2026-08-19', guid: 'b' }),
    ev({ date: '2023-12-20', guid: 'c' }),
  ]);
  assert.deepEqual(days.map((d) => d.date), ['2026-08-19', '2023-12-20', '2021-05-21']);
});

// Service plan events outnumber SKU events 54 to 46, so a flat list would bury
// the headline on any busy day.
test('within a day, SKUs come before service plans', () => {
  const [day] = groupByDate([
    ev({ type: 'plan-added', guid: 'p1', name: 'Aaa Plan' }),
    ev({ type: 'sku-added', guid: 's1', name: 'Zzz SKU' }),
  ]);
  assert.deepEqual(day.items.map((i) => i.group), ['sku', 'plan']);
});

test('events of the same kind are ordered by name, not by input order', () => {
  const [day] = groupByDate([
    ev({ guid: 'b', name: 'Zebra' }),
    ev({ guid: 'a', name: 'Alpha' }),
  ]);
  assert.deepEqual(day.items.map((i) => i.name), ['Alpha', 'Zebra']);
});

test('an unpublishable event is dropped rather than emptying its day', () => {
  const days = groupByDate([
    ev({ date: '2022-09-01', type: 'sku-retitled', guid: 'a' }),
    ev({ date: '2022-09-01', type: 'sku-added', guid: 'b', name: 'Real' }),
  ]);
  assert.equal(days.length, 1);
  assert.equal(days[0].items.length, 1);
});

/* ---------- the page ---------- */

const meta = { document: { lastUpdated: '2026-08-19' } };
const assets = { styles: '/a.css', app: '/a.js', filter: '/f.js', search: '/s.js' };
const years = [{ year: '2026', total: 78 }, { year: '2025', total: 110 }];

test('a row links to the entity when it still has a page, and reads plainly when not', () => {
  const days = groupByDate([ev({ guid: 'live' }), ev({ guid: 'gone', name: 'Vanished Thing' })]);
  const page = renderChangesPage({
    year: null, days, total: 2, years,
    resolve: (guid) => (guid === 'live' ? { href: '/sku/spe_e5' } : null),
    meta, assets,
  });
  assert.match(page, /href="\/sku\/spe_e5"/);
  assert.match(page, /Vanished Thing/);
  assert.ok(!/href="null"|href="undefined"/.test(page), 'never a broken link');
});

test('a renamed row shows what it is now and what it was', () => {
  const days = groupByDate([
    ev({ type: 'sku-renamed', from: 'Office 365 Advanced Threat Protection', to: 'Microsoft Defender for Office 365' }),
  ]);
  const page = renderChangesPage({ year: null, days, total: 1, years, resolve: () => null, meta, assets });
  assert.match(page, /Microsoft Defender for Office 365/);
  assert.match(page, /was Office 365 Advanced Threat Protection/);
});

test('a year page is canonical to itself and says which year it is', () => {
  const page = renderChangesPage({ year: '2023', days: [], total: 0, years, resolve: () => null, meta, assets });
  assert.match(page, /rel="canonical" href="https:\/\/sku2name\.com\/changes\/2023\/"/);
  assert.match(page, /licensing changes in 2023/i);
});

test('an empty period says so rather than rendering a bare heading', () => {
  const page = renderChangesPage({ year: '2020', days: [], total: 0, years, resolve: () => null, meta, assets });
  assert.match(page, /no changes in this period/i);
});

test('the page states that dates are documentation dates', () => {
  // Whitespace-insensitive: the sentence wraps differently as the copy moves,
  // and a test that breaks on a line break is testing the wrong thing.
  // The distinction matters: these are the days Microsoft's reference changed,
  // not the days products launched or were withdrawn.
  const page = renderChangesPage({ year: null, days: [], total: 0, years, resolve: () => null, meta, assets });
  assert.match(page, /not\s+necessarily\s+when\s+a\s+product\s+launched/i);
});

/* ---------- net change, not edit churn ---------- */

// The history is reconstructed from the markdown alone, but the site merges
// the markdown with the CSV. So a SKU dropping out of the markdown while the
// CSV still lists it changes nothing here: the page stays up, because the
// merge is a union. Measured on real data, 77 of 81 removal events are of
// entities that are live right now, and 78 are round trips, half of them
// lasting a single day.
test('a removal that was later reversed is not published, nor is the return', () => {
  const events = [
    ev({ date: '2026-08-03', type: 'sku-removed', guid: 'g1', name: 'Marketing App' }),
    ev({ date: '2026-08-19', type: 'sku-added', guid: 'g1', name: 'Marketing App' }),
  ];
  assert.deepEqual(netChanges(events), []);
});

test('a removal that stuck is still published', () => {
  const events = [ev({ date: '2023-05-03', type: 'sku-removed', guid: 'gone', name: 'Teams Premium' })];
  assert.equal(netChanges(events).length, 1);
});

test('a first appearance survives, and only the re-addition is cancelled', () => {
  const events = [
    ev({ date: '2021-03-17', type: 'sku-added', guid: 'g1' }),
    ev({ date: '2024-05-06', type: 'sku-removed', guid: 'g1' }),
    ev({ date: '2026-03-17', type: 'sku-added', guid: 'g1' }),
  ];
  const net = netChanges(events);
  assert.equal(net.length, 1);
  assert.equal(net[0].date, '2021-03-17', 'the original addition is the real event');
});

// MCOPSTN_5 verbatim: added, removed, added, removed, added.
test('repeated cycles net out, each removal cancelling the next return', () => {
  const events = [
    ev({ date: '2021-03-17', type: 'sku-added', guid: 'g1' }),
    ev({ date: '2024-05-06', type: 'sku-removed', guid: 'g1' }),
    ev({ date: '2026-03-17', type: 'sku-added', guid: 'g1' }),
    ev({ date: '2026-08-03', type: 'sku-removed', guid: 'g1' }),
    ev({ date: '2026-08-19', type: 'sku-added', guid: 'g1' }),
  ];
  assert.deepEqual(netChanges(events).map((e) => e.date), ['2021-03-17']);
});

test('cancelling is per GUID, so unrelated entities do not interfere', () => {
  const events = [
    ev({ date: '2026-08-03', type: 'sku-removed', guid: 'a', name: 'A' }),
    ev({ date: '2026-08-19', type: 'sku-added', guid: 'b', name: 'B' }),
  ];
  assert.equal(netChanges(events).length, 2);
});

test('renames are never cancelled', () => {
  const events = [
    ev({ date: '2026-08-03', type: 'sku-removed', guid: 'g1' }),
    ev({ date: '2026-08-10', type: 'sku-renamed', guid: 'g1', from: 'A', to: 'B' }),
    ev({ date: '2026-08-19', type: 'sku-added', guid: 'g1' }),
  ];
  assert.deepEqual(netChanges(events).map((e) => e.type), ['sku-renamed']);
});

/* ---------- telling a SKU from a service plan ---------- */

// Without this the row says "Renamed: Microsoft Teams Calling Plan
// pay-as-you-go" and the reader cannot tell which of the two things it is
// without clicking through. Plans outnumber SKUs in the feed, so it is not a
// rare ambiguity.
test('each row says whether it is a SKU or a service plan', () => {
  const days = groupByDate([
    ev({ type: 'sku-renamed', guid: 's1', from: 'A', to: 'B' }),
    ev({ type: 'plan-renamed', guid: 'p1', from: 'C', to: 'D' }),
  ]);
  const page = renderChangesPage({ year: null, days, total: 2, years, resolve: () => null, meta, assets });
  assert.match(page, /class="opt-badge">SKU</);
  assert.match(page, /class="opt-badge">PLAN</);
});

test('the badge follows the event kind, not the wording', () => {
  // "Became a service plan" is a SKU event: the row is about the thing that
  // stopped being a SKU, so it must not be badged PLAN.
  const [day] = groupByDate([ev({ type: 'sku-to-plan', guid: 'g1' })]);
  assert.equal(day.items[0].group, 'sku');
});

test('the date band spans every column', () => {
  const days = groupByDate([ev({})]);
  const page = renderChangesPage({ year: null, days, total: 1, years, resolve: () => null, meta, assets });
  const colspan = /<th scope="rowgroup" colspan="(\d+)"/.exec(page)[1];
  const columns = (page.match(/<th scope="col"/g) || []).length;
  assert.equal(Number(colspan), columns, 'a short band would leave a gap in the row');
});

/* ---------- the sitewide footer ---------- */

test('the footer carries the change count and links to it', async () => {
  const { renderPage } = await import('../src/render/layout.mjs');
  const page = renderPage({
    title: 'x', description: 'x', path: '/', body: '', assets,
    syncedLabel: '19 Aug 2026',
    history: { trackedFrom: '2021-03-17', recentCount: 51 },
  });
  assert.match(page, /Microsoft made\s*<a href="\/changes\/">51 changes in the last 12 months<\/a>/);
});

test('one change is not "1 changes"', async () => {
  const { renderPage } = await import('../src/render/layout.mjs');
  const page = renderPage({
    title: 'x', description: 'x', path: '/', body: '', assets,
    syncedLabel: '19 Aug 2026', history: { recentCount: 1 },
  });
  assert.match(page, /1 change in the last 12 months/);
});

test('a quiet year says nothing rather than advertising zero', async () => {
  const { renderPage } = await import('../src/render/layout.mjs');
  for (const history of [{ recentCount: 0 }, null]) {
    const page = renderPage({
      title: 'x', description: 'x', path: '/', body: '', assets,
      syncedLabel: '19 Aug 2026', history,
    });
    assert.ok(!/in the last 12 months/.test(page), JSON.stringify(history));
    assert.match(page, /updated 19 Aug 2026 and checked daily/, 'the date line still renders');
  }
});

/* ---------- which date the site claims ---------- */

// Microsoft edited the reference on 29 September 2026 without bumping its own
// "last updated" note, so every page said "synced 19 Aug 2026" while carrying
// data from a month later. The site's date is when its data last changed.
test('the data date is when the data last changed, not Microsoft\'s note', async () => {
  const { dataUpdatedIso } = await import('../src/render/layout.mjs');
  const meta = {
    fetchedAt: '2026-09-30T11:11:20.603Z',
    document: { lastUpdated: '2026-08-19', msDate: '2026-08-18' },
  };
  assert.equal(dataUpdatedIso(meta), '2026-09-30');
});

test('a dataset written before fetchedAt existed falls back to Microsoft\'s note', async () => {
  const { dataUpdatedIso } = await import('../src/render/layout.mjs');
  assert.equal(dataUpdatedIso({ document: { lastUpdated: '2026-08-19' } }), '2026-08-19');
  assert.equal(dataUpdatedIso({}), null);
  assert.equal(dataUpdatedIso(null), null);
});

test('the provenance line on every SKU and plan page uses the same date', async () => {
  const { provenance } = await import('../src/render/components.mjs');
  const line = String(provenance({
    fetchedAt: '2026-09-30T11:11:20.603Z',
    document: { lastUpdated: '2026-08-19' },
  }));
  assert.match(line, /updated <time datetime="2026-09-30">30 Sep 2026<\/time>/);
  assert.ok(!/19 Aug 2026/.test(line), 'Microsoft\'s note must not leak into the provenance line');
});

/* ---------- sitemap lastmod ---------- */

test('each URL gets the date it last actually changed', async () => {
  const { renderSitemaps } = await import('../src/render/sitemap.mjs');
  const out = renderSitemaps({
    skus: [{ stringId: 'A', slug: 'a' }, { stringId: 'B', slug: 'b' }],
    servicePlans: [],
    meta: { document: { lastUpdated: '2026-08-19' } },
    extraPaths: ['/changes/2021/'],
    lastmodByPath: new Map([['/sku/a', '2021-03-17'], ['/changes/2021/', '2021-11-01']]),
  });
  assert.match(out['sitemap-skus.xml'], /<loc>[^<]*\/sku\/a<\/loc>\s*<lastmod>2021-03-17</);
  // Unknown paths fall back to the sync date rather than being left bare.
  assert.match(out['sitemap-skus.xml'], /<loc>[^<]*\/sku\/b<\/loc>\s*<lastmod>2026-08-19</);
  assert.match(out['sitemap-pages.xml'], /<lastmod>2021-11-01</);
});

// Stamping one date on all 1,433 URLs every sync says every page changed
// today, which teaches Google the signal is worthless. It was doing exactly
// that before the history existed to date them from.
test('a whole sitemap does not collapse to a single date', async () => {
  const { renderSitemaps } = await import('../src/render/sitemap.mjs');
  const out = renderSitemaps({
    skus: [{ stringId: 'A', slug: 'a' }, { stringId: 'B', slug: 'b' }],
    servicePlans: [],
    meta: { document: { lastUpdated: '2026-08-19' } },
    extraPaths: [],
    lastmodByPath: new Map([['/sku/a', '2021-03-17'], ['/sku/b', '2024-01-19']]),
  });
  const dates = [...out['sitemap-skus.xml'].matchAll(/<lastmod>([^<]+)</g)].map((m) => m[1]);
  assert.equal(new Set(dates).size, 2);
});

test('a page never claims to have changed after the data it is built from', async () => {
  const { renderSitemaps } = await import('../src/render/sitemap.mjs');
  const out = renderSitemaps({
    skus: [{ stringId: 'A', slug: 'a' }],
    servicePlans: [],
    meta: { document: { lastUpdated: '2026-08-19' } },
    extraPaths: [],
    lastmodByPath: new Map([['/sku/a', '2099-01-01']]),
  });
  assert.match(out['sitemap-skus.xml'], /<lastmod>2026-08-19</);
});

test('the index entry carries the newest date inside each child', async () => {
  const { renderSitemaps } = await import('../src/render/sitemap.mjs');
  const out = renderSitemaps({
    skus: [{ stringId: 'A', slug: 'a' }, { stringId: 'B', slug: 'b' }],
    servicePlans: [],
    meta: { document: { lastUpdated: '2026-08-19' } },
    extraPaths: [],
    lastmodByPath: new Map([['/sku/a', '2021-03-17'], ['/sku/b', '2024-01-19']]),
  });
  assert.match(out['sitemap.xml'], /sitemap-skus\.xml<\/loc>\s*<lastmod>2024-01-19</);
});

/* ---------- Dataset structured data ---------- */

// Search Console reported "missing field license" on /data/ on 21 August 2026.
// Recommended rather than required, but a dataset should say what may be done
// with it, and this one has an unambiguous answer.
test('the Dataset markup states its licence, price and version', async () => {
  const { renderDataPage } = await import('../src/render/page-static.mjs');
  const page = renderDataPage({
    meta: {
      document: { lastUpdated: '2026-08-19' },
      datasetHash: 'sha256:5c62b44e5b01a16ce260fc50c528b2262',
      sources: { markdown: { url: 'https://example.com/a.md' }, csv: { url: 'https://example.com/b.csv' } },
    },
    assets,
    counts: { skus: 620, servicePlans: 797, edges: 6000, plansWithAliases: 180, plansWithoutFriendlyName: 4 },
  });
  const blocks = [...page.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1]));
  const flat = blocks.flatMap((b) => (Array.isArray(b) ? b : b['@graph'] || [b]));
  const dataset = flat.find((entry) => entry['@type'] === 'Dataset');
  assert.ok(dataset, 'the Dataset block exists');
  assert.equal(dataset.license, 'https://opensource.org/license/mit');
  assert.equal(dataset.isAccessibleForFree, true);
  assert.equal(dataset.version, '5c62b44e5b01a16c', 'the dataset hash, not a build timestamp');
});
