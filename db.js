const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const dbPath = path.join(__dirname, 'warung.db');
const db = new DatabaseSync(dbPath);

// Initialize Tables
function initDatabase() {
  db.exec(`
    PRAGMA foreign_keys = ON;

    -- 1. Produk Warung
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      barcode TEXT UNIQUE,
      name TEXT NOT NULL,
      category TEXT DEFAULT 'Sembako',
      cost_price INTEGER NOT NULL DEFAULT 0,  -- Harga Modal (HPP)
      sell_price INTEGER NOT NULL DEFAULT 0,  -- Harga Jual
      stock INTEGER NOT NULL DEFAULT 0,
      unit TEXT DEFAULT 'pcs',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- 2. Transaksi Penjualan Warung
    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT UNIQUE NOT NULL,
      type TEXT NOT NULL, -- 'cash' (Tunai), 'kasbon' (Hutang Pelanggan), 'prive' (Konsumsi Sendiri)
      customer_name TEXT DEFAULT 'Pelanggan Tunai',
      total_cost INTEGER NOT NULL DEFAULT 0,     -- Total Modal (HPP)
      total_revenue INTEGER NOT NULL DEFAULT 0,  -- Total Harga Jual (Rp 0 jika Prive)
      profit INTEGER NOT NULL DEFAULT 0,         -- Revenue - Cost (Rp 0 / Minus jika Prive)
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- 3. Detail Item Penjualan
    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      cost_price INTEGER NOT NULL,
      sell_price INTEGER NOT NULL,
      qty INTEGER NOT NULL,
      subtotal_cost INTEGER NOT NULL,
      subtotal_price INTEGER NOT NULL,
      FOREIGN KEY (sale_id) REFERENCES sales (id) ON DELETE CASCADE
    );

    -- 4. Kasbon / Piutang Pelanggan
    CREATE TABLE IF NOT EXISTS debts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER,
      customer_name TEXT NOT NULL,
      phone TEXT,
      total_amount INTEGER NOT NULL,
      paid_amount INTEGER DEFAULT 0,
      remaining_amount INTEGER NOT NULL,
      status TEXT DEFAULT 'unpaid', -- 'unpaid', 'partial', 'paid'
      due_date DATE,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (sale_id) REFERENCES sales (id) ON DELETE SET NULL
    );

    -- 5. Riwayat Pembayaran Kasbon
    CREATE TABLE IF NOT EXISTS debt_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      debt_id INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      payment_date DATETIME DEFAULT CURRENT_TIMESTAMP,
      notes TEXT,
      FOREIGN KEY (debt_id) REFERENCES debts (id) ON DELETE CASCADE
    );

    -- 6. Kulakan / Pembelian Stok
    CREATE TABLE IF NOT EXISTS purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT UNIQUE NOT NULL,
      supplier_type TEXT NOT NULL, -- 'sales' (Salesman Distributor), 'toko_luar' (Belanja di Toko Lain/Grosir)
      supplier_name TEXT NOT NULL,
      payment_type TEXT NOT NULL,  -- 'cash', 'tempo'
      due_date DATE,
      total_amount INTEGER NOT NULL DEFAULT 0,
      status TEXT DEFAULT 'paid',   -- 'paid', 'unpaid'
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- 7. Detail Item Kulakan
    CREATE TABLE IF NOT EXISTS purchase_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_id INTEGER NOT NULL,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      cost_price INTEGER NOT NULL,
      qty INTEGER NOT NULL,
      subtotal INTEGER NOT NULL,
      FOREIGN KEY (purchase_id) REFERENCES purchases (id) ON DELETE CASCADE
    );

    -- 8. Dompet & Saldo BRILink
    CREATE TABLE IF NOT EXISTS brilink_wallets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet_code TEXT UNIQUE NOT NULL, -- 'rekening_bri' (Saldo Digital), 'kas_tunai' (Uang Fisik Laci)
      name TEXT NOT NULL,
      balance INTEGER NOT NULL DEFAULT 0,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- 9. Transaksi BRILink
    CREATE TABLE IF NOT EXISTS brilink_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tx_no TEXT UNIQUE NOT NULL,
      tx_type TEXT NOT NULL, -- 'tarik_tunai', 'transfer', 'topup', 'tagihan', 'lainnya'
      customer_name TEXT NOT NULL,
      nominal INTEGER NOT NULL,        -- Nominal pokok uang yang ditarik/ditransfer
      fee_customer INTEGER NOT NULL,   -- Biaya admin yang dipungut dari nasabah (misal: 5.000)
      fee_bank INTEGER DEFAULT 0,      -- Biaya resmi potong saldo bank jika ada (misal: 1.000)
      net_fee INTEGER NOT NULL,        -- fee_customer - fee_bank (Keuntungan Murni)
      bank_target TEXT,                -- 'BRI', 'BCA', 'Mandiri', 'Dana', 'PLN', dll
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    -- 10. Pengeluaran Operasional Warung
    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL, -- 'Listrik', 'Kantong Kresek', 'Transport Kulakan', 'Lain-lain'
      amount INTEGER NOT NULL,
      description TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Inisialisasi Saldo Awal BRILink jika belum ada
  const countWallets = db.prepare('SELECT COUNT(*) as cnt FROM brilink_wallets').get().cnt;
  if (countWallets === 0) {
    db.prepare(`
      INSERT INTO brilink_wallets (wallet_code, name, balance) VALUES 
      ('rekening_bri', 'Saldo Rekening Bank BRI (Digital)', 5000000),
      ('kas_tunai', 'Uang Kas Tunai BRILink (Laci Fisik)', 5000000)
    `).run();
  }

  // Auto-migrasi Kolom Multi-Satuan (Renceng, Dus, Pak vs Eceran)
  const productCols = db.prepare(`PRAGMA table_info(products)`).all().map(c => c.name);
  if (!productCols.includes('wholesale_unit')) {
    db.exec(`ALTER TABLE products ADD COLUMN wholesale_unit TEXT;`);
  }
  if (!productCols.includes('wholesale_qty')) {
    db.exec(`ALTER TABLE products ADD COLUMN wholesale_qty INTEGER DEFAULT 0;`);
  }
  if (!productCols.includes('wholesale_price')) {
    db.exec(`ALTER TABLE products ADD COLUMN wholesale_price INTEGER DEFAULT 0;`);
  }
  if (!productCols.includes('wholesale_barcode')) {
    db.exec(`ALTER TABLE products ADD COLUMN wholesale_barcode TEXT;`);
  }
  if (!productCols.includes('cold_price')) {
    db.exec(`ALTER TABLE products ADD COLUMN cold_price INTEGER DEFAULT 0;`);
  }

  const saleItemCols = db.prepare(`PRAGMA table_info(sale_items)`).all().map(c => c.name);
  if (!saleItemCols.includes('unit_type')) {
    db.exec(`ALTER TABLE sale_items ADD COLUMN unit_type TEXT DEFAULT 'retail';`);
  }
  if (!saleItemCols.includes('unit_name')) {
    db.exec(`ALTER TABLE sale_items ADD COLUMN unit_name TEXT DEFAULT 'pcs';`);
  }
  if (!saleItemCols.includes('conversion_qty')) {
    db.exec(`ALTER TABLE sale_items ADD COLUMN conversion_qty INTEGER DEFAULT 1;`);
  }
  if (!saleItemCols.includes('is_cold')) {
    db.exec(`ALTER TABLE sale_items ADD COLUMN is_cold INTEGER DEFAULT 0;`);
  }

  // Tambahkan contoh minuman dingin jika belum ada produk kategori Minuman
  const drinkCheck = db.prepare(`SELECT id FROM products WHERE category = 'Minuman' LIMIT 1`).get();
  if (!drinkCheck) {
    db.prepare(`
      INSERT INTO products (barcode, name, category, cost_price, sell_price, cold_price, stock, unit, wholesale_unit, wholesale_qty, wholesale_price)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('8996001414018', 'Teh Pucuk Harum 350ml', 'Minuman', 2800, 3500, 4000, 24, 'botol', 'dus', 24, 72000);
  }

  // Konversi otomatis data Kopi Kapal Api agar langsung memiliki satuan renceng & eceran
  const kapalApi = db.prepare('SELECT * FROM products WHERE id = 6').get();
  if (kapalApi && kapalApi.unit === 'renceng' && (!kapalApi.wholesale_qty || kapalApi.wholesale_qty === 0)) {
    db.prepare(`
      UPDATE products 
      SET name = 'Kopi Kapal Api Spesial Mix',
          unit = 'sachet',
          cost_price = 1300,
          sell_price = 1500,
          stock = ?,
          wholesale_unit = 'renceng',
          wholesale_qty = 10,
          wholesale_price = 14000
      WHERE id = 6
    `).run(kapalApi.stock * 10);
  }

  // Inisialisasi Produk Contoh Sembako jika kosong
  const countProducts = db.prepare('SELECT COUNT(*) as cnt FROM products').get().cnt;
  if (countProducts === 0) {
    const sampleProducts = [
      { barcode: '8998866200224', name: 'Minyak Goreng 1 Liter', category: 'Minyak', cost: 14000, sell: 16500, stock: 24, unit: 'pouch' },
      { barcode: '8999999056230', name: 'Beras Medium 5 Kg', category: 'Beras', cost: 68000, sell: 74000, stock: 15, unit: 'karung' },
      { barcode: '089686010118', name: 'Indomie Goreng Original', category: 'Mie Instan', cost: 2800, sell: 3500, stock: 80, unit: 'bungkus' },
      { barcode: '8996001304128', name: 'Telur Ayam 1 Kg', category: 'Sembako', cost: 26000, sell: 29000, stock: 30, unit: 'kg' },
      { barcode: '8992772010123', name: 'Gula Pasir 1 Kg', category: 'Sembako', cost: 15500, sell: 18000, stock: 20, unit: 'kg' },
      { barcode: '8991001100122', name: 'Kopi Kapal Api Spesial Mix (1 Renceng)', category: 'Kopi', cost: 13000, sell: 15000, stock: 12, unit: 'renceng' },
      { barcode: '8999999034238', name: 'Sabun Sunlight Jeruk Nipis 210ml', category: 'Sabun', cost: 4500, sell: 5500, stock: 25, unit: 'pouch' }
    ];

    const insertStmt = db.prepare(`
      INSERT INTO products (barcode, name, category, cost_price, sell_price, stock, unit)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    for (const p of sampleProducts) {
      insertStmt.run(p.barcode, p.name, p.category, p.cost, p.sell, p.stock, p.unit);
    }
  }
}

// Inisialisasi DB saat modul di-load
initDatabase();

module.exports = {
  db,
  all: (sql, params = []) => db.prepare(sql).all(...params),
  get: (sql, params = []) => db.prepare(sql).get(...params),
  run: (sql, params = []) => db.prepare(sql).run(...params)
};

