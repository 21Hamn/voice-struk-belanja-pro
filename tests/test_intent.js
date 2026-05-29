// FILE: tests/test_intent.js
// PURPOSE: Unit test intent parser perintah kasir.
// INPUTS: teks perintah dan data produk.
// OUTPUTS: status test.
// DEPENDENCIES: public/js/intent_parser.js, data/products.json
// TEST: node tests/test_intent.js
// JANGAN MODIFIKASI fungsi ini tanpa update test terkait
const { parseIntent } = require('../public/js/intent_parser.js')
const products = require('../data/products.json')
const tests = [
  ['tambahkan gula satu kilogram', x => x && x.type === 'ADD_ITEM' && x.productId === 'gula' && x.qty === 1],
  ['gula dua kilo', x => x && x.type === 'ADD_ITEM' && x.productId === 'gula' && x.qty === 2],
  ['dibayar lima juta rupiah', x => x && x.type === 'PAYMENT' && x.amount === 5000000],
  ['dibayar lima ribu', x => x && x.type === 'PAYMENT' && x.amount === 5000],
  ['cetak struk', x => x && x.type === 'PRINT'],
  ['berapa harga gula', x => x === null],
  ['mas', x => x === null],
]
let passed = 0
for (const [input, ok] of tests) {
  const r = parseIntent(input, products)
  if (ok(r)) passed++
  else { console.error('GAGAL:', input, r); process.exit(1) }
}
console.log(`Intent parser: ${passed}/${tests.length} lulus`)
