import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
// eslint-disable-next-line test/no-import-node-test -- Use the same runner as the Hugo fixtures.
import { after, before, it } from 'node:test'
import { chromium } from 'playwright-core'

const theme = resolve(import.meta.dirname, '../..')
const site = mkdtempSync(join(tmpdir(), 'fixit-diagram-browser-'))
let browser

before(async () => {
  mkdirSync(join(site, 'content/posts'), { recursive: true })
  mkdirSync(join(site, 'layouts/_partials'), { recursive: true })
  writeFileSync(join(site, 'layouts/_partials/test-import-map.html'), '<script type="importmap">{"imports":{"mermaid":"/mermaid-stub.mjs"}}</script>')
  writeFileSync(join(site, 'hugo.toml'), `baseURL = "https://fixit.test/"
[taxonomies]
_merge = "shallow"
[markup]
_merge = "shallow"
[outputs]
_merge = "shallow"
[params]
version = "1.0.X"
[params.custom_partials]
head = ["test-import-map.html"]
[params.mermaid]
cdn = "/mermaid-stub.mjs"
[params.diagrams.pele]
font_family = "LateFont, Arial"`)
  function post(slug, options, diagram = 'flowchart LR\n A-->B', intro = '') {
    writeFileSync(join(site, `content/posts/${slug}.md`), `+++\ntitle = "${slug}"\n${options}\n+++\n\n${intro}\`\`\`mermaid\n${diagram}\n\`\`\`\n`)
  }
  const pele = '[params.diagrams]\nengines = ["pele"]'
  const both = '[params.diagrams]\nengines = ["pele", "mermaid"]'
  post('pele', pele, 'flowchart LR\n A[iiiiiiiiiiiiiiiiiiiiiiii]')
  post('mermaid', '')
  post('mapped', '[params.mermaid]\ncdn = "mermaid"')
  post('mermaid-first', '[params.diagrams]\nengines = ["mermaid", "pele"]')
  post('invalid', '', 'invalid diagram')
  post('callback', both, 'flowchart LR\n A-->B; click A call registerClick()')
  post('pele-first', both, 'zenuml\n  Alice->Bob: Hello')
  const offscreen = `## One\n\n## Two\n\n## Three\n\n${'Scroll down to the diagrams.\n\n'.repeat(80)}\`\`\`mermaid\nflowchart LR\n A-->B\n\`\`\`\n\n`
  post('offscreen', both, 'zenuml\n  Alice->Bob: Hello', offscreen)
  post('offscreen-default', '', 'sequenceDiagram\n  A->>B: Hello', offscreen)
  post('encrypted', `password = "1212"\n${pele}`)
  execFileSync('hugo', [
    '--source',
    site,
    '--themesDir',
    dirname(theme),
    '--theme',
    basename(theme),
  ])
  browser = await chromium.launch()
})

after(async () => {
  await browser?.close()
  rmSync(site, { recursive: true, force: true })
})

async function article(t) {
  const page = await browser.newPage({
    viewport: { width: 960, height: 720 },
  })
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  await page.route('**/*', route => route.abort())
  await page.route('https://fixit.test/**', (route) => {
    const { pathname } = new URL(route.request().url())
    return route.fulfill({
      path: join(site, 'public', pathname.endsWith('/')
        ? `${pathname}index.html`
        : pathname),
    })
  })
  await page.route('**/mermaid-stub.mjs', route => route.fulfill({
    contentType: 'text/javascript',
    body: `export function renderErrorSvg() {
      return '<svg class="mermaid-error" width="160" height="40"></svg>'
    }
    export default {
      initialize(config) { (window.initCalls ??= []).push(config) },
      detectType(source) { return source.split(/\\s/)[0] },
      async preload({ types }) { window.preloaded = types },
      async render(id, source, { config }) {
        const theme = config.theme
        ;(window.renders ??= []).push(config)
        if (theme === 'neutral') await window.neutralGate
        if (source.startsWith('invalid') || window.failedTheme === theme) throw new Error('unavailable theme: ' + theme)
        return {
          svg: '<svg xmlns="http://www.w3.org/2000/svg" class="mermaid mermaid-flowchart" style="--mermaid-test: red; max-width: 160px" width="160" height="40" data-theme="'+theme+'"><rect width="160" height="40"/></svg>',
          bindFunctions(element) {element.dataset.bindingAttempted = 'true'; throw new Error('optional binding failed')}
        }
      }
    }`,
  }))
  return page
}

async function switchTheme(page, theme) {
  await page.evaluate((mode) => {
    document.documentElement.dataset.themeMode = mode
    document.dispatchEvent(new CustomEvent('fixit:switch-theme', {
      detail: { mode, isDark: mode === 'dark', isChanged: true },
    }))
  }, theme)
}

it('keeps a static Mermaid SVG after optional bindings throw and allows panning into the fullscreen viewport', async (t) => {
  const page = await article(t)
  await page.goto('https://fixit.test/posts/mermaid/')
  const tabs = page.locator('.diagram-tabs')
  const layer = tabs.locator('[data-engine="mermaid"] pre.mermaid[data-binding-attempted]')
  const shape = layer.locator('rect')
  await shape.waitFor()
  const original = await layer.boundingBox()
  await tabs.locator('.fullscreen-btn').click()
  const canvas = await tabs.locator('.diagram-container').boundingBox()
  const active = await layer.boundingBox()
  assert.ok(active.height > original.height * 2)
  assert.ok(Math.abs(active.height - canvas.height) < 1)
  await shape.hover()
  const rect = await shape.boundingBox()
  const x = rect.x + rect.width / 2
  const y = rect.y + rect.height / 2
  await page.mouse.down()
  await page.mouse.move(x, y + 160, { steps: 6 })
  await page.mouse.up()
  await page.waitForFunction(({ x, y }) => document.elementFromPoint(x, y)?.tagName === 'rect', { x, y: y + 160 })
  await page.keyboard.press('Escape')
  assert.ok(Math.abs((await layer.boundingBox()).height - original.height) < 1)
})

it('binds code actions before moving them, even when the main script is slow', async (t) => {
  const page = await article(t)
  const gate = Promise.withResolvers()
  await page.route('**/js/main*.js', async (route) => {
    await gate.promise
    await route.fallback()
  })
  try {
    await page.goto('https://fixit.test/posts/pele/', { waitUntil: 'commit' })
    const tabs = page.locator('.diagram-tabs')
    const code = tabs.locator('.code-block.highlight')
    await tabs.locator('[data-tab="code"]').click()
    assert.equal(await code.locator('.code-header .line-wrap-btn').count(), 1)
    gate.resolve()
    await tabs.locator('.tabs-actions .fullscreen-btn').waitFor()
    await tabs.locator('[data-tab="code"]').click()
    const wrapped = () => code.evaluate(el => el.classList.contains('line-wrapping'))
    const before = await wrapped()
    await tabs.locator('.tabs-actions .line-wrap-btn').click()
    assert.notEqual(await wrapped(), before)
  }
  finally {
    gate.resolve()
  }
})

it('prepares every printable offscreen diagram before printing, without scrolling or printing twice', async (t) => {
  const page = await article(t)
  const requests = []
  page.on('request', req => requests.push(req.url()))
  await page.setViewportSize({ width: 390, height: 760 })
  await page.goto('https://fixit.test/posts/offscreen/')
  const diagrams = page.locator('.diagram-container')
  assert.ok((await diagrams.first().boundingBox()).y > 760)
  assert.equal(requests.some(url => url.endsWith('/pele.js')), false)
  await page.locator('.toc-print-btn').evaluate((button) => {
    window.print = () => (window.printSnapshots ??= []).push(document.querySelectorAll('svg.pele, .mermaid-neutral svg').length)
    button.click()
    button.click()
  })
  await page.waitForFunction(() => window.printSnapshots?.length)
  assert.deepEqual(await page.evaluate(() => window.printSnapshots), [2])
  assert.equal(await page.evaluate(() => window.scrollY), 0)
  await page.emulateMedia({ media: 'print' })
  assert.ok(await diagrams.first().locator('svg.pele').isVisible())
  assert.ok(await diagrams.last().locator('pre.mermaid-neutral svg').isVisible())
})

it('still prints source on shortcut when all configured engines fail', async (t) => {
  const page = await article(t)
  await page.route('**/lib/pele/pele.js', route => route.abort())
  await page.route('**/mermaid-stub.mjs', route => route.abort())
  await page.goto('https://fixit.test/posts/offscreen/')
  await page.evaluate(() => {
    window.print = () => {
      window.errorsAtPrint = document.querySelectorAll('[data-engine=failed]').length
    }
  })
  await page.keyboard.press('Control+p')
  await page.waitForFunction(() => window.errorsAtPrint === 2)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await page.locator('pre.mermaid-neutral:visible').count(), 2)
})

it('tries unsupported Pele syntax only once across screen, print and theme changes', async (t) => {
  const page = await article(t)
  const failures = []
  page.on('console', (msg) => {
    if (msg.text().includes('FixIt pele render failed'))
      failures.push(msg.text())
  })
  await page.setViewportSize({ width: 1200, height: 720 })
  await page.goto('https://fixit.test/posts/pele-first/')
  const diagram = page.locator('[data-engine="mermaid"]')
  await diagram.locator('pre.mermaid svg').waitFor()
  await diagram.locator('pre.mermaid-neutral svg').waitFor({ state: 'attached' })
  await switchTheme(page, 'dark')
  await diagram.locator('pre.mermaid-dark svg').waitFor()
  await page.emulateMedia({ media: 'print' })
  assert.ok(await diagram.locator('pre.mermaid-neutral svg').isVisible())
  assert.equal(failures.length, 1)
})

it('accepts a Pele SVG without loading Mermaid to check optional interactions', async (t) => {
  const page = await article(t)
  const requests = []
  page.on('request', request => requests.push(request.url()))
  await page.goto('https://fixit.test/posts/callback/')
  await page.locator('[data-engine="pele"] svg').waitFor()
  assert.equal(requests.some(url => url.endsWith('/mermaid-stub.mjs')), false)
})

it('tries the next engine on module load failure, but never loads an unconfigured engine', async (t) => {
  const page = await article(t)
  const requests = []
  page.on('request', request => requests.push(request.url()))
  await page.route('**/lib/pele/pele.js', route => route.abort())
  await page.goto('https://fixit.test/posts/pele/')
  await page.locator('[data-engine=failed]').waitFor()
  assert.equal(requests.some(url => url.endsWith('/mermaid-stub.mjs')), false)
  await page.goto('https://fixit.test/posts/callback/')
  await page.locator('[data-engine="mermaid"] pre.mermaid svg').waitFor()
})

it('keeps the last SVG after a failed theme refresh and retries on a later switch', async (t) => {
  const page = await article(t)
  await page.goto('https://fixit.test/posts/mermaid/')
  const light = page.locator('pre.mermaid svg[data-theme="classic"]')
  await light.waitFor()
  await page.evaluate(() => {
    window.failedTheme = 'classic-dark'
  })
  const failed = page.waitForEvent('console', msg => msg.text().includes('unavailable theme: classic-dark'))
  await switchTheme(page, 'dark')
  await failed
  assert.ok(await light.isVisible())
  await switchTheme(page, 'light')
  await page.evaluate(() => {
    delete window.failedTheme
  })
  await switchTheme(page, 'dark')
  await page.locator('pre.mermaid-dark svg[data-theme="classic-dark"]').waitFor()
})

it('prints a zoomed mobile Mermaid diagram without its screen transform or a neutral layer', async (t) => {
  const page = await article(t)
  await page.setViewportSize({ width: 390, height: 760 })
  await page.goto('https://fixit.test/posts/mermaid/')
  const diagram = page.locator('[data-engine="mermaid"]')
  await diagram.locator('pre.mermaid svg').waitFor()
  await page.locator('.diagram-zoom-in-btn').click()
  await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('pre.mermaid svg')).transform).a > 1)
  await page.emulateMedia({ media: 'print' })
  assert.equal(await diagram.locator('pre.mermaid-neutral svg').count(), 0)
  assert.ok(await diagram.locator('pre.mermaid svg').isVisible())
  assert.equal(await diagram.locator('pre.mermaid svg').evaluate(el => getComputedStyle(el).transform), 'none')
  await page.emulateMedia({ media: 'screen' })
  await switchTheme(page, 'dark')
  await diagram.locator('pre.mermaid-dark svg').waitFor()
  await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('pre.mermaid-dark svg')).transform).a > 1)
})

it('imports a Mermaid v13 module by its mapped bare specifier', async (t) => {
  const page = await article(t)
  await page.goto('https://fixit.test/posts/mapped/')
  await page.locator('[data-engine="mermaid"] pre.mermaid svg').waitFor()
  assert.equal(await page.evaluate(() => window.config.mermaid.cdn), 'mermaid')
})

it('keeps v13 initialization, type preloading, per-call settings and theme variables in SVG downloads', async (t) => {
  const page = await article(t)
  await page.goto('https://fixit.test/posts/mermaid/')
  await page.locator('pre.mermaid svg').waitFor()
  assert.deepEqual(await page.evaluate(() => window.initCalls), [
    { startOnLoad: false },
  ])
  assert.deepEqual(await page.evaluate(() => window.preloaded), ['flowchart'])
  const config = await page.evaluate(() => window.renders[0])
  assert.equal(config.handDrawn, true)
  assert.equal(config.theme, 'classic')
  assert.equal(config.darkMode, false)
  const pending = page.waitForEvent('download')
  await page.locator('.diagram-download-btn').click()
  const svg = readFileSync(await (await pending).path(), 'utf8')
  assert.match(svg, /--mermaid-test/)
  assert.doesNotMatch(svg, /max-width|transform:/)
})

it('awaits the in-flight idle render and prepares the remaining Mermaid-only diagrams once', async (t) => {
  const page = await article(t)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(() => {
    window.neutralGate = new Promise((resolve) => {
      window.finishNeutral = resolve
    })
    window.print = () => {
      window.atPrint = document.querySelectorAll('pre.mermaid-neutral svg').length
    }
  })
  await page.goto('https://fixit.test/posts/offscreen-default/')
  await page.waitForFunction(() => window.renders?.length === 1)
  await page.keyboard.press('Control+p')
  await page.waitForFunction(() => window.renders.length === 2)
  assert.equal(await page.evaluate(() => window.atPrint), undefined)
  await page.evaluate(() => window.finishNeutral())
  await page.waitForFunction(() => window.atPrint === 2)
  assert.deepEqual(await page.evaluate(() => window.renders.map(c => c.theme)), ['neutral', 'neutral'])
})

it('uses v13 error SVGs and supports an explicit fallback after a Mermaid failure', async (t) => {
  const page = await article(t)
  await page.goto('https://fixit.test/posts/invalid/')
  await page.locator('pre.mermaid svg.mermaid-error').waitFor()
  await page.addInitScript(() => {
    window.failedTheme = 'classic'
  })
  await page.goto('https://fixit.test/posts/mermaid-first/')
  await page.locator('[data-engine="pele"] svg.pele').waitFor()
  assert.equal(await page.evaluate(() => window.renders.length), 1)
})

it('releases Panzoom document listeners on each re-encryption', async (t) => {
  const page = await article(t)
  await page.goto('https://fixit.test/posts/encrypted/')
  const session = await page.context().newCDPSession(page)
  const { result } = await session.send('Runtime.evaluate', { expression: 'document' })
  const countListeners = async () => {
    const { listeners } = await session.send('DOMDebugger.getEventListeners', { objectId: result.objectId })
    return listeners.filter(listener => listener.type === 'pointermove').length
  }
  const initial = await countListeners()
  for (let i = 0; i < 2; i++) {
    await page.locator('.fixit-decryptor-input').fill('1212')
    await page.locator('.fixit-decryptor-btn').click()
    await page.locator('[data-engine="pele"] svg.pele').waitFor()
    assert.equal(await countListeners(), initial + 1)
    await page.locator('.fixit-encryptor-btn').click({ force: true })
    await page.locator('.diagram-container').waitFor({ state: 'detached' })
    assert.equal(await countListeners(), initial)
  }
})

it('remeasures Pele labels when a diagram-only web font arrives without a resize', async (t) => {
  const page = await article(t)
  const gate = Promise.withResolvers()
  try {
    await page.addInitScript(() => {
      const font = new FontFace('LateFont', 'url(/late-font.woff2)')
      document.fonts.add(font)
    })
    await page.route('**/late-font.woff2', async (route) => {
      await gate.promise
      await route.fulfill({
        path: join(theme, 'static/lib/katex/fonts/KaTeX_Typewriter-Regular.woff2'),
      })
    })
    await page.goto('https://fixit.test/posts/pele/', { waitUntil: 'domcontentloaded' })
    const rect = page.locator('.pele-node rect')
    await rect.waitFor()
    const width = Number(await rect.getAttribute('width'))
    assert.equal(await page.evaluate(() => document.fonts.check('16px LateFont')), false)
    gate.resolve()
    await page.evaluate(() => document.fonts.ready)
    await page.waitForFunction(w => Number(document.querySelector('.pele-node rect')?.getAttribute('width')) > w + 20, width)
    assert.ok(await rect.evaluate(el => el.getBBox().width > el.parentElement.querySelector('text').getBBox().width))
    await page.locator('.diagram-zoom-in-btn').click()
    await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('svg.pele')).transform).a > 1)
  }
  finally {
    gate.resolve()
  }
})
