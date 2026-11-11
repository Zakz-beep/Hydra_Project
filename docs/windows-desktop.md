# VRP Desktop for Windows

UI tahap pertama, 3 Oktober 2026. Aplikasi ini berjalan di Electron 44.5.1 dengan halaman pembuka sendiri. Browser tetap memakai terminal/dashboard yang sudah ada.

## Menjalankan

Di mesin ini dependency frontend dan runtime Electron sudah terpasang. Buka `start_desktop.cmd` dari root proyek, atau:

```powershell
cd desktop
npm start
```

Untuk checkout baru:

```powershell
cd vrp-claude
npm install
npm run build
cd ../desktop
npm install
npm start
```

Electron memakai renderer lokal `http://127.0.0.1:3000/desktop`. Ia memakai ulang server yang sudah menyediakan halaman VRP Desktop. Jika belum ada, ia menjalankan Next.js sendiri: production jika `.next/BUILD_ID` tersedia, dev jika belum dibuild. Setelah mengubah frontend yang sudah dibuild, jalankan `npm run build` lagi dan restart server/aplikasi. Konflik port atau renderer gagal start menampilkan dialog error native.

API riset mengikuti launcher proyek. Untuk data lima modul ini, gunakan launcher dengan layanan yang diperlukan:

```powershell
python start_dashboard.py --only greeks,correlation,beta,dispersion,next
```

Chart memakai proxy Chart Studio yang sudah ada. Dependency Python/provider tetap mengikuti [launcher guide](start-dashboard.md). Electron sendiri tidak memasang dependency Python atau menjalankan analisis otomatis.

## UI dan alur

- Tab bar, area drag jendela, minimize, maximize/restore, dan close adalah kontrol Electron nyata.
- New tab dan tombol plus membuka launcher. Daftar kiri berisi Chart, The Greeks, Correlations, Beta, dan Dispersion. Setiap modul membuka tab aplikasi; judul tab berpindah workspace dan tombol close menutupnya.
- Create new layout dan kartu layout membuka chart di tab yang sama dengan shell. Search, sort, favorite, rename, duplicate, dan delete memakai komponen Supercharts yang telah diverifikasi.
- Module UI memakai dashboard existing tanpa header/controller terminal browser. Ticker Chart/The Greeks dikelola per tab; Correlations/Beta/Dispersion tetap mengelola input dan Run analysis sendiri.
- Hanya workspace aktif yang dimount supaya polling modul tersembunyi tidak terus berjalan. Chart memakai autosave existing; sesi input/hasil riset selain chart belum dipulihkan setelah workspace ditutup/dipindah.
- Data layout tersimpan di profil Electron, terpisah dari profil Chrome/Edge. Tidak ada impor otomatis layout browser.
- Route `/desktop` juga dapat dipreview di browser; kontrol jendela native hanya muncul jika preload Electron tersedia.
- Chart desktop memakai satu toolbar atas, grup drawing kiri, toolbar drawing cepat dan rail panel kanan. Watchlist, indikator, object tree dan data provenance dibuka sesuai kebutuhan; editor Python ditutup pada pembukaan.
- Kanvas awal terang dengan candle biru/hitam, volume dan price/time scale. Chart settings mengubah warna/grid/candle; tema kanvas tidak mengubah chrome desktop yang tetap gelap.
- Trendline, ray, horizontal/vertical line, rectangle, Fibonacci, brush, text, measure dan long/short position memakai drawing engine existing. Hide, lock, hapus unlocked, undo/redo dan autosave tersedia. Long/short adalah anotasi target/stop, bukan order broker.
- Rentang 1D/5D/1M/3M/6M/1Y/All mengubah viewport dalam bar yang sudah dimuat. Rentang lebih panjang menampilkan batas loaded history; tombol tidak membeli atau mengarang history.
- Indicator picker memakai template existing, termasuk file template lokal. Indikator baru dihitung setelah Run eksplisit di Python Studio. Bar replay tetap replay full-bar, bukan tick reconstruction.

Ini versi development Windows yang dapat dijalankan dari checkout proyek. Installer distribusi mandiri, auto-update, custom app icon, restore tab sesi, dan backend bundling belum menjadi bagian tahap UI ini.

## Batas akses native

Renderer memakai `contextIsolation: true`, `nodeIntegration: false`, dan `sandbox: true`. Preload hanya mengekspos minimize, toggleMaximize, close, serta nama platform. IPC memvalidasi window, main frame, origin loopback dan route. Popup, navigasi keluar halaman desktop, redirect eksternal, dan permintaan permission diblokir. Saat keluar, aplikasi hanya menghentikan proses frontend yang ia mulai sendiri beserta anak prosesnya; server existing tetap berjalan.

Implementasi mengikuti dokumentasi resmi [Electron security](https://www.electronjs.org/docs/latest/tutorial/security) dan [custom title bar](https://www.electronjs.org/docs/latest/tutorial/custom-title-bar).

## Design Read

Arah dari pengguna: opening layout seperti screenshot TradingView Desktop, berbeda dari browser, dengan lima modul yang disebutkan. ENERGY 1 / RHYTHM 2 / MOTION 1, antislop During dari pilihan sesi.

- Chrome graphite mengikuti screenshot; kanvas terang membuat candle dan drawing mudah dibaca. Tidak ada gradient atau ilustrasi dekoratif.
- Daftar modul tetap di kiri karena pengguna memilih lima alat yang sama; bagian kanan berisi layout pengguna dan tombol Create new layout sebagai focal point.
- Tab tipis menandai workspace aktif; rail chart menempatkan drawing dan panel di kedua sisi agar area harga mendapat ruang terbesar.
- Satu toolbar menghapus header bertumpuk; Python dan panel riset tambahan dibuka lewat More agar pembukaan fokus pada chart.
- Arial untuk chrome/launcher, mono untuk OHLC/ticker/data. Gutter 40px dan gap 16px memisahkan kontrol/layout tanpa section marketing.
- Radius 4–8px membedakan menu, kontrol dan layout. Accent biru hanya untuk fokus/selection; feedback tidak menggeser posisi elemen dan reduced motion menghentikan transisi.
- Drawing yang tampak pada screenshot referensi tersedia sebagai alat manual. App tidak memasang zona/session overlay dari harga atau contoh buatan.

Struktur chart merujuk dokumentasi resmi TradingView: [UI elements](https://www.tradingview.com/charting-library-docs/latest/ui_elements/), [drawing toolbar](https://www.tradingview.com/charting-library-docs/latest/ui_elements/drawings/), dan [toolbars](https://www.tradingview.com/charting-library-docs/latest/ui_elements/Toolbars/). Implementasi tetap memakai engine Lightweight Charts proyek; rentang mengikuti [TimeScale API](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/ITimeScaleApi), dengan batas bar yang tersedia. Ini UI/alat proyek sendiri, bukan integrasi licensed Advanced Charts atau seluruh fitur TradingView.

Hasil verifikasi redesign dan gate: [Windows desktop redesign verification](windows-desktop-redesign-verification.md). Catatan tahap awal dipertahankan di [verification sebelumnya](windows-desktop-verification.md).
