# Implementation: Windows Electron opening UI

Status: redesign opening dan chart, 3 Oktober 2026. Pengguna meminta aplikasi Electron Windows dengan UI berbeda dari browser dan memperbaiki layout dari nol berdasarkan screenshot TradingView Desktop. Implementasi Supercharts dan Insider Activity sebelumnya dipertahankan di bawah.

- Runtime nyata di `desktop/`, Electron 44.5.1, sandboxed preload untuk tiga aksi jendela. Launcher root `start_desktop.cmd`.
- Renderer dedicated `/desktop`: tab bar, drag area dan kontrol jendela native, launcher dengan daftar lima modul kiri dan saved Supercharts layouts kanan.
- Chart desktop: satu toolbar, grup drawing kiri, toolbar drawing cepat, rail watchlist/studies/objects/data kanan; kanvas awal terang dengan candle biru/hitam. Drawing, indikator/Python, replay, range loaded-history dan pengaturan memakai engine existing.
- Modul memakai renderer existing di dalam shell desktop. Tidak ada perubahan engine/metodologi/provider. Hanya modul aktif dimount; chart layout punya storage sendiri di profil Electron.
- Shared SuperchartsHome mendapat optional tools dan onOpenLayout; browser mempertahankan navigasi/shortcut existing.
- Design Read dan alasan visual di `docs/windows-desktop.md`: ENERGY 1 / RHYTHM 2 / MOTION 1, arah screenshot pengguna, antislop During.
- Dokumen chart TradingView resmi menjadi referensi struktur UI. Design Read, sumber dan batas fitur di `docs/windows-desktop.md`; bukti/gate redesign di `docs/windows-desktop-redesign-verification.md`.
- Tahap ini aplikasi development dari checkout proyek; belum installer mandiri atau bundling Python backend.

---

# Implementation: Supercharts UI

Status: implementasi UI tahap pertama, 3 Oktober 2026. Referensi visual berasal dari screenshot Supercharts yang diberikan pengguna. Catatan implementasi Insider Activity sebelumnya dipertahankan di bawah.

## Scope dan alur

- Nama menu GP berubah dari Chart Studio menjadi **Supercharts**. Kode GP, ticker terminal, link `?view=gp`, dan alias lama tetap berfungsi lewat registry/controller yang sama.
- GP membuka landing: Create new layout, saved layouts, pencarian nama/ticker, sort recent/name, filter favorites, menu rename/duplicate/delete, serta shortcut riset.
- `/supercharts` menyediakan landing mandiri. Memilih atau membuat layout membuka `/supercharts/workspace?layout=...&ticker=...`, dengan tombol kembali ke daftar.
- Workspace memakai Chart Studio yang sudah ada. Setiap layout memiliki key storage sendiri; snapshot sebelumnya `vrp.chart-studio.v1` muncul sebagai layout lama tanpa migrasi atau pelabelan ulang sumber.
- Kartu screener dan heatmap bertanda **UI preview**, membuka penjelasan. Calendar/News masuk Macro Research, Portfolio masuk Risk, Options masuk The Greeks, Volatility masuk Vol Engine, Correlation masuk DCC.
- Belum mencakup engine chart baru, screener/heatmap data, sinkronisasi akun/cloud, atau grid multi-chart. Tidak ada layout/quote contoh yang dipasang sebagai data pengguna.

## Keputusan visual (antislop During)

Design Read: landing chart untuk pengguna riset pasar, memakai referensi gelap yang diminta; ENERGY 1 / RHYTHM 2 / MOTION 1.

- Warna hitam dan abu-abu mengikuti screenshot dan konteks workspace chart; warna hanya menandai favorite, fokus, dan pemisah dua bagian.
- Garis cahaya cyan/violet dibatasi ke batas section untuk membedakan layout pengguna dari shortcut riset, sesuai referensi, bukan latar seluruh halaman.
- Layout kecil di atas dan tile bergambar di bawah membedakan aksi utama membuka chart dari navigasi riset; grid tile seragam karena shortcut setara dalam hierarki.
- Arial/sans mengikuti keterbacaan referensi; ticker memakai mono agar sesuai dashboard.
- Ruang lebih besar antarseksi memisahkan dua tugas; padding turun di mobile agar create/search tetap dekat.
- Ikon calendar/news/portfolio/chart/globe menjelaskan tujuan; star hanya untuk favorite; panah hanya memberi arah navigasi.
- Artwork tile adalah ilustrasi dekoratif, `aria-hidden`, bukan snapshot pasar atau metrik.
- Border kontrol memiliki kontras terukur, target sentuh minimal 44px, focus visible, dialog native dengan Escape dan pengembalian fokus.
- Hover hanya memberi feedback tombol; reduced-motion mematikan perpindahan. Tidak ada animasi loop.

## Verifikasi

Registry tests, TypeScript, build dan click-through browser desktop/mobile dijalankan sebelum penyerahan. Bukti gate antislop dan hasil aktual dicatat di `docs/supercharts-ui-verification.md` setelah pengujian selesai.

---

# Implementation: Insider Activity Dashboard (LuxAlgo)

Status: MVP diimplementasikan dan diuji 26 September 2026. Rincian hasil dan batas yang masih tersisa ada di bawah; bagian rancangan berikutnya dipertahankan sebagai dasar keputusan.

## Hasil implementasi

Modul `INS` kini terdaftar pada terminal dan membuka dashboard Insider Activity untuk ticker aktif. Backend FastAPI `insider` di port 8017 memakai DB SQLite terpisah, capture sumber yang di-hash, sync eksplisit dengan staging dan aktivasi atomik, filter/agregat, detail filing, serta ekspor CSV. Next.js menyediakan proxy `/api/insider/*`; halaman menampilkan data health, tanggal cakupan, status job, metrik P/S konservatif, timeline, top issuer, tabel, dan detail. Metodologi dan petunjuk operasi ada di [docs/insider-activity.md](docs/insider-activity.md).

Uji live melalui launcher mengimpor satu snapshot `snapshot.json.gz`: 17.499 row aktif, 0 row karantina, filing date 2026-08-24 sampai 2026-09-04. Pada tanggal uji 2026-09-26, manifest dibuat 2026-09-07 dan last upstream ingest 2026-09-05. UI menandainya **stale** meskipun sync lokal berhasil. Snapshot live ini bukan seluruh riwayat SEC; archive tahun belum dimuat dalam uji live.

Verifikasi: 5 tes Python insider, 6 tes launcher, 10 tes Node/terminal, build Next.js, browser mock desktop/mobile 390/320 px, serta smoke proxy dan real-data UI lulus. Build menampilkan warning webpack cache dan prerender fetch `EACCES` dari modul lain, tetapi exit code 0. Browser mock memeriksa command ticker, filter, stale banner, detail sumber, Back/reload, dan overflow. Build tidak membuktikan semua fitur lain di repo bebas warning.

Perbedaan dari rancangan awal: pagination saat ini memakai `offset` bersama `dataRevision` berbasis isi aktif dan sort deterministik, belum cursor opaque; conditional HTTP `ETag`/`304` belum diterapkan. Snapshot dipin ke commit sumber dan setiap capture menyimpan hash. Batas ini dicatat sebagai pekerjaan lanjutan di [workflow.md](workflow.md), tanpa menghalangi alur baca dan sync MVP.

Workflow pengguna, sinkronisasi, dan checklist eksekusi ada di [workflow.md](workflow.md). Dokumen ini mengikuti pola skill planning-and-task-breakdown; nama file mengikuti permintaan pengguna. Rencana Chart Studio di `tasks/plan.md`, `tasks/todo.md`, dan `implementation_plan.md` tetap menjadi dokumen fitur tersebut.

## 1. Tujuan dan keputusan awal

Buat modul **Insider Activity** di terminal VRP Dashboard untuk menjawab: siapa yang melaporkan transaksi, di perusahaan mana, kapan transaksi dan filing terjadi, berapa nilai yang dilaporkan, serta bagaimana aktivitasnya dibanding periode sebelumnya.

Asumsi scope: corporate insider AS dari dataset `insider-transactions`. Congressional trades dan 13F merupakan domain terpisah, menjadi pengembangan berikutnya jika diperlukan. Istilah insider di UI merujuk pada pelaporan kepemilikan publik; dashboard tidak menyimpulkan pelanggaran hukum.

MVP meliputi:

- Screener seluruh issuer atau ticker terpilih, filter tanggal, kode transaksi, peran insider, direct/indirect, dan nilai minimum.
- Ringkasan P/S: jumlah transaksi, jumlah pembeli/penjual unik, nilai pembelian/penjualan yang tersedia, dan selisihnya.
- Timeline filing, tabel transaksi, detail record, dan tautan filing sumber.
- Statistik per ticker dan daftar aktivitas teratas dengan dasar ranking terlihat.
- Data Health: cakupan impor, versi sumber, waktu pengambilan, record bermasalah, status sinkronisasi, dan umur data.
- Impor eksplisit dan refresh inkremental, cache SQLite, pagination server, serta ekspor CSV sesuai filter.

Pengembangan berikutnya: price overlay, kandidat cluster purchases, watchlist/alert lokal, dan Bayesian Research. Tidak ada order execution, target harga, atau probabilitas bullish otomatis dalam MVP.

## 2. Hasil verifikasi sumber

LuxAlgo menerbitkan JSON publik tanpa API key dengan lisensi CC0. Data berada di `insider/transactions`; asal filing dipertahankan dalam `provenance`. [Repositori data](https://github.com/LuxAlgo/market-trackers-data).

Kontrak ekspor: `latest.json` hanya delta ingest terbaru; berkas harian memakai tanggal ingest UTC. Hari tanpa row dapat tidak memiliki berkas. Delta hari ini dan dua hari sebelumnya dapat ditulis ulang. Snapshot tersedia per tahun; snapshot gabungan bergantung ukuran dataset. Histori tambahan dapat berada di release yang diindeks `archives.json`; tahun yang beririsan harus digabung dengan deduplikasi `id`. Manifest membawa versi, waktu, dan kesehatan sumber. [Kontrak publisher](https://github.com/LuxAlgo/market-trackers/blob/main/docs/market-trackers-data.md).

Pada pemeriksaan sesi ini, manifest yang dikembalikan memiliki `schemaVersion: 2`, `generatedAt: 2026-09-07T15:13:09.121Z`, dan insider `lastIngestedAt: 2026-09-05T02:39:22.975Z`, sebanyak 17.499 row di snapshot live. Flag sumber `stale: false` merupakan kondisi saat ekspor, bukan status hari ini. Ini bukan jumlah seluruh histori release atau bukti cakupan lengkap SEC. [Manifest yang diperiksa](https://raw.githubusercontent.com/LuxAlgo/market-trackers-data/main/manifest.json).

Sampel aktual memuat `id`, `accessionNumber`, `formType`, `ticker`, `issuerCik`, `issuerName`, object `insider`, `transactedAt`, `filedAt`, `code`, `acquiredDisposed`, `securityTitle`, `shares`, `pricePerShare`, `sharesOwnedAfter`, `ownership`, `isDerivative`, dan `provenance`. Peran insider memakai boolean director/officer/ten-percent-owner; harga tidak berasal dari quote pasar saat ini. [Sampel delta](https://raw.githubusercontent.com/LuxAlgo/market-trackers-data/main/insider/transactions/latest.json).

Registry upstream menyebut Forms 3/4/5, termasuk initial holdings. P/S menyatakan pembelian/penjualan yang dapat berlangsung di pasar atau secara privat; A/F/M/G memiliki makna berbeda dan tidak otomatis menjadi pembelian/penjualan diskresioner. [Registry upstream](https://github.com/LuxAlgo/market-trackers/blob/main/packages/core/src/schema/datasets.ts), [penjelasan SEC](https://www.sec.gov/files/forms-3-4-5.pdf).

**Gate parser yang telah dikerjakan:** adapter memakai schemaVersion 2 dan commit schema upstream `1ecfcca36a224d4758cc6e2e20cca216db43d5ee`; setiap impor mem-pin commit repositori data secara terpisah. Nullability dan field domain penting divalidasi dalam parser/test. Tidak ada asumsi bahwa field 10b5-1, acceptance timestamp SEC, atau relasi amendment tersedia. Pemeriksaan manual filing sampel serta fixture HTTP untuk semua kelas kegagalan tetap menjadi pekerjaan lanjutan.

## 3. Arsitektur yang diusulkan

```mermaid
flowchart LR
  A[LuxAlgo public JSON / release archives] --> B[Python fetch + validation]
  B --> C[Raw captures + SQLite]
  C --> D[Insider API :8017]
  D --> E[Next.js /api/insider proxy]
  E --> F[Insider Activity dashboard]
  F --> G[SEC filing source link]
```

Keputusan lokal:

- Tambah FastAPI `insider` pada **8017**, yang belum terdaftar saat audit. Verifikasi ulang konflik ketika implementasi; register sekali di `python/start_servers.py` dan gunakan launcher bersama. Pertahankan REPL 8011 tetap excluded.
- Browser memanggil Next.js proxy; seluruh pengunduhan dan agregasi berada di Python. Jangan mengunduh snapshot besar ke browser.
- Data terpisah di `python/data/insider/insider.db`; capture di `python/data/insider/raw/`, tidak masuk Git. Jangan gunakan DB Greeks, MarketData, atau paper trading.
- Gunakan stack yang sudah ada: FastAPI, SQLite, Next 14, TypeScript, Tailwind, Recharts. LWC hanya untuk price overlay berikutnya; tidak perlu memasang chart engine LuxAlgo untuk memakai dataset.
- MVP memakai satu worker sinkronisasi dalam proses API, dengan lock database dan job progress persisten. Tidak perlu Redis, Celery, Supabase, atau MCP sebagai dependency data.
- GET halaman hanya membaca cache. `Sync data` eksplisit mengunduh sumber; refresh terminal memuat ulang cache. Scheduler rutin belum diaktifkan oleh dokumen ini.

### Peta file yang direncanakan

| Lokasi | Tanggung jawab |
| --- | --- |
| `python/insider_provider.py` | URL sumber tetap, HTTP cache, manifest, bounded download, decode |
| `python/insider_model.py` | Validasi dan normalisasi, klasifikasi, eligibility metrik |
| `python/insider_db.py` | Skema, migrasi, revision history, query/filter |
| `python/insider_sync.py` | Job, lock, checkpoint, staging, commit, cancellation |
| `python/insider_api.py` | Status, transaksi, summary, timeline, sync, export |
| `python/test_insider_*.py` | Fixture dan regression tests untuk kontrak/data |
| `vrp-claude/app/api/insider/[...path]/route.ts` | Proxy allowlist GET/POST, timeout, cancellation |
| `vrp-claude/app/lib/insider.ts` | Types, query builder, API client, AbortSignal |
| `vrp-claude/app/components/insider/` | Dashboard, filters, summary, table, timeline, drawer, health |
| `vrp-claude/app/lib/terminal/commands.ts` | Registry `INS` dan page `insider` |
| `vrp-claude/app/page.tsx` | Renderer dengan ticker adapter yang berfungsi |
| `docs/insider-activity.md` | Metodologi final dan operasional |

Peta tersebut adalah usulan file baru. Perubahan registry/launcher harus mempertahankan pekerjaan lain yang sudah ada di working tree.

## 4. Kontrak data lokal

### Record dan identitas

Pertahankan payload sumber beserta tipe/nullability yang sudah diverifikasi. CIK dan accession selalu string agar leading zero tidak hilang. `id` upstream menjadi identitas row; accession adalah identitas filing, bukan identitas transaksi. Beberapa transaksi dari filing yang sama tetap beberapa row.

Kolom query menyimpan issuer, ticker nullable, identitas insider, kedua tanggal, code, A/D, derivative, ownership, shares, harga, peran, dan quality flags. Field tambahan lokal:

| Field lokal | Makna |
| --- | --- |
| `row_hash`, `capture_id`, `source_revision` | Audit body dan versi sumber |
| `local_first_seen_at`, `local_last_seen_at` | Waktu pertama/terakhir aplikasi melihat row |
| `upstream_retrieved_at` | Timestamp sumber, terpisah dari waktu lokal |
| `notional_reported` | Decimal `shares × pricePerShare` jika keduanya valid |
| `metric_eligible`, `exclusion_reasons` | Keputusan normalisasi yang dapat diperiksa |
| `revision_state` | Current, superseded terverifikasi, atau unresolved |

Nilai turunan notional bukan field provider atau nilai portofolio. Gunakan Decimal di Python; simpan representasi desimal yang tidak membulatkan input. JSON dapat mengirim decimal string dan UI memformatnya untuk display. Simpan nol berbeda dari null; jangan memakai harga terkini untuk mengisi harga transaksi kosong.

### Penyimpanan minimum

- `transactions`: current canonical rows; index `(ticker, filed_at, id)`, `(issuer_cik, transacted_at, id)`, `(insider_cik, filed_at, id)` dan accession.
- `transaction_revisions`: versi payload yang berubah dengan `(id, row_hash)` unik, waktu observasi, dan capture.
- `captures`: sumber URL/revision, HTTP validator, body SHA-256, ukuran, fetched_at, hasil validasi.
- `sync_jobs` dan `sync_files`: status job, requested scope, per-file checkpoint, counts, error, cancellation.
- `quarantine`: record/schema/date konflik dengan alasan; dapat diperiksa dari Data Health.

Upsert idempotent. Row sama dari archive/live tidak menambah hitungan. Jika body berbeda, simpan keduanya; pilih versi dengan `provenance.retrievedAt` lebih baru setelah validasi. Timestamp seri dan body berbeda menghasilkan konflik yang harus terlihat, bukan last-write-wins berdasarkan urutan download.

Amendment dengan id/accession baru tidak otomatis sama dengan duplicate. Jangan dedupe berdasarkan nama + tanggal + shares; relasi supersession hanya diterapkan jika terverifikasi. Sampai aturan amendment diuji, record yang diketahui amendment/unresolved masuk detail dan dikeluarkan dari agregat utama dengan jumlah pengecualian terlihat. Ketidakmampuan schema mendeteksi amendment harus dicatat sebagai batasan cakupan metrik, bukan diklaim teratasi.

### Waktu dan kualitas

- Simpan `transactedAt` dan `filedAt` sebagai tanggal jika sumber hanya memberi tanggal; jangan mengubahnya menjadi waktu publikasi presisi.
- Default tabel dan ringkasan memakai tanggal filing, preset 30 hari kalender berakhir hari ini. Toggle transaction date memengaruhi seluruh panel dan selalu tampil dalam label.
- Tidak ada row pada periode terpilih berarti **tidak ada row dalam cache/cakupan ini**, bukan pasti tidak terjadi transaksi.
- Tanggal invalid, tanggal di masa depan, kombinasi P/D atau S/A, nilai negatif tak sesuai kontrak, dan record `needsReview` diberi alasan pengecualian. Missing ticker tetap terlihat di All issuers melalui CIK.
- Jangan geser periode otomatis ke tanggal terakhir berisi data; stale feed harus tetap terlihat.

## 5. Semantik metrik dan riset

Default **P/S activity** mencakup non-derivative P dengan A, atau S dengan D, tanggal valid dan quality eligible. A/D adalah arah kepemilikan; code menjelaskan jenis aktivitas. Initial holdings tidak menjadi transaksi. Grant, exercise, tax withholding, gift, dan other tetap dapat dicari lewat **All reported activity**, tetapi tidak masuk P/S net flow.

| Metrik | Definisi lokal |
| --- | --- |
| Purchases / sales | Jumlah row P/S eligible, bukan jumlah filing |
| Unique buyers / sellers | Distinct insider CIK; identitas tanpa CIK dilaporkan unresolved dan dikecualikan dari distinct count |
| Purchase / sale value | Jumlah notional tersedia untuk masing-masing kelompok; label reported value |
| Net reported value | Purchase value minus sale value; bukan capital inflow/outflow bursa |
| Value coverage | Jumlah row dengan notional tersedia / seluruh row P/S eligible |
| Filing lag | Selisih tanggal filing dan transaksi dalam hari kalender, hanya pasangan valid |
| Activity timeline | Counts dan nilai per bucket dari filter yang sama, termasuk coverage |

Jika semua harga tidak tersedia, amount = null; jika ada sebagian, tampilkan partial coverage. Count masih dapat tersedia. Ranking MVP adalah nilai pembelian dilaporkan atau jumlah pembeli unik; sorting deterministik dan label basis ranking wajib. Hindari score gabungan yang terkesan probabilitas.

Kandidat cluster untuk tahap berikutnya: minimal tiga insider CIK berbeda melakukan P non-derivative dalam rolling tujuh hari kalender pada issuer yang sama. Ini aturan eksplorasi lokal, bukan kemampuan/score LuxAlgo. Periksa footnote, duplicate economic interests, amendment, dan eligibility sebelum menghitung; window tidak boleh memakai filing yang belum diketahui pada waktu evaluasi.

Bayesian Research merupakan extension terpisah. Definisikan H sebagai event return underlying pada horizon tertentu; estimasikan prior dari baseline yang sebanding, lalu update dengan observasi outcome yang sudah matang. Bukti insider baru memengaruhi estimasi melalui model likelihood yang diuji, bukan pembobotan subjektif menjadi persen bullish. Tampilkan sample size, credible interval, prior-only, dan keterbatasan revised history. `filedAt` tanpa acceptance time dan download arsip sekarang tidak membuktikan kapan row tersedia secara historis; backtest point-in-time belum dapat diklaim. Jangan menggabungkan GEX/Vanna secara otomatis atau menyebut return underlying sebagai option P&L.

## 6. Kontrak API usulan

Prefix Python dan Next.js sama: `/api/insider`. Seluruh path di bawah baru akan dibuat.

| Method + path | Fungsi |
| --- | --- |
| `GET /status` | Health lokal/upstream, coverage, counts, current data revision, jobs |
| `POST /sync` | `{mode: "bootstrap" | "incremental" | "reconcile", years?: number[]}`; 202 + jobId |
| `GET /sync/{jobId}` | Progress, file checkpoints, partial/failure detail |
| `POST /sync/{jobId}/cancel` | Membatalkan pekerjaan tersisa dengan aman |
| `GET /transactions` | Filter + page cursor + sort terikat data revision |
| `GET /transactions/{id}` | Detail, provenance, quality, revision history; id di-encode |
| `GET /summary` | Metrik dalam full filtered result, bukan page yang terlihat |
| `GET /timeline` | Agregasi tanggal konsisten dengan filter |
| `GET /issuers` | Search issuer/ticker/CIK serta ranking sesuai filter |
| `GET /export.csv` | Seluruh filtered result secara streaming, dengan batas ukuran eksplisit |

Query bersama: `scope=ticker|all`, `ticker`, `dateBasis=filed|transacted`, `from`, `to`, `codes`, `role`, `ownership`, `derivative`, `quality`, `minValue`, `sort`, `limit`, `cursor`. UI default 50 row; cap API 200. Gunakan parameterized SQL dan allowlist sort; nilai tanggal invalid ditolak 422. Filter peran memakai boolean sumber, bukan menebak dari substring jabatan.

Envelope respons menyertakan `dataRevision`, `filters`, `coverage`, `quality`, `freshness`, dan `warnings`. Cursor menyertakan revision dan hash filter; jika data sudah berganti, minta reload/pagination reset secara eksplisit. Summary/timeline/tabel harus menggunakan revision sama agar tidak menampilkan angka dari import berbeda.

HTTP semantics: 200 + data kosong untuk query valid, 404 untuk id tidak ada, 409 ketika sync sedang aktif atau cursor revision berubah, 422 untuk input invalid, 503 jika API lokal tidak siap. Sumber upstream gagal tidak menghapus cache; `/status` menampilkan degraded dan hasil lama masih dapat dibaca.

## 7. UI dan integrasi terminal

```text
INSIDER ACTIVITY     [Ticker / All issuers]    [Data health] [Sync data]
[Date basis] [Date range] [P/S / All activity] [Role] [Min value]
[Purchase value] [Sale value] [Net value] [Unique buyers] [Coverage]
[Activity timeline]                         [Top issuers]
[Paginated transactions table + Export CSV]
  -> Detail drawer: transaction, dates, filing, provenance, quality
```

Usulkan registry `INS`, page `insider`, group Research, alias `insider-activity`, ticker `global`. Setelah renderer berfungsi, `AAPL INS` dan `INS AAPL` harus benar-benar meminta AAPL. `?view=insider&ticker=AAPL` mengikuti `useTerminalNavigation`; tidak menambah `appMode` baru. Baca [terminal guide](vrp-claude/public/terminal/agents.md) sebelum coding.

Command yang dieksekusi selalu membuka scope ticker. Tombol All issuers secara eksplisit mengganti scope pada halaman dan menampilkan label bahwa ticker terminal tidak memfilter tampilan tersebut. Filter lokal dapat dipersistensi, tetapi tidak boleh menimpa ticker dari command/URL. Gunakan `onTickerChange` untuk pilihan issuer ke mode ticker.

State wajib: belum impor, loading cache, syncing dengan progress/cancel, ready, ready-but-stale, partial import, empty filtered result, validation failure, backend unavailable. Ganti ticker membatalkan/abaikan respons lama; unmount menghentikan polling job. Refresh terminal tidak memulai import besar.

Angka font-mono, tabel scroll horizontal di mobile, filter berlabel, drawer dapat ditutup Escape dan mengembalikan fokus. Warna P/S disertai teks. Provenance URL hanya boleh HTTPS yang valid, dibuka sebagai tautan; jangan merender HTML mentah sumber. CSV harus menetralisir formula injection dan mempertahankan tanggal, CIK, serta accession sebagai teks.

## 8. Verifikasi dan definisi selesai

Dataset fixture harus mencakup P, S, A, F, M, G, holding awal, derivative, null price, zero price, missing ticker/CIK, duplicate id, body revision, amendment, multi-owner, bad date, malformed JSON, dan unknown schema. Tugas rinci serta dependensi ada di [workflow.md](workflow.md).

Perintah verifikasi ketika kode/test sudah dibuat:

```powershell
# Dari root; test_insider_*.py adalah test yang direncanakan.
& .\python\.venv\Scripts\python.exe -m unittest discover -s python -p 'test_insider_*.py'
& .\python\.venv\Scripts\python.exe -m unittest discover -s python -p 'test_dashboard_launcher.py'
.\start_dashboard.cmd --check

# Dari vrp-claude:
node --test tests/insider.test.cjs tests/terminal-commands.test.cjs
npx tsc --noEmit
npm run build
# Dengan launcher aktif dan browser test yang sudah dibuat:
node tests/insider.browser.cjs
```

Acceptance MVP: bootstrap dan resume tidak menggandakan rows; import gagal tidak merusak data aktif; metrik cocok dengan fixture; scope dan provenance dapat ditelusuri; sumber usang selalu terlihat; command ticker/Back/Forward/reload bekerja; UI desktop/mobile diuji dan screenshot diperiksa. Lakukan smoke read sumber nyata secara terpisah dari pengujian deterministik. Harga overlay, cluster, alert, Bayesian, dan MCP bukan syarat kelulusan MVP.

## 9. Risiko dan keputusan yang harus dibuktikan

| Risiko | Mitigasi / gate |
| --- | --- |
| Schema detail belum terverifikasi | Pin source + fixture sebelum implementasi parser |
| Manifest lama tetapi stale=false | Hitung age lokal; tampilkan timestamp manifest dan ingest terpisah |
| Archive/live tidak selengkap SEC | Laporkan cakupan berkas/tahun yang diimpor; jangan klaim complete market |
| Amendment atau multi-owner double counting | Fixture primer; konflik terlihat; agregat konservatif sampai relasi terbukti |
| Snapshot besar / jaringan putus | Download dan decompression terbatas, staging per file, resume |
| Branch main berubah saat impor | Pin Git commit untuk live tree; simpan hash dan identitas release asset |
| Schema version berubah | Hentikan aktivasi batch baru, pertahankan cache versi terakhir |
| Pengguna mengira filing feed real time | Gunakan reported activity dan source timestamps pada UI |

Keputusan default siap dieksekusi tanpa memilih vendor tambahan: manual sync, bootstrap snapshot live, opsi impor release per tahun, 30-day filing-date view, Python service terpisah, terminal INS. Jika tujuan kemudian diperluas menjadi congressional trading atau 13F, gunakan tab serta kontrak domain terpisah.
