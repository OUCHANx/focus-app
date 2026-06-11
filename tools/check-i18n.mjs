#!/usr/bin/env node
/* Key-parity check: every locale must define exactly the same keys as `en`,
   and every {placeholder} in an en value must survive translation.
   Usage: node tools/check-i18n.mjs */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'js', 'i18n.js'), 'utf8');

// Run i18n.js in a sandbox that captures window.i18n.
const sandbox = {
  window: {},
  document: {
    documentElement: { lang: '' },
    querySelectorAll: () => [],
    dispatchEvent: () => {},
    addEventListener: () => {},
  },
  navigator: { languages: ['en'] },
  localStorage: { getItem: () => null, setItem: () => {} },
  Intl,
  CustomEvent: class {},
};
vm.createContext(sandbox);
vm.runInContext(src, sandbox);

const dicts = sandbox.window.i18n.dictionaries;
const langs = Object.keys(dicts);
const enKeys = Object.keys(dicts.en).sort();
const placeholdersOf = (v) => {
  const text = typeof v === 'string' ? v : Object.values(v).join(' ');
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[0]);
};

let failed = false;
for (const lang of langs) {
  const keys = Object.keys(dicts[lang]).sort();
  const missing = enKeys.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !enKeys.includes(k));
  const lostPh = enKeys.filter((k) => {
    if (!dicts[lang][k]) return false;
    const want = placeholdersOf(dicts.en[k]);
    const got = placeholdersOf(dicts[lang][k]).join(' ');
    return want.some((ph) => !got.includes(ph));
  });
  if (missing.length || extra.length || lostPh.length) {
    failed = true;
    console.error(`✗ ${lang}: missing=${missing} extra=${extra} lostPlaceholders=${lostPh}`);
  } else {
    console.log(`✓ ${lang} (${keys.length} keys)`);
  }
}
process.exit(failed ? 1 : 0);
