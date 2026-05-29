// FILE: tests/test_fuzzy.js
// PURPOSE: Unit test pencarian produk fuzzy.
// INPUTS: teks produk typo dan percakapan pelanggan.
// OUTPUTS: status test.
// DEPENDENCIES: public/js/fuzzy.js, data/products.json
// TEST: node tests/test_fuzzy.js
// JANGAN MODIFIKASI fungsi ini tanpa update test terkait
const { findProduct } = require('../public/js/fuzzy.js')
const products = require('../data/products.json')
const cases = [
  ['gulla', 'gula'],
  ['berrras', 'beras'],
  ['mi instant', 'mie_instan'],
  ['minyak goreng', 'minyak'],
  ['berapa harga gula', null],
]
let passed = 0
for (const [input, id] of cases) {
  const p = findProduct(input, products)
  const got = p ? p.id : null
  if (got === id) passed++
  else { console.error(`GAGAL: ${input} expected ${id}, got ${got}`); process.exit(1) }
}
console.log(`Fuzzy finder: ${passed}/${cases.length} lulus`)
