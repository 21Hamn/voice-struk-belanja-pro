// FILE: tests/test_nominal.js
// PURPOSE: Unit test nominal parser rupiah.
// INPUTS: kasus teks nominal.
// OUTPUTS: status test.
// DEPENDENCIES: public/js/nominal_parser.js
// TEST: node tests/test_nominal.js
// JANGAN MODIFIKASI fungsi ini tanpa update test terkait
const { parseNominalRupiah } = require('../public/js/nominal_parser.js')
const cases = [
  ['lima ribu', 5000],
  ['lima juta', 5000000],
  ['dua puluh satu ribu', 21000],
  ['1,5 juta', 1500000],
  ['5 ribu', 5000],
  ['5 juta', 5000000],
  ['5.000', 5000],
  ['5.000.000', 5000000],
  ['50000', 50000],
  ['tujuh belas ribu', 17000],
  ['seratus ribu', 100000],
  ['dua ratus lima puluh ribu', 250000],
  ['satu juta lima ratus ribu', 1500000],
  ['teks tanpa angka', null],
  ['', null],
]
let passed = 0, failed = 0
cases.forEach(([input, expected]) => {
  const result = parseNominalRupiah(input)
  if (result === expected) passed++
  else { console.error(`GAGAL: "${input}" → expected ${expected}, got ${result}`); failed++ }
})
console.log(`Nominal parser: ${passed}/${cases.length} lulus`)
if (failed > 0) process.exit(1)
