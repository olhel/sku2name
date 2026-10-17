#!/usr/bin/env node
// data/ -> dist/
//
// Always a full rebuild. Roughly 1,400 small files write in a couple of
// seconds and this runs at image build time, not per request, so an
// incremental cache would buy seconds while adding a real correctness risk:
// adding one SKU changes the reverse-index fan-out on up to a hundred plan
// pages.
//
// Determinism is a hard requirement. No Date.now(), no new Date(), no Intl,
// no localeCompare anywhere in a render path. Two builds of the same data must
// be byte-identical, which is asserted by the test suite.

import { readFile, writeFile, mkdir, rm, readdir, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildReverseIndex } from '../src/ingest/normalize.mjs';
import { renderTokensCss } from '../src/render/tokens.mjs';
import { shortHash } from '../src/lib/hash.mjs';
import { stripCssComments } from '../src/lib/css.mjs';
import { stripJsComments } from '../src/lib/js.mjs';
import { byCodeUnit } from '../src/lib/sort.mjs';
import { findSimilar } from '../src/lib/similar.mjs';
import { formatDate, dataUpdatedIso } from '../src/render/layout.mjs';
import { stableStringify, compactStringify } from '../src/lib/stable-json.mjs';
import { renderSkuPage, skuPath } from '../src/render/page-sku.mjs';
import { renderPlanPage, planPath, planHeading } from '../src/render/page-plan.mjs';
import { renderHomePage } from '../src/render/page-home.mjs';
import {
  renderBrowsePage,
  renderDisambiguationPage,
  renderTombstonePage,
  renderAboutPage,
  renderDataPage,
  renderLlmPage,
  render404Page,
  renderIdNotFoundPage,
} from '../src/render/page-static.mjs';
import { buildSearchIndexes } from '../src/render/search-index.mjs';
import { renderSitemaps } from '../src/render/sitemap.mjs';
import { renderChangesPage, groupByDate, isPublishable, netChanges } from '../src/render/page-changes.mjs';
import { renderRobots, renderLlmsTxt } from '../src/render/robots.mjs';
import { renderNoticeText } from '../src/render/attribution.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const DIST = join(ROOT, 'dist');


async function emit(relativePath, contents) {
  const target = join(DIST, relativePath);
  await mkdir(dirname(target), { recursive: true });
  // Write an explicit UTF-8 buffer so Windows never injects CRLF.
  await writeFile(target, Buffer.from(contents, 'utf8'));
}

async function copyDir(from, to) {
  if (!existsSync(from)) return;
  await mkdir(to, { recursive: true });
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory()) await copyDir(source, target);
    else await copyFile(source, target);
  }
}

/**
 * Content-hashed asset names, so the manual ?v= cache-busting the sibling
 * project maintains by hand cannot be forgotten on one of 1,400 pages.
 */
async function buildAssets() {
  const source = renderTokensCss() + '\n' + (await readFile(join(ROOT, 'src/styles/base.css'), 'utf8'));
  const css = stripCssComments(source);
  const manifest = {};

  const cssName = `styles.${shortHash(css)}.css`;
  await emit(`assets/${cssName}`, css);
  manifest.css = `/assets/${cssName}`;

  for (const [key, file] of [['app', 'app.js'], ['search', 'search.js'], ['filter', 'filter.js']]) {
    const source = stripJsComments(await readFile(join(ROOT, 'src/client', file), 'utf8'));
    const name = `${file.replace('.js', '')}.${shortHash(source)}.js`;
    await emit(`assets/${name}`, source);
    manifest[key] = `/assets/${name}`;
  }

  return manifest;
}


async function main() {
  const started = Date.now();

  const [skus, servicePlans, incompatibilityGroups, meta, history, slugRegistry] = await Promise.all([
    readFile(join(DATA, 'skus.json'), 'utf8').then(JSON.parse),
    readFile(join(DATA, 'service-plans.json'), 'utf8').then(JSON.parse),
    readFile(join(DATA, 'incompatibility-groups.json'), 'utf8').then(JSON.parse),
    readFile(join(DATA, 'source-meta.json'), 'utf8').then(JSON.parse),
    readFile(join(DATA, 'history.json'), 'utf8').then(JSON.parse).catch(() => null),
    readFile(join(DATA, 'slug-registry.json'), 'utf8').then(JSON.parse),
  ]);

  // Computed before anything renders, because the footer on all 1,433 pages
  // carries the count and links to /changes/. Deriving it here rather than
  // inside the changes block is what stops the two disagreeing.
  //
  // trackedFrom lets a page tell "first appeared on this date" apart from
  // "was already there when our history starts", true of 321 entities.
  //
  // The rolling window is measured back from the newest event rather than from
  // a clock, so the build stays deterministic and a quiet fortnight does not
  // silently empty the page.
  const changeEvents = history?.events?.length ? netChanges(history.events.filter(isPublishable)) : [];
  const newestChange = changeEvents.reduce((max, event) => (event.date > max ? event.date : max), '');
  const changeCutoff = newestChange
    ? `${Number(newestChange.slice(0, 4)) - 1}${newestChange.slice(4)}`
    : '';
  const recentChanges = changeEvents.filter((event) => event.date > changeCutoff);
  meta.history = history
    ? { trackedFrom: history.trackedFrom, recentCount: recentChanges.length }
    : null;

  await rm(DIST, { recursive: true, force: true });
  await copyDir(join(ROOT, 'public'), DIST);

  const assets = await buildAssets();

  const planById = new Map(servicePlans.map((plan) => [plan.planId, plan]));
  const skuById = new Map(skus.map((sku) => [sku.skuId, sku]));
  const reverse = buildReverseIndex(skus);
  const planSets = new Map(skus.map((sku) => [sku.skuId, new Set(sku.servicePlanIds)]));
  const counts = meta.counts;

  // Conflicts keyed by plan, so a plan page can show what it clashes with.
  const conflictsByPlan = new Map();
  for (const group of incompatibilityGroups) {
    for (const member of group.members) {
      const others = group.members.filter((other) => other.planId !== member.planId);
      if (others.length === 0) continue;
      conflictsByPlan.set(member.planId, {
        service: group.service,
        members: others.map((other) => ({
          name: other.name,
          slug: planById.get(other.planId)?.slug || null,
        })),
      });
    }
  }

  const pages = [];
  const disambiguationPaths = [];

  // --- SKU pages ---------------------------------------------------------
  for (const sku of skus) {
    const plans = sku.servicePlanIds
      .map((planId) => planById.get(planId))
      .filter(Boolean)
      .map((plan) => ({ ...plan, skuCount: (reverse.get(plan.planId) || []).length }))
      .sort((a, b) => byCodeUnit(a.friendlyName || a.technicalName, b.friendlyName || b.technicalName));

    const html = renderSkuPage({
      sku,
      plans,
      similar: findSimilar(sku, skus, planSets),
      meta,
      assets,
    });
    const path = skuPath(sku);
    await emit(`${path.slice(1)}.html`, html);
    pages.push({ path, html });
  }

  // --- service plan pages ------------------------------------------------
  for (const plan of servicePlans) {
    const owning = (reverse.get(plan.planId) || [])
      .map((skuId) => skuById.get(skuId))
      .filter(Boolean)
      .map((sku) => ({ ...sku, planCount: sku.servicePlanIds.length }))
      .sort((a, b) => byCodeUnit(a.productName, b.productName));

    const html = renderPlanPage({
      plan,
      skus: owning,
      conflicts: conflictsByPlan.get(plan.planId) || null,
      meta,
      assets,
    });
    const path = planPath(plan);
    await emit(`${path.slice(1)}.html`, html);
    pages.push({ path, html });
  }

  // --- disambiguation pages ----------------------------------------------
  for (const [kind, entries] of Object.entries(slugRegistry.disambiguation || {})) {
    for (const [slug, guids] of Object.entries(entries)) {
      const isSku = kind === 'sku';
      const rows = guids
        .map((guid) => {
          const record = isSku ? skuById.get(guid) : planById.get(guid);
          if (!record) return null;
          return {
            guid,
            href: isSku ? skuPath(record) : planPath(record),
            name: isSku ? record.productName : planHeading(record),
            technical: isSku ? record.stringId : record.technicalName,
          };
        })
        .filter(Boolean);
      if (rows.length < 2) continue;

      const html = renderDisambiguationPage({ slug, kind, entries: rows, meta, assets });
      const path = `/${isSku ? 'sku' : 'service-plan'}/${slug}`;
      disambiguationPaths.push(path);
      await emit(`${path.slice(1)}.html`, html);
      pages.push({ path, html });
    }
  }

  // --- tombstones --------------------------------------------------------
  // Entities Microsoft has withdrawn. Their slugs stay reserved forever, so
  // without this the URL 404s and both the indexed page and the answer to
  // "what was this" are lost. Only "absent-upstream" qualifies: a "correction"
  // is something we withdrew ourselves, and a page claiming Microsoft retired
  // it would be false. lastKnown is required because a tombstone that cannot
  // name what it commemorates is not worth serving.
  const tombstonePaths = [];
  for (const kind of ['sku', 'servicePlan']) {
    const entries = Object.entries(slugRegistry[kind] || {})
      .filter(([, record]) => record.retired && record.retiredReason === 'absent-upstream' && record.lastKnown)
      .sort(([a], [b]) => byCodeUnit(a, b));

    for (const [guid, record] of entries) {
      // Microsoft sometimes reclassifies rather than withdraws. MCOSMS2 was a
      // SKU for about a fortnight and is now a service plan inside MCOPSTN2,
      // carrying the very same GUID. Saying "Microsoft removed this" there
      // would be false, and where the identifier went is the most useful
      // thing the page can say, so look for a live entity holding the GUID.
      const liveSku = skuById.get(guid);
      const livePlan = planById.get(guid);
      const nowPublishedAs = liveSku
        ? { kind: 'sku', href: skuPath(liveSku), name: liveSku.productName }
        : livePlan
          ? { kind: 'servicePlan', href: planPath(livePlan), name: planHeading(livePlan) }
          : null;

      const html = renderTombstonePage({
        kind,
        slug: record.slug,
        guid,
        lastKnown: record.lastKnown,
        retiredOn: record.retiredOn,
        firstSeen: record.firstSeen,
        nowPublishedAs,
        meta,
        assets,
      });
      const path = `/${kind === 'sku' ? 'sku' : 'service-plan'}/${record.slug}`;
      tombstonePaths.push({ path, guid });
      await emit(`${path.slice(1)}.html`, html);
      pages.push({ path, html });
    }
  }

  // --- changes -------------------------------------------------------------
  const changePaths = [];
  if (history?.events?.length) {
    // A GUID can point at a live page, or at a tombstone if Microsoft withdrew
    // it, or at nothing when it never got a page of its own. All three happen,
    // so a row degrades to plain text rather than to a broken link.
    const tombstoneByGuid = new Map(tombstonePaths.map((entry) => [entry.guid, entry.path]));
    const resolve = (guid) => {
      const sku = skuById.get(guid);
      if (sku) return { href: skuPath(sku) };
      const plan = planById.get(guid);
      if (plan) return { href: planPath(plan) };
      const tombstone = tombstoneByGuid.get(guid);
      return tombstone ? { href: tombstone } : null;
    };

    const byYear = new Map();
    for (const event of changeEvents) {
      const year = event.date.slice(0, 4);
      if (!byYear.has(year)) byYear.set(year, []);
      byYear.get(year).push(event);
    }
    const years = [...byYear.entries()]
      .map(([year, list]) => ({ year, total: list.length }))
      .sort((a, b) => byCodeUnit(b.year, a.year));

    for (const [year, events] of [[null, recentChanges], ...byYear.entries()]) {
      const page = renderChangesPage({
        year,
        days: groupByDate(events, history.firstSeen),
        total: events.length,
        years,
        resolve,
        meta,
        assets,
      });
      const path = year ? `/changes/${year}/` : '/changes/';
      changePaths.push(path);
      await emitPage(path, page, pages);
    }
  }

  // --- browse ------------------------------------------------------------
  const skuItems = skus
    .map((sku) => ({
      href: skuPath(sku),
      name: sku.productName,
      technical: sku.stringId,
    }))
    .sort((a, b) => byCodeUnit(a.name, b.name));

  const planItems = servicePlans
    .map((plan) => ({
      href: planPath(plan),
      name: planHeading(plan),
      technical: plan.technicalName,
    }))
    .sort((a, b) => byCodeUnit(a.name, b.name));

  await emitPage('/browse/skus/', renderBrowsePage({ kind: 'sku', items: skuItems, meta, assets, counts }), pages);
  await emitPage('/browse/service-plans/', renderBrowsePage({ kind: 'plan', items: planItems, meta, assets, counts }), pages);

  // --- search indexes ----------------------------------------------------
  const indexes = buildSearchIndexes({ skus, servicePlans, reverse });
  const idxName = `idx.${shortHash(indexes.main)}.json`;
  const guidName = `guid.${shortHash(indexes.guid)}.json`;
  await emit(`s/${idxName}`, indexes.main);
  await emit(`s/${guidName}`, indexes.guid);
  const searchMeta = `<meta name="search-index" content="/s/${idxName}" />\n<meta name="guid-index" content="/s/${guidName}" />\n<link rel="preload" as="fetch" href="/s/${idxName}" crossorigin="anonymous" />`;

  // --- home and static pages ---------------------------------------------

  const home = renderHomePage({ meta, assets, counts }).replace(
    '</head>',
    `${searchMeta}\n</head>`
  );
  await emitPage('/', home, pages, 'index.html');
  await emitPage('/about/', renderAboutPage({ meta, assets, counts }), pages);
  await emitPage('/data/', renderDataPage({ meta, assets, counts }), pages);

  // Worked examples come from the real dataset rather than being written out,
  // so the page cannot drift from what the site actually serves.
  const exampleSku = skus.find((x) => x.stringId === 'SPE_E5') || skus[0];
  const examplePlanRecord =
    servicePlans.find((x) => x.technicalName === 'EXCHANGE_S_ENTERPRISE') || servicePlans[0];
  const examplePlan = {
    ...examplePlanRecord,
    skuCount: (reverse.get(examplePlanRecord.planId) || []).length,
  };
  await emitPage('/llm/', renderLlmPage({
    meta, assets, counts,
    examples: { sku: exampleSku, plan: examplePlan },
  }), pages);

  // 404 and the GUID-miss template are served by Express, never crawled.
  await emit('404.html', render404Page({ meta, assets, counts }).replace('</head>', `${searchMeta}\n</head>`));
  await emit('id-not-found.html', renderIdNotFoundPage({ meta, assets }));

  // --- machine-readable ---------------------------------------------------
  await emit('data/skus.json', stableStringify(skus));
  await emit('data/service-plans.json', stableStringify(servicePlans));
  await emit('data/source-meta.json', stableStringify(meta));
  // MIT requires the notice to travel with substantial portions of the work.
  await emit('data/NOTICE.txt', renderNoticeText({ updatedLabel: formatDate(dataUpdatedIso(meta)) }));
  await emit('data/id-map.json', compactStringify(buildIdMap({ skus, servicePlans, tombstonePaths })));

  // When each URL last actually changed, from the reconstructed history.
  // Deterministic, since every date comes from committed data rather than a
  // clock, and honest: a SKU untouched since 2021 says 2021.
  const lastmodByPath = new Map();
  if (history?.events?.length) {
    const latestByGuid = new Map(Object.entries(history.firstSeen || {}));
    for (const event of history.events) {
      const known = latestByGuid.get(event.guid);
      if (!known || event.date > known) latestByGuid.set(event.guid, event.date);
    }
    for (const sku of skus) {
      const date = latestByGuid.get(sku.skuId);
      if (date) lastmodByPath.set(skuPath(sku), date);
    }
    for (const plan of servicePlans) {
      const date = latestByGuid.get(plan.planId);
      if (date) lastmodByPath.set(planPath(plan), date);
    }
    for (const entry of tombstonePaths) {
      const date = latestByGuid.get(entry.guid);
      if (date) lastmodByPath.set(entry.path, date);
    }
    // A year archive last changed when its newest event landed, so
    // /changes/2021/ stops claiming it changed this morning.
    const newestIn = (list) => list.map((e) => e.date).sort().pop();
    if (changeEvents.length) {
      lastmodByPath.set('/changes/', newestIn(changeEvents));
      const byYearDate = new Map();
      for (const event of changeEvents) {
        const year = event.date.slice(0, 4);
        const known = byYearDate.get(year);
        if (!known || event.date > known) byYearDate.set(year, event.date);
      }
      for (const [year, date] of byYearDate) lastmodByPath.set(`/changes/${year}/`, date);
    }
  }

  const canonicalPaths = pages.map((page) => page.path);
  for (const [name, xml] of Object.entries(renderSitemaps({ skus, servicePlans, meta, extraPaths: ['/', '/browse/skus/', '/browse/service-plans/', '/about/', '/data/', '/llm/', ...disambiguationPaths, ...tombstonePaths.map((t) => t.path), ...changePaths], lastmodByPath }))) {
    await emit(name, xml);
  }
  await emit('robots.txt', renderRobots());
  await emit('llms.txt', renderLlmsTxt({ counts, meta }));

  console.log(
    `Built ${pages.length} pages in ${Date.now() - started} ms ` +
      `(${skus.length} SKUs, ${servicePlans.length} plans, ${canonicalPaths.length} canonical URLs)`
  );
}

async function emitPage(path, html, pages, filename = null) {
  const relative = filename ? join(path.slice(1), filename) : `${path.slice(1)}index.html`;
  await emit(relative, html);
  pages.push({ path, html });
}

/**
 * guid -> canonical path, consumed by the Express /id/:guid route.
 * Aliases and String IDs resolve too, so /id/EXCHANGE_S_ENTERPRISE works.
 */
function buildIdMap({ skus, servicePlans, tombstonePaths = [] }) {
  const guid = {};
  const alias = {};
  const key = (value) => String(value).toLowerCase().replace(/[\s_-]+/g, '');

  for (const sku of skus) {
    const path = skuPath(sku);
    guid[sku.skuId] = path;
    if (sku.stringId) alias[key(sku.stringId)] = path;
    for (const name of sku.aliases?.stringId || []) alias[key(name)] = path;
  }
  for (const plan of servicePlans) {
    const path = planPath(plan);
    guid[plan.planId] = path;
    if (plan.technicalName) alias[key(plan.technicalName)] = path;
    for (const name of plan.aliases?.technical || []) alias[key(name)] = path;
  }
  // Retired GUIDs resolve to their tombstone, but never at the expense of a
  // live entity. A reclassified identifier is held by both a tombstone and the
  // thing it became, and someone pasting that GUID wants what it is now.
  for (const entry of tombstonePaths) {
    if (!guid[entry.guid]) guid[entry.guid] = entry.path;
  }
  return { guid, alias };
}

main().catch((error) => {
  console.error(`BUILD FAILED: ${error.message}`);
  console.error(error.stack);
  process.exit(1);
});
