// FILE: tests/test_order_edit.js
// PURPOSE: Unit test voice command edit jumlah dan akhiri pesanan.
// INPUTS: teks perintah dan data produk.
// OUTPUTS: status test.
// DEPENDENCIES: public/js/intent_parser.js, data/products.json
// TEST: node tests/test_order_edit.js
// JANGAN MODIFIKASI fungsi ini tanpa update test terkait
const { parseIntent } = require('../public/js/intent_parser.js')
const products = require('../data/products.json')

const cases = [
  ['akhiri pesanan', x => x && x.type === 'END_ORDER'],
  ['selesai pesanan', x => x && x.type === 'END_ORDER'],
  ['tutup transaksi', x => x && x.type === 'END_ORDER'],
  ['checkout', x => x && x.type === 'END_ORDER'],
  ['ubah jumlah gula menjadi dua', x => x && x.type === 'UPDATE_QTY' && x.productId === 'gula' && x.qty === 2],
  ['ganti qty beras jadi 3', x => x && x.type === 'UPDATE_QTY' && x.productId === 'beras' && x.qty === 3],
  ['set jumlah minyak ke satu liter', x => x && x.type === 'UPDATE_QTY' && x.productId === 'minyak' && x.qty === 1],
  ['hapus gula', x => x && x.type === 'REMOVE_ITEM' && x.productId === 'gula' && x.qty == null],
  ['hapus gula satu kilo', x => x && x.type === 'REMOVE_ITEM' && x.productId === 'gula' && x.qty === 1],
  ['kurangi beras dua kilo', x => x && x.type === 'REMOVE_ITEM' && x.productId === 'beras' && x.qty === 2],
]

let passed = 0
for (const [input, ok] of cases) {
  const r = parseIntent(input, products)
  if (ok(r)) passed++
  else {
    console.error('GAGAL:', input, r)
    process.exit(1)
  }
}

console.log(`Order edit parser: ${passed}/${cases.length} lulus`)
