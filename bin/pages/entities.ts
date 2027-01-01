/**
 * The JSON-LD entity graph: the three things this site is about, named once
 * and referred to by `@id` from every page.
 */
import { AUTHOR, ORIGIN, REPO, SITE_NAME } from './constants.ts';
import { LOCALES } from './locales.ts';

/**
 * Stable identities for the three things this site is about.
 *
 * Every page used to emit its own anonymous WebApplication / SoftwareSourceCode
 * node, so 154 pages described 154 unrelated applications that happened to
 * share a name. Naming them once and referring to the name instead is what
 * turns a pile of pages into one entity described from many places -- the model
 * apple.com uses (`#organization`, `#website`, `#brand`, then
 * `manufacturer: { "@id": ... }` everywhere else). It matters more to the
 * machines that answer questions about the site than to the ones that rank it:
 * an assistant reading three of our pages should come away with one editor,
 * not three.
 */
export const ID = {
  site: `${ORIGIN}/#website`,
  app: `${ORIGIN}/#app`,
  source: `${ORIGIN}/#source`,
  person: AUTHOR.id,
};

/** The site identity is shared by every page, without promotional publisher branding. */
export const siteEntities = (): Record<string, unknown>[] => [
  {
    '@type': 'WebSite',
    '@id': ID.site,
    name: SITE_NAME,
    url: ORIGIN + '/',
    // The site is one site in seven languages, which is a fact about the site
    // and not about whichever page is being read. Each page states its own
    // language on its WebPage node.
    inLanguage: Object.keys(LOCALES),
    author: { '@id': ID.person },
    publisher: { '@id': ID.person },
  },
  // Defined here, once per page, so every reference to it resolves locally.
  { '@type': 'Person', '@id': ID.person, name: AUTHOR.name, url: AUTHOR.url, sameAs: AUTHOR.sameAs },
];

/**
 * The editor itself. One entity, `url` always the site root -- a per-page url
 * here would make each translation look like a separate product.
 */
export const appEntity = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  '@type': 'WebApplication',
  '@id': ID.app,
  name: SITE_NAME,
  url: ORIGIN + '/',
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Any (web browser)',
  browserRequirements: 'Requires a modern browser with WebAssembly support',
  isAccessibleForFree: true,
  inLanguage: Object.keys(LOCALES),
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  // The repository is the editor's other public identity, not the org's.
  sameAs: [REPO],
  isPartOf: { '@id': ID.site },
  author: { '@id': ID.person },
  publisher: { '@id': ID.person },
  ...extra,
});

/**
 * The same entity, stated with just enough to be a definition rather than a
 * dangling reference. A documentation page is a page ABOUT the editor, not a
 * listing of it -- it should not carry a price and a category and become
 * eligible for an app rich result. But `about: { "@id": ... }` pointing at
 * nothing is silently dropped by the consumer, which puts the page back to
 * describing an anonymous application. So: named, not detailed.
 */
export const appStub = (): Record<string, unknown> => ({
  '@type': 'WebApplication',
  '@id': ID.app,
  name: SITE_NAME,
  url: ORIGIN + '/',
});

/** The repository behind it, named so the node merges instead of repeating. */
export const sourceEntity = (): Record<string, unknown> => ({
  '@type': 'SoftwareSourceCode',
  '@id': ID.source,
  name: SITE_NAME,
  codeRepository: REPO,
  programmingLanguage: 'TypeScript',
  license: 'https://www.gnu.org/licenses/agpl-3.0.html',
  about: { '@id': ID.app },
});
