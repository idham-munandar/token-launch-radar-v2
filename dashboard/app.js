// Token Launch Radar v2 — dashboard behaviour. Reads window.RADAR (written by main.ts as
// data.js beside this page) and renders the board, a per-protocol detail view, a category
// view and the already-trading reference set. No network, no framework.

const R = window.RADAR;
const $ = (id) => document.getElementById(id);

function money(v) {
  if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e3) return '$' + (v / 1e3).toFixed(0) + 'K';
  return '$' + v;
}
function pct(v) {
  if (v === null || v === undefined) return '<span class="flat">n/a</span>';
  const cls = v > 0.05 ? 'up' : v < -0.05 ? 'down' : 'flat';
  return `<span class="${cls}">${v > 0 ? '+' : ''}${v.toFixed(1)}%</span>`;
}
function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// --- header and stats -------------------------------------------------------
$('asof').innerHTML = `Snapshot <b>${esc(R.as_of)}</b><br>${esc(R.source)}`;
const S = R.stats;
$('stats').innerHTML = [
  [S.protocols, 'protocols scanned'],
  [S.watchlist + ' / ' + S.watchlist, 'watchlist covered'],
  [S.board_rows, 'board rows ranked'],
  [S.early_rows, 'early finds below the floor'],
  [money(S.board_value_usd), 'total implied value'],
  [S.global_multiple.toFixed(2) + 'x', 'global median cap / TVL'],
].map(([v, k]) => `<div class="stat"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');

$('method').innerHTML = R.method.map((m) => `<p>${esc(m)}</p>`).join('');

// --- controls ---------------------------------------------------------------
const catSel = $('category');
[...new Set(R.rows.map((r) => r.category || 'Uncategorised'))].sort().forEach((c) => {
  const o = document.createElement('option');
  o.value = c; o.textContent = c;
  catSel.appendChild(o);
});

const state = { view: 'board', q: '', cat: '', watch: false, early: false, sort: 'rank', selected: null };

function visibleRows() {
  let rows = R.rows.filter((r) =>
    (state.q === '' || r.name.toLowerCase().includes(state.q) || r.slug.includes(state.q)) &&
    (state.cat === '' || (r.category || 'Uncategorised') === state.cat) &&
    (!state.watch || r.watchlist) &&
    (!state.early || !r.watchlist));
  const by = {
    rank: (a, b) => a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    change: (a, b) => (b.change_7d ?? -999) - (a.change_7d ?? -999),
    score: (a, b) => b.score - a.score,
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
  }[state.sort];
  return rows.sort(by);
}

function renderBoard() {
  const rows = visibleRows();
  $('rows').innerHTML = rows.map((r) => `
    <tr data-slug="${esc(r.slug)}" class="${state.selected === r.slug ? 'selected' : ''}">
      <td>${r.rank}</td>
      <td><span class="pname">${esc(r.name)}</span>${r.watchlist ? '<span class="star" title="On the house watchlist"> ★</span>' : ''}
        <div class="sub">${r.chains} chain${r.chains === 1 ? '' : 's'} · ${r.age_days === null ? 'age unreported' : r.age_days + ' days tracked'}</div></td>
      <td>${esc(r.category || 'Uncategorised')}</td>
      <td class="num">${money(r.tvl_usd)}</td>
      <td class="num">${pct(r.change_7d)}</td>
      <td class="num"><b>${money(r.implied_value_usd)}</b></td>
      <td><span class="scorenum">${r.score}</span><span class="scorebar"><i style="width:${r.score}%"></i></span></td>
      <td class="num">${r.flags.length ? `<span class="flagcount">${r.flags.length} flag${r.flags.length === 1 ? '' : 's'}</span>` : '<span class="flat">—</span>'}</td>
    </tr>`).join('');
  for (const tr of document.querySelectorAll('#rows tr')) {
    tr.addEventListener('click', () => select(tr.dataset.slug));
  }
}

function factorRow(label, value, shown) {
  const w = Math.max(2, Math.min(100, value * 50));
  return `<div class="factor"><div class="fl"><span>${label}</span><span>${shown}</span></div><div class="bar"><i style="width:${w}%"></i></div></div>`;
}

function select(slug) {
  state.selected = slug;
  const r = R.rows.find((x) => x.slug === slug);
  if (!r) return;
  const peers = r.peers.length
    ? r.peers.map((p) => `<div class="peer"><span>${esc(p.name)}</span><span>TVL ${money(p.tvl_usd)} · cap ${money(p.mcap_usd)} · <b>${p.multiple.toFixed(2)}x</b></span></div>`).join('')
    : '<p class="sub">No tokenised peer in this category in the snapshot; priced off the global median.</p>';
  $('detail').innerHTML = `
    <h2>${esc(r.name)}${r.watchlist ? '<span class="badge">★ watchlist</span>' : '<span class="badge early">early find</span>'}</h2>
    <p class="d-sub">${esc(r.category || 'Uncategorised')} · rank #${r.rank} of ${R.stats.board_rows} · records no token in the snapshot</p>
    <div class="d-value">${money(r.implied_value_usd)}</div>
    <p class="d-sub">implied fully diluted value · ${money(r.implied_circ_usd)} circulating at a ${(r.float_frac * 100).toFixed(0)}% launch float</p>
    <div class="kv"><span>TVL</span><b>${money(r.tvl_usd)}</b></div>
    <div class="kv"><span>7-day TVL change</span><b>${r.change_7d === null ? 'unreported' : r.change_7d.toFixed(1) + '%'}</b></div>
    <div class="kv"><span>Category multiple applied</span><b>${r.multiple.toFixed(2)}x</b> <span class="sub">(${r.comp_count} tokenised peers)</span></div>
    <div class="kv"><span>Track record</span><b>${r.age_days === null ? 'unreported' : r.age_days + ' days'}</b></div>
    <div class="kv"><span>Chains</span><b>${esc(r.chains_list.join(', '))}</b></div>
    <div class="kv"><span>Opportunity score</span><b>${r.score} / 100</b></div>
    <h3>How the value is built</h3>
    ${factorRow('Momentum adjustment', r.factors.momentum, 'x' + r.factors.momentum.toFixed(2))}
    ${factorRow('Track-record adjustment', r.factors.maturity, 'x' + r.factors.maturity.toFixed(2))}
    ${factorRow('Chain-breadth adjustment', r.factors.breadth, 'x' + r.factors.breadth.toFixed(2))}
    <p class="sub">Score parts — value ${r.score_parts.value}, momentum ${r.score_parts.momentum}, maturity ${r.score_parts.maturity}, breadth ${r.score_parts.breadth}, flag penalty −${r.score_parts.penalty}.</p>
    <h3>Tokenised peers in ${esc(r.category || 'its category')}</h3>
    ${peers}
    <h3>Risk flags</h3>
    ${r.flags.length ? r.flags.map((f) => `<div class="flag ${f.level}">${esc(f.text)}</div>`).join('') : '<p class="sub">No flags from the snapshot fields.</p>'}
    <h3>Farm plan</h3>
    <ol class="steps">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;
  renderBoard();
}

function renderCategories() {
  $('categories').innerHTML = '<div class="catgrid">' + R.categories.map((c) => `
    <div class="catcard" data-cat="${esc(c.name)}">
      <h3>${esc(c.name)}</h3>
      <div class="cv">${money(c.board_value_usd)}</div>
      <p>implied value across ${c.rows} pre-token protocols</p>
      <p>TVL ${money(c.tvl_usd)} · median multiple ${c.multiple.toFixed(2)}x</p>
      <p>Top: <b>${esc(c.top)}</b></p>
    </div>`).join('') + '</div>';
  for (const card of document.querySelectorAll('.catcard')) {
    card.addEventListener('click', () => {
      state.cat = card.dataset.cat === 'Uncategorised' ? 'Uncategorised' : card.dataset.cat;
      catSel.value = state.cat;
      setView('board');
    });
  }
}

function renderLive() {
  $('live').innerHTML = `<p class="sub" style="margin:4px 0 10px">These protocols already record a token. They are not on the board — they are its evidence: their market-cap / TVL multiples price the pre-token board.</p>
  <table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Cap / TVL</th></tr></thead>
  <tbody>${R.live.map((p) => `<tr><td><span class="pname">${esc(p.name)}</span> <span class="sub">${esc(p.symbol || '')}</span></td><td>${esc(p.category || 'Uncategorised')}</td><td class="num">${money(p.tvl_usd)}</td><td class="num">${money(p.mcap_usd)}</td><td class="num"><b>${p.multiple.toFixed(2)}x</b></td></tr>`).join('')}</tbody></table>`;
}

function setView(view) {
  state.view = view;
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('active', b.dataset.view === view);
  $('board').classList.toggle('hidden', view !== 'board');
  $('categories').classList.toggle('hidden', view !== 'categories');
  $('live').classList.toggle('hidden', view !== 'live');
  if (view === 'categories') renderCategories();
  if (view === 'live') renderLive();
  if (view === 'board') renderBoard();
}

for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => setView(b.dataset.view));
$('search').addEventListener('input', (e) => { state.q = e.target.value.toLowerCase(); if (state.view === 'board') renderBoard(); });
catSel.addEventListener('change', (e) => { state.cat = e.target.value; if (state.view === 'board') renderBoard(); });
$('watchonly').addEventListener('change', (e) => { state.watch = e.target.checked; renderBoard(); });
$('earlyonly').addEventListener('change', (e) => { state.early = e.target.checked; renderBoard(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; renderBoard(); });

// Screenshot / deep-link state: ?open=<slug> selects a protocol, ?cat=<name> filters the
// board, ?view=categories|live switches the view.
const params = new URLSearchParams(location.search);
if (params.get('focus') === 'detail') document.body.classList.add('focus-detail');
if (params.get('cat')) { state.cat = params.get('cat'); catSel.value = state.cat; }
if (params.get('watch') === '1') { state.watch = true; $('watchonly').checked = true; }
setView(params.get('view') || 'board');
select(params.get('open') || (R.rows[0] && R.rows[0].slug));
