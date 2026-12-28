import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
// eslint-disable-next-line test/no-import-node-test -- Integration fixtures only need Node and Hugo.
import { it } from 'node:test'
import { runInNewContext } from 'node:vm'

const theme = resolve(import.meta.dirname, '../..')

function build(t, options = '', frontMatter = '', body = '```mermaid\ngraph TD\n  A-->B\n```') {
  const site = mkdtempSync(join(tmpdir(), 'fixit-diagrams-'))
  t.after(() => rmSync(site, { recursive: true, force: true }))
  mkdirSync(join(site, 'content/posts'), { recursive: true })
  writeFileSync(join(site, 'hugo.toml'), `baseURL = "https://example.org/blog/"
[taxonomies]
_merge = "shallow"
[markup]
_merge = "shallow"
[outputs]
_merge = "shallow"
[params]
version = "1.0.X"
${options}`)
  writeFileSync(join(site, 'content/posts/example.md'), `+++\ntitle = "Diagram"\n${frontMatter}\n+++\n\n${body}\n`)
  execFileSync('hugo', [
    '--source',
    site,
    '--themesDir',
    dirname(theme),
    '--theme',
    basename(theme),
    '--environment',
    'production',
  ], { stdio: 'pipe' })
  const dest = join(site, 'public')
  const html = readFileSync(join(dest, 'posts/example/index.html'), 'utf8')
  const [, script] = html.match(/src="\/blog\/(js\/config\/[^" ]+\.js)"/)
  const context = { window: {} }
  runInNewContext(readFileSync(join(dest, script), 'utf8'), context)
  return {
    html,
    dest,
    config: JSON.parse(JSON.stringify(context.window.config)),
  }
}

it('keeps the static Mermaid v13 bootstrap and preloads without publishing Pele by default', (t) => {
  const { html, dest, config } = build(t)
  assert.deepEqual(config.diagrams, {
    engines: ['mermaid'],
  })
  assert.deepEqual(config.mermaid.themes, ['classic', 'classic-dark'])
  assert.equal(config.mermaid.handDrawn, true)
  assert.equal(config.mermaid.htmlLabels, false)
  assert.equal(config.mermaid.securityLevel, 'loose')
  assert.match(config.mermaid.cdn, /mermaid-max@13/)
  assert.ok(html.includes(`rel="modulepreload" href="${config.mermaid.cdn}"`))
  assert.match(html, /src="[^"]+mermaid-bootstrap-[^"]+\.js"/)
  assert.match(html, /class="code-tabs diagram-tabs"/)
  assert.equal(existsSync(join(dest, 'lib/pele')), false)
})

it('uses the page engine order, original Mermaid options and fingerprinted Pele distribution', (t) => {
  const { html, dest, config } = build(t, 'fingerprint = "sha256"\n[params.diagrams.pele]\nfont_family = "Arial"\n[params.mermaid]\nsecurity_level = "strict"', `[params.diagrams]
engines = ["pele", "mermaid"]
[params.diagrams.pele]
auto_direction = false
[params.mermaid]
wrapper = false
html_labels = true
layout = "elk"`)
  assert.deepEqual(config.diagrams.engines, ['pele', 'mermaid'])
  assert.equal(config.diagrams.pele.autoDirection, false)
  assert.equal(config.diagrams.pele.fontFamily, 'Arial')
  assert.match(config.diagrams.pele.cdn, /^\/blog\/lib\/pele\/pele\.[a-f\d]{64}\.js$/)
  assert.ok(existsSync(join(dest, config.diagrams.pele.cdn.slice('/blog/'.length))))
  assert.ok(existsSync(join(dest, 'lib/pele/LICENSE')))
  assert.equal(config.mermaid.securityLevel, 'strict')
  assert.equal(config.mermaid.layout, 'elk')
  assert.equal(config.mermaid.htmlLabels, true)
  assert.ok(existsSync(join(dest, config.diagrams.mermaidBootstrap.slice('/blog/'.length))))
  assert.ok(!html.includes(config.mermaid.cdn))
  assert.doesNotMatch(html, /class="code-tabs diagram-tabs"/)
  assert.match(html, /<pre class="mermaid">graph TD\s+A--&gt;B<\/pre>/)
})

it('uses the production CDN mapping unless an explicit Pele address overrides it', (t) => {
  const options = '[params.cdn]\ndata = "unpkg.yml"\n[params.diagrams]\nengines = ["pele"]'
  assert.match(build(t, options).config.diagrams.pele.cdn, /^https:\/\/unpkg\.com\/pele@[\d.]+\/dist\/pele\.js$/)
  for (const [source, expected] of [
    ['engines/pele.js', '/blog/engines/pele.js'],
    ['https://example.net/pele.js', 'https://example.net/pele.js'],
  ]) {
    const { config, dest } = build(t, options, `[params.diagrams.pele]\ncdn = "${source}"`)
    assert.equal(config.diagrams.pele.cdn, expected)
    assert.equal(existsSync(join(dest, 'lib/pele')), false)
  }
})

it('omits the Mermaid bootstrap and CDN preload in Pele-only mode', (t) => {
  const { html, config } = build(t, '', '[params.diagrams]\nengines = ["pele"]')
  assert.equal(config.diagrams.mermaidBootstrap, undefined)
  assert.doesNotMatch(html, /mermaid-max|mermaid-bootstrap/)
  assert.match(html, /src="\/blog\/js\/lib\/mermaid.min.js"/)
})

it('does not load the runtime on pages without diagrams', (t) => {
  const { html, config } = build(t, '', '', 'Plain text.')
  assert.equal(config.diagrams, undefined)
  assert.doesNotMatch(html, /src="[^" ]*\/js\/lib\/mermaid/)
})

it('rejects empty and unknown engine lists', (t) => {
  for (const engines of ['[]', '["unknown"]'])
    assert.throws(() => build(t, `[params.diagrams]\nengines = ${engines}`), /must list at least one renderer|unknown diagram engine/)
})
