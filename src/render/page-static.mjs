// Browse, about, data, 404, disambiguation and GUID-not-found pages.

import { html, raw, esc } from '../lib/html.mjs';
import { renderPage, canonical, buildTitle, formatDate, dataUpdatedIso, formatNumber, SITE } from './layout.mjs';
import { breadcrumb, ctaCard, summaryRow, provenance } from './components.mjs';
import { UPSTREAM_LICENSE } from './attribution.mjs';

const common = (meta) => ({
  syncedIso: dataUpdatedIso(meta),
  syncedLabel: formatDate(dataUpdatedIso(meta)),
  history: meta.history,
});

/* ---------------------------------------------------------------- browse */

/**
 * The browse pages are three things at once: the no-JavaScript fallback, the
 * crawl hub that puts every detail page two clicks from the homepage, and the
 * destination for a submitted search form. They filter their own DOM from ?q=
 * so they never fetch the search index.
 */
export function renderBrowsePage({ kind, items, meta, assets, counts }) {
  const isSku = kind === 'sku';
  const noun = isSku ? 'SKUs' : 'service plans';
  const path = isSku ? '/browse/skus/' : '/browse/service-plans/';
  const total = items.length;

  const rows = items.map(
    (item) => html`<li>
      <a href="${item.href}">${item.name}</a>
      <code>${item.technical}</code>
    </li>`
  );

  const other = isSku
    ? { href: '/browse/service-plans/', label: 'service plans' }
    : { href: '/browse/skus/', label: 'SKUs' };

  const body = html`${breadcrumb([
    { href: '/', label: 'Home' },
    { label: isSku ? 'All SKUs' : 'All service plans' },
  ])}
    <h1>All Microsoft 365 ${noun}</h1>
    <p class="lede">
      Every ${isSku ? 'license SKU' : 'service plan'} in Microsoft's licensing reference,
      ${formatNumber(total)} in total. Use your browser's find to search this page, or
      <a href="/">use the search box</a>.
    </p>
    <div class="filter-bar">
      <label class="vh" for="row-filter">Filter ${noun}</label>
      <input type="search" id="row-filter" placeholder="Filter ${formatNumber(total)} ${noun}…" autocomplete="off" spellcheck="false" />
      <span class="filter-count" id="filter-count">${formatNumber(total)} of ${formatNumber(total)} shown</span>
    </div>
    <ul class="browse-list" data-filterable>${rows}</ul>
    <p class="browse-cross">
      Looking for something else? <a id="cross-list" href="${other.href}">Search all ${other.label}</a>.
    </p>`;

  return renderPage({
    title: buildTitle(`All Microsoft 365 ${noun}`),
    description: `A complete list of all ${formatNumber(total)} Microsoft 365 ${noun} in Microsoft's licensing reference, with technical names and links to full details for each.`,
    path,
    body,
    assets,
    scripts: [assets.filter],
    ...common(meta),
    jsonLdBlocks: [breadcrumbLd([['Home', '/'], [isSku ? 'All SKUs' : 'All service plans', path]])],
  });
}

/* -------------------------------------------------------- disambiguation */

/**
 * Rendered when one String ID is used by two different products, which is the
 * MCOPSTN5 case. Someone who pasted that identifier genuinely cannot tell
 * which product they hold, so listing both is the useful answer.
 */
export function renderDisambiguationPage({ slug, kind, entries, meta, assets }) {
  const isSku = kind === 'sku';
  const path = `/${isSku ? 'sku' : 'service-plan'}/${slug}`;

  const body = html`${breadcrumb([
    { href: '/', label: 'Home' },
    { href: isSku ? '/browse/skus/' : '/browse/service-plans/', label: isSku ? 'SKUs' : 'Service plans' },
    { label: slug },
  ])}
    <h1><code>${slug.toUpperCase()}</code> matches ${entries.length} ${isSku ? 'products' : 'service plans'}</h1>
    <p class="lede">
      Microsoft uses this identifier for more than one
      ${isSku ? 'product, each with its own SKU GUID' : 'service plan, each with its own GUID'}.
      Pick the one whose GUID matches yours.
    </p>
    <div class="table-wrap">
      <table class="data">
        <caption class="vh">Entries sharing the identifier ${slug}</caption>
        <thead>
          <tr><th scope="col">${isSku ? 'Product' : 'Service plan'}</th><th scope="col" class="col-guid">GUID</th><th scope="col"><span class="vh">Copy</span></th></tr>
        </thead>
        <tbody>
          ${entries.map(
            (entry, index) => html`<tr>
              <th scope="row">
                <a class="name" href="${entry.href}" id="d${index}">${entry.name}</a>
                <span class="tech">${entry.technical}</span>
                <span class="guid-inline">${entry.guid}</span>
              </th>
              <td class="col-guid">${entry.guid}</td>
              <td class="cell-copy"><button type="button" class="copy" data-copy="${entry.guid}" aria-labelledby="copy-label d${index}">Copy</button></td>
            </tr>`
          )}
        </tbody>
      </table>
    </div>
    <span id="copy-label" hidden>Copy GUID for</span>`;

  return renderPage({
    title: buildTitle(`${slug.toUpperCase()} matches ${entries.length} ${isSku ? 'products' : 'plans'}`),
    description: `Microsoft uses the identifier ${slug.toUpperCase()} for ${entries.length} different ${isSku ? 'license SKUs' : 'service plans'}, each with a different GUID. Compare them and open the one you hold.`,
    path,
    body,
    assets,
    ...common(meta),
  });
}

/* -------------------------------------------------------------- tombstone */

/**
 * The page for something Microsoft used to publish and no longer does.
 *
 * It exists because deleting the page instead is the wrong answer twice over.
 * A retired SKU keeps turning up for years in Graph exports, old licence
 * agreements and half-migrated tenants, so "what was MCOSMS2" stays a real
 * question long after Microsoft stops answering it, and we are then the only
 * source left. And the URL has been indexed and linked; 404ing it throws that
 * away for a page we can still fill honestly.
 *
 * Served as 200, not 410. The content is genuine and answers the query, so
 * telling search engines to forget it would destroy the only reason the page
 * is worth keeping.
 *
 * Only rendered for entities that actually vanished from Microsoft's files.
 * Where we withdrew something of our own making, retiredReason is "correction"
 * and no page is built, because a tombstone is a claim about Microsoft's data.
 */
export function renderTombstonePage({ kind, slug, guid, lastKnown, retiredOn, firstSeen, nowPublishedAs = null, meta, assets }) {
  const isSku = kind === 'sku';
  const path = `/${isSku ? 'sku' : 'service-plan'}/${slug}`;
  const noun = isSku ? 'SKU' : 'service plan';
  const name = lastKnown?.name || lastKnown?.technical || slug.toUpperCase();
  const technical = lastKnown?.technical || null;
  const removed = formatDate(retiredOn);

  const body = html`${breadcrumb([
    { href: '/', label: 'Home' },
    { href: isSku ? '/browse/skus/' : '/browse/service-plans/', label: isSku ? 'SKUs' : 'Service plans' },
    { label: name },
  ])}
    <p class="chips chips-eyebrow"><span class="chip chip-retired">${nowPublishedAs ? `No longer a ${noun}` : 'Removed by Microsoft'}</span></p>
    <h1>${name}</h1>
    <p class="lede">
      ${nowPublishedAs
        ? html`Microsoft no longer publishes this as a ${noun}${removed ? raw(` as of <time datetime="${esc(retiredOn)}">${esc(removed)}</time>`) : ''}.
            The same identifier is now
            <a href="${nowPublishedAs.href}">${nowPublishedAs.name}</a>, a
            ${nowPublishedAs.kind === 'sku' ? 'SKU' : 'service plan'}.`
        : html`Microsoft removed this ${noun} from its licensing reference${removed ? raw(` on <time datetime="${esc(retiredOn)}">${esc(removed)}</time>`) : ''}.
            It is no longer in the published data, so the details below are the last ones Microsoft gave.`}
    </p>
    <dl class="summary card">
      ${technical ? summaryRow({ label: isSku ? 'SKU part number' : 'Service plan name', value: technical, copyId: 'tomb-technical' }) : ''}
      ${summaryRow({ label: isSku ? 'SKU GUID' : 'Service plan GUID', value: guid, copyId: 'tomb-guid' })}
      ${firstSeen ? summaryRow({ label: 'First recorded here', value: formatDate(firstSeen), plain: true }) : ''}
      ${removed ? summaryRow({ label: 'Removed by Microsoft', value: removed, plain: true }) : ''}
    </dl>
    ${provenance(meta)}

    <h2 class="section-head">What this means</h2>
    <ul class="plain-list">
      ${nowPublishedAs
        ? html`<li>The GUID above is unchanged. Microsoft moved it rather than retiring it, so anything holding that GUID now refers to <a href="${nowPublishedAs.href}">${nowPublishedAs.name}</a>.</li>
            <li>Nothing needs to be reassigned. This is a change in how Microsoft classifies the identifier, not a change to what a tenant holds.</li>`
        : html`<li>The GUID above is still valid as an identifier. Microsoft does not reuse GUIDs, so anything holding it still refers to this ${noun}.</li>
            <li>A tenant assigned this ${noun} before it was withdrawn may still show it in Microsoft Graph or a licence report.</li>
            <li>Microsoft publishes no replacement mapping, so what to move to is not something this page can tell you.</li>`}
      <li>This page is kept at its original address so the identifier still resolves. It is not in the browse lists, because it is not current.</li>
    </ul>
    <span id="tomb-technical-label" hidden>Copy ${isSku ? 'SKU part number' : 'service plan name'}</span>
    <span id="tomb-guid-label" hidden>Copy GUID</span>
    ${ctaCard()}`;

  return renderPage({
    // "Retired" leads, because buildTitle truncates the tail and the last
    // known name alone can fill the whole 60-character budget. Appended, the
    // one word that stops someone acting on a SKU that no longer exists is
    // the first thing cut.
    title: buildTitle(nowPublishedAs ? `No longer a ${noun}: ${name}` : `Retired: ${name}`),
    description: nowPublishedAs
      ? `${name}${technical ? ` (${technical})` : ''} is no longer published as a Microsoft 365 ${noun}. The same GUID is now ${nowPublishedAs.name}, a ${nowPublishedAs.kind === 'sku' ? 'SKU' : 'service plan'}.`
      : `${name}${technical ? ` (${technical})` : ''} was a Microsoft 365 ${noun} that Microsoft removed from its licensing reference${removed ? ` on ${removed}` : ''}. Its GUID and identifiers are recorded here.`,
    path,
    body,
    assets,
    ...common(meta),
  });
}

/* ------------------------------------------------------------ about/data */

export function renderAboutPage({ meta, assets, counts }) {
  const body = html`<div class="prose">
      ${breadcrumb([{ href: '/', label: 'Home' }, { label: 'About' }])}
      <h1>About sku2name</h1>
      <p class="lede">
        A fast, free lookup for Microsoft 365 licensing identifiers. No sign-in, no tenant
        connection, no Microsoft Graph consent.
      </p>

      <h2>What it does</h2>
      <p>
        Microsoft publishes the mapping between friendly product names, SKU part numbers, GUIDs and
        service plans as a single reference table with hundreds of rows, where one row can contain
        more than a hundred service plans. It is complete and almost unusable.
      </p>
      <p>
        sku2name gives every SKU and every service plan its own page, and adds the direction
        Microsoft's table does not have: which SKUs include a given service plan.
      </p>

      <h2>What it does not do</h2>
      <p>
        sku2name keeps no license catalog of its own. Every identifier on this site comes from
        Microsoft's published reference. If Microsoft's reference is wrong, sku2name is wrong.
        It does not price licenses, recommend them, or connect to your tenant.
      </p>

      <h2>Privacy</h2>
      <p>
        There is no sign-in and no account. Lookups happen in your browser against a static index,
        so what you search for is never sent anywhere. No cookies are set.
      </p>
      <p>
        sku2name records one line per page view, so I can see which pages are useful: the page
        path, the response status, the country the request came from, the referring site, and
        your browser&#8217;s user-agent. Search terms are never recorded, and neither is your IP
        address. To count daily visitors, each request produces a short code derived from your IP
        address and browser; it resets every day and cannot be turned back into an IP address.
      </p>
      <p>
        The only thing stored on your device is your light or dark theme choice, and only if you
        change it.
      </p>

      <h2>Using it from a script</h2>
      <p>
        Every page is static HTML at a stable URL and the whole dataset is published as JSON, so
        sku2name can be read by a script or an assistant as easily as by a person.
        <a href="/llm/">How to do that</a>.
      </p>

      <h2>Independence</h2>
      <p>
        sku2name is an independent tool, not affiliated with or endorsed by Microsoft. Microsoft
        365 and Microsoft Entra are trademarks of Microsoft Corporation. It is built by
        <a href="${SITE.author.url}" rel="noopener">${SITE.author.name}</a>, paid for by
        <a href="${SITE.bsure}" rel="noopener">Bsure</a>, and the source is on
        <a href="${SITE.github}" rel="noopener">GitHub</a>.
      </p>
      ${ctaCard()}
    </div>`;

  return renderPage({
    title: buildTitle('About sku2name'),
    description: `sku2name is a free lookup for Microsoft 365 license SKUs and service plans, covering ${formatNumber(counts.skus)} SKUs and ${formatNumber(counts.servicePlans)} service plans. No sign-in, no tenant connection.`,
    path: '/about/',
    body,
    assets,
    ...common(meta),
  });
}

/**
 * The data page. "Microsoft publishes this in two places that disagree, here
 * is exactly how" is the most interesting thing on the site and the strongest
 * answer to the thin-content risk that any generated reference site carries.
 */
export function renderDataPage({ meta, assets, counts }) {
  const csv = meta.sources?.csv || {};
  const markdown = meta.sources?.markdown || {};

  const body = html`<div class="prose">
      ${breadcrumb([{ href: '/', label: 'Home' }, { label: 'Data' }])}
      <h1>Where this data comes from</h1>
      <p class="lede">
        sku2name parses what Microsoft publishes and presents it in a searchable form. It maintains
        no catalog of its own.
      </p>

      <h2>Two sources, because neither is complete</h2>
      <p>
        Microsoft publishes the same mapping twice, and the two files do not agree. Rather than
        pick one and silently lose records, sku2name reads both and merges them by GUID.
      </p>
      <ul>
        <li>
          <strong>The markdown reference</strong> in the
          <a href="https://github.com/MicrosoftDocs/entra-docs/blob/main/docs/identity/users/licensing-service-plan-reference.md" rel="noopener">entra-docs repository</a>.
          It lives in public source control, so a change is attributable to a commit.
        </li>
        <li>
          <strong>The CSV export</strong> linked from that page. It has one row per SKU and service
          plan pair with a dedicated service plan ID column, so it is far cleaner to parse.
        </li>
      </ul>
      <p>
        In the current sync, ${formatNumber(counts.skusFromCsvOnly)} SKUs appear only in the CSV,
        and ${formatNumber(counts.edgesFromMdOnly)} SKU-to-plan relationships appear only in the
        markdown. Using either file alone would silently drop real records.
      </p>

      <h2>Current sync</h2>
      <dl class="summary card">
        ${row('Data last changed', formatDate(dataUpdatedIso(meta)) || 'unknown')}
        ${row('Microsoft last updated', formatDate(meta.document?.lastUpdated) || 'unknown')}
        ${row('Document ms.date', meta.document?.msDate || 'unknown')}
        ${row('Upstream commit', markdown.commitSha ? markdown.commitSha.slice(0, 12) : 'unavailable')}
        ${row('SKUs', formatNumber(counts.skus))}
        ${row('Service plans', formatNumber(counts.servicePlans))}
        ${row('SKU to plan relationships', formatNumber(counts.edges))}
        ${row('Dataset hash', (meta.datasetHash || '').replace('sha256:', '').slice(0, 16))}
      </dl>

      <h2 id="names">How a display name is chosen</h2>
      <p>
        ${formatNumber(counts.plansWithAliases)} service plans appear in Microsoft's data under more
        than one name. sku2name picks one canonically, using a fixed rule so the same input always
        produces the same output:
      </p>
      <ol>
        <li>Set aside a name whose brackets do not close: <code>Microsoft 365 Business Voice (UK</code> loses to <code>Microsoft 365 Business Voice (UK)</code>.</li>
        <li>Set aside a name that is another spelling with characters missing from inside a word: <code>Dynamics 365 P1 Tria</code> loses to <code>Dynamics 365 P1 Trial</code>.</li>
        <li>Then prefer a name whose shape matches its kind: <code>UNDERSCORE_CAPS</code> for technical names, prose for display names.</li>
        <li>Then prefer the current brand name over one Microsoft has renamed, so <code>Azure Active Directory</code> gives way to <code>Microsoft Entra ID</code> and <code>Flow</code> to <code>Power Automate</code>.</li>
        <li>Then prefer a name that both Microsoft files agree on.</li>
        <li>Then prefer the more frequent spelling.</li>
        <li>Then prefer a display name that differs from the technical name.</li>
        <li>Finally, sort alphabetically, so the result is never ambiguous.</li>
      </ol>
      <p>
        The first two steps exist because Microsoft's CSV carries truncated names its markdown does
        not, so the complete spelling is usually sitting in the other file. Only a damaged word
        counts. A name that adds or drops a whole word is a rename rather than a defect, which is
        why <code>SharePoint (Plan 2)</code> is not replaced by <code>SharePoint Online (Plan 2)</code>.
      </p>
      <p>
        The rename step is a fixed list of Microsoft's own rebrands, because a retired name can sit
        in either file depending on which was regenerated last. It never invents a name: a spelling
        is only set aside when Microsoft has published the newer one for that same identifier
        somewhere. Where they have not, the older name stands.
      </p>
      <p>
        Every rejected spelling is kept, listed on the plan's page, and remains searchable.
        Where Microsoft provides no display name distinct from the technical name, sku2name says so
        rather than inventing one. That is the case for ${formatNumber(counts.plansWithoutFriendlyName)} plans.
      </p>

      <h2>Known caveats</h2>
      <ul>
        <li>Some technical names in Microsoft's data contain stray spaces or are ALL CAPS. These are shown as published, with obvious whitespace defects repaired.</li>
        <li>The CSV's own last-modified date is unreliable: it has read older than the markdown while carrying newer SKUs. sku2name ignores it and compares content instead.</li>
        <li>A handful of entries in the conflict tables reference plans that are not in the main table. They are shown as plain text rather than broken links.</li>
      </ul>

      <h2>Raw data</h2>
      <p>
        The normalized dataset is available as JSON:
        <a href="/data/skus.json">skus.json</a>,
        <a href="/data/service-plans.json">service-plans.json</a>,
        <a href="/data/source-meta.json">source-meta.json</a>.
      </p>

      <h2 id="history">Where the dates, former names and changelog come from</h2>
      <p>
        Microsoft publishes no changelog for the licensing reference, but the markdown half of it
        is maintained in a public repository. Replaying its commit history, and parsing every
        revision with the same code that builds this site, reconstructs one.
      </p>
      <p>
        That is where <strong>First documented</strong> and <strong>Microsoft called this</strong>
        come from. A date means the identifier first appeared in Microsoft's published reference,
        which is not the same claim as when a product existed or went on sale. Where an identifier
        was already present in the earliest revision that can be parsed, the page says
        <em>before</em> that date rather than inventing an arrival.
      </p>
      <p>
        Names Microsoft has since replaced stay searchable, so an identifier copied from an older
        agreement or export still finds the right page. Two kinds are deliberately not shown as
        former names: a retitling that only changes capitalisation or punctuation, and a spelling
        that is the current name with characters missing, which is an upstream typo rather than a
        name the product ever had. Both remain searchable.
      </p>
      <p>
        The same reconstruction produces <a href="/changes/">the changelog</a>. Two kinds of edit
        are left out of it, both because they would drown the real changes:
      </p>
      <ul class="plain-list">
        <li>
          Retitlings that only change capitalisation or punctuation. In September 2022 Microsoft
          recased 90 SKU names in a single pass, and reporting those as renames would bury the
          handful that were real.
        </li>
        <li>
          An entry Microsoft removed and later restored. Because sku2name merges both of Microsoft's
          files, a SKU that drops out of one while the other still lists it never actually
          disappears from this site, so publishing a removal and a return would describe a change
          that did not happen. Only a removal that stuck is listed.
        </li>
      </ul>

      <h2 id="license">Attribution and license</h2>
      <p>
        Microsoft's licensing reference is published in the
        <a href="${UPSTREAM_LICENSE.repoUrl}" rel="noopener">${UPSTREAM_LICENSE.repo}</a>
        repository under the
        <a href="${UPSTREAM_LICENSE.licenseUrl}" rel="noopener">MIT License</a>,
        which covers its documentation as well as its code. Unusually for a Microsoft documentation
        repository, both its <code>LICENSE</code> and <code>LICENSE-CODE</code> are MIT rather than
        the content being Creative Commons. sku2name reads the same table from both formats
        Microsoft publishes: the markdown, and the CSV the markdown links to as "a CSV version of
        this table". That license requires the copyright
        notice to travel with substantial portions of the work, so it ships with this dataset:
      </p>
      <div class="note">
        <p>Copyright (c) ${UPSTREAM_LICENSE.holder}. Licensed under the MIT License.</p>
        <p>Full text: <a href="/data/NOTICE.txt">NOTICE.txt</a>, shipped alongside the JSON downloads.</p>
      </div>
      <p>
        What sku2name adds on top is its own: the reverse index from service plans to SKUs, the
        similarity between SKUs, the canonical name selection, and the URL slugs. None of that comes from Microsoft, and it is covered by
        <a href="${SITE.github}" rel="noopener">sku2name's own MIT license</a>.
      </p>
      <p>
        The underlying facts, the identifiers and GUIDs themselves, are Microsoft's.
      </p>
    </div>`;

  return renderPage({
    title: buildTitle('Data sources and method'),
    description: `How sku2name builds its dataset: it parses both of Microsoft's published licensing references, merges them by GUID because neither is complete, and publishes the exact rules it uses to pick names.`,
    path: '/data/',
    body,
    assets,
    ...common(meta),
    jsonLdBlocks: [
      {
        '@context': 'https://schema.org',
        '@type': 'Dataset',
        name: 'Microsoft 365 SKU and service plan identifiers',
        description: `Normalized mapping of ${counts.skus} Microsoft 365 license SKUs to ${counts.servicePlans} service plans, merged from Microsoft's published markdown and CSV references.`,
        url: canonical('/data/'),
        creator: { '@type': 'Organization', name: 'Bsure', url: 'https://www.bsure.io/' },
        // Search Console flagged this as missing on 21 August 2026. It is a
        // recommended field rather than a required one, but it is also a
        // question a dataset should answer, and this one has an unambiguous
        // answer: MIT both ways. Microsoft's reference is MIT, which is why
        // NOTICE.txt ships with the data, and sku2name's own additions are MIT
        // too. The prose section on this page has said so all along; the
        // machine-readable copy simply did not.
        license: 'https://opensource.org/license/mit',
        // Both trivially true and worth stating: Google recommends it, and no
        // sign-in or tenant is the whole point of the tool.
        isAccessibleForFree: true,
        // The dataset hash, so a consumer can tell two snapshots apart without
        // diffing them. Changes only when the data changes, never on a rebuild.
        version: (meta.datasetHash || '').replace('sha256:', '').slice(0, 16) || undefined,
        isBasedOn: [markdown.url, csv.url].filter(Boolean),
        distribution: [
          { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: canonical('/data/skus.json') },
          { '@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: canonical('/data/service-plans.json') },
        ],
      },
    ],
  });
}

function row(label, value) {
  return html`<div class="summary-row"><dt>${label}</dt><dd><span class="value">${value}</span></dd></div>`;
}

/* ------------------------------------------------------------ error pages */

/**
 * The page for people wiring sku2name into something else, and for assistants
 * summarising it.
 *
 * It is not llms.txt in HTML. llms.txt is a summary at a conventional path, for
 * a crawler; this is a page someone building a script or a runbook can read,
 * carrying the worked examples and URL patterns that make the site usable
 * without the search box. Both point at the same JSON.
 *
 * There is deliberately no /llm.json. sub2tenant ships one, but no convention
 * defines that path, nothing looks for it, and it would restate llms.txt in a
 * format with no consumer. The real machine-readable surface is
 * /data/skus.json and /data/service-plans.json, which carry the data itself
 * rather than prose about it.
 */
export function renderLlmPage({ meta, assets, counts, examples }) {
  const { sku, plan } = examples;
  const body = html`<div class="prose">
      ${breadcrumb([{ href: '/', label: 'Home' }, { label: 'For scripts and assistants' }])}
      <h1>Using sku2name from a script or an assistant</h1>
      <p class="lede">
        Every page is static HTML at a stable URL, and the whole dataset is available as JSON.
        Nothing here needs a key, an account, or a rate limit.
      </p>

      <h2>URL patterns</h2>
      <p>
        Slugs are pinned to GUIDs in a committed registry, so a URL that works today keeps working
        even when Microsoft renames the product.
      </p>
      <ul>
        <li>
          <strong>A SKU</strong> is <code>/sku/&lt;string-id&gt;</code>, lowercased. For
          ${sku.stringId} that is <a href="/sku/${sku.slug}">/sku/${sku.slug}</a>.
        </li>
        <li>
          <strong>A service plan</strong> is <code>/service-plan/&lt;technical-name&gt;</code>,
          lowercased. For ${plan.technicalName} that is
          <a href="/service-plan/${plan.slug}">/service-plan/${plan.slug}</a>.
        </li>
        <li>
          <strong>Any GUID</strong> is <code>/id/&lt;guid&gt;</code>, which redirects to the right
          page whether the GUID belongs to a SKU or a service plan. Braces and a
          <code>urn:uuid:</code> prefix are accepted.
        </li>
      </ul>
      <h2>The data, as JSON</h2>
      <p>
        Prefer these over scraping the pages. They are the records the pages are built from, and
        they are regenerated whenever Microsoft's reference changes.
      </p>
      <ul>
        <li>
          <a href="/data/skus.json">/data/skus.json</a>, ${formatNumber(counts.skus)} SKUs, each
          with its string ID, GUID, product name and the service plan GUIDs it contains
        </li>
        <li>
          <a href="/data/service-plans.json">/data/service-plans.json</a>,
          ${formatNumber(counts.servicePlans)} service plans with technical and friendly names
        </li>
        <li>
          <a href="/data/source-meta.json">/data/source-meta.json</a>, counts, source URLs, and the
          date Microsoft last updated the reference
        </li>
        <li><a href="/llms.txt">/llms.txt</a>, a short summary at the conventional path</li>
      </ul>

      <h2>The direction Microsoft's reference does not have</h2>
      <p>
        Microsoft publishes SKUs with their service plans nested inside them. It cannot be read the
        other way, so "which SKUs include this service plan" has no answer in the source at all.
        sku2name builds that index and puts it above the fold on every service plan page, because
        it is the reason those pages exist.
      </p>
      <p>
        <a href="/service-plan/${plan.slug}">${plan.friendlyName || plan.technicalName}</a> appears
        in ${formatNumber(plan.skuCount)} ${plan.skuCount === 1 ? 'SKU' : 'SKUs'}, for instance.
      </p>

      <h2>What it will not tell you</h2>
      <p>
        sku2name resolves identifiers. It does not price licenses, recommend them, or connect to a
        tenant, and it stops at service plan level: it will tell you Microsoft 365 E5 includes
        Microsoft Defender for Office 365 Plan 2, not which individual features sit inside that
        plan, because Microsoft publishes no structured source for that.
      </p>
      <p>
        Everything here comes from Microsoft's published reference. If that reference is wrong,
        sku2name is wrong, and <a href="/data/">the data page</a> records which of Microsoft's two
        files each record came from.
      </p>

      <h2>Attribution</h2>
      <p>
        sku2name is an independent tool, not affiliated with or endorsed by Microsoft. Microsoft 365
        and Microsoft Entra are trademarks of Microsoft Corporation. If you quote this site, that
        sentence should travel with the answer.
      </p>
      ${ctaCard()}
    </div>`;

  return renderPage({
    title: buildTitle('sku2name for scripts and assistants'),
    description: `Stable URLs, a GUID redirect, and the whole ${formatNumber(counts.skus)}-SKU dataset as JSON. Using sku2name without the search box.`,
    path: '/llm/',
    body,
    assets,
    ...common(meta),
  });
}

export function render404Page({ meta, assets, counts }) {
  const body = html`<h1>That page is not here</h1>
    <p class="lede">The page you asked for does not exist on sku2name.</p>
    <div class="chips">
      <a class="chip" href="/">Search</a>
      <a class="chip" href="/browse/skus/">All ${formatNumber(counts.skus)} SKUs</a>
      <a class="chip" href="/browse/service-plans/">All ${formatNumber(counts.servicePlans)} service plans</a>
    </div>`;

  return renderPage({
    title: buildTitle('Page not found'),
    description: 'That page does not exist on sku2name.',
    path: '/404',
    body,
    assets,
    robots: 'noindex',
    ...common(meta),
  });
}

/**
 * Shown when a well-formed GUID is not in Microsoft's licensing reference.
 *
 * The GUID is rendered by the server from the regex-normalised value only,
 * never from the raw path segment: it is the one user-controlled string that
 * reaches HTML anywhere on this site.
 */
export function renderIdNotFoundPage({ meta, assets, guidPlaceholder = '{{GUID}}' }) {
  const body = html`<h1>That GUID is not a Microsoft 365 SKU or service plan</h1>
    <p class="lede">
      <code id="echoed-guid">${guidPlaceholder}</code> is a well-formed GUID, but it does not appear
      in Microsoft's licensing reference as a SKU or a service plan identifier.
    </p>
    <h2 class="section-head">What it might be instead</h2>
    <div class="table-wrap">
      <table class="data">
        <caption class="vh">Other things a GUID of this shape could be</caption>
        <thead><tr><th scope="col">If it is a…</th><th scope="col">Try</th></tr></thead>
        <tbody>
          <tr><th scope="row">Tenant ID or Azure subscription ID</th><td><a href="https://sub2tenant.com" rel="noopener">sub2tenant.com</a></td></tr>
          <tr><th scope="row">Entra object ID (user, group, service principal)</th><td>The Microsoft Entra admin center</td></tr>
          <tr><th scope="row">Application (client) ID</th><td>The Microsoft Entra admin center</td></tr>
          <tr><th scope="row">Retired SKU</th><td><a href="/browse/skus/">Search by name instead</a></td></tr>
        </tbody>
      </table>
    </div>`;

  return renderPage({
    title: buildTitle('GUID not found'),
    description: 'That GUID does not appear in Microsoft licensing reference as a SKU or service plan identifier.',
    path: '/id/',
    body,
    assets,
    robots: 'noindex',
    ...common(meta),
  });
}

function breadcrumbLd(pairs) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: pairs.map(([name, path], index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name,
      item: canonical(path),
    })),
  };
}
