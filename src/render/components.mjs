// Shared page components.

import { html, raw, esc } from '../lib/html.mjs';
import { SITE, formatDate, formatNumber } from './layout.mjs';

/** Breadcrumb trail. The last item is the current page and is not a link. */
export function breadcrumb(trail) {
  const parts = trail.map((item, index) =>
    index === trail.length - 1
      ? html`<span aria-current="page">${item.label}</span>`
      : html`<a href="${item.href}">${item.label}</a>`
  );
  return html`<nav class="breadcrumb" aria-label="Breadcrumb">${raw(parts.map(String).join(' <span aria-hidden="true">›</span> '))}</nav>`;
}

/** A copy button. The accessible name comes from a shared hidden prefix plus
 *  the row's own name, which avoids repeating a long label on every row. */
export function copyButton(value, labelledBy) {
  return html`<button type="button" class="copy" data-copy="${value}" aria-labelledby="${labelledBy}">Copy</button>`;
}

/** One row of the technical summary card. */
export function summaryRow({ label, value, mono = true, copyId = null, plain = false }) {
  const valueMarkup = plain
    ? html`<span class="value-plain">${value}</span>`
    : html`<span class="value${raw(mono ? '' : ' value-plain')}" id="${copyId || ''}">${value}</span>`;
  return html`<div class="summary-row">
      <dt>${label}</dt>
      <dd>${valueMarkup}${copyId ? copyButton(value, `${copyId}-label`) : ''}</dd>
    </div>`;
}

/** Provenance line, placed at the point of the fact rather than in a footer. */
export function provenance(meta) {
  const synced = formatDate(meta.document?.lastUpdated);
  return html`<p class="provenance">
      Source: <a href="${SITE.sourceUrl}" rel="noopener">Microsoft Learn licensing reference</a>${synced
        ? raw(
            ` · synced <time datetime="${esc(meta.document.lastUpdated)}">${esc(synced)}</time>`
          )
        : ''}
    </p>`;
}

/**
 * When Microsoft first published this identifier.
 *
 * Reconstructed from the licensing reference's own git history, which is the
 * only record of it: Microsoft publishes no changelog for the file. The date
 * means "first appeared in the published reference", never "the product
 * existed from", and the two are not the same claim.
 *
 * 321 of 1,419 entities were already present in the earliest revision that
 * parses, so for those the date is a floor rather than an event and the page
 * says "before" instead of inventing an addition date for a quarter of the
 * catalogue.
 */
export function firstDocumentedRow(firstDocumented, trackedFrom) {
  // Both are required. Without the floor there is no way to tell a genuine
  // first appearance from one of the 321 that were simply already there, and a
  // bare date would then be a fabricated claim for a quarter of the pages.
  if (!firstDocumented || !trackedFrom) return '';
  const atFloor = firstDocumented <= trackedFrom;
  const shown = formatDate(firstDocumented);
  if (!shown) return '';
  return summaryRow({
    label: 'First documented',
    value: atFloor ? `Before ${shown}` : shown,
    plain: true,
  });
}

/**
 * The names Microsoft used before the current one, oldest first.
 *
 * This is content that exists nowhere else, including in Microsoft's own
 * documentation, which only ever shows today's name. It is also the answer to
 * a question people genuinely arrive with, holding an old contract or an
 * export from two years ago.
 *
 * Entries flagged likelyTypo are left out. Microsoft published "Microsoft
 * Teams Phone Resoure Account" for two years, and it belongs in the search
 * index because somebody may have copied it, but printing it here as a name
 * the product once had would be repeating a typo as fact.
 */
export function renameNote(renamedFrom) {
  const chain = (renamedFrom || []).filter((entry) => entry && entry.name && !entry.likelyTypo);
  if (chain.length === 0) return '';

  const parts = chain.map((entry, index) => {
    const when = formatDate(entry.until);
    const lead = index === 0 ? 'Microsoft called this' : 'then';
    return html`${raw(index === 0 ? '' : ', ')}${lead}
      <span class="mono">${entry.name}</span>${when
        ? raw(` until <time datetime="${esc(entry.until)}">${esc(when)}</time>`)
        : ''}`;
  });

  return html`<div class="note">
      ${parts}. Old names stay searchable here, so an identifier from an older
      agreement or export still finds this page.
    </div>`;
}

/**
 * The filter bar, rendered only above a row count where scanning stops working.
 * Below that it is noise.
 */
export function filterBar(rowCount, noun) {
  if (rowCount <= 12) return '';
  return html`<div class="filter-bar">
      <label class="vh" for="row-filter">Filter ${noun}</label>
      <input type="search" id="row-filter" placeholder="Filter ${formatNumber(rowCount)} ${noun}…" autocomplete="off" spellcheck="false" />
      <span class="filter-count" id="filter-count">${formatNumber(rowCount)} of ${formatNumber(rowCount)} shown</span>
    </div>`;
}

/**
 * A data table row.
 *
 * The GUID appears twice on purpose: once in its own column for wide screens
 * and once inside the name cell for narrow ones. CSS shows exactly one at any
 * width, so only one is ever in the accessibility tree.
 */
export function dataRow({ id, href, name, technical, guid, meta }) {
  return html`<tr>
      <th scope="row">
        <a class="name" href="${href}" id="${id}">${name}</a>
        ${technical ? html`<span class="tech">${technical}</span>` : ''}
        <span class="guid-inline">${guid}</span>
        ${meta ? html`<span class="meta">${meta}</span>` : ''}
      </th>
      <td class="col-guid">${guid}</td>
      <td class="cell-copy">${copyButton(guid, `copy-label ${id}`)}</td>
    </tr>`;
}

/** A full data table with a visually hidden caption. */
export function dataTable({ caption, columnLabel, rows }) {
  // data-filterable scopes the row filter. A page can carry more than one
  // table (a SKU page also has the similar-SKUs table), and an unscoped
  // filter empties the others and miscounts.
  return html`<div class="table-wrap" data-filterable>
      <table class="data">
        <caption class="vh">${caption}</caption>
        <thead>
          <tr>
            <th scope="col">${columnLabel}</th>
            <th scope="col" class="col-guid">GUID</th>
            <th scope="col"><span class="vh">Copy</span></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

/** Hidden label fragment shared by every copy button on the page. */
export function copyLabel(text) {
  return html`<span id="copy-label" hidden>${text}</span>`;
}

/** The one CTA per page, placed after the answer and never before it. */
export function ctaCard() {
  // A class, not an inline style: style-src 'self' blocks style attributes,
  // so an inline rule here is silently dropped in production.
  return html`<aside class="note note-cta">
      <strong>You know what the license contains. Now see who is actually using it.</strong>
      Bsure finds inactive identities and unused licenses across Microsoft 365 and Entra.
      <a href="${SITE.bsure}" rel="noopener">Visit Bsure</a>
    </aside>`;
}
