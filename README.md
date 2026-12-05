# Aplikasi Manajemen Keuangan Warung & Agen BRILink

Aplikasi kasir (POS) dan pembukuan keuangan modern yang dirancang khusus untuk memisahkan keuangan **Warung Sembako** dan **Agen BRILink**, dilengkapi pemindai barcode kamera smartphone (HP), pencatatan kulakan (sales vs toko), buku kasbon pelanggan, dan laporan laba rugi yang dapat diunduh ke Excel.

---

## Fitur Utama

### 1. Pemisahan Keuangan 100% (Warung vs BRILink)
- **Warung Sembako**:
  - Mengelola stok barang fisik & harga modal (HPP).
  - Kas Tunai Warung, Omzet, Laba Kotor, dan Laba Bersih.
- **Agen BRILink**:
  - Dua dompet modal: **Saldo Rekening Bank BRI (Digital)** dan **Uang Kas Tunai Laci (Fisik)**.
  - Simulasi otomatis pergeseran uang saat Tarik Tunai atau Transfer.
  - Keuntungan murni hanya dihitung dari **Fee/Admin**.

### 2. Fitur "Konsumsi Sendiri (Prive)"
- Memungkinkan Anda mengambil sembako untuk kebutuhan dapur rumah (beras, minyak, telur, mie) hanya dengan 1 klik.
- Dihitung seharga **Modal (HPP)** tanpa mengambil keuntungan dari diri sendiri.
- Stok berkurang akurat, uang kas laci tidak terganggu, dan tercatat rapi di laporan bulanan sehingga laba nyata tidak kabur.

### 3. Kasir Barcode dengan Kamera HP
- Buka website dari browser smartphone (Chrome Android / Safari).
- Klik tombol **📷 Scan Barcode**, kamera belakang HP langsung aktif memindai barcode makanan/sembako dengan suara *beep*.
- Tersedia pencarian cepat nama produk & kategori.

### 4. Pembelian / Kulakan (Sales vs Toko Luar)
- Catat pembelian barang dari **Salesman Distributor** (bisa Tempo/Kredit atau Tunai).
- Catat pembelian dari **Toko Grosir Luar** (Tunai).
- Otomatis menambah stok barang dan memperbarui harga modal terbaru.

### 5. Buku Kasbon / Piutang Pelanggan
- Catat nama pelanggan yang berhutang sembako dan tanggal jatuh tempo.
- Mendukung pembayaran cicilan bertahap atau lunas.

### 6. Unduh Laporan Excel / Google Sheets
- Tombol **📊 Unduh Excel** mengunduh file `.xls` yang dapat langsung dibuka di Microsoft Excel atau diunggah ke Google Sheets.
- Berisi rekap terpisah:
  1. Posisi Dompet & Modal BRILink
  2. Rincian Sembako Konsumsi Pribadi (Prive)
  3. Transaksi Penjualan Warung
  4. Mutasi & Fee Transaksi BRILink
  5. Buku Kasbon Pelanggan
  6. Riwayat Kulakan

---

## Cara Menjalankan Aplikasi

### Cara Paling Mudah (1 Klik):
Cukup klik dua kali file **`jalankan_aplikasi.bat`**.

### Atau via Terminal / Command Prompt:
```bash
node server.js
```

### Cara Membuka di Laptop:
Buka browser dan ketik alamat:
`http://localhost:3000`

### Cara Membuka di HP (Untuk Scan Barcode Kamera):
1. Pastikan HP dan Laptop terhubung ke jaringan Wi-Fi yang sama (atau tethering hotspot dari HP).
2. Lihat alamat IP yang muncul di jendela terminal (misalnya: `http://192.168.1.15:3000`).
3. Buka alamat tersebut di browser HP Anda.
4. Anda dapat memilih menu **Add to Home screen** di browser HP agar tampil seperti aplikasi resmi di layar utama HP Anda.

