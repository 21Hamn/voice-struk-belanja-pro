// FILE: public/js/app.js
// PURPOSE: UI POS, voice hold/toggle, fallback detektor browser, edit jumlah pesanan, auto-print checkout, dan spectrum.
// INPUTS: event browser, teks manual, API POS, API STT.
// OUTPUTS: perubahan DOM, checkout, print.
// DEPENDENCIES: nominal_parser.js, intent_parser.js, fuzzy.js.
// TEST: buka public/index.html via server.
// JANGAN MODIFIKASI fungsi ini tanpa update test terkait

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister())).catch(() => {})
}

const state = {
  receipt: [],
  undoStack: [],
  products: [],
  payment: 0,
  voiceMode: 'idle',
  voiceInputMode: 'hold',
  noiseGuard: { active: false, requirePrefix: false },
  mediaStream: null,
  mediaRecorder: null,
  audioChunks: [],
  rejected: [],
  lastCommand: null,
  corrections: [],
  raf: null,
  autoStopTimer: null,
  browserRecognition: null,
  browserFinalText: '',
  browserInterimText: '',
  useBrowserFallback: true,
  spectrumRaf: null,
  spectrumAudioContext: null,
  spectrumAnalyser: null,
  spectrumSource: null,
  spectrumData: null
}

const $ = id => document.getElementById(id)
const money = n => 'Rp ' + Number(n || 0).toLocaleString('id-ID')
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))

async function api(path, opts = {}) {
  const r = await fetch(path, opts)
  return r.json()
}

function showStatus(s) {
  if ($('status')) $('status').textContent = s
}

function showVoiceDebug(s) {
  if ($('voice-debug')) $('voice-debug').textContent = s
}

function updateLiveText(raw, corrected = null) {
  const liveRaw = String(raw || '').trim()
  const liveCorrected = corrected == null ? applyCorrections(liveRaw) : String(corrected || '').trim()

  if ($('voice-live-raw')) $('voice-live-raw').textContent = liveRaw || 'menunggu suara...'
  if ($('voice-live-corrected')) $('voice-live-corrected').textContent = liveCorrected || '-'
  if (liveRaw && $('raw-text')) $('raw-text').textContent = liveRaw
  if (liveCorrected && $('corrected-text')) $('corrected-text').textContent = liveCorrected
}

function setVoiceLevelLabel(level) {
  if ($('voice-level-meter')) $('voice-level-meter').value = level

  let label = 'sunyi'
  if (level >= 0.65) label = 'terlalu keras'
  else if (level >= 0.38) label = 'keras'
  else if (level >= 0.08) label = 'normal'

  if ($('voice-level-label')) $('voice-level-label').textContent = label
}

async function startVoiceSpectrum() {
  const canvas = $('voice-spectrum')
  if (!canvas || !state.mediaStream) return

  try {
    if (state.spectrumRaf) cancelAnimationFrame(state.spectrumRaf)
    if (state.spectrumSource) {
      try { state.spectrumSource.disconnect() } catch {}
      state.spectrumSource = null
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (!AudioCtx) return showVoiceDebug('Audio spectrum tidak didukung browser')

    if (!state.spectrumAudioContext || state.spectrumAudioContext.state === 'closed') {
      state.spectrumAudioContext = new AudioCtx()
    }

    if (state.spectrumAudioContext.state === 'suspended') await state.spectrumAudioContext.resume()

    const ctx = state.spectrumAudioContext
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 512
    analyser.smoothingTimeConstant = 0.72

    const source = ctx.createMediaStreamSource(state.mediaStream)
    source.connect(analyser)

    state.spectrumAnalyser = analyser
    state.spectrumSource = source
    state.spectrumData = new Uint8Array(analyser.frequencyBinCount)

    const g = canvas.getContext('2d')
    const w = canvas.width
    const h = canvas.height

    function draw() {
      const data = state.spectrumData
      analyser.getByteFrequencyData(data)
      g.clearRect(0, 0, w, h)

      const barCount = 64
      const step = Math.max(1, Math.floor(data.length / barCount))
      const barWidth = w / barCount

      let sum = 0
      for (let i = 0; i < barCount; i++) {
        const v = data[i * step] || 0
        sum += v
        const barHeight = Math.max(2, (v / 255) * h)
        g.fillRect(i * barWidth, h - barHeight, Math.max(1, barWidth - 2), barHeight)
      }

      setVoiceLevelLabel(Math.min(1, (sum / barCount) / 160))
      state.spectrumRaf = requestAnimationFrame(draw)
    }

    draw()
  } catch (e) {
    showVoiceDebug('Audio spectrum error: ' + e.message)
  }
}

function stopVoiceSpectrum() {
  if (state.spectrumRaf) {
    cancelAnimationFrame(state.spectrumRaf)
    state.spectrumRaf = null
  }

  if (state.spectrumSource) {
    try { state.spectrumSource.disconnect() } catch {}
    state.spectrumSource = null
  }

  setVoiceLevelLabel(0)

  const canvas = $('voice-spectrum')
  if (canvas) {
    const g = canvas.getContext('2d')
    g.clearRect(0, 0, canvas.width, canvas.height)
    g.fillRect(0, canvas.height - 2, canvas.width, 2)
  }
}

function updateVoiceButton() {
  const b = $('ptt')
  if (!b) return

  if (state.voiceInputMode === 'toggle') {
    b.textContent = state.voiceMode === 'recording'
      ? 'Klik untuk Berhenti'
      : state.voiceMode === 'processing'
        ? 'Memproses...'
        : 'Klik untuk Bicara'
  } else {
    b.textContent = state.voiceMode === 'recording'
      ? 'Lepas untuk Berhenti'
      : state.voiceMode === 'processing'
        ? 'Memproses...'
        : 'Tahan untuk Bicara'
  }

  b.classList.toggle('recording', state.voiceMode === 'recording')
  b.classList.toggle('processing', state.voiceMode === 'processing')
}

function setVoiceMode(mode) {
  state.voiceInputMode = mode === 'toggle' ? 'toggle' : 'hold'
  if ($('voice-mode-hold')) $('voice-mode-hold').checked = state.voiceInputMode === 'hold'
  if ($('voice-mode-toggle')) $('voice-mode-toggle').checked = state.voiceInputMode === 'toggle'
  if ($('voice-mode-help')) {
    $('voice-mode-help').textContent = state.voiceInputMode === 'hold'
      ? 'Mode Hold: tekan dan tahan tombol, lepas untuk mengirim suara.'
      : 'Mode Toggle: klik sekali untuk mulai, klik lagi untuk berhenti. Jika lupa berhenti, otomatis stop 7 detik.'
  }
  updateVoiceButton()
}

async function loadProducts() {
  const r = await api('/api/products')
  state.products = r.data || []
  renderInventory()
}

async function ensureProducts() {
  if (!state.products.length) await loadProducts()
}

async function loadCorrections() {
  const r = await api('/api/voice-corrections')
  state.corrections = r.data || []
}

function getTotal() {
  return state.receipt.reduce((a, i) => a + Number(i.price || 0) * Number(i.qty || 0), 0)
}

function renderReceipt() {
  const body = $('receipt-body')
  if (!body) return

  body.innerHTML = state.receipt.map((i, idx) => `
    <tr>
      <td>${esc(i.productName)}</td>
      <td>${esc(i.qty)}</td>
      <td>${esc(i.unit)}</td>
      <td>${money(i.price)}</td>
      <td>${money(Number(i.price) * Number(i.qty))}</td>
      <td><button type="button" onclick="removeItem(${idx})">×</button></td>
    </tr>
  `).join('')

  const total = getTotal()
  if ($('total')) $('total').textContent = money(total)
  if ($('payment')) $('payment').textContent = money(state.payment)
  if ($('change')) $('change').textContent = money(Math.max(0, state.payment - total))

  if ($('receipt-plain')) {
    $('receipt-plain').textContent = [
      'STRUK BELANJA',
      new Date().toLocaleString(),
      '------------------------------',
      ...state.receipt.map(i => `${i.productName} ${i.qty} ${i.unit} x ${i.price} = ${Number(i.price) * Number(i.qty)}`),
      '------------------------------',
      `TOTAL    ${total}`,
      `BAYAR    ${state.payment}`,
      `KEMBALI  ${Math.max(0, state.payment - total)}`
    ].join('\n')
  }
}

function renderInventory() {
  const body = $('inventory-body')
  if (!body) return

  body.innerHTML = state.products.map(p => `
    <tr>
      <td>${esc(p.name)}</td>
      <td>${esc(p.unit)}</td>
      <td>${money(p.price)}</td>
      <td>${money(p.cost_price)}</td>
      <td>${esc(p.stock)}</td>
      <td>${Number(p.stock) <= Number(p.min_stock) ? '<span class="badge danger">rendah</span>' : 'ok'}</td>
    </tr>
  `).join('')
}

function removeItem(idx) {
  const [item] = state.receipt.splice(idx, 1)
  if (item) state.undoStack.push({ action: 'removeLine', item })
  renderReceipt()
}
window.removeItem = removeItem

function findReceiptIndexes(productId, unit = null) {
  return state.receipt
    .map((item, index) => ({ item, index }))
    .filter(x => x.item.productId === productId && (!unit || x.item.unit === unit))
    .map(x => x.index)
}

function setReceiptQty(productId, qty, unit = null) {
  const indexes = findReceiptIndexes(productId, unit)
  if (!indexes.length) return false

  const idx = indexes[indexes.length - 1]
  const oldItem = { ...state.receipt[idx] }

  if (Number(qty) <= 0) {
    const [removed] = state.receipt.splice(idx, 1)
    state.undoStack.push({ action: 'restoreLine', item: removed })
    return true
  }

  state.receipt[idx].qty = Number(qty)
  state.undoStack.push({ action: 'setQty', index: idx, oldItem })
  return true
}

function removeReceiptQty(productId, qty = null, unit = null) {
  const indexes = findReceiptIndexes(productId, unit)
  if (!indexes.length) return false

  if (qty == null) {
    const removed = []
    for (const idx of indexes.slice().reverse()) {
      removed.push(...state.receipt.splice(idx, 1))
    }
    state.undoStack.push({ action: 'restoreMany', items: removed.reverse() })
    return true
  }

  let remaining = Number(qty)
  const changed = []

  for (const idx of indexes.slice().reverse()) {
    if (remaining <= 0) break

    const item = state.receipt[idx]
    const oldItem = { ...item }

    if (Number(item.qty) > remaining) {
      item.qty = Number(item.qty) - remaining
      changed.push({ index: idx, oldItem })
      remaining = 0
    } else {
      remaining -= Number(item.qty)
      const [removed] = state.receipt.splice(idx, 1)
      changed.push({ index: idx, oldItem: removed, removed: true })
    }
  }

  state.undoStack.push({ action: 'bulkQtyChange', changed })
  return true
}

function restoreUndoAction(action) {
  if (!action) return false

  if (action.action === 'removeLine' || action.action === 'restoreLine') {
    state.receipt.push(action.item)
    return true
  }

  if (action.action === 'restoreMany') {
    state.receipt.push(...action.items)
    return true
  }

  if (action.action === 'setQty') {
    state.receipt[action.index] = action.oldItem
    return true
  }

  if (action.action === 'bulkQtyChange') {
    for (const c of action.changed) {
      const existingIdx = state.receipt.findIndex(i => i.productId === c.oldItem.productId && i.unit === c.oldItem.unit)
      if (existingIdx >= 0) state.receipt[existingIdx] = c.oldItem
      else state.receipt.push(c.oldItem)
    }
    return true
  }

  return false
}

function applyCorrections(text) {
  let s = String(text || '').toLowerCase().trim()
  ;(state.corrections || []).forEach(c => {
    if (!c || !c.wrong) return
    if (c.mode === 'exact') {
      if (s === c.wrong) s = c.correct
    } else {
      s = s.split(c.wrong).join(c.correct)
    }
  })
  return s.replace(/\s+/g, ' ').trim()
}

function rejectNoise(t, why) {
  state.rejected.unshift(`${new Date().toLocaleTimeString()} — ${why}: ${t}`)
  state.rejected = state.rejected.slice(0, 10)
  if ($('noise-log')) $('noise-log').innerHTML = state.rejected.map(x => `<li>${esc(x)}</li>`).join('')
}

function noiseAllowed(text) {
  let t = String(text || '').trim().toLowerCase()
  if (!state.noiseGuard.active) return t

  if (state.noiseGuard.requirePrefix) {
    if (!t.startsWith('kasir ')) {
      rejectNoise(t, 'prefix tidak ada')
      return null
    }
    t = t.replace(/^kasir\s+/, '')
  }

  if (/harga(nya)?\s*(berapa)?|berapa\s+harga/.test(t)) {
    rejectNoise(t, 'pertanyaan harga')
    return null
  }
  if (/^(yang|itu|ini)\s+(aja|saja|deh)$/.test(t)) {
    rejectNoise(t, 'percakapan pelanggan')
    return null
  }
  if (/^(mas|mbak|pak|bu|bang|kak)\s*[,.]?$/.test(t)) {
    rejectNoise(t, 'sapaan')
    return null
  }
  if (t.length < 4) {
    rejectNoise(t, 'terlalu pendek')
    return null
  }

  return t
}

async function executeIntent(intent) {
  if ($('intent-debug')) $('intent-debug').textContent = JSON.stringify(intent, null, 2)

  if (!intent || intent.type === 'UNKNOWN') {
    showStatus('Perintah tidak dikenali')
    return
  }

  if (intent.type === 'ADD_ITEM') {
    const p = state.products.find(x => x.id === intent.productId)
    if (!p) return showStatus('Produk tidak ditemukan')

    const qty = Number(intent.qty || 1)
    const unit = intent.unit || p.unit
    const existing = state.receipt.find(i =>
      i.productId === p.id &&
      i.unit === unit &&
      Number(i.price) === Number(p.price)
    )

    if (existing) existing.qty = Number(existing.qty) + qty
    else state.receipt.push({
      productId: p.id,
      productName: p.name,
      qty,
      unit,
      price: Number(p.price),
      cost_price: Number(p.cost_price || 0)
    })

    showStatus(`Masuk struk: ${p.name} ${qty} ${unit}`)
  }

  if (intent.type === 'UPDATE_QTY') {
    const ok = setReceiptQty(intent.productId, intent.qty, intent.unit)
    showStatus(ok
      ? `Jumlah ${intent.productName || intent.productId} diubah menjadi ${intent.qty}`
      : `${intent.productName || intent.productId} belum ada di struk`
    )
  }

  if (intent.type === 'REMOVE_ITEM') {
    const ok = removeReceiptQty(intent.productId, intent.qty, intent.unit)
    showStatus(ok
      ? (intent.qty == null
          ? `${intent.productName || intent.productId} dihapus dari struk`
          : `${intent.productName || intent.productId} dikurangi ${intent.qty}`)
      : `${intent.productName || intent.productId} belum ada di struk`
    )
  }

  if (intent.type === 'PAYMENT') {
    state.payment = Number(intent.amount || 0)
    showStatus(`Pembayaran: ${money(state.payment)}`)
  }

  if (intent.type === 'RESET') {
    state.receipt = []
    state.payment = 0
    showStatus('Struk dikosongkan')
  }

  if (intent.type === 'UNDO') {
    const action = state.undoStack.pop()
    if (restoreUndoAction(action)) showStatus('Undo berhasil')
    else showStatus('Tidak ada yang bisa di-undo')
  }

  if (intent.type === 'DISCOUNT') {
    if (!state.receipt.length) return showStatus('Struk masih kosong')
    const item = state.receipt[state.receipt.length - 1]
    const oldItem = { ...item }
    const cut = intent.discountType === 'pct'
      ? Number(item.price) * Number(intent.value || 0) / 100
      : Number(intent.value || 0)
    item.price = Math.max(0, Number(item.price) - cut)
    state.undoStack.push({ action: 'setQty', index: state.receipt.length - 1, oldItem })
    showStatus(`Diskon diterapkan: ${money(cut)}`)
  }

  if (intent.type === 'UPDATE_PRICE') {
    const p = state.products.find(x => x.id === intent.productId)
    if (!p || !intent.newPrice) return showStatus('Harga baru tidak terbaca')

    await api('/api/products/update-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: p.name,
        [intent.priceType === 'modal' ? 'cost_price' : 'price']: intent.newPrice
      })
    })

    await loadProducts()
    showStatus(`Harga ${p.name} diperbarui`)
  }

  if (intent.type === 'ADD_CORRECTION') {
    await saveCorrection(intent.wrong, intent.correct, 'phrase')
    showStatus('Koreksi disimpan')
  }

  if (intent.type === 'PRINT') {
    await printAndCheckout({ autoExactPayment: false })
  }

  if (intent.type === 'END_ORDER') {
    await printAndCheckout({ autoExactPayment: true })
  }

  renderReceipt()
}

async function processCommandText(text, source = 'manual') {
  const raw = String(text || '').trim()
  if (!raw) return showStatus('Teks kosong')

  await ensureProducts()

  const corrected = applyCorrections(raw)
  updateLiveText(raw, corrected)

  const allowed = noiseAllowed(corrected)
  if (!allowed) return

  if (source !== 'manual' && allowed === state.lastCommand?.text && Date.now() - state.lastCommand?.time < 1800) {
    return showStatus('Duplikat perintah di-skip')
  }

  state.lastCommand = { text: allowed, time: Date.now() }

  const intent = parseIntent(allowed, state.products)
  await executeIntent(intent)
}

function blobToBase64(blob) {
  return new Promise(resolve => {
    const fr = new FileReader()
    fr.onload = () => resolve(fr.result)
    fr.readAsDataURL(blob)
  })
}

async function callSTT(base64, hints) {
  try {
    const resp = await fetch('http://127.0.0.1:8765/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio_base64: base64, hints, language: 'id' })
    })
    return resp.json()
  } catch {
    return { ok: false, code: 'STT_OFFLINE' }
  }
}

function setupBrowserRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition
  if (!SR || !state.useBrowserFallback) {
    showVoiceDebug('Browser speech detector: tidak tersedia')
    return null
  }

  const rec = new SR()
  rec.lang = 'id-ID'
  rec.continuous = true
  rec.interimResults = true
  rec.maxAlternatives = 1

  state.browserFinalText = ''
  state.browserInterimText = ''

  rec.onresult = e => {
    let finalText = ''
    let interimText = ''

    for (let i = e.resultIndex; i < e.results.length; i++) {
      const txt = e.results[i][0].transcript
      if (e.results[i].isFinal) finalText += ' ' + txt
      else interimText += ' ' + txt
    }

    if (finalText.trim()) state.browserFinalText += ' ' + finalText.trim()
    state.browserInterimText = interimText.trim()

    const live = (state.browserFinalText + ' ' + state.browserInterimText).trim()
    if (live) updateLiveText(live)
    if (live) showVoiceDebug('Browser mendengar: ' + live)
  }

  rec.onerror = e => showVoiceDebug('Browser speech detector error: ' + (e.error || 'unknown'))
  rec.onend = () => {}

  return rec
}

function startBrowserRecognition() {
  if (!state.useBrowserFallback) return

  try {
    state.browserRecognition = setupBrowserRecognition()
    if (state.browserRecognition) {
      state.browserRecognition.start()
      showVoiceDebug('Browser speech detector aktif')
    }
  } catch (e) {
    showVoiceDebug('Browser speech detector gagal start: ' + e.message)
  }
}

function stopBrowserRecognition() {
  try {
    if (state.browserRecognition) state.browserRecognition.stop()
  } catch {}
}

async function handleSTTResult(result) {
  const browserText = String(state.browserFinalText || state.browserInterimText || '').trim()

  if (result && result.ok && result.text) {
    showVoiceDebug('Memakai hasil STT lokal')
    await processCommandText(result.text, 'voice-stt')
    return
  }

  if (browserText) {
    showVoiceDebug('Memakai fallback detektor browser')
    await processCommandText(browserText, 'voice-browser')
    return
  }

  if (result?.code === 'MODEL_LOADING') return showStatus('Model Whisper masih loading...')
  if (result?.code === 'STT_OFFLINE') return showStatus('STT server offline dan detektor browser kosong')
  if (result?.code === 'EMPTY') return showStatus('Tidak ada suara terdeteksi')
  return showStatus(result?.detail || 'STT gagal')
}

async function startPTT() {
  if (state.voiceMode !== 'idle') return

  await ensureProducts()

  if (!state.mediaStream) {
    state.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true })
  }

  await startVoiceSpectrum()

  state.browserFinalText = ''
  state.browserInterimText = ''
  startBrowserRecognition()

  const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : MediaRecorder.isTypeSupported('audio/webm')
      ? 'audio/webm'
      : ''

  state.mediaRecorder = mime
    ? new MediaRecorder(state.mediaStream, { mimeType: mime })
    : new MediaRecorder(state.mediaStream)

  state.audioChunks = []
  state.mediaRecorder.ondataavailable = e => {
    if (e.data && e.data.size) state.audioChunks.push(e.data)
  }

  state.mediaRecorder.start(500)
  state.voiceMode = 'recording'

  showStatus(state.voiceInputMode === 'toggle'
    ? 'merekam — klik lagi untuk berhenti'
    : 'merekam — lepas tombol untuk berhenti'
  )

  updateVoiceButton()

  clearTimeout(state.autoStopTimer)
  state.autoStopTimer = setTimeout(() => {
    if (state.voiceMode === 'recording') {
      showStatus('auto-stop rekaman')
      stopPTT()
    }
  }, state.voiceInputMode === 'toggle' ? 7000 : 30000)
}

function stopPTT() {
  if (state.voiceMode !== 'recording') return

  clearTimeout(state.autoStopTimer)
  stopBrowserRecognition()

  const rec = state.mediaRecorder
  if (!rec) {
    state.voiceMode = 'idle'
    updateVoiceButton()
    return
  }

  rec.onstop = async () => {
    state.voiceMode = 'processing'
    showStatus('memproses')
    updateVoiceButton()

    const blob = new Blob(state.audioChunks, { type: rec.mimeType || 'audio/webm' })
    const base64 = await blobToBase64(blob)
    const hints = state.products.map(p => [p.name, ...(p.aliases || [])]).flat()

    const sttResult = state.audioChunks.length
      ? await callSTT(base64, hints)
      : { ok: false, code: 'EMPTY' }

    await handleSTTResult(sttResult)

    stopVoiceSpectrum()

    state.voiceMode = 'idle'
    updateVoiceButton()
  }

  if (rec.state !== 'inactive') rec.stop()
}

async function togglePTT() {
  if (state.voiceMode === 'idle') return startPTT()
  if (state.voiceMode === 'recording') return stopPTT()
}

function onVoiceButtonDown(e) {
  e.preventDefault()
  if (state.voiceInputMode === 'toggle') {
    togglePTT().catch(err => showStatus(err.message))
    return
  }
  startPTT().catch(err => showStatus(err.message))
}

function onVoiceButtonUp(e) {
  e.preventDefault()
  if (state.voiceInputMode !== 'hold') return
  stopPTT()
}

async function printAndCheckout(options = {}) {
  if (!state.receipt.length) return showStatus('Struk masih kosong')

  const total = getTotal()

  if (options.autoExactPayment && Number(state.payment || 0) < total) {
    state.payment = total
    renderReceipt()
    showStatus('Pembayaran otomatis dibuat pas untuk mengakhiri pesanan')
  }

  if (!options.autoExactPayment && Number(state.payment || 0) < total) {
    return showStatus('Pembayaran belum cukup. Ucapkan: dibayar lima puluh ribu, atau gunakan: akhiri pesanan')
  }

  window.print()

  const items = state.receipt.map(i => ({
    productId: i.productId,
    qty: Number(i.qty),
    unit: i.unit
  }))

  const r = await api('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items, payment: Number(state.payment || 0) })
  })

  if (r.ok) {
    state.receipt = []
    state.payment = 0
    await loadProducts()
    renderReceipt()
    showStatus('Pesanan selesai, struk tercetak dan tersimpan')
  } else {
    showStatus(r.error || 'Checkout gagal')
  }
}

async function saveCorrection(wrong, correct, mode) {
  await api('/api/voice-corrections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wrong, correct, mode })
  })
  await loadCorrections()
}

async function openMicPreview() {
  if (!state.mediaStream) state.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true })

  const ctx = new AudioContext()
  const analyser = ctx.createAnalyser()
  const src = ctx.createMediaStreamSource(state.mediaStream)
  src.connect(analyser)
  analyser.fftSize = 512

  const data = new Uint8Array(analyser.fftSize)
  const canvas = $('waveform')
  if (!canvas) return

  const g = canvas.getContext('2d')
  if (state.raf) cancelAnimationFrame(state.raf)

  function draw() {
    analyser.getByteTimeDomainData(data)
    const rms = Math.sqrt([...data].reduce((a, v) => a + (v - 128) ** 2, 0) / data.length) / 128

    if ($('vu-meter')) $('vu-meter').value = rms
    if ($('vu-label')) $('vu-label').textContent = rms < .05 ? 'sunyi' : rms < .25 ? 'normal' : rms < .55 ? 'keras' : 'terlalu keras'

    g.clearRect(0, 0, canvas.width, canvas.height)
    g.beginPath()
    data.forEach((v, i) => {
      const x = i / data.length * canvas.width
      const y = v / 255 * canvas.height
      i ? g.lineTo(x, y) : g.moveTo(x, y)
    })
    g.stroke()
    state.raf = requestAnimationFrame(draw)
  }

  draw()
}

function bindVoiceButton() {
  const ptt = $('ptt')
  if (!ptt) return

  ptt.onpointerdown = onVoiceButtonDown
  ptt.onpointerup = onVoiceButtonUp
  ptt.onpointercancel = onVoiceButtonUp
  ptt.onpointerleave = e => {
    if (state.voiceInputMode === 'hold') onVoiceButtonUp(e)
  }
  ptt.oncontextmenu = e => e.preventDefault()
}

function bind() {
  bindVoiceButton()

  if ($('voice-mode-hold')) {
    $('voice-mode-hold').onchange = e => {
      if (e.target.checked) setVoiceMode('hold')
    }
  }

  if ($('voice-mode-toggle')) {
    $('voice-mode-toggle').onchange = e => {
      if (e.target.checked) setVoiceMode('toggle')
    }
  }

  if ($('browser-fallback')) {
    state.useBrowserFallback = $('browser-fallback').checked
    $('browser-fallback').onchange = e => {
      state.useBrowserFallback = e.target.checked
    }
  }

  if ($('manual-command-form')) {
    $('manual-command-form').onsubmit = async e => {
      e.preventDefault()
      const input = $('manual-command')
      await processCommandText(input.value, 'manual')
      input.select()
    }
  }

  if ($('reset')) $('reset').onclick = () => executeIntent({ type: 'RESET' })
  if ($('print')) $('print').onclick = () => executeIntent({ type: 'PRINT' })
  if ($('open-mic')) $('open-mic').onclick = openMicPreview
  if ($('noise-active')) $('noise-active').onchange = e => state.noiseGuard.active = e.target.checked
  if ($('noise-prefix')) $('noise-prefix').onchange = e => state.noiseGuard.requirePrefix = e.target.checked

  if ($('correction-form')) {
    $('correction-form').onsubmit = e => {
      e.preventDefault()
      saveCorrection($('wrong').value, $('correct').value, $('mode').value)
    }
  }

  if ($('product-form')) {
    $('product-form').onsubmit = async e => {
      e.preventDefault()
      const data = Object.fromEntries(new FormData(e.target))
      data.price = Number(data.price)
      data.cost_price = Number(data.cost_price)
      data.stock = Number(data.stock || 0)
      data.min_stock = Number(data.min_stock || 0)
      data.aliases = String(data.aliases || '').split('|').map(x => x.trim()).filter(Boolean)

      await api('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      })

      await loadProducts()
      e.target.reset()
    }
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'F2') {
      e.preventDefault()
      if (state.voiceInputMode === 'toggle') togglePTT().catch(err => showStatus(err.message))
      else startPTT().catch(err => showStatus(err.message))
    }

    if (e.key === 'F3') {
      e.preventDefault()
      stopPTT()
    }

    if (e.key === 'F4' && $('print')) {
      e.preventDefault()
      $('print').click()
    }

    if (e.key === 'F5' && $('reset')) {
      e.preventDefault()
      $('reset').click()
    }

    if (e.ctrlKey && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      executeIntent({ type: 'UNDO' })
    }
  })
}

bind()
setVoiceMode('hold')
loadProducts().then(renderReceipt)
loadCorrections()
