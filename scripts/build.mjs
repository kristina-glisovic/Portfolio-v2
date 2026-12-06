import { access, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const templatePath = resolve(rootDir, 'src/template.html');
const shopifyTemplatePath = resolve(rootDir, 'src/shopify-service-template.html');
const webTemplatePath = resolve(rootDir, 'src/web-service-template.html');
const webContentPath = resolve(rootDir, 'src/web-service-content.json');
const contentPath = resolve(rootDir, 'src/content.json');
const sourceStylePath = resolve(rootDir, 'src/style.css');
const sourceScriptPath = resolve(rootDir, 'src/main.js');
const sourceDevicesStylePath = resolve(rootDir, 'src/devices.css');
const outputStylePath = resolve(rootDir, 'assets/style.css');
const outputScriptPath = resolve(rootDir, 'assets/main.js');
const outputDevicesStylePath = resolve(rootDir, 'assets/devices.min.css');
const criticalCssPath = resolve(rootDir, 'assets/critical.css');
const criticalRuntimeCssPath = resolve(rootDir, 'assets/critical-runtime.css');
const criticalCssSourceHashPath = resolve(rootDir, 'assets/critical-css-source.sha256');
const checkOnly = process.argv.includes('--check');
let localeDefinitions = [];
let enabledLocaleDefinitions = [];
let localeOrder = [];
let outputConfig = {};
let webGroup;
const robotsPath = resolve(rootDir, 'robots.txt');
const sitemapPath = resolve(rootDir, 'sitemap.xml');

const fail = message => {
  throw new Error(message);
};

async function minifyAsset(source, loader, sourcefile) {
  const result = await transform(source, {
    loader,
    minify: true,
    legalComments: loader === 'css' ? 'inline' : 'none',
    sourcefile,
    target: loader === 'js' ? 'es2022' : undefined
  });
  return result.code;
}

async function assertGeneratedAsset(path, expected, label) {
  const committed = await readFile(path, 'utf8').catch(() => '');
  if (committed !== expected) fail(`${label} is stale; run npm run build`);
}

const escapeHtml = value => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

const escapeXml = value => escapeHtml(value);

function getShopifyPageGroup(content) {
  const group = content.pageGroups?.shopifyService;
  if (!group || group.defaultLocale !== 'en' || !group.locales?.en || !group.locales?.sr || !group.locales?.de) {
    fail('pageGroups.shopifyService must define en, sr and de with English as default');
  }
  const pages = group.locales;
  const requiredSections = ['meta', 'hero', 'paths', 'services', 'caseStudy', 'why', 'process', 'faq', 'finalCta'];
  for (const [locale, page] of Object.entries(pages)) {
    for (const field of ['route', 'output', 'lang', 'hreflang']) {
      if (typeof page[field] !== 'string' || !page[field]) fail(`Missing Shopify page field: ${locale}.${field}`);
    }
    if (!page.route.startsWith('/') || !page.route.endsWith('/')) fail(`Invalid Shopify route: ${page.route}`);
    if (page.output !== `${page.route.slice(1)}index.html`) fail(`Shopify output must match route: ${locale}`);
    requiredSections.forEach(section => {
      if (!page[section]) fail(`Missing Shopify page section: ${locale}.${section}`);
    });
    if (page.services.items.length !== 6 || page.faq.items.length !== 6 || page.process.items.length !== 4) {
      fail(`Shopify ${locale} page must contain six services, six FAQs and four process steps`);
    }
    assertNonEmptyStrings(page, `pageGroups.shopifyService.locales.${locale}`);
  }
  assertParity(pages.en, pages.sr, 'pageGroups.shopifyService.locales.en/sr');
  assertParity(pages.en, pages.de, 'pageGroups.shopifyService.locales.en/de');
  return group;
}

function getWebPageGroup(data) {
  if (data?.defaultLocale !== 'en' || !data.locales?.en || !data.locales?.sr || !data.locales?.de) fail('Web service page group must define en, sr and de');
  for (const [locale, page] of Object.entries(data.locales)) {
    if (!page.route?.startsWith('/') || !page.route.endsWith('/') || page.output !== `${page.route.slice(1)}index.html`) fail(`Invalid Web service route: ${locale}`);
    if (page.problems?.items?.length !== 3 || page.services?.primary?.length !== 2 || page.services?.supporting?.length !== 4 || page.work?.story?.length !== 3 || page.quality?.items?.length !== 5 || page.why?.items?.length !== 3 || page.process?.items?.length !== 4 || page.faq?.items?.length !== 6) fail(`Incomplete Web service content: ${locale}`);
    assertNonEmptyStrings(page, `webService.locales.${locale}`);
  }
  assertParity(data.locales.en, data.locales.sr, 'webService en/sr');
  assertParity(data.locales.en, data.locales.de, 'webService en/de');
  return data;
}

function pageOutputConfig(page) {
  const depth = page.output.split('/').length - 1;
  return {
    path: resolve(rootDir, page.output),
    assetPrefix: `${'../'.repeat(depth)}assets/`,
    rootPrefix: '../'.repeat(depth)
  };
}

function validateAndConfigureLocales(content) {
  const config = content.localeConfig;
  if (!config || !Array.isArray(config.locales) || !config.locales.length) {
    fail('localeConfig.locales must be a non-empty array');
  }
  if (typeof config.defaultLocale !== 'string' || !config.defaultLocale) {
    fail('localeConfig.defaultLocale is required');
  }

  const requiredFields = ['id', 'htmlLang', 'hreflang', 'ogLocale', 'route', 'output', 'code', 'label', 'contentStatus'];
  const ids = new Set();
  const routes = new Set();
  const outputs = new Set();
  const hreflangs = new Set();
  localeDefinitions = config.locales.map((definition, index) => {
    if (!definition || typeof definition !== 'object') fail(`Invalid locale definition at localeConfig.locales.${index}`);
    for (const field of requiredFields) {
      if (typeof definition[field] !== 'string' || !definition[field].trim()) {
        fail(`Missing locale configuration string: localeConfig.locales.${index}.${field}`);
      }
    }
    if (!/^[a-z]{2}(?:-[a-z0-9]+)*$/i.test(definition.id)) fail(`Invalid locale ID: ${definition.id}`);
    if (typeof definition.enabled !== 'boolean') fail(`Locale ${definition.id} enabled must be boolean`);
    if (!['approved', 'draft'].includes(definition.contentStatus)) {
      fail(`Locale ${definition.id} contentStatus must be "approved" or "draft"`);
    }
    if (definition.route !== '/' && !/^\/[a-z0-9-]+\/$/i.test(definition.route)) {
      fail(`Locale ${definition.id} route must be / or a single deterministic directory route`);
    }
    const expectedOutput = definition.route === '/' ? 'index.html' : `${definition.route.slice(1)}index.html`;
    if (definition.output !== expectedOutput) {
      fail(`Locale ${definition.id} output must be ${expectedOutput} for route ${definition.route}`);
    }
    if (ids.has(definition.id)) fail(`Duplicate locale ID: ${definition.id}`);
    if (routes.has(definition.route)) fail(`Duplicate locale route: ${definition.route}`);
    if (outputs.has(definition.output)) fail(`Duplicate locale output: ${definition.output}`);
    if (hreflangs.has(definition.hreflang)) fail(`Duplicate locale hreflang: ${definition.hreflang}`);
    ids.add(definition.id);
    routes.add(definition.route);
    outputs.add(definition.output);
    hreflangs.add(definition.hreflang);
    return { ...definition };
  });

  const defaultDefinition = localeDefinitions.find(definition => definition.id === config.defaultLocale);
  if (!defaultDefinition?.enabled) fail('localeConfig.defaultLocale must reference an enabled locale');
  if (config.defaultLocale !== 'en') fail('English must remain the x-default locale');

  enabledLocaleDefinitions = localeDefinitions.filter(definition => definition.enabled);
  if (!enabledLocaleDefinitions.length) fail('At least one locale must be enabled');
  for (const definition of enabledLocaleDefinitions) {
    if (definition.contentStatus !== 'approved') {
      fail(`Enabled locale ${definition.id} must have contentStatus "approved"`);
    }
    if (!content.locales?.[definition.id]) {
      fail(`Enabled locale ${definition.id} is missing its complete content object`);
    }
    if (content.locales[definition.id].lang !== definition.htmlLang) {
      fail(`Enabled locale ${definition.id} content lang does not match localeConfig`);
    }
    if (content.locales[definition.id].meta?.ogLocale !== definition.ogLocale) {
      fail(`Enabled locale ${definition.id} OG locale does not match localeConfig`);
    }
  }
  for (const locale of Object.keys(content.locales || {})) {
    if (!ids.has(locale)) fail(`Locale content ${locale} has no localeConfig definition`);
  }

  localeOrder = enabledLocaleDefinitions.map(definition => definition.id);
  outputConfig = Object.fromEntries(localeDefinitions.map(definition => {
    const depth = definition.output.split('/').length - 1;
    const rootPrefix = '../'.repeat(depth);
    return [definition.id, {
      path: resolve(rootDir, definition.output),
      assetPrefix: `${rootPrefix}assets/`,
      rootPrefix,
      route: definition.route,
      output: definition.output
    }];
  }));
}

const getLocaleDefinition = locale => {
  const definition = localeDefinitions.find(item => item.id === locale);
  if (!definition) fail(`Unknown locale: ${locale}`);
  return definition;
};

function normalizeSiteOrigin(origin) {
  let url;
  try {
    url = new URL(origin);
  } catch {
    fail('shared.site.origin must be a valid absolute URL');
  }
  if (url.protocol !== 'https:') fail('shared.site.origin must use HTTPS');
  if (url.pathname !== '/' || url.search || url.hash) fail('shared.site.origin must not include a path, query, or hash');
  if (url.hostname === 'example.com' || url.hostname.endsWith('.example.com')) {
    fail('Configured shared.site.origin must not use example.com');
  }
  return url.origin;
}

function getContactFormEndpoint(content) {
  const config = content.shared?.contactForm;
  if (!config || !['unconfigured', 'configured'].includes(config.endpointStatus)) {
    fail('shared.contactForm.endpointStatus must be "unconfigured" or "configured"');
  }
  if (config.endpointStatus === 'unconfigured') return '';
  if (typeof config.endpoint !== 'string' || !config.endpoint.trim()) {
    fail('shared.contactForm.endpoint is required when the contact form is configured');
  }
  if (config.endpoint === '/api/contact') return config.endpoint;
  let endpoint;
  try {
    endpoint = new URL(config.endpoint);
  } catch {
    fail('shared.contactForm.endpoint must be a valid absolute URL');
  }
  if (endpoint.protocol !== 'https:') fail('shared.contactForm.endpoint must use HTTPS');
  if (endpoint.hostname === 'example.com' || endpoint.hostname.endsWith('.example.com')) {
    fail('shared.contactForm.endpoint must not use example.com');
  }
  return endpoint.href;
}

function buildSeoContext(locale, content) {
  const configured = content.shared.site.originStatus === 'configured';
  if (!configured) return { configured };
  const origin = normalizeSiteOrigin(content.shared.site.origin);
  const canonical = `${origin}${outputConfig[locale].route}`;
  const localeUrls = Object.fromEntries(enabledLocaleDefinitions.map(definition => [
    definition.id,
    `${origin}${definition.route}`
  ]));
  const defaultUrl = localeUrls[content.localeConfig.defaultLocale];
  const ogImageUrl = `${origin}/${content.shared.site.ogImagePath.replace(/^\/+/, '')}`;
  const personId = `${defaultUrl}#person`;
  const localeMeta = content.locales[locale].meta;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Person',
        '@id': personId,
        name: content.shared.name,
        url: defaultUrl,
        jobTitle: localeMeta.schemaJobTitle,
        sameAs: [
          content.shared.urls.linkedin,
          content.shared.urls.instagram
        ],
        homeLocation: {
          '@type': 'Country',
          name: content.shared.site.country
        },
        knowsAbout: content.shared.site.knowsAbout,
        alumniOf: content.shared.site.alumniOf.map(name => ({
          '@type': 'CollegeOrUniversity',
          name
        }))
      },
      {
        '@type': 'WebSite',
        '@id': `${canonical}#website`,
        url: canonical,
        name: localeMeta.schemaWebsiteName,
        inLanguage: localeMeta.schemaLanguage,
        author: { '@id': personId },
        publisher: { '@id': personId }
      }
    ]
  };
  return { configured, canonical, defaultUrl, localeUrls, ogImageUrl, jsonLd };
}

function getPath(context, path) {
  const value = path.split('.').reduce((current, part) => current?.[part], context);
  if (typeof value !== 'string' || !value.trim()) {
    fail(`Missing required string: ${path}`);
  }
  return value;
}

function getValue(context, path) {
  const value = path.split('.').reduce((current, part) => current?.[part], context);
  if (value === undefined || value === null) fail(`Missing required value: ${path}`);
  return value;
}

function assertNonEmptyStrings(value, path) {
  if (typeof value === 'string') {
    if (value === '' && /^webService\.locales\.[^.]+\.hero\.support$/.test(path)) return;
    if (!value.trim()) fail(`Empty string at ${path}`);
    if (/[<>]/.test(value)) fail(`Unrestricted HTML is not allowed in content: ${path}`);
    return;
  }
  if (typeof value === 'boolean') return;
  if (Array.isArray(value)) {
    if (!value.length) {
      if (path.endsWith('.testimonials.entries')) return;
      fail(`Empty array at ${path}`);
    }
    value.forEach((item, index) => assertNonEmptyStrings(item, `${path}.${index}`));
    return;
  }
  if (!value || typeof value !== 'object') fail(`Invalid content value at ${path}`);
  const entries = Object.entries(value);
  if (!entries.length) fail(`Empty object at ${path}`);
  entries.forEach(([key, item]) => assertNonEmptyStrings(item, `${path}.${key}`));
}

function assertParity(left, right, path = 'locales') {
  if (typeof left !== typeof right) fail(`Locale type mismatch at ${path}`);
  if (Array.isArray(left) !== Array.isArray(right)) fail(`Locale collection mismatch at ${path}`);
  if (Array.isArray(left)) {
    if (left.length !== right.length) fail(`Locale array length mismatch at ${path}`);
    left.forEach((item, index) => {
      if (item && typeof item === 'object' && 'id' in item && item.id !== right[index]?.id) {
        fail(`Locale stable ID mismatch at ${path}.${index}`);
      }
      assertParity(item, right[index], `${path}.${index}`);
    });
    return;
  }
  if (left && typeof left === 'object') {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    if (JSON.stringify(leftKeys) !== JSON.stringify(rightKeys)) fail(`Locale key mismatch at ${path}`);
    leftKeys.forEach(key => assertParity(left[key], right[key], `${path}.${key}`));
  }
}

function validateDraftTestimonialLocales(content) {
  const drafts = content.draftLocales;
  if (drafts === undefined) return;
  if (!drafts || typeof drafts !== 'object' || Array.isArray(drafts)) {
    fail('draftLocales must be an object when provided');
  }

  const referenceEntries = content.locales?.[content.localeConfig.defaultLocale]?.testimonials?.entries;
  if (!Array.isArray(referenceEntries)) fail('Default locale testimonial entries are missing');

  for (const [locale, draft] of Object.entries(drafts)) {
    const definition = localeDefinitions.find(item => item.id === locale);
    if (!definition) fail(`Draft locale ${locale} has no localeConfig definition`);
    if (definition.enabled) fail(`Enabled locale ${locale} cannot use draftLocales`);
    if (definition.contentStatus !== 'draft') fail(`Draft locale ${locale} must have contentStatus "draft"`);
    if (!draft || typeof draft !== 'object' || Array.isArray(draft)) fail(`Invalid draft locale object: ${locale}`);
    if (draft.lang !== definition.htmlLang) fail(`Draft locale ${locale} lang does not match localeConfig`);

    const testimonials = draft.testimonials;
    if (!testimonials || typeof testimonials !== 'object' || Array.isArray(testimonials)) {
      fail(`Draft locale ${locale} testimonials must be an object`);
    }
    if (typeof testimonials.verifiedLabel !== 'string' || !testimonials.verifiedLabel.trim()) {
      fail(`Draft locale ${locale} testimonial verifiedLabel is required`);
    }
    if (!Array.isArray(testimonials.entries)) fail(`Draft locale ${locale} testimonial entries must be an array`);
    if (testimonials.entries.length !== referenceEntries.length) {
      fail(`Draft locale ${locale} testimonial count must match the default locale`);
    }

    testimonials.entries.forEach((entry, index) => {
      const reference = referenceEntries[index];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        fail(`Invalid draft testimonial at draftLocales.${locale}.testimonials.entries.${index}`);
      }
      if (entry.id !== reference.id) {
        fail(`Draft locale ${locale} testimonial stable ID/order mismatch at index ${index}`);
      }
      for (const field of ['quote', 'name', 'role', 'company', 'location', 'service']) {
        if (typeof entry[field] !== 'string' || !entry[field].trim()) {
          fail(`Missing draft testimonial ${field} at draftLocales.${locale}.testimonials.entries.${index}`);
        }
      }
      if (entry.name !== reference.name || entry.company !== reference.company || entry.service !== reference.service) {
        fail(`Draft locale ${locale} testimonial identity mismatch for ${entry.id}`);
      }
      if (entry.isDemo !== false || entry.verified !== true) {
        fail(`Draft locale ${locale} testimonial ${entry.id} must remain a verified real testimonial`);
      }
      if ((entry.image || null) !== (reference.image || null)) {
        fail(`Draft locale ${locale} testimonial image mismatch for ${entry.id}`);
      }
    });
  }
}

function setAttribute(tag, name, value) {
  const escaped = escapeHtml(value);
  const attribute = new RegExp(`\\s${name}="[^"]*"`);
  if (attribute.test(tag)) return tag.replace(attribute, ` ${name}="${escaped}"`);
  return tag.replace(/\s*\/?\>$/, ending => ` ${name}="${escaped}"${ending}`);
}

function applyAttributeDirective(html, directive, attribute, context) {
  const marker = `data-content-${directive}`;
  const tagPattern = new RegExp(`<([a-z][\\w-]*)([^>]*\\s${marker}="([^"]+)"[^>]*)>`, 'gi');
  return html.replace(tagPattern, fullTag => {
    const key = fullTag.match(new RegExp(`${marker}="([^"]+)"`, 'i'))?.[1];
    let updated = fullTag.replace(new RegExp(`\\s${marker}="[^"]+"`, 'i'), '');
    updated = setAttribute(updated, attribute, getPath(context, key));
    return updated;
  });
}

function localeHref(currentLocale, targetLocale) {
  if (currentLocale === targetLocale) return './';
  const current = outputConfig[currentLocale];
  const target = outputConfig[targetLocale];
  if (target.route === '/') return current.route === '/' ? './' : '../';
  if (current.route === '/') return target.route.slice(1);
  return `../${target.route.slice(1)}`;
}

function renderLanguageCode({ id, code }) {
  const country = { en: 'us', sr: 'rs', de: 'de' }[id];
  const flag = country ? `<img src="{{assetPrefix}}flags/${country}.svg" alt="" width="18" height="12" decoding="async">` : '';
  return `<span class="language-menu-code" aria-hidden="true">${flag}${escapeHtml(code)}</span>`;
}

function renderLocaleMenu(locale, context, variant) {
  const current = getLocaleDefinition(locale);
  const menuId = `language-menu-${variant}`;
  const triggerLabel = `${context.ui.languageMenuLabel}. ${context.ui.languageCurrent}: ${current.label}`;
  const options = localeDefinitions.map(definition => {
    const isCurrent = definition.id === locale;
    if (!definition.enabled) {
      return `        <span class="language-menu-option is-disabled" role="menuitem" aria-disabled="true" tabindex="-1" lang="${definition.htmlLang}" data-locale="${definition.id}" aria-label="${escapeHtml(`${definition.label}. ${context.ui.languageUnavailable}`)}">
          ${renderLanguageCode(definition)}
        </span>`;
    }
    return `        <a class="language-menu-option${isCurrent ? ' is-current' : ''}" role="menuitem" href="${localeHref(locale, definition.id)}?locale=${definition.id}" lang="${definition.htmlLang}" hreflang="${definition.hreflang}" aria-label="${escapeHtml(definition.label)}"${isCurrent ? ' aria-current="page"' : ''}>
          ${renderLanguageCode(definition)}
        </a>`;
  }).join('\n');

  return `<div class="language-menu language-menu--${variant}" data-language-menu>
      <button class="language-menu-trigger" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="${menuId}" aria-label="${escapeHtml(triggerLabel)}">
        ${renderLanguageCode(current)}
        <svg viewBox="0 0 12 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m1 1.5 5 5 5-5"/></svg>
      </button>
      <div class="language-menu-popover" id="${menuId}" role="menu" aria-label="${escapeHtml(context.ui.languageMenuLabel)}" hidden>
${options}
      </div>
    </div>`;
}

function renderShopifyLocaleMenu(locale, group, context, variant) {
  const menuId = `language-menu-${variant}`;
  const current = getLocaleDefinition(locale);
  const options = ['en', 'sr', 'de'].map(id => {
    const page = group.locales[id];
    const isCurrent = id === locale;
    const definition = getLocaleDefinition(id);
    return `        <a class="language-menu-option${isCurrent ? ' is-current' : ''}" role="menuitem" href="${escapeHtml(page.route)}" lang="${escapeHtml(page.lang)}" hreflang="${escapeHtml(page.hreflang)}" aria-label="${escapeHtml(definition.label)}"${isCurrent ? ' aria-current="page"' : ''}>
          ${renderLanguageCode(definition)}
        </a>`;
  }).join('\n');
  const triggerLabel = `${context.ui.languageMenuLabel}. ${context.ui.languageCurrent}: ${current.label}`;
  return `<div class="language-menu language-menu--${variant}" data-language-menu>
      <button class="language-menu-trigger" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="${menuId}" aria-label="${escapeHtml(triggerLabel)}">
        ${renderLanguageCode(current)}
        <svg viewBox="0 0 12 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m1 1.5 5 5 5-5"/></svg>
      </button>
      <div class="language-menu-popover" id="${menuId}" role="menu" aria-label="${escapeHtml(context.ui.languageMenuLabel)}" hidden>
${options}
      </div>
    </div>`;
}

function renderServicesNav(locale, content, variant, currentRoute = '') {
  const page = content.pageGroups.shopifyService.locales[locale];
  const label = currentRoute ? page.nav.servicesLabel : content.locales[locale].nav.items[0].label;
  const href = '#services';
  const submenuLabel = page.breadcrumb.current;
  const output = currentRoute ? page : content.localeConfig.locales.find(item => item.id === locale);
  const iconPath = `${pageOutputConfig(output).assetPrefix}brand/shopify-logo-inverted-primary.svg`;
  const webPage = webGroup.locales[locale];
  const currentClass = currentRoute ? ' has-current-page' : '';
  const renderLink = (route, title, icon) => `<a href="${escapeHtml(route)}" class="nav-services-destination"${route === currentRoute ? ' aria-current="page"' : ''}>${icon}<span class="nav-services-label">${escapeHtml(title)}</span></a>`;
  const shopifyIcon = `<span class="nav-services-icon" aria-hidden="true"><img src="${iconPath}" alt="" width="84" height="24" loading="lazy" decoding="async" /></span>`;
  const webIcon = '<span class="nav-services-icon nav-services-icon-web" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="m7.5 7-5 5 5 5m9-10 5 5-5 5m-3-12-3 14"/></svg></span>';
  const links = renderLink(page.route, submenuLabel, shopifyIcon)
    + renderLink(webPage.route, webPage.nav.servicesTitle, webIcon);
  const menuLabel = `${label}: ${submenuLabel}, ${webPage.nav.servicesTitle}`;
  if (variant === 'mobile') {
    return `<div class="nav-services nav-services--mobile${currentClass}" data-services-menu>
      <div class="nav-services-row"><a href="${href}" class="nav-mobile-link">${escapeHtml(label)}</a><button type="button" class="nav-services-trigger" aria-expanded="false" aria-controls="services-submenu-mobile" aria-label="${escapeHtml(menuLabel)}"><svg viewBox="0 0 12 8" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m1 1.5 5 5 5-5"/></svg></button></div>
      <div class="nav-services-popover" id="services-submenu-mobile" hidden>${links}</div>
    </div>`;
  }
  return `<div class="nav-services${currentClass}" data-services-menu>
    <a href="${href}" class="nav-services-main">${escapeHtml(label)}</a><button type="button" class="nav-services-trigger" aria-expanded="false" aria-controls="services-submenu-desktop" aria-label="${escapeHtml(menuLabel)}"><svg viewBox="0 0 12 8" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m1 1.5 5 5 5-5"/></svg></button>
    <div class="nav-services-popover" id="services-submenu-desktop" hidden>${links}</div>
  </div>`;
}

function renderList(items, className, renderItem) {
  return `<ul class="${className}">${items.map(renderItem).join('')}</ul>`;
}

function renderFaqItems(items) {
  return items.map(item => (
    `<details class="shopify-faq-item" open data-reading-accent>
      <summary>${escapeHtml(item.question)}</summary>
      <div class="shopify-faq-answer"><p>${escapeHtml(item.answer)}</p></div>
    </details>`
  )).join('');
}

function renderProjectImageDialog(labels, initialImage) {
  return `<dialog class="web-gallery-dialog" aria-labelledby="project-image-title">
    <div class="web-gallery-toolbar">
      <output class="web-gallery-count" aria-live="polite"></output>
      <form method="dialog"><button class="web-gallery-control" type="submit" aria-label="${escapeHtml(labels.closeImage)}" autofocus>×</button></form>
    </div>
    <img class="web-gallery-full" src="${escapeHtml(initialImage)}" alt="" loading="lazy" decoding="async">
    <div class="web-gallery-navigation">
      <button class="web-gallery-control" type="button" data-gallery-step="-1" aria-label="${escapeHtml(labels.previousImage)}">←</button>
      <p id="project-image-title" data-gallery-caption></p>
      <button class="web-gallery-control" type="button" data-gallery-step="1" aria-label="${escapeHtml(labels.nextImage)}">→</button>
    </div>
    <div class="web-gallery-thumbnails" role="group" aria-label="${escapeHtml(labels.galleryTitle)}"></div>
  </dialog>`;
}

function renderProjectGallery(project, labels, items) {
  const chapters = items.map(item => {
    const image = escapeHtml(item.image);
    const title = escapeHtml(item.title);
    const label = escapeHtml(`${labels.expandImage} – ${item.title}`);
    return `<article class="web-work-item shopify-enter" id="${project}-${item.id}">
        <div class="web-gallery-copy"><h4>${title}</h4><p>${escapeHtml(item.copy)}</p></div>
        <a class="web-gallery-image" href="${image}" aria-label="${label}" data-gallery-title="${title}">
          <img src="${image}" alt="${escapeHtml(item.alt)}" width="${item.width}" height="${item.height}" loading="lazy" decoding="async">
          <span class="web-gallery-enlarge">${escapeHtml(labels.expandImage)} <span aria-hidden="true">↗</span></span>
        </a>
      </article>`;
  }).join('');
  return `<div class="divider" aria-hidden="true"></div>
      <section class="web-gallery" data-project-gallery id="${project}-gallery" aria-labelledby="${project}-gallery-title">
        <h3 id="${project}-gallery-title" class="shopify-enter">${escapeHtml(labels.galleryTitle)}</h3>
        <div class="web-gallery-layout">
          <div class="web-gallery-grid">${chapters}</div>
          <a class="web-gallery-stage" aria-label="${escapeHtml(labels.expandImage)}"></a>
        </div>
        ${renderProjectImageDialog(labels, items[0].image)}
      </section>`;
}

function renderRelatedProject(route, assetPrefix, project, labels) {
  return `<a class="related-project shopify-enter" href="${escapeHtml(route)}#work">
    <img src="${escapeHtml(assetPrefix + project.image)}" alt="" width="${project.width}" height="${project.height}" loading="lazy" decoding="async">
    <span class="related-project-copy">
      <span class="related-project-label">${escapeHtml(labels.nextProject)}</span>
      <strong>${escapeHtml(project.title)}</strong>
      <span class="related-project-summary">${escapeHtml(project.summary)}</span>
    </span>
    <span class="related-project-arrow" aria-hidden="true">↗</span>
  </a>`;
}

function buildShopifySeo(locale, page, group, content, serviceType = 'Shopify development') {
  const origin = normalizeSiteOrigin(content.shared.site.origin);
  const canonical = `${origin}${page.route}`;
  const urls = Object.fromEntries(Object.entries(group.locales).map(([id, item]) => [id, `${origin}${item.route}`]));
  const personId = `${origin}/#person`;
  const webPageId = `${canonical}#webpage`;
  return {
    canonical,
    localeUrls: urls,
    defaultUrl: urls[group.defaultLocale],
    ogImageUrl: `${origin}/${content.shared.site.ogImagePath.replace(/^\/+/, '')}`,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'WebPage', '@id': webPageId, url: canonical, name: page.meta.title,
          description: page.meta.description, inLanguage: page.lang, about: { '@id': `${canonical}#service` },
          author: { '@id': personId }
        },
        {
          '@type': 'Service', '@id': `${canonical}#service`, name: page.hero.title,
          description: page.hero.intro, serviceType, provider: { '@id': personId },
          areaServed: [{ '@type': 'Country', name: 'Serbia' }, { '@type': 'Place', name: 'International' }],
          url: canonical
        },
        {
          '@type': 'BreadcrumbList', '@id': `${canonical}#breadcrumb`, itemListElement: [
            { '@type': 'ListItem', position: 1, name: page.breadcrumb.home, item: `${origin}${content.localeConfig.locales.find(item => item.id === locale).route}` },
            { '@type': 'ListItem', position: 2, name: page.breadcrumb.current, item: canonical }
          ]
        }
      ]
    }
  };
}

function applyContent(template, context) {
  let html = template;
  html = html.replace(/<([a-z][\w-]*)([^>]*?)\sdata-content="([^"]+)"([^>]*)>([\s\S]*?)<\/\1>/gi,
    (_, tag, before, key, after) => `<${tag}${before}${after}>${escapeHtml(getPath(context, key))}</${tag}>`);
  html = applyAttributeDirective(html, 'aria-label', 'aria-label', context);
  html = applyAttributeDirective(html, 'alt', 'alt', context);
  html = applyAttributeDirective(html, 'content', 'content', context);
  html = html.replace(/\{\{json:([^}]+)\}\}/g, (_, key) => JSON.stringify(getValue(context, key)).replaceAll('<', '\\u003c'));
  html = html.replace(/\{\{(text|attr):([^}]+)\}\}/g, (_, __, key) => escapeHtml(getPath(context, key)));
  html = html.replace(/\{\{heading:([^}]+)\}\}/g, (_, key) => {
    const title = getPath(context, `${key}.title`);
    const highlight = getPath(context, `${key}.titleHighlight`);
    const start = title.indexOf(highlight);
    if (start < 0 || start !== title.lastIndexOf(highlight) || highlight === title || highlight !== highlight.trim()) {
      fail(`Heading highlight must match one distinct phrase in ${key}.title`);
    }
    const before = escapeHtml(title.slice(0, start)).replaceAll('\n', '<br />');
    const after = escapeHtml(title.slice(start + highlight.length)).replaceAll('\n', '<br />');
    return `${before}<span class="gradient-text">${escapeHtml(highlight)}</span>${after}`;
  });
  return html;
}

function renderShopifyPage(template, locale, group, content, criticalCss, contactFormMarkup, contactDirectMarkup) {
  const page = group.locales[locale];
  const config = pageOutputConfig(page);
  const seo = buildShopifySeo(locale, page, group, content);
  const galleryUi = webGroup.locales[locale].work;
  const galleryImages = Object.fromEntries(['collection', 'product', 'prescription'].map(id => [
    id, { image: `${config.assetPrefix}projects/mystar-${id}.avif`, width: '3024', height: '1964' }
  ]));
  const prescriptionImage = galleryImages.prescription;
  const context = { ...page, contact: content.locales[locale].contact, sectionOverview: content.locales[locale].sectionOverview, shared: content.shared, seo, galleryUi, prescriptionImage };
  const galleryItems = Object.entries(galleryImages).map(([id, image]) => {
    const { caption, ...visual } = page.caseStudy.visuals[id];
    return {
      ...visual,
      id: `gallery-${id}`,
      title: caption,
      ...image
    };
  });
  const alternates = Object.entries(group.locales).map(([id, item]) => (
    `<link rel="alternate" hreflang="${escapeHtml(item.hreflang)}" href="${escapeHtml(seo.localeUrls[id])}" />`
  ));
  alternates.push(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(seo.defaultUrl)}" />`);
  const ogAlternates = Object.entries(group.locales).filter(([id]) => id !== locale)
    .map(([, item]) => `<meta property="og:locale:alternate" content="${escapeHtml(item.meta.ogLocale)}" />`).join('\n  ');
  const serviceItems = page.services.items.map((item, index) => `
          <li id="service-${escapeHtml(item.id)}" class="shopify-service-item process-flow-item">
            <div class="process-step-marker" aria-hidden="true">
              <span class="process-step-number">${String(index + 1).padStart(2, '0')}</span>
            </div>
            <div class="process-step-content">
              <h3>${escapeHtml(item.title)}</h3>
              <p>${escapeHtml(item.copy)}</p>
            </div>
          </li>`).join('');
  const pathIcons = [
    '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4.5 13.5h23v14h-23zM5.5 6h21l2 7.5h-25zM11.5 13.5v14M17 13.5v14M23 13.5v14M5.5 20h22"/></svg>',
    '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 9h22M5 16h22M5 23h22"/><circle cx="11" cy="9" r="2.5" fill="var(--bg-1)"/><circle cx="21" cy="16" r="2.5" fill="var(--bg-1)"/><circle cx="14" cy="23" r="2.5" fill="var(--bg-1)"/></svg>'
  ];
  const pathOptions = page.paths.items.map((item, index) => `
          <article class="shopify-path-option shopify-enter">
            <div class="shopify-path-card-head">
              <span class="shopify-path-icon" aria-hidden="true">${pathIcons[index]}</span>
              <h3>${escapeHtml(item.title)}</h3>
            </div>
            <ul class="shopify-path-points shopify-path-points-full" role="list">
              ${item.points.map(point => `<li>${escapeHtml(point)}</li>`).join('\n              ')}
            </ul>
            <ul class="shopify-path-points shopify-path-points-mobile" role="list">
              ${item.mobilePoints.map(point => `<li>${escapeHtml(point)}</li>`).join('\n              ')}
            </ul>
          </article>`).join('');
  const whyIconPaths = {
    ownership: '<path d="M5 7.5h16a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-8l-5 4v-4H5a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3Z"/><path d="M10 12.5h9M10 16.5h6"/>',
    'business-fit': '<rect x="3" y="3" width="9" height="9" rx="1.5"/><rect x="16" y="3" width="9" height="9" rx="1.5"/><rect x="3" y="16" width="9" height="9" rx="1.5"/><path d="M16 20.5h9M20.5 16v9"/>',
    quality: '<path d="M14 2.5 24 6v7.5c0 6-4.2 9.5-10 12-5.8-2.5-10-6-10-12V6l10-3.5Z"/><path d="m9.5 14 3.1 3.1 6-6"/>',
    communication: '<rect x="4" y="3" width="20" height="22" rx="2"/><path d="m8 9 1.5 1.5L12 8M15 9h5m-12 7 1.5 1.5L12 15m3 1h5"/>'
  };
  const whyCard = item => `<article class="shopify-why-card shopify-enter"><div class="shopify-why-card-head"><span class="shopify-why-icon" aria-hidden="true"><svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" focusable="false">${whyIconPaths[item.id]}</svg></span><h3>${escapeHtml(item.title)}</h3></div><p>${escapeHtml(item.copy)}</p></article>`;
  let html = template
    .replace('{{seoHeadAlternates}}', alternates.join('\n  '))
    .replace('{{ogAlternateLocales}}', ogAlternates)
    .replace('{{localeMenu:desktop}}', renderShopifyLocaleMenu(locale, group, context, 'desktop'))
    .replace('{{servicesNav:desktop}}', renderServicesNav(locale, content, 'desktop', page.route))
    .replace('{{servicesNav:mobile}}', renderServicesNav(locale, content, 'mobile', page.route))
    .replaceAll('{{homePath}}', content.localeConfig.locales.find(item => item.id === locale).route)
    .replaceAll('{{contactPath}}', '#contact')
    .replace('{{contactForm}}', contactFormMarkup)
    .replace('{{contactDirect}}', contactDirectMarkup)
    .replaceAll('{{contactFormEndpoint}}', escapeHtml(getContactFormEndpoint(content)))
    .replace('{{projectGallery}}', () => renderProjectGallery('mystar', galleryUi, galleryItems))
    .replace('{{relatedProject}}', () => renderRelatedProject(webGroup.locales[locale].route, config.assetPrefix, {
      title: galleryUi.title,
      image: 'projects/kg-dev-residences.webp',
      width: 1280,
      height: 720,
      summary: content.locales[locale].featuredProjects.residences
    }, content.locales[locale].featuredProjects))
    .replace('{{pathOptions}}', () => pathOptions)
    .replace('{{serviceItems}}', () => serviceItems)
    .replace('{{whyCards}}', `<div class="shopify-why-grid">${page.why.items.map(whyCard).join('')}</div>`)
    .replace('{{processSteps}}', () => page.process.items.map(step => `
          <li>
            <span class="shopify-process-number" aria-hidden="true">${escapeHtml(step.number)}</span>
            <div class="shopify-process-step-copy">
              <h3>${escapeHtml(step.title)}</h3>
              <p>${escapeHtml(step.copy)}</p>
            </div>
          </li>`).join(''))
    .replace('{{faqItems}}', () => renderFaqItems(page.faq.items))
    .replace('{{criticalCss}}', criticalCss)
    .replaceAll('{{assetPrefix}}', config.assetPrefix)
    .replaceAll('{{rootPrefix}}', config.rootPrefix);
  html = applyContent(html, context);
  html = html.replace('<!DOCTYPE html>', '<!DOCTYPE html>\n<!-- Generated file. Edit src/shopify-service-template.html or src/content.json and run npm run build. -->');
  return html.replace(/[ \t]+$/gm, '');
}

function renderWebPage(template, locale, group, content, criticalCss, contactFormMarkup, contactDirectMarkup) {
  const page = group.locales[locale];
  const config = pageOutputConfig(page);
  const seo = buildShopifySeo(locale, page, group, content, 'Web development');
  const sharedPage = content.pageGroups.shopifyService.locales[locale];
  const context = { ...sharedPage, ...page, nav: { ...sharedPage.nav, ...page.nav, primaryAria: content.locales[locale].nav.primaryAria, mobileAria: content.locales[locale].nav.mobileAria }, contact: content.locales[locale].contact, sectionOverview: content.locales[locale].sectionOverview, shared: content.shared, seo };
  const alternates = Object.entries(group.locales).map(([id, item]) => `<link rel="alternate" hreflang="${escapeHtml(item.hreflang)}" href="${escapeHtml(seo.localeUrls[id])}" />`);
  alternates.push(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(seo.defaultUrl)}" />`);
  const ogAlternates = Object.entries(group.locales).filter(([id]) => id !== locale).map(([, item]) => `<meta property="og:locale:alternate" content="${escapeHtml(item.meta.ogLocale)}" />`).join('\n  ');
  const primaryIconPaths = {
    'website-development': 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 8h18m-9 3v6m-3-3h6',
    'website-redesign': 'M11 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5M8 9h2m-2 4h1m-1 4h5m-1-3 1-4 6-6a1.4 1.4 0 0 1 2 2l-6 6-3 2Zm5-8 2 2'
  };
  const qualityIconPaths = {
    performance: 'M4.9 18a9 9 0 1 1 14.2 0H4.9ZM12 14l3.5-3.5M6.5 13H7m5-5v.5m5 4.5h.5',
    accessibility: 'M12 4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM5 9l7 1.5L19 9M12 10.5V15m0 0-3.5 5m3.5-5 3.5 5',
    seo: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.2 15.2 20 20m-12-9.5h5',
    responsive: 'M12 17H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h15a1 1 0 0 1 1 1v2M7 20h5m3-8a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-7Zm3 5.5h.01',
    maintenance: 'M15 7l2 2 3-3a5 5 0 0 1-6.5 6.5l-6.7 6.7a2 2 0 1 1-2.8-2.8l6.7-6.7A5 5 0 0 1 18 4l-3 3Z'
  };
  const problemIconPaths = {
    'outdated-design': 'M12 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5M3 8h18M18 12.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM18 14.5V17l1.5 1',
    findability: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM15.2 15.2 20 20',
    performance: qualityIconPaths.performance
  };
  const collaborationIconPaths = {
    communication: 'M20 14a2 2 0 0 1-2 2H9l-5 4V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2ZM8 8h8m-8 4h5',
    judgment: 'M8 6 3 11l5 5m8-10 5 5-5 5m-3-12-2 14',
    delivery: 'M9 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M9 3h6v4H9ZM8.5 14l2.5 2.5 4.5-5'
  };
  const renderIcon = (path, className) => `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
  const storyIconPaths = [
    'M12 22s6.5-6.2 6.5-12A6.5 6.5 0 0 0 5.5 10c0 5.8 6.5 12 6.5 12Z M14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    'm12 3 9 5-9 5-9-5 9-5Z M3 12l9 5 9-5 M3 16l9 5 9-5',
    'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z M8 12l2.5 2.5L16 9'
  ];
  const galleryImages = [
    { id: 'building-3d', width: 1200, height: 750 },
    { id: 'facade', width: 2160, height: 1369 },
    { id: 'floor-plan', width: 3024, height: 1964 },
    { id: 'interiors', width: 1512, height: 982 },
    { id: 'finder', width: 3024, height: 1964 },
    { id: 'themes', width: 3024, height: 1964 }
  ];
  if (page.work.items?.length !== galleryImages.length) fail(`Web ${locale}: each gallery image must have one caption`);
  let html = template
    .replace('{{seoHeadAlternates}}', alternates.join('\n  '))
    .replace('{{ogAlternateLocales}}', ogAlternates)
    .replace('{{localeMenu:desktop}}', renderShopifyLocaleMenu(locale, group, context, 'desktop'))
    .replace('{{servicesNav:desktop}}', renderServicesNav(locale, content, 'desktop', page.route))
    .replace('{{servicesNav:mobile}}', renderServicesNav(locale, content, 'mobile', page.route))
    .replaceAll('{{homePath}}', content.localeConfig.locales.find(item => item.id === locale).route)
    .replaceAll('{{contactPath}}', '#contact')
    .replace('{{relatedProject}}', () => renderRelatedProject(content.pageGroups.shopifyService.locales[locale].route, config.assetPrefix, {
      title: 'MyStar',
      image: 'projects/mystar-next-project.webp',
      width: 1500,
      height: 973,
      summary: content.locales[locale].featuredProjects.mystar
    }, content.locales[locale].featuredProjects))
    .replace('{{contactForm}}', contactFormMarkup)
    .replace('{{contactDirect}}', contactDirectMarkup)
    .replaceAll('{{contactFormEndpoint}}', escapeHtml(getContactFormEndpoint(content)))
    .replace('{{webHeroIntro}}', () => escapeHtml(page.hero.intro).replaceAll('\n', '<br />'))
    .replace('{{webHeroSupport}}', () => page.hero.support ? `<p class="web-hero-support shopify-enter">${escapeHtml(page.hero.support)}</p>` : '')
    .replace('{{webProblemCards}}', page.problems.items.map(item => {
      const path = problemIconPaths[item.id];
      if (!path) fail(`Web ${locale}: no problem icon for ${item.id}`);
      const icon = renderIcon(path, 'web-problem-icon');
      return `<article class="web-problem-card shopify-enter" data-problem="${escapeHtml(item.id)}"><div class="web-problem-card-head"><div class="web-problem-symbol">${icon}</div><h3>${escapeHtml(item.problem)}</h3></div><p>${escapeHtml(item.solution)}</p></article>`;
    }).join(''))
    .replace('{{webPrimaryServices}}', page.services.primary.map(item => {
      const path = primaryIconPaths[item.id];
      if (!path) fail(`Web ${locale}: no primary service icon for ${item.id}`);
      const icon = renderIcon(path, 'web-primary-glyph');
      return `<article id="service-${escapeHtml(item.id)}" class="web-primary-service shopify-enter"><div class="web-primary-head"><span class="web-primary-icon" aria-hidden="true">${icon}</span><h3>${escapeHtml(item.title)}</h3></div><p>${escapeHtml(item.copy)}</p></article>`;
    }).join(''))
    .replace('{{webSupportingServices}}', page.services.supporting.map(item => `<article id="service-${escapeHtml(item.id)}" class="web-support-service shopify-enter"><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.copy)}</p></article>`).join(''))
    .replace('{{webProcessSteps}}', () => page.process.items.map((item, index) => `
          <li class="web-evolution-step shopify-enter">
            <span class="web-evolution-index" aria-hidden="true">0${index + 1}</span>
            <div class="web-evolution-copy"><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.copy)}</p></div>
            <div class="web-stage-screen" aria-hidden="true">${index === page.process.items.length - 1 ? `
              <span class="web-stage-live-icon">✓</span>
              <span class="web-stage-live-label">${escapeHtml(page.process.liveLabel)}</span>` : `
              <span class="web-stage-nav"></span>
              <span class="web-stage-heading"></span>
              <span class="web-stage-copy"></span>
              <span class="web-stage-columns"><i></i><i></i></span>
              <span class="web-stage-action"></span>`}
            </div>
          </li>`).join('') + '\n        ')
    .replace('{{webWorkStory}}', () => page.work.story.map((item, index) => (
      `<article class="shopify-enter"><h3>${renderIcon(storyIconPaths[index], 'web-work-story-icon')}<span>${escapeHtml(item.title)}</span></h3><p>${escapeHtml(item.copy)}</p></article>`
    )).join(''))
    .replace('{{projectGallery}}', () => renderProjectGallery('residences', page.work, page.work.items.map((item, index) => ({
      ...item,
      ...galleryImages[index],
      image: `${config.assetPrefix}projects/residences/${galleryImages[index].id}.webp`
    }))))
    .replace('{{webQualityCards}}', page.quality.items.map(item => {
      const path = qualityIconPaths[item.id];
      if (!path) fail(`Web ${locale}: no quality icon for ${item.id}`);
      const icon = renderIcon(path, 'web-quality-icon');
      return `<article class="web-quality-card shopify-enter">
            <span class="web-quality-symbol">${icon}</span>
            <div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.copy)}</p></div>
          </article>`;
    }).join('\n          '))
    .replace('{{webWhyRows}}', page.why.items.map(item => {
      const path = collaborationIconPaths[item.id];
      if (!path) fail(`Web ${locale}: no collaboration icon for ${item.id}`);
      const icon = renderIcon(path, 'web-row-icon');
      return `<article class="web-personal-row shopify-enter">${icon}<div><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.copy)}</p></div></article>`;
    }).join(''))
    .replace('{{webFaqItems}}', () => renderFaqItems(page.faq.items))
    .replace('{{criticalCss}}', criticalCss)
    .replaceAll('{{assetPrefix}}', config.assetPrefix)
    .replaceAll('{{rootPrefix}}', config.rootPrefix);
  html = applyContent(html, context);
  return html.replace('<!DOCTYPE html>', '<!DOCTYPE html>\n<!-- Generated file. Edit src/web-service-template.html or src/web-service-content.json and run npm run build. -->').replace(/[ \t]+$/gm, '');
}

function renderSeoHeadAlternates(seo, content) {
  if (!seo.configured) return '';
  const links = enabledLocaleDefinitions.map(definition => (
    `<link rel="alternate" hreflang="${escapeHtml(definition.hreflang)}" href="${escapeHtml(seo.localeUrls[definition.id])}" />`
  ));
  links.push(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(seo.defaultUrl)}" />`);
  return links.join('\n  ');
}

function renderOgAlternateLocales(locale) {
  return enabledLocaleDefinitions
    .filter(definition => definition.id !== locale)
    .map(definition => `<meta property="og:locale:alternate" content="${escapeHtml(definition.ogLocale)}" />`)
    .join('\n  ');
}

function testimonialInitials(name) {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  const selected = parts.length > 1 ? [parts[0], parts.at(-1)] : parts;
  return selected.map(part => Array.from(part)[0] || '').join('').toLocaleUpperCase().slice(0, 2);
}

function renderTestimonials(localeContent, locale) {
  const testimonials = localeContent.testimonials;
  const entries = testimonials?.entries;

  if (!Array.isArray(entries)) fail('testimonials.entries must be an array');
  if (!entries.length) return '';
  if (entries.length > 6) fail('testimonials.entries supports a maximum of six homepage testimonials');

  const ids = new Set();
  entries.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') fail(`Invalid testimonial at testimonials.entries.${index}`);
    if (!/^[a-z0-9-]+$/.test(entry.id || '')) fail(`Invalid testimonial ID at testimonials.entries.${index}`);
    if (ids.has(entry.id)) fail(`Duplicate testimonial ID: ${entry.id}`);
    ids.add(entry.id);
    ['quote', 'name', 'location'].forEach(field => {
      if (typeof entry[field] !== 'string' || !entry[field].trim()) {
        fail(`Missing testimonial ${field} at testimonials.entries.${index}`);
      }
    });
    ['role', 'company', 'service'].forEach(field => {
      if (entry[field] !== undefined && (typeof entry[field] !== 'string' || !entry[field].trim())) {
        fail(`Invalid optional testimonial ${field} at testimonials.entries.${index}`);
      }
    });
    if (entry.image !== undefined) {
      if (typeof entry.image !== 'string' || !/^assets\/[a-z0-9][a-z0-9._/-]*$/i.test(entry.image) || entry.image.includes('..')) {
        fail(`Invalid optional testimonial image at testimonials.entries.${index}`);
      }
    }
    if (entry.isDemo !== undefined && typeof entry.isDemo !== 'boolean') {
      fail(`Invalid testimonial isDemo marker at testimonials.entries.${index}`);
    }
    if (entry.verified !== undefined && typeof entry.verified !== 'boolean') {
      fail(`Invalid testimonial verified marker at testimonials.entries.${index}`);
    }
    if (entry.verified === true && entry.isDemo !== false) {
      fail(`Verified testimonial must explicitly set isDemo to false at testimonials.entries.${index}`);
    }
  });

  const slides = entries.map(entry => {
    const [excerpt, ...rest] = entry.quote.split(/\n{2,}/);
    const remainingQuote = rest.length ? `
              <details class="client-feedback-more">
                <summary>
                  <span class="client-feedback-read">${escapeHtml(testimonials.readLabel)}</span>
                  <span class="client-feedback-collapse">${escapeHtml(testimonials.collapseLabel)}</span>
                  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 6 4.5 4.5L12.5 6"/></svg>
                </summary>
${rest.map(paragraph => `                <p>${escapeHtml(paragraph)}</p>`).join('\n')}
              </details>` : '';
    const companyNames = entry.company?.split(/\s*&\s*/).map(name => name.trim().toLocaleLowerCase()).filter(Boolean) || [];
    const normalizedRole = entry.role?.toLocaleLowerCase() || '';
    const companyAlreadyInRole = Boolean(normalizedRole && companyNames.length && companyNames.every(name => normalizedRole.includes(name)));
    const personDetails = [entry.role, companyAlreadyInRole ? undefined : entry.company].filter(Boolean).map(escapeHtml).join(' · ');
    const detailMarkup = personDetails ? `\n                <p class="client-feedback-person-role">${personDetails}</p>` : '';
    const locationMarkup = `\n                <p class="client-feedback-location"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8 14s4-3.7 4-7a4 4 0 1 0-8 0c0 3.3 4 7 4 7Z"/><circle cx="8" cy="7" r="1.35"/></svg><span>${escapeHtml(entry.location)}</span></p>`;
    const verifiedMarkup = entry.verified === true && entry.isDemo === false
      ? `\n                  <span class="client-feedback-verified"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m3.5 8 2.75 2.75L12.5 4.5"/></svg><span>${escapeHtml(testimonials.verifiedLabel)}</span></span>`
      : '';
    const serviceMarkup = entry.service ? `\n              <p class="client-feedback-service">${escapeHtml(entry.service)}</p>` : '';
    const avatarMarkup = entry.image
      ? `<img class="client-feedback-avatar" src="${escapeHtml(`${outputConfig[locale].rootPrefix}${entry.image}`)}" alt="" width="64" height="64" loading="lazy" decoding="async" aria-hidden="true" />`
      : `<span class="client-feedback-avatar client-feedback-avatar-fallback" aria-hidden="true">${escapeHtml(testimonialInitials(entry.name))}</span>`;
    return `          <article class="client-feedback-slide" id="testimonial-${escapeHtml(entry.id)}" data-testimonial-slide data-testimonial-id="${escapeHtml(entry.id)}" aria-labelledby="testimonial-person-${escapeHtml(entry.id)}">
            <header class="client-feedback-person">
              <div class="client-feedback-person-identity">
                ${avatarMarkup}
                <div class="client-feedback-person-copy">
                  <p class="client-feedback-person-name" id="testimonial-person-${escapeHtml(entry.id)}">${escapeHtml(entry.name)}</p>${verifiedMarkup}
                </div>
              </div>
              <div class="client-feedback-person-details">${detailMarkup}${locationMarkup}
              </div>${serviceMarkup}
            </header>
            <blockquote class="client-feedback-quote">
              <span class="client-feedback-quote-mark" aria-hidden="true">“</span>
              <p class="client-feedback-excerpt">${escapeHtml(excerpt)}</p>${remainingQuote}
            </blockquote>
          </article>`;
  }).join('\n');
  const total = String(entries.length).padStart(2, '0');
  const selectors = entries.map((entry, index) => `              <button class="client-feedback-select" type="button" data-testimonial-select aria-controls="testimonial-${escapeHtml(entry.id)}" aria-pressed="${index === 0}">
                <span>${escapeHtml(entry.company || entry.name)}</span>${entry.company ? `<small>${escapeHtml(entry.name)}</small>` : ''}
              </button>`).join('\n');

  return `<div class="divider" aria-hidden="true"></div>

  <!-- ═══ CLIENT FEEDBACK ══════════════════════════════════════════════ -->
  <section class="client-feedback section" id="testimonials" aria-labelledby="testimonials-title" data-section-label="${escapeHtml(localeContent.sectionOverview.testimonials)}" data-premium-section>
    <div class="container">
      <header class="client-feedback-header">
        <div class="section-label section-overview-label reveal">${escapeHtml(localeContent.sectionOverview.testimonials)}</div>
        <div class="client-feedback-header-row">
          <h2 class="section-title reveal reveal-delay-1" id="testimonials-title">${escapeHtml(testimonials.title)}</h2>
          <p class="client-feedback-intro reveal reveal-delay-2">${escapeHtml(testimonials.intro)}</p>
        </div>
      </header>

      <div class="client-feedback-slider" data-testimonial-slider data-status-template="${escapeHtml(testimonials.statusTemplate)}">
        <div class="client-feedback-controls" data-testimonial-controls hidden>
          <div class="client-feedback-selectors">
${selectors}
          </div>
          <div class="client-feedback-buttons">
            <span class="client-feedback-counter" data-testimonial-counter aria-hidden="true">01 / ${total}</span>
            <button class="client-feedback-button" type="button" data-testimonial-previous aria-label="${escapeHtml(testimonials.previousLabel)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
            </button>
            <button class="client-feedback-button" type="button" data-testimonial-next aria-label="${escapeHtml(testimonials.nextLabel)}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
            </button>
          </div>
        </div>
        <p class="client-feedback-sr-only" data-testimonial-status aria-live="polite" aria-atomic="true"></p>
        <div class="client-feedback-track">
${slides}
        </div>
      </div>
    </div>
  </section>
`;
}

function render(template, locale, content, criticalCss) {
  const localeContent = content.locales[locale];
  const seo = buildSeoContext(locale, content);
  const shopifyPage = content.pageGroups.shopifyService.locales[locale];
  const webPage = webGroup.locales[locale];
  const serviceGuide = {
    shopify: { route: shopifyPage.route, title: shopifyPage.breadcrumb.current },
    web: { route: webPage.route, title: webPage.nav.servicesTitle }
  };
  const context = { ...localeContent, shared: content.shared, seo, serviceGuide };
  let html = template;

  html = html.replace(/\{\{#if seo\.configured\}\}([\s\S]*?)\{\{\/if\}\}/g, (_, body) => seo.configured ? body : '');
  html = html.replace('{{seoHeadAlternates}}', renderSeoHeadAlternates(seo, content));
  html = html.replace('{{ogAlternateLocales}}', renderOgAlternateLocales(locale));
  html = html.replace('{{localeMenu:desktop}}', renderLocaleMenu(locale, context, 'desktop'));
  html = html.replace('{{servicesNav:desktop}}', renderServicesNav(locale, content, 'desktop'));
  html = html.replace('{{servicesNav:mobile}}', renderServicesNav(locale, content, 'mobile'));
  html = html.replace('{{testimonialsSection}}', renderTestimonials(localeContent, locale));
  html = html.replaceAll('{{contactFormEndpoint}}', escapeHtml(getContactFormEndpoint(content)));
  html = html.replace('{{criticalCss}}', criticalCss);
  html = applyContent(html, context);
  html = html.replaceAll('{{assetPrefix}}', outputConfig[locale].assetPrefix);
  html = html.replaceAll('{{rootPrefix}}', outputConfig[locale].rootPrefix);
  html = html.replace('<!DOCTYPE html>', '<!DOCTYPE html>\n<!-- Generated file. Do not edit directly. Edit src/template.html or src/content.json and run npm run build. -->');
  html = html.replace(/[ \t]+$/gm, '');
  return html;
}

function validateGeneratedHtml(html, locale, content) {
  const localeDefinition = getLocaleDefinition(locale);
  if (/\{\{[^}]+\}\}/.test(html)) fail(`${locale}: unresolved template token`);
  if (/\bdata-(?:i18n|content)(?:-[\w-]+)?=/.test(html)) fail(`${locale}: unresolved content directive`);
  if (/translations\.json/.test(html)) fail(`${locale}: generated HTML references translations.json`);
  if (!new RegExp(`<html lang="${localeDefinition.htmlLang}"`).test(html)) fail(`${locale}: incorrect html lang`);
  if (!/<title>\s*[^<]+\s*<\/title>/.test(html)) fail(`${locale}: missing title`);
  if (!/<meta name="description" content="[^"]+"/.test(html)) fail(`${locale}: missing meta description`);
  if (!/<style data-critical-css>[\s\S]+<\/style>/.test(html)) fail(`${locale}: missing inline critical CSS`);
  if (!/<link rel="preload" href="[^"]*style\.css[^\"]*" as="style" onload="this\.onload=null;this\.rel='stylesheet'">/.test(html)) {
    fail(`${locale}: main stylesheet is not loaded through the non-blocking preload strategy`);
  }
  if (!/<link rel="stylesheet" href="[^"]*devices\.min\.css" media="print" onload="this\.onload=null;this\.media='all'">/.test(html)) {
    fail(`${locale}: device stylesheet is not loaded through the non-blocking media strategy`);
  }
  if (!/<noscript>[\s\S]*?<link rel="stylesheet" href="[^"]*style\.css[^\"]*">[\s\S]*?<link rel="stylesheet" href="[^"]*devices\.min\.css">[\s\S]*?<\/noscript>/.test(html)) {
    fail(`${locale}: non-blocking stylesheets are missing their no-script fallback`);
  }
  if (!/<script src="[^"]*main\.js[^\"]*" defer><\/script>/.test(html)) fail(`${locale}: main JavaScript must use defer`);

  const seo = buildSeoContext(locale, content);
  const head = html.match(/<head>([\s\S]*?)<\/head>/)?.[1] || '';
  if (!/<meta name="robots" content="index,follow,max-image-preview:large"/.test(html)) fail(`${locale}: missing robots meta`);

  const metaContent = (kind, name) => html.match(new RegExp(`<meta ${kind}="${name.replaceAll(':', '\\:')}" content="([^"]+)"`))?.[1];
  if (!metaContent('property', 'og:title') || !metaContent('property', 'og:description')
    || !metaContent('property', 'og:site_name') || !metaContent('property', 'og:locale')) {
    fail(`${locale}: incomplete origin-independent Open Graph metadata`);
  }
  if (metaContent('property', 'og:locale') !== localeDefinition.ogLocale) {
    fail(`${locale}: Open Graph locale does not match localeConfig`);
  }
  const ogAlternateLocales = [...html.matchAll(/<meta property="og:locale:alternate" content="([^"]+)"/g)].map(match => match[1]);
  const expectedOgAlternates = enabledLocaleDefinitions
    .filter(definition => definition.id !== locale)
    .map(definition => definition.ogLocale);
  if (JSON.stringify(ogAlternateLocales) !== JSON.stringify(expectedOgAlternates)) {
    fail(`${locale}: Open Graph alternate locales do not match enabled locales`);
  }
  if (metaContent('name', 'twitter:card') !== 'summary_large_image'
    || !metaContent('name', 'twitter:title') || !metaContent('name', 'twitter:description')) {
    fail(`${locale}: incomplete origin-independent Twitter card metadata`);
  }

  const canonicalMatches = [...head.matchAll(/<link rel="canonical" href="([^"]+)"/g)];
  const alternateMatches = [...head.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)];
  const jsonLdMatch = head.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  if (seo.configured) {
    if (canonicalMatches.length !== 1) fail(`${locale}: expected exactly one canonical link`);
    if (canonicalMatches[0][1] !== seo.canonical) fail(`${locale}: self-canonical does not match the locale route`);
    const alternates = Object.fromEntries(alternateMatches.map(match => [match[1], match[2]]));
    const expectedAlternates = Object.fromEntries(enabledLocaleDefinitions.map(definition => [
      definition.hreflang,
      seo.localeUrls[definition.id]
    ]));
    expectedAlternates['x-default'] = seo.defaultUrl;
    if (JSON.stringify(alternates) !== JSON.stringify(expectedAlternates)) {
      fail(`${locale}: enabled-locale hreflang targets are incomplete or inconsistent`);
    }
    if (metaContent('property', 'og:url') !== seo.canonical) fail(`${locale}: og:url must equal canonical`);
    if (metaContent('property', 'og:image') !== seo.ogImageUrl || !metaContent('property', 'og:image:alt')) {
      fail(`${locale}: missing or incorrect configured-mode og:image metadata`);
    }
    if (metaContent('name', 'twitter:image') !== seo.ogImageUrl || !metaContent('name', 'twitter:image:alt')) {
      fail(`${locale}: missing or incorrect configured-mode Twitter image metadata`);
    }
    if (!jsonLdMatch) fail(`${locale}: missing configured-mode JSON-LD graph`);
    let jsonLd;
    try {
      jsonLd = JSON.parse(jsonLdMatch[1]);
    } catch {
      fail(`${locale}: JSON-LD does not parse`);
    }
    const graph = jsonLd?.['@graph'];
    const person = graph?.find(item => item['@type'] === 'Person');
    const website = graph?.find(item => item['@type'] === 'WebSite');
    if (!person || !website) fail(`${locale}: JSON-LD must contain Person and WebSite entities`);
    if (person.url !== seo.defaultUrl || website.url !== seo.canonical || website.inLanguage !== content.locales[locale].meta.schemaLanguage) {
      fail(`${locale}: JSON-LD URLs or language do not match the canonical strategy`);
    }
  } else {
    if (canonicalMatches.length || alternateMatches.length) fail(`${locale}: placeholder mode must omit canonical and head hreflang links`);
    if (metaContent('property', 'og:url') || metaContent('property', 'og:image') || metaContent('name', 'twitter:image')) {
      fail(`${locale}: placeholder mode must omit origin-dependent social URLs`);
    }
    if (jsonLdMatch) fail(`${locale}: placeholder mode must omit URL-dependent JSON-LD`);
    if (/https:\/\/example\.com/i.test(html)) fail(`${locale}: placeholder mode generated an example.com SEO signal`);
  }
  if (!/<link rel="icon" href="[^"]+favicon\.svg" type="image\/svg\+xml"/.test(html)
    || !/<link rel="icon" href="[^"]+favicon-32\.png" type="image\/png" sizes="32x32"/.test(html)
    || !/<link rel="icon" href="[^"]+favicon-16\.png" type="image\/png" sizes="16x16"/.test(html)
    || !/<link rel="icon" href="[^"]*favicon\.ico" type="image\/x-icon" sizes="32x32"/.test(html)
    || !/<link rel="apple-touch-icon" href="[^"]+apple-touch-icon\.png" sizes="180x180"/.test(html)) {
    fail(`${locale}: favicon links are incomplete`);
  }

  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  if (duplicates.length) fail(`${locale}: duplicate IDs: ${[...new Set(duplicates)].join(', ')}`);
  const idSet = new Set(ids);

  for (const match of html.matchAll(/\baria-labelledby="([^"]+)"/g)) {
    for (const id of match[1].split(/\s+/)) {
      if (!idSet.has(id)) fail(`${locale}: unresolved aria-labelledby target: ${id}`);
    }
  }
  for (const match of html.matchAll(/\bhref="#([^"]+)"/g)) {
    if (!idSet.has(match[1])) fail(`${locale}: unresolved internal hash: #${match[1]}`);
  }

  const headingMatches = [...html.matchAll(/<h([1-5])\b[^>]*>([\s\S]*?)<\/h\1>/gi)];
  for (const [, level, body] of headingMatches) {
    if (!body.replace(/<[^>]+>/g, '').replace(/&[^;]+;/g, 'x').trim()) fail(`${locale}: empty h${level}`);
  }
  if ((html.match(/<main\b/g) || []).length !== 1) fail(`${locale}: expected exactly one main`);
  if ((html.match(/<h1\b/g) || []).length !== 1) fail(`${locale}: expected exactly one h1`);
  const languageMenuOptions = [...html.matchAll(/<a class="language-menu-option[^>]*hreflang="([^"]+)"/g)].map(match => match[1]);
  const expectedMenuLanguages = enabledLocaleDefinitions.map(definition => definition.hreflang);
  if (JSON.stringify(languageMenuOptions) !== JSON.stringify(expectedMenuLanguages)) {
    fail(`${locale}: header language menu does not contain exactly the enabled locales`);
  }
  for (const definition of localeDefinitions.filter(item => !item.enabled)) {
    if (languageMenuOptions.includes(definition.hreflang)) fail(`${locale}: disabled locale ${definition.id} is publicly linked`);
    const disabledPattern = new RegExp(`<span class="language-menu-option is-disabled"[^>]*role="menuitem"[^>]*aria-disabled="true"[^>]*data-locale="${definition.id}"`, 'g');
    const disabledOptions = html.match(disabledPattern) || [];
    if (disabledOptions.length !== 1) fail(`${locale}: disabled locale ${definition.id} must appear as unavailable in the header language menu`);
  }
}

async function validateAssets(html, outputPath, locale, content) {
  const references = [];
  for (const match of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) references.push(match[1]);
  for (const match of html.matchAll(/\bsrcset="([^"]+)"/g)) {
    references.push(...match[1].split(',').map(item => item.trim().split(/\s+/)[0]));
  }
  for (const reference of references) {
    if (!reference.includes('assets/')) continue;
    const clean = reference.split('?')[0].split('#')[0];
    let assetPath;
    if (/^https?:\/\//.test(clean)) {
      const url = new URL(clean);
      if (url.origin !== normalizeSiteOrigin(content.shared.site.origin)) continue;
      assetPath = resolve(rootDir, `.${url.pathname}`);
    } else {
      assetPath = resolve(dirname(outputPath), clean);
    }
    try {
      await access(assetPath);
    } catch {
      fail(`${locale}: missing asset ${reference}`);
    }
  }
}

async function validateRequiredSeoAssets(content) {
  const required = [
    resolve(rootDir, content.shared.site.ogImagePath),
    resolve(rootDir, 'assets/favicon.svg'),
    resolve(rootDir, 'assets/favicon-32.png'),
    resolve(rootDir, 'assets/favicon-16.png'),
    resolve(rootDir, 'assets/apple-touch-icon.png'),
    resolve(rootDir, 'favicon.ico')
  ];
  for (const assetPath of required) {
    try {
      await access(assetPath);
    } catch {
      fail(`Missing required SEO asset: ${assetPath}`);
    }
  }
}

function structuralSignature(html) {
  return [...html.matchAll(/<(\/)?([a-z][\w-]*)\b[^>]*>/gi)]
    .map(match => `${match[1] ? '/' : ''}${match[2].toLowerCase()}`)
    .join('|');
}

function validateShopifyHtml(html, locale, group, content) {
  const page = group.locales[locale];
  const seo = buildShopifySeo(locale, page, group, content);
  if (/\{\{[^}]+\}\}|\bdata-content(?:-[\w-]+)?=/.test(html)) fail(`Shopify ${locale}: unresolved template token`);
  if (!html.includes(`<html lang="${page.lang}"`)) fail(`Shopify ${locale}: incorrect html lang`);
  if ((html.match(/<main\b/g) || []).length !== 1 || (html.match(/<h1\b/g) || []).length !== 1) fail(`Shopify ${locale}: expected one main and one h1`);
  if (!html.includes(`<title>${escapeHtml(page.meta.title)}</title>`)) fail(`Shopify ${locale}: incorrect title`);
  const head = html.match(/<head>([\s\S]*?)<\/head>/)?.[1] || '';
  const canonicals = [...head.matchAll(/<link rel="canonical" href="([^"]+)"/g)].map(match => match[1]);
  if (canonicals.length !== 1 || canonicals[0] !== seo.canonical) fail(`Shopify ${locale}: incorrect canonical`);
  const alternates = Object.fromEntries([...head.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map(match => [match[1], match[2]]));
  const expectedAlternates = Object.fromEntries(Object.entries(group.locales).map(([id, item]) => [item.hreflang, seo.localeUrls[id]]));
  expectedAlternates['x-default'] = seo.defaultUrl;
  if (JSON.stringify(alternates) !== JSON.stringify(expectedAlternates)) fail(`Shopify ${locale}: incorrect hreflang cluster`);
  const jsonLdText = head.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  let jsonLd;
  try { jsonLd = JSON.parse(jsonLdText); } catch { fail(`Shopify ${locale}: invalid JSON-LD`); }
  const types = new Set(jsonLd?.['@graph']?.map(item => item['@type']));
  for (const type of ['WebPage', 'Service', 'BreadcrumbList']) if (!types.has(type)) fail(`Shopify ${locale}: missing ${type} schema`);
  if (html.split('<details class="shopify-faq-item" open data-reading-accent>').length !== 7) fail(`Shopify ${locale}: expected six default-open FAQs`);
  if ((html.match(/class="shopify-service-item process-flow-item"/g) || []).length !== 6) {
    fail(`Shopify ${locale}: expected six service entries`);
  }
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  if (ids.some((id, index) => ids.indexOf(id) !== index)) fail(`Shopify ${locale}: duplicate IDs`);
  for (const anchor of [...html.matchAll(/href="#(service-[^"]+)"/g)].map(match => match[1])) if (!ids.includes(anchor)) fail(`Shopify ${locale}: dead #${anchor} anchor`);
}

function validateWebHtml(html, locale, group, content) {
  const page = group.locales[locale];
  const seo = buildShopifySeo(locale, page, group, content, 'Web development');
  if (/\{\{[^}]+\}\}|\bdata-content(?:-[\w-]+)?=/.test(html)) fail(`Web ${locale}: unresolved template token`);
  if (!html.includes(`<html lang="${page.lang}"`) || (html.match(/<h1\b/g) || []).length !== 1) fail(`Web ${locale}: invalid language or H1`);
  const head = html.match(/<head>([\s\S]*?)<\/head>/)?.[1] || '';
  if (!head.includes(`<title>${escapeHtml(page.meta.title)}</title>`) || !head.includes(`<link rel="canonical" href="${seo.canonical}" />`)) fail(`Web ${locale}: title or canonical is incorrect`);
  const alternates = Object.fromEntries([...head.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map(match => [match[1], match[2]]));
  const expected = Object.fromEntries(Object.entries(group.locales).map(([id, item]) => [item.hreflang, seo.localeUrls[id]]));
  expected['x-default'] = seo.defaultUrl;
  if (JSON.stringify(alternates) !== JSON.stringify(expected)) fail(`Web ${locale}: hreflang cluster is incorrect`);
  let graph;
  try { graph = JSON.parse(head.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1])?.['@graph']; } catch { fail(`Web ${locale}: JSON-LD does not parse`); }
  for (const type of ['WebPage', 'Service', 'BreadcrumbList']) if (!graph?.some(item => item['@type'] === type)) fail(`Web ${locale}: missing ${type} schema`);
  for (const [selector, count] of [['class="web-problem-card shopify-enter"', 3], ['class="web-primary-service shopify-enter"', 2], ['class="web-support-service shopify-enter"', 4], ['class="web-evolution-step shopify-enter"', 4], ['class="web-work-item shopify-enter"', page.work.items.length], ['class="web-quality-card shopify-enter"', 5], ['class="web-personal-row shopify-enter"', 3], ['<details class="shopify-faq-item" open data-reading-accent>', 6]]) {
    if (html.split(selector).length - 1 !== count) fail(`Web ${locale}: incorrect section item count for ${selector}`);
  }
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  if (ids.some((id, index) => ids.indexOf(id) !== index)) fail(`Web ${locale}: duplicate IDs`);
  for (const anchor of [...html.matchAll(/href="#([^"]+)"/g)].map(match => match[1])) if (!ids.includes(anchor)) fail(`Web ${locale}: dead #${anchor} anchor`);
}

function renderRobots(content) {
  if (content.shared.site.originStatus !== 'configured') {
    return '# Generated file. Edit src/content.json and run npm run build.\nUser-agent: *\nAllow: /\n';
  }
  const origin = normalizeSiteOrigin(content.shared.site.origin);
  return `# Generated file. Edit src/content.json and run npm run build.\nUser-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
}

function renderSitemap(content) {
  if (content.shared.site.originStatus !== 'configured') return null;
  const origin = normalizeSiteOrigin(content.shared.site.origin);
  const localeUrls = Object.fromEntries(enabledLocaleDefinitions.map(definition => [
    definition.id,
    `${origin}${definition.route}`
  ]));
  const defaultUrl = localeUrls[content.localeConfig.defaultLocale];
  const alternates = [
    ...enabledLocaleDefinitions.map(definition => (
      `    <xhtml:link rel="alternate" hreflang="${escapeXml(definition.hreflang)}" href="${escapeXml(localeUrls[definition.id])}" />`
    )),
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(defaultUrl)}" />`
  ].join('\n');
  const homepageEntries = enabledLocaleDefinitions.map(definition => (
    `  <url>\n    <loc>${escapeXml(localeUrls[definition.id])}</loc>\n${alternates}\n  </url>`
  )).join('\n');
  const shopifyGroup = getShopifyPageGroup(content);
  const shopifyUrls = Object.fromEntries(Object.entries(shopifyGroup.locales).map(([id, page]) => [id, `${origin}${page.route}`]));
  const shopifyAlternates = [
    ...Object.entries(shopifyGroup.locales).map(([id, page]) => `    <xhtml:link rel="alternate" hreflang="${escapeXml(page.hreflang)}" href="${escapeXml(shopifyUrls[id])}" />`),
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(shopifyUrls[shopifyGroup.defaultLocale])}" />`
  ].join('\n');
  const shopifyEntries = Object.values(shopifyGroup.locales).map(page => (
    `  <url>\n    <loc>${escapeXml(`${origin}${page.route}`)}</loc>\n${shopifyAlternates}\n  </url>`
  )).join('\n');
  const webUrls = Object.fromEntries(Object.entries(webGroup.locales).map(([id, page]) => [id, `${origin}${page.route}`]));
  const webAlternates = [
    ...Object.entries(webGroup.locales).map(([id, page]) => `    <xhtml:link rel="alternate" hreflang="${escapeXml(page.hreflang)}" href="${escapeXml(webUrls[id])}" />`),
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(webUrls[webGroup.defaultLocale])}" />`
  ].join('\n');
  const webEntries = Object.values(webGroup.locales).map(page => `  <url>\n    <loc>${escapeXml(`${origin}${page.route}`)}</loc>\n${webAlternates}\n  </url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Generated file. Edit src/content.json and src/web-service-content.json and run npm run build. -->\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${homepageEntries}\n${shopifyEntries}\n${webEntries}\n</urlset>\n`;
}

function validateCrawlFiles(robots, sitemap, content) {
  if (!robots.includes('User-agent: *') || !robots.includes('Allow: /')) fail('robots.txt must allow public crawling');
  if (content.shared.site.originStatus !== 'configured') {
    if (/^Sitemap:/mi.test(robots) || /https:\/\/example\.com/i.test(robots)) {
      fail('Placeholder robots.txt must not publish a sitemap or example.com URL');
    }
    if (sitemap !== null) fail('Placeholder mode must not generate sitemap.xml content');
    return;
  }
  const origin = normalizeSiteOrigin(content.shared.site.origin);
  if (!robots.includes(`Sitemap: ${origin}/sitemap.xml`)) fail('robots.txt sitemap URL does not match site origin');
  const sitemapLocations = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  const localeUrls = Object.fromEntries(enabledLocaleDefinitions.map(definition => [
    definition.id,
    `${origin}${definition.route}`
  ]));
  const shopifyGroup = getShopifyPageGroup(content);
  const expectedLocations = [
    ...enabledLocaleDefinitions.map(definition => localeUrls[definition.id]),
    ...Object.values(shopifyGroup.locales).map(page => `${origin}${page.route}`),
    ...Object.values(webGroup.locales).map(page => `${origin}${page.route}`)
  ];
  if (JSON.stringify(sitemapLocations) !== JSON.stringify(expectedLocations)) {
    fail('sitemap.xml must contain exactly the enabled locale canonical URLs');
  }
  const expectedAlternates = Object.fromEntries(enabledLocaleDefinitions.map(definition => [
    definition.hreflang,
    localeUrls[definition.id]
  ]));
  expectedAlternates['x-default'] = localeUrls[content.localeConfig.defaultLocale];
  for (const [hreflang, url] of Object.entries(expectedAlternates)) {
    const escapedUrl = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const count = (sitemap.match(new RegExp(`hreflang="${hreflang}" href="${escapedUrl}"`, 'g')) || []).length;
    if (count !== enabledLocaleDefinitions.length) fail(`sitemap.xml reciprocal ${hreflang} hreflang is incomplete`);
  }
  for (const group of [shopifyGroup, webGroup]) {
    const urls = Object.fromEntries(Object.entries(group.locales).map(([id, page]) => [id, `${origin}${page.route}`]));
    for (const [id, page] of Object.entries(group.locales)) {
      const entry = sitemap.match(new RegExp(`<loc>${urls[id].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</loc>([\\s\\S]*?)</url>`))?.[1] || '';
      for (const [otherId, other] of Object.entries(group.locales)) {
        if (!entry.includes(`hreflang="${other.hreflang}" href="${urls[otherId]}"`)) fail(`Incomplete ${page.route} sitemap hreflang`);
      }
      if (!entry.includes(`hreflang="x-default" href="${urls[group.defaultLocale]}"`)) fail(`Incomplete ${page.route} sitemap x-default`);
    }
  }
}

const [template, shopifyTemplate, webTemplate, webContentRaw, contentRaw, mainJsSource, styleCssSource, devicesCssSource, criticalCssBase, criticalCssRuntime, criticalCssSourceHash] = await Promise.all([
  readFile(templatePath, 'utf8'),
  readFile(shopifyTemplatePath, 'utf8'),
  readFile(webTemplatePath, 'utf8'),
  readFile(webContentPath, 'utf8'),
  readFile(contentPath, 'utf8'),
  readFile(sourceScriptPath, 'utf8'),
  readFile(sourceStylePath, 'utf8'),
  readFile(sourceDevicesStylePath, 'utf8'),
  readFile(criticalCssPath, 'utf8'),
  readFile(criticalRuntimeCssPath, 'utf8'),
  readFile(criticalCssSourceHashPath, 'utf8')
]);
const [mainJs, styleCss, devicesCss] = await Promise.all([
  minifyAsset(mainJsSource, 'js', 'src/main.js'),
  minifyAsset(styleCssSource, 'css', 'src/style.css'),
  minifyAsset(devicesCssSource, 'css', 'src/devices.css')
]);
const currentStyleCssHash = createHash('sha256').update(styleCssSource).digest('hex');
if (currentStyleCssHash !== criticalCssSourceHash.trim()) {
  fail('assets/critical.css is stale; regenerate it from src/style.css and update assets/critical-css-source.sha256');
}
const criticalCss = `${criticalCssBase}\n${criticalCssRuntime}`;
const content = JSON.parse(contentRaw);
if (!content.shared || !content.locales) fail('Required shared and locale content objects are missing');
validateAndConfigureLocales(content);
const shopifyGroup = getShopifyPageGroup(content);
webGroup = getWebPageGroup(JSON.parse(webContentRaw));
assertNonEmptyStrings(content.localeConfig, 'localeConfig');
assertNonEmptyStrings(content.shared, 'shared');
for (const locale of localeOrder) assertNonEmptyStrings(content.locales[locale], `locales.${locale}`);
const defaultLocale = content.localeConfig.defaultLocale;
for (const locale of localeOrder.filter(item => item !== defaultLocale)) {
  assertParity(content.locales[defaultLocale], content.locales[locale], `locales.${defaultLocale}/${locale}`);
}
validateDraftTestimonialLocales(content);
for (const [key, value] of Object.entries(content.shared.urls)) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) fail(`Invalid shared URL: ${key}`);
  } catch {
    fail(`Invalid shared URL: ${key}`);
  }
}
if (content.shared.site.originStatus === 'configured') {
  normalizeSiteOrigin(content.shared.site.origin);
} else {
  console.warn(`SEO pre-launch mode active: configure shared.site.origin before launch (current value: ${content.shared.site.origin}).`);
}

const generated = Object.fromEntries(localeOrder.map(locale => [locale, render(template, locale, content, criticalCss)]));
const contactFormMarkup = template.match(/<form class="contact-form-editorial[^]*?<\/form>/)?.[0];
if (!contactFormMarkup) fail('Homepage contact form markup was not found');
const contactDirectMarkup = template.match(/<div class="contact-direct reveal reveal-delay-2">[^]*?<\/nav>\s*<\/div>/)?.[0];
if (!contactDirectMarkup) fail('Homepage contact details markup was not found');
const footerMarkup = template.match(/<footer class="footer">[^]*?<\/footer>/)?.[0];
if (!footerMarkup) fail('Homepage footer markup was not found');
const renderServiceFooter = locale => applyContent(footerMarkup, {
  ...content.locales[locale],
  shared: content.shared
}).replaceAll('href="#', () => `href="${escapeHtml(outputConfig[locale].route)}#`);
const generatedShopify = Object.fromEntries(Object.keys(shopifyGroup.locales).map(locale => [
  locale,
  renderShopifyPage(shopifyTemplate, locale, shopifyGroup, content, criticalCss, contactFormMarkup, contactDirectMarkup)
    .replace('{{footer}}', () => renderServiceFooter(locale))
]));
const generatedWeb = Object.fromEntries(Object.keys(webGroup.locales).map(locale => [
  locale,
  renderWebPage(webTemplate, locale, webGroup, content, criticalCss, contactFormMarkup, contactDirectMarkup)
    .replace('{{footer}}', () => renderServiceFooter(locale))
]));
const robots = renderRobots(content);
const sitemap = renderSitemap(content);
if (checkOnly) {
  await Promise.all([
    assertGeneratedAsset(outputStylePath, styleCss, 'assets/style.css'),
    assertGeneratedAsset(outputScriptPath, mainJs, 'assets/main.js'),
    assertGeneratedAsset(outputDevicesStylePath, devicesCss, 'assets/devices.min.css')
  ]);
} else {
  await Promise.all([
    writeFile(outputStylePath, styleCss),
    writeFile(outputScriptPath, mainJs),
    writeFile(outputDevicesStylePath, devicesCss)
  ]);
}
await validateRequiredSeoAssets(content);
for (const locale of localeOrder) {
  validateGeneratedHtml(generated[locale], locale, content);
  await validateAssets(generated[locale], outputConfig[locale].path, locale, content);
}
for (const [locale, html] of Object.entries(generatedShopify)) {
  const page = shopifyGroup.locales[locale];
  const config = pageOutputConfig(page);
  validateShopifyHtml(html, locale, shopifyGroup, content);
  await validateAssets(html, config.path, `Shopify ${locale}`, content);
}
for (const [locale, html] of Object.entries(generatedWeb)) {
  const page = webGroup.locales[locale];
  validateWebHtml(html, locale, webGroup, content);
  await validateAssets(html, pageOutputConfig(page).path, `Web ${locale}`, content);
}
validateCrawlFiles(robots, sitemap, content);
const defaultSignature = structuralSignature(generated[defaultLocale]);
for (const locale of localeOrder.filter(item => item !== defaultLocale)) {
  if (structuralSignature(generated[locale]) !== defaultSignature) {
    fail(`Generated ${defaultLocale.toUpperCase()}/${locale.toUpperCase()} DOM structures differ`);
  }
}
if (/translations\.json|localStorage\.getItem\(['"]language|localStorage\.setItem\(['"]language/.test(mainJsSource)) {
  fail('Production JavaScript still contains runtime localization code');
}

if (checkOnly) {
  for (const locale of localeOrder) {
    const committed = await readFile(outputConfig[locale].path, 'utf8').catch(() => '');
    if (committed !== generated[locale]) fail(`${locale}: committed generated HTML is stale; run npm run build`);
  }
  for (const [locale, page] of Object.entries(shopifyGroup.locales)) {
    const committed = await readFile(pageOutputConfig(page).path, 'utf8').catch(() => '');
    if (committed !== generatedShopify[locale]) fail(`Shopify ${locale}: committed HTML is stale; run npm run build`);
  }
  for (const [locale, page] of Object.entries(webGroup.locales)) {
    const committed = await readFile(pageOutputConfig(page).path, 'utf8').catch(() => '');
    if (committed !== generatedWeb[locale]) fail(`Web ${locale}: generated HTML is stale; run npm run build`);
  }
  const committedRobots = await readFile(robotsPath, 'utf8').catch(() => '');
  if (committedRobots !== robots) fail('robots.txt is stale; run npm run build');
  const committedSitemap = await readFile(sitemapPath, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (content.shared.site.originStatus === 'configured') {
    if (committedSitemap !== sitemap) fail('sitemap.xml is stale; run npm run build');
  } else if (committedSitemap !== null) {
    fail('Placeholder mode must not retain sitemap.xml; run npm run build');
  }
  for (const definition of localeDefinitions.filter(item => !item.enabled)) {
    const disabledOutput = await readFile(outputConfig[definition.id].path, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (disabledOutput !== null) fail(`Disabled locale ${definition.id} must not have a public generated route`);
  }
  console.log(`Static output is valid and up to date for enabled locales: ${localeOrder.join(', ')}.`);
} else {
  await Promise.all([
    ...localeOrder.map(locale => mkdir(dirname(outputConfig[locale].path), { recursive: true })),
    ...Object.values(shopifyGroup.locales).map(page => mkdir(dirname(pageOutputConfig(page).path), { recursive: true })),
    ...Object.values(webGroup.locales).map(page => mkdir(dirname(pageOutputConfig(page).path), { recursive: true }))
  ]);
  const writes = [
    ...localeOrder.map(locale => writeFile(outputConfig[locale].path, generated[locale])),
    ...Object.entries(shopifyGroup.locales).map(([locale, page]) => writeFile(pageOutputConfig(page).path, generatedShopify[locale])),
    ...Object.entries(webGroup.locales).map(([locale, page]) => writeFile(pageOutputConfig(page).path, generatedWeb[locale])),
    writeFile(robotsPath, robots),
    ...localeDefinitions.filter(item => !item.enabled).map(definition => (
      unlink(outputConfig[definition.id].path).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      })
    ))
  ];
  if (content.shared.site.originStatus === 'configured') {
    writes.push(writeFile(sitemapPath, sitemap));
  } else {
    writes.push(unlink(sitemapPath).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    }));
  }
  await Promise.all(writes);
  const generatedRoutes = [
    ...enabledLocaleDefinitions.map(definition => definition.route),
    ...Object.values(shopifyGroup.locales).map(page => page.route),
    ...Object.values(webGroup.locales).map(page => page.route)
  ].join(', ');
  console.log(content.shared.site.originStatus === 'configured'
    ? `Generated enabled locale routes (${generatedRoutes}), robots.txt and sitemap.xml.`
    : `Generated pre-launch enabled locale routes (${generatedRoutes}) and robots.txt; sitemap.xml omitted.`);
}
