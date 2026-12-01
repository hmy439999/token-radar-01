// Token launch radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the overview, the top three farms, a chart of the ten strongest implied values,
// and the ranked board: sortable, filterable and paged, with a detail view for every protocol.
// No network: every byte it shows is in data.js. The page recomputes a row from the snapshot
// figures and checks the number board.json carries, so the page's code and the board's data are
// visibly the same arithmetic.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var PAGE_SIZE = 25;
  var state = { q: '', category: 'all', tab: 'pre-token', sort: 'implied', dir: -1, page: 1, selected: null, view: '' };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(iso) {
    if (!iso) return 'n/a';
    var p = iso.split('-');
    if (p.length !== 3) return iso;
    return parseInt(p[2], 10) + ' ' + MONTHS[parseInt(p[1], 10) - 1] + ' ' + p[0];
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function shortName(name) {
    return name.length > 22 ? name.slice(0, 21) + '\u2026' : name;
  }

  // The model in one function: the same arithmetic lib/model.ts runs, so the page can recompute
  // any row from the snapshot figures it carries.
  function impliedOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * (growth >= 0 ? model.growth_weight_up : model.growth_weight_down);
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = Math.min(1, model.maturity_floor + model.maturity_range * (Math.log1p(Math.max(age, 0) / model.maturity_scale_days) / Math.log1p(model.maturity_days / model.maturity_scale_days)));
    var extra = Math.min(Math.max((row.chains || []).length - 1, 0), model.breadth_max_extra_chains);
    var breadth = 1 + extra * model.breadth_per_chain;
    return Math.max(1, Math.round(Math.pow(row.tvl_usd, model.tvl_exponent) * model.tvl_scale * growthMult * maturity * breadth));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // Why a top-three row leads, in its own figures: TVL, seven-day growth, age with no token,
  // and how many chains it runs on. No name is special-cased.
  function reasonFor(r) {
    var bits = [];
    if (r.change_7d === null || r.change_7d === undefined) bits.push('seven-day growth unreported');
    else if (r.change_7d >= 10) bits.push('TVL up ' + r.change_7d.toFixed(1) + '% in the last 7 days');
    else if (r.change_7d >= 0) bits.push('TVL steady at +' + r.change_7d.toFixed(1) + '% in the last 7 days');
    else bits.push('TVL down ' + Math.abs(r.change_7d).toFixed(1) + '% in the last 7 days, which the model marks down');
    if (r.age_days === null || r.age_days === undefined) bits.push('no listing date on record, so the model assumes a year of history');
    else if (r.age_days >= 365) bits.push((r.age_days / 365).toFixed(1) + ' years of history with no token on record');
    else bits.push(r.age_days + ' days of history with no token on record');
    if (r.chains && r.chains.length >= 5) bits.push('live on ' + r.chains.length + ' chains');
    return 'TVL ' + fmtUsd(r.tvl_usd) + '. ' + bits.join('; ') + '.';
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('view')) state.view = params.get('view');
    if (params.get('page')) state.page = Math.max(1, parseInt(params.get('page'), 10) || 1);
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.page > 1) params.set('page', String(state.page));
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', { class: 'kicker', text: 'Pre-token protocols, ranked' }),
      el('h1', { text: 'Token launch radar' }),
      el('p', { text: 'Every protocol in the snapshot that records no token, ranked by what its token would be worth if the record stayed as it is. Implied value is a model, not a price, and a protocol that records no token may still have one.' }),
      el('div', { class: 'overview' },
        el('div', { class: 'stat' }, el('span', { text: 'Protocols in the snapshot' }), el('b', { text: String(DATA.protocols_total) }), el('em', { text: 'at or above $5M of TVL' })),
        el('div', { class: 'stat' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size }), el('em', { text: 'the floor, never the ceiling' })),
        el('div', { class: 'stat' }, el('span', { text: 'Latest listing' }), el('b', { text: fmtDate(DATA.latest_listed_at) }), el('em', { text: 'newest protocol tracked' })),
        el('div', { class: 'stat' }, el('span', { text: 'Largest TVL' }), el('b', { text: fmtUsd(DATA.max_tvl_usd) }), el('em', { text: 'across the whole snapshot' }))
      )
    );
  }

  function topThree() {
    var picks = DATA.rows.slice(0, 3).map(function (r, i) {
      return el('button', { type: 'button', class: 'pick' + (i === 0 ? ' first' : ''), onclick: function () { openDetail(r.slug); } },
        el('span', { class: 'rank-badge', text: i === 0 ? 'MOST WORTH FARMING' : 'RANK ' + r.rank }),
        el('h3', { text: r.name }),
        el('span', { class: 'value', text: fmtUsd(r.implied_value_usd) + ' implied' }),
        el('p', { text: reasonFor(r) }),
        el('span', { class: 'go', text: 'View the farm plan \u2192' })
      );
    });
    return el('section', { class: 'section' },
      el('h2', { text: 'Top 3 to farm' }),
      el('p', { class: 'sub', text: 'The three strongest implied values on the board, and why each one leads. Select one for its full farm plan.' }),
      el('div', { class: 'top3' }, picks)
    );
  }

  function chartPanel() {
    var top = DATA.rows.slice(0, 10);
    var max = top[0].implied_value_usd || 1;
    var labelW = 150, barMax = 360, valW = 92, rowH = 30;
    var width = labelW + barMax + valW + 8;
    var rows = top.map(function (r, i) {
      var y = 6 + i * rowH;
      var w = Math.max(4, Math.round((r.implied_value_usd / max) * barMax));
      var color = i === 0 ? '#b45309' : '#0b6e4f';
      return '<g><text x="0" y="' + (y + 13) + '" font-size="12" fill="#1c2331">' + esc(shortName(r.name)) + '</text>' +
        '<rect x="' + labelW + '" y="' + y + '" width="' + w + '" height="18" rx="3" fill="' + color + '"/>' +
        '<text x="' + (labelW + w + 8) + '" y="' + (y + 13) + '" font-size="12" fill="#5d6572" font-family="ui-monospace, Menlo, monospace">' + esc(fmtUsd(r.implied_value_usd)) + '</text></g>';
    }).join('');
    var svg = '<svg viewBox="0 0 ' + width + ' ' + (10 * rowH + 6) + '" role="img" aria-label="Top 10 protocols by implied value">' + rows + '</svg>';
    return el('section', { class: 'section' },
      el('h2', { text: 'Top 10 by implied value' }),
      el('p', { class: 'sub', text: 'The model\u2019s ten strongest claims, in dollars. Rank 1 is amber.' }),
      el('div', { class: 'panel chart-panel', html: svg },
        el('p', { class: 'chart-note', text: 'Bars are proportional to implied value, not to TVL: growth, age with no token and chain breadth move the order.' })
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; state.page = 1; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; state.page = 1; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; state.page = 1; writeHash(); render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; state.page = 1; writeHash(); render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? filteredRows().length + ' rows match' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' \u2193' : ' \u2191' }) : null
      )
    );
  }

  function pager(total, pages) {
    var buttons = [];
    for (var p = 1; p <= pages; p++) {
      buttons.push(el('button', {
        type: 'button', 'aria-current': p === state.page ? 'page' : null,
        onclick: (function (n) { return function () { state.page = n; writeHash(); render(); }; })(p),
        text: String(p)
      }));
    }
    var from = total === 0 ? 0 : (state.page - 1) * PAGE_SIZE + 1;
    var to = Math.min(total, state.page * PAGE_SIZE);
    return el('div', { class: 'pager' },
      el('button', { type: 'button', disabled: state.page <= 1 ? 'disabled' : null, text: '\u2190 Previous', onclick: function () { if (state.page > 1) { state.page--; writeHash(); render(); } } }),
      el('div', { class: 'pages' }, buttons),
      el('button', { type: 'button', disabled: state.page >= pages ? 'disabled' : null, text: 'Next \u2192', onclick: function () { if (state.page < pages) { state.page++; writeHash(); render(); } } }),
      el('span', { class: 'showing', text: 'Showing ' + from + '\u2013' + to + ' of ' + total + ' rows' })
    );
  }

  function boardTable() {
    var list = sortedRows(filteredRows());
    var pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (state.page > pages) state.page = pages;
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.page = 1; writeHash(); render(); } })
      ));
    }
    var pageRows = list.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
    var max = list[0].implied_value_usd || 1;
    var tbody = el('tbody');
    pageRows.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, el('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      ),
      pager(list.length, pages)
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'One function, impliedValue, scores every protocol from the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd ^ ' + m.tvl_exponent + ' x ' + m.tvl_scale + ' x growth x maturity x breadth )'
      ),
      el('ul', null,
        el('li', null, el('b', { text: 'TVL, concave. ' }), 'Value grows with TVL, but slower than TVL itself (power ' + m.tvl_exponent + '): a protocol ten times as big is worth about seven times as much, so growth and age can move the ranking.'),
        el('li', null, el('b', { text: 'Growth. ' }), 'Seven-day TVL change, clamped to ' + m.growth_floor + '%\u2026' + m.growth_cap + '%. Falls count double (weight ' + m.growth_weight_down + ') against rises (' + m.growth_weight_up + '): a protocol bleeding TVL is marked down harder than a rising one is marked up.'),
        el('li', null, el('b', { text: 'Maturity. ' }), 'Days since first listing, on a log curve to ' + m.maturity_days + ' days: the first year of waiting with no token counts most. An unrecorded listing date counts as ' + m.unknown_age_days + ' days.'),
        el('li', null, el('b', { text: 'Breadth. ' }), 'Each extra chain adds ' + (m.breadth_per_chain * 100) + '%, up to ' + m.breadth_max_extra_chains + ' extra chains: more chains, more users a token would reward.')
      ),
      el('p', { class: 'sub', text: 'A protocol records no token; that is not proof it has none. The live-token protocols are set aside with their market caps. The board covers the whole watchlist and every other rankable pre-token protocol below the floor: ' + DATA.board_size + ' rows in all, ' + DATA.early_size + ' of them below the floor.' })
    );
  }

  function foot() {
    return el('footer', { class: 'foot' },
      el('p', { text: 'Snapshot ' + DATA.as_of + ' \u00b7 DefiLlama protocol index \u00b7 ' + DATA.protocols_total + ' protocols \u00b7 model ' + DATA.model_version }),
      el('p', { text: 'Implied value is this entry\u2019s own claim about what a token would be worth if the protocol\u2019s record stayed as it is. It does not predict whether or when a token is issued, and it is not a price.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = row.farm_steps || [];
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + ' \u00b7 listed ' + fmtDate(row.listed_at) })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Breadth multiplier' }), el('b', { class: 'num', text: String(row.breadth_multiplier) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The page recomputes this row as ' + fmtUsd(impliedOf(row, DATA.model)) + (impliedOf(row, DATA.model) === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(topThree());
    shell.appendChild(chartPanel());
    shell.appendChild(el('section', { class: 'section', id: 'board-section' },
      el('h2', { text: 'The board' }),
      el('p', { class: 'sub', text: DATA.board_size + ' pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' })
    ));
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    shell.appendChild(foot());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
    if (state.view === 'board') {
      var at = document.getElementById('board-section');
      if (at) at.scrollIntoView();
    }
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
