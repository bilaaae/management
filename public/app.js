const state = {
  products: [],
  cart: [],
  wallets: [],
  activeCategory: 'all',
  scannerTargetInput: null,
  availableCameras: [],
  currentCameraIndex: 0,
  html5QrCode: null,
  isScanning: false,
  salesHistory: [],
  selectedHistoryDate: 'all',
  selectedHistoryType: 'all',
  registeredCustomers: []
};

// ========================================================
// FORMATTERS & AUDIO FEEDBACK
// ========================================================
function formatRupiah(num) {
  return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
}

function formatDateTime(dateStr) {
  if (!dateStr) return { time: '-', date: '-' };
  const raw = String(dateStr).trim();
  const iso = raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z';
  const d = new Date(iso);
  if (isNaN(d.getTime())) {
    const parts = raw.split(' ');
    return { time: parts[1] ? parts[1].slice(0, 5) : '-', date: parts[0] || '-' };
  }
  return {
    time: d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    date: d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
  };
}

function playScanBeep() {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1800, audioCtx.currentTime);
    gain.gain.setValueAtTime(0.25, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.12);
  } catch (e) {}
}

function showToast(message, type = 'success') {
  const toast = document.getElementById('toast');
  const icon = type === 'success' ? '✅' : '⚠️';
  toast.innerHTML = `<span style="font-size:16px;">${icon}</span> <span>${message}</span>`;
  toast.className = `toast-notice toast-${type} show`;
  setTimeout(() => {
    toast.className = 'toast-notice';
  }, 3200);
}

// ========================================================
// NAVIGATION (DESKTOP DOCK & MOBILE BOTTOM BAR)
// ========================================================
function initTabs() {
  const allTabButtons = document.querySelectorAll('.dock-btn, .mobile-nav-item');
  allTabButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const tabId = btn.getAttribute('data-tab');
      switchTab(tabId);
    });
  });
}

function switchTab(tabId) {
  document.querySelectorAll('.dock-btn, .mobile-nav-item').forEach(b => {
    if (b.getAttribute('data-tab') === tabId) {
      b.classList.add('active');
    } else {
      b.classList.remove('active');
    }
  });

  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  const targetPane = document.getElementById(tabId);
  if (targetPane) {
    targetPane.classList.add('active');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  if (tabId === 'tab-riwayat') loadSalesHistory();
  if (tabId === 'tab-brilink') loadBRILinkData();
  if (tabId === 'tab-stok') loadProductsTable();
  if (tabId === 'tab-kulakan') loadKulakanTable();
  if (tabId === 'tab-kasbon') {
    loadKasbonTable();
    loadRegisteredCustomers();
  }
  if (tabId === 'tab-laporan') loadReports();
}

// ========================================================
// DASHBOARD & SUMMARY
// ========================================================
async function refreshDashboardSummary() {
  try {
    const res = await fetch('/api/dashboard?period=today');
    const data = await res.json();
    
    // Quick Ticker Bar
    document.getElementById('top-cash-warung').innerText = formatRupiah(data.warung.cash_omzet);
    document.getElementById('top-saldo-bri').innerText = formatRupiah(data.brilink.rekening_bri);
    document.getElementById('top-kas-brilink').innerText = formatRupiah(data.brilink.kas_tunai);

    // BRILink FinTech Cards
    document.getElementById('brilink-card-rekening').innerText = formatRupiah(data.brilink.rekening_bri);
    document.getElementById('brilink-card-kas').innerText = formatRupiah(data.brilink.kas_tunai);
    document.getElementById('brilink-card-total-aset').innerText = formatRupiah(data.brilink.total_aset);
    document.getElementById('brilink-card-net-fee').innerText = formatRupiah(data.brilink.total_net_fee);
  } catch (err) {
    console.error('Failed to load dashboard summary', err);
  }
}

// ========================================================
// POS (KASIR) PRODUCT CATALOG (TANPA EMOJI PADA BARANG)
// ========================================================
async function loadProducts() {
  try {
    const res = await fetch('/api/products');
    state.products = await res.json();
    renderPosProducts();
    populateKulakanProductSelect();
  } catch (err) {
    console.error('Failed to load products', err);
  }
}

function renderPosProducts() {
  const container = document.getElementById('pos-product-list');
  const search = document.getElementById('pos-search').value.toLowerCase().trim();
  
  let filtered = state.products.filter(p => {
    const matchCat = state.activeCategory === 'all' || p.category.toLowerCase() === state.activeCategory.toLowerCase();
    const matchSearch = !search || 
      p.name.toLowerCase().includes(search) || 
      (p.barcode && p.barcode.toLowerCase().includes(search)) ||
      (p.wholesale_barcode && p.wholesale_barcode.toLowerCase().includes(search));
    return matchCat && matchSearch;
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-box" style="grid-column: 1 / -1;">
        <span class="empty-emoji">🔍</span>
        <p>Produk tidak ditemukan</p>
        <small>Coba gunakan kata kunci lain atau scan barcode barang</small>
      </div>
    `;
    return;
  }

  // Setiap barang TIDAK ADA emojinya di nama (bersih & profesional)
  container.innerHTML = filtered.map(p => {
    const hasWholesale = p.wholesale_qty > 0 && p.wholesale_price > 0;
    const hasCold = isDrinkOrFridgeProduct(p);
    const effectiveColdPrice = getEffectiveColdPrice(p);
    
    // Perhitungan tampilan stok (total unit eceran + breakdown renceng/dus)
    let stockBadgeText = '';
    if (p.stock <= 0) {
      stockBadgeText = 'Habis';
    } else if (hasWholesale) {
      const bundles = Math.floor(p.stock / p.wholesale_qty);
      const remainder = p.stock % p.wholesale_qty;
      if (bundles > 0 && remainder > 0) {
        stockBadgeText = `${p.stock} ${p.unit} (${bundles} ${p.wholesale_unit} + ${remainder} ecer)`;
      } else if (bundles > 0) {
        stockBadgeText = `${p.stock} ${p.unit} (${bundles} ${p.wholesale_unit})`;
      } else {
        stockBadgeText = `${p.stock} ${p.unit}`;
      }
    } else {
      stockBadgeText = p.stock <= 5 ? `Sisa ${p.stock} ${p.unit}` : `Stok: ${p.stock} ${p.unit}`;
    }

    // KASUS 1: Minuman dengan Varian Dingin (Kulkas)
    if (hasCold) {
      return `
        <div class="prod-card prod-card-multi" onclick="openColdChoiceModal(${p.id})" style="cursor: pointer;" title="Klik untuk pilih Biasa atau Dingin">
          <div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
              <span class="prod-tag">${p.category}</span>
              <span class="badge-pill badge-sapphire" style="font-size:10px; padding:2px 7px;">❄️ Ada Dingin</span>
            </div>
            <div class="prod-name">${p.name}</div>
          </div>
          
          <div class="prod-multi-prices">
            <div class="price-row-retail">
              <span class="price-label">Biasa:</span>
              <span class="prod-price">${formatRupiah(p.sell_price)}</span>
              <span class="price-unit">/${p.unit}</span>
            </div>
            <div class="price-row-cold">
              <span class="price-label">Dingin:</span>
              <span class="prod-price-cold">${formatRupiah(effectiveColdPrice)}</span>
              <span class="price-unit">/${p.unit}</span>
            </div>
            ${hasWholesale ? `
              <div class="price-row-wholesale">
                <span class="price-label">${p.wholesale_unit || 'Grosir'}:</span>
                <span class="prod-price-wholesale">${formatRupiah(p.wholesale_price)}</span>
                <span class="price-unit">(${p.wholesale_qty} ${p.unit})</span>
              </div>
            ` : ''}
          </div>

          <div class="prod-bottom">
            <span class="prod-stock-badge ${p.stock <= (p.wholesale_qty || 5) ? 'low' : ''}">
              ${stockBadgeText}
            </span>
          </div>

          <div class="prod-actions-split" style="grid-template-columns: ${hasWholesale ? '1fr 1fr 1fr' : '1fr 1fr'};">
            <button type="button" class="btn-card-unit" onclick="event.stopPropagation(); addToCart(${p.id}, 'retail', false)" title="Beli Biasa (Rak)">
              + Biasa
            </button>
            <button type="button" class="btn-card-unit btn-card-cold" onclick="event.stopPropagation(); addToCart(${p.id}, 'retail', true)" title="Beli Dingin (Kulkas)">
              + ❄️ Dingin
            </button>
            ${hasWholesale ? `
              <button type="button" class="btn-card-unit btn-card-wholesale" onclick="event.stopPropagation(); addToCart(${p.id}, 'wholesale', false)" title="Beli 1 ${p.wholesale_unit}">
                + 1 ${p.wholesale_unit}
              </button>
            ` : ''}
          </div>
        </div>
      `;
    }

    // KASUS 2: Barang Renceng / Dus (Multi-Satuan tanpa dingin)
    if (hasWholesale) {
      return `
        <div class="prod-card prod-card-multi">
          <div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
              <span class="prod-tag">${p.category}</span>
              <span class="badge-pill badge-sapphire" style="font-size:10px; padding:2px 7px;">Multi-Satuan</span>
            </div>
            <div class="prod-name">${p.name}</div>
          </div>
          
          <div class="prod-multi-prices">
            <div class="price-row-retail">
              <span class="price-label">Ecer:</span>
              <span class="prod-price">${formatRupiah(p.sell_price)}</span>
              <span class="price-unit">/${p.unit}</span>
            </div>
            <div class="price-row-wholesale">
              <span class="price-label">${p.wholesale_unit || 'Grosir'}:</span>
              <span class="prod-price-wholesale">${formatRupiah(p.wholesale_price)}</span>
              <span class="price-unit">(${p.wholesale_qty} ${p.unit})</span>
            </div>
          </div>

          <div class="prod-bottom">
            <span class="prod-stock-badge ${p.stock <= (p.wholesale_qty || 5) ? 'low' : ''}">
              ${stockBadgeText}
            </span>
          </div>

          <div class="prod-actions-split">
            <button type="button" class="btn-card-unit" onclick="addToCart(${p.id}, 'retail', false)" title="Beli 1 ${p.unit}">
              + 1 ${p.unit}
            </button>
            <button type="button" class="btn-card-unit btn-card-wholesale" onclick="addToCart(${p.id}, 'wholesale', false)" title="Beli 1 ${p.wholesale_unit || 'Renceng'}">
              + 1 ${p.wholesale_unit || 'Renceng'}
            </button>
          </div>
        </div>
      `;
    }

    // KASUS 3: Barang Reguler Biasa
    return `
      <div class="prod-card" onclick="addToCart(${p.id}, 'retail', false)">
        <div>
          <span class="prod-tag">${p.category}</span>
          <div class="prod-name">${p.name}</div>
        </div>
        <div class="prod-bottom">
          <span class="prod-price">${formatRupiah(p.sell_price)}</span>
          <span class="prod-stock-badge ${p.stock <= 5 ? 'low' : ''}">
            ${stockBadgeText}
          </span>
        </div>
      </div>
    `;
  }).join('');
}

// ========================================================
// REFRIGERATED / COLD DRINKS UTILS & HELPERS
// ========================================================
function isDrinkOrFridgeProduct(p) {
  if (!p) return false;
  if (p.cold_price && Number(p.cold_price) > 0) return true;
  if (p.category && p.category.toLowerCase() === 'minuman') return true;
  const n = (p.name || '').toLowerCase();
  const kw = [
    'teh', 'kopi', 'jus', 'juice', 'susu', 'aqua', 'air mineral', 'le minerale', 'cleo',
    'floridina', 'pucuk', 'cincau', 'larutan', 'pocari', 'bear brand', 'good day',
    'torabika', 'fanta', 'coca', 'sprite', 'you c1000', 'mizone', 'ichitan', 'ale-ale',
    'okky', 'marimas', 'nutrisari', 'soda', 'marjan', 'kratingdaeng', 'red bull',
    'chocolatos drink', 'nestle', 'milo', 'yakult', 'ultramilk', 'indomilk'
  ];
  return kw.some(k => n.includes(k));
}

function getEffectiveColdPrice(p) {
  if (!p) return 0;
  if (p.cold_price && Number(p.cold_price) > 0) return Number(p.cold_price);
  return Number(p.sell_price || 0) + 500;
}

async function saveProductColdPrice(productId, coldPrice) {
  try {
    const p = state.products.find(item => item.id === productId);
    if (!p) return;
    p.cold_price = coldPrice;
    if (p.category === 'Sembako') p.category = 'Minuman';

    // Kirim update ke server (bekerja langsung tanpa perlu restart terminal)
    await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: p.id,
        barcode: p.barcode,
        name: p.name,
        category: p.category,
        cost_price: p.cost_price,
        sell_price: p.sell_price,
        cold_price: coldPrice,
        stock: p.stock,
        unit: p.unit,
        wholesale_unit: p.wholesale_unit,
        wholesale_qty: p.wholesale_qty,
        wholesale_price: p.wholesale_price,
        wholesale_barcode: p.wholesale_barcode
      })
    });
  } catch (err) {
    console.error('Failed to auto-save cold price', err);
  }
}

function addToCart(productId, unitType = 'retail', isCold = false) {
  const product = state.products.find(p => p.id === productId);
  if (!product) return;

  const isWholesale = unitType === 'wholesale' && product.wholesale_qty > 0;
  const isFridge = isDrinkOrFridgeProduct(product);
  const effectiveCold = getEffectiveColdPrice(product);

  if (isCold && !product.cold_price) {
    product.cold_price = effectiveCold;
    saveProductColdPrice(product.id, effectiveCold);
  }

  const coldActive = !isWholesale && isCold;
  const conversionQty = isWholesale ? product.wholesale_qty : 1;
  const unitName = isWholesale ? (product.wholesale_unit || 'renceng') : (product.unit || 'pcs');
  
  let sellPrice;
  if (isWholesale) {
    sellPrice = product.wholesale_price;
  } else if (coldActive) {
    sellPrice = product.cold_price || effectiveCold;
  } else {
    sellPrice = product.sell_price;
  }

  const costPrice = isWholesale ? (product.cost_price * product.wholesale_qty) : product.cost_price;
  const cartKey = `${product.id}_${isWholesale ? 'wholesale' : 'retail'}_${coldActive ? 'cold' : 'reg'}`;

  // Hitung total pemakaian stok (dalam satuan eceran) yang sedang ada di keranjang untuk produk ini
  const currentTotalDeduct = state.cart
    .filter(item => item.id === productId)
    .reduce((sum, item) => sum + (item.qty * item.conversion_qty), 0);

  if (currentTotalDeduct + conversionQty > product.stock) {
    showToast(`Stok ${product.name} tidak cukup! Sisa stok hanya ${product.stock} ${product.unit}`, 'error');
    return;
  }

  const existing = state.cart.find(item => item.cartKey === cartKey);
  if (existing) {
    existing.qty += 1;
  } else {
    state.cart.push({
      cartKey,
      id: product.id,
      name: product.name,
      unit_type: isWholesale ? 'wholesale' : 'retail',
      unit_name: unitName,
      is_cold: coldActive,
      is_drink: isFridge,
      conversion_qty: conversionQty,
      cost_price: costPrice,
      sell_price: sellPrice,
      reg_price: product.sell_price,
      qty: 1,
      stock: product.stock,
      product_unit: product.unit,
      has_wholesale: product.wholesale_qty > 0,
      wholesale_unit: product.wholesale_unit,
      wholesale_qty: product.wholesale_qty,
      wholesale_price: product.wholesale_price,
      has_cold: isFridge || Boolean(product.cold_price && product.cold_price > 0),
      cold_price: product.cold_price || effectiveCold
    });
  }

  playScanBeep();
  renderCart();
}

function updateCartQty(cartKey, delta) {
  const item = state.cart.find(i => i.cartKey === cartKey);
  if (!item) return;

  const product = state.products.find(p => p.id === item.id);
  if (delta > 0 && product) {
    const currentTotalDeduct = state.cart
      .filter(i => i.id === item.id)
      .reduce((sum, i) => sum + (i.qty * i.conversion_qty), 0);
    if (currentTotalDeduct + item.conversion_qty > product.stock) {
      showToast(`Mencapai batas stok ${product.name} (${product.stock} ${product.unit})`, 'error');
      return;
    }
    item.qty += 1;
  } else if (delta < 0) {
    item.qty += delta;
    if (item.qty <= 0) {
      state.cart = state.cart.filter(i => i.cartKey !== cartKey);
    }
  }

  renderCart();
}

// Ubah antara varian dingin ❄️ dan biasa secara langsung 1-klik
window.setCartItemColdMode = function(cartKey, targetCold) {
  const item = state.cart.find(i => i.cartKey === cartKey);
  if (!item) return;

  const product = state.products.find(p => p.id === item.id);
  if (!product) return;

  const effectiveCold = getEffectiveColdPrice(product);
  if (targetCold && (!product.cold_price || product.cold_price <= 0)) {
    product.cold_price = effectiveCold;
    saveProductColdPrice(product.id, effectiveCold);
  }

  const targetCartKey = `${product.id}_retail_${targetCold ? 'cold' : 'reg'}`;
  if (item.cartKey === targetCartKey) return;

  const existingTarget = state.cart.find(i => i.cartKey === targetCartKey);
  if (existingTarget) {
    existingTarget.qty += item.qty;
    state.cart = state.cart.filter(i => i.cartKey !== cartKey);
  } else {
    item.is_cold = targetCold;
    item.cartKey = targetCartKey;
    item.sell_price = targetCold ? (product.cold_price || effectiveCold) : product.sell_price;
    item.reg_price = product.sell_price;
    item.cold_price = product.cold_price || effectiveCold;
    item.has_cold = true;
  }

  showToast(`✓ Diubah ke varian ${targetCold ? 'Dingin (Kulkas) ❄️' : 'Biasa'}`);
  renderCart();
};

window.quickEnableColdForItem = function(cartKey) {
  window.setCartItemColdMode(cartKey, true);
};

// Ubah antara varian dingin ❄️ dan biasa (toggle)
function toggleCartItemCold(cartKey) {
  const item = state.cart.find(i => i.cartKey === cartKey);
  if (!item) return;
  window.setCartItemColdMode(cartKey, !item.is_cold);
}

// Ubah antara eceran dan renceng/dus
function toggleCartItemWholesale(cartKey) {
  const item = state.cart.find(i => i.cartKey === cartKey);
  if (!item) return;

  const product = state.products.find(p => p.id === item.id);
  if (!product || !product.wholesale_qty || product.wholesale_qty <= 0) return;

  const targetType = item.unit_type === 'wholesale' ? 'retail' : 'wholesale';
  const targetConversion = targetType === 'wholesale' ? product.wholesale_qty : 1;
  const targetCartKey = `${product.id}_${targetType}_reg`;

  // Cek apakah stok cukup jika diubah
  const otherItemsDeduct = state.cart
    .filter(i => i.id === product.id && i.cartKey !== cartKey)
    .reduce((sum, i) => sum + (i.qty * i.conversion_qty), 0);

  const neededTotal = otherItemsDeduct + (item.qty * targetConversion);
  if (neededTotal > product.stock) {
    showToast(`Stok ${product.name} tidak cukup untuk diubah ke ${targetType === 'wholesale' ? product.wholesale_unit : product.unit}!`, 'error');
    return;
  }

  // Jika item dengan targetCartKey sudah ada di keranjang, gabungkan
  const existingTarget = state.cart.find(i => i.cartKey === targetCartKey);
  if (existingTarget) {
    existingTarget.qty += item.qty;
    state.cart = state.cart.filter(i => i.cartKey !== cartKey);
  } else {
    item.unit_type = targetType;
    item.is_cold = false;
    item.cartKey = targetCartKey;
    item.unit_name = targetType === 'wholesale' ? (product.wholesale_unit || 'renceng') : (product.unit || 'pcs');
    item.conversion_qty = targetConversion;
    item.sell_price = targetType === 'wholesale' ? product.wholesale_price : product.sell_price;
    item.cost_price = targetType === 'wholesale' ? (product.cost_price * product.wholesale_qty) : product.cost_price;
  }

  showToast(`✓ Diubah ke satuan ${targetType === 'wholesale' ? (product.wholesale_unit || 'Renceng') : (product.unit || 'Ecer')}`);
  renderCart();
}

// Ubah jumlah item di keranjang dengan mengetik langsung
function setCartItemQty(cartKey, newQty) {
  const item = state.cart.find(i => i.cartKey === cartKey);
  if (!item) return;

  let qty = parseInt(newQty, 10);
  if (isNaN(qty) || qty <= 0) qty = 1;

  const product = state.products.find(p => p.id === item.id);
  if (product) {
    const otherItemsDeduct = state.cart
      .filter(i => i.id === item.id && i.cartKey !== cartKey)
      .reduce((sum, i) => sum + (i.qty * i.conversion_qty), 0);
    
    const maxAllowedPieces = product.stock - otherItemsDeduct;
    const maxAllowedQty = Math.floor(maxAllowedPieces / item.conversion_qty);

    if (qty > maxAllowedQty) {
      qty = Math.max(1, maxAllowedQty);
      showToast(`Maksimal stok tersedia hanya ${qty} ${item.unit_name} (sisa stok: ${product.stock} ${product.unit})`, 'warning');
    }
  }

  item.qty = qty;
  renderCart();
}

// HUD & Modal Pilihan Cepat Varian Dingin ❄️ vs Biasa
let pendingColdChoiceProductId = null;
let pendingScannerColdProduct = null;

function showScannerColdHud(product) {
  const hud = document.getElementById('scanner-cold-hud');
  if (!hud) return;
  pendingScannerColdProduct = product;

  const coldPrice = getEffectiveColdPrice(product);

  const nameEl = document.getElementById('scanner-cold-hud-name');
  const regPriceEl = document.getElementById('scanner-cold-hud-price-reg');
  const coldPriceEl = document.getElementById('scanner-cold-hud-price-cold');

  if (nameEl) nameEl.innerText = product.name;
  if (regPriceEl) regPriceEl.innerText = formatRupiah(product.sell_price);
  if (coldPriceEl) coldPriceEl.innerText = formatRupiah(coldPrice);

  hud.style.display = 'block';
  hud.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function hideScannerColdHud() {
  const hud = document.getElementById('scanner-cold-hud');
  if (hud) hud.style.display = 'none';
  pendingScannerColdProduct = null;
}

document.getElementById('btn-close-scanner-cold-hud')?.addEventListener('click', () => {
  hideScannerColdHud();
});

document.getElementById('btn-scanner-choose-reg')?.addEventListener('click', () => {
  if (pendingScannerColdProduct) {
    const prod = pendingScannerColdProduct;
    hideScannerColdHud();
    addToCart(prod.id, 'retail', false);
    showToast(`✓ ${prod.name} (Biasa)`);
    if (document.getElementById('scanner-auto-close')?.checked) {
      stopCameraScanner();
    }
  }
});

document.getElementById('btn-scanner-choose-cold')?.addEventListener('click', () => {
  if (pendingScannerColdProduct) {
    const prod = pendingScannerColdProduct;
    hideScannerColdHud();
    addToCart(prod.id, 'retail', true);
    showToast(`✓ ${prod.name} (Dingin ❄️)`);
    if (document.getElementById('scanner-auto-close')?.checked) {
      stopCameraScanner();
    }
  }
});

function openColdChoiceModal(productId) {
  const p = state.products.find(item => item.id === productId);
  if (!p) return;
  pendingColdChoiceProductId = productId;

  const coldPrice = getEffectiveColdPrice(p);

  const nameEl = document.getElementById('cold-choice-product-name');
  const regPriceEl = document.getElementById('cold-choice-price-reg');
  const coldPriceEl = document.getElementById('cold-choice-price-cold');

  if (nameEl) nameEl.innerText = p.name;
  if (regPriceEl) regPriceEl.innerText = formatRupiah(p.sell_price);
  if (coldPriceEl) coldPriceEl.innerText = formatRupiah(coldPrice);
  openModal('modal-cold-choice');
}

document.getElementById('btn-choose-regular')?.addEventListener('click', () => {
  if (pendingColdChoiceProductId) {
    addToCart(pendingColdChoiceProductId, 'retail', false);
    closeModal('modal-cold-choice');
    if (document.getElementById('scanner-auto-close')?.checked) {
      stopCameraScanner();
    }
    pendingColdChoiceProductId = null;
  }
});

document.getElementById('btn-choose-cold')?.addEventListener('click', () => {
  if (pendingColdChoiceProductId) {
    addToCart(pendingColdChoiceProductId, 'retail', true);
    closeModal('modal-cold-choice');
    if (document.getElementById('scanner-auto-close')?.checked) {
      stopCameraScanner();
    }
    pendingColdChoiceProductId = null;
  }
});

function renderCart() {
  const desktopContainer = document.getElementById('cart-items-container');
  const mobileContainer = document.getElementById('mobile-cart-items-container');
  const scannerContainer = document.getElementById('scanner-cart-items-container');
  const costLabel = document.getElementById('cart-total-cost');
  const priceLabel = document.getElementById('cart-total-price');

  const mobileCostLabel = document.getElementById('mobile-cart-total-cost');
  const mobilePriceLabel = document.getElementById('mobile-cart-total-price');
  const mobileBarPrice = document.getElementById('mobile-cart-price');
  const mobileBarQty = document.getElementById('mobile-cart-qty');

  const scannerPrice = document.getElementById('scanner-cart-total-price');
  const scannerQtyBadge = document.getElementById('scanner-cart-qty-badge');

  let totalQty = 0;
  let totalCost = 0;
  let totalPrice = 0;

  state.cart.forEach(item => {
    totalQty += item.qty;
    totalCost += (item.cost_price * item.qty);
    totalPrice += (item.sell_price * item.qty);
  });

  if (mobileBarQty) mobileBarQty.innerText = totalQty;
  if (mobileBarPrice) mobileBarPrice.innerText = formatRupiah(totalPrice);
  if (scannerQtyBadge) scannerQtyBadge.innerText = `${totalQty} Barang`;

  if (state.cart.length === 0) {
    const emptyHtml = `
      <div class="empty-box">
        <span class="empty-emoji">🛍️</span>
        <p>Keranjang Kasir Kosong</p>
        <small>Pindai barcode sembako atau klik produk di atas</small>
      </div>
    `;
    const scannerEmptyHtml = `
      <div class="empty-box" style="padding: 24px 10px;">
        <span class="empty-emoji" style="font-size: 26px;">🛒</span>
        <p style="font-size: 12.5px; margin: 4px 0 0 0; font-weight: 600;">Keranjang Masih Kosong</p>
        <small style="font-size: 11px; color: #64748b;">Arahkan kamera ke barcode barang</small>
      </div>
    `;
    if (desktopContainer) desktopContainer.innerHTML = emptyHtml;
    if (mobileContainer) mobileContainer.innerHTML = emptyHtml;
    if (scannerContainer) scannerContainer.innerHTML = scannerEmptyHtml;
    if (costLabel) costLabel.innerText = 'Rp 0';
    if (priceLabel) priceLabel.innerText = 'Rp 0';
    if (mobileCostLabel) mobileCostLabel.innerText = 'Rp 0';
    if (mobilePriceLabel) mobilePriceLabel.innerText = 'Rp 0';
    if (scannerPrice) scannerPrice.innerText = 'Rp 0';
    return;
  }

  const itemsHtml = state.cart.map(item => {
    const subPrice = item.sell_price * item.qty;
    const isWholesale = item.unit_type === 'wholesale';
    const isCold = item.is_cold;

    let badgeHtml = '';
    if (isCold) {
      badgeHtml = `<span class="cart-unit-badge cart-unit-cold">❄️ Dingin</span>`;
    } else if (isWholesale) {
      badgeHtml = `<span class="cart-unit-badge cart-unit-wholesale">${item.unit_name} (isi ${item.conversion_qty})</span>`;
    } else {
      badgeHtml = `<span class="cart-unit-badge cart-unit-retail">${item.unit_name}</span>`;
    }

    let actionControlsHtml = '';
    const isFridge = item.has_cold || item.is_cold || item.is_drink;

    if (isFridge && !isWholesale) {
      const regP = item.reg_price || item.sell_price;
      const coldP = item.cold_price || (item.is_cold ? item.sell_price : (item.sell_price + 500));
      actionControlsHtml = `
        <div class="cart-cold-switch-row">
          <button type="button" class="btn-cold-toggle ${!isCold ? 'active' : ''}" onclick="setCartItemColdMode('${item.cartKey}', false)" title="Varian Biasa (Rak)">
            🥤 Biasa (${formatRupiah(regP)})
          </button>
          <button type="button" class="btn-cold-toggle btn-cold-toggle-ice ${isCold ? 'active' : ''}" onclick="setCartItemColdMode('${item.cartKey}', true)" title="Varian Dingin (Kulkas)">
            ❄️ Dingin (${formatRupiah(coldP)})
          </button>
        </div>
      `;
    } else if (item.has_wholesale) {
      actionControlsHtml = `
        <div style="margin-top: 4px;">
          <button type="button" class="btn btn-text" onclick="toggleCartItemWholesale('${item.cartKey}')" style="font-size:11px; color:#2563eb; padding:2px 4px; text-decoration:underline;" title="Ubah satuan renceng/ecer">
            ⇄ Ubah ke ${isWholesale ? (item.product_unit || 'Ecer') : (item.wholesale_unit || 'Renceng')}
          </button>
        </div>
      `;
    } else if (!isWholesale) {
      actionControlsHtml = `
        <div style="margin-top: 4px;">
          <button type="button" class="btn-cold-quick-add" onclick="quickEnableColdForItem('${item.cartKey}')" title="Klik jika diambil dingin dari kulkas">
            +❄️ Varian Dingin
          </button>
        </div>
      `;
    }

    return `
      <div class="cart-row">
        <div class="cart-info">
          <div class="cart-item-title" style="display:flex; align-items:center; flex-wrap:wrap; gap:4px;">
            <span>${item.name}</span>
            ${badgeHtml}
          </div>
          <div class="cart-item-calc">
            ${formatRupiah(item.sell_price)} &times; ${item.qty} ${item.unit_name}
          </div>
          ${actionControlsHtml}
        </div>
        <div class="cart-stepper">
          <button class="stepper-btn" onclick="updateCartQty('${item.cartKey}', -1)" title="Kurang 1">&minus;</button>
          <input type="number" class="stepper-input" min="1" max="${item.stock}" value="${item.qty}" onchange="setCartItemQty('${item.cartKey}', this.value)" onfocus="this.select()" title="Ketik jumlah langsung jika banyak" />
          <button class="stepper-btn" onclick="updateCartQty('${item.cartKey}', 1)" title="Tambah 1">&plus;</button>
        </div>
        <div class="cart-subtotal">${formatRupiah(subPrice)}</div>
      </div>
    `;
  }).join('');

  if (desktopContainer) desktopContainer.innerHTML = itemsHtml;
  if (mobileContainer) mobileContainer.innerHTML = itemsHtml;
  if (scannerContainer) scannerContainer.innerHTML = itemsHtml;

  const formattedCost = formatRupiah(totalCost);
  const formattedPrice = formatRupiah(totalPrice);

  if (costLabel) costLabel.innerText = formattedCost;
  if (priceLabel) priceLabel.innerText = formattedPrice;
  if (mobileCostLabel) mobileCostLabel.innerText = formattedCost;
  if (mobilePriceLabel) mobilePriceLabel.innerText = formattedPrice;
  if (scannerPrice) scannerPrice.innerText = formattedPrice;
}

function clearCart() {
  state.cart = [];
  renderCart();
}

async function submitCheckout(type, extraData = {}) {
  if (state.cart.length === 0) {
    showToast('Keranjang masih kosong!', 'error');
    return;
  }

  const payload = {
    type,
    items: state.cart.map(i => ({
      id: i.id,
      qty: i.qty,
      unit_type: i.unit_type || 'retail',
      is_cold: Boolean(i.is_cold)
    })),
    ...extraData
  };

  try {
    const res = await fetch('/api/pos/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();

    if (!res.ok) {
      showToast(result.error || 'Gagal menyimpan transaksi', 'error');
      return;
    }

    showToast(result.message || 'Transaksi Berhasil Disimpan!');
    clearCart();
    closeModal('modal-cart-mobile');
    await loadProducts();
    await refreshDashboardSummary();
    loadRegisteredCustomers();
    await loadSalesHistory();

    // Otomatis buka struk nota transaksi agar kasir & pembeli langsung melihat bukti transaksi
    if (result.sale_id) {
      openReceiptModal(result.sale_id);
    }
  } catch (err) {
    console.error('Checkout error', err);
    showToast('Terjadi kesalahan jaringan', 'error');
  }
}

// Expose functions globally for inline onclick handlers
window.addToCart = addToCart;
window.updateCartQty = updateCartQty;
window.toggleCartItemCold = toggleCartItemCold;
window.toggleCartItemWholesale = toggleCartItemWholesale;

// POS Event Listeners
document.getElementById('btn-checkout-cash').addEventListener('click', () => {
  submitCheckout('cash', { customer_name: 'Pelanggan Tunai' });
});

document.getElementById('btn-checkout-kasbon').addEventListener('click', () => openKasbonCheckoutModal('pos'));
document.getElementById('btn-checkout-prive').addEventListener('click', confirmPriveCheckout);
document.getElementById('btn-clear-cart').addEventListener('click', clearCart);

document.getElementById('mobile-cart-trigger').addEventListener('click', () => {
  openModal('modal-cart-mobile');
});

document.getElementById('btn-mobile-quick-pay').addEventListener('click', () => {
  if (state.cart.length === 0) return showToast('Pilih produk dulu', 'error');
  submitCheckout('cash', { customer_name: 'Pelanggan Tunai' });
});

document.getElementById('btn-mobile-checkout-cash').addEventListener('click', () => {
  submitCheckout('cash', { customer_name: 'Pelanggan Tunai' });
});

document.getElementById('btn-mobile-checkout-kasbon').addEventListener('click', () => {
  closeModal('modal-cart-mobile');
  openKasbonCheckoutModal('pos');
});

document.getElementById('btn-mobile-checkout-prive').addEventListener('click', () => {
  closeModal('modal-cart-mobile');
  confirmPriveCheckout();
});

function confirmPriveCheckout() {
  if (state.cart.length === 0) return showToast('Keranjang masih kosong!', 'error');
  const totalCost = state.cart.reduce((a, b) => a + (b.cost_price * b.qty), 0);
  const confirmMsg = `Catat barang ini sebagai PENGAMBILAN KONSUMSI SENDIRI (DAPUR / PRIVE)?\n\nNilai Modal (HPP): ${formatRupiah(totalCost)}\n\n• Stok barang otomatis berkurang\n• Kas tunai warung TIDAK bertambah\n• Dicatat seharga modal ke pos konsumsi pribadi keluarga.`;

  if (confirm(confirmMsg)) {
    submitCheckout('prive', { customer_name: 'Konsumsi Sendiri (Dapur Pribadi)' });
  }
}

// POS Search & Filter
document.getElementById('pos-search').addEventListener('input', renderPosProducts);
document.getElementById('pos-search').addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    const val = e.target.value.trim();
    const product = state.products.find(p => p.barcode === val || p.name.toLowerCase() === val.toLowerCase());
    if (product) {
      addToCart(product.id);
      e.target.value = '';
      renderPosProducts();
    }
  }
});

document.getElementById('category-pills').addEventListener('click', (e) => {
  if (e.target.classList.contains('cat-pill')) {
    document.querySelectorAll('#category-pills .cat-pill').forEach(p => p.classList.remove('active'));
    e.target.classList.add('active');
    state.activeCategory = e.target.getAttribute('data-cat');
    renderPosProducts();
  }
});

// ========================================================
// RIWAYAT TRANSAKSI & PENJUALAN HARIAN
// ========================================================
function initSalesHistory() {
  const dateInput = document.getElementById('history-date-input');
  if (dateInput) {
    dateInput.value = state.selectedHistoryDate === 'all' ? '' : state.selectedHistoryDate;
    dateInput.addEventListener('change', () => {
      state.selectedHistoryDate = dateInput.value || 'all';
      loadSalesHistory();
    });
  }

  const typeFilter = document.getElementById('history-type-filter');
  if (typeFilter) {
    typeFilter.addEventListener('change', () => {
      state.selectedHistoryType = typeFilter.value;
      loadSalesHistory();
    });
  }

  const btnToday = document.getElementById('btn-history-today');
  if (btnToday) {
    btnToday.addEventListener('click', () => {
      const d = new Date();
      const localToday = [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0')
      ].join('-');
      state.selectedHistoryDate = localToday;
      if (dateInput) dateInput.value = localToday;
      loadSalesHistory();
    });
  }

  const btnAll = document.getElementById('btn-history-all');
  if (btnAll) {
    btnAll.addEventListener('click', () => {
      state.selectedHistoryDate = 'all';
      if (dateInput) dateInput.value = '';
      loadSalesHistory();
    });
  }

  const searchInput = document.getElementById('history-search-input');
  if (searchInput) {
    searchInput.addEventListener('input', renderSalesHistoryTable);
  }
}

async function loadSalesHistory() {
  try {
    const dateParam = state.selectedHistoryDate || 'all';
    const typeParam = state.selectedHistoryType || 'all';
    const res = await fetch(`/api/sales?date=${dateParam}&type=${typeParam}`);
    const data = await res.json();

    let sales = [];
    let summary = null;

    if (Array.isArray(data)) {
      // Format array langsung (kompatibel penuh jika server belum restart)
      sales = data;
      if (dateParam && dateParam !== 'all') {
        const dNow = new Date();
        const todayStr = [
          dNow.getFullYear(),
          String(dNow.getMonth() + 1).padStart(2, '0'),
          String(dNow.getDate()).padStart(2, '0')
        ].join('-');
        sales = sales.filter(s => {
          const sDate = s.created_at ? s.created_at.slice(0, 10) : '';
          if (dateParam === 'today') return sDate === todayStr;
          return sDate === dateParam;
        });
      }
      if (typeParam && typeParam !== 'all') {
        sales = sales.filter(s => s.type === typeParam);
      }
      summary = {
        total_count: sales.length,
        total_omzet: sales.filter(s => s.type !== 'prive').reduce((sum, s) => sum + (Number(s.total_revenue) || 0), 0),
        total_profit: sales.reduce((sum, s) => sum + (Number(s.profit) || 0), 0),
        total_prive: sales.filter(s => s.type === 'prive').reduce((sum, s) => sum + (Number(s.total_cost) || 0), 0)
      };
    } else if (data && typeof data === 'object') {
      sales = data.sales || [];
      summary = data.summary || {
        total_count: sales.length,
        total_omzet: sales.filter(s => s.type !== 'prive').reduce((sum, s) => sum + (Number(s.total_revenue) || 0), 0),
        total_profit: sales.reduce((sum, s) => sum + (Number(s.profit) || 0), 0),
        total_prive: sales.filter(s => s.type === 'prive').reduce((sum, s) => sum + (Number(s.total_cost) || 0), 0)
      };
    }

    state.salesHistory = sales;
    
    // Update badge di menu navigasi
    const totalCount = summary?.total_count ?? state.salesHistory.length;
    const dockBadge = document.getElementById('dock-tx-count');
    const mobileBadge = document.getElementById('mobile-tx-count');
    if (dockBadge) dockBadge.innerText = totalCount;
    if (mobileBadge) mobileBadge.innerText = totalCount;

    // Update Ringkasan Harian / Terpilih
    if (summary) {
      const omzetEl = document.getElementById('hist-sum-omzet');
      const profitEl = document.getElementById('hist-sum-profit');
      const priveEl = document.getElementById('hist-sum-prive');
      const countEl = document.getElementById('hist-sum-count');
      if (omzetEl) omzetEl.innerText = formatRupiah(summary.total_omzet);
      if (profitEl) profitEl.innerText = formatRupiah(summary.total_profit);
      if (priveEl) priveEl.innerText = formatRupiah(summary.total_prive);
      if (countEl) countEl.innerText = `${summary.total_count} transaksi`;
    }

    renderSalesHistoryTable();
    renderPosRecentTransactions();
  } catch (err) {
    console.error('Failed to load sales history', err);
  }
}

function renderPosRecentTransactions() {
  const container = document.getElementById('pos-recent-transactions');
  if (!container) return;

  const recents = state.salesHistory.slice(0, 3);
  if (recents.length === 0) {
    container.innerHTML = `
      <div style="font-size: 11.5px; color: #94a3b8; text-align: center; padding: 6px;">
        Belum ada transaksi kasir tercatat
      </div>
    `;
    return;
  }

  container.innerHTML = recents.map(s => {
    const dt = formatDateTime(s.created_at);
    let typeTag = '';
    if (s.type === 'kasbon') typeTag = '<span style="color:#d97706; font-weight:700;">[Kasbon]</span>';
    else if (s.type === 'prive') typeTag = '<span style="color:#7c3aed; font-weight:700;">[Prive]</span>';
    return `
      <div style="display: flex; justify-content: space-between; align-items: center; padding: 6px 8px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 11.5px;">
        <div>
          <div style="font-weight: 700; color: #1e293b;">
            ${dt.time} • ${s.customer_name} ${typeTag}
          </div>
          <div style="font-size: 10.5px; color: #64748b; max-width: 170px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            ${s.items_summary || '-'}
          </div>
        </div>
        <div style="text-align: right; display: flex; align-items: center; gap: 6px;">
          <b style="font-family: var(--font-mono); color: #059669; font-size: 12px;">${formatRupiah(s.total_revenue)}</b>
          <button type="button" class="btn btn-outline btn-sm" onclick="openReceiptModal(${s.id})" style="padding: 2px 6px; font-size: 10px;" title="Lihat Struk">
            🧾
          </button>
        </div>
      </div>
    `;
  }).join('');
}

function renderSalesHistoryTable() {
  const tbody = document.getElementById('tbody-sales-history');
  const search = (document.getElementById('history-search-input')?.value || '').toLowerCase().trim();

  let filtered = state.salesHistory.filter(s => {
    if (!search) return true;
    return (
      s.invoice_no.toLowerCase().includes(search) ||
      (s.customer_name && s.customer_name.toLowerCase().includes(search)) ||
      (s.items_summary && s.items_summary.toLowerCase().includes(search))
    );
  });

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="8" class="empty-box" style="padding:28px;">
          <span class="empty-emoji">🧾</span>
          <p>Tidak ada transaksi pada tanggal / kriteria ini</p>
          <small>Ganti tanggal di atas atau lakukan transaksi kasir</small>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map(s => {
    let typeBadge = '';
    if (s.type === 'cash') {
      typeBadge = '<span class="badge-pill badge-emerald">💵 Tunai</span>';
    } else if (s.type === 'kasbon') {
      typeBadge = '<span class="badge-pill badge-amber">📒 Kasbon</span>';
    } else {
      typeBadge = '<span class="badge-pill badge-violet">🏠 Dapur (Prive)</span>';
    }

    const dt = formatDateTime(s.created_at);

    return `
      <tr>
        <td>
          <div style="font-weight:700;">${dt.time}</div>
          <small style="color:var(--text-muted); font-size:11px;">${dt.date}</small>
        </td>
        <td><code style="font-family: var(--font-mono); font-weight:700;">${s.invoice_no}</code></td>
        <td>${typeBadge}</td>
        <td><b>${s.customer_name}</b></td>
        <td style="max-width: 240px; font-size: 12px; color: var(--text-body);">
          ${s.items_summary || '-'}
        </td>
        <td style="font-family: var(--font-mono); font-weight:700;">
          ${s.type === 'prive' ? formatRupiah(s.total_cost) : formatRupiah(s.total_revenue)}
        </td>
        <td style="font-family: var(--font-mono); color: #059669; font-weight:700;">
          ${s.type === 'prive' ? '-' : `+${formatRupiah(s.profit)}`}
        </td>
        <td>
          <button class="btn btn-sm btn-outline" onclick="openReceiptModal(${s.id})">
            <span class="btn-emoji">🧾</span> Struk
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

// Modal Detail Struk Nota
async function openReceiptModal(saleId) {
  try {
    const res = await fetch(`/api/sales/${saleId}`);
    const data = await res.json();
    if (!res.ok) return showToast('Gagal memuat struk', 'error');

    const s = data.sale;
    const items = data.items || [];
    const dateStr = new Date(s.created_at).toLocaleString('id-ID');

    const contentEl = document.getElementById('receipt-content');
    contentEl.innerHTML = `
      <div class="receipt-shop-name">🏪 WARUNG SEMBAKO</div>
      <div class="receipt-shop-sub">Sistem Kasir &amp; Manajemen Keuangan Terpadu</div>
      <div class="receipt-dashed-line"></div>

      <div class="receipt-meta-row">
        <span>No Nota:</span>
        <b>${s.invoice_no}</b>
      </div>
      <div class="receipt-meta-row">
        <span>Waktu:</span>
        <span>${dateStr}</span>
      </div>
      <div class="receipt-meta-row">
        <span>Jenis Bayar:</span>
        <b>${s.type.toUpperCase()}</b>
      </div>
      <div class="receipt-meta-row">
        <span>Pembeli / Instansi:</span>
        <b>${s.customer_name}</b>
      </div>

      <div class="receipt-dashed-line"></div>

      <div style="margin-bottom: 12px;">
        ${items.map(it => `
          <div class="receipt-item-row">
            <div>
              <div class="receipt-item-name">${it.product_name}</div>
              <div class="receipt-item-calc">${it.qty} x ${formatRupiah(it.sell_price)}</div>
            </div>
            <div class="receipt-item-subtotal">${formatRupiah(it.subtotal_price)}</div>
          </div>
        `).join('')}
      </div>

      <div class="receipt-dashed-line"></div>

      <div class="receipt-total-row">
        <span>Total Modal (HPP):</span>
        <span style="font-family: var(--font-mono);">${formatRupiah(s.total_cost)}</span>
      </div>
      <div class="receipt-total-row receipt-grand-total">
        <span>TOTAL BELANJA:</span>
        <span>${formatRupiah(s.total_revenue)}</span>
      </div>
      ${s.type !== 'prive' ? `
        <div class="receipt-total-row" style="color: #059669; font-weight:700;">
          <span>Laba Bersih Transaksi:</span>
          <span>+${formatRupiah(s.profit)}</span>
        </div>
      ` : ''}

      <div class="receipt-dashed-line"></div>
      <div class="receipt-footer-text">
        Terima kasih atas kunjungan Anda!<br/>
        Barang yang sudah dibeli tidak dapat ditukar.
      </div>
    `;

    openModal('modal-receipt');
  } catch (err) {
    showToast('Gagal membuka rincian struk', 'error');
  }
}

document.getElementById('btn-print-receipt')?.addEventListener('click', () => {
  window.print();
});

// ========================================================
// KASBON & PILIH PELANGGAN / INSTANSI TERDAFTAR
// ========================================================
async function loadRegisteredCustomers() {
  try {
    const res = await fetch('/api/debts/customers');
    const customers = await res.json();
    state.registeredCustomers = customers || [];

    // 1. Dropdown di Modal Kasbon
    const modalSelect = document.getElementById('kasbon-customer-select');
    if (modalSelect) {
      modalSelect.innerHTML = `<option value="">-- Ketik Baru / Pilih Pelanggan Terdaftar --</option>` +
        state.registeredCustomers.map(c => {
          const debtNote = c.total_unpaid > 0 ? ` (Sisa Kasbon: ${formatRupiah(c.total_unpaid)})` : ' (Lunas)';
          return `<option value="${c.customer_name}" data-phone="${c.phone || ''}" data-unpaid="${c.total_unpaid}">${c.customer_name}${debtNote}</option>`;
        }).join('');
    }

    // 2. Datalist Autocomplete
    const datalist = document.getElementById('kasbon-customer-datalist');
    if (datalist) {
      datalist.innerHTML = state.registeredCustomers.map(c => `<option value="${c.customer_name}"></option>`).join('');
    }

    // 3. Dropdown Filter di Halaman Buku Kasbon
    const filterSelect = document.getElementById('kasbon-filter-customer');
    if (filterSelect) {
      filterSelect.innerHTML = `<option value="all">Semua Pelanggan / Instansi</option>` +
        state.registeredCustomers.map(c => `<option value="${c.customer_name}">${c.customer_name}</option>`).join('');
    }
  } catch (err) {
    console.error('Failed to load customers', err);
  }
}

// Interaksi saat nama pelanggan dipilih / diketik di Modal Kasbon
function onKasbonCustomerSelected(name) {
  const nameInput = document.getElementById('kasbon-customer-name');
  const phoneInput = document.getElementById('kasbon-customer-phone');
  const debtInfo = document.getElementById('kasbon-existing-debt-info');

  if (nameInput) nameInput.value = name;

  const found = state.registeredCustomers.find(c => c.customer_name.toLowerCase() === name.toLowerCase());
  if (found) {
    if (phoneInput && found.phone && !phoneInput.value) {
      phoneInput.value = found.phone;
    }
    if (debtInfo) {
      if (found.total_unpaid > 0) {
        debtInfo.style.display = 'block';
        debtInfo.innerHTML = `
          <b>⚠️ Perhatian Piutang Berjalan:</b><br/>
          Pelanggan / instansi <b>${found.customer_name}</b> masih memiliki sisa kasbon belum lunas sebesar: 
          <b style="color:#e11d48; font-size:14px;">${formatRupiah(found.total_unpaid)}</b>.
        `;
      } else {
        debtInfo.style.display = 'none';
      }
    }
  } else {
    if (debtInfo) debtInfo.style.display = 'none';
  }
}

document.getElementById('kasbon-customer-select')?.addEventListener('change', (e) => {
  const val = e.target.value;
  if (val) onKasbonCustomerSelected(val);
});

document.getElementById('kasbon-customer-name')?.addEventListener('input', (e) => {
  onKasbonCustomerSelected(e.target.value.trim());
});

// Buka Modal Kasbon (Bisa dari POS atau Manual dari Buku Kasbon)
function openKasbonCheckoutModal(mode = 'pos') {
  document.getElementById('kasbon-mode').value = mode;
  document.getElementById('kasbon-customer-select').value = '';
  document.getElementById('kasbon-customer-name').value = '';
  document.getElementById('kasbon-customer-phone').value = '';
  document.getElementById('kasbon-due-date').value = '';
  document.getElementById('kasbon-existing-debt-info').style.display = 'none';

  const previewGroup = document.getElementById('kasbon-preview-total-group');
  const manualAmountGroup = document.getElementById('kasbon-manual-amount-group');

  if (mode === 'pos') {
    if (state.cart.length === 0) return showToast('Keranjang masih kosong!', 'error');
    let totalPrice = state.cart.reduce((a, b) => a + (b.sell_price * b.qty), 0);
    document.getElementById('kasbon-preview-total').innerText = formatRupiah(totalPrice);
    if (previewGroup) previewGroup.style.display = 'block';
    if (manualAmountGroup) manualAmountGroup.style.display = 'none';
  } else {
    // Mode manual dari Buku Kasbon
    if (previewGroup) previewGroup.style.display = 'none';
    if (manualAmountGroup) manualAmountGroup.style.display = 'block';
    document.getElementById('kasbon-manual-amount').value = '';
  }

  loadRegisteredCustomers();
  openModal('modal-kasbon');
}

document.getElementById('btn-modal-manual-kasbon')?.addEventListener('click', () => {
  openKasbonCheckoutModal('manual');
});

// Konfirmasi Simpan Kasbon (POS atau Manual)
document.getElementById('btn-confirm-kasbon')?.addEventListener('click', async () => {
  const mode = document.getElementById('kasbon-mode').value;
  const name = document.getElementById('kasbon-customer-name').value.trim();
  if (!name) return showToast('Nama pembeli / instansi wajib diisi!', 'error');

  const phone = document.getElementById('kasbon-customer-phone').value.trim();
  const dueDate = document.getElementById('kasbon-due-date').value;

  if (mode === 'pos') {
    closeModal('modal-kasbon');
    submitCheckout('kasbon', { customer_name: name, phone, due_date: dueDate });
  } else {
    const amount = Number(document.getElementById('kasbon-manual-amount').value);
    if (!amount || amount <= 0) return showToast('Nominal kasbon harus diisi!', 'error');

    try {
      const res = await fetch('/api/debts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_name: name,
          phone,
          amount,
          due_date: dueDate,
          notes: 'Kasbon langsung'
        })
      });
      const result = await res.json();
      showToast(result.message);
      closeModal('modal-kasbon');
      await loadKasbonTable();
      await refreshDashboardSummary();
      loadRegisteredCustomers();
    } catch (err) {
      showToast('Gagal mencatat kasbon manual', 'error');
    }
  }
});

// ========================================================
// UNIVERSAL HTML5-QRCODE ENGINE (ZXING + BARCODEDETECTOR)
// ========================================================
const scannerStatus = document.getElementById('scanner-status');
const httpsNotice = document.getElementById('https-notice');

let isVideoMirrored = false;

function checkCameraSecurityContext() {
  const isSecure = window.isSecureContext !== false;
  const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';

  if (!isSecure && !isLocal) {
    if (httpsNotice) {
      httpsNotice.style.display = 'block';
    }
  } else {
    if (httpsNotice) httpsNotice.style.display = 'none';
  }
}

// Check on initial page load
checkCameraSecurityContext();

function applyVideoMirror() {
  const videoEl = document.querySelector('#reader video');
  if (videoEl) {
    videoEl.style.transform = isVideoMirrored ? 'scaleX(-1)' : 'scaleX(1)';
  }
}

// Client-side image pre-processing for fast, reliable barcode reading from phone photos
async function optimizeBarcodeImage(file) {
  return new Promise((resolve) => {
    try {
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        const maxDim = 1200;
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (!w || !h) return resolve(file);

        if (w > maxDim || h > maxDim) {
          if (w > h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);

        canvas.toBlob((blob) => {
          if (!blob) return resolve(file);
          const optFile = new File([blob], 'barcode_opt.jpg', { type: 'image/jpeg' });
          resolve(optFile);
        }, 'image/jpeg', 0.92);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      };
      img.src = objectUrl;
    } catch (e) {
      resolve(file);
    }
  });
}

function getScannerFormats() {
  if (!window.Html5QrcodeSupportedFormats) return undefined;
  // ONLY standard high-integrity retail barcodes (eliminates partial/ghost scans)
  return [
    Html5QrcodeSupportedFormats.EAN_13,
    Html5QrcodeSupportedFormats.EAN_8,
    Html5QrcodeSupportedFormats.UPC_A,
    Html5QrcodeSupportedFormats.CODE_128,
    Html5QrcodeSupportedFormats.QR_CODE
  ];
}

// Strict Checksum & Structure Validator for Retail Barcodes (GS1 Standard)
function isValidBarcode(rawCode) {
  if (!rawCode) return false;
  const code = String(rawCode).trim();
  if (code.length < 4) return false;

  // Pure digits barcodes (retail standards: EAN-13, EAN-8, UPC-A)
  if (/^\d+$/.test(code)) {
    // EAN-13 (13 digits: Standard GS1 Indonesia / retail)
    if (code.length === 13) {
      let sum = 0;
      for (let i = 0; i < 12; i++) {
        sum += parseInt(code[i], 10) * (i % 2 === 0 ? 1 : 3);
      }
      const check = (10 - (sum % 10)) % 10;
      return check === parseInt(code[12], 10);
    }

    // EAN-8 (8 digits)
    if (code.length === 8) {
      let sum = 0;
      for (let i = 0; i < 7; i++) {
        sum += parseInt(code[i], 10) * (i % 2 === 0 ? 3 : 1);
      }
      const check = (10 - (sum % 10)) % 10;
      return check === parseInt(code[7], 10);
    }

    // UPC-A (12 digits)
    if (code.length === 12) {
      let sum = 0;
      for (let i = 0; i < 11; i++) {
        sum += parseInt(code[i], 10) * (i % 2 === 0 ? 3 : 1);
      }
      const check = (10 - (sum % 10)) % 10;
      return check === parseInt(code[11], 10);
    }

    // Any other numeric length (e.g. 4, 5, 6, 7 digits) is a partial ghost scan -> REJECT!
    return false;
  }

  // Alphanumeric custom SKU (contains letters or hyphens, e.g. "BRG-001", "SEMB-02")
  return /^[A-Za-z0-9_-]{4,}$/.test(code) && /[A-Za-z]/.test(code);
}

async function startCameraScanner(targetInputId = null) {
  state.scannerTargetInput = targetInputId;
  openModal('modal-scanner');
  checkCameraSecurityContext();

  const isTargetingProduct = targetInputId === 'prod-barcode';
  const targetLabel = isTargetingProduct ? ' (Input Produk Baru)' : '';
  scannerStatus.innerHTML = `<span style="color:#2563eb; font-weight:600;">Mengaktifkan kamera pemindai${targetLabel}...</span>`;

  if (!window.Html5Qrcode) {
    scannerStatus.innerHTML = '<span style="color:#dc2626;">Engine pemindai barcode belum selesai dimuat. Silakan muat ulang halaman.</span>';
    return;
  }

  // 1. Safely teardown previous scanner session
  if (state.html5QrCode) {
    try {
      if (state.isScanning) {
        await state.html5QrCode.stop();
      }
      state.html5QrCode.clear();
    } catch (e) {}
    state.isScanning = false;
  }

  const readerEl = document.getElementById('reader');
  if (readerEl) readerEl.innerHTML = '';

  // Crucial: Pass formatsToSupport & experimentalFeatures in constructor!
  state.html5QrCode = new Html5Qrcode("reader", {
    formatsToSupport: getScannerFormats(),
    experimentalFeatures: {
      useBarCodeDetectorIfSupported: true
    },
    verbose: false
  });

  const isMobile = /Android|iPhone|iPad|iPod|webOS/i.test(navigator.userAgent);

  // 2. Scanner Configuration:
  // - Omit qrbox to scan the full frame resolution! Barcode will be detected anywhere in viewfinder.
  // - disableFlip: false allows ZXing to check both orientations.
  // - videoConstraints request crisp 720p/1080p stream for sharp barcode lines.
  const config = {
    fps: 20,
    disableFlip: false,
    videoConstraints: isMobile
      ? { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }
      : { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }
  };

  const preferredCam = isMobile ? { facingMode: "environment" } : { facingMode: "user" };

  try {
    // Attempt 1: Start directly with facingMode constraint
    await state.html5QrCode.start(
      preferredCam,
      config,
      (decodedText) => onBarcodeDetected(decodedText),
      () => {}
    );
    state.isScanning = true;
    scannerStatus.innerHTML = '<span style="color:#059669; font-weight:600;">✓ Kamera aktif otomatis. Arahkan barcode ke kamera</span>';
    setTimeout(applyVideoMirror, 300);
    setTimeout(applyVideoMirror, 800);
  } catch (camErr1) {
    console.warn('Camera facingMode attempt failed, querying available cameras:', camErr1);
    try {
      const cameras = await Html5Qrcode.getCameras();
      state.availableCameras = cameras || [];

      if (state.availableCameras.length === 0) {
        throw new Error('Tidak ada perangkat kamera yang terdeteksi.');
      }

      let chosenId = state.availableCameras[0].id;
      const backCam = state.availableCameras.find(c => /back|rear|belakang|environment/i.test(c.label));
      if (backCam) {
        chosenId = backCam.id;
        state.currentCameraIndex = state.availableCameras.indexOf(backCam);
      } else if (isMobile && state.availableCameras.length > 1) {
        state.currentCameraIndex = state.availableCameras.length - 1;
        chosenId = state.availableCameras[state.currentCameraIndex].id;
      }

      await state.html5QrCode.start(
        chosenId,
        config,
        (decodedText) => onBarcodeDetected(decodedText),
        () => {}
      );
      state.isScanning = true;
      scannerStatus.innerHTML = '<span style="color:#059669; font-weight:600;">✓ Kamera aktif otomatis. Arahkan barcode ke kamera</span>';
      setTimeout(applyVideoMirror, 300);
      setTimeout(applyVideoMirror, 800);
    } catch (camErr2) {
      console.warn('Fallback camera start failed:', camErr2);
      state.isScanning = false;
      const isHttpMobile = !window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1';
      scannerStatus.innerHTML = `
        <div style="background:#fef2f2; border:1px solid #fecaca; color:#991b1b; padding:10px 14px; border-radius:10px; font-size:12px; margin: 8px 0; text-align:left; line-height:1.5;">
          <b>⚠️ Video Kamera Belum Terbuka:</b><br/>
          ${isHttpMobile 
            ? 'Browser Chrome di HP membatasi video live pada koneksi HTTP biasa. Silakan ikuti <b>panduan setting 30 detik di kotak biru di bawah</b> agar kamera otomatis terbuka lancar.' 
            : 'Izin kamera belum diizinkan atau kamera sedang digunakan aplikasi lain. Anda juga bisa ketik barcode secara manual di bawah.'}
        </div>
      `;
    }
  }
}

async function startQrCodeWithCameraId(cameraId) {
  if (state.isScanning && state.html5QrCode) {
    try {
      await state.html5QrCode.stop();
      state.isScanning = false;
    } catch (e) {}
  }

  const isMobile = /Android|iPhone|iPad|iPod|webOS/i.test(navigator.userAgent);
  const config = {
    fps: 20,
    disableFlip: false,
    videoConstraints: {
      deviceId: { exact: cameraId },
      width: { ideal: isMobile ? 1920 : 1280 },
      height: { ideal: isMobile ? 1080 : 720 }
    }
  };

  try {
    await state.html5QrCode.start(
      cameraId,
      config,
      (decodedText) => onBarcodeDetected(decodedText),
      () => {}
    );
    state.isScanning = true;
    scannerStatus.innerHTML = '<span style="color:#059669; font-weight:600;">✓ Kamera aktif otomatis. Arahkan barcode ke kamera</span>';
    setTimeout(applyVideoMirror, 300);
    setTimeout(applyVideoMirror, 800);
  } catch (err) {
    console.warn('Start QR by ID failed:', err);
    scannerStatus.innerHTML = '<span style="color:#dc2626;">Kamera tidak dapat diaktifkan. Gunakan tombol Jepret Foto atau ketik manual.</span>';
  }
}

async function stopCameraScanner() {
  if (state.html5QrCode) {
    try {
      if (state.isScanning) {
        await state.html5QrCode.stop();
      }
      state.html5QrCode.clear();
    } catch (e) {
      console.warn('Stop scanner exception:', e);
    } finally {
      state.isScanning = false;
    }
  }
  closeModal('modal-scanner');
}

document.getElementById('btn-switch-camera')?.addEventListener('click', async () => {
  if (!state.availableCameras || state.availableCameras.length <= 1) {
    try {
      const cams = await Html5Qrcode.getCameras();
      state.availableCameras = cams || [];
    } catch (e) {}
  }

  if (state.availableCameras.length <= 1) {
    showToast('Hanya 1 perangkat kamera yang terdeteksi', 'warning');
    return;
  }

  state.currentCameraIndex = (state.currentCameraIndex + 1) % state.availableCameras.length;
  await startQrCodeWithCameraId(state.availableCameras[state.currentCameraIndex].id);
});

document.getElementById('btn-toggle-mirror')?.addEventListener('click', () => {
  isVideoMirrored = !isVideoMirrored;
  applyVideoMirror();
  showToast(isVideoMirrored ? 'Mode Cermin (Flipped) Aktif' : 'Mode Cermin Dimatikan (Normal)');
});

let isScanLocked = false;
let lastScannedCode = null;
let lastScanTime = 0;

function onBarcodeDetected(rawCode) {
  if (!rawCode) return;
  const code = String(rawCode).trim();

  // 1. Strict mathematical checksum check (GS1 Modulo-10)
  // Eliminates false/partial scan reads completely!
  if (!isValidBarcode(code)) {
    console.warn('Scan frame rejected (invalid checksum or partial read):', code);
    return;
  }

  // 2. Anti-bounce cooldown: prevents accidental rapid duplicate scanning
  const now = Date.now();
  if (isScanLocked) return;
  if (code === lastScannedCode && (now - lastScanTime) < 2200) {
    return;
  }

  // Immediate lock
  isScanLocked = true;
  lastScannedCode = code;
  lastScanTime = now;

  // Immediately pause scanning stream to prevent duplicate frames
  if (state.html5QrCode && state.isScanning) {
    try {
      if (typeof state.html5QrCode.pause === 'function') {
        state.html5QrCode.pause(true);
      }
    } catch (e) {}
  }

  playScanBeep();

  // Mode 1: Input Form (e.g. Tambah Produk Sembako)
  if (state.scannerTargetInput) {
    const targetId = state.scannerTargetInput;
    state.scannerTargetInput = null;

    stopCameraScanner(); // Close scanner immediately!

    const inputEl = document.getElementById(targetId);
    if (inputEl) {
      inputEl.value = code;
      inputEl.classList.add('input-highlight-pulse');
      setTimeout(() => inputEl.classList.remove('input-highlight-pulse'), 1500);

      const nameInput = document.getElementById('prod-name');
      if (nameInput) nameInput.focus();
    }

    const existing = state.products.find(p => p.barcode === code);
    if (existing) {
      showToast(`ℹ️ Barcode ${code} sudah ada: "${existing.name}"`, 'warning');
    } else {
      showToast(`✓ Barcode ${code} berhasil dimasukkan!`);
    }

    setTimeout(() => { isScanLocked = false; }, 1500);
    return;
  }

  // Mode 2: POS Cashier Checkout Cart
  // 1. Cek apakah cocok dengan barcode grosir / renceng
  const wholesaleProd = state.products.find(p => p.wholesale_barcode === code);
  if (wholesaleProd) {
    addToCart(wholesaleProd.id, 'wholesale', false);
    showToast(`✓ Ditambahkan 1 ${wholesaleProd.wholesale_unit || 'Renceng'} ${wholesaleProd.name}`);
    scannerStatus.innerHTML = `<span style="color:#059669; font-weight:700;">✓ Berhasil: 1 ${wholesaleProd.wholesale_unit || 'Renceng'} ${wholesaleProd.name}</span>`;
    
    // Cek apakah opsi tutup otomatis setelah 1 scan aktif
    if (document.getElementById('scanner-auto-close')?.checked) {
      stopCameraScanner();
      return;
    }
  } else {
    // 2. Cek apakah cocok dengan barcode eceran biasa
    const product = state.products.find(p => p.barcode === code);
    if (product) {
      // Jika produk punya varian dingin / minuman kulkas, tanyakan varian Biasa vs Dingin!
      if (isDrinkOrFridgeProduct(product)) {
        if (!product.cold_price || Number(product.cold_price) <= 0) {
          product.cold_price = getEffectiveColdPrice(product);
          saveProductColdPrice(product.id, product.cold_price);
        }

        const scannerModal = document.getElementById('modal-scanner');
        const isScannerActive = scannerModal && scannerModal.classList.contains('active');

        if (isScannerActive) {
          showScannerColdHud(product);
          scannerStatus.innerHTML = `<span style="color:#0284c7; font-weight:700;">❄️ Silakan pilih: Biasa atau Dingin di bawah</span>`;
        } else {
          openColdChoiceModal(product.id);
        }

        setTimeout(() => {
          isScanLocked = false;
          if (state.html5QrCode && state.isScanning) {
            try {
              if (typeof state.html5QrCode.resume === 'function') {
                state.html5QrCode.resume();
              }
            } catch (e) {}
          }
        }, 1600);
        return;
      }

      addToCart(product.id, 'retail', false);
      showToast(`✓ ${product.name} (1 ${product.unit || 'pcs'})`);
      scannerStatus.innerHTML = `<span style="color:#059669; font-weight:700;">✓ Berhasil: ${product.name}</span>`;

      // Cek apakah opsi tutup otomatis setelah 1 scan aktif
      if (document.getElementById('scanner-auto-close')?.checked) {
        stopCameraScanner();
        return;
      }
    } else {
      showToast(`Barcode ${code} belum terdaftar di data Stok!`, 'error');
      scannerStatus.innerHTML = `<span style="color:#e11d48; font-weight:700;">⚠️ Barcode ${code} belum terdaftar</span>`;
    }
  }

  // Cooldown 1.8 seconds before resuming scanner for next item
  setTimeout(() => {
    isScanLocked = false;
    if (state.html5QrCode && state.isScanning) {
      try {
        if (typeof state.html5QrCode.resume === 'function') {
          state.html5QrCode.resume();
        }
      } catch (e) {}
      scannerStatus.innerHTML = '<span style="color:#059669; font-weight:600;">✓ Siap memindai barang berikutnya...</span>';
    }
  }, 1800);
}

// Snap Photo File Fallback (High Reliability Native Camera Upload)
const cameraFileInput = document.getElementById('camera-file-input');
document.getElementById('btn-snap-photo')?.addEventListener('click', async () => {
  // Cleanly stop any live video before launching camera file picker
  if (state.html5QrCode) {
    try {
      if (state.isScanning) {
        await state.html5QrCode.stop();
        state.isScanning = false;
      }
      state.html5QrCode.clear();
    } catch (e) {}
  }
  cameraFileInput?.click();
});

cameraFileInput?.addEventListener('change', async (e) => {
  if (!e.target.files || e.target.files.length === 0) return;
  const rawFile = e.target.files[0];
  scannerStatus.innerHTML = '<span style="color:#2563eb; font-weight:600;">⏳ Sedang menganalisis foto barcode...</span>';

  // Ensure fresh clean instance for file scanning
  const readerEl = document.getElementById('reader');
  if (readerEl) readerEl.innerHTML = '';
  const fileScanner = new Html5Qrcode("reader");
  state.html5QrCode = fileScanner;

  try {
    const processedFile = await optimizeBarcodeImage(rawFile);
    const decodedText = await fileScanner.scanFile(processedFile, true);
    if (!isValidBarcode(decodedText)) {
      throw new Error('Barcode pada foto tidak valid atau terpotong');
    }
    onBarcodeDetected(decodedText);
  } catch (err) {
    console.error('File scan error:', err);
    showToast('Barcode tidak terbaca. Pastikan foto tegak, fokus & garis barcode terlihat jelas', 'error');
    scannerStatus.innerHTML = '<span style="color:#e11d48; font-weight:600;">Barcode tidak terbaca pada foto. Coba foto lebih dekat atau ketik manual.</span>';
  } finally {
    cameraFileInput.value = '';
  }
});

document.getElementById('btn-open-scanner')?.addEventListener('click', () => startCameraScanner(null));
document.getElementById('btn-close-scanner')?.addEventListener('click', () => {
  state.scannerTargetInput = null;
  stopCameraScanner();
});
document.getElementById('btn-finish-scanning')?.addEventListener('click', () => {
  state.scannerTargetInput = null;
  stopCameraScanner();
});

document.getElementById('btn-submit-manual-barcode')?.addEventListener('click', () => {
  const code = document.getElementById('manual-barcode-input').value.trim();
  if (code) {
    onBarcodeDetected(code);
    document.getElementById('manual-barcode-input').value = '';
  }
});

document.getElementById('manual-barcode-input')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    document.getElementById('btn-submit-manual-barcode')?.click();
  }
});

// Also support pressing Enter in prod-barcode field
document.getElementById('prod-barcode')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    document.getElementById('prod-name')?.focus();
  }
});

// ========================================================
// BRILINK BANKING HUB
// ========================================================
async function loadBRILinkData() {
  try {
    const res = await fetch('/api/brilink');
    const data = await res.json();
    state.wallets = data.wallets;

    const tbody = document.getElementById('tbody-brilink');
    if (!data.transactions || data.transactions.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-box" style="padding:28px;"><span class="empty-emoji">🏦</span><p>Belum ada transaksi BRILink tercatat</p></td></tr>`;
      return;
    }

    tbody.innerHTML = data.transactions.map(t => {
      const typeBadge = t.tx_type === 'tarik_tunai' 
        ? '<span class="badge-pill badge-amber">💵 Tarik Tunai</span>' 
        : '<span class="badge-pill badge-sapphire">💳 Transfer / Setor</span>';

      return `
        <tr>
          <td>${new Date(t.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</td>
          <td><code style="font-family: var(--font-mono); font-weight:700;">${t.tx_no}</code></td>
          <td>${typeBadge}</td>
          <td><b>${t.customer_name}</b></td>
          <td>${t.bank_target || 'BRI'}</td>
          <td style="font-family: var(--font-mono);">${formatRupiah(t.nominal)}</td>
          <td style="font-family: var(--font-mono); color: #059669;">+${formatRupiah(t.fee_customer)}</td>
          <td style="font-family: var(--font-mono); color: #e11d48;">-${formatRupiah(t.fee_bank)}</td>
          <td style="font-family: var(--font-mono);"><b style="color: #d97706;">+${formatRupiah(t.net_fee)}</b></td>
        </tr>
      `;
    }).join('');

    await refreshDashboardSummary();
  } catch (err) {
    console.error('BRILink load error', err);
  }
}

function updateBRISimulation() {
  const type = document.getElementById('bri-tx-type').value;
  const nominal = Number(document.getElementById('bri-nominal').value) || 0;
  const feeCust = Number(document.getElementById('bri-fee-cust').value) || 0;
  const feeBank = Number(document.getElementById('bri-fee-bank').value) || 0;
  const netFee = feeCust - feeBank;

  const simBox = document.getElementById('bri-simulation-box');

  if (nominal <= 0) {
    simBox.innerHTML = 'Ketik nominal transaksi untuk melihat simulasi perpindahan saldo & uang kas laci.';
    return;
  }

  if (type === 'tarik_tunai') {
    simBox.innerHTML = `
      <b>Simulasi Tarik Tunai:</b><br/>
      • Uang Kas Laci keluar ke nasabah: <b style="color:#e11d48;">-${formatRupiah(nominal)}</b><br/>
      • Saldo Rekening BRI bertambah: <b style="color:#059669;">+${formatRupiah(nominal)}</b><br/>
      • Fee Admin Tunai masuk laci: <b style="color:#059669;">+${formatRupiah(feeCust)}</b><br/>
      • <b>Keuntungan Bersih Murni: <span style="color:#d97706; font-size:14px; font-weight:800;">${formatRupiah(netFee)}</span></b>
    `;
  } else {
    simBox.innerHTML = `
      <b>Simulasi Transfer / Setoran:</b><br/>
      • Uang Kas Laci bertambah dari nasabah: <b style="color:#059669;">+${formatRupiah(nominal + feeCust)}</b><br/>
      • Saldo Rekening BRI terpotong: <b style="color:#e11d48;">-${formatRupiah(nominal + feeBank)}</b><br/>
      • <b>Keuntungan Bersih Murni: <span style="color:#d97706; font-size:14px; font-weight:800;">${formatRupiah(netFee)}</span></b>
    `;
  }
}

document.getElementById('bri-tx-type')?.addEventListener('change', updateBRISimulation);
document.getElementById('bri-nominal')?.addEventListener('input', updateBRISimulation);
document.getElementById('bri-fee-cust')?.addEventListener('input', updateBRISimulation);
document.getElementById('bri-fee-bank')?.addEventListener('input', updateBRISimulation);

document.getElementById('btn-modal-brilink-tx')?.addEventListener('click', () => {
  document.getElementById('bri-nominal').value = '';
  document.getElementById('bri-customer-name').value = '';
  document.getElementById('bri-notes').value = '';
  updateBRISimulation();
  openModal('modal-brilink-tx');
});

document.getElementById('btn-confirm-brilink-tx')?.addEventListener('click', async () => {
  const nominal = Number(document.getElementById('bri-nominal').value);
  if (!nominal || nominal <= 0) return showToast('Nominal transaksi harus diisi!', 'error');

  const payload = {
    tx_type: document.getElementById('bri-tx-type').value,
    customer_name: document.getElementById('bri-customer-name').value.trim() || 'Nasabah BRILink',
    nominal,
    fee_customer: Number(document.getElementById('bri-fee-cust').value) || 0,
    fee_bank: Number(document.getElementById('bri-fee-bank').value) || 0,
    bank_target: document.getElementById('bri-bank-target').value.trim() || 'BRI',
    notes: document.getElementById('bri-notes').value.trim()
  };

  try {
    const res = await fetch('/api/brilink/transaction', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (!res.ok) return showToast(result.error || 'Gagal menyimpan transaksi', 'error');

    showToast(result.message);
    closeModal('modal-brilink-tx');
    await loadBRILinkData();
  } catch (err) {
    showToast('Gagal menyimpan transaksi BRILink', 'error');
  }
});

document.getElementById('btn-modal-brilink-adjust')?.addEventListener('click', () => {
  openModal('modal-brilink-adjust');
});

document.getElementById('btn-confirm-adjust-wallet')?.addEventListener('click', async () => {
  const rekening = document.getElementById('adjust-rekening-bri').value;
  const kas = document.getElementById('adjust-kas-tunai').value;

  const payload = {};
  if (rekening !== '') payload.rekening_bri = Number(rekening);
  if (kas !== '') payload.kas_tunai = Number(kas);

  try {
    await fetch('/api/brilink/wallet/adjust', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    showToast('Saldo awal BRILink berhasil disesuaikan!');
    closeModal('modal-brilink-adjust');
    await loadBRILinkData();
  } catch (err) {
    showToast('Gagal mengatur saldo', 'error');
  }
});

// ========================================================
// STOK PRODUK TABLE & ACTIONS (BERSIH TANPA EMOJI DI BARANG)
// ========================================================
async function loadProductsTable() {
  await loadProducts();
  const tbody = document.getElementById('tbody-products');
  
  if (!state.products || state.products.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-box"><span class="empty-emoji">📦</span><p>Belum ada produk di katalog sembako</p></td></tr>`;
    return;
  }

  tbody.innerHTML = state.products.map(p => {
    const margin = p.sell_price - p.cost_price;
    const hasWholesale = p.wholesale_qty > 0 && p.wholesale_price > 0;
    const hasCold = p.cold_price && p.cold_price > 0;

    let barcodeHtml = `<code style="font-family: var(--font-mono); font-size:12px;">${p.barcode || '-'}</code>`;
    if (p.wholesale_barcode) {
      barcodeHtml += `<br/><span style="font-size:10.5px; color:#1d4ed8;">Grosir: <code>${p.wholesale_barcode}</code></span>`;
    }

    let priceHtml = `<div><b>${formatRupiah(p.sell_price)}</b> <small style="color:var(--text-muted);">/${p.unit} (Biasa)</small></div>`;
    if (hasCold) {
      priceHtml += `<div style="font-size:11px; color:#0284c7; font-weight:700;">❄️ ${formatRupiah(p.cold_price)} <small>/${p.unit} (Dingin)</small></div>`;
    }
    if (hasWholesale) {
      priceHtml += `<div style="font-size:11px; color:#1d4ed8; font-weight:700;">${formatRupiah(p.wholesale_price)} <small>/${p.wholesale_unit || 'dus'}</small></div>`;
    }

    let marginHtml = `+${formatRupiah(margin)}`;
    if (hasCold) {
      marginHtml += `<br/><span style="font-size:10.5px; color:#0284c7; font-weight:600;">❄️ +${formatRupiah(p.cold_price - p.cost_price)}</span>`;
    }

    let stockHtml = '';
    if (hasWholesale) {
      const bundles = Math.floor(p.stock / p.wholesale_qty);
      const remainder = p.stock % p.wholesale_qty;
      let breakdown = '';
      if (bundles > 0 && remainder > 0) breakdown = `(${bundles} ${p.wholesale_unit} + ${remainder} ecer)`;
      else if (bundles > 0) breakdown = `(${bundles} ${p.wholesale_unit})`;
      else breakdown = `(${p.stock} ecer)`;

      stockHtml = `
        <span class="badge-pill ${p.stock <= p.wholesale_qty ? 'badge-rose' : 'badge-emerald'}">
          ${p.stock} ${p.unit}
        </span>
        <div style="font-size: 11px; color: #475569; font-weight: 600; margin-top: 3px;">${breakdown}</div>
      `;
    } else {
      stockHtml = `
        <span class="badge-pill ${p.stock <= 5 ? 'badge-rose' : 'badge-emerald'}">
          ${p.stock} ${p.unit}
        </span>
      `;
    }

    return `
      <tr>
        <td>${barcodeHtml}</td>
        <td>
          <b>${p.name}</b>
          ${hasCold ? `<span class="badge-pill badge-sapphire" style="font-size:9.5px; margin-left:4px; padding:1px 5px;">❄️ Dingin</span>` : ''}
          ${hasWholesale ? `<span class="badge-pill badge-sapphire" style="font-size:9.5px; margin-left:4px; padding:1px 5px;">Multi-Satuan</span>` : ''}
        </td>
        <td><span class="badge-pill badge-sapphire">${p.category}</span></td>
        <td style="font-family: var(--font-mono);">${formatRupiah(p.cost_price)}</td>
        <td style="font-family: var(--font-mono);">${priceHtml}</td>
        <td style="font-family: var(--font-mono); color: #059669;">${marginHtml}</td>
        <td>${stockHtml}</td>
        <td>
          <button class="btn btn-sm btn-outline" onclick="editProduct(${p.id})">✏️ Edit</button>
          <button class="btn btn-sm btn-text" style="color: #e11d48;" onclick="deleteProduct(${p.id})">🗑️ Hapus</button>
        </td>
      </tr>
    `;
  }).join('');
}

// ========================================================
// SMART PRICING ASSISTANT & MODAL PRODUK
// ========================================================
function updateProfitBreakdown() {
  const cost = Number(document.getElementById('prod-cost')?.value) || 0;
  const sell = Number(document.getElementById('prod-sell')?.value) || 0;
  const stock = Number(document.getElementById('prod-stock')?.value) || 0;
  const wholesalePrice = Number(document.getElementById('prod-wholesale-price')?.value) || 0;
  const wholesaleQty = Number(document.getElementById('prod-wholesale-qty')?.value) || 0;
  const isBundle = document.getElementById('mode-bundle')?.checked || false;
  const hasCold = document.getElementById('prod-has-cold')?.checked || false;
  const coldPrice = Number(document.getElementById('prod-cold-price')?.value) || 0;

  const margin = sell - cost;
  const marginPct = cost > 0 ? ((margin / cost) * 100) : 0;

  // 1. Margin Rupiah
  const marginEl = document.getElementById('breakdown-margin-rp');
  if (marginEl) {
    marginEl.innerText = (margin >= 0 ? '+' : '') + formatRupiah(margin);
    marginEl.style.color = margin >= 0 ? '#059669' : '#e11d48';
  }

  // 2. Margin Persen
  const pctEl = document.getElementById('breakdown-margin-pct');
  if (pctEl) {
    pctEl.innerText = (marginPct >= 0 ? '+' : '') + marginPct.toFixed(0) + '%';
    pctEl.style.color = marginPct >= 0 ? '#2563eb' : '#e11d48';
  }

  // 3. Status Badge
  const badgeEl = document.getElementById('breakdown-status-badge');
  if (badgeEl) {
    if (sell === 0) {
      badgeEl.className = 'badge-pill badge-neutral';
      badgeEl.innerText = 'Belum Ada Harga Jual';
    } else if (margin < 0) {
      badgeEl.className = 'badge-pill badge-rose';
      badgeEl.innerText = '⚠️ RUGI (Jual < Modal)';
    } else if (margin === 0) {
      badgeEl.className = 'badge-pill badge-amber';
      badgeEl.innerText = 'Balik Modal (0%)';
    } else if (marginPct < 10) {
      badgeEl.className = 'badge-pill badge-amber';
      badgeEl.innerText = 'Untung Tipis (< 10%)';
    } else if (marginPct <= 40) {
      badgeEl.className = 'badge-pill badge-emerald';
      badgeEl.innerText = '✓ Untung Ideal (10% - 40%)';
    } else {
      badgeEl.className = 'badge-pill badge-sapphire';
      badgeEl.innerText = '★ Untung Mantap (> 40%)';
    }
  }

  // 4. Untung Kemasan Grosir (Dus/Renceng)
  const wholesaleRow = document.getElementById('breakdown-wholesale-row');
  const wholesaleMarginEl = document.getElementById('breakdown-wholesale-margin');
  if (wholesaleRow && wholesaleMarginEl) {
    if (isBundle && wholesalePrice > 0 && wholesaleQty > 0) {
      const wCost = cost * wholesaleQty;
      const wMargin = wholesalePrice - wCost;
      wholesaleMarginEl.innerText = (wMargin >= 0 ? '+' : '') + formatRupiah(wMargin);
      wholesaleMarginEl.style.color = wMargin >= 0 ? '#d97706' : '#e11d48';
      wholesaleRow.style.display = 'flex';
    } else {
      wholesaleRow.style.display = 'none';
    }
  }

  // 5. Total Estimasi Untung dari Stok
  const totalProfitEl = document.getElementById('breakdown-total-profit');
  if (totalProfitEl) {
    const totalProfit = margin * stock;
    totalProfitEl.innerText = (totalProfit >= 0 ? '+' : '') + formatRupiah(totalProfit);
    totalProfitEl.style.color = totalProfit >= 0 ? '#059669' : '#e11d48';
  }

  // 6. Hint Untung Varian Dingin
  const coldMarginEl = document.getElementById('lbl-cold-margin');
  if (coldMarginEl) {
    if (hasCold && coldPrice > 0) {
      const cMargin = coldPrice - cost;
      coldMarginEl.innerText = (cMargin >= 0 ? '+' : '') + formatRupiah(cMargin);
      coldMarginEl.style.color = cMargin >= 0 ? '#0284c7' : '#e11d48';
    } else {
      coldMarginEl.innerText = '+Rp 0';
    }
  }
}

// Preset target untung cepat (+500, +1000, +2000, +15%, +20%, +25%)
document.querySelectorAll('.btn-preset-profit').forEach(btn => {
  btn.addEventListener('click', () => {
    const cost = Number(document.getElementById('prod-cost').value) || 0;
    if (cost <= 0) {
      showToast('Ketik harga modal (HPP) terlebih dahulu!', 'warning');
      document.getElementById('prod-cost').focus();
      return;
    }

    let targetSell = 0;
    if (btn.dataset.add) {
      targetSell = cost + Number(btn.dataset.add);
    } else if (btn.dataset.pct) {
      const raw = cost * (1 + Number(btn.dataset.pct) / 100);
      // Dibulatkan ke ratusan rupiah terdekat agar rapi untuk kembalian
      targetSell = Math.round(raw / 100) * 100;
    }

    document.getElementById('prod-sell').value = targetSell;
    updateProfitBreakdown();
  });
});

// Input event listener untuk live update kalkulasi
['prod-cost', 'prod-sell', 'prod-stock', 'prod-wholesale-price', 'prod-wholesale-qty', 'prod-cold-price'].forEach(id => {
  document.getElementById(id)?.addEventListener('input', updateProfitBreakdown);
});

// Pilihan Mode Kulakan (Satuan vs Renceng/Dus)
document.querySelectorAll('input[name="prod-purchase-mode"]').forEach(radio => {
  radio.addEventListener('change', (e) => {
    const isBundle = e.target.value === 'bundle';
    const bundleSec = document.getElementById('bundle-config-section');
    const helperBox = document.getElementById('stock-bundle-helper-box');
    if (bundleSec) bundleSec.style.display = isBundle ? 'block' : 'none';
    if (helperBox) helperBox.style.display = isBundle ? 'block' : 'none';
    updateProfitBreakdown();
  });
});

// Auto kalkulasi modal biji dari harga beli 1 dus/renceng
function calcBundleCostPerPiece() {
  const buyPrice = Number(document.getElementById('prod-bundle-buy-price').value) || 0;
  const qty = Number(document.getElementById('prod-wholesale-qty').value) || 0;
  const helper = document.getElementById('bundle-calc-helper');
  const costLbl = document.getElementById('lbl-calculated-cost');

  if (buyPrice > 0 && qty > 0) {
    const costPerPiece = Math.round(buyPrice / qty);
    document.getElementById('prod-cost').value = costPerPiece;
    if (costLbl) costLbl.innerText = formatRupiah(costPerPiece);
    if (helper) helper.style.display = 'block';
    updateProfitBreakdown();
  } else if (helper) {
    helper.style.display = 'none';
  }
}
document.getElementById('prod-bundle-buy-price')?.addEventListener('input', calcBundleCostPerPiece);
document.getElementById('prod-wholesale-qty')?.addEventListener('input', calcBundleCostPerPiece);

// Sync nama satuan eceran di label modal
document.getElementById('prod-unit')?.addEventListener('input', (e) => {
  const unit = e.target.value.trim() || 'pcs';
  document.querySelectorAll('.lbl-retail-unit').forEach(el => el.innerText = unit);
});

// Tombol kalikan jumlah dus ke stok eceran
document.getElementById('btn-convert-stock-bundles')?.addEventListener('click', () => {
  const bundles = Number(document.getElementById('prod-stock-bundles').value) || 0;
  const qty = Number(document.getElementById('prod-wholesale-qty').value) || 0;
  const unitName = document.getElementById('prod-unit').value.trim() || 'pcs';
  const bundleName = document.getElementById('prod-wholesale-unit').value.trim() || 'dus';

  if (bundles <= 0 || qty <= 0) {
    showToast('Isi jumlah dus dan isi per dus terlebih dahulu!', 'warning');
    return;
  }
  const totalPieces = bundles * qty;
  document.getElementById('prod-stock').value = totalPieces;
  showToast(`✓ Stok dihitung: ${bundles} ${bundleName} × ${qty} = ${totalPieces} ${unitName}`);
  updateProfitBreakdown();
});

// Checkbox varian dingin
document.getElementById('prod-has-cold')?.addEventListener('change', (e) => {
  const coldSec = document.getElementById('cold-config-section');
  if (coldSec) coldSec.style.display = e.target.checked ? 'block' : 'none';
  if (e.target.checked && !document.getElementById('prod-cold-price').value) {
    const sell = Number(document.getElementById('prod-sell').value) || 0;
    if (sell > 0) document.getElementById('prod-cold-price').value = sell + 500;
  }
  updateProfitBreakdown();
});

document.getElementById('btn-quick-cold-plus500')?.addEventListener('click', () => {
  const sell = Number(document.getElementById('prod-sell').value) || 0;
  document.getElementById('prod-cold-price').value = sell + 500;
  updateProfitBreakdown();
});

document.getElementById('btn-quick-cold-plus1000')?.addEventListener('click', () => {
  const sell = Number(document.getElementById('prod-sell').value) || 0;
  document.getElementById('prod-cold-price').value = sell + 1000;
  updateProfitBreakdown();
});

// Auto-detect varian minuman kulkas saat mengetik nama produk
document.getElementById('prod-name')?.addEventListener('input', (e) => {
  const val = e.target.value.trim();
  if (isDrinkOrFridgeProduct({ name: val })) {
    const hasColdCb = document.getElementById('prod-has-cold');
    if (hasColdCb && !hasColdCb.checked) {
      hasColdCb.checked = true;
      const coldSec = document.getElementById('cold-config-section');
      if (coldSec) coldSec.style.display = 'block';
      const sell = Number(document.getElementById('prod-sell').value) || 0;
      if (sell > 0 && !document.getElementById('prod-cold-price').value) {
        document.getElementById('prod-cold-price').value = sell + 500;
      }
    }
    const cat = document.getElementById('prod-category');
    if (cat && cat.value === 'Sembako') {
      cat.value = 'Minuman';
    }
    const unit = document.getElementById('prod-unit');
    if (unit && unit.value === 'pcs') {
      unit.value = 'botol';
      document.querySelectorAll('.lbl-retail-unit').forEach(el => el.innerText = 'botol');
    }
  }
});

// Auto-detect saat kategori dipilih Minuman
document.getElementById('prod-category')?.addEventListener('change', (e) => {
  if (e.target.value.toLowerCase() === 'minuman') {
    const hasColdCb = document.getElementById('prod-has-cold');
    if (hasColdCb && !hasColdCb.checked) {
      hasColdCb.checked = true;
      const coldSec = document.getElementById('cold-config-section');
      if (coldSec) coldSec.style.display = 'block';
      const sell = Number(document.getElementById('prod-sell').value) || 0;
      if (sell > 0 && !document.getElementById('prod-cold-price').value) {
        document.getElementById('prod-cold-price').value = sell + 500;
      }
    }
    const unit = document.getElementById('prod-unit');
    if (unit && unit.value === 'pcs') {
      unit.value = 'botol';
      document.querySelectorAll('.lbl-retail-unit').forEach(el => el.innerText = 'botol');
    }
  }
});

// Tombol scan barcode renceng
document.getElementById('btn-scan-for-wholesale')?.addEventListener('click', () => {
  startCameraScanner('prod-wholesale-barcode');
});

// Tombol buka modal Tambah Produk
document.getElementById('btn-modal-add-product')?.addEventListener('click', () => {
  document.getElementById('modal-product-title').innerText = 'Tambah Produk Sembako';
  document.getElementById('prod-id').value = '';
  document.getElementById('prod-barcode').value = '';
  document.getElementById('prod-name').value = '';
  document.getElementById('prod-category').value = 'Sembako';
  document.getElementById('prod-unit').value = 'pcs';
  document.getElementById('prod-cost').value = '';
  document.getElementById('prod-sell').value = '';
  document.getElementById('prod-stock').value = '10';

  // Reset Mode Beli ke Single
  const modeSingle = document.getElementById('mode-single');
  if (modeSingle) modeSingle.checked = true;
  document.getElementById('bundle-config-section').style.display = 'none';
  document.getElementById('stock-bundle-helper-box').style.display = 'none';
  document.getElementById('prod-wholesale-unit').value = '';
  document.getElementById('prod-wholesale-qty').value = '';
  document.getElementById('prod-bundle-buy-price').value = '';
  document.getElementById('prod-wholesale-price').value = '';
  document.getElementById('prod-wholesale-barcode').value = '';
  document.getElementById('prod-stock-bundles').value = '';
  document.getElementById('bundle-calc-helper').style.display = 'none';

  // Reset Cold Option
  const hasCold = document.getElementById('prod-has-cold');
  if (hasCold) hasCold.checked = false;
  document.getElementById('cold-config-section').style.display = 'none';
  document.getElementById('prod-cold-price').value = '';

  document.querySelectorAll('.lbl-retail-unit').forEach(el => el.innerText = 'pcs');

  updateProfitBreakdown();
  openModal('modal-product');
});

document.getElementById('btn-scan-for-product')?.addEventListener('click', () => {
  startCameraScanner('prod-barcode');
});

document.getElementById('btn-save-product')?.addEventListener('click', async () => {
  const name = document.getElementById('prod-name').value.trim();
  const sell_price = document.getElementById('prod-sell').value;
  if (!name || sell_price === '') return showToast('Nama dan Harga Jual wajib diisi!', 'error');

  const isBundle = document.getElementById('mode-bundle')?.checked || false;
  const hasCold = document.getElementById('prod-has-cold')?.checked || false;

  const payload = {
    id: document.getElementById('prod-id').value || null,
    barcode: document.getElementById('prod-barcode').value.trim() || null,
    name,
    category: document.getElementById('prod-category').value.trim() || 'Sembako',
    unit: document.getElementById('prod-unit').value.trim() || 'pcs',
    cost_price: Number(document.getElementById('prod-cost').value) || 0,
    sell_price: Number(sell_price) || 0,
    cold_price: hasCold ? (Number(document.getElementById('prod-cold-price').value) || 0) : 0,
    stock: Number(document.getElementById('prod-stock').value) || 0,
    wholesale_unit: isBundle ? (document.getElementById('prod-wholesale-unit').value.trim() || 'dus') : null,
    wholesale_qty: isBundle ? (Number(document.getElementById('prod-wholesale-qty').value) || 0) : 0,
    wholesale_price: isBundle ? (Number(document.getElementById('prod-wholesale-price').value) || 0) : 0,
    wholesale_barcode: isBundle ? (document.getElementById('prod-wholesale-barcode').value.trim() || null) : null
  };

  try {
    const res = await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    showToast(result.message || 'Produk tersimpan');
    closeModal('modal-product');
    await loadProductsTable();
    renderPosProducts();
  } catch (err) {
    showToast('Gagal menyimpan produk', 'error');
  }
});

window.editProduct = function(id) {
  const p = state.products.find(item => item.id === id);
  if (!p) return;
  document.getElementById('modal-product-title').innerText = 'Edit Produk Sembako';
  document.getElementById('prod-id').value = p.id;
  document.getElementById('prod-barcode').value = p.barcode || '';
  document.getElementById('prod-name').value = p.name;
  document.getElementById('prod-category').value = p.category;
  document.getElementById('prod-unit').value = p.unit;
  document.getElementById('prod-cost').value = p.cost_price;
  document.getElementById('prod-sell').value = p.sell_price;
  document.getElementById('prod-stock').value = p.stock;

  // Wholesale Mode
  const hasWholesale = Boolean(p.wholesale_qty && p.wholesale_qty > 0);
  if (hasWholesale) {
    document.getElementById('mode-bundle').checked = true;
    document.getElementById('bundle-config-section').style.display = 'block';
    document.getElementById('stock-bundle-helper-box').style.display = 'block';
    document.getElementById('prod-wholesale-unit').value = p.wholesale_unit || '';
    document.getElementById('prod-wholesale-qty').value = p.wholesale_qty || '';
    document.getElementById('prod-wholesale-price').value = p.wholesale_price || '';
    document.getElementById('prod-bundle-buy-price').value = (p.cost_price * p.wholesale_qty) || '';
    document.getElementById('prod-wholesale-barcode').value = p.wholesale_barcode || '';
  } else {
    document.getElementById('mode-single').checked = true;
    document.getElementById('bundle-config-section').style.display = 'none';
    document.getElementById('stock-bundle-helper-box').style.display = 'none';
    document.getElementById('prod-wholesale-unit').value = '';
    document.getElementById('prod-wholesale-qty').value = '';
    document.getElementById('prod-wholesale-price').value = '';
    document.getElementById('prod-bundle-buy-price').value = '';
    document.getElementById('prod-wholesale-barcode').value = '';
  }

  // Cold Option
  const hasCold = Boolean(p.cold_price && p.cold_price > 0);
  document.getElementById('prod-has-cold').checked = hasCold;
  document.getElementById('cold-config-section').style.display = hasCold ? 'block' : 'none';
  document.getElementById('prod-cold-price').value = hasCold ? p.cold_price : '';

  document.querySelectorAll('.lbl-retail-unit').forEach(el => el.innerText = p.unit || 'pcs');

  updateProfitBreakdown();
  openModal('modal-product');
};

window.deleteProduct = async function(id) {
  if (!confirm('Yakin ingin menghapus produk ini?')) return;
  try {
    await fetch(`/api/products/${id}`, { method: 'DELETE' });
    showToast('Produk berhasil dihapus');
    await loadProductsTable();
    renderPosProducts();
  } catch (err) {
    showToast('Gagal menghapus produk', 'error');
  }
};

// ========================================================
// PENGADAAN & KULAKAN
// ========================================================
function populateKulakanProductSelect() {
  const sel = document.getElementById('kulakan-product-select');
  if (!sel) return;
  sel.innerHTML = state.products.map(p => `
    <option value="${p.id}" data-cost="${p.cost_price}">${p.name} (Stok: ${p.stock} ${p.unit})</option>
  `).join('');

  sel.addEventListener('change', () => {
    const opt = sel.options[sel.selectedIndex];
    if (opt) {
      document.getElementById('kulakan-cost-price').value = opt.getAttribute('data-cost');
    }
  });
}

async function loadKulakanTable() {
  try {
    const res = await fetch('/api/purchases');
    const purchases = await res.json();
    const tbody = document.getElementById('tbody-kulakan');

    if (!purchases || purchases.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-box"><span class="empty-emoji">🚚</span><p>Belum ada riwayat faktur kulakan</p></td></tr>`;
      return;
    }

    tbody.innerHTML = purchases.map(p => `
      <tr>
        <td><code style="font-family: var(--font-mono); font-weight:700;">${p.invoice_no}</code></td>
        <td>${new Date(p.created_at).toLocaleDateString('id-ID')}</td>
        <td>${p.supplier_type === 'sales' ? '<span class="badge-pill badge-violet">🚚 Salesman</span>' : '<span class="badge-pill badge-sapphire">📦 Toko Grosir</span>'}</td>
        <td><b>${p.supplier_name}</b></td>
        <td>${p.payment_type === 'tempo' ? '<span class="badge-pill badge-amber">⏳ Tempo</span>' : '<span class="badge-pill badge-emerald">💵 Tunai</span>'}</td>
        <td style="font-family: var(--font-mono);"><b>${formatRupiah(p.total_amount)}</b></td>
        <td><span class="badge-pill ${p.status === 'received' ? 'badge-emerald' : 'badge-amber'}">${p.status.toUpperCase()}</span></td>
        <td>${p.notes || '-'}</td>
      </tr>
    `).join('');
  } catch (err) {
    console.error('Kulakan error', err);
  }
}

document.getElementById('btn-modal-kulakan')?.addEventListener('click', () => {
  openModal('modal-kulakan');
  const sel = document.getElementById('kulakan-product-select');
  if (sel && sel.options.length > 0) {
    document.getElementById('kulakan-cost-price').value = sel.options[0].getAttribute('data-cost') || '';
  }
});

document.getElementById('btn-save-kulakan')?.addEventListener('click', async () => {
  const supplier_name = document.getElementById('kulakan-supplier-name').value.trim();
  const prodId = Number(document.getElementById('kulakan-product-select').value);
  const cost = Number(document.getElementById('kulakan-cost-price').value);
  const qty = Number(document.getElementById('kulakan-qty').value);

  if (!supplier_name || !prodId || cost <= 0 || qty <= 0) {
    return showToast('Lengkapi data kulakan dengan benar!', 'error');
  }

  const selectedProd = state.products.find(p => p.id === prodId);
  const payload = {
    supplier_type: document.getElementById('kulakan-supplier-type').value,
    supplier_name,
    payment_type: document.getElementById('kulakan-payment-type').value,
    due_date: document.getElementById('kulakan-due-date').value || null,
    notes: document.getElementById('kulakan-notes').value.trim(),
    items: [{
      product_id: prodId,
      product_name: selectedProd ? selectedProd.name : 'Produk',
      cost_price: cost,
      qty: qty
    }]
  };

  try {
    const res = await fetch('/api/purchases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    showToast(result.message);
    closeModal('modal-kulakan');
    await loadProducts();
    await loadKulakanTable();
  } catch (err) {
    showToast('Gagal menyimpan kulakan', 'error');
  }
});

// ========================================================
// BUKU KASBON & PIUTANG
// ========================================================
async function loadKasbonTable() {
  try {
    const customerFilter = document.getElementById('kasbon-filter-customer')?.value || 'all';
    const url = customerFilter === 'all' ? '/api/debts' : `/api/debts?customer=${encodeURIComponent(customerFilter)}`;
    const res = await fetch(url);
    const debts = await res.json();
    const tbody = document.getElementById('tbody-kasbon');

    let totalUnpaid = 0;
    if (!debts || debts.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-box"><span class="empty-emoji">🎉</span><p>Tidak ada kasbon aktif! Semua piutang pelanggan lunas</p></td></tr>`;
      document.getElementById('kasbon-total-unpaid-badge').innerHTML = `Belum Lunas: <b>Rp 0</b>`;
      return;
    }

    tbody.innerHTML = debts.map(d => {
      totalUnpaid += d.remaining_amount;
      const statusBadge = d.status === 'paid' 
        ? '<span class="badge-pill badge-emerald">✅ Lunas</span>' 
        : (d.status === 'partial' ? '<span class="badge-pill badge-amber">⏳ Dicicil</span>' : '<span class="badge-pill badge-rose">⚠️ Belum Bayar</span>');

      return `
        <tr>
          <td><b>${d.customer_name}</b></td>
          <td>${d.phone || '-'}</td>
          <td>${new Date(d.created_at).toLocaleDateString('id-ID')}</td>
          <td style="font-family: var(--font-mono);">${formatRupiah(d.total_amount)}</td>
          <td style="font-family: var(--font-mono); color: #059669;">${formatRupiah(d.paid_amount)}</td>
          <td style="font-family: var(--font-mono);"><b style="color: #e11d48;">${formatRupiah(d.remaining_amount)}</b></td>
          <td>${statusBadge}</td>
          <td>${d.due_date ? new Date(d.due_date).toLocaleDateString('id-ID') : '-'}</td>
          <td>
            ${d.remaining_amount > 0 
              ? `<button class="btn btn-sm btn-emerald" onclick="openPayDebtModal(${d.id}, '${d.customer_name}', ${d.remaining_amount})">💵 Bayar</button>` 
              : '<span class="badge-pill badge-emerald">✅ Lunas</span>'}
          </td>
        </tr>
      `;
    }).join('');

    document.getElementById('kasbon-total-unpaid-badge').innerHTML = `
      ⏳ Belum Lunas: <b>${formatRupiah(totalUnpaid)}</b>
    `;
  } catch (err) {
    console.error('Kasbon error', err);
  }
}

document.getElementById('kasbon-filter-customer')?.addEventListener('change', loadKasbonTable);

window.openPayDebtModal = function(id, name, remaining) {
  document.getElementById('pay-debt-id').value = id;
  document.getElementById('pay-debt-name').innerText = name;
  document.getElementById('pay-debt-remaining').innerText = formatRupiah(remaining);
  document.getElementById('pay-debt-amount').value = remaining;
  document.getElementById('pay-debt-notes').value = 'Bayar lunas';
  openModal('modal-pay-debt');
};

document.getElementById('btn-confirm-pay-debt')?.addEventListener('click', async () => {
  const debtId = document.getElementById('pay-debt-id').value;
  const amount = Number(document.getElementById('pay-debt-amount').value);
  const notes = document.getElementById('pay-debt-notes').value.trim();

  if (!amount || amount <= 0) return showToast('Nominal pembayaran tidak valid!', 'error');

  try {
    const res = await fetch(`/api/debts/${debtId}/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount, notes })
    });
    const result = await res.json();
    showToast(result.message);
    closeModal('modal-pay-debt');
    await loadKasbonTable();
    await refreshDashboardSummary();
    loadRegisteredCustomers();
  } catch (err) {
    showToast('Gagal mencatat pembayaran kasbon', 'error');
  }
});

// ========================================================
// LAPORAN KEUANGAN & LABA BERSIH
// ========================================================
async function loadReports() {
  const period = document.getElementById('report-period-select').value;
  try {
    const res = await fetch(`/api/dashboard?period=${period}`);
    const data = await res.json();

    document.getElementById('rep-omzet-warung').innerText = formatRupiah(data.warung.total_omzet);
    document.getElementById('rep-laba-kotor-warung').innerText = formatRupiah(data.warung.gross_profit);
    document.getElementById('rep-prive-warung').innerText = formatRupiah(data.warung.prive_cost);
    document.getElementById('rep-fee-brilink').innerText = formatRupiah(data.brilink.total_net_fee);
    
    const totalPenghasilan = (data.warung.gross_profit - data.warung.total_expense) + data.brilink.total_net_fee;
    document.getElementById('rep-total-penghasilan').innerText = formatRupiah(totalPenghasilan);

    await loadExpensesTable();
  } catch (err) {
    console.error('Report load error', err);
  }
}

document.getElementById('report-period-select')?.addEventListener('change', loadReports);

async function loadExpensesTable() {
  try {
    const res = await fetch('/api/expenses');
    const expenses = await res.json();
    const tbody = document.getElementById('tbody-expenses');
    if (!expenses || expenses.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-box"><span class="empty-emoji">💡</span><p>Belum ada catatan biaya operasional</p></td></tr>`;
      return;
    }
    tbody.innerHTML = expenses.map(e => `
      <tr>
        <td>${new Date(e.created_at).toLocaleDateString('id-ID')}</td>
        <td><span class="badge-pill badge-violet">${e.category}</span></td>
        <td>${e.description || '-'}</td>
        <td style="font-family: var(--font-mono);"><b style="color: #e11d48;">${formatRupiah(e.amount)}</b></td>
      </tr>
    `).join('');
  } catch (e) {
    console.error(e);
  }
}

document.getElementById('btn-modal-expense')?.addEventListener('click', () => {
  openModal('modal-expense');
});

document.getElementById('btn-save-expense')?.addEventListener('click', async () => {
  const amount = Number(document.getElementById('exp-amount').value);
  if (!amount || amount <= 0) return showToast('Nominal biaya harus diisi!', 'error');

  const payload = {
    category: document.getElementById('exp-category').value,
    amount,
    description: document.getElementById('exp-desc').value.trim()
  };

  try {
    await fetch('/api/expenses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    showToast('Biaya operasional berhasil dicatat');
    closeModal('modal-expense');
    await loadReports();
    await refreshDashboardSummary();
  } catch (err) {
    showToast('Gagal menyimpan biaya', 'error');
  }
});

function downloadExcel() {
  window.location.href = '/api/export/excel';
}
document.getElementById('btn-export-excel')?.addEventListener('click', downloadExcel);
document.getElementById('btn-export-excel-2')?.addEventListener('click', downloadExcel);

// ========================================================
// MODAL CONTROLS
// ========================================================
function openModal(id) {
  const m = document.getElementById(id);
  if (m) m.classList.add('active');
}

function closeModal(id) {
  const m = document.getElementById(id);
  if (m) m.classList.remove('active');
}

document.querySelectorAll('[data-close]').forEach(btn => {
  btn.addEventListener('click', () => {
    closeModal(btn.getAttribute('data-close'));
  });
});

document.querySelectorAll('.modal-layer').forEach(m => {
  m.addEventListener('click', (e) => {
    if (e.target === m) {
      if (m.id === 'modal-scanner') stopCameraScanner();
      m.classList.remove('active');
    }
  });
});

// ========================================================
// INITIALIZATION
// ========================================================
window.addEventListener('DOMContentLoaded', async () => {
  initTabs();
  initSalesHistory();
  await loadProducts();
  await refreshDashboardSummary();
  loadRegisteredCustomers();
  await loadSalesHistory();
});
