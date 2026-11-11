# Workflow — Insider Activity Dashboard

Status: workflow manual dan MVP sudah berjalan. Sync tetap hanya dimulai atas tindakan pengguna, bukan jadwal otomatis. Rujukan arsitektur, hasil uji, dan batas implementasi: [implementation.md](implementation.md).

## Status eksekusi 26 September 2026

| Tahap | Hasil |
| --- | --- |
| Kontrak dan metrik | SchemaVersion 2 serta commit schema dipin; parser, exclusions P/S, notional decimal, dan fixture dasar diuji. Pemeriksaan manual beberapa filing primer dan fixture error HTTP lengkap masih perlu dilengkapi. |
| Import dan API | Bootstrap snapshot live, incremental overlap, reconciliation, archive per tahun, hash capture, staging/aktivasi atomik, resume/cancel, endpoint filter dan CSV sudah tersedia. Pembacaan memakai `dataRevision` + offset; cursor opaque dan conditional ETag belum ada. |
| Integrasi dashboard | Service 8017, proxy Next, terminal `INS`, tampilan ticker/all, data health, tabel/detail, summary/timeline, dan ekspor sudah bekerja. |
| Verifikasi | 5 tes insider Python, 6 tes launcher, 10 tes Node/terminal, build, proxy smoke, dan browser desktop/mobile lulus. Live snapshot memuat 17.499 row dan sumber ditandai stale. |

Checklist rancangan T01–T10 di bawah dipertahankan sebagai acceptance checklist terperinci. Kotak yang belum dicentang mencakup kriteria yang masih perlu pembuktian tambahan, meskipun fitur dasarnya telah dipasang. Dua gap teknis yang diketahui adalah cursor opaque dan ETag/304; tambahkan regression fixture untuk 404/429/5xx, gzip rusak, size limit, restart, serta archive/live conflict sebelum menyebut seluruh checklist selesai.

## 1. Alur pengguna

1. Jalankan dashboard memakai `start_dashboard.cmd`; service `insider` baru dapat dipilih setelah terdaftar.
2. Jalankan `AAPL INS` atau buka Insider Activity dari directory. Halaman membaca cache untuk ticker aktif.
3. Jika belum ada cache, tampilkan **Load insider data** dengan pilihan live snapshot dan opsi archive per tahun. Jumlah/ukuran sumber ditampilkan jika diketahui; jangan mengarang ukuran yang tidak tersedia.
4. Pengguna menekan Load/Sync. UI menerima jobId, menampilkan file/rows/progress dan tombol Cancel; tab lain tetap dapat dipakai.
5. Setelah commit, UI memuat satu data revision yang konsisten. Banner menjelaskan periode tercakup dan usia sumber.
6. Pengguna memilih filing date atau transaction date, rentang, P/S atau all activity, role, dan nilai minimum. Semua panel menerapkan filter yang sama.
7. Klik transaksi untuk memeriksa detail, eligibility, filing SEC, dan riwayat revisi. Klik issuer untuk berpindah ke scope ticker.
8. Export CSV menggunakan full filtered result, bukan hanya pagination aktif; sertakan data revision dan waktu ekspor.
9. Sync berikutnya memperbarui sumber secara eksplisit. Refresh halaman hanya membaca data lokal.

Contoh kondisi valid: rentang 30 hari terakhir menghasilkan kosong ketika cache hanya berisi transaksi lama. UI menawarkan memperluas tanggal sambil mempertahankan stale warning; tidak memundurkan tanggal secara diam-diam.

## 2. State sinkronisasi

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Checking: explicit sync
  Checking --> Fetching: schema + scope accepted
  Fetching --> Validating: file complete
  Validating --> Staging: valid capture
  Staging --> Fetching: next file
  Staging --> Committing: scope finished
  Committing --> Succeeded: atomic activation
  Checking --> Failed: source or schema error
  Fetching --> Failed: bounded retry exhausted
  Validating --> Failed: invalid batch
  Fetching --> Cancelled: cancel requested
  Validating --> Cancelled: cancel requested
  Staging --> Cancelled: cancel requested
  Succeeded --> Idle
  Failed --> Idle
  Cancelled --> Idle
```

Aktivasi seluruh requested scope atomic: cache aktif tetap tersedia sampai staging selesai. Checkpoint berkas yang valid dapat dipakai ulang setelah gagal/cancel, tetapi tidak dihitung sebagai histori aktif. Jika commit sudah mulai, selesaikan transaksi singkat lalu laporkan hasil yang benar; jangan menyatakan cancelled padahal data sudah aktif. Crash/reload mengubah job running yatim menjadi interrupted, dan lock memiliki owner/lease agar tidak macet selamanya.

## 3. Bootstrap

1. Ambil lock dataset; bila job aktif, kembalikan 409 beserta jobId yang dapat dipantau.
2. Resolve commit live repository lalu baca manifest dan semua live files pada commit itu. Simpan revision. Bila commit tidak dapat di-resolve, hentikan bootstrap dengan pesan jelas daripada membuat snapshot campuran.
3. Verifikasi schema version terhadap adapter yang diuji; manifest timestamp dinilai terhadap jam UTC lokal. Simpan status sumber apa adanya dan hasil age-check lokal secara terpisah.
4. Susun rencana download hanya untuk `insider-transactions`. Gunakan snapshot gabungan **atau** shard live yang diperlukan, tidak keduanya. Default bootstrap live tidak mengklaim memuat histori release.
5. Jika pengguna memilih histori lebih dalam, baca [archive index](https://raw.githubusercontent.com/LuxAlgo/market-trackers-data/main/archives.json) dan pilih asset per tahun yang tercantum. Gabungkan dengan live rows; archive saja juga tidak boleh diklaim lengkap tanpa bukti cakupan.
6. Download ke file sementara dengan connect/read timeout dan retry terbatas. Usulan batas awal: connect 10 detik, read-idle 60 detik, maksimum tiga percobaan dengan backoff; hormati Retry-After. Batasi compressed bytes dan decompressed bytes secara terpisah, ukur kebutuhan pada fixture sebelum menetapkan cap produksi.
7. Validasi JSON, schema, provenance, dan record domain. Structural corruption menggagalkan file; row dengan masalah domain masuk quarantine dengan alasan dan count, bukan hilang tanpa laporan.
8. Stage hasil dan simpan body hash, source metadata, serta checkpoint. Dedupe/upsert sesuai aturan revision pada implementation.md.
9. Bandingkan counts dengan scope manifest yang sesuai: counts sumber sebelum quarantine/dedupe terpisah dari canonical active counts. Jangan membandingkan gabungan release/live dengan jumlah live manifest saja.
10. Aktifkan revision dalam transaksi SQLite, tandai job succeeded, lepaskan lock. Catat raw capture dan coverage. UI memuat revision baru.

Pengunduh hanya menerima host/path sumber yang sudah ditetapkan; browser tidak dapat memasukkan arbitrary fetch URL. Validasi redirect release asset, path traversal, serta ukuran sebelum ekstraksi. Gunakan parsing streaming untuk shard besar bila profiling menunjukkan parsing seluruh JSON melewati anggaran memori.

## 4. Refresh inkremental dan reconciliation

Pada sync berikutnya, resolve commit baru, baca manifest, dan gunakan conditional fetch/ETag untuk menghemat transfer. `304` berarti body tidak berubah; bukan bukti data segar hari ini.

- Baca delta mulai checkpoint ingest terakhir dengan overlap minimal dua hari kalender sebelumnya, sampai tanggal UTC yang diproses. Tanggal file bukan tanggal transaksi.
- Untuk downtime lebih dari tujuh hari (default lokal yang dapat diubah), reconcile snapshot untuk menghindari rangkaian request harian yang terlalu panjang. Snapshot tetap harus mempertahankan revision audit.
- `latest.json` boleh membantu mengetahui tail terbaru, tetapi tidak menggantikan catch-up. Sumber dapat memperbarui delta lebih cepat daripada manifest; deteksi perubahan berkas juga diperlukan.
- 404 untuk path delta harian yang valid dicatat sebagai **no published delta**, bukan outage dan bukan bukti nol aktivitas pasar. 404 manifest atau snapshot yang diiklankan adalah error. 429/5xx/timeout tidak boleh dianggap hari kosong atau memajukan checkpoint.
- Baca ulang overlap pada setiap sync; import ulang identik tidak mengubah counts/revision payload. Snapshot reconciliation pada manifest baru menangkap revisi yang tidak ditemukan pada tail.
- File/row yang tidak ada di delta tidak dihapus. Jika reconciliation snapshot menunjukkan row hilang, simpan flag discrepancy untuk scope tersebut; tombstone hanya diterapkan dengan aturan penghapusan yang terverifikasi dan audit historis.
- Checkpoint maju hanya setelah scope tervalidasi dan commit. Archive yang sudah diambil digunakan dari cache jika identitas/hash tidak berubah.

Freshness UI memisahkan: kapan API lokal terakhir dicek, kapan download berhasil, umur manifest, last upstream ingest, dan maksimum filing date dalam coverage. Usulan threshold insider 72 jam mengikuti registry upstream yang diperiksa, tetapi hasilnya adalah age warning, bukan bukti ada filing yang hilang. Feed tua tetap tua setelah pengguna baru saja menekan Sync.

## 5. Penanganan kegagalan

| Kondisi | Hasil yang harus terlihat |
| --- | --- |
| Belum pernah impor | Empty setup + Load; bukan summary nol seolah cakupan penuh |
| Upstream timeout/429/5xx | Retry terbatas, error job; cache terakhir tetap tersedia |
| Schema baru tidak didukung | Sync berhenti, versi disebutkan, batch belum diaktifkan |
| Row tanggal/harga bermasalah | Quarantine/exclusion reason dan coverage count |
| Archive/live konflik | Simpan versions; unresolved tidak diam-diam memilih urutan terakhir |
| Cancel atau process restart | Active cache tetap utuh, checkpoints dapat dilanjutkan |
| Ticker berganti saat fetch | Respons ticker lama dibatalkan atau diabaikan |
| Data berubah saat pagination | Cursor revision ditolak dengan petunjuk reload |
| Sumber lama, API lokal sehat | Ready-but-stale dengan tanggal sumber yang jelas |

## 6. Checklist implementasi berurutan

Jalankan sisa acceptance criteria secara berurutan mengikuti dependensi. Beberapa nama file di checklist adalah usulan pemecahan komponen; implementasi saat ini menggabungkan UI dalam `InsiderDashboard.tsx` dan tes dalam `test_insider_core.py`.

### T01 — Kunci kontrak sumber (S, tanpa dependensi)

Files: `docs/insider-activity.md`, `python/tests/fixtures/insider/`.

- [x] Pin commit schema/manifest/sampel dan lisensi; catat nullability/enum serta tanggal pemeriksaan.
- [ ] Verifikasi holdings awal, amendment, multi-owner, footnote, 10b5-1 availability; dokumentasikan mana yang unavailable.
- [ ] Simpan fixture kecil yang dilacak asalnya dan expected eligibility. Verifikasi manual terhadap filing sumber.

### T02 — Normalisasi dan metrik dasar (M, T01)

Files: `python/insider_model.py`, `python/test_insider_model.py`, fixture T01.

- [x] Parsing typed mempertahankan null, CIK, provenance, dates, code versus A/D.
- [x] Notional decimal dan metrik P/S sesuai scope; unknown tidak menjadi nol atau probabilitas.
- [ ] Unit tests mencakup seluruh kategori pada implementation.md dan expected sums/distinct counts.

### T03 — Penyimpanan dan revision (M, T02)

Files: `python/insider_db.py`, `python/test_insider_db.py`, `.gitignore`.

- [x] DB terpisah dengan migration, indexes, captures, revisions, jobs, staging, quarantine.
- [ ] Duplicate/archive overlap dan konflik timestamps diuji; identities tidak disatukan berdasarkan nama.
- [ ] Test restart, rollback, query parameterization, dan staging tidak terlihat oleh reader aktif lulus.

### Checkpoint A

- [ ] Schema dan batasan terdokumentasi; fixture/mapping tests lulus sebelum menambah koneksi produksi.

### T04 — Provider dan import orchestration (M, T03)

Files: `python/insider_provider.py`, `python/insider_sync.py`, `python/test_insider_sync.py`, fixture HTTP.

- [x] Bootstrap live dan opsi archive memakai revision/URL yang diaudit, bounded downloads, dan per-file checkpoint.
- [ ] Atomic activation, idempotency, lock/lease, resume/cancel dan unknown schema diuji.
- [ ] Mock HTTP tests membedakan delta 404, advertised-snapshot 404, 304, 429, 5xx, malformed gzip, dan oversized decompression.

### T05 — Query API (M, T04)

Files: `python/insider_api.py`, `python/insider_db.py`, `python/test_insider_api.py`.

- [x] Status, sync, detail, transactions, summary, timeline, dan issuers tersedia; deviasi cursor dicatat di atas.
- [ ] Filters/date basis/revision konsisten; cursor stabil dan invalidation dapat ditangani UI.
- [ ] API tests memastikan agregat seluruh hasil filter, error status benar, dan kegagalan upstream tidak menghapus cache.

### T06 — Launcher dan proxy (M, T05)

Files: `python/start_servers.py`, `python/test_dashboard_launcher.py`, `vrp-claude/app/api/insider/[...path]/route.ts`, `vrp-claude/app/lib/insider.ts`, `docs/start-dashboard.md`.

- [x] Register insider 8017 setelah cek konflik; launcher bersama menjalankannya tanpa memasukkan REPL.
- [x] Proxy memakai server-side target tetap, allowlist paths, request validation, cancellation, timeout, dan status passthrough.
- [x] Launcher tests, `start_dashboard.cmd --check`, dan proxy smoke status lulus.

### Checkpoint B

- [ ] Satu fixture bootstrap tersedia lewat proxy, sync kedua tidak menggandakan record, restart mempertahankan data.
- [x] Live read smoke mencatat sumber sebenarnya dan tidak mengklaim fresh jika timestamps lama.

### T07 — Tabel dan detail yang dapat dipakai (M, T06)

Files: `InsiderDashboard.tsx`, `InsiderFilters.tsx`, `InsiderTable.tsx`, `InsiderDetail.tsx` di components/insider, serta `vrp-claude/tests/insider.test.cjs`.

- [x] Ticker/all scope, tanggal filing/transaksi, pagination, filter, dan SEC detail bekerja terhadap API.
- [ ] States loading, no cache, empty filtered, error dan partial tersedia; stale responses tidak mengganti ticker baru.
- [ ] Component/client tests memastikan filters, nullable formatting, dan detail source links benar.

### T08 — Ringkasan dan Data Health (M, T07)

Files: `InsiderSummary.tsx`, `InsiderTimeline.tsx`, `InsiderDataHealth.tsx`, `InsiderDashboard.tsx`, client tests.

- [x] KPIs, timeline dan top issuers memakai scope/revision yang sama dengan tabel.
- [x] Sync progress/cancel, exclusions, coverage, dan freshness lokal/upstream terlihat.
- [ ] Tests memverifikasi amount null/partial, zero denominator, stale manifest, dan unmount cleanup.

### T09 — Terminal INS (M, T08)

Files: `commands.ts`, `app/page.tsx`, `tests/terminal-commands.test.cjs`, `tests/insider.browser.cjs`, `public/terminal/agents.md` di vrp-claude.

- [x] Page renderer berfungsi sebelum INS diumumkan; kedua urutan command memakai ticker yang benar.
- [x] URL, Back/Forward, refresh, reload, directory, dan ticker adapter tetap mengikuti controller existing.
- [x] Browser test memastikan command AAPL lalu MSFT tidak meninggalkan data AAPL; tampil desktop/mobile diperiksa.

### T10 — Ekspor dan handoff (M, T09)

Files: `python/insider_api.py`, `python/test_insider_api.py`, `InsiderDashboard.tsx`, `docs/insider-activity.md`, root `agents.md`.

- [x] CSV sesuai full filter/revision, streaming dengan batas eksplisit, formula-safe, dan provenance tersedia.
- [x] Panduan operasi menjelaskan bootstrap, resume, stale data, amendment limitations, dan langkah diagnosis.
- [x] Jalankan focused tests, typecheck, build, dan browser smoke sesuai implementation.md; catat hasil aktual dan blocker existing bila ada.

### Checkpoint C — MVP selesai

- [x] Pengguna dapat impor, mencari ticker, membaca transaksi, membuka filing, menilai kualitas data, dan mengekspor hasil.
- [x] UI tidak menyebut sumber real time, holdings sebagai purchases, nilai parsial sebagai lengkap, atau ranking sebagai probabilitas.
- [ ] Semua acceptance criteria T01–T10 terpenuhi; hasil verifikasi tercatat dan perubahan siap direview.

## 7. Workflow extension setelah MVP

Price overlay: baca provider/chart guide yang relevan dan dokumentasi LWC v5 melalui Context7 sebelum mengubah chart. Harga berasal dari provider harga existing dengan provenance terpisah; filing markers tidak mengubah timestamp menjadi transaksi yang bisa diikuti saat itu.

Cluster: validasi identity dan amendment terlebih dahulu, kemudian implementasikan aturan kandidat yang transparan dan tampilkan anggota cluster. Watchlist/alerts harus memakai record revisions agar retry tidak memicu duplicate alert; jadwal hanya dibuat saat pengguna memang memintanya.

Bayesian Research: tentukan event/horizon, cohort, prior, model likelihood, availability cutoff, dan data harga yang lengkap sebelum menghitung posterior. Outcome harus selesai sebelum sinyal berikutnya; pisahkan descriptive revised-history analysis dari evaluasi prospektif berdasarkan capture lokal.

Integrasi Agent Center/MCP merupakan task terpisah yang harus membaca `docs/agent-center.md` dan memakai registry tool existing. Dashboard MVP membaca dump publik secara langsung dari backend; tidak memerlukan plugin LuxAlgo terpasang di client.
