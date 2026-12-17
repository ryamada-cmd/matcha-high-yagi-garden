import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
const browserTypes=process.env.QA_WEBKIT==='1'?[webkit]:[chromium]
for(const type of browserTypes){
 const browser=await type.launch(type===chromium?{args:['--no-sandbox'],...(process.env.QA_CHROMIUM_PATH?{executablePath:process.env.QA_CHROMIUM_PATH}:{})}:{})
 try{
  for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
   const page=await browser.newPage({viewport})
   page.on('pageerror',e=>console.log('page error:',e.message))
   await page.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:5178/')||r.request().url().startsWith('data:')||r.request().url().startsWith('blob:')?r.continue():r.abort())
   page.on('dialog',d=>d.accept())
   await page.goto('http://127.0.0.1:5178/qa/index.html?screen=documents&archiveTest=1')
   await page.getByRole('button',{name:'請求書を作成',exact:true}).click()
   await page.getByLabel('取引先名').fill('架空取引先')
   await page.locator('.item-name-input').first().fill('宇治抹茶')
   const rows=page.locator('.document-item-editor')
   await rows.nth(0).getByLabel('単価').fill('25000')
   await rows.nth(0).getByLabel('数量').fill('3')
   await page.getByRole('button',{name:'値引きを追加',exact:true}).click()
   await rows.nth(1).locator('.item-name-input').fill('特別値引き')
   await rows.nth(1).getByLabel('単価').fill('10000')
   await rows.nth(1).getByLabel('数量').focus()
   assert.equal(await rows.nth(1).getByLabel('単価').inputValue(),'-10000')
   assert.match(await page.locator('.doc-total-banner').innerText(),/70,200/)
   assert.match(await page.locator('.doc-items-table').innerText(),/-10,000/)
   await page.getByRole('button',{name:'下書き保存',exact:true}).click()
   await page.getByText('下書きを保存しました。',{exact:true}).waitFor()
   await page.getByLabel('入金金額（円）').fill('23000')
   await page.getByRole('button',{name:'入金情報を登録',exact:true}).click()
   await page.waitForFunction(()=>document.querySelector('.doc-total-banner')?.textContent?.includes('47,200'))
   assert.match(await page.locator('.doc-totals').innerText(),/-23,000/)
   assert.match(await page.locator('.doc-totals').innerText(),/5,200/)
   mkdirSync('qa/results',{recursive:true})
   for(const lang of ['JA','EN']){
    if(lang==='EN')await page.getByRole('button',{name:'English',exact:true}).click()
    assert.match(await page.locator('.doc-totals').innerText(),lang==='EN'?/Amount Due/:/今回ご請求金額/)
    assert.match(await page.locator('.doc-items-table').innerText(),lang==='EN'?/Discount/:/値引き/)
    await page.locator('.document-preview-print').screenshot({path:`qa/results/financials-${type.name()}-${viewport.width}-${lang.toLowerCase()}.png`})
    const pdf=await page.evaluate(async()=>{const {createDocumentPdfBlob}=await import('/src/lib/documentPdfStorage.ts');const blob=await createDocumentPdfBlob(document.querySelector('.document-preview-print'));return Array.from(new Uint8Array(await blob.arrayBuffer()))})
    assert.match(Buffer.from(pdf).toString('latin1'),/%PDF/)
    writeFileSync(`qa/results/financials-${type.name()}-${viewport.width}-${lang.toLowerCase()}.pdf`,Buffer.from(pdf))
   }
   await page.getByRole('button',{name:'発行して保存',exact:true}).click()
   await page.getByText('帳票を発行し、OneDriveへPDFを自動保存しました。',{exact:true}).waitFor()
   assert.equal(await rows.nth(1).getByLabel('単価').isDisabled(),true)
   assert.match(await page.locator('.doc-total-banner').innerText(),/47,200/)
   await page.getByLabel('入金金額（円）').fill('47200')
   await page.getByRole('button',{name:'入金情報を登録',exact:true}).click()
   await page.waitForFunction(()=>document.querySelector('.document-payments')?.textContent?.includes('70,200円'))
   assert.match(await page.locator('.doc-total-banner').innerText(),/47,200/,'issued amount remains frozen')
   await page.getByRole('button',{name:'帳票一覧',exact:true}).click()
   assert.match(await page.getByRole('link',{name:'OneDriveで開く',exact:true}).getAttribute('href'),/original\.pdf$/)
   assert.equal(await page.getByRole('button',{name:'OneDriveにPDF保存',exact:true}).count(),0)
   console.log('PASS',type.name(),viewport.width,'discounts, payments, EN PDF, issued snapshot, archive link')
   await page.close()
  }
 }finally{await browser.close()}
}
