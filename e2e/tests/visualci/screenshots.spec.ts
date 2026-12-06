// Screenshots of the dashboard and settings screens, light and dark, desktop
// and phone, for VisualCI to compare with the approved ones. Run on its own:
//   npm --prefix ./e2e test -- tests/visualci --retries=0
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import {
  register,
  login,
  addSite,
  populateStats,
  createSharedLink,
  type StatsEntry
} from '../fixtures'
import { expectLiveViewConnected } from '../test-utils'

const OUT = process.env.VISUALCI_OUT ?? 'visualci-out'
const DOMAIN = 'apollo-mission.example.com'
const USER = {
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  password: 'VeryStrongVerySecret'
}
const PERIOD = 'period=custom&from=2026-11-01&to=2026-11-30'
const LONG = 'quarterly-board-report-for-the-lunar-gateway-partners-and-the-mission-control-team'

const SIZES = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 }
]
const SCHEMES = ['light', 'dark'] as const

const SCREENS = [
  { name: 'dashboard', path: `/${DOMAIN}?${PERIOD}`, ready: '#visitors' },
  { name: 'shared-links', path: `/${DOMAIN}/settings/visibility`, ready: '#shared-links-table' },
  { name: 'shields-pages', path: `/${DOMAIN}/settings/shields/pages`, ready: 'table' },
  { name: 'shields-hostnames', path: `/${DOMAIN}/settings/shields/hostnames`, ready: 'table' },
  { name: 'api-keys', path: '/settings/api-keys', ready: 'table' }
]

function events(): StatsEntry[] {
  const pages = ['/', '/missions', '/missions/apollo-11', '/crew', '/blog/the-eagle-has-landed']
  const sources = ['Google', 'Hacker News', 'Mastodon', 'Direct / None', 'DuckDuckGo']
  const countries = ['US', 'NZ', 'DE', 'JP', 'BR']
  const out: StatsEntry[] = []
  for (let day = 1; day <= 30; day++) {
    const n = 3 + ((day * 7) % 11)
    for (let i = 0; i < n; i++) {
      const k = (day + i) % 5
      out.push({
        name: 'pageview',
        user_id: day * 100 + i,
        pathname: pages[(day * i) % 5],
        referrer_source: sources[k] === 'Direct / None' ? undefined : sources[k],
        country_code: countries[(i + 2 * day) % 5],
        browser: ['Chrome', 'Firefox', 'Safari'][i % 3],
        operating_system: ['Mac', 'Windows', 'iOS', 'Android'][(day + i) % 4],
        screen_size: ['Desktop', 'Mobile', 'Tablet'][(day * i) % 3],
        timestamp: `2026-11-${String(day).padStart(2, '0')}T${String(8 + (i % 12)).padStart(2, '0')}:15:00`
      })
    }
  }
  return out
}

// Stable text for values that change on every run (share link slugs, key prefixes).
async function steady(page: Page) {
  await page.evaluate(() => {
    for (const input of document.querySelectorAll('input')) {
      input.value = input.value.replace(/\/share\/[^?]+\?auth=[\w-]+/, '/share/apollo-mission.example.com?auth=demo-link')
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      n.textContent = n.textContent!.replace(/[\w-]{6}\s*\*{26}/, 'abc123 **************************')
    }
  })
}

async function addRule(page: Page, shield: string, value: string) {
  await page.goto(`/${DOMAIN}/settings/shields/${shield}`, { waitUntil: 'commit' })
  await expectLiveViewConnected(page)
  await page.locator(`#add-${shield.replace(/s$/, '')}-rule`).first().click()
  const modal = page.locator(`#${shield.replace(/s$/, '')}-rule-form-modal`)
  const input = modal.locator('input[type=text]').first()
  await input.fill(value)
  // The combo box takes a new value through its "Create ..." option.
  await modal.getByText(`Create "${value}"`).click()
  await modal.getByRole('button', { name: /^Add/ }).click()
  await expect(page.locator('table')).toContainText(value.slice(0, 20), { timeout: 15_000 })
  // Rules are listed newest first by inserted_at (whole seconds): keep their order stable.
  await page.waitForTimeout(1100)
}

test.describe.configure({ mode: 'serial' })

test('seed', async ({ page, request }) => {
  test.setTimeout(120_000)
  await register({ page, request, user: USER })
  await addSite({ page, domain: DOMAIN })
  await populateStats({ request, domain: DOMAIN, events: events() })
  await createSharedLink({ page, domain: DOMAIN, name: 'Board' })
  await createSharedLink({ page, domain: DOMAIN, name: LONG, password: 'secret' })
  await addRule(page, 'pages', `/reports/${LONG}/*`)
  await addRule(page, 'pages', '/admin/*')
  await addRule(page, 'hostnames', `staging-preview-environment-for-the-${LONG}.example.com`)
  await page.goto('/settings/api-keys/new', { waitUntil: 'commit' })
  await page.getByLabel('Name').fill(`Stats export for the ${LONG}`)
  await page.getByRole('button', { name: /Continue|Create/ }).click()
  await expect(page.locator('table')).toBeVisible()
})

for (const size of SIZES) {
  for (const scheme of SCHEMES) {
    test(`screens at ${size.width}px, ${scheme}`, async ({ page }) => {
      test.setTimeout(120_000)
      // Log in at desktop width: the phone layout hides the account button login() waits for.
      await page.setViewportSize(SIZES[0]!)
      await login({ page, user: USER })
      await page.setViewportSize(size)
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      for (const screen of SCREENS) {
        await page.goto(screen.path, { waitUntil: 'commit' })
        await page.locator(screen.ready).first().waitFor()
        await page.waitForLoadState('networkidle')
        await page.evaluate(() => document.fonts.ready)
        await steady(page)
        const dir = join(OUT, screen.name)
        mkdirSync(dir, { recursive: true })
        await page.screenshot({ path: join(dir, `${size.width}-${scheme}.png`), animations: 'disabled', caret: 'hide' })
      }
    })
  }
}
