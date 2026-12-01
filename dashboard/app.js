// Token launch radar — dashboard logic.
//
// Runs entirely on the data in window.RADAR_DATA (written by main.ts
// into data.js next to this page). No requests leave the page: no
// fetch, no external scripts, no outside images. Everything below is
// plain rendering of the board that main.ts already built.
//
// Features: overview stats, top 3 picks with reasons, a top-10 chart,
// a sortable / filterable / searchable board with pagination, and a
// detail view per protocol with its eight-step farm plan.
//
// Deep links, for sharing a view: #/protocol/<slug> opens that
// protocol's detail, #/filter/<category> filters the board to one
// category.

(function () {
  "use strict";

  var PAGE_SIZE = 25;

  var data = window.RADAR_DATA;
  var rows = data ? data.rows || [] : [];
  var stats = data ? data.stats || {} : {};
  var top3 = data ? data.top3 || [] : [];

  var state = {
    page: 1,
    sort: "rank",
    search: "",
    category: "",
    watchlistOnly: false,
  };

  // ------------------------------------------------------------------
  // Small helpers
  // ------------------------------------------------------------------

  function $(id) {
    return document.getElementById(id);
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtUsd(n) {
    if (n == null || isNaN(n)) return "—";
    if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return "$" + (n / 1e3).toFixed(0) + "K";
    return "$" + Math.round(n);
  }

  function fmtChange(c) {
    if (c == null || isNaN(c)) return '<span class="flat">—</span>';
    if (c > 0)
      return '<span class="up">+' + c.toFixed(1) + "%</span>";
    if (c < 0)
      return '<span class="down">' + c.toFixed(1) + "%</span>";
    return '<span class="flat">0.0%</span>';
  }

  function fmtDate(d) {
    return d == null ? "—" : String(d);
  }

  function chainText(r) {
    var n = r.chains ? r.chains.length : 0;
    if (n === 0) return "—";
    if (n === 1) return esc(r.chains[0]);
    return esc(r.chains[0]) + " +" + (n - 1);
  }

  // ------------------------------------------------------------------
  // Overview stats and top 3
  // ------------------------------------------------------------------

  function renderStats() {
    $("snapshot-date").textContent = fmtDate(data.as_of);
    $("stats-total").textContent = String(stats.total_protocols || rows.length);
    $("stats-watchlist").textContent = String(stats.watchlist_count || 0);
    $("stats-latest").textContent = fmtDate(stats.latest_listed_at);
    $("stats-maxtvl").textContent = fmtUsd(stats.max_tvl_usd);
  }

  function renderTop3() {
    var list = $("top3-list");
    if (top3.length === 0) {
      list.innerHTML = "<li>No picks yet.</li>";
      return;
    }
    list.innerHTML = top3
      .map(function (pick) {
        var r = pick;
        return (
          '<li data-slug="' +
          esc(r.slug) +
          '" tabindex="0">' +
          '<span class="top3-rank">Pick #' +
          r.rank +
          "</span>" +
          '<p class="top3-name">' +
          esc(r.name) +
          "</p>" +
          '<p class="top3-value">' +
          fmtUsd(r.implied_value_usd) +
          " implied</p>" +
          '<p class="top3-reason">' +
          esc(pick.reason) +
          "</p>" +
          "</li>"
        );
      })
      .join("");
    var items = list.querySelectorAll("li[data-slug]");
    items.forEach(function (item) {
      item.addEventListener("click", function () {
        openModal(item.getAttribute("data-slug"));
      });
      item.addEventListener("keydown", function (e) {
        if (e.key === "Enter") openModal(item.getAttribute("data-slug"));
      });
    });
  }

  // ------------------------------------------------------------------
  // Top-10 chart (inline SVG, log scale)
  // ------------------------------------------------------------------

  function renderChart() {
    var box = $("chart");
    var top = rows.slice(0, 10);
    if (top.length === 0) {
      box.innerHTML = "<p>No data.</p>";
      return;
    }
    var max = top[0].implied_value_usd;
    var min = top[top.length - 1].implied_value_usd;
    var lo = Math.log10(Math.max(1, min));
    var hi = Math.log10(Math.max(1, max));
    var span = hi - lo || 1;
    var rowH = 30;
    var labelW = 190;
    var barMax = 400;
    var height = top.length * rowH + 14;
    var width = 760;
    var parts = [];
    parts.push(
      '<svg viewBox="0 0 ' +
        width +
        " " +
        height +
        '" role="img" aria-label="Top ten protocols by implied value">',
    );
    top.forEach(function (r, i) {
      var y = 8 + i * rowH;
      var frac = (Math.log10(Math.max(1, r.implied_value_usd)) - lo) / span;
      var w = Math.max(6, Math.round(frac * barMax));
      var cls = i === 0 ? "bar bar-first" : "bar";
      parts.push(
        '<text class="bar-label" x="0" y="' +
          (y + 15) +
          '">' +
          esc(r.name) +
          "</text>",
      );
      parts.push(
        '<rect class="' +
          cls +
          '" x="' +
          labelW +
          '" y="' +
          y +
          '" width="' +
          w +
          '" height="20" rx="3"></rect>',
      );
      parts.push(
        '<text class="bar-value" x="' +
          (labelW + w + 8) +
          '" y="' +
          (y + 15) +
          '">' +
          fmtUsd(r.implied_value_usd) +
          "</text>",
      );
    });
    parts.push("</svg>");
    box.innerHTML = parts.join("");
  }

  // ------------------------------------------------------------------
  // Board: filter, sort, paginate
  // ------------------------------------------------------------------

  function filteredRows() {
    var q = state.search.trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (state.watchlistOnly && !r.watchlist) return false;
      if (state.category && r.category !== state.category) return false;
      if (q) {
        var hay = (r.name + " " + r.slug + " " + r.category).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var key = state.sort;
    out.sort(function (a, b) {
      if (key === "name") {
        return a.name.localeCompare(b.name);
      }
      if (key === "change_7d") {
        var av = a.change_7d == null ? -Infinity : a.change_7d;
        var bv = b.change_7d == null ? -Infinity : b.change_7d;
        if (bv !== av) return bv - av;
        return a.rank - b.rank;
      }
      if (key === "tvl_usd") {
        if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
        return a.rank - b.rank;
      }
      if (key === "implied_value_usd") {
        if (b.implied_value_usd !== a.implied_value_usd)
          return b.implied_value_usd - a.implied_value_usd;
        return a.rank - b.rank;
      }
      return a.rank - b.rank;
    });
    return out;
  }

  function renderBoard() {
    var list = filteredRows();
    var pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (state.page > pages) state.page = pages;
    if (state.page < 1) state.page = 1;
    var start = (state.page - 1) * PAGE_SIZE;
    var pageRows = list.slice(start, start + PAGE_SIZE);

    $("board-count").textContent =
      list.length + " of " + rows.length + " board";

    var body = $("board-body");
    if (pageRows.length === 0) {
      body.innerHTML =
        '<tr class="empty-row"><td colspan="7">Nothing matches these filters.</td></tr>';
    } else {
      body.innerHTML = pageRows
        .map(function (r) {
          var badge = r.watchlist
            ? '<span class="badge">WATCHLIST</span>'
            : "";
          return (
            '<tr data-slug="' +
            esc(r.slug) +
            '" tabindex="0">' +
            '<td class="num">' +
            r.rank +
            "</td>" +
            '<td><span class="name">' +
            esc(r.name) +
            "</span>" +
            badge +
            '<br><span class="slug">' +
            esc(r.slug) +
            "</span></td>" +
            "<td>" +
            esc(r.category) +
            "</td>" +
            '<td class="num">' +
            chainText(r) +
            "</td>" +
            '<td class="num">' +
            fmtUsd(r.tvl_usd) +
            "</td>" +
            '<td class="num">' +
            fmtChange(r.change_7d) +
            "</td>" +
            '<td class="num"><strong>' +
            fmtUsd(r.implied_value_usd) +
            "</strong></td>" +
            "</tr>"
          );
        })
        .join("");
      body.querySelectorAll("tr[data-slug]").forEach(function (tr) {
        tr.addEventListener("click", function () {
          openModal(tr.getAttribute("data-slug"));
        });
        tr.addEventListener("keydown", function (e) {
          if (e.key === "Enter") openModal(tr.getAttribute("data-slug"));
        });
      });
    }

    $("page-info").textContent =
      "Page " + state.page + " of " + pages + " — " + list.length + " rows";
    $("prev-page").disabled = state.page <= 1;
    $("next-page").disabled = state.page >= pages;
  }

  function renderCategoryOptions() {
    var select = $("category-filter");
    var seen = {};
    rows.forEach(function (r) {
      seen[r.category] = true;
    });
    Object.keys(seen)
      .sort()
      .forEach(function (cat) {
        var opt = document.createElement("option");
        opt.value = cat;
        opt.textContent = cat;
        select.appendChild(opt);
      });
  }

  // ------------------------------------------------------------------
  // Detail modal
  // ------------------------------------------------------------------

  function findRow(slug) {
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].slug === slug) return rows[i];
    }
    return null;
  }

  function openModal(slug) {
    var r = findRow(slug);
    if (!r) return;
    var badge = r.watchlist ? ' <span class="badge">WATCHLIST</span>' : "";
    var steps = (r.farm_steps || [])
      .map(function (s) {
        return "<li>" + esc(s) + "</li>";
      })
      .join("");
    $("modal-content").innerHTML =
      "<h3 id=\"modal-title\">" +
      esc(r.name) +
      badge +
      "</h3>" +
      '<p class="modal-sub">' +
      esc(r.slug) +
      " · " +
      esc(r.category) +
      " · rank #" +
      r.rank +
      "</p>" +
      '<div class="modal-grid">' +
      "<div><span class=\"k\">Implied value</span><span class=\"v\">" +
      fmtUsd(r.implied_value_usd) +
      "</span></div>" +
      "<div><span class=\"k\">TVL</span><span class=\"v\">" +
      fmtUsd(r.tvl_usd) +
      "</span></div>" +
      "<div><span class=\"k\">7-day change</span><span class=\"v\">" +
      (r.change_7d == null
        ? "—"
        : (r.change_7d > 0 ? "+" : "") + r.change_7d.toFixed(1) + "%") +
      "</span></div>" +
      "<div><span class=\"k\">Chains</span><span class=\"v\">" +
      (r.chains ? r.chains.length : 0) +
      "</span></div>" +
      "<div><span class=\"k\">Listed</span><span class=\"v\">" +
      fmtDate(r.listed_at) +
      "</span></div>" +
      "<div><span class=\"k\">Chain list</span><span class=\"v\">" +
      esc((r.chains || []).slice(0, 3).join(", ") || "—") +
      "</span></div>" +
      "</div>" +
      '<p class="modal-why">' +
      esc(r.why) +
      "</p>" +
      "<h4>Farm plan — eight steps</h4>" +
      '<ol class="farm-steps">' +
      steps +
      "</ol>";
    $("modal").hidden = false;
    try {
      history.replaceState(null, "", "#/protocol/" + r.slug);
    } catch (e) {
      /* hash is a nicety, not a requirement */
    }
  }

  function closeModal() {
    $("modal").hidden = true;
    try {
      history.replaceState(null, "", location.pathname + location.search);
    } catch (e) {
      /* ignore */
    }
  }

  // ------------------------------------------------------------------
  // Deep links
  // ------------------------------------------------------------------

  function readHash() {
    var hash = location.hash || "";
    var m = hash.match(/^#\/protocol\/(.+)$/);
    if (m) {
      openModal(decodeURIComponent(m[1]));
      return;
    }
    m = hash.match(/^#\/filter\/(.+)$/);
    if (m) {
      var cat = decodeURIComponent(m[1]);
      var select = $("category-filter");
      var found = false;
      for (var i = 0; i < select.options.length; i++) {
        if (select.options[i].value === cat) {
          found = true;
          break;
        }
      }
      if (found) {
        state.category = cat;
        select.value = cat;
        state.page = 1;
        renderBoard();
      }
    }
  }

  // ------------------------------------------------------------------
  // Wire up
  // ------------------------------------------------------------------

  function init() {
    if (!data) {
      document.body.innerHTML =
        "<main><p>Board data failed to load. The page needs data.js next to it.</p></main>";
      return;
    }
    renderStats();
    renderTop3();
    renderChart();
    renderCategoryOptions();
    renderBoard();
    readHash();

    $("search").addEventListener("input", function (e) {
      state.search = e.target.value;
      state.page = 1;
      renderBoard();
    });
    $("category-filter").addEventListener("change", function (e) {
      state.category = e.target.value;
      state.page = 1;
      renderBoard();
    });
    $("watchlist-only").addEventListener("change", function (e) {
      state.watchlistOnly = e.target.checked;
      state.page = 1;
      renderBoard();
    });
    $("sort").addEventListener("change", function (e) {
      state.sort = e.target.value;
      state.page = 1;
      renderBoard();
    });
    $("prev-page").addEventListener("click", function () {
      if (state.page > 1) {
        state.page--;
        renderBoard();
      }
    });
    $("next-page").addEventListener("click", function () {
      state.page++;
      renderBoard();
    });
    $("modal-close").addEventListener("click", closeModal);
    $("modal-backdrop").addEventListener("click", closeModal);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !$("modal").hidden) closeModal();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
