'use strict';
const KEY = 'invego-db';
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const today = () => new Date().toLocaleDateString('sv');
const hash = async t => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), b => b.toString(16).padStart(2, '0')).join('');

let db, me, flash = '', editId = 0;

/* ---------- Data ---------- */
async function load() {
  db = JSON.parse(localStorage.getItem(KEY));
  if (db) return;
  db = { seq: 10, barang: [], supplier: [], masuk: [], keluar: [], retur: [], opname: [],
    kategori: ['Elektronik', 'Perabot', 'Perlengkapan Kantor'].map((nama, i) => ({ id: i + 1, nama })),
    users: [{ id: 1, nama: 'Administrator', username: 'admin', role: 'admin', password: await hash('Admin123!') }] };
  save();
}
const save = () => localStorage.setItem(KEY, JSON.stringify(db));
const find = (list, id) => db[list].find(x => x.id === +id) || {};
const add = (list, row) => { row.id = ++db.seq; db[list].push(row); return row; };
const docNo = (p, r) => `${p}-${r.tanggal.replaceAll('-', '')}-${String(r.id).padStart(4, '0')}`;
const must = (ok, msg) => { if (!ok) throw new Error(msg); };

/* Stok selalu dihitung dari mutasi, sehingga tidak bisa berbeda dari riwayat. */
function moves() {
  const m = (list, jenis, delta, ket) => db[list].map(r => ({ id: r.id, tanggal: r.tanggal, barang: r.barang, jenis, delta: delta(r), ket: ket(r), user: r.user }));
  return [
    ...m('masuk', 'Masuk', r => r.terima - r.rusak, r => r.supplier),
    ...m('keluar', 'Keluar', r => -r.qty, r => r.penerima),
    ...m('retur', 'Pengembalian', r => r.jenis === 'berlebih' ? -r.qty : 0, r => `${r.jenis} ${r.qty}: ${r.alasan}`),
    ...m('opname', 'Opname', r => r.selisih, r => r.catatan)
  ].sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.id - b.id);
}
const stok = id => moves().filter(x => x.barang === +id).reduce((s, x) => s + x.delta, 0);
const returned = (id, jenis) => db.retur.filter(r => r.masuk === id && r.jenis === jenis).reduce((s, r) => s + r.qty, 0);

/* ---------- Komponen ---------- */
const opts = (list, label) => db[list].map(x => [x.id, label(x)]);
const items = () => opts('barang', b => `${b.kode} - ${b.nama} (stok ${stok(b.id)})`);
// field: [nama, label, tipe atau daftar pilihan, boleh kosong]
function form(title, action, fields, val = {}) {
  const input = ([n, label, type = 'text', optional]) => {
    const v = val[n] ?? (type === 'date' ? today() : ''), req = optional ? '' : 'required';
    const el = Array.isArray(type)
      ? `<select name="${n}" ${req}><option value="">Pilih</option>${type.map(([k, t]) => `<option value="${esc(k)}" ${k == v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`
      : `<input name="${n}" type="${type}" min="0" value="${esc(v)}" ${req}>`;
    return `<div class="form-group"><label>${label}</label>${el}</div>`;
  };
  return `<section class="panel form-panel no-print"><div class="panel-heading"><h2>${title}</h2></div>
    <form class="form-grid" data-action="${action}">${fields.map(input).join('')}
    <div class="form-actions form-span-2"><button class="btn btn-primary">Simpan</button>${editId ? ' <button type="button" class="btn btn-light" data-do="cancel">Batal</button>' : ''}</div></form></section>`;
}
// Sel berupa string di-escape; {h: '...'} dipakai untuk HTML buatan aplikasi.
function table(title, head, rows) {
  const cell = c => `<td>${c?.h ?? esc(c)}</td>`;
  return `<section class="panel"><div class="panel-heading"><h2>${title}</h2><div class="action-row no-print">
    <input data-search placeholder="Cari..."><button class="btn btn-light" data-do="csv">Unduh CSV</button></div></div>
    <div class="table-wrap"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map(cell).join('')}</tr>`).join('') || `<tr><td colspan="${head.length}">Belum ada data.</td></tr>`}</tbody></table></div></section>`;
}
const btn = (label, act, id) => `<button class="btn btn-xs btn-light" data-do="${act}" data-id="${id}">${label}</button> `;
const crud = (list, id) => ({ h: btn('Ubah', 'edit', id) + btn('Hapus', 'del:' + list, id) });
const admin = () => me.role === 'admin';
const nama = r => find('barang', r.barang).nama;

/* ---------- Halaman ---------- */
const pages = {
  dashboard: ['Dashboard', () => {
    const low = db.barang.filter(b => stok(b.id) <= b.min);
    const stat = (l, n, to) => `<a class="stat-card" href="#${to}"><small>${l}</small><strong>${n}</strong></a>`;
    return `<div class="stats-grid">${stat('Jenis barang', db.barang.length, 'barang')}${stat('Total stok', db.barang.reduce((s, b) => s + stok(b.id), 0), 'laporan')}${stat('Stok rendah', low.length, 'masuk')}${stat('Belum diterima', db.keluar.filter(k => k.status === 'Dikirim').length, 'keluar')}${stat('Selisih terbuka', db.masuk.filter(m => m.status === 'Tindak lanjut').length, 'masuk')}</div>`
      + table('Perlu restock', ['Barang', 'Stok', 'Minimum'], low.map(b => [b.nama, stok(b.id), b.min]));
  }],
  barang: ['Data Barang', () => {
    const fields = [['kode', 'Kode (kosong = otomatis)', 'text', 1], ['nama', 'Nama'], ['kategori', 'Kategori', opts('kategori', k => k.nama)], ['satuan', 'Satuan'], ['min', 'Stok minimum', 'number'], ['lokasi', 'Lokasi', 'text', 1]];
    if (!editId) fields.push(['awal', 'Stok awal', 'number', 1]);
    return (admin() ? form(editId ? 'Ubah barang' : 'Tambah barang', 'barang', fields, find('barang', editId)) : '')
      + table('Daftar barang', ['Kode', 'Nama', 'Kategori', 'Stok', 'Lokasi', 'Aksi'], db.barang.map(b => [b.kode, b.nama, find('kategori', b.kategori).nama, `${stok(b.id)} ${b.satuan}`, b.lokasi, admin() ? crud('barang', b.id) : '-']));
  }],
  kategori: ['Kategori', () => (admin() ? form('Kategori', 'kategori', [['nama', 'Nama']], find('kategori', editId)) : '')
    + table('Daftar kategori', ['Nama', 'Aksi'], db.kategori.map(k => [k.nama, admin() ? crud('kategori', k.id) : '-']))],
  supplier: ['Supplier', () => form('Supplier', 'supplier', [['nama', 'Nama'], ['telepon', 'Telepon', 'tel', 1], ['email', 'Email', 'email', 1], ['alamat', 'Alamat', 'text', 1]], find('supplier', editId))
    + table('Daftar supplier', ['Nama', 'Telepon', 'Email', 'Alamat', 'Aksi'], db.supplier.map(s => [s.nama, s.telepon, s.email, s.alamat, crud('supplier', s.id)]))],
  masuk: ['Barang Masuk', () => form('Catat penerimaan', 'masuk', [['barang', 'Barang', items()], ['supplier', 'Supplier', db.supplier.map(s => [s.nama, s.nama])], ['tanggal', 'Tanggal', 'date'], ['pesan', 'Dipesan', 'number'], ['terima', 'Diterima', 'number'], ['rusak', 'Rusak', 'number', 1]])
    + table('Riwayat penerimaan', ['Dokumen', 'Barang', 'Supplier', 'Pesan/Terima', 'Rusak', 'Status', 'Aksi'], db.masuk.map(m => [docNo('BM', m), nama(m), m.supplier, `${m.pesan}/${m.terima}`, m.rusak, m.status, { h: m.status === 'Tindak lanjut' ? btn('Selesaikan', 'close', m.id) : '' }]))],
  keluar: ['Barang Keluar', () => form('Catat pengiriman', 'keluar', [['barang', 'Barang', items()], ['qty', 'Jumlah', 'number'], ['tanggal', 'Tanggal', 'date'], ['penerima', 'Penerima'], ['instansi', 'Instansi', 'text', 1], ['tujuan', 'Lokasi tujuan'], ['alamat', 'Alamat']])
    + table('Riwayat pengiriman', ['Surat jalan', 'Barang', 'Jumlah', 'Penerima', 'Tujuan', 'Status', 'Aksi'], db.keluar.map(k => [docNo('SJ', k), nama(k), k.qty, k.penerima, k.tujuan, k.status, { h: btn('Cetak', 'sj', k.id) + (k.status === 'Dikirim' ? btn('Diterima', 'receive', k.id) : '') }]))],
  pengembalian: ['Pengembalian Supplier', () => form('Catat pengembalian', 'retur', [['masuk', 'Penerimaan', db.masuk.filter(m => m.rusak > returned(m.id, 'rusak') || m.lebih > returned(m.id, 'berlebih')).map(m => [m.id, `${docNo('BM', m)} ${nama(m)} (rusak ${m.rusak - returned(m.id, 'rusak')}, lebih ${m.lebih - returned(m.id, 'berlebih')})`])], ['jenis', 'Jenis', [['rusak', 'Rusak'], ['berlebih', 'Berlebih']]], ['qty', 'Jumlah', 'number'], ['tanggal', 'Tanggal', 'date'], ['alasan', 'Alasan']])
    + table('Riwayat pengembalian', ['Tanggal', 'Barang', 'Jenis', 'Jumlah', 'Alasan'], db.retur.map(r => [r.tanggal, nama(r), r.jenis, r.qty, r.alasan]))],
  opname: ['Stock Opname', () => form('Hitung stok fisik', 'opname', [['barang', 'Barang', items()], ['fisik', 'Stok fisik', 'number'], ['tanggal', 'Tanggal', 'date'], ['catatan', 'Catatan', 'text', 1]])
    + table('Riwayat opname', ['Tanggal', 'Barang', 'Sistem', 'Fisik', 'Selisih', 'Catatan'], db.opname.map(o => [o.tanggal, nama(o), o.sistem, o.fisik, o.selisih, o.catatan]))],
  riwayat: ['Riwayat & Kartu Stok', () => {
    const saldo = {};
    const rows = moves().map(x => [x.tanggal, nama(x), x.jenis, x.ket, x.delta, saldo[x.barang] = (saldo[x.barang] || 0) + x.delta, find('users', x.user).nama]);
    return table('Ketik nama barang untuk kartu stoknya', ['Tanggal', 'Barang', 'Jenis', 'Keterangan', 'Perubahan', 'Saldo', 'Pengguna'], rows.reverse());
  }],
  laporan: ['Laporan', () => {
    const { dari = today().slice(0, 8) + '01', sampai = today() } = pages.range || {};
    const period = moves().filter(x => x.tanggal >= dari && x.tanggal <= sampai);
    const total = (id, f) => period.filter(x => x.barang === id && f(x)).reduce((s, x) => s + x.delta, 0);
    return form('Periode laporan', 'range', [['dari', 'Dari', 'date'], ['sampai', 'Sampai', 'date']], { dari, sampai })
      + `<button class="btn btn-primary no-print" data-do="print">Cetak laporan</button>`
      + table(`Rekap ${dari} s/d ${sampai}`, ['Kode', 'Barang', 'Masuk', 'Keluar', 'Koreksi', 'Stok saat ini'], db.barang.map(b => [b.kode, b.nama, total(b.id, x => x.jenis === 'Masuk'), -total(b.id, x => x.jenis === 'Keluar'), total(b.id, x => x.jenis === 'Opname' || x.jenis === 'Pengembalian'), stok(b.id)]));
  }],
  pengguna: ['Pengguna', () => form(editId ? 'Ubah pengguna' : 'Tambah pengguna', 'users', [['nama', 'Nama'], ['username', 'Username'], ['role', 'Role', [['admin', 'Admin'], ['petugas', 'Petugas']]], ['sandi', 'Password (min. 8)', 'password', editId]], find('users', editId))
    + table('Daftar pengguna', ['Nama', 'Username', 'Role', 'Aksi'], db.users.map(u => [u.nama, u.username, u.role, crud('users', u.id)]))]
};

/* ---------- Simpan ---------- */
const unique = (list, key, v) => must(!db[list].some(x => x.id !== editId && x[key].toLowerCase() === v.toLowerCase()), `${v} sudah dipakai.`);
function upsert(list, data) { editId ? Object.assign(find(list, editId), data) : add(list, data); }
const actions = {
  barang(d) {
    must(admin(), 'Hanya admin.');
    let n = db.barang.length, kode = d.kode;
    while (!kode || (!d.kode && db.barang.some(b => b.kode === kode))) kode = 'BRG-' + String(++n).padStart(4, '0');
    unique('barang', 'kode', kode);
    const awal = +d.awal || 0; delete d.awal;
    const row = { ...d, kode, kategori: +d.kategori, min: +d.min };
    if (editId) return upsert('barang', row);
    const b = add('barang', row);
    if (awal) add('masuk', { barang: b.id, user: me.id, supplier: 'Stok awal', tanggal: today(), pesan: awal, terima: awal, rusak: 0, lebih: 0, status: 'Sesuai' });
  },
  kategori(d) { must(admin(), 'Hanya admin.'); unique('kategori', 'nama', d.nama); upsert('kategori', d); },
  supplier(d) {
    unique('supplier', 'nama', d.nama);
    const old = find('supplier', editId).nama;
    if (old) db.masuk.filter(m => m.supplier === old).forEach(m => m.supplier = d.nama);
    upsert('supplier', d);
  },
  masuk(d) {
    const pesan = +d.pesan, terima = +d.terima, rusak = +d.rusak || 0;
    must(pesan > 0 && rusak <= terima, 'Jumlah dipesan minimal 1 dan rusak tidak boleh melebihi diterima.');
    add('masuk', { ...d, barang: +d.barang, user: me.id, pesan, terima, rusak, lebih: Math.max(0, terima - pesan), status: rusak || pesan !== terima ? 'Tindak lanjut' : 'Sesuai' });
  },
  keluar(d) {
    const qty = +d.qty;
    must(qty > 0 && qty <= stok(d.barang), `Jumlah harus 1 sampai ${stok(d.barang)}.`);
    add('keluar', { ...d, barang: +d.barang, qty, user: me.id, status: 'Dikirim' });
  },
  retur(d) {
    const m = find('masuk', d.masuk), qty = +d.qty;
    const sisa = (d.jenis === 'rusak' ? m.rusak : m.lebih) - returned(m.id, d.jenis);
    must(qty > 0 && qty <= sisa, `Sisa yang bisa dikembalikan: ${sisa}.`);
    must(d.jenis === 'rusak' || qty <= stok(m.barang), 'Stok tidak cukup.');
    add('retur', { ...d, masuk: m.id, barang: m.barang, qty, user: me.id });
    if (returned(m.id, 'rusak') >= m.rusak && returned(m.id, 'berlebih') >= m.lebih && m.terima >= m.pesan) m.status = 'Selesai';
  },
  opname(d) {
    const sistem = stok(d.barang), fisik = +d.fisik;
    add('opname', { ...d, barang: +d.barang, user: me.id, sistem, fisik, selisih: fisik - sistem });
  },
  async users(d) {
    must(admin(), 'Hanya admin.');
    unique('users', 'username', d.username);
    must(!d.sandi || d.sandi.length >= 8, 'Password minimal 8 karakter.');
    must(editId !== me.id || d.role === 'admin', 'Tidak bisa menurunkan role sendiri.');
    if (d.sandi) d.password = await hash(d.sandi);
    delete d.sandi;
    upsert('users', d);
  },
  range(d) { pages.range = d; },
  async login(d) {
    const u = db.users.find(x => x.username === d.username);
    must(u && u.password === await hash(d.password), 'Username atau password salah.');
    sessionStorage.setItem('invego-user', u.id);
  }
};

/* ---------- Tombol ---------- */
const clicks = {
  menu: () => $('#sidebar').classList.toggle('sidebar-open'),
  logout: () => { if (confirm('Keluar dari sistem?')) { sessionStorage.clear(); render(); } },
  edit: id => { editId = id; render(); scrollTo(0, 0); },
  cancel: () => { editId = 0; render(); },
  close: id => { find('masuk', id).status = 'Selesai'; save(); render(); },
  receive: id => { find('keluar', id).status = 'Diterima'; save(); render(); },
  print: () => print(),
  back: () => render(),
  csv: (_, el) => {
    const rows = [...el.closest('.panel').querySelectorAll('tr:not([hidden])')].map(tr => [...tr.cells]
      .map(c => `"${c.innerText.replace(/^[=+@]/, "'$&").replace(/"/g, '""')}"`).join(','));
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(['\ufeff' + rows.join('\n')], { type: 'text/csv' })), download: `invego-${today()}.csv` });
    a.click();
  },
  sj: id => {
    const k = find('keluar', id), b = find('barang', k.barang);
    $('.content-wrap').innerHTML = `<section class="panel"><h1>Surat Jalan ${docNo('SJ', k)}</h1><p>CV Mitra Niaga Sejahtera, ${k.tanggal}</p>
      <p>Kepada: <b>${esc(k.penerima)}</b> ${esc(k.instansi)}<br>${esc(k.tujuan)}, ${esc(k.alamat)}</p>
      <table><tr><th>Kode</th><th>Barang</th><th>Jumlah</th></tr><tr><td>${esc(b.kode)}</td><td>${esc(b.nama)}</td><td>${k.qty} ${esc(b.satuan)}</td></tr></table>
      <p style="margin-top:80px">Pengirim: ____________ &nbsp; Penerima: ____________</p>
      <div class="no-print">${btn('Cetak', 'print', 0)}${btn('Kembali', 'back', 0)}</div></section>`;
  }
};
function remove(list, id) {
  must(list === 'supplier' || admin(), 'Hanya admin.');
  const used = {
    barang: () => moves().some(x => x.barang === id),
    kategori: () => db.barang.some(b => b.kategori === id),
    supplier: () => db.masuk.some(m => m.supplier === find('supplier', id).nama),
    users: () => id === me.id || moves().some(x => x.user === id)
  };
  must(!used[list](), 'Data masih dipakai sehingga tidak bisa dihapus.');
  if (!confirm('Hapus data ini?')) return;
  db[list] = db[list].filter(x => x.id !== id);
  save();
}

/* ---------- Render ---------- */
function render() {
  me = db.users.find(u => u.id === +sessionStorage.getItem('invego-user'));
  const notice = flash ? `<div class="alert alert-info">${esc(flash)}</div>` : '';
  flash = '';
  if (!me) {
    $('#root').innerHTML = `<main class="login">${notice}<section class="panel"><h1>INVEGO</h1><form data-action="login">
      <p><input name="username" placeholder="Username" required></p><p><input name="password" type="password" placeholder="Password" required></p>
      <button class="btn btn-primary btn-block">Masuk</button></form></section></main>`;
    return;
  }
  let page = location.hash.slice(1);
  if (!Array.isArray(pages[page]) || (page === 'pengguna' && !admin())) page = 'dashboard';
  const [title, view] = pages[page];
  const nav = Object.entries(pages).filter(([k, v]) => Array.isArray(v) && (k !== 'pengguna' || admin()))
    .map(([k, v]) => `<a class="nav-link ${k === page ? 'active' : ''}" href="#${k}">${v[0]}</a>`).join('');
  $('#root').innerHTML = `<div class="app-shell"><aside class="sidebar" id="sidebar"><a class="brand" href="#dashboard"><strong>INVEGO</strong></a><nav class="nav-menu">${nav}</nav></aside>
    <main class="main-area"><header class="topbar"><button class="menu-toggle" data-do="menu" aria-label="Menu">☰</button><div class="topbar-title">${title}</div>
    <div class="user-area">${esc(me.nama)} (${me.role}) <button class="btn btn-xs btn-light" data-do="logout">Keluar</button></div></header>
    <div class="content-wrap">${notice}${view()}</div></main></div>`;
}

addEventListener('submit', async e => {
  e.preventDefault();
  const name = e.target.dataset.action;
  const data = Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, k === 'password' || k === 'sandi' ? v : v.trim()]));
  try {
    await actions[name](data);
    save();
    editId = 0;
    if (name !== 'login' && name !== 'range') flash = 'Data tersimpan.';
  } catch (err) {
    flash = err.message;
  }
  render();
});
addEventListener('click', e => {
  const el = e.target.closest('[data-do]');
  if (!el) return;
  const [act, list] = el.dataset.do.split(':');
  try {
    if (act === 'del') { remove(list, +el.dataset.id); render(); }
    else clicks[act](+el.dataset.id, el);
  } catch (err) { flash = err.message; render(); }
});
addEventListener('input', e => {
  if (!e.target.matches('[data-search]')) return;
  const q = e.target.value.toLowerCase();
  e.target.closest('.panel').querySelectorAll('tbody tr').forEach(tr => tr.hidden = !tr.innerText.toLowerCase().includes(q));
});
addEventListener('hashchange', () => { editId = 0; render(); });
load().then(render);
