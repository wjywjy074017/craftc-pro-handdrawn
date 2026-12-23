const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE)

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

async function main() {
  const browser = await chromium.connectOverCDP(
    process.env.CRAFT_C_CDP_URL || 'http://127.0.0.1:9364',
  )
  const pages = browser.contexts().flatMap((context) => context.pages())
  const page = pages.find((candidate) =>
    candidate.url().includes('dist/index.html'),
  )
  if (!page) throw new Error('未找到 CraftC Pro 手绘版页面。')

  await page.waitForSelector('.app-shell', { timeout: 20_000 })
  const closes = page.locator('.editor-tab .tab-close')
  while ((await closes.count()) > 0) {
    await closes.first().evaluate((node) => node.click())
    await page.waitForTimeout(50)
  }
  await page.waitForSelector('.welcome')

  const result = await page.evaluate(() => {
    const root = document.documentElement
    const brand = document.querySelector('.brand-mark')
    const welcome = document.querySelector('.welcome-logo')
    const main = document.querySelector('.main-column')
    const run = document.querySelector('.run-button')
    return {
      resolvedTheme: root.dataset.theme,
      mode: root.dataset.themeMode,
      accent: getComputedStyle(root).getPropertyValue('--accent').trim(),
      brandIsImage: brand instanceof HTMLImageElement,
      welcomeIsImage: welcome instanceof HTMLImageElement,
      brandSource: brand instanceof HTMLImageElement ? brand.src : '',
      welcomeSource: welcome instanceof HTMLImageElement ? welcome.src : '',
      wallpaperElements: document.querySelectorAll('.theme-wallpaper').length,
      mainBackgroundImage: main
        ? getComputedStyle(main).backgroundImage
        : null,
      runBackground: run ? getComputedStyle(run).backgroundImage : null,
      title: document.title,
      heading: document.querySelector('.welcome h1')?.textContent || '',
    }
  })

  assert(result.mode === 'light', '手绘版首次启动没有默认进入手绘主题。')
  assert(result.accent === '#a96e6c', '豆沙粉主题色未生效。')
  assert(result.brandIsImage && result.brandSource.includes('rose-icon'), '顶栏未使用图片图标。')
  assert(result.welcomeIsImage && result.welcomeSource.includes('rose-icon'), '欢迎区未使用图片图标。')
  assert(result.wallpaperElements === 0, '手绘版仍包含壁纸层。')
  assert(result.mainBackgroundImage === 'none', '主工作区出现了壁纸背景。')
  assert(result.heading === 'CraftC Pro 手绘版', '欢迎区标题不正确。')
  assert(result.title === 'CraftC Pro 手绘版', '窗口标题不正确。')

  await page.getByRole('button', { name: '打开设置' }).click()
  await page.waitForSelector('.settings-modal')
  const labels = await page
    .locator('.settings-modal .theme-mode-options button')
    .allTextContents()
  const rangeCount = await page
    .locator('.settings-modal input[type="range"]')
    .count()
  assert(labels.includes('手绘玫瑰'), '设置页缺少手绘玫瑰主题入口。')
  assert(rangeCount === 0, '设置页仍存在壁纸透明度控件。')
  await page.locator('.settings-modal .icon-button').click()

  await page.screenshot({
    path: path.resolve('artifacts/handdrawn-theme.png'),
    fullPage: true,
  })
  console.log(JSON.stringify({ ...result, labels, rangeCount }, null, 2))
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => process.exit())
