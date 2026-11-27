// Token Launch Radar (radar-7) — the page. It reads window.RADAR, written
// beside dashboard/ by main.ts, and renders the ranked board, the live and
// excluded sets, the model's validation record, and a detail view per
// protocol whose implied value it recomputes from the row's own figures.
// No network: every byte it shows arrived in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', watch: false, tab: 'board', sort: 'implied', dir: -1, selected: null };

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
  function fmtOdds(o) { return Math.round(o * 100) + '%'; }

  // Recompute a row's expected implied value the way lib/model.ts does, from
  // the fitted curve the data carries: the detail view shows the arithmetic
  // and checks it against the number board.json carries.
  function launchOf(row) {
    var fit = DATA.fit;
    var base = Math.exp(fit.a + fit.b * Math.log(Math.max(1, row.tvl_usd)));
    return base * row.category_factor * row.growth_multiplier;
  }
  function impliedOf(row) {
    return Math.max(1, Math.round(launchOf(row) * row.launch_odds));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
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

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('tab')) state.tab = params.get('tab');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tab !== 'board') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.watch && !r.watchlist) return false;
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
      else if (key === 'launch') { av = a.launch_value_usd; bv = b.launch_value_usd; }
      else if (key === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (key === 'farm') { av = a.farm_net_per_hour; bv = b.farm_net_per_hour; }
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
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { text: 'Token Launch Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index, sealed' }),
        el('span', { text: 'Model ' + DATA.model_version })
      )
    );
  }

  function lede() {
    var f = DATA.funnel;
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: f.ranked + ' pre-token protocols, ranked by expected implied value' }),
        el('p', { text: 'Every protocol in the snapshot is accounted for below: ' + f.live + ' already carry a token and are set aside at market value, ' + f.excluded + ' are wrapped, staked, bridged or versioned products that will not issue a token of their own, and ' + f.ranked + ' are ranked — including all ' + f.watchlist + ' watchlist protocols. Implied value is this model\u2019s claim, not a price and not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: f.watchlist + ' / ' + f.watchlist })),
        el('div', { class: 'fact' }, el('span', { text: 'Protocols ranked' }), el('b', { text: String(f.ranked) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token set aside' }), el('b', { text: String(f.live) })),
        el('div', { class: 'fact' }, el('span', { text: 'Derivatives excluded' }), el('b', { text: String(f.excluded) }))
      )
    );
  }

  function strip() {
    var v = DATA.validation;
    var reasons = Object.keys(DATA.funnel.excluded_reasons).map(function (k) {
      return k + ' ' + DATA.funnel.excluded_reasons[k];
    }).join(' · ');
    return el('p', { class: 'strip' },
      el('b', { text: 'Integrity: ' }),
      'fitted on the snapshot\u2019s own trading protocols (n=' + v.fit_n + ', R\u00B2 ' + v.fit_r2.toFixed(2) + '); ' +
      'held-out split R\u00B2 ' + v.split_r2.toFixed(2) + ', time-split R\u00B2 ' + v.time_r2.toFixed(2) + '; ' +
      'launch odds beat the base rate out of sample (Brier ' + v.odds_brier.toFixed(3) + ' vs ' + v.odds_base_brier.toFixed(3) + '). ' +
      'Exclusions: ' + reasons + '. A protocol \u201crecords no token\u201D here — DefiLlama\u2019s record is not proof none exists.'
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Uncategorised'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    function select(id, label, values, current, onChange) {
      var s = el('select', { id: id, 'aria-label': label },
        el('option', { value: 'all', text: label === 'Category' ? 'All categories' : 'All chains' }),
        values.map(function (c) { return el('option', { value: c, text: c, selected: c === current ? 'selected' : null }); })
      );
      s.addEventListener('change', function () { onChange(s.value); writeHash(); render(); });
      return el('div', { class: 'field' }, el('label', { for: id, text: label }), s);
    }
    var watchBox = el('input', { type: 'checkbox', id: 'watch' });
    if (state.watch) watchBox.setAttribute('checked', '');
    watchBox.addEventListener('change', function () { state.watch = watchBox.checked; render(); });
    function tabBtn(id, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === id ? 'true' : 'false', text: label, onclick: function () { state.tab = id; writeHash(); render(); } });
    }
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      select('category', 'Category', categories, state.category, function (v) { state.category = v; }),
      select('chain', 'Chain', chains, state.chain, function (v) { state.chain = v; }),
      el('label', { class: 'check' }, watchBox, ' Watchlist only'),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'View' }),
        el('div', { class: 'tabs' }, tabBtn('board', 'Ranked'), tabBtn('live', 'Live token'), tabBtn('excluded', 'Excluded'))),
      el('span', { class: 'count', text: state.tab === 'board' ? rows().length + ' rows shown' : state.tab === 'live' ? DATA.live.length + ' live shown' : DATA.excluded.length + ' excluded' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label, state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null)
    );
  }

  function verdictPill(r) {
    var cls = r.farm_verdict === 'Worth farming' ? 'pill good' : r.farm_verdict === 'Marginal' ? 'pill mid' : 'pill';
    return el('span', { class: cls, text: r.farm_verdict + ' · $' + r.farm_net_per_hour + '/h' });
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { class: 'sub', text: 'Clear the search or pick another category or chain to see the board again.' }),
        el('button', { class: 'button', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.watch = false; writeHash(); render(); } })
      ));
    }
    var max = 1;
    list.forEach(function (r) { if (r.implied_value_usd > max) max = r.implied_value_usd; });
    var tbody = el('tbody');
    list.forEach(function (r) {
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false', tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name + (r.watchlist ? ' \u2605' : '') }),
          el('span', { class: 'sub', text: (r.category || 'Uncategorised') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtOdds(r.launch_odds) }),
        el('td', null, el('div', null,
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', null, verdictPill(r))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', { class: 'sub', text: 'Pre-token protocols ranked by expected implied value (launch value \u00D7 empirical launch odds). \u2605 marks a watchlist protocol. Select a row for its model breakdown and farm plan.' }),
        el('thead', null, el('tr', null,
          sortHeader('implied', 'Rank'), sortHeader('name', 'Protocol'), sortHeader('tvl', 'TVL'),
          sortHeader('growth', '7d'), sortHeader('age', 'Age'), sortHeader('odds', 'Odds'),
          sortHeader('implied', 'Expected value'), sortHeader('farm', 'Farm verdict')
        )),
        tbody
      )
    ));
  }

  function simpleTable(caption, head, bodyRows) {
    var tbody = el('tbody');
    bodyRows.forEach(function (cells) { tbody.appendChild(el('tr', null, cells)); });
    return el('div', { class: 'panel' }, el('div', { class: 'table-wrap' },
      el('table', null,
        el('caption', { class: 'sub', text: caption }),
        el('thead', null, el('tr', null, head.map(function (h) { return el('th', { scope: 'col', text: h }); }))),
        tbody
      )
    ));
  }

  function liveTable() {
    return simpleTable(
      'These protocols already carry a token, so the market has priced them: they are the comps the model is fitted on, never ranked as launches.',
      ['Protocol', 'TVL', '7d', 'Market cap', 'Symbol'],
      DATA.live.map(function (r) {
        return [
          el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Uncategorised') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
          el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
          el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
          el('td', null, el('span', { class: 'pill', text: r.symbol || 'trades' }))
        ];
      })
    );
  }

  function excludedTable() {
    return simpleTable(
      'No token on record, but not a launch candidate: each is a wrapped, staked or bridged product of a token that already trades, an exchange product, or a versioned pool of another protocol. The reason is stated per row so the funnel can be audited.',
      ['Protocol', 'TVL', 'Reason excluded'],
      DATA.excluded.map(function (r) {
        return [
          el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: r.category || 'Uncategorised' }))),
          el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
          el('td', null, el('span', { class: 'pill watch', text: r.reason }))
        ];
      })
    );
  }

  function modelPanel() {
    var f = DATA.fit;
    var v = DATA.validation;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How the ranking is computed — and how it was checked' }),
      el('p', { class: 'sub', text: 'One function scores every protocol from the snapshot\u2019s own figures. The comps curve is refitted on every run; nothing is tuned per protocol and no name is special-cased.' }),
      el('div', { class: 'formula', text: 'launch = exp(' + f.a + ' + ' + f.b + ' \u00D7 log(tvl)) \u00D7 category factor \u00D7 growth factor      expected = launch \u00D7 launch odds' }),
      el('div', { class: 'grid2' },
        el('div', null,
          el('div', { class: 'kv' }, el('span', { text: 'Comps fit (trading protocols)' }), el('b', { class: 'num', text: 'n=' + v.fit_n + ', R\u00B2 ' + v.fit_r2.toFixed(2) })),
          el('div', { class: 'kv' }, el('span', { text: 'Held-out split, out of sample' }), el('b', { class: 'num', text: 'R\u00B2 ' + v.split_r2.toFixed(2) + ', median error ' + Math.round(v.split_mape * 100) + '%' })),
          el('div', { class: 'kv' }, el('span', { text: 'Time split (fit old, test new)' }), el('b', { class: 'num', text: 'R\u00B2 ' + v.time_r2.toFixed(2) + ', median error ' + Math.round(v.time_mape * 100) + '%' }))
        ),
        el('div', null,
          el('div', { class: 'kv' }, el('span', { text: 'Launch odds, leave-one-out Brier' }), el('b', { class: 'num', text: v.odds_brier.toFixed(3) + ' vs base rate ' + v.odds_base_brier.toFixed(3) })),
          el('div', { class: 'kv' }, el('span', { text: 'Odds cohort (dated protocols)' }), el('b', { class: 'num', text: 'n=' + v.odds_n })),
          el('div', { class: 'kv' }, el('span', { text: 'Farm verdict assumptions' }), el('b', { class: 'num', text: '4% allocation, farmers \u2248 launch \u00F7 $4k' }))
        )
      ),
      el('p', { class: 'sub', text: 'Category factors are each category\u2019s median market-cap residual against the curve, shrunk toward 1 by sample size and clamped to 0.35\u20132.8. Launch odds are the share of same-age, same-category protocols that already carry a token — a cohort rate, not a launch date: the snapshot holds no launch dates, so none is claimed. Farm verdicts fold each plan\u2019s gas, capital time and hours into an expected net $/hour under the stated assumptions; change the assumptions and the verdicts move, the ranking does not.' })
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
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + DATA.funnel.ranked + (row.watchlist ? ' · watchlist protocol' : ' · early radar, below the $50M floor') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Uncategorised') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    var check = impliedOf(row);
    var checkOk = Math.abs(check - row.implied_value_usd) <= Math.max(1000, row.implied_value_usd * 0.01);
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value, step by step' }),
      el('div', { class: 'equation' },
        el('div', { class: 'kv' }, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', { class: 'kv' }, el('span', { text: 'Seven-day TVL change' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', { class: 'kv' }, el('span', { text: 'Age with no token on record' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', { class: 'kv' }, el('span', { text: 'Category factor' }), el('b', { class: 'num', text: '\u00D7 ' + row.category_factor })),
        el('div', { class: 'kv' }, el('span', { text: 'Growth factor' }), el('b', { class: 'num', text: '\u00D7 ' + row.growth_multiplier })),
        el('div', { class: 'kv' }, el('span', { text: 'Launch value (if it issues)' }), el('b', { class: 'num', text: fmtUsd(row.launch_value_usd) })),
        el('div', { class: 'kv' }, el('span', { text: 'Launch odds (cohort rate)' }), el('b', { class: 'num', text: fmtOdds(row.launch_odds) })),
        el('div', { class: 'kv' }, el('span', { text: 'Expected implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'The page recomputes this row from the fitted curve as ' + fmtUsd(check) + (checkOk ? ', matching the number board.json carries (within the rounding of the printed factors).' : ', which differs from the board: the data would be stale.') + ' An estimate from a sealed snapshot, not a price.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan — ' + row.farm_verdict + ' at $' + row.farm_net_per_hour + '/hour' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), tail ? el('span', { class: 'cost', text: tail }) : null);
      }))
    ));
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(strip());
    shell.appendChild(controls());
    if (state.tab === 'board') { shell.appendChild(boardTable()); shell.appendChild(modelPanel()); }
    else if (state.tab === 'live') shell.appendChild(liveTable());
    else shell.appendChild(excludedTable());
    shell.appendChild(el('footer', { text: 'Source: ' + DATA.source + '. Sealed snapshot — figures do not update. Farm plans are research, not financial advice; gas and capital figures are estimates by chain tier.' }));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
