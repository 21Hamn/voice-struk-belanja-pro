// FILE: public/js/fuzzy.js
// PURPOSE: Mencari produk dari teks dengan exact, substring, dan fuzzy phonetic.
// INPUTS: text dan array products.
// OUTPUTS: Product atau null.
// DEPENDENCIES: none.
// TEST: node tests/test_fuzzy.js
// JANGAN MODIFIKASI fungsi ini tanpa update test terkait
const productNormCache = new WeakMap()

function phonetic(s) {
  return String(s || '').toLowerCase().trim()
    .replace(/ck/g, 'k').replace(/ph/g, 'f').replace(/ae/g, 'e').replace(/ou/g, 'u')
    .replace(/(.)\1+/g, '$1').replace(/\s+/g, ' ')
}

function levenshtein(a, b) {
  a = phonetic(a); b = phonetic(b)
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i])
  for (let j = 1; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    dp[i][j] = Math.min(dp[i-1][j] + 1, dp[i][j-1] + 1, dp[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1))
  }
  return dp[a.length][b.length]
}

function normalizedNames(p) {
  if (!productNormCache.has(p)) productNormCache.set(p, [p.name, ...(p.aliases || [])].map(phonetic))
  return productNormCache.get(p)
}

function findProduct(text, products) {
  const raw = String(text || '').toLowerCase().trim()
  if (!raw || /harga(nya)?\s*(berapa)?|berapa\s+harga/.test(raw)) return null
  const exact = products.find(p => p.name.toLowerCase() === raw || (p.aliases || []).some(a => a.toLowerCase() === raw))
  if (exact) return exact
  const candidates = products.filter(p => raw.includes(p.name.toLowerCase()) || p.name.toLowerCase().includes(raw) || (p.aliases || []).some(a => raw.includes(a.toLowerCase()) || a.toLowerCase().includes(raw)))
  if (candidates.length === 1) return candidates[0]
  let best = null, score = 0
  const words = raw.split(/\s+/).filter(Boolean)
  for (const p of products) {
    for (const n of normalizedNames(p)) {
      const probes = [...words, raw]
      for (const q of probes) {
        const maxLen = Math.max(phonetic(q).length, n.length)
        if (!maxLen) continue
        const sim = 1 - (levenshtein(q, n) / maxLen)
        if (sim > score) { score = sim; best = p }
      }
    }
  }
  return score >= 0.74 ? best : null
}

if (typeof module !== 'undefined') module.exports = { findProduct, phonetic, levenshtein }
