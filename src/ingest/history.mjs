// Turning two parses of Microsoft's licensing reference into a list of events.
//
// Shared deliberately by two callers that must agree exactly:
//
//   scripts/backfill-history.mjs replays 274 git revisions once, locally.
//   scripts/ingest.mjs appends to the same file on every scheduled refresh.
//
// If those two disagreed about what counts as an event, the changelog would
// have a visible seam at the date the backfill stopped, and every entity whose
// name is spelled differently either side of it would look renamed on the same
// day. That is why both work from the MARKDOWN parse rather than the merged
// dataset: the merge applies canonical-name rules the git history cannot know
// about, so diffing it against a markdown-derived past would invent renames.
//
// The cost is that a change only the CSV carries produces no event. That is
// the honest boundary anyway, since the CSV is an opaque CDN blob with no
// version history and nothing here can ever speak to its past.

import { pickCanonical } from './canonical-names.mjs';
import { byCodeUnit } from '../lib/sort.mjs';
import { hashValue } from '../lib/hash.mjs';

export const HISTORY_SCHEMA_VERSION = 1;

/**
 * One parsed revision reduced to what a changelog cares about.
 *
 * Names go through pickCanonical so a revision is judged the way the live site
 * would judge it. A plan's friendly name is observed once per SKU that
 * includes it and the spellings disagree, so taking the first observation
 * would invent a rename every time the table order changed.
 */
export function snapshotOfParsed(parsed) {
  const skus = new Map();
  for (const sku of parsed.skus || []) {
    skus.set(sku.skuId, {
      id: pickCanonical(sku.stringIds, { kind: 'technical' }),
      name: pickCanonical(sku.productNames, { kind: 'product' }),
    });
  }

  const observed = new Map();
  for (const observation of parsed.planObservations || []) {
    if (!observed.has(observation.planId)) {
      observed.set(observation.planId, { technical: [], friendly: [] });
    }
    const entry = observed.get(observation.planId);
    if (observation.technicalName) entry.technical.push({ name: observation.technicalName, count: 1 });
    if (observation.friendlyName) entry.friendly.push({ name: observation.friendlyName, count: 1 });
  }

  const plans = new Map();
  for (const [planId, names] of observed) {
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
 * Events between two consecutive snapshots.
 *
 * Identity is the GUID throughout, which is the only reason a reclassification
 * is visible at all: a GUID leaving the SKU table and turning up in the plan
 * table is one event, not an unrelated removal and addition. MCOSMS2 did
 * exactly that on 19 August 2026.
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

/** Stable identity of a snapshot's licensing content, for collapsing no-ops. */
export function datasetSignature(snapshot) {
  return hashValue({
    skus: [...snapshot.skus.entries()].sort((a, b) => byCodeUnit(a[0], b[0])),
    plans: [...snapshot.plans.entries()].sort((a, b) => byCodeUnit(a[0], b[0])),
  });
}

/**
 * The snapshot, flattened for storage as [id, name] pairs keyed by GUID.
 *
 * The committed history has to carry the last markdown state, because a
 * refresh has nothing else to diff against: the previous dataset on disk is
 * the MERGED one, and diffing that against a markdown-derived past would
 * report a rename for every entity the two sources spell differently.
 */
export function storeSnapshot(snapshot) {
  const flatten = (map) =>
    Object.fromEntries(
      [...map.entries()]
        .sort((a, b) => byCodeUnit(a[0], b[0]))
        .map(([guid, value]) => [guid, [value.id ?? null, value.name ?? null]])
    );
  return { skus: flatten(snapshot.skus), plans: flatten(snapshot.plans) };
}

/** Rehydrate what storeSnapshot wrote. */
export function loadSnapshot(stored) {
  if (!stored) return null;
  const inflate = (obj) =>
    new Map(Object.entries(obj || {}).map(([guid, [id, name]]) => [guid, { id, name }]));
  return { skus: inflate(stored.skus), plans: inflate(stored.plans) };
}

/**
 * Fold one refresh into the committed history.
 *
 * Returns a new object; the input is not modified. Idempotent by construction:
 * a refresh that changed nothing produces no events and no new dates, so
 * re-running ingest over unchanged upstream data leaves the file byte for byte
 * identical, which the determinism check downstream depends on.
 *
 * @param {object|null} history the committed history, or null on a first run
 * @param {object} snapshot the markdown snapshot for this refresh
 * @param {object|null} previousSnapshot the one the last refresh recorded
 * @param {string} date ISO date, supplied by the caller rather than a clock
 */
export function appendHistory(history, snapshot, previousSnapshot, date) {
  const base = history || {
    schemaVersion: HISTORY_SCHEMA_VERSION,
    source: null,
    trackedFrom: date,
    revisions: { seen: 0, distinct: 0, unparseable: 0 },
    firstSeen: {},
    events: [],
  };

  const events = previousSnapshot ? diffSnapshots(previousSnapshot, snapshot, date) : [];

  // Every GUID present now that has never been dated gets this date. On a
  // first run with no previous snapshot that dates everything at once, which
  // is exactly the floor the backfill also produces.
  const firstSeen = { ...base.firstSeen };
  for (const guid of [...snapshot.skus.keys(), ...snapshot.plans.keys()]) {
    if (!firstSeen[guid]) firstSeen[guid] = date;
  }

  return {
    ...base,
    schemaVersion: HISTORY_SCHEMA_VERSION,
    trackedFrom: base.trackedFrom || date,
    revisions: {
      ...base.revisions,
      distinct: (base.revisions?.distinct || 0) + (events.length ? 1 : 0),
    },
    firstSeen: Object.fromEntries(Object.entries(firstSeen).sort((a, b) => byCodeUnit(a[0], b[0]))),
    events: [...base.events, ...events],
    lastSnapshot: storeSnapshot(snapshot),
  };
}
