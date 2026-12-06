import preact from '@preact/preset-vite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const PUBLIC_FILES = ['icon.svg', 'manifest.webmanifest', 'tafsir/muyassar.json'];

/** Puts the list of built files, and a hash of it, into the service worker. */
function precache(): Plugin {
  return {
    name: 'precache', apply: 'build', enforce: 'post',
    generateBundle(_options, bundle) {
      const sw = bundle['sw.js'];
      if (!sw || sw.type !== 'chunk') throw new Error('sw.js was not built');
      if (sw.imports.length || sw.exports.length) throw new Error('sw.js must be one classic script');
      if (!bundle['index.html']) throw new Error('index.html is missing from the bundle');
      const hash = createHash('sha256').update(sw.code);
      const urls: string[] = [];
      for (const name of Object.keys(bundle).sort()) {
        const file = bundle[name]!;
        if (name === 'sw.js' || name.endsWith('.map')) continue;
        hash.update(name).update(file.type === 'chunk' ? file.code : file.source);
        urls.push(name === 'index.html' ? '/' : `/${name}`);
      }
      for (const name of PUBLIC_FILES) {
        hash.update(name).update(readFileSync(`public/${name}`));
        urls.push(`/${name}`);
      }
      const put = (mark: RegExp, value: string) => {
        const next = sw.code.replace(mark, () => value);
        if (next === sw.code) throw new Error(`${mark} not found in sw.js`);
        sw.code = next;
      };
      put(/["'`]__PRECACHE__["'`]/, JSON.stringify(urls));
      put(/__VERSION__/, hash.digest('hex').slice(0, 16));
    },
  };
}

export default defineConfig({
  plugins: [preact(), precache()],
  build: {
    target: 'es2022',
    // Inlined data: URLs would break default-src 'self'.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: { index: 'index.html', sw: 'src/ui/sw.ts' },
      output: { entryFileNames: (c) => (c.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js') },
    },
  },
  server: {
    proxy: { '/api': 'http://127.0.0.1:8787', '/auth': 'http://127.0.0.1:8787' },
  },
});
