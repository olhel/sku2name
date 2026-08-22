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
import { renderPage, buildTitle, formatDate, formatNumber } from './layout.mjs';
import { breadcrumb, ctaCard } from './components.mjs';
import { byCodeUnit } from '../lib/sort.mjs';

/** Events we never show. Kept as one list so the reason lives in one place. */
const EDITORIAL = new Set(['sku-retitled', 'plan-retitled']);

export function isPublishable(event) {
  return Boolean(event) && !EDITORIAL.has(event.type);
}

/**
 * How each event reads, and whether it is about a SKU or a plan.
 *
 * "Returned" exists because MCOPSTN_5 was documented from March 2021, vanished,
 * and came back on 19 August 2026. Calling that "added" would contradict the
 * "First documented" line on its own page.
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

function eventRow(event, resolve) {
  const target = resolve(event.guid);
  const shown = event.type === 'sku-renamed' || event.type === 'plan-renamed' ? event.to : event.name;
  const title = shown || event.id || event.guid;
  const named = target ? html`<a href="${target.href}">${title}</a>` : html`${title}`;

  return html`<li class="change">
      <span class="change-kind">${event.label}</span>
      <span class="change-what">
        ${named}${event.id && event.id !== title ? html` <code>${event.id}</code>` : ''}
        ${event.from ? html`<span class="change-from">was ${event.from}</span>` : ''}
      </span>
    </li>`;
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
    ? html`Every change Microsoft made to its licensing reference during ${year}: ${formatNumber(total)}
        in all. Service plans and SKUs added, withdrawn or renamed.`
    : html`What Microsoft has changed in its licensing reference over the last ${windowMonths} months,
        ${formatNumber(total)} changes in all. Microsoft publishes no changelog for this, so it is
        reconstructed from the reference's own revision history.`;

  const body = html`${breadcrumb([
    { href: '/', label: 'Home' },
    ...(year ? [{ href: '/changes/', label: 'Changes' }, { label: year }] : [{ label: 'Changes' }]),
  ])}
    <h1>${heading}</h1>
    <p class="lede">${lede}</p>

    ${days.length === 0
      ? html`<p class="note">Microsoft published no changes in this period.</p>`
      : days.map(
          (day) => html`<section class="change-day">
            <h2 class="change-date">
              <time datetime="${day.date}">${formatDate(day.date)}</time>
            </h2>
            <ul class="change-list">${day.items.map((event) => eventRow(event, resolve))}</ul>
          </section>`
        )}

    <nav class="change-years" aria-label="Changes by year">
      <h2 class="section-head">By year</h2>
      <p>
        ${years.map(
          (entry, index) => html`${raw(index ? ' · ' : '')}${entry.year === year
            ? html`<strong>${entry.year}</strong>`
            : html`<a href="/changes/${entry.year}/">${entry.year}</a>`}
          <span class="change-count">${formatNumber(entry.total)}</span>`
        )}
      </p>
      <p class="chip-note">
        Dates are when Microsoft's published reference changed, which is not
        necessarily when a product launched or was withdrawn.
        <a href="/data/#history">How this is built</a>.
      </p>
    </nav>
    ${ctaCard()}`;

  return renderPage({
    title: buildTitle(year ? `Licensing changes in ${year}` : 'Recent licensing changes'),
    description: year
      ? `Every change Microsoft made to its Microsoft 365 licensing reference in ${year}: ${total} SKUs and service plans added, withdrawn or renamed, with dates.`
      : `SKUs and service plans Microsoft has added, withdrawn or renamed in its licensing reference over the last ${windowMonths} months, with the date of each change.`,
    path,
    body,
    assets,
    syncedIso: meta.document?.lastUpdated,
    syncedLabel: formatDate(meta.document?.lastUpdated),
  });
}
