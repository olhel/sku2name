// Sitemaps.
//
// A sitemap index with three children, even though ~1,400 URLs fits in one
// file, because it gives per-type coverage numbers in Search Console, which is
// exactly the diagnostic you want when the risk is partial indexing.
//
// lastmod only. Google ignores changefreq and priority and has said so.
//
// And lastmod is per URL, not one date stamped across the whole file. Every
// one of the 1,433 entries used to carry the document's sync date, so a page
// that had not changed since 2021 claimed to have changed this morning, and
// /changes/2021/ claimed it too. That is the fastest way to teach Google the
// signal is worthless. Dates now come from the reconstructed history: when
// that entity last actually changed.

import { SITE, canonical } from './layout.mjs';
import { skuPath } from './page-sku.mjs';
import { planPath } from './page-plan.mjs';

function urlset(paths, lastmodFor) {
  const entries = paths
    .map((path) => {
      const lastmod = lastmodFor(path);
      return `  <url>\n    <loc>${canonical(path)}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ''}\n  </url>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}

/**
 * @param {object} input
 * @param {Map<string,string>} [input.lastmodByPath] when a URL last actually
 *   changed. Anything absent falls back to the dataset's sync date.
 */
export function renderSitemaps({ skus, servicePlans, meta, extraPaths, lastmodByPath = new Map() }) {
  const fallback = meta.document?.lastUpdated || null;
  // Never claim a page changed after the data it is built from.
  const lastmodFor = (path) => {
    const own = lastmodByPath.get(path);
    if (!own) return fallback;
    return fallback && own > fallback ? fallback : own;
  };

  return {
    'sitemap-pages.xml': urlset(extraPaths, lastmodFor),
    'sitemap-skus.xml': urlset(skus.map(skuPath), lastmodFor),
    'sitemap-plans.xml': urlset(servicePlans.map(planPath), lastmodFor),
    'sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[
  ['sitemap-pages.xml', extraPaths],
  ['sitemap-skus.xml', skus.map(skuPath)],
  ['sitemap-plans.xml', servicePlans.map(planPath)],
]
  .map(([name, paths]) => {
    // The index entry carries the newest date inside that child, so a crawler
    // can skip a whole file that has not moved.
    const newest = paths.map(lastmodFor).filter(Boolean).sort().pop() || fallback;
    return `  <sitemap>\n    <loc>${SITE.origin}/${name}</loc>${newest ? `\n    <lastmod>${newest}</lastmod>` : ''}\n  </sitemap>`;
  })
  .join('\n')}
</sitemapindex>
`,
  };
}
