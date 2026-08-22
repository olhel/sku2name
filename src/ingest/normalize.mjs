// Turn the merged RawDataset into the committed dataset.
//
// Output is fully sorted and free of timestamps so that repeated runs over
// unchanged input are byte-identical. Anything time-dependent is supplied by
// the caller rather than read from a clock here.

import { byCodeUnit } from '../lib/sort.mjs';
import { hashValue } from '../lib/hash.mjs';
import {
  pickCanonical,
  collectAliases,
  resolvePlanNames,
  isWordDamageOf,
} from './canonical-names.mjs';
import { assignSlugs, emptyRegistry } from './slug-registry.mjs';

/**
 * The client scorer matches on this form, so two names that squash alike are
 * already interchangeable to a searcher and a second one earns nothing.
 * Keep in step with squash() in src/client/search.js.
 */
const squashForSearch = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Names Microsoft used for this GUID in the past and does not use now.
 *
 * Taken from every renaming event in the reconstructed history, of either
 * kind. Whether a rename was editorial is the wrong question here: the only
 * thing that matters is whether the old spelling is already reachable, and a
 * retitling from ALL CAPS squashes to the same string the current name does,
 * so it drops out on its own.
 *
 * The point is the paste. Somebody holding a 2022 contract for "Office 365
 * Advanced Threat Protection (Plan 1)" gets nothing today, because Microsoft's
 * reference carries only the current name and so do we.
 */
function formerNamesByGuid(history) {
  const byGuid = new Map();
  for (const event of history?.events || []) {
    if (!event.from || !event.guid) continue;
    if (!byGuid.has(event.guid)) byGuid.set(event.guid, []);
    byGuid.get(event.guid).push({ name: event.from, until: event.date });
  }
  // Oldest first, so the chain reads the way it happened. Five entities carry
  // two: PROJECTPROFESSIONAL went from "PROJECT ONLINE PROFESSIONAL" to
  // "Project Plan 3" to "Planner and Project Plan 3", and an unordered list
  // of that says much less than the sequence does.
  for (const entries of byGuid.values()) {
    entries.sort((a, b) => byCodeUnit(a.until, b.until) || byCodeUnit(a.name, b.name));
  }
  return byGuid;
}

/**
 * The rename chain, dropping spellings a searcher can already reach.
 *
 * `likelyTypo` marks a former name that is the current one with characters
 * missing from inside a word, which is the same shape pickCanonical uses to
 * spot a truncation. Microsoft published "Microsoft Teams Phone Resoure
 * Account" for a while, and that belongs in the search index, because somebody
 * may well have copied it, but not on the page as a name the product had.
 */
function renameChain(entries, currentNames) {
  const current = currentNames.filter(Boolean);
  const reachable = new Set(current.map(squashForSearch));
  const out = [];
  for (const entry of entries || []) {
    const squashed = squashForSearch(entry.name);
    if (!squashed || reachable.has(squashed)) continue;
    reachable.add(squashed);
    const likelyTypo = current.some((name) => isWordDamageOf(entry.name, name));
    out.push(likelyTypo ? { ...entry, likelyTypo: true } : { ...entry });
  }
  return out;
}

/**
 * @param {object} merged output of mergeSources
 * @param {{registry?: object, firstSeen?: string|null, history?: object|null}} [options]
 */
export function normalizeDataset(
  merged,
  { registry = emptyRegistry(), firstSeen = null, history = null } = {}
) {
  const formerByGuid = formerNamesByGuid(history);
  const planObservationsById = groupBy(merged.planObservations, 'planId');

  // --- service plans -------------------------------------------------------
  const planRecords = new Map();
  for (const [planId, observations] of planObservationsById) {
    const resolved = resolvePlanNames(observations);
    planRecords.set(planId, {
      planId,
      technicalName: resolved.technicalName,
      friendlyName: resolved.friendlyName,
      aliases: resolved.aliases,
      retiredUpstream: resolved.retiredUpstream,
      sources: resolved.sources,
      observations: resolved.observations,
    });
  }

  // A service plan's identity is its technical name, and only the technical
  // column carries one. Microsoft occasionally puts a stray GUID in the
  // friendly-names column: the M365_Copilot row lists `Microsoft Sales Copilot`
  // against 3227bcb2-8448-4f81-b3c2-8c2074e15a2a, which is in fact the SKU GUID
  // of Microsoft_Viva_Sales. Taken at face value that mints a phantom plan with
  // no technical name, no SKUs, and `(null)` printed in its page title.
  //
  // A friendly-only observation may still name a plan that exists elsewhere,
  // which is how PURVIEW_DISCOVERY gets its friendly name. It just may not
  // bring one into being.
  const planIdsWithEdges = new Set();
  for (const sku of merged.skus) {
    for (const planId of sku.servicePlanIds) planIdsWithEdges.add(planId);
  }
  for (const [planId, plan] of planRecords) {
    if (!plan.technicalName && !planIdsWithEdges.has(planId)) planRecords.delete(planId);
  }

  // --- SKUs ----------------------------------------------------------------
  const skuRecords = merged.skus.map((sku) => {
    const stringId = pickCanonical(sku.stringIds, { kind: 'technical' });
    const productName = pickCanonical(sku.productNames, { kind: 'product' });
    return {
      skuId: sku.skuId,
      stringId,
      productName,
      aliases: {
        stringId: collectAliases(sku.stringIds, stringId),
        productName: collectAliases(sku.productNames, productName),
      },
      servicePlanIds: sku.servicePlanIds,
      // Almost every edge is carried by both files, so storing a source array
      // per edge would add ~6,000 near-identical entries to the committed
      // data and bury a real change in noise. Only the exceptions are
      // recorded; anything not listed came from both sources.
      ...singleSourceEdges(sku.planSources),
      sources: sku.sources,
    };
  });

  // --- slugs ---------------------------------------------------------------
  const skuSlugs = assignSlugs(
    skuRecords.map((sku) => ({
      guid: sku.skuId,
      base: sku.stringId || sku.productName,
      disambiguator: sku.productName,
    })),
    registry,
    'sku',
    { firstSeen }
  );

  const planSlugs = assignSlugs(
    [...planRecords.values()].map((plan) => ({
      guid: plan.planId,
      base: plan.technicalName || plan.friendlyName,
      disambiguator: plan.friendlyName,
    })),
    skuSlugs.registry,
    'servicePlan',
    { firstSeen }
  );

  for (const sku of skuRecords) sku.slug = skuSlugs.assignments.get(sku.skuId);
  for (const plan of planRecords.values()) plan.slug = planSlugs.assignments.get(plan.planId);

  // --- incompatibility groups ---------------------------------------------
  const incompatibilityGroups = (merged.incompatibilityGroups || []).map((group) => ({
    service: group.service,
    members: group.members.map((member) => ({
      name: member.name,
      planId: member.planId,
      // Null rather than a broken link when the conflict table references a
      // plan that is not in the main table.
      resolved: planRecords.has(member.planId),
    })),
  }));

  // Former names last, once the canonical name and the current aliases are
  // settled, since reachability is judged against both.
  for (const sku of skuRecords) {
    sku.renamedFrom = renameChain(formerByGuid.get(sku.skuId), [
      sku.productName,
      sku.stringId,
      ...sku.aliases.productName,
      ...sku.aliases.stringId,
    ]);
    sku.firstDocumented = history?.firstSeen?.[sku.skuId] || null;
  }
  for (const plan of planRecords.values()) {
    plan.renamedFrom = renameChain(formerByGuid.get(plan.planId), [
      plan.friendlyName,
      plan.technicalName,
      ...(plan.aliases.friendly || []),
      ...(plan.aliases.technical || []),
    ]);
    plan.firstDocumented = history?.firstSeen?.[plan.planId] || null;
  }

  const skus = [...skuRecords].sort((a, b) => byCodeUnit(a.skuId, b.skuId));
  const servicePlans = [...planRecords.values()].sort((a, b) => byCodeUnit(a.planId, b.planId));

  return {
    skus,
    servicePlans,
    incompatibilityGroups,
    slugRegistry: planSlugs.registry,
    // Excludes every timestamp, so it changes only when the data changes. This
    // is the only hash that decides whether to commit and redeploy.
    datasetHash: `sha256:${hashValue({ skus, servicePlans, incompatibilityGroups })}`,
    counts: {
      skus: skus.length,
      servicePlans: servicePlans.length,
      edges: skus.reduce((total, sku) => total + sku.servicePlanIds.length, 0),
      skusFromCsvOnly: merged.counts.skusFromCsvOnly,
      skusFromMdOnly: merged.counts.skusFromMdOnly,
      edgesFromCsvOnly: merged.counts.edgesFromCsvOnly,
      edgesFromMdOnly: merged.counts.edgesFromMdOnly,
      plansWithoutFriendlyName: servicePlans.filter((plan) => !plan.friendlyName).length,
      plansWithAliases: servicePlans.filter(
        (plan) => plan.aliases.technical.length > 0 || plan.aliases.friendly.length > 0
      ).length,
      plansRetiredUpstream: servicePlans.filter((plan) => plan.retiredUpstream).length,
      disambiguationPages:
        Object.keys(planSlugs.registry.disambiguation.sku).length +
        Object.keys(planSlugs.registry.disambiguation.servicePlan).length,
      incompatibilityGroups: incompatibilityGroups.length,
      unresolvedIncompatibilityRefs: incompatibilityGroups.reduce(
        (total, group) => total + group.members.filter((member) => !member.resolved).length,
        0
      ),
    },
    slugChanges: { sku: skuSlugs, servicePlan: planSlugs },
  };
}

/** Reverse index: planId -> skuIds. Derived at build time, never committed. */
export function buildReverseIndex(skus) {
  const index = new Map();
  for (const sku of skus) {
    for (const planId of sku.servicePlanIds) {
      if (!index.has(planId)) index.set(planId, []);
      index.get(planId).push(sku.skuId);
    }
  }
  for (const skuIds of index.values()) skuIds.sort(byCodeUnit);
  return index;
}

/**
 * Reduce a per-edge source map to just the edges a single file carried.
 * Keys are omitted entirely when empty, keeping the common SKU record small.
 */
function singleSourceEdges(planSources = {}) {
  const csvOnly = [];
  const mdOnly = [];
  for (const [planId, sources] of Object.entries(planSources)) {
    if (sources.length !== 1) continue;
    if (sources[0] === 'csv') csvOnly.push(planId);
    else if (sources[0] === 'md') mdOnly.push(planId);
  }
  const out = {};
  if (csvOnly.length) out.edgesCsvOnly = csvOnly.sort(byCodeUnit);
  if (mdOnly.length) out.edgesMdOnly = mdOnly.sort(byCodeUnit);
  return out;
}

function groupBy(items, key) {
  const grouped = new Map();
  for (const item of items) {
    if (!grouped.has(item[key])) grouped.set(item[key], []);
    grouped.get(item[key]).push(item);
  }
  return grouped;
}
