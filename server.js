// FILE: server.js
// PURPOSE: API Express lokal untuk POS, produk, checkout, laporan, dan export.
// INPUTS: HTTP request JSON, multipart CSV.
// OUTPUTS: JSON response dan CSV export.
// DEPENDENCIES: data/*.json, public/
// TEST: bash tests/test_api.sh
// JANGAN MODIFIKASI fungsi ini tanpa update test terkait
const express = require('express')
const cors = require('cors')
const multer = require('multer')
const fs = require('fs')
const path = require('path')

const app = express()
const upload = multer({ storage: multer.memoryStorage() })
const PORT = process.env.PORT || 3000
const importTokens = new Map()

app.use(cors())
app.use(express.json({ limit: '20mb' }))
app.use(express.static(path.join(__dirname, 'public')))

const dataPath = (file) => path.join(__dirname, 'data', file)
const readJSON = (file) => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', file), 'utf8'))
const writeJSON = (file, data) => fs.writeFileSync(path.join(__dirname, 'data', file), JSON.stringify(data, null, 2))

function parseNominalRupiah(text) {
  let s = String(text || '')
    .toLowerCase()
    .replace(/\brupiah\b/g, '')
    .replace(/\brp\.?\b/g, '')
    .trim()

  if (!s) return null

  if (/^\d{1,3}(\.\d{3})*$/.test(s)) {
    return Number(s.replace(/\./g, ''))
  }

  const decimalUnit = s.match(/(\d+(?:,\d+)?)\s*(juta|ribu)\b/)
  if (decimalUnit) {
    const n = Number(decimalUnit[1].replace(',', '.'))
    return Math.round(n * (decimalUnit[2] === 'juta' ? 1000000 : 1000))
  }

  const numberUnit = s.match(/\b(\d+)\s*(juta|ribu)\b/)
  if (numberUnit) {
    return Number(numberUnit[1]) * (numberUnit[2] === 'juta' ? 1000000 : 1000)
  }

  if (/^\d+$/.test(s)) return Number(s)

  const values = {
    nol: 0,
    se: 1,
    satu: 1,
    dua: 2,
    tiga: 3,
    empat: 4,
    lima: 5,
    enam: 6,
    tujuh: 7,
    delapan: 8,
    sembilan: 9,
    sepuluh: 10,
    sebelas: 11
  }

  const known = new Set([
    ...Object.keys(values),
    'belas',
    'puluh',
    'ratus',
    'seratus',
    'ribu',
    'seribu',
    'juta',
    'sejuta'
  ])

  function parseUnder1000(tokens) {
    let total = 0
    let i = 0

    while (i < tokens.length) {
      const t = tokens[i]
      const next = tokens[i + 1]

      if (t === 'seratus') {
        total += 100
        i += 1
        continue
      }

      if (values[t] != null) {
        const n = values[t]

        if (next === 'ratus') {
          total += n * 100
          i += 2
          continue
        }

        if (next === 'puluh') {
          total += n * 10
          i += 2
          continue
        }

        if (next === 'belas') {
          total += n + 10
          i += 2
          continue
        }

        total += n
        i += 1
        continue
      }

      i += 1
    }

    return total
  }

  const tokens = s.split(/\s+/).filter(Boolean)
  let total = 0
  let current = []
  let seen = false

  for (const token of tokens) {
    if (!known.has(token)) continue

    seen = true

    if (token === 'sejuta') {
      total += 1000000
      current = []
      continue
    }

    if (token === 'seribu') {
      total += 1000
      current = []
      continue
    }

    if (token === 'juta') {
      const n = parseUnder1000(current)
      total += (n || 1) * 1000000
      current = []
      continue
    }

    if (token === 'ribu') {
      const n = parseUnder1000(current)
      total += (n || 1) * 1000
      current = []
      continue
    }

    current.push(token)
  }

  total += parseUnder1000(current)
  return seen ? total : null
}

function productByText(text, products) {
  const q = String(text || '').toLowerCase().trim()
  return products.find(p => p.name.toLowerCase() === q || (p.aliases || []).some(a => a.toLowerCase() === q))
    || products.find(p => q.includes(p.name.toLowerCase()) || (p.aliases || []).some(a => q.includes(a.toLowerCase())))
    || null
}

function csvEscape(v) {
  const s = String(v == null ? '' : v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
function sendCSV(res, name, rows) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`)
  res.send(rows.map(r => r.map(csvEscape).join(',')).join('\n'))
}

app.get('/api/products', (req, res) => res.json({ ok: true, data: readJSON('products.json') }))

app.post('/api/products', (req, res) => {
  const b = req.body || {}
  if (!b.name || Number(b.price) <= 0 || Number(b.cost_price) <= 0) return res.status(400).json({ ok:false,error:'name, price, cost_price wajib valid',code:'INVALID_PRODUCT' })
  const products = readJSON('products.json')
  const p = { id: Date.now().toString(), name:b.name, unit:b.unit || 'pcs', price:Number(b.price), cost_price:Number(b.cost_price), aliases:b.aliases || [], category:b.category || '', stock:Number(b.stock || 0), min_stock:Number(b.min_stock || 0) }
  products.push(p); writeJSON('products.json', products)
  res.json({ ok:true, data:p })
})

app.put('/api/products/:id', (req, res) => {
  const products = readJSON('products.json')
  const idx = products.findIndex(p => p.id === req.params.id)
  if (idx < 0) return res.status(404).json({ ok:false,error:'produk tidak ditemukan',code:'NOT_FOUND' })
  products[idx] = { ...products[idx], ...req.body, id: products[idx].id }
  writeJSON('products.json', products)
  res.json({ ok:true, data:products[idx] })
})

app.post('/api/products/update-price', (req, res) => {
  const products = readJSON('products.json')
  const p = productByText(req.body.name, products)
  if (!p) return res.status(404).json({ ok:false,error:'produk tidak ditemukan',code:'NOT_FOUND' })
  if (req.body.price != null) p.price = Number(req.body.price)
  if (req.body.cost_price != null) p.cost_price = Number(req.body.cost_price)
  writeJSON('products.json', products)
  res.json({ ok:true, data:p })
})

app.post('/api/checkout', (req, res) => {
  const products = readJSON('products.json')
  const items = req.body.items || []
  const lines = []
  for (const it of items) {
    const p = products.find(x => x.id === it.productId)
    if (!p) return res.status(400).json({ ok:false,error:'produk invalid',code:'INVALID_ITEM' })
    const qty = Number(it.qty || 1)
    lines.push({ productId:p.id, name:p.name, qty, unit:it.unit || p.unit, price:p.price, cost_price:p.cost_price, subtotal:p.price * qty, cogs:p.cost_price * qty })
  }
  const total = lines.reduce((a, b) => a + b.subtotal, 0)
  const payment = Number(req.body.payment || 0)
  if (payment < total) return res.status(400).json({ ok:false,error:'pembayaran kurang',code:'PAYMENT_LOW' })
  for (const l of lines) {
    const p = products.find(x => x.id === l.productId)
    p.stock = Math.max(0, Number(p.stock || 0) - l.qty)
  }
  writeJSON('products.json', products)
  const transactionId = Date.now().toString()
  const tx = { transactionId, datetime:new Date().toISOString(), items:lines, total, payment, change:payment-total }
  const hist = readJSON('sales_history.json'); hist.push(tx); writeJSON('sales_history.json', hist)
  res.json({ ok:true, data:{ transactionId, total, payment, change:payment-total, items:lines } })
})

app.get('/api/reports', (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10)
  const rows = readJSON('sales_history.json').filter(t => String(t.datetime).slice(0, 10) === date)
  const agg = rows.reduce((a, t) => {
    const cogs = t.items.reduce((x, i) => x + i.cogs, 0)
    a.transactions++; a.revenue += t.total; a.cogs += cogs; a.cash_received += t.payment; a.change_given += t.change; return a
  }, { date, transactions:0, revenue:0, cogs:0, gross_profit:0, cash_received:0, change_given:0 })
  agg.gross_profit = agg.revenue - agg.cogs
  res.json({ ok:true, data:agg })
})

app.get('/api/stock/alerts', (req, res) => res.json({ ok:true, data: readJSON('products.json').filter(p => Number(p.stock) <= Number(p.min_stock)) }))
app.get('/api/voice-corrections', (req, res) => res.json({ ok:true, data: readJSON('voice_corrections.json') }))

app.post('/api/voice-corrections', (req, res) => {
  const rows = readJSON('voice_corrections.json')
  const wrong = String(req.body.wrong || '').trim().toLowerCase()
  const correct = String(req.body.correct || '').trim().toLowerCase()
  if (!wrong || !correct) return res.status(400).json({ ok:false,error:'wrong dan correct wajib',code:'INVALID_CORRECTION' })
  let e = rows.find(x => x.wrong === wrong)
  if (e) { e.correct = correct; e.mode = req.body.mode || e.mode; e.frequency = Number(e.frequency || 1) + 1 }
  else { e = { wrong, correct, mode:req.body.mode || 'phrase', frequency:1, auto_apply:false }; rows.push(e) }
  if (e.frequency >= 3) e.auto_apply = true
  writeJSON('voice_corrections.json', rows)
  res.json({ ok:true, data:e })
})

function parseCSV(buf) {
  const txt = buf.toString('utf8').replace(/\r/g, '')
  const lines = txt.split('\n').filter(Boolean)
  const head = lines.shift().split(',').map(s => s.trim())
  const need = ['name','unit','price','cost_price','aliases']
  const missing = need.filter(h => !head.includes(h))
  if (missing.length) return { errors:[`header hilang: ${missing.join('|')}`], rows:[] }
  return { errors:[], rows:lines.map(line => { const c=line.split(','); const o={}; head.forEach((h,i)=>o[h]=c[i]||''); o.price=Number(o.price); o.cost_price=Number(o.cost_price); o.aliases=String(o.aliases||'').split('|').filter(Boolean); o.id=Date.now().toString()+Math.random().toString(16).slice(2); return o }) }
}

app.post('/api/import/products', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ ok:false,error:'file wajib',code:'NO_FILE' })
  const parsed = parseCSV(req.file.buffer)
  const token = 'import_' + Date.now()
  importTokens.set(token, { time:Date.now(), rows:parsed.rows })
  res.json({ ok:true, data:{ preview:parsed.rows.slice(0,5), errors:parsed.errors, total:parsed.rows.length, token } })
})

app.post('/api/import/confirm/:token', (req, res) => {
  const e = importTokens.get(req.params.token)
  if (!e || Date.now() - e.time > 300000) return res.status(400).json({ ok:false,error:'token invalid atau expired',code:'TOKEN_INVALID' })
  const products = readJSON('products.json').concat(e.rows); writeJSON('products.json', products); importTokens.delete(req.params.token)
  res.json({ ok:true, data:{ imported:e.rows.length } })
})

app.get('/exports/products.csv', (req, res) => sendCSV(res, 'products.csv', [['name','unit','price','cost_price','aliases','category','stock','min_stock'], ...readJSON('products.json').map(p => [p.name,p.unit,p.price,p.cost_price,(p.aliases||[]).join('|'),p.category,p.stock,p.min_stock])]))
app.get('/exports/sales_history.csv', (req, res) => {
  const rows = [['transaction_id','datetime','type','line_no','item_name','quantity','unit','selling_price','cost_price','line_revenue','line_cogs','line_gross_profit','transaction_revenue','transaction_cogs','transaction_gross_profit','payment_amount','change_amount']]
  readJSON('sales_history.json').forEach(t => { const tc=t.items.reduce((a,i)=>a+i.cogs,0); t.items.forEach((i,n)=>rows.push([t.transactionId,t.datetime,'sale',n+1,i.name,i.qty,i.unit,i.price,i.cost_price,i.subtotal,i.cogs,i.subtotal-i.cogs,t.total,tc,t.total-tc,t.payment,t.change])) })
  sendCSV(res, 'sales_history.csv', rows)
})
app.get('/exports/financial_statement.csv', (req, res) => {
  const by = {}
  readJSON('sales_history.json').forEach(t => { const d=t.datetime.slice(0,10); by[d] ||= {date:d,transactions:0,total_items:0,revenue:0,cogs:0,cash_received:0,change_given:0}; const c=t.items.reduce((a,i)=>a+i.cogs,0); by[d].transactions++; by[d].total_items += t.items.reduce((a,i)=>a+i.qty,0); by[d].revenue += t.total; by[d].cogs += c; by[d].cash_received += t.payment; by[d].change_given += t.change })
  sendCSV(res, 'financial_statement.csv', [['date','transactions','total_items','revenue','cogs','gross_profit','cash_received','change_given','net_cash'], ...Object.values(by).map(x => [x.date,x.transactions,x.total_items,x.revenue,x.cogs,x.revenue-x.cogs,x.cash_received,x.change_given,x.cash_received-x.change_given])])
})

app.listen(PORT, () => console.log(`POS server: http://localhost:${PORT}`))
