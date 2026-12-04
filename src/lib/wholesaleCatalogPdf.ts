import { jsPDF } from 'jspdf'
import { capacityLabel, formatPrice, tasteAxes, tastePoint, type BuyerProduct, type Language, type SettingsCopy } from './wholesaleCatalogModel'

type CatalogPdf = {
  products: BuyerProduct[]
  info: SettingsCopy
  language: Language
  showPrices: boolean
  validUntil: string
  readPhoto: (path: string) => Promise<Blob>
}

const width = 794
const height = 1123
const margin = 50
const end = 1050
const ink = '#17382b'
const text = '#26342c'
const muted = '#536258'
const rule = '#cdd9cf'
const detailRule = '#dfe6df'
const priceTint = '#eff4ee'
const serif = '"Hiragino Mincho ProN","Yu Mincho","Noto Serif CJK JP",serif'
const sans = '"Hiragino Sans","Yu Gothic","Meiryo","Noto Sans CJK JP",sans-serif'

const introduction = {
  ja: {
    location: '京都・井手町',
    title: '五代目 八木一兵衛',
    subtitle: '茶畑から、石臼挽きの抹茶まで。',
    gardenCaption: '京都府綴喜郡井手町の八木茶園',
    historyTitle: '茶園の物語',
    history: [
      '京都府綴喜郡井手町。',
      '宇治茶の産地として八百年の歴史を刻むこの土地で、八木一兵衛は明治より五代にわたりお茶作りを続けてきました。',
      '私たちが守っているのは茶畑だけではありません。この土地の風土、茶の木、そして茶をつくる技です。先人たちが築いてきた伝統を大切に、次の世代に繋げられる宇治茶の新たな未来をつくっていきます。',
      '次の百年に宇治茶を残していく為に私たちにできることに取り組んでいきます。',
    ],
    process: ['受け継ぐ宇治抹茶の伝統製法', '収穫前、茶樹の上に設けた棚に覆いを掛ける「棚被覆」で、日差しを遮って育てます。収穫するのは、春に芽吹く一番茶のみ。新芽を一つひとつ手で摘み、蒸して揉まずに乾燥させ、碾茶に仕上げます。その碾茶を石臼でじっくり挽き、きめ細かな抹茶に仕立てます。'],
    shadeCaption: '日差しを遮る覆いと茶樹',
    character: ['品種で味わう MATCHA HIGH', '井手町の茶園で育てた単一品種の抹茶。やぶきたやおくみどりなど、品種ごとに異なる香りや味わいを楽しめます。'],
  },
  en: {
    location: 'IDE, KYOTO',
    title: 'Yagi Ichibei, Fifth Generation',
    subtitle: 'From the tea fields of Ide to stone-milled matcha.',
    gardenCaption: 'Yagi tea garden in Ide, Kyoto Prefecture',
    historyTitle: 'The Story of Our Tea Garden',
    history: [
      'Ide, Tsuzuki District, Kyoto Prefecture.',
      'This area has produced Uji tea for 800 years. Here, five generations of the Yagi Ichibei family have made tea since the Meiji era.',
      'We care for our fields, the land that shapes our tea, the tea plants and the craft of making tea. We honour the traditions handed down to us as we build a future for Uji tea that we can pass on to the next generation.',
      'We will do our part to keep Uji tea alive for the next hundred years.',
    ],
    process: ['The Traditional Craft of Uji Matcha', 'Before harvest, we drape covers over trellises above the tea plants to shade them. We hand-pick only the tender shoots of the first spring harvest, then steam and dry them without rolling to make tencha. We slowly grind the tencha on stone mills to make fine matcha.'],
    shadeCaption: 'Shade cloth over the tea plants',
    character: ['MATCHA HIGH by cultivar', 'Grown in Ide and made from a single cultivar, each matcha expresses its own aroma and flavour. The range includes Yabukita and Okumidori.'],
  },
}

async function loadBrandImage(file: string) {
  const image = new Image()
  image.src = `${import.meta.env.BASE_URL}${file}`
  await image.decode()
  return image
}

function lineWrap(ctx: CanvasRenderingContext2D, value: string, maxWidth: number) {
  return value.split(/\r?\n/).flatMap(paragraph => {
    const lines: string[] = []
    let line = ''
    for (const segment of paragraph.match(/[^\s\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]+|./gu) || []) {
      if (line && ctx.measureText(line + segment).width > maxWidth) {
        lines.push(line.trimEnd())
        line = ''
      }
      if (ctx.measureText(segment).width > maxWidth) {
        for (const char of segment) {
          if (ctx.measureText(line + char).width > maxWidth) {
            lines.push(line)
            line = ''
          }
          line += char
        }
      } else {
        line += line ? segment : segment.trimStart()
      }
    }
    return [...lines, line.trimEnd()]
  })
}

function chart(ctx: CanvasRenderingContext2D, product: BuyerProduct, x: number, y: number, lang: Language) {
  if (product.taste.every(score => score === null)) return
  const radius = 37
  ctx.save()
  ctx.translate(x, y)
  function polygon(scores: number[]) {
    ctx.beginPath()
    scores.forEach((score, index) => {
      const [px, py] = tastePoint(index, score, radius)
      if (index === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    })
    ctx.closePath()
  }
  ctx.strokeStyle = rule
  for (let score = 1; score <= 5; score++) {
    polygon(Array<number>(6).fill(score))
    ctx.stroke()
  }
  if (product.taste.every((score): score is number => score !== null)) {
    polygon(product.taste)
    ctx.fillStyle = '#dce9da'
    ctx.fill()
    ctx.strokeStyle = '#416f52'
    ctx.stroke()
  }
  ctx.font = `10px ${sans}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  tasteAxes.forEach((axis, index) => {
    const [px, py] = tastePoint(index, 5, radius + 12)
    ctx.textAlign = px > 2 ? 'left' : px < -2 ? 'right' : 'center'
    const score = product.taste[index]
    ctx.fillStyle = ink
    ctx.fillText(`${axis[lang === 'ja' ? 0 : 1]}${score === null ? ' –' : ` ${score}`}`, px, py)
    if (score !== null) {
      const [sx, sy] = tastePoint(index, score, radius)
      ctx.beginPath()
      ctx.arc(sx, sy, 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
  })
  ctx.restore()
}

export async function createCatalogPdf(input: CatalogPdf) {
  const { products, info, language, showPrices, validUntil, readPhoto } = input
  if (!products.length) throw new Error('PDFに入れる商品を選んでください。')
  const ja = language === 'ja'
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true })
  const canvas = document.createElement('canvas')
  const scale = 2.5
  canvas.width = Math.ceil(width * scale)
  canvas.height = Math.ceil(height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('PDFを描画できませんでした。')
  ctx.scale(canvas.width / width, canvas.height / height)
  const draw = ctx
  const defaultTitle = ja ? '業務用商品カタログ' : 'Wholesale Tea Catalogue'
  const company = (info.company || (ja ? '五代目 八木一兵衛' : 'Yagi Ichibei, Fifth Generation')).replace(/\s+/g, ' ').trim()
  const title = (info.title || defaultTitle).replace(/\s+/g, ' ').trim()
  const validLabel = ja ? '価格有効期限' : 'Prices valid until'
  const pageWidth = pdf.internal.pageSize.getWidth()
  const pageHeight = pdf.internal.pageSize.getHeight()
  let y = 0
  let pages = 0
  let productBoundary = 0

  function paragraph(value: string, x: number, top: number, maxWidth: number, size: number, leading: number, color: string, font = sans) {
    draw.font = `${size}px ${font}`
    draw.fillStyle = color
    const lines = lineWrap(draw, value, maxWidth)
    lines.forEach((line, index) => draw.fillText(line, x, top + index * leading))
    return lines.length * leading
  }
  function divider(top: number) {
    draw.fillStyle = rule
    draw.fillRect(margin, top, width - 2 * margin, 1)
  }
  function finishPage() {
    if (pages > 1) pdf.addPage()
    divider(end + 16)
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, pageWidth, pageHeight, `catalog-page-${pages}`, 'FAST')
  }
  function beginPage(logo: HTMLImageElement) {
    if (pages) finishPage()
    pages++
    draw.fillStyle = '#ffffff'
    draw.fillRect(0, 0, width, height)
    draw.fillStyle = ink
    draw.fillRect(0, 0, width, 10)
    const logoWidth = 132
    const logoHeight = logoWidth * logo.naturalHeight / logo.naturalWidth
    draw.drawImage(logo, width - margin - logoWidth, 34, logoWidth, logoHeight)
  }

  function drawIntroduction(garden: HTMLImageElement, shade: HTMLImageElement) {
    const copy = introduction[language]
    const bodyWidth = width - 2 * margin
    paragraph(copy.location, margin, 55, bodyWidth - 152, 14, 20, muted)
    paragraph(copy.title, margin, 107, bodyWidth - 152, ja ? 37 : 34, 45, ink, serif)
    paragraph(copy.subtitle, margin, 144, bodyWidth - 152, 19, 28, ink, serif)
    const gardenHeight = 270
    const sourceHeight = garden.naturalWidth * gardenHeight / bodyWidth
    draw.drawImage(garden, 0, (garden.naturalHeight - sourceHeight) / 2, garden.naturalWidth, sourceHeight,
      margin, 174, bodyWidth, gardenHeight)
    paragraph(copy.gardenCaption, margin, 464, bodyWidth, 12, 19, muted)

    divider(487)
    paragraph(copy.historyTitle, margin, 520, bodyWidth, 23, 30, ink, serif)
    let sectionY = 548
    for (const entry of copy.history) {
      sectionY += paragraph(entry, margin, sectionY, bodyWidth, 16, 22, text) + 4
    }

    divider(sectionY)
    const photoWidth = 188
    const photoHeight = photoWidth * shade.naturalHeight / shade.naturalWidth
    const processWidth = bodyWidth - photoWidth - 24
    const photoX = width - margin - photoWidth
    const photoY = sectionY + 16
    sectionY += 32
    sectionY += paragraph(copy.process[0], margin, sectionY, processWidth, 23, 28, ink, serif)
    sectionY += paragraph(copy.process[1], margin, sectionY, processWidth, 15, 23, text)
    draw.drawImage(shade, photoX, photoY, photoWidth, photoHeight)
    const captionY = photoY + photoHeight + 18
    const captionHeight = paragraph(copy.shadeCaption, photoX, captionY, photoWidth, 12, 17, muted)
    const characterY = Math.max(sectionY, captionY + captionHeight) + 8

    draw.fillStyle = priceTint
    draw.fillRect(margin, characterY, bodyWidth, 103)
    paragraph(copy.character[0], margin + 20, characterY + 31, bodyWidth - 40, 23, 30, ink, serif)
    paragraph(copy.character[1], margin + 20, characterY + 58, bodyWidth - 40, 15, 22, text)
  }

  function startPage(logo: HTMLImageElement, firstCatalogPage = false) {
    beginPage(logo)
    y = 52
    const headingWidth = width - 2 * margin - 152
    y += paragraph(company, margin, y, headingWidth, 15, 22, ink)
    y += paragraph(title, margin, y + 16, headingWidth, firstCatalogPage ? 31 : 21, 37, ink, serif)
    y += 12
    if (showPrices && validUntil) y += paragraph(`${validLabel}  ${validUntil}`, margin, y, width-2*margin, 13, 20, muted)
    if (firstCatalogPage) {
      for (const item of [info.address, info.contact]) {
        if (item) y += paragraph(item.replace(/[\r\n]+/g, '  '), margin, y, width - 2 * margin, 13, 20, muted)
      }
    }
    divider(y)
    productBoundary = y
    y += 30
  }

  try {
    const [logo, garden, shade] = await Promise.all([
      loadBrandImage('yagi-ichibei-logo.svg'),
      loadBrandImage('catalog-ide-tea-garden.jpg'),
      loadBrandImage('catalog-shaded-tea.jpg'),
      document.fonts?.ready,
    ]).catch(() => {
      throw new Error(ja ? '紹介ページの画像を読み込めませんでした。' : 'The introduction images could not be loaded.')
    })
    beginPage(logo)
    drawIntroduction(garden, shade)
    startPage(logo, true)
    for (const product of products) {
      if (y + 274 > end) startPage(logo)
      const top = y
      const productPage = pages
      const hasVisual = Boolean(product.photoPath || product.taste.some(score => score !== null))
      let visualBottom = top
      if (hasVisual && product.photoPath) {
        const url = URL.createObjectURL(await readPhoto(product.photoPath))
        try {
          const image = new Image()
          image.src = url
          await image.decode()
          const ratio = Math.min(182 / image.naturalWidth, 136 / image.naturalHeight)
          const w = image.naturalWidth * ratio
          const h = image.naturalHeight * ratio
          draw.drawImage(image, margin + (182 - w) / 2, visualBottom, w, h)
          visualBottom += h + 12
        } catch {
          throw new Error(`${product.name} の商品写真をPDFに読み込めませんでした。`)
        } finally {
          URL.revokeObjectURL(url)
        }
      }
      if (hasVisual && product.taste.some(score => score !== null)) {
        chart(draw, product, margin + 92, visualBottom + 54, language)
        visualBottom += 108
      }
      let x = hasVisual ? margin + 210 : margin
      let available = width - margin - x
      function keepSpace(required = 24) {
        if (y + required <= end) return
        startPage(logo)
        x = margin
        available = width - margin * 2
        y += paragraph(ja ? '前ページからの続き' : 'Continued', x, y, available, 13, 22, muted)
      }
      function details(value: string, fontSize: number, leading: number, color: string, font = sans) {
        draw.font = `${fontSize}px ${font}`
        for (const line of lineWrap(draw, value, available)) {
          keepSpace()
          draw.font = `${fontSize}px ${font}`
          draw.fillStyle = color
          draw.fillText(line, x, y)
          y += leading
        }
      }
      function detailRow(label: string, value: string) {
        const columnOffset = 132
        const leading = 20
        draw.font = `13px ${sans}`
        const labels = lineWrap(draw, label, columnOffset - 16)
        draw.font = `14px ${sans}`
        const values = lineWrap(draw, value, available - columnOffset)
        const lines = Math.max(labels.length, values.length)
        const rowHeight = lines * leading + 8

        // Keep typical rows together. A very long value can continue across pages
        // without repeating its label or changing the value column.
        keepSpace(rowHeight <= 300 ? rowHeight : leading + 8)
        draw.fillStyle = detailRule
        draw.fillRect(x, y, available, 1)
        y += 4
        for (let index = 0; index < lines; index++) {
          keepSpace(leading + 4)
          draw.font = `13px ${sans}`
          draw.fillStyle = muted
          if (labels[index]) draw.fillText(labels[index], x, y + 14)
          draw.font = `14px ${sans}`
          draw.fillStyle = text
          if (values[index]) draw.fillText(values[index], x + columnOffset, y + 14)
          y += leading
        }
        y += 4
        draw.fillStyle = detailRule
        draw.fillRect(x, y, available, 1)
      }

      const titleFont = `25px ${serif}`
      draw.font = titleFont
      const titleLines = lineWrap(draw, product.name, available)
      const lineHeight = 32
      const titlePadding = 16
      // The product separator and the first detail rule bound the title band.
      y = productBoundary + titlePadding
      for (const line of titleLines) {
        keepSpace(lineHeight + titlePadding)
        draw.font = titleFont
        draw.fillStyle = ink
        const metrics = draw.measureText(line)
        draw.fillText(line, x, y + lineHeight / 2 + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2)
        y += lineHeight
      }
      y += titlePadding
      for (const [label, value] of product.details) detailRow(label, value)
      if (product.note) {
        y += 16
        details(product.note, 14, 21, text)
      }
      if (product.variants.length && !showPrices) {
        y += 8
        detailRow(ja ? '容量' : 'Sizes', [...new Set(product.variants.map(capacityLabel))].join(' / '))
      } else if (showPrices) {
        y += 16
        keepSpace(60)
        draw.fillStyle = priceTint
        draw.fillRect(x, y, available, 28)
        draw.font = `600 13px ${sans}`
        draw.fillStyle = ink
        draw.fillText(ja ? '容量別卸価格' : 'Wholesale prices by size', x + 12, y + 18)
        y += 28
        const prices = product.variants.length
          ? product.variants.map(variant => [capacityLabel(variant), formatPrice(variant.price, language)])
          : [['', formatPrice(null, language)]]
        for (const [capacity, price] of prices) {
          keepSpace(32)
          draw.font = `14px ${sans}`
          draw.fillStyle = text
          draw.fillText(capacity, x + 12, y + 21)
          draw.font = `600 14px ${sans}`
          draw.fillStyle = ink
          draw.textAlign = 'right'
          draw.fillText(price, width - margin - 12, y + 21)
          draw.textAlign = 'start'
          y += 32
          draw.fillStyle = detailRule
          draw.fillRect(x, y, available, 1)
        }
      }
      if (pages === productPage) y = Math.max(y, visualBottom)
      y += 8
      if (y + 28 <= end) {
        divider(y)
        productBoundary = y
      }
      y += 28
    }
    const notes = [info.sample, info.footnote].filter(Boolean) as string[]
    if (notes.length) {
      if (y + 110 > end) startPage(logo)
      for (const note of notes) {
        draw.font = `13px ${sans}`
        for (const line of lineWrap(draw, note, width - 2 * margin)) {
          if (y + 24 > end) startPage(logo)
          y += paragraph(line, margin, y, width - 2 * margin, 13, 20, muted)
        }
        y += 12
      }
    }
    finishPage()
    for (let page = 1; page <= pages; page++) {
      pdf.setPage(page)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(9)
      pdf.setTextColor(72, 91, 79)
      pdf.text(`${page} / ${pages}`, pageWidth - 13, pageHeight - 8, { align: 'right' })
    }
    pdf.setProperties({ title: ja ? 'Wholesale Tea Catalogue (JA)' : defaultTitle, subject: 'Yagi Ichibei' })
    return pdf.output('blob')
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
