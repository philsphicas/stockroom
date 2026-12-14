import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

export default defineConfig({
  plugins: [{
    name: 'offline-shell',
    enforce: 'post',
    generateBundle(_, bundle) {
      const files = ['/', ...Object.keys(bundle).map(path => '/' + path)]
      const source = readFileSync('src/sw.js', 'utf8')
      const version = createHash('sha256').update(source + JSON.stringify(files)).digest('hex')
      this.emitFile({ type: 'asset', fileName: 'sw.js',
        source: `const files=${JSON.stringify(files)}, cacheName="shell-${version}";\n${source}` })
    },
  }],
})
