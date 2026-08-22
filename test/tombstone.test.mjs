import test from 'node:test';
import assert from 'node:assert/strict';
import { renderTombstonePage } from '../src/render/page-static.mjs';
import { assignSlugs, emptyRegistry } from '../src/ingest/slug-registry.mjs';

const meta = { document: { lastUpdated: '2026-08-19' } };
const assets = { styles: '/assets/s.css', app: '/assets/a.js', filter: '/assets/f.js', search: '/assets/q.js' };

const render = (over = {}) =>
  renderTombstonePage({
    kind: 'sku',
    slug: 'mcosms2',
    guid: 'd4009785-b899-4cab-97b6-d06a7c799507',
    lastKnown: { name: 'Skype for Business PSTN Domestic and International Calling', technical: 'MCOSMS2' },
    retiredOn: '2026-08-20',
    firstSeen: '2026-08-18',
    meta,
    assets,
    ...over,
  });

/* ---------- the registry remembers what went ---------- */

test('every entry records what it was called, ready for the day it vanishes', () => {
  const entities = [{ guid: 'g-1', base: 'SPE_E5', disambiguator: 'Microsoft 365 E5' }];
  const { registry } = assignSlugs(entities, emptyRegistry(), 'sku', { firstSeen: '2026-08-01' });
  assert.deepEqual(registry.sku['g-1'].lastKnown, { name: 'Microsoft 365 E5', technical: 'SPE_E5' });
});

test('retiring carries the last known identity forward, since nothing else holds it', () => {
  const entities = [{ guid: 'g-1', base: 'MCOSMS2', disambiguator: 'Skype for Business PSTN' }];
  const first = assignSlugs(entities, emptyRegistry(), 'sku', { firstSeen: '2026-08-01' });
  // Gone from upstream on the next run.
  const second = assignSlugs([], first.registry, 'sku', { firstSeen: '2026-08-20' });
  const entry = second.registry.sku['g-1'];
  assert.equal(entry.retired, true);
  assert.equal(entry.retiredOn, '2026-08-20');
  assert.equal(entry.retiredReason, 'absent-upstream');
  assert.deepEqual(entry.lastKnown, { name: 'Skype for Business PSTN', technical: 'MCOSMS2' });
  assert.equal(entry.slug, 'mcosms2', 'and the slug is still reserved');
});

test('a hand-set correction reason is never overwritten by the automatic one', () => {
  // The phantom service plan case. A stray SKU GUID in Microsoft's
  // friendly-names column invented it, we withdrew it, and a later run must
  // not relabel that as Microsoft having retired something.
  const registry = emptyRegistry();
  registry.servicePlan['g-x'] = {
    slug: 'microsoft-sales-copilot', firstSeen: '2026-08-18',
    retired: true, retiredOn: '2026-08-19', retiredReason: 'correction', lastKnown: null,
  };
  const { registry: next } = assignSlugs([], registry, 'servicePlan', { firstSeen: '2026-08-25' });
  assert.equal(next.servicePlan['g-x'].retiredReason, 'correction');
  assert.equal(next.servicePlan['g-x'].retiredOn, '2026-08-19', 'and the original date stands');
});

test('an entity that comes back clears the retirement completely', () => {
  const registry = emptyRegistry();
  registry.sku['g-1'] = {
    slug: 'mcosms2', firstSeen: '2026-08-01',
    retired: true, retiredOn: '2026-08-20', retiredReason: 'absent-upstream',
    lastKnown: { name: 'Old name', technical: 'MCOSMS2' },
  };
  const { registry: next } = assignSlugs(
    [{ guid: 'g-1', base: 'MCOSMS2', disambiguator: 'New name' }],
    registry, 'sku', { firstSeen: '2026-08-25' }
  );
  const entry = next.sku['g-1'];
  assert.equal(entry.retired, false);
  assert.equal(entry.retiredOn, null);
  assert.equal(entry.retiredReason, null, 'a stale reason would outlive the retirement it explained');
  assert.deepEqual(entry.lastKnown, { name: 'New name', technical: 'MCOSMS2' });
});

/* ---------- the page ---------- */

test('the page names what it commemorates and when it went', () => {
  const page = render();
  assert.match(page, /<h1>Skype for Business PSTN Domestic and International Calling<\/h1>/);
  assert.ok(page.includes('MCOSMS2'));
  assert.ok(page.includes('d4009785-b899-4cab-97b6-d06a7c799507'));
  assert.match(page, /removed this SKU from its licensing reference/);
  assert.ok(page.includes('2026-08-20'));
});

test('"Retired" survives title truncation, because it is the load-bearing word', () => {
  // The last known name alone is 57 characters, so an appended "(retired)"
  // was being cut off entirely.
  const title = /<title>([^<]*)<\/title>/.exec(render())[1];
  assert.ok(title.startsWith('Retired:'), title);
  assert.ok(title.length <= 60, `title is ${title.length} chars`);
});

test('it is canonical to its own URL, not to a page that no longer exists', () => {
  assert.match(render(), /rel="canonical" href="https:\/\/sku2name\.com\/sku\/mcosms2"/);
});

test('it does not tell search engines to forget it', () => {
  const page = render();
  assert.ok(!/noindex/.test(page), 'the content is real and answers the query');
});

test('a service plan tombstone uses service plan wording', () => {
  const page = render({ kind: 'servicePlan', slug: 'gone_plan', lastKnown: { name: 'Gone Plan', technical: 'GONE_PLAN' } });
  assert.match(page, /removed this service plan from its licensing reference/);
  assert.ok(page.includes('/service-plan/gone_plan'));
});

test('it still renders when only a technical name was ever recorded', () => {
  const page = render({ lastKnown: { name: null, technical: 'MCOSMS2' } });
  assert.match(page, /<h1>MCOSMS2<\/h1>/);
});

/* ---------- reclassified, not removed ---------- */

// MCOSMS2 verbatim. It was a SKU in Microsoft's markdown for about a
// fortnight, from 3 to 19 August 2026, and is now a service plan inside
// MCOPSTN2 carrying the very same GUID. "Microsoft removed this" is false
// there, and where the identifier went is the useful answer.
const reclassified = {
  kind: 'servicePlan',
  href: '/service-plan/mcosms2',
  name: 'DOMESTIC AND INTERNATIONAL CALLING PLAN',
};

test('a reclassified identifier says where it went, not that it was removed', () => {
  const page = render({ nowPublishedAs: reclassified });
  assert.match(page, /no longer publishes this as a SKU/);
  assert.ok(!/removed this SKU from its licensing reference/.test(page), 'that claim would be false');
  assert.ok(page.includes('/service-plan/mcosms2'), 'and it links to what the GUID is now');
  assert.ok(page.includes('DOMESTIC AND INTERNATIONAL CALLING PLAN'));
});

test('the chip and title follow the same distinction', () => {
  const page = render({ nowPublishedAs: reclassified });
  assert.match(page, /chip-retired">No longer a SKU</);
  const title = /<title>([^<]*)<\/title>/.exec(page)[1];
  assert.ok(title.startsWith('No longer a SKU'), title);
  assert.ok(title.length <= 60);
});

test('a reclassified page does not tell anyone to reassign anything', () => {
  const page = render({ nowPublishedAs: reclassified });
  assert.match(page, /Nothing needs to be reassigned/);
  assert.ok(
    !/publishes no replacement mapping/.test(page),
    'there plainly is a replacement, so the withdrawal wording must not appear'
  );
});

test('a genuine withdrawal keeps the original wording', () => {
  const page = render();
  assert.match(page, /removed this SKU from its licensing reference/);
  assert.match(page, /publishes no replacement mapping/);
  assert.ok(!/No longer a SKU/.test(page));
});
