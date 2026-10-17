// The changelog Microsoft does not publish.
//
// Reconstructed from the licensing reference's own git history and extended on
// every refresh. It is the only page on the site that changes because Microsoft
// changed something rather than because we did, which makes its lastmod a
// genuine freshness signal instead of a stamped date.
//
// Shape decided by the data, not by taste. Measured over 1,523 substantive
// events across 49 active months:
//
//   Monthly pages were rejected. 15 of the 64 months in the span are silent
//   and the active ones run from 1 event to 250, so we would have shipped a
//   page for January 2023 containing a single line and fifteen empty ones.
//
//   Yearly archives work: six pages, the smallest 78 events, none thin.
//
//   The landing page is a rolling twelve months rather than "everything",
//   because 1,523 rows is not a page anyone reads and the recent window is
//   the part that answers "what changed lately".
//
// Editorial retitlings are excluded upstream of here. In September 2022
// Microsoft retitled 90 SKUs from ALL CAPS to Title Case in one pass, and
// reporting those as renames would bury the real ones and read as automated.

import { html, raw } from '../lib/html.mjs';
import { renderPage, buildTitle, formatDate, dataUpdatedIso, formatNumber } from './layout.mjs';
import { breadcrumb, ctaCard } from './components.mjs';
import { byCodeUnit } from '../lib/sort.mjs';

/** Events we never show. Kept as one list so the reason lives in one place. */
const EDITORIAL = new Set(['sku-retitled', 'plan-retitled']);

export function isPublishable(event) {
  return Boolean(event) && !EDITORIAL.has(event.type);
}

/**
 * Drop removals that were later reversed, and the re-additions that reversed
 * them, so the page reports net change rather than Microsoft's editing.
 *
 * This is the difference between a changelog and a diff of one document. The
 * history is reconstructed from the markdown alone, because git is the only
 * version history either source has, but the site merges the markdown with the
 * CSV. So when a SKU drops out of the markdown and the CSV still lists it,
 * nothing changes here at all: the page stays up, because the merge is a union.
 *
 * Measured, this is not an edge case. 81 removal events, and 77 of them are of
 * entities that are live right now. 78 are round trips, half of those lasting
 * a single day. Publishing them would put "Removed" beside a working link 77
 * times and describe Microsoft reformatting a table as licensing change.
 *
 * Each removal cancels the next re-addition of the same GUID, so a SKU that
 * came and went repeatedly nets out correctly and only a removal that stuck
 * survives.
 */
export function netChanges(events) {
  const byGuid = new Map();
  for (const event of events) {
    if (!byGuid.has(event.guid)) byGuid.set(event.guid, []);
    byGuid.get(event.guid).push(event);
  }

  const cancelled = new Set();
  for (const list of byGuid.values()) {
    const ordered = [...list].sort((a, b) => byCodeUnit(a.date, b.date));
    const openRemovals = [];
    for (const event of ordered) {
      if (event.type === 'sku-removed' || event.type === 'plan-removed') {
        openRemovals.push(event);
      } else if (event.type === 'sku-added' || event.type === 'plan-added') {
        const removal = openRemovals.shift();
        if (removal) {
          cancelled.add(removal);
          cancelled.add(event);
        }
      }
    }
  }
  return events.filter((event) => !cancelled.has(event));
}

/**
 * How each event reads, and whether it is about a SKU or a plan.
 *
 * "Returned" guards a caller that has not run netChanges: an addition of
 * something documented earlier is not a new SKU, and calling it "Added" would
 * contradict the "First documented" line on its own page. The built pages do
 * run netChanges, which cancels every re-addition, so nothing reaches this
 * branch today. It is kept because groupByDate is exported and a future caller
 * that skips the filter should still read correctly rather than lie.
 */
export function describe(event, firstSeen) {
  const returned = event.type === 'sku-added' && firstSeen && firstSeen < event.date;
  switch (event.type) {
    case 'sku-added':
      return { group: 'sku', label: returned ? 'Returned' : 'Added' };
    case 'sku-removed':
      return { group: 'sku', label: 'Removed' };
    case 'sku-renamed':
      return { group: 'sku', label: 'Renamed' };
    case 'sku-to-plan':
      return { group: 'sku', label: 'Became a service plan' };
    case 'sku-from-plan':
      return { group: 'sku', label: 'Became a SKU' };
    case 'plan-added':
      return { group: 'plan', label: 'Added' };
    case 'plan-removed':
      return { group: 'plan', label: 'Removed' };
    case 'plan-renamed':
      return { group: 'plan', label: 'Renamed' };
    default:
      return null;
  }
}

/** Newest first, and within a day SKUs before plans, then by name. */
export function groupByDate(events, firstSeen = {}) {
  const days = new Map();
  for (const event of events) {
    if (!isPublishable(event)) continue;
    const shape = describe(event, firstSeen[event.guid]);
    if (!shape) continue;
    if (!days.has(event.date)) days.set(event.date, []);
    days.get(event.date).push({ ...event, ...shape });
  }
  return [...days.entries()]
    .sort((a, b) => byCodeUnit(b[0], a[0]))
    .map(([date, items]) => ({
      date,
      items: items.sort(
        (a, b) =>
          (a.group === b.group ? 0 : a.group === 'sku' ? -1 : 1) ||
          byCodeUnit(a.name || a.id || '', b.name || b.id || '')
      ),
    }));
}

/**
 * One row of the same data table the SKU and plan pages use.
 *
 * Reusing table.data rather than inventing a second row style is the point:
 * the site's identity is tabular reference density, and a changelog is
 * genuinely three columns of it. It also inherits the dominance rule, the
 * sticky header and the hover state without restating any of them.
 */
function eventRow(event, resolve) {
  const target = resolve(event.guid);
  const shown = event.type === 'sku-renamed' || event.type === 'plan-renamed' ? event.to : event.name;
  const title = shown || event.id || event.guid;

  return html`<tr>
      <td class="col-type">
        <span class="opt-badge">${event.group === 'sku' ? 'SKU' : 'PLAN'}</span>
      </td>
      <td class="col-change">${event.label}</td>
      <th scope="row">
        ${target
          ? html`<a class="name" href="${target.href}">${title}</a>`
          : html`<span class="name">${title}</span>`}
        ${event.id && event.id !== title ? html`<span class="tech">${event.id}</span>` : ''}
        ${event.from ? html`<span class="meta">was ${event.from}</span>` : ''}
      </th>
    </tr>`;
}

/**
 * @param {object} input
 * @param {string|null} input.year null for the rolling landing page
 * @param {Function} input.resolve guid -> {href} for anything still reachable
 */
export function renderChangesPage({ year, days, total, years, resolve, meta, assets, windowMonths = 12 }) {
  const path = year ? `/changes/${year}/` : '/changes/';
  const heading = year ? `Microsoft 365 licensing changes in ${year}` : 'Recent Microsoft 365 licensing changes';

  const lede = year
    ? html`SKUs and service plans Microsoft added, withdrew or renamed in ${year}: ${formatNumber(total)}
        in all. Edits it reversed later are left out, so this is what actually changed.`
    : html`What Microsoft has changed in its licensing reference over the last ${windowMonths} months,
        ${formatNumber(total)} changes in all. Microsoft publishes no changelog for this, so it is
        reconstructed from the reference's own revision history.`;

  const body = html`${breadcrumb([
    { href: '/', label: 'Home' },
    ...(year ? [{ href: '/changes/', label: 'Changes' }, { label: year }] : [{ label: 'Changes' }]),
  ])}
    <h1>${heading}</h1>
    <p class="lede">${lede}</p>
    <p class="chip-note">
      Dates are when Microsoft's published reference changed, which is not necessarily when a
      product launched or was withdrawn. An entry Microsoft removed and then restored is not
      listed, because nothing changed in the end.
      <a href="/data/#history">How this is built</a>.
    </p>

    <nav class="change-years" aria-label="Changes by year">
      ${year ? html`<a href="/changes/">Recent</a>` : html`<strong>Recent</strong>`}
      ${years.map(
        (entry) => html`${raw(' · ')}${entry.year === year
          ? html`<strong>${entry.year}</strong>`
          : html`<a href="/changes/${entry.year}/">${entry.year}</a>`}
        <span class="change-count">${formatNumber(entry.total)}</span>`
      )}
    </nav>

    ${days.length === 0
      ? html`<p class="note">Microsoft published no changes in this period.</p>`
      : html`<div class="table-wrap">
          <table class="data changes">
            <caption class="vh">
              Changes to Microsoft's licensing reference, newest first, grouped by the date they appeared
            </caption>
            <thead>
              <tr>
                <th scope="col" class="col-type">Type</th>
                <th scope="col" class="col-change">Change</th>
                <th scope="col">What changed</th>
              </tr>
            </thead>
            ${days.map(
              (day) => html`<tbody>
                <tr class="change-day">
                  <th scope="rowgroup" colspan="3">
                    <time datetime="${day.date}">${formatDate(day.date)}</time>
                    <span class="meta">${formatNumber(day.items.length)} change${day.items.length === 1 ? '' : 's'}</span>
                  </th>
                </tr>
                ${day.items.map((event) => eventRow(event, resolve))}
              </tbody>`
            )}
          </table>
        </div>`}

    ${ctaCard()}`;

  return renderPage({
    title: buildTitle(year ? `Licensing changes in ${year}` : 'Recent licensing changes'),
    description: year
      ? `Every change Microsoft made to its Microsoft 365 licensing reference in ${year}: ${total} SKUs and service plans added, withdrawn or renamed, with dates.`
      : `SKUs and service plans Microsoft has added, withdrawn or renamed in its licensing reference over the last ${windowMonths} months, with the date of each change.`,
    path,
    body,
    assets,
    syncedIso: dataUpdatedIso(meta),
    syncedLabel: formatDate(dataUpdatedIso(meta)),
    history: meta.history,
  });
}
