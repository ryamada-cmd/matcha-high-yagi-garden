import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'

const origin = process.env.QA_ORIGIN || 'http://127.0.0.1:5178'
const out = process.env.CATALOG_EVIDENCE || 'qa/screenshots'
const engines = process.env.QA_ENGINE ? [process.env.QA_ENGINE] : ['chromium','webkit']
const chromiumArgs = process.env.QA_CHROMIUM_SINGLE === '1' ? ['--single-process','--no-zygote'] : []
await mkdir(out, { recursive: true })
for (const engine of engines) {
  const browser = await (engine === 'chromium' ? chromium : webkit).launch({ args: engine === 'chromium' ? chromiumArgs : [] })
  // A renderer may require a fresh browser after each context in single-process mode.
  const context = await browser.newContext({ acceptDownloads: true, locale: 'ja-JP' })
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const url = route.request().url()
      if (url.startsWith(origin + '/') || /^(blob|data):/.test(url)) return route.continue()
      errors.push('Unexpected external request')
      return route.abort()
    })
    const open = query => page.goto(`${origin}/qa/index.html?screen=wholesale-catalog${query || ''}`)
    await open()
    await page.getByRole('heading', {name:'宇治抹茶 おくみどり'}).waitFor()
    await page.getByRole('img', {name:'宇治抹茶 おくみどり'}).waitFor()
    for (const width of [320,390,768,1280]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 940 })
      const verifyGeometry = async () => {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${engine} ${width} overflow`)
        assert.ok(await page.locator('.wholesale-catalog select:visible').evaluateAll(selects => selects.every(select =>
          select.getBoundingClientRect().height >= 44 && parseFloat(getComputedStyle(select).fontSize) >= 16)))
      }
      await verifyGeometry()
      await page.screenshot({ path: join(out, `catalog-${engine}-${width}.png`), fullPage: width >= 768 })
      await page.getByRole('button',{name:'テーブル',exact:true}).click()
      await verifyGeometry()
      if (width === 390 || width === 1280) await page.screenshot({ path: join(out, `catalog-table-${engine}-${width}.png`), fullPage: true })
      await page.getByRole('button',{name:'カード',exact:true}).click()
    }
    await page.getByLabel('比較する容量').selectOption('g:1000')
    const hoji = page.getByRole('article').filter({has:page.getByRole('heading',{name:'京都 ほうじ茶'})})
    assert.equal(await hoji.getByText('選択した容量のSKUは未登録').count(),1)
    assert.equal(await hoji.getByText('個別見積もり').count(),0)
    await hoji.getByLabel('京都 ほうじ茶の容量').selectOption('g:100')
    assert.equal(await hoji.getByText('個別見積もり').count(),1)
    await page.getByRole('searchbox',{name:'商品を検索'}).fill('ＱＡ－ＭＡＴＣＨＡ')
    await page.getByRole('heading',{name:'宇治抹茶 おくみどり'}).waitFor()
    assert.equal(await page.getByRole('article').count(),1)
    await page.getByRole('searchbox',{name:'商品を検索'}).fill('')
    await page.getByLabel('掲載状態',{exact:true}).selectOption('listed')
    assert.equal(await page.getByRole('article').count(),2)
    await page.getByLabel('掲載状態',{exact:true}).selectOption('all')

    await page.setViewportSize({width:390,height:844})
    await page.getByRole('button',{name:'商品を追加'}).click()
    let dialog = page.getByRole('dialog')
    await dialog.getByRole('checkbox',{name:/QA-SENCHA/}).check()
    await dialog.getByLabel('品種',{exact:true}).fill('検証用新規品種')
    await dialog.getByLabel('旨み',{exact:true}).selectOption('4')
    await dialog.getByLabel('甘み',{exact:true}).selectOption('3')
    const jpeg = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 16
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#6b864b'
      ctx.fillRect(0,0,16,16)
      return canvas.toDataURL('image/jpeg').split(',')[1]
    })
    await dialog.locator('input[type="file"]').setInputFiles({
      name:'sample.jpg', mimeType:'image/jpeg', buffer:Buffer.from(jpeg,'base64'),
    })
    await dialog.getByLabel('カタログに掲載する').check()
    await dialog.getByRole('button',{name:'商品を保存'}).click()
    await dialog.waitFor({state:'hidden'})
    const created = page.getByRole('article').filter({hasText:'検証用新規品種'})
    await created.getByRole('img',{name:'京都 煎茶',exact:true}).waitFor()
    await created.getByRole('button',{name:/編集/}).click()
    dialog = page.getByRole('dialog')
    await dialog.getByRole('button',{name:'写真を掲載から外す'}).click()
    await dialog.getByLabel('カタログに掲載する').uncheck()
    await dialog.getByRole('button',{name:'商品を保存'}).click()
    await dialog.waitFor({state:'hidden'})
    await created.getByText('非掲載',{exact:true}).waitFor()
    assert.equal(await created.locator('img').count(),0)

    await page.getByRole('button',{name:'基本情報',exact:true}).click()
    dialog = page.getByRole('dialog')
    await dialog.getByLabel('価格有効期限').fill('2027-05-31')
    await dialog.getByRole('button',{name:'基本情報を保存'}).click()
    await dialog.waitFor({state:'hidden'})
    await page.getByRole('button',{name:'バイヤー向けプレビュー'}).click()
    const preview = page.getByRole('dialog')
    await preview.getByText('価格有効期限 2027-05-31').waitFor()
    assert.equal(await preview.getByText('HIDDEN-PRODUCT').count(),0)
    for (const width of [320,390,1280]) {
      await page.setViewportSize({ width, height:844 })
      const rows = await preview.locator('.catalog-buyer-details').first().locator(':scope > div').evaluateAll(items =>
        items.map(row => {
          const label = row.querySelector('dt').getBoundingClientRect()
          const value = row.querySelector('dd').getBoundingClientRect()
          return { labelX: label.x, labelEnd: label.right, valueX: value.x, rule: getComputedStyle(row).borderBottomWidth }
        }))
      assert.ok(rows.length >= 2)
      assert.ok(rows.every(row => row.labelX === rows[0].labelX && row.valueX === rows[0].valueX
        && row.valueX - row.labelEnd >= 8 && row.rule === '1px'), `Catalog rows should align at ${width}px`)
    }
    await page.setViewportSize({width:390,height:844})
    await preview.getByLabel('出力する商品',{exact:true}).selectOption('selected')
    await preview.getByRole('group',{name:'出力する商品を選択'}).getByRole('checkbox',{name:'京都 ほうじ茶'}).uncheck()
    await preview.getByText('1件を出力').waitFor()
    await preview.getByLabel('出力する商品',{exact:true}).selectOption('all')

    async function pdf(fileName) {
      await preview.getByRole('button',{name:'PDFを作成'}).click()
      const openPdf = preview.getByRole('link',{name:'PDFを開く'})
      await openPdf.waitFor({timeout:90000})
      const response = await page.evaluate(async href => {
        const response = await fetch(href)
        return [response.status, response.headers.get('Content-Type'), (await response.blob()).size]
      }, await openPdf.getAttribute('href'))
      assert.equal(response[0],200)
      assert.equal(response[1],'application/pdf')
      assert.ok(response[2] > 1000)
      const downloadEvent = page.waitForEvent('download')
      await preview.getByRole('link',{name:'PDFを保存'}).click()
      const download = await downloadEvent
      const path = join(out,fileName)
      await download.saveAs(path)
      const raw = (await readFile(path)).toString('latin1')
      assert.ok(raw.startsWith('%PDF-'))
      const size = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(raw.slice(0,512))
      assert.ok(size && Math.abs(Number(size[1]) - 595.28) < .01 && Math.abs(Number(size[2]) - 841.89) < .01, 'Expected A4 portrait')
      return (raw.match(/\/Type \/Page\b/g) || []).length
    }
    assert.equal(await pdf(`catalog-sample-ja-${engine}.pdf`),1)
    await page.screenshot({path:join(out,`catalog-preview-${engine}-390.png`)})
    await preview.getByLabel('出力言語').selectOption('en')
    await preview.getByLabel('卸価格を表示する').uncheck()
    await preview.getByRole('heading',{name:'Uji Okumidori Matcha'}).waitFor()
    assert.equal(await preview.getByText('JPY 30,000').count(),0)
    assert.equal(await preview.getByRole('heading',{name:'Wholesale prices by size'}).count(),0)
    const longLead = preview.getByText(/Usually ships within five business days/)
    const valueBox = await longLead.boundingBox()
    assert.ok(valueBox && valueBox.height > 40, 'Long English text wraps within the value column')
    assert.equal(await pdf(`catalog-sample-en-${engine}.pdf`),1)

    await open('&many=1&viewOnly=1')
    await page.getByRole('heading',{name:'宇治抹茶 おくみどり'}).waitFor()
    assert.equal(await page.getByRole('button',{name:'商品を追加'}).count(),0)
    assert.equal(await page.getByRole('button',{name:'基本情報',exact:true}).count(),0)
    assert.equal(await page.getByRole('article').count(),17)
    await page.getByRole('button',{name:'バイヤー向けプレビュー'}).click()
    await preview.getByText('17件を出力').waitFor()
    await page.evaluate(() => {
      window.catalogPdfTitles = []
      const fillText = CanvasRenderingContext2D.prototype.fillText
      CanvasRenderingContext2D.prototype.fillText = function (value, ...args) {
        if (value === '商品カタログ' || value === '業務用商品カタログ') window.catalogPdfTitles.push(value)
        return fillText.apply(this, [value, ...args])
      }
    })
    const pageCount = await pdf(`catalog-17-products-${engine}.pdf`)
    assert.ok(pageCount > 1)
    assert.deepEqual(await page.evaluate(() => window.catalogPdfTitles), Array(pageCount).fill('商品カタログ'))
    assert.deepEqual(errors,[])
    console.log('PASS',engine,'320/390/768/1280, filters, SKU capacities, create/edit/hide, settings, buyer roles, JA/EN PDF and 17 products')
  } finally {
    await context.close()
    await browser.close()
  }
}
