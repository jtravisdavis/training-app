import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** Writes dist/sw.js from src/sw.js with the list of built files and a version made from their contents. */
function serviceWorker() {
  let outDir = 'dist';
  return {
    name: 'training-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    // The app keeps an access token on the device, so the built page only runs its own scripts and only
    // talks to itself, GitHub and (if a coach key is set) the Anthropic API.
    transformIndexHtml(html) {
      const csp = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self'",
        "connect-src 'self' https://api.github.com https://api.anthropic.com",
        "worker-src 'self'",
        "manifest-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        "object-src 'none'",
      ].join('; ');
      return html.replace(
        '<meta charset="utf-8" />',
        `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
      );
    },
    closeBundle() {
      const hash = createHash('sha256');
      const files = [];
      for (const p of walk(outDir).sort()) {
        const rel = relative(outDir, p).split('\\').join('/');
        // .woff is only a fallback for browsers older than any that can run this app.
        if (rel === 'sw.js' || rel.endsWith('.woff') || rel.endsWith('.map')) continue;
        hash.update(rel).update(readFileSync(p));
        files.push(rel === 'index.html' ? './' : './' + rel);
      }
      const src = readFileSync('src/sw.js', 'utf8')
        .replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 12)))
        .replace('__FILES__', JSON.stringify(files));
      writeFileSync(join(outDir, 'sw.js'), src);
    },
  };
}

export default defineConfig({
  // Relative paths, so the same build works at a domain root and under /training-app/ on GitHub Pages.
  base: './',
  build: { target: 'es2022', sourcemap: false },
  define: { __BUILD__: JSON.stringify(`${pkg.version} · ${new Date().toISOString().slice(0, 10)}`) },
  plugins: [serviceWorker()],
  test: { environment: 'node', include: ['tests/unit/**/*.test.js'] },
});
