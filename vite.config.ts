import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

export default defineConfig({
  plugins: [{
    name: 'offline-shell',
    enforce: 'post',
    generateBundle(_, bundle) {
      const icons = ['manifest.webmanifest', 'stockroom-icon.svg', 'apple-touch-icon.png', 'stockroom-192.png', 'stockroom-512.png']
      const files = ['/', ...[...Object.keys(bundle), ...icons].map(path => '/' + path)]
      const source = readFileSync('src/sw.js', 'utf8')
      const hash = createHash('sha256').update(source + JSON.stringify(files))
      const html = bundle['index.html']
      if (html.type !== 'asset') throw new Error('Missing offline shell')
      hash.update(html.source)
      for (const path of icons) hash.update(readFileSync('public/' + path))
      const version = hash.digest('hex')
      this.emitFile({ type: 'asset', fileName: 'sw.js',
        source: `const files=${JSON.stringify(files)}, cacheName="shell-${version}";\n${source}` })
    },
  }],
})
