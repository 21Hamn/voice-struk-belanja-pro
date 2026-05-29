// FILE: public/js/nominal_parser.js
// PURPOSE: Mengubah teks nominal bahasa Indonesia menjadi angka rupiah.
// INPUTS: string teks nominal.
// OUTPUTS: number atau null.
// DEPENDENCIES: none.
// TEST: node tests/test_nominal.js
// JANGAN MODIFIKASI fungsi ini tanpa update test terkait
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

if (typeof module !== 'undefined') module.exports = { parseNominalRupiah }
