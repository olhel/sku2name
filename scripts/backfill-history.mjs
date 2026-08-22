#!/usr/bin/env node
// Reconstruct Microsoft's licensing history from the markdown's git history.
//
// Microsoft publishes no changelog for the licensing reference. The markdown
// half of it lives in a public repo with 274 commits going back to October
// 2020, so the changelog can be reconstructed by replaying them.
//
// Run locally, never in CI. It fetches a few hundred revisions of an 880 KB
// file.
//
//   node scripts/backfill-history.mjs              full run, writes data/history.json
//   node scripts/backfill-history.mjs --dry-run    report only
//   node scripts/backfill-history.mjs --since 2023-01-01
//
// Revisions are cached under tmp/history-cache/, so a second run costs nothing.
//
// Four things this gets right, each learned the hard way:
//
//   Every revision is parsed with TODAY'S parser. Diffing our own committed
//   data instead would conflate "Microsoft changed something" with "we changed
//   how we pick names", and on 21 August 2026 that difference was 54 names.
//
//   Cosmetic renames are separated from real ones. In September 2022 Microsoft
//   retitled 90 SKUs from ALL CAPS to Title Case in one editorial pass.
//   Measured over the whole range, 231 of the 494 renames are case, dash style
//   or spacing alone, and publishing those would bury the 263 that matter.
//
//   Revisions producing an identical dataset collapse. Most commits to this
//   file are metadata or prose and change no licensing fact at all.
//
//   Commit level, not monthly. MCOSMS2 was a SKU for sixteen days in August
//   2026 before Microsoft reclassified it as a service plan. A month-end
//   sample never saw it, and it is the only example of that event we have.
//
// Only the markdown has history; the CSV is an opaque CDN blob with no
// versioning. In practice that costs nothing today, because all 620 SKUs and
// all 797 service plans resolve to a date, including the seven the CSV alone
// currently carries: they were in the markdown at some point too. Every date
// here means "first appeared in Microsoft's published reference", never
// "existed", and 321 entities sit at the earliest parseable revision, where
// the only truthful claim is "present since at least".

import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SOURCES } from '../src/ingest/fetch-source.mjs';
import { parseMarkdownSource } from '../src/ingest/parse-markdown.mjs';
import { pickCanonical } from '../src/ingest/canonical-names.mjs';
import { stableStringify } from '../src/lib/stable-json.mjs';
import { hashValue } from '../src/lib/hash.mjs';
import { byCodeUnit } from '../src/lib/sort.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'tmp', 'history-cache');
const OUT = join(ROOT, 'data', 'history.json');
const SOURCE = SOURCES.markdown;
const UA = 'sku2name-backfill (+https://sku2name.com)';

export const HISTORY_SCHEMA_VERSION = 1;

/* ------------------------------------------------------------ the git side */

/** Every commit touching the file, oldest first. */
export async function listCommits({ token = null, fetchImpl = fetch } = {}) {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': UA };
  if (token) headers.authorization = `Bearer ${token}`;

  const commits = [];
  for (let page = 1; page <= 20; page++) {
    const url =
      `https://api.github.com/repos/${SOURCE.repo}/commits` +
      `?path=${encodeURIComponent(SOURCE.path)}&per_page=100&page=${page}`;
    const response = await fetchImpl(url, { headers });
    if (!response.ok) {
      const body = (await response.text()).slice(0, 200);
      throw new Error(`GitHub API ${response.status} on page ${page}. ${body}`);
    }
    const batch = await response.json();
    if (!batch.length) break;
    for (const entry of batch) {
      commits.push({ sha: entry.sha, date: entry.commit.author.date.slice(0, 10) });
    }
    if (batch.length < 100) break;
  }
  // The API returns newest first, and history has to be replayed forwards.
  return commits.reverse();
}

async function revisionText(sha, { fetchImpl = fetch } = {}) {
  const cached = join(CACHE, `${sha}.md`);
  if (existsSync(cached)) return readFile(cached, 'utf8');

  const url = `https://raw.githubusercontent.com/${SOURCE.repo}/${sha}/${SOURCE.path}`;
  const response = await fetchImpl(url, { headers: { 'user-agent': UA } });
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${sha}`);
  const text = await response.text();
  await mkdir(CACHE, { recursive: true });
  await writeFile(cached, text, 'utf8');
  return text;
}

/* ---------------------------------------------------------- the data side */

/**
 * One revision reduced to what a changelog cares about.
 *
 * Names go through pickCanonical so each revision is judged exactly as the
 * live site would judge it, rather than by whichever spelling happened to sit
 * first in the table that day.
 */
export function snapshotOf(markdown) {
  const parsed = parseMarkdownSource(markdown);
  const skus = new Map();
  for (const sku of parsed.skus) {
    skus.set(sku.skuId, {
      id: pickCanonical(sku.stringIds, { kind: 'technical' }),
      name: pickCanonical(sku.productNames, { kind: 'product' }),
    });
  }
  // A plan's friendly name is observed once per SKU that includes it, and the
  // spellings disagree, so the same canonical rule the live site uses decides
  // which one this revision counts as. Taking the first observation instead
  // would invent renames every time the table order changed.
  const planNames = new Map();
  for (const observation of parsed.planObservations || []) {
    if (!planNames.has(observation.planId)) planNames.set(observation.planId, { technical: [], friendly: [] });
    const entry = planNames.get(observation.planId);
    if (observation.technicalName) entry.technical.push({ name: observation.technicalName, count: 1 });
    if (observation.friendlyName) entry.friendly.push({ name: observation.friendlyName, count: 1 });
  }
  const plans = new Map();
  for (const [planId, names] of planNames) {
    plans.set(planId, {
      id: pickCanonical(names.technical, { kind: 'technical' }),
      name: pickCanonical(names.friendly, { kind: 'friendly' }),
    });
  }
  return { skus, plans };
}

/**
 * True when two names differ only in ways no reader would call a rename.
 * Case, dash style and whitespace runs are all editorial.
 */
export function isCosmeticRename(before, after) {
  const squash = (value) =>
    String(value ?? '')
      .toLowerCase()
      .replace(/[‐-―]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
  return squash(before) === squash(after);
}

/**
 * Events between two consecutive distinct revisions.
 *
 * Identity is the GUID throughout, which is the only reason the reclassified
 * case is visible at all: a GUID leaving the SKU table and turning up in the
 * plan table is one event, not an unrelated removal and addition.
 */
export function diffSnapshots(before, after, date) {
  const events = [];
  const add = (type, guid, extra = {}) => events.push({ date, type, guid, ...extra });

  for (const [guid, sku] of after.skus) {
    if (before.skus.has(guid)) continue;
    if (before.plans.has(guid) && !after.plans.has(guid)) {
      add('sku-from-plan', guid, { id: sku.id, name: sku.name });
    } else {
      add('sku-added', guid, { id: sku.id, name: sku.name });
    }
  }
  for (const [guid, sku] of before.skus) {
    if (after.skus.has(guid)) continue;
    if (after.plans.has(guid)) add('sku-to-plan', guid, { id: sku.id, name: sku.name });
    else add('sku-removed', guid, { id: sku.id, name: sku.name });
  }
  for (const [guid, sku] of after.skus) {
    const was = before.skus.get(guid);
    if (!was || was.name === sku.name) continue;
    add(isCosmeticRename(was.name, sku.name) ? 'sku-retitled' : 'sku-renamed', guid, {
      id: sku.id,
      from: was.name,
      to: sku.name,
    });
  }
  for (const [guid, plan] of after.plans) {
    if (!before.plans.has(guid) && !before.skus.has(guid)) {
      add('plan-added', guid, { id: plan.id, name: plan.name });
    }
  }
  for (const [guid, plan] of before.plans) {
    if (!after.plans.has(guid) && !after.skus.has(guid)) {
      add('plan-removed', guid, { id: plan.id, name: plan.name });
    }
  }
  for (const [guid, plan] of after.plans) {
    const was = before.plans.get(guid);
    if (!was || !was.name || !plan.name || was.name === plan.name) continue;
    add(isCosmeticRename(was.name, plan.name) ? 'plan-retitled' : 'plan-renamed', guid, {
      id: plan.id,
      from: was.name,
      to: plan.name,
    });
  }
  return events;
}

/** Stable identity of a revision's licensing content, for collapsing no-ops. */
export function datasetSignature(snapshot) {
  return hashValue({
    skus: [...snapshot.skus.entries()].sort((a, b) => byCodeUnit(a[0], b[0])),
    plans: [...snapshot.plans.entries()].sort((a, b) => byCodeUnit(a[0], b[0])),
  });
}

/* ---------------------------------------------------------------- the run */

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const sinceIndex = args.indexOf('--since');
  const since = sinceIndex === -1 ? null : args[sinceIndex + 1];

  process.stdout.write('Listing commits...\n');
  let commits = await listCommits({ token: process.env.GITHUB_TOKEN || null });
  if (since) commits = commits.filter((commit) => commit.date >= since);
  process.stdout.write(`  ${commits.length} revisions${since ? ` since ${since}` : ''}\n\n`);

  const events = [];
  const firstSeen = new Map();
  const skipped = [];
  let previous = null;
  let previousSignature = null;
  let distinct = 0;
  let trackedFrom = null;

  for (const [index, commit] of commits.entries()) {
    let snapshot;
    try {
      snapshot = snapshotOf(await revisionText(commit.sha));
    } catch (error) {
      // A revision that will not parse is recorded and stepped over. The
      // oldest ones use a nine-column table, and failing the whole run over a
      // 2020 file would throw away five good years.
      skipped.push({
        sha: commit.sha.slice(0, 8),
        date: commit.date,
        reason: String(error.message).slice(0, 80),
      });
      continue;
    }

    const signature = datasetSignature(snapshot);
    if (signature === previousSignature) continue;
    distinct++;
    if (!trackedFrom) trackedFrom = commit.date;

    if (previous) events.push(...diffSnapshots(previous, snapshot, commit.date));
    for (const guid of [...snapshot.skus.keys(), ...snapshot.plans.keys()]) {
      if (!firstSeen.has(guid)) firstSeen.set(guid, commit.date);
    }

    previous = snapshot;
    previousSignature = signature;
    if ((index + 1) % 25 === 0) {
      process.stdout.write(`  ${index + 1}/${commits.length} revisions, ${events.length} events\n`);
    }
  }

  const kinds = {};
  for (const event of events) kinds[event.type] = (kinds[event.type] || 0) + 1;

  process.stdout.write('\n  events by kind\n');
  for (const kind of Object.keys(kinds).sort(byCodeUnit)) {
    process.stdout.write(`    ${kind.padEnd(15)} ${String(kinds[kind]).padStart(5)}\n`);
  }
  process.stdout.write(`\n  ${distinct} distinct datasets from ${commits.length} revisions\n`);
  process.stdout.write(`  ${firstSeen.size} entities dated, ${skipped.length} revisions unparseable\n`);
  for (const entry of skipped.slice(0, 5)) {
    process.stdout.write(`    ${entry.date} ${entry.sha} ${entry.reason}\n`);
  }

  if (dryRun) {
    process.stdout.write('\n--dry-run, nothing written\n');
    return;
  }

  const payload = {
    schemaVersion: HISTORY_SCHEMA_VERSION,
    // Every date here means "first appeared in Microsoft's published
    // reference". The CSV has no history, so entities only it carries are
    // absent, and none of this is a claim about when a product existed.
    source: { repo: SOURCE.repo, path: SOURCE.path },
    // The earliest revision that parses, NOT the first event. 321 of the 1,419
    // entities were already present in it, so for those firstSeen is a floor
    // and the only truthful claim is "present since at least this date". A
    // consumer detects that case with firstSeen[guid] === trackedFrom.
    trackedFrom,
    revisions: { seen: commits.length, distinct, unparseable: skipped.length },
    firstSeen: Object.fromEntries([...firstSeen.entries()].sort((a, b) => byCodeUnit(a[0], b[0]))),
    events,
  };

  await mkdir(dirname(OUT), { recursive: true });
  const temp = `${OUT}.tmp`;
  await writeFile(temp, `${stableStringify(payload)}\n`, 'utf8');
  await rename(temp, OUT);
  process.stdout.write(`\nWrote ${OUT}\n`);
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  main().catch((error) => {
    process.stderr.write(`BACKFILL FAILED: ${error.message}\n${error.stack}\n`);
    process.exit(1);
  });
}
