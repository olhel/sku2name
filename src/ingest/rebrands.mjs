// Names Microsoft has superseded, used to prefer the current one when both are
// still published. Two kinds of entry: brand renames that run across many
// products, and specific supersessions where the reconstructed history records
// Microsoft renaming one thing on one date.
//
// This exists because staleness is not a property of either source file. The
// markdown leads the CSV 5 cases to 1 on brand tokens, which looks like grounds
// for preferring it, but flipping the source preference was measured against
// the live dataset and changed 35 SKU names: it fixed 5 and broke about 13,
// including reintroducing "PowerApps" on POWERAPPS_DEV while fixing it
// elsewhere. The retired name sits in whichever file happened to be regenerated
// last, so the rule has to key on the rename rather than on the file.
//
// Renames only ever run one way, which is what makes a fixed list safe here.
// Nothing is invented: a name is only set aside when another observed spelling
// of the same GUID carries the current brand, so if Microsoft never published
// the new name for a product, the old one still wins and the page is not wrong.
//
// A general "prefer whatever the history renamed it to" rule was measured and
// rejected. It would move 24 names and only about 5 are improvements. The rest
// hand the page to a markdown defect the other ranks exist to reject:
// "Dynamics 365 Team Members_wDynamicsRetail", "RETIRED - Outlook Customer
// Manager", a Flow entry with two names and a GUID fused into one string, and
// "Office Online for Education", which is the older name Microsoft briefly
// reverted to. The history says what the markdown last said, which is not the
// same as what Microsoft currently calls a product.

/**
 * `retired` marks a candidate as carrying the old brand, `current` marks one as
 * carrying the new. A candidate matching `current` is never treated as stale,
 * which is load-bearing rather than defensive: "Power Automate per flow plan"
 * is Microsoft's current name and still contains the word "flow".
 */
export const REBRANDS = [
  {
    // Azure AD became Microsoft Entra ID in July 2023. Both spellings are still
    // published, including the bare "Azure Active Directory" on AAD_SMB.
    retired: /\bazure active directory\b/i,
    current: /\bentra\b/i,
  },
  {
    // The same rename in its abbreviated form, as in "(AAD Identity)".
    retired: /\baad\b/i,
    current: /\bentra\b/i,
  },
  {
    // Microsoft Flow became Power Automate in November 2019.
    retired: /\bflow\b/i,
    current: /\bpower automate\b/i,
  },
  {
    // PowerApps became two words, Power Apps, in 2020.
    retired: /powerapps/i,
    current: /\bpower apps\b/i,
  },
  {
    // Not a token swap like the ones above, but a whole-product rename,
    // recorded in the history on 6 November 2025.
    retired: /\bmicrosoft 365 e5 security\b/i,
    current: /\bmicrosoft defender suite\b/i,
  },
  {
    // Microsoft fixed the grammar of the education SKUs, A3 on 2 September
    // 2022 and A5 on 28 October 2022. Written against the phrase rather than
    // the tier so both are covered by one entry, and any later tier too.
    retired: /\bfor students use benefit\b/i,
    current: /\bstudent use benefits\b/i,
  },
  {
    // "for" restored on 1 September 2022, bringing the attach SKU back into
    // line with the rest of the Dynamics 365 Sales Professional family, which
    // never lost it.
    retired: /\bdynamics 365 sales professional attach\b/i,
    current: /\bdynamics 365 for sales professional attach\b/i,
  },
];

/**
 * Rank a candidate as carrying a retired brand name. Lower is better.
 *
 * @param {string} name
 * @param {string[]} allNames every observed spelling for the same entity
 */
export function rebrandRank(name, allNames) {
  for (const { retired, current } of REBRANDS) {
    if (!retired.test(name)) continue;
    if (current.test(name)) continue;
    if (allNames.some((other) => other !== name && current.test(other))) return 1;
  }
  return 0;
}
