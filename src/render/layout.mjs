// The page shell: head metadata, header, footer.

import { html, raw, esc, jsonLd } from '../lib/html.mjs';

export const SITE = {
  origin: 'https://sku2name.com',
  name: 'sku2name',
  tagline: 'Microsoft 365 SKU and service plan lookup',
  bsure: 'https://www.bsure.io/?utm_source=sku2name&utm_medium=referral',
  github: 'https://github.com/olhel/sku2name',
  author: { name: 'Olav Helland', url: 'https://www.linkedin.com/in/olavhelland/' },
  sourceUrl:
    'https://learn.microsoft.com/entra/identity/users/licensing-service-plan-reference',
};

/** Absolute canonical URL for a site-relative path. */
export function canonical(path) {
  return `${SITE.origin}${path}`;
}

/**
 * Titles are capped at 60 characters. The brand segment is dropped first and
 * the entity name never, because the name is the reason the page ranks.
 */
export function buildTitle(core, { brand = true } = {}) {
  const withBrand = `${core} · ${SITE.name}`;
  if (brand && withBrand.length <= 60) return withBrand;
  return core.length <= 60 ? core : `${core.slice(0, 59).trimEnd()}…`;
}

/** Descriptions are trimmed at a sentence boundary rather than mid-word. */
export function trimDescription(text, max = 158) {
  const value = String(text).replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const lastStop = cut.lastIndexOf('. ');
  if (lastStop > max * 0.6) return cut.slice(0, lastStop + 1);
  return `${cut.slice(0, cut.lastIndexOf(' ')).trimEnd()}…`;
}

// The only blocking script on the site. It exists to prevent a light-to-dark
// flash on first paint, which is a real CLS and perceived-quality problem.
const THEME_INIT = `try{var t=localStorage.getItem("s2n-theme");if(t==="dark"||t==="light")document.documentElement.dataset.theme=t}catch(e){}`;

function head({ title, description, path, assets, robots, jsonLdBlocks, syncedIso, extraHead }) {
  const url = canonical(path);
  return html`<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<meta name="description" content="${description}" />
${robots ? raw(`<meta name="robots" content="${esc(robots)}" />`) : ''}
<link rel="canonical" href="${url}" />
<meta property="og:type" content="article" />
<meta property="og:site_name" content="${SITE.name}" />
<meta property="og:locale" content="en_US" />
<meta property="og:url" content="${url}" />
<meta property="og:title" content="${title}" />
<meta property="og:description" content="${description}" />
<meta property="og:image" content="${SITE.origin}/assets/og/og-default.png" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="${SITE.name}, ${SITE.tagline}" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${title}" />
<meta name="twitter:description" content="${description}" />
<meta name="twitter:image" content="${SITE.origin}/assets/og/og-default.png" />
${syncedIso ? raw(`<meta name="dataset-synced" content="${esc(syncedIso)}" />`) : ''}
<link rel="icon" href="/assets/icons/favicon.svg" type="image/svg+xml" />
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<link rel="manifest" href="/site.webmanifest" />
<meta name="theme-color" content="#F2F7FE" media="(prefers-color-scheme: light)" />
<meta name="theme-color" content="#091A33" media="(prefers-color-scheme: dark)" />
<link rel="stylesheet" href="${assets.css}" />
<script>${raw(THEME_INIT)}</script>
${extraHead ? raw(extraHead) : ''}
${jsonLdBlocks.map((block) => jsonLd(block))}`;
}

function header(activePath) {
  // "/" has to match exactly. Under startsWith it is a prefix of every path
  // on the site, so every page would mark the home link as the current one.
  const isCurrent = (href) => (href === '/' ? activePath === '/' : activePath.startsWith(href));
  const link = (href, label) =>
    html`<a href="${href}"${raw(isCurrent(href) ? ' aria-current="page"' : '')}>${label}</a>`;

  return html`<header class="site-header">
  <div class="wrap">
    <span class="brand-block">
      <a class="brand" href="/">
        <span class="wordmark">sku2name</span>
        <span class="vh">${SITE.tagline}</span>
      </a>
      <span class="byline">A free tool by <a href="${SITE.bsure}" rel="noopener">bsure.</a></span>
    </span>
    <details class="nav-disclosure">
      <summary class="nav-toggle" aria-label="Menu">
        <span></span><span></span><span></span>
      </summary>
      <nav class="site-nav" aria-label="Main">
        ${link('/', 'Lookup')}
        ${link('/browse/skus/', 'All SKUs')}
        ${link('/browse/service-plans/', 'All service plans')}
        ${link('/changes/', 'Changes')}
        ${link('/about/', 'About')}
        ${link('/data/', 'Data')}
        <a href="${SITE.github}" rel="noopener">GitHub</a>
        <button type="button" class="theme-toggle" id="theme-toggle" aria-label="Theme: dark. Activate to switch to light.">
          <svg class="i i-sun" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>
          <svg class="i i-moon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/></svg>
          <span class="theme-label">Theme</span>
        </button>
      </nav>
    </details>
  </div>
</header>`;
}

function footer(syncedLabel, history) {
  // The count is the same rolling window /changes/ itself shows, computed once
  // in the build, so the footer can never advertise a number the page it links
  // to disagrees with. Omitted entirely rather than printing a zero: "0
  // changes" reads like something is broken.
  const recent = history?.recentCount;
  return html`<footer class="site-footer">
  <div class="wrap">
    <p>
      Data sourced from Microsoft Learn${syncedLabel
        ? raw(`, updated ${esc(syncedLabel)} and checked daily`)
        : ''}.
      ${recent
        ? html`Microsoft made
            <a href="/changes/">${formatNumber(recent)} change${recent === 1 ? '' : 's'} in the last 12 months</a>.`
        : ''}
    </p>
    <p>
      sku2name is an independent tool, not affiliated with or endorsed by Microsoft.
      Microsoft 365 and Microsoft Entra are trademarks of Microsoft Corporation.
    </p>
  </div>
</footer>`;
}

/**
 * @param {object} page
 * @param {object} page.assets manifest of hashed asset paths
 * @param {import('../lib/html.mjs').raw} page.body
 * @param {string[]} [page.scripts] extra deferred module scripts
 */
export function renderPage({
  title,
  description,
  path,
  body,
  assets,
  robots = null,
  jsonLdBlocks = [],
  scripts = [],
  syncedIso = null,
  syncedLabel = null,
  history = null,
  extraHead = null,
}) {
  return `<!doctype html>
<html lang="en">
<head>
${head({ title, description, path, assets, robots, jsonLdBlocks, syncedIso, extraHead })}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${header(path)}
<main id="main">
  <div class="wrap">
${body}
  </div>
</main>
${footer(syncedLabel, history)}
<p id="live-status" role="status" class="vh"></p>
<script type="module" src="${esc(assets.app)}" defer></script>
${scripts.map((src) => `<script type="module" src="${esc(src)}" defer></script>`).join('\n')}
</body>
</html>
`;
}

/** Human date for display: "14 Aug 2026". Never toLocaleDateString. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/**
 * The date sku2name's data last changed, as YYYY-MM-DD.
 *
 * Deliberately not Microsoft's "This information was last updated on ..."
 * note. Microsoft edited the reference on 29 September 2026 (Viva Glint gained
 * a service plan) without touching that note, so pages labelled with it went
 * on saying "synced 19 Aug 2026" while carrying newer data, which read as two
 * months stale. The note is still shown on /data/, under its own name.
 *
 * fetchedAt is written only by an ingest run whose dataset actually moved
 * (see ingest.mjs), so its date is the day a change reached sku2name: within a
 * day of Microsoft making it, given the daily refresh, and it covers changes
 * that only touch the CSV, which no markdown date would. Falls back to
 * Microsoft's note for a dataset written before fetchedAt existed.
 */
export function dataUpdatedIso(meta) {
  return meta?.fetchedAt?.slice(0, 10) || meta?.document?.lastUpdated || null;
}

export function formatDate(iso) {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const [, year, month, day] = match;
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

/** Thousands separator without Intl, which would vary by ICU version. */
export function formatNumber(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
