// FILE: public/js/intent_parser.js
// PURPOSE: Mengubah teks perintah kasir menjadi intent aplikasi, termasuk edit jumlah dan akhiri pesanan.
// INPUTS: text dan products.
// OUTPUTS: Intent object atau null.
// DEPENDENCIES: nominal_parser.js, fuzzy.js.
// TEST: node tests/test_intent.js && node tests/test_order_edit.js
// JANGAN MODIFIKASI fungsi ini tanpa update test terkait
let parseNominalRupiahRef = typeof parseNominalRupiah !== 'undefined' ? parseNominalRupiah : null
let findProductRef = typeof findProduct !== 'undefined' ? findProduct : null

if (typeof require !== 'undefined') {
  try { parseNominalRupiahRef = require('./nominal_parser.js').parseNominalRupiah } catch {}
  try { findProductRef = require('./fuzzy.js').findProduct } catch {}
}

function cleanIntentText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[.,!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function isRejectedSpeech(t) {
  if (t.length < 3) return true
  if (/^(eh|em|hmm|uh|um|anu|hah)$/.test(t)) return true
  if (/harga(nya)?\s*(berapa)?|berapa\s+harga/.test(t)) return true
  if (/^(mas|mbak|pak|bu|bang|kak)\s*$/.test(t)) return true
  return false
}

function escRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function stripProductWords(text, product) {
  let out = cleanIntentText(text)
  const names = [product?.name, ...(product?.aliases || [])].filter(Boolean).sort((a, b) => b.length - a.length)
  for (const name of names) {
    out = out.replace(new RegExp(`\\b${escRegExp(String(name).toLowerCase())}\\b`, 'g'), ' ')
  }
  return out.replace(/\s+/g, ' ').trim()
}

function detectUnit(text, fallback) {
  const t = cleanIntentText(text)
  if (/\b(kilo|kilogram|kg)\b/.test(t)) return 'kg'
  if (/\b(liter|litre|litter)\b/.test(t)) return 'liter'
  if (/\b(bungkus)\b/.test(t)) return 'bungkus'
  if (/\b(sachet)\b/.test(t)) return 'sachet'
  if (/\b(pcs|piece|biji)\b/.test(t)) return 'pcs'
  return fallback || null
}

function qtyFromText(text) {
  const t = cleanIntentText(text)

  const digit = t.match(/\b(\d+(?:[,.]\d+)?)\b/)
  if (digit) return Number(digit[1].replace(',', '.'))

  const nominal = parseNominalRupiahRef ? parseNominalRupiahRef(t) : null
  if (nominal != null && nominal > 0 && nominal < 1000) return nominal

  const map = {
    satu: 1, sebuah: 1, se: 1,
    dua: 2, tiga: 3, empat: 4, lima: 5,
    enam: 6, tujuh: 7, delapan: 8, sembilan: 9,
    sepuluh: 10, sebelas: 11
  }

  for (const [word, value] of Object.entries(map)) {
    if (new RegExp(`\\b${word}\\b`).test(t)) return value
  }

  return null
}

function normalizeQty(text) {
  return qtyFromText(text) || 1
}

function extractQtyForProduct(text, product) {
  const t = cleanIntentText(text)

  const marker = t.match(/\b(?:menjadi|jadi|ke|sebanyak)\s+(.+)$/)
  if (marker) {
    const q = qtyFromText(marker[1])
    if (q != null) return q
  }

  let rest = stripProductWords(t, product)
  rest = rest
    .replace(/\b(tambahkan|tambah|masukkan|input|ubah|ganti|set|atur|jumlah|qty|kuantitas|item|barang|hapus|remove|delete|kurangi|minus|dari|pesanan|order)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return qtyFromText(rest)
}

function stripCommandPrefix(t) {
  return cleanIntentText(t).replace(/^(tambahkan|tambah|masukkan|input)\s+/, '').trim()
}

function parseIntent(text, products) {
  const rawText = String(text || '')
  const t = cleanIntentText(rawText)

  if (isRejectedSpeech(t)) return null

  if (/\b(akhiri|selesai|tutup|finalkan)\s+(pesanan|order|transaksi|struk)\b/.test(t) ||
      /\b(pesanan|order|transaksi|struk)\s+(selesai|beres|finish)\b/.test(t) ||
      /^(checkout|check out)$/.test(t)) {
    return { type: 'END_ORDER', autoPrint: true }
  }

  if (/^(cetak|print|simpan dan cetak|cetak struk|print struk)\b/.test(t)) {
    return { type: 'PRINT' }
  }

  if (/^(reset|kosongkan struk|bersihkan|mulai baru)\b/.test(t)) {
    return { type: 'RESET' }
  }

  if (/^(batalkan|hapus terakhir|undo|cancel)\b/.test(t)) {
    return { type: 'UNDO' }
  }

  const editProduct = findProductRef ? findProductRef(t, products || []) : null

  if (editProduct && /\b(ubah|ganti|set|atur)\s+(jumlah|qty|kuantitas)\b/.test(t)) {
    const qty = extractQtyForProduct(t, editProduct)
    return qty != null
      ? { type: 'UPDATE_QTY', productId: editProduct.id, productName: editProduct.name, qty, unit: detectUnit(t, editProduct.unit) }
      : { type: 'UNKNOWN', rawText }
  }

  if (editProduct && /\b(jumlah|qty|kuantitas)\b.*\b(?:menjadi|jadi|ke)\b/.test(t)) {
    const qty = extractQtyForProduct(t, editProduct)
    return qty != null
      ? { type: 'UPDATE_QTY', productId: editProduct.id, productName: editProduct.name, qty, unit: detectUnit(t, editProduct.unit) }
      : { type: 'UNKNOWN', rawText }
  }

  if (editProduct && /^(hapus|remove|delete)\b/.test(t)) {
    return {
      type: 'REMOVE_ITEM',
      productId: editProduct.id,
      productName: editProduct.name,
      qty: extractQtyForProduct(t, editProduct),
      unit: detectUnit(t, editProduct.unit)
    }
  }

  if (editProduct && /^(kurangi|minus)\b/.test(t) && !/\b(diskon|potongan)\b/.test(t)) {
    return {
      type: 'REMOVE_ITEM',
      productId: editProduct.id,
      productName: editProduct.name,
      qty: extractQtyForProduct(t, editProduct) || 1,
      unit: detectUnit(t, editProduct.unit)
    }
  }

  const correctionMatch = t.match(/\bkoreksi\s+(.+?)\s+menjadi\s+(.+)/)
  if (correctionMatch) {
    return {
      type: 'ADD_CORRECTION',
      wrong: correctionMatch[1].trim(),
      correct: correctionMatch[2].trim()
    }
  }

  if (/\b(dibayar|bayar|pembayaran|bayarnya)\b/.test(t)) {
    const amountText = t.replace(/\b(dibayar|bayar|pembayaran|bayarnya)\b/g, ' ')
    const amount = parseNominalRupiahRef ? parseNominalRupiahRef(amountText) : null
    return amount != null ? { type: 'PAYMENT', amount } : { type: 'UNKNOWN', rawText }
  }

  if (/\b(diskon|potongan|kurangi)\b/.test(t)) {
    const isPct = /\b(persen|percent)\b|%/.test(t)
    const amountText = t.replace(/\b(diskon|potongan|kurangi|persen|percent)\b|%/g, ' ')
    const value = parseNominalRupiahRef ? parseNominalRupiahRef(amountText) : null
    return {
      type: 'DISCOUNT',
      discountType: isPct ? 'pct' : 'flat',
      value: value == null ? 0 : value,
      target: /\btotal\b/.test(t) ? 'total' : 'last'
    }
  }

  if (/\b(ubah harga|ganti harga|update harga)\b/.test(t)) {
    const p = findProductRef ? findProductRef(t, products || []) : null
    if (!p) return { type: 'UNKNOWN', rawText }

    const afterMenjadi = t.includes('menjadi') ? t.split(/\bmenjadi\b/).pop() : t
    const newPrice = parseNominalRupiahRef ? parseNominalRupiahRef(afterMenjadi) : null

    return {
      type: 'UPDATE_PRICE',
      productId: p.id,
      newPrice,
      priceType: /\bharga modal\b|\bmodal\b/.test(t) ? 'modal' : 'jual'
    }
  }

  const body = stripCommandPrefix(t)
  const product = findProductRef ? findProductRef(body, products || []) : null
  const hasAddPrefix = /^(tambahkan|tambah|masukkan|input)\b/.test(t)

  if (product && (hasAddPrefix || t.includes(product.name) || (product.aliases || []).some(a => t.includes(String(a).toLowerCase())))) {
    return {
      type: 'ADD_ITEM',
      productId: product.id,
      productName: product.name,
      qty: normalizeQty(body),
      unit: detectUnit(body, product.unit)
    }
  }

  return { type: 'UNKNOWN', rawText }
}

if (typeof module !== 'undefined') module.exports = { parseIntent }
