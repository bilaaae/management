const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const dbHelper = require('./db.js');
const db = dbHelper.db;

const HTTP_PORT = 3000;
const HTTPS_PORT = 3443;
const PUBLIC_DIR = path.join(__dirname, 'public');

// Helper to parse JSON body
function getRequestBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk.toString(); });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

// Helper to send JSON response
function sendJSON(res, data, statusCode = 200) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(data));
}

// Helper to get local IP addresses for easy mobile access
function getLocalIPs() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push(iface.address);
      }
    }
  }
  return addresses;
}

// Generate Invoice / Tx Number
function generateCode(prefix) {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomStr = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${dateStr}-${randomStr}`;
}

// Request Handler for both HTTP and HTTPS
async function handleRequest(req, res) {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;
  const method = req.method;

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  try {
    // 1. DASHBOARD SUMMARY
    if (pathname === '/api/dashboard' && method === 'GET') {
      const period = parsedUrl.searchParams.get('period') || 'today';
      let dateFilter = "";
      if (period === 'today') {
        dateFilter = "date(created_at, 'localtime') = date('now', 'localtime')";
      } else if (period === 'this_month') {
        dateFilter = "strftime('%Y-%m', created_at, 'localtime') = strftime('%Y-%m', 'now', 'localtime')";
      } else {
        dateFilter = "1=1";
      }

      const salesStats = db.prepare(`
        SELECT 
          COALESCE(SUM(CASE WHEN type = 'cash' THEN total_revenue ELSE 0 END), 0) as cash_omzet,
          COALESCE(SUM(CASE WHEN type = 'kasbon' THEN total_revenue ELSE 0 END), 0) as kasbon_omzet,
          COALESCE(SUM(CASE WHEN type IN ('cash', 'kasbon') THEN total_revenue ELSE 0 END), 0) as total_omzet,
          COALESCE(SUM(CASE WHEN type IN ('cash', 'kasbon') THEN total_cost ELSE 0 END), 0) as total_cost,
          COALESCE(SUM(CASE WHEN type IN ('cash', 'kasbon') THEN profit ELSE 0 END), 0) as gross_profit,
          COALESCE(SUM(CASE WHEN type = 'prive' THEN total_cost ELSE 0 END), 0) as prive_cost,
          COUNT(CASE WHEN type IN ('cash', 'kasbon') THEN 1 END) as tx_count,
          COUNT(CASE WHEN type = 'prive' THEN 1 END) as prive_count
        FROM sales
        WHERE ${dateFilter}
      `).get();

      const expenseStat = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) as total_expense
        FROM expenses
        WHERE ${dateFilter}
      `).get();

      const totalUnpaidDebts = db.prepare(`
        SELECT COALESCE(SUM(remaining_amount), 0) as total_unpaid_debts
        FROM debts
        WHERE status != 'paid'
      `).get();

      const brilinkStats = db.prepare(`
        SELECT 
          COALESCE(SUM(nominal), 0) as total_volume,
          COALESCE(SUM(net_fee), 0) as total_net_fee,
          COUNT(*) as tx_count
        FROM brilink_transactions
        WHERE ${dateFilter}
      `).get();

      const wallets = db.prepare(`SELECT * FROM brilink_wallets`).all();
      const rekeningBRI = wallets.find(w => w.wallet_code === 'rekening_bri')?.balance || 0;
      const kasTunaiBRILink = wallets.find(w => w.wallet_code === 'kas_tunai')?.balance || 0;
      const totalAsetBRILink = rekeningBRI + kasTunaiBRILink;

      const netCashProfit = salesStats.gross_profit - salesStats.prive_cost - expenseStat.total_expense;
      const combinedEarning = (salesStats.gross_profit - expenseStat.total_expense) + brilinkStats.total_net_fee;

      return sendJSON(res, {
        period,
        warung: {
          cash_omzet: salesStats.cash_omzet,
          kasbon_omzet: salesStats.kasbon_omzet,
          total_omzet: salesStats.total_omzet,
          total_cost: salesStats.total_cost,
          gross_profit: salesStats.gross_profit,
          prive_cost: salesStats.prive_cost,
          total_expense: expenseStat.total_expense,
          net_cash_profit: netCashProfit,
          total_unpaid_debts: totalUnpaidDebts.total_unpaid_debts,
          tx_count: salesStats.tx_count,
          prive_count: salesStats.prive_count
        },
        brilink: {
          rekening_bri: rekeningBRI,
          kas_tunai: kasTunaiBRILink,
          total_aset: totalAsetBRILink,
          total_volume: brilinkStats.total_volume,
          total_net_fee: brilinkStats.total_net_fee,
          tx_count: brilinkStats.tx_count
        },
        combined: {
          total_earning: combinedEarning
        }
      });
    }

    // 2. PRODUK WARUNG
    if (pathname === '/api/products' && method === 'GET') {
      const search = parsedUrl.searchParams.get('q');
      const barcode = parsedUrl.searchParams.get('barcode');

      if (barcode) {
        const product = db.prepare('SELECT * FROM products WHERE barcode = ? OR wholesale_barcode = ?').get(barcode, barcode);
        return sendJSON(res, product || null);
      }

      let sql = 'SELECT * FROM products ORDER BY name ASC';
      let params = [];
      if (search) {
        sql = 'SELECT * FROM products WHERE name LIKE ? OR barcode LIKE ? OR wholesale_barcode LIKE ? OR category LIKE ? ORDER BY name ASC';
        params = [`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`];
      }

      const products = db.prepare(sql).all(...params);
      return sendJSON(res, products);
    }

    if (pathname === '/api/products' && method === 'POST') {
      const body = await getRequestBody(req);
      const {
        id, barcode, name, category, cost_price, sell_price, stock, unit,
        wholesale_unit, wholesale_qty, wholesale_price, wholesale_barcode, cold_price
      } = body;

      if (!name || sell_price === undefined) {
        return sendJSON(res, { error: 'Nama produk dan harga jual wajib diisi' }, 400);
      }

      if (id) {
        db.prepare(`
          UPDATE products 
          SET barcode = ?, name = ?, category = ?, cost_price = ?, sell_price = ?, stock = ?, unit = ?,
              wholesale_unit = ?, wholesale_qty = ?, wholesale_price = ?, wholesale_barcode = ?, cold_price = ?
          WHERE id = ?
        `).run(
          barcode || null, name, category || 'Sembako',
          cost_price || 0, sell_price || 0, stock || 0, unit || 'pcs',
          wholesale_unit || null, Number(wholesale_qty) || 0, Number(wholesale_price) || 0, wholesale_barcode || null,
          Number(cold_price) || 0,
          id
        );
        return sendJSON(res, { success: true, message: 'Produk berhasil diperbarui' });
      } else {
        const result = db.prepare(`
          INSERT INTO products (barcode, name, category, cost_price, sell_price, stock, unit, wholesale_unit, wholesale_qty, wholesale_price, wholesale_barcode, cold_price)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          barcode || null, name, category || 'Sembako',
          cost_price || 0, sell_price || 0, stock || 0, unit || 'pcs',
          wholesale_unit || null, Number(wholesale_qty) || 0, Number(wholesale_price) || 0, wholesale_barcode || null,
          Number(cold_price) || 0
        );
        return sendJSON(res, { success: true, id: Number(result.lastInsertRowid), message: 'Produk berhasil ditambahkan' });
      }
    }

    if (pathname.startsWith('/api/products/') && method === 'DELETE') {
      const id = pathname.split('/')[3];
      db.prepare('DELETE FROM products WHERE id = ?').run(id);
      return sendJSON(res, { success: true, message: 'Produk berhasil dihapus' });
    }

    if (pathname === '/api/products/quick-cold' && method === 'POST') {
      const body = await getRequestBody(req);
      const { id, cold_price } = body;
      if (!id) {
        return sendJSON(res, { error: 'ID produk wajib diisi' }, 400);
      }
      const price = Number(cold_price) || 0;
      db.prepare(`
        UPDATE products 
        SET cold_price = ?, category = CASE WHEN category = 'Sembako' THEN 'Minuman' ELSE category END
        WHERE id = ?
      `).run(price, id);
      const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      return sendJSON(res, { success: true, product: updated });
    }

    // 3. KASIR POS CHECKOUT
    if (pathname === '/api/pos/checkout' && method === 'POST') {
      const body = await getRequestBody(req);
      const { type, customer_name, items, notes, phone, due_date } = body;

      if (!items || items.length === 0) {
        return sendJSON(res, { error: 'Keranjang belanja masih kosong' }, 400);
      }

      const invoice_no = generateCode(type === 'prive' ? 'PRV' : 'INV');
      let total_cost = 0;
      let total_revenue = 0;

      const resolvedItems = [];
      for (const item of items) {
        const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(item.id);
        if (!prod) continue;

        const qty = Number(item.qty) || 1;
        const isWholesale = item.unit_type === 'wholesale' && Number(prod.wholesale_qty) > 0;
        const isCold = Boolean(item.is_cold && Number(prod.cold_price) > 0);
        const unit_type = isWholesale ? 'wholesale' : (isCold ? 'cold' : 'retail');
        const unit_name = isWholesale ? (prod.wholesale_unit || 'renceng') : (prod.unit || 'pcs');
        const conversion_qty = isWholesale ? Number(prod.wholesale_qty) : 1;

        let sell_price;
        if (isWholesale) {
          sell_price = Number(prod.wholesale_price) || (Number(prod.sell_price) * conversion_qty);
        } else if (isCold) {
          sell_price = Number(prod.cold_price);
        } else {
          sell_price = Number(prod.sell_price);
        }

        const cost_price = isWholesale ? (Number(prod.cost_price) * conversion_qty) : Number(prod.cost_price);

        const subtotal_cost = cost_price * qty;
        const subtotal_price = sell_price * qty;
        const stock_deduct = qty * conversion_qty;

        total_cost += subtotal_cost;
        if (type !== 'prive') {
          total_revenue += subtotal_price;
        }

        const displayName = isCold ? `${prod.name} (Dingin ❄️)` : prod.name;

        resolvedItems.push({
          product_id: prod.id,
          name: displayName,
          unit_type,
          unit_name,
          conversion_qty,
          is_cold: isCold ? 1 : 0,
          cost_price,
          sell_price: type === 'prive' ? cost_price : sell_price,
          qty,
          subtotal_cost,
          subtotal_price: type === 'prive' ? subtotal_cost : subtotal_price,
          stock_deduct
        });
      }

      const profit = type === 'prive' ? 0 : (total_revenue - total_cost);

      const saleResult = db.prepare(`
        INSERT INTO sales (invoice_no, type, customer_name, total_cost, total_revenue, profit, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        invoice_no,
        type,
        customer_name || (type === 'prive' ? 'Konsumsi Sendiri (Pribadi)' : 'Pelanggan Tunai'),
        total_cost,
        total_revenue,
        profit,
        notes || ''
      );

      const sale_id = Number(saleResult.lastInsertRowid);

      const insertItemStmt = db.prepare(`
        INSERT INTO sale_items (sale_id, product_id, product_name, cost_price, sell_price, qty, subtotal_cost, subtotal_price, unit_type, unit_name, conversion_qty, is_cold)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const updateStockStmt = db.prepare(`UPDATE products SET stock = stock - ? WHERE id = ?`);

      for (const item of resolvedItems) {
        insertItemStmt.run(
          sale_id,
          item.product_id,
          item.name,
          item.cost_price,
          item.sell_price,
          item.qty,
          item.subtotal_cost,
          item.subtotal_price,
          item.unit_type,
          item.unit_name,
          item.conversion_qty,
          item.is_cold
        );
        updateStockStmt.run(item.stock_deduct, item.product_id);
      }

      if (type === 'kasbon') {
        db.prepare(`
          INSERT INTO debts (sale_id, customer_name, phone, total_amount, paid_amount, remaining_amount, status, due_date, notes)
          VALUES (?, ?, ?, ?, 0, ?, 'unpaid', ?, ?)
        `).run(
          sale_id,
          customer_name || 'Pelanggan Kasbon',
          phone || '',
          total_revenue,
          total_revenue,
          due_date || null,
          notes || ''
        );
      }

      return sendJSON(res, {
        success: true,
        invoice_no,
        type,
        total_revenue,
        total_cost,
        profit,
        message: type === 'prive' 
          ? 'Pengambilan untuk konsumsi pribadi berhasil dicatat (HPP)' 
          : (type === 'kasbon' ? 'Transaksi kasbon berhasil dicatat' : 'Transaksi tunai berhasil disimpan')
      });
    }

    // 4. RIWAYAT PENJUALAN
    if (pathname === '/api/sales' && method === 'GET') {
      const type = parsedUrl.searchParams.get('type');
      const date = parsedUrl.searchParams.get('date');
      let conditions = [];
      let params = [];

      if (type && type !== 'all') {
        conditions.push('s.type = ?');
        params.push(type);
      }

      if (date && date !== 'all') {
        if (date === 'today') {
          conditions.push("date(s.created_at, 'localtime') = date('now', 'localtime')");
        } else if (date === 'yesterday') {
          conditions.push("date(s.created_at, 'localtime') = date('now', '-1 day', 'localtime')");
        } else {
          conditions.push("date(s.created_at, 'localtime') = ?");
          params.push(date);
        }
      }

      const whereClause = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

      const salesSql = `
        SELECT s.*,
          (SELECT GROUP_CONCAT(si.qty || ' ' || COALESCE(si.unit_name, 'pcs') || ' ' || si.product_name, ', ') FROM sale_items si WHERE si.sale_id = s.id) as items_summary
        FROM sales s
        ${whereClause}
        ORDER BY s.id DESC
        LIMIT 300
      `;
      const sales = db.prepare(salesSql).all(...params);

      // Hitung ringkasan omzet & laba untuk filter tersebut
      const summarySql = `
        SELECT 
          COUNT(*) as total_count,
          COALESCE(SUM(CASE WHEN s.type IN ('cash', 'kasbon') THEN s.total_revenue ELSE 0 END), 0) as total_omzet,
          COALESCE(SUM(s.profit), 0) as total_profit,
          COALESCE(SUM(CASE WHEN s.type = 'prive' THEN s.total_cost ELSE 0 END), 0) as total_prive
        FROM sales s
        ${whereClause}
      `;
      const summary = db.prepare(summarySql).get(...params);

      return sendJSON(res, { sales, summary });
    }

    // Detail 1 Transaksi & Rincian Struk
    if (pathname.startsWith('/api/sales/') && method === 'GET') {
      const saleId = pathname.split('/')[3];
      const sale = db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
      if (!sale) return sendJSON(res, { error: 'Transaksi tidak ditemukan' }, 404);

      const items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(saleId);
      return sendJSON(res, { sale, items });
    }

    // 5. KASBON / PIUTANG
    if (pathname === '/api/debts' && method === 'GET') {
      const customer = parsedUrl.searchParams.get('customer');
      let sql = `
        SELECT d.*, s.invoice_no 
        FROM debts d
        LEFT JOIN sales s ON d.sale_id = s.id
      `;
      let params = [];
      if (customer && customer !== 'all') {
        sql += ' WHERE d.customer_name = ?';
        params.push(customer);
      }
      sql += ' ORDER BY d.id DESC';
      const debts = db.prepare(sql).all(...params);
      return sendJSON(res, debts);
    }

    // Daftar Unik Pelanggan & Instansi Kasbon
    if (pathname === '/api/debts/customers' && method === 'GET') {
      const customers = db.prepare(`
        SELECT 
          customer_name,
          phone,
          COALESCE(SUM(CASE WHEN status != 'paid' THEN remaining_amount ELSE 0 END), 0) as total_unpaid,
          COUNT(*) as total_records
        FROM debts
        WHERE customer_name IS NOT NULL AND TRIM(customer_name) != ''
        GROUP BY customer_name
        ORDER BY customer_name COLLATE NOCASE ASC
      `).all();
      return sendJSON(res, customers);
    }

    // Catat Kasbon Langsung (Manual dari Buku Kasbon)
    if (pathname === '/api/debts' && method === 'POST') {
      const body = await getRequestBody(req);
      const { customer_name, phone, amount, due_date, notes } = body;
      const numAmount = Number(amount) || 0;
      if (!customer_name || numAmount <= 0) {
        return sendJSON(res, { error: 'Nama pembeli dan nominal kasbon wajib diisi' }, 400);
      }

      db.prepare(`
        INSERT INTO debts (sale_id, customer_name, phone, total_amount, paid_amount, remaining_amount, status, due_date, notes)
        VALUES (NULL, ?, ?, ?, 0, ?, 'unpaid', ?, ?)
      `).run(customer_name.trim(), phone || '', numAmount, numAmount, due_date || null, notes || 'Kasbon manual');

      return sendJSON(res, { success: true, message: 'Data kasbon baru berhasil dicatat' });
    }

    if (pathname.startsWith('/api/debts/') && pathname.endsWith('/pay') && method === 'POST') {
      const debtId = pathname.split('/')[3];
      const body = await getRequestBody(req);
      const amount = Number(body.amount) || 0;
      const notes = body.notes || 'Cicilan Kasbon';

      if (amount <= 0) {
        return sendJSON(res, { error: 'Nominal pembayaran tidak valid' }, 400);
      }

      const debt = db.prepare('SELECT * FROM debts WHERE id = ?').get(debtId);
      if (!debt) {
        return sendJSON(res, { error: 'Data kasbon tidak ditemukan' }, 404);
      }

      const newPaid = debt.paid_amount + amount;
      const newRemaining = Math.max(0, debt.total_amount - newPaid);
      const newStatus = newRemaining === 0 ? 'paid' : 'partial';

      db.prepare(`
        UPDATE debts 
        SET paid_amount = ?, remaining_amount = ?, status = ?
        WHERE id = ?
      `).run(newPaid, newRemaining, newStatus, debtId);

      db.prepare(`
        INSERT INTO debt_payments (debt_id, amount, notes)
        VALUES (?, ?, ?)
      `).run(debtId, amount, notes);

      return sendJSON(res, { success: true, message: 'Pembayaran kasbon berhasil dicatat' });
    }

    // 6. KULAKAN / PEMBELIAN
    if (pathname === '/api/purchases' && method === 'GET') {
      const purchases = db.prepare(`SELECT * FROM purchases ORDER BY id DESC LIMIT 100`).all();
      return sendJSON(res, purchases);
    }

    if (pathname === '/api/purchases' && method === 'POST') {
      const body = await getRequestBody(req);
      const { supplier_type, supplier_name, payment_type, due_date, items, notes } = body;

      if (!items || items.length === 0) {
        return sendJSON(res, { error: 'Daftar barang kulakan tidak boleh kosong' }, 400);
      }

      const invoice_no = generateCode('KLK');
      let total_amount = 0;

      for (const item of items) {
        total_amount += (Number(item.cost_price) * Number(item.qty));
      }

      const pResult = db.prepare(`
        INSERT INTO purchases (invoice_no, supplier_type, supplier_name, payment_type, due_date, total_amount, status, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        invoice_no,
        supplier_type || 'sales',
        supplier_name || (supplier_type === 'sales' ? 'Sales Distributor' : 'Toko Grosir'),
        payment_type || 'cash',
        due_date || null,
        total_amount,
        payment_type === 'tempo' ? 'unpaid' : 'paid',
        notes || ''
      );

      const purchase_id = Number(pResult.lastInsertRowid);
      const insertItemStmt = db.prepare(`
        INSERT INTO purchase_items (purchase_id, product_id, product_name, cost_price, qty, subtotal)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const updateProductStmt = db.prepare(`
        UPDATE products 
        SET stock = stock + ?, cost_price = ?
        WHERE id = ?
      `);

      for (const item of items) {
        const qty = Number(item.qty) || 1;
        const cost_price = Number(item.cost_price) || 0;
        const subtotal = qty * cost_price;

        insertItemStmt.run(purchase_id, item.product_id, item.product_name, cost_price, qty, subtotal);
        if (item.product_id) {
          updateProductStmt.run(qty, cost_price, item.product_id);
        }
      }

      return sendJSON(res, { success: true, message: 'Kulakan berhasil disimpan & stok bertambah' });
    }

    // 7. BRILINK
    if (pathname === '/api/brilink' && method === 'GET') {
      const wallets = db.prepare('SELECT * FROM brilink_wallets').all();
      const transactions = db.prepare('SELECT * FROM brilink_transactions ORDER BY id DESC LIMIT 100').all();
      return sendJSON(res, { wallets, transactions });
    }

    if (pathname === '/api/brilink/transaction' && method === 'POST') {
      const body = await getRequestBody(req);
      const { tx_type, customer_name, nominal, fee_customer, fee_bank, bank_target, notes } = body;

      const numNominal = Number(nominal) || 0;
      const numFeeCust = Number(fee_customer) || 0;
      const numFeeBank = Number(fee_bank) || 0;
      const netFee = numFeeCust - numFeeBank;

      if (numNominal <= 0) {
        return sendJSON(res, { error: 'Nominal transaksi tidak boleh kosong' }, 400);
      }

      const tx_no = generateCode('BRI');

      if (tx_type === 'tarik_tunai') {
        db.prepare(`UPDATE brilink_wallets SET balance = balance + ? - ?, updated_at = CURRENT_TIMESTAMP WHERE wallet_code = 'rekening_bri'`)
          .run(numNominal, numFeeBank);
        db.prepare(`UPDATE brilink_wallets SET balance = balance - ? + ?, updated_at = CURRENT_TIMESTAMP WHERE wallet_code = 'kas_tunai'`)
          .run(numNominal, numFeeCust);
      } else {
        db.prepare(`UPDATE brilink_wallets SET balance = balance - ? - ?, updated_at = CURRENT_TIMESTAMP WHERE wallet_code = 'rekening_bri'`)
          .run(numNominal, numFeeBank);
        db.prepare(`UPDATE brilink_wallets SET balance = balance + ? + ?, updated_at = CURRENT_TIMESTAMP WHERE wallet_code = 'kas_tunai'`)
          .run(numNominal, numFeeCust);
      }

      db.prepare(`
        INSERT INTO brilink_transactions (tx_no, tx_type, customer_name, nominal, fee_customer, fee_bank, net_fee, bank_target, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        tx_no,
        tx_type,
        customer_name || 'Nasabah BRILink',
        numNominal,
        numFeeCust,
        numFeeBank,
        netFee,
        bank_target || 'BRI',
        notes || ''
      );

      return sendJSON(res, { success: true, message: `Transaksi ${tx_type} BRILink berhasil disimpan!` });
    }

    if (pathname === '/api/brilink/wallet/adjust' && method === 'POST') {
      const body = await getRequestBody(req);
      const { rekening_bri, kas_tunai } = body;

      if (rekening_bri !== undefined) {
        db.prepare(`UPDATE brilink_wallets SET balance = ?, updated_at = CURRENT_TIMESTAMP WHERE wallet_code = 'rekening_bri'`)
          .run(Number(rekening_bri));
      }
      if (kas_tunai !== undefined) {
        db.prepare(`UPDATE brilink_wallets SET balance = ?, updated_at = CURRENT_TIMESTAMP WHERE wallet_code = 'kas_tunai'`)
          .run(Number(kas_tunai));
      }

      return sendJSON(res, { success: true, message: 'Saldo dompet BRILink berhasil disesuaikan' });
    }

    // 8. PENGELUARAN WARUNG
    if (pathname === '/api/expenses' && method === 'GET') {
      const expenses = db.prepare('SELECT * FROM expenses ORDER BY id DESC LIMIT 100').all();
      return sendJSON(res, expenses);
    }

    if (pathname === '/api/expenses' && method === 'POST') {
      const body = await getRequestBody(req);
      const { category, amount, description } = body;
      db.prepare(`
        INSERT INTO expenses (category, amount, description) VALUES (?, ?, ?)
      `).run(category || 'Lain-lain', Number(amount) || 0, description || '');
      return sendJSON(res, { success: true, message: 'Biaya operasional berhasil dicatat' });
    }

    // 9. EXPORT EXCEL
    if (pathname === '/api/export/excel' && method === 'GET') {
      const sales = db.prepare('SELECT * FROM sales ORDER BY id DESC').all();
      const priveItems = db.prepare(`
        SELECT si.*, s.invoice_no, s.created_at
        FROM sale_items si
        JOIN sales s ON si.sale_id = s.id
        WHERE s.type = 'prive'
        ORDER BY si.id DESC
      `).all();
      const purchases = db.prepare('SELECT * FROM purchases ORDER BY id DESC').all();
      const debts = db.prepare('SELECT * FROM debts ORDER BY id DESC').all();
      const brilinkTxs = db.prepare('SELECT * FROM brilink_transactions ORDER BY id DESC').all();
      const wallets = db.prepare('SELECT * FROM brilink_wallets').all();

      const formatRupiah = (val) => `Rp ${Number(val || 0).toLocaleString('id-ID')}`;

      let html = `
        <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
          <style>
            body { font-family: Calibri, sans-serif; }
            table { border-collapse: collapse; margin-bottom: 30px; width: 100%; }
            th { background-color: #1e3a8a; color: #ffffff; border: 1px solid #cbd5e1; padding: 8px; text-align: left; }
            td { border: 1px solid #cbd5e1; padding: 6px; }
            .section-title { font-size: 16px; font-weight: bold; margin-top: 25px; margin-bottom: 8px; color: #0f172a; }
            .bg-highlight { background-color: #f1f5f9; font-weight: bold; }
            .badge-prive { color: #b45309; font-weight: bold; }
            .badge-brilink { color: #1e40af; font-weight: bold; }
          </style>
        </head>
        <body>
          <h2>LAPORAN KEUANGAN LENGKAP WARUNG & BRILINK</h2>
          <p>Dicetak pada: ${new Date().toLocaleString('id-ID')}</p>

          <div class="section-title">1. POSISI DOMPET & SALDO BRILINK (TERPISAH DARI WARUNG)</div>
          <table>
            <thead><tr><th>Nama Dompet BRILink</th><th>Kode</th><th>Saldo Saat Ini</th></tr></thead>
            <tbody>
              ${wallets.map(w => `<tr><td>${w.name}</td><td>${w.wallet_code}</td><td><b>${formatRupiah(w.balance)}</b></td></tr>`).join('')}
              <tr class="bg-highlight"><td colspan="2">TOTAL ASET BRILINK</td><td><b>${formatRupiah(wallets.reduce((a, b) => a + b.balance, 0))}</b></td></tr>
            </tbody>
          </table>

          <div class="section-title">2. BARANG DIKONSUMSI SENDIRI / KELUARGA (PRIVE / DAPUR)</div>
          <table>
            <thead><tr><th>No Invoice</th><th>Tanggal</th><th>Nama Barang</th><th>Qty</th><th>Harga Modal</th><th>Total Nilai Modal</th></tr></thead>
            <tbody>
              ${priveItems.length === 0 ? '<tr><td colspan="6">Belum ada barang yang dikonsumsi sendiri</td></tr>' : priveItems.map(p => `
                <tr><td>${p.invoice_no}</td><td>${p.created_at}</td><td>${p.product_name}</td><td>${p.qty}</td><td>${formatRupiah(p.cost_price)}</td><td class="badge-prive">${formatRupiah(p.subtotal_cost)}</td></tr>
              `).join('')}
              <tr class="bg-highlight"><td colspan="5">TOTAL BARANG MASUK DAPUR SENDIRI (HPP)</td><td class="badge-prive"><b>${formatRupiah(priveItems.reduce((a, b) => a + b.subtotal_cost, 0))}</b></td></tr>
            </tbody>
          </table>

          <div class="section-title">3. TRANSAKSI PENJUALAN WARUNG (TUNAI, KASBON & PRIVE)</div>
          <table>
            <thead><tr><th>No Invoice</th><th>Tanggal</th><th>Jenis</th><th>Nama Pelanggan</th><th>Total Modal</th><th>Total Omzet</th><th>Laba Bersih</th></tr></thead>
            <tbody>
              ${sales.map(s => `<tr><td>${s.invoice_no}</td><td>${s.created_at}</td><td><b>${s.type.toUpperCase()}</b></td><td>${s.customer_name}</td><td>${formatRupiah(s.total_cost)}</td><td>${formatRupiah(s.total_revenue)}</td><td>${formatRupiah(s.profit)}</td></tr>`).join('')}
            </tbody>
          </table>

          <div class="section-title">4. MUTASI & PENDAPATAN FEE AGEN BRILINK</div>
          <table>
            <thead><tr><th>No Transaksi</th><th>Tanggal</th><th>Jenis</th><th>Nasabah</th><th>Tujuan</th><th>Nominal</th><th>Fee Nasabah</th><th>Biaya Bank</th><th>Keuntungan Bersih</th></tr></thead>
            <tbody>
              ${brilinkTxs.map(b => `<tr><td>${b.tx_no}</td><td>${b.created_at}</td><td><b>${b.tx_type.toUpperCase().replace('_', ' ')}</b></td><td>${b.customer_name}</td><td>${b.bank_target}</td><td>${formatRupiah(b.nominal)}</td><td>${formatRupiah(b.fee_customer)}</td><td>${formatRupiah(b.fee_bank)}</td><td class="badge-brilink"><b>${formatRupiah(b.net_fee)}</b></td></tr>`).join('')}
              <tr class="bg-highlight"><td colspan="8">TOTAL KEUNTUNGAN BERSIH BRILINK (FEE)</td><td class="badge-brilink"><b>${formatRupiah(brilinkTxs.reduce((a, b) => a + b.net_fee, 0))}</b></td></tr>
            </tbody>
          </table>

          <div class="section-title">5. BUKU KASBON / PIUTANG PELANGGAN WARUNG</div>
          <table>
            <thead><tr><th>Nama Pelanggan</th><th>No HP</th><th>Total Hutang</th><th>Sudah Dibayar</th><th>Sisa Hutang</th><th>Status</th><th>Jatuh Tempo</th></tr></thead>
            <tbody>
              ${debts.map(d => `<tr><td><b>${d.customer_name}</b></td><td>${d.phone || '-'}</td><td>${formatRupiah(d.total_amount)}</td><td>${formatRupiah(d.paid_amount)}</td><td><b style="color:red;">${formatRupiah(d.remaining_amount)}</b></td><td>${d.status.toUpperCase()}</td><td>${d.due_date || '-'}</td></tr>`).join('')}
            </tbody>
          </table>

          <div class="section-title">6. RIWAYAT KULAKAN / PENGADAAN BARANG</div>
          <table>
            <thead><tr><th>No Invoice</th><th>Tanggal</th><th>Jenis Supplier</th><th>Nama Supplier / Toko</th><th>Pembayaran</th><th>Total Belanja</th><th>Status</th></tr></thead>
            <tbody>
              ${purchases.map(p => `<tr><td>${p.invoice_no}</td><td>${p.created_at}</td><td>${p.supplier_type === 'sales' ? 'Salesman' : 'Toko Grosir'}</td><td>${p.supplier_name}</td><td>${p.payment_type.toUpperCase()}</td><td>${formatRupiah(p.total_amount)}</td><td>${p.status.toUpperCase()}</td></tr>`).join('')}
            </tbody>
          </table>

        </body>
        </html>
      `;

      res.writeHead(200, {
        'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
        'Content-Disposition': `attachment; filename="Laporan_Warung_dan_BRILink_${new Date().toISOString().slice(0, 10)}.xls"`
      });
      return res.end(html);
    }

    // STATIC FILES
    let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('File Not Found');
      }

      const ext = path.extname(filePath).toLowerCase();
      const mimeTypes = {
        '.html': 'text/html; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.json': 'application/json; charset=utf-8'
      };

      res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });

  } catch (error) {
    console.error('Server error:', error);
    sendJSON(res, { error: error.message || 'Internal Server Error' }, 500);
  }
}

// Start HTTP Server
const httpServer = http.createServer(handleRequest);
httpServer.listen(HTTP_PORT, '0.0.0.0', () => {
  const ips = getLocalIPs();
  console.log('================================================================');
  console.log(' APLIKASI KEUANGAN WARUNG & BRILINK SIAP DIGUNAKAN! ');
  console.log('================================================================');
  console.log(`- Akses di Laptop/Komputer: http://localhost:${HTTP_PORT}`);
  if (ips.length > 0) {
    console.log('\n- Akses di Smartphone (HP) lewat HTTP (Biasa):');
    ips.forEach(ip => console.log(`  http://${ip}:${HTTP_PORT}`));
  }
});

// Start HTTPS Server (untuk membuka akses kamera HP tanpa terblokir browser)
const certPath = path.join(__dirname, 'cert.pem');
const keyPath = path.join(__dirname, 'key.pem');

if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
  try {
    const sslOptions = {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath)
    };
    const httpsServer = https.createServer(sslOptions, handleRequest);
    httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
      const ips = getLocalIPs();
      if (ips.length > 0) {
        console.log('\n- Akses di Smartphone (HP) lewat HTTPS (Kamera Terbuka Otomatis):');
        ips.forEach(ip => console.log(`  https://${ip}:${HTTPS_PORT}`));
        console.log('  (Catatan di HP: Jika muncul peringatan keamanan, klik "Lanjutan" -> "Lanjutkan ke situs")');
      }
      console.log('================================================================\n');
    });
  } catch (sslErr) {
    console.warn('HTTPS startup warning:', sslErr.message);
  }
}
