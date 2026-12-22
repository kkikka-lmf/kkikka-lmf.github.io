// LINEモンスターファーム 秘伝記録アプリ WEB独立版
// 静的ホスティングにそのまま置ける構成。データはlocalStorage、JSON書き出し/読み込み対応。
(function (global) {
  'use strict';
  var DATA = global.SecretData;
  var STORAGE_KEY = 'lmf-secret-web-v1';

  // ---------- 純粋ロジック(テスト可能) ----------
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  }
  function fmtNum(n) {
    if (n == null || n === '' || isNaN(n)) return '';
    return Number(n).toLocaleString('ja-JP');
  }
  function bodiesOf(ind) {
    var bodies = [ind.hiden || []];
    (ind.sources || []).forEach(function (s) { bodies.push(s.hiden || []); });
    while (bodies.length < 3) bodies.push([]);
    return bodies.slice(0, 3);
  }
  // 要約数値: 共通III/IIは大会秘伝だけを本人+伝授元で数える。ノーブル合計星も合算。
  function summaryOf(ind) {
    var bodies = bodiesOf(ind);
    var seen = {}; // 大会秘伝名 -> 付いている体の集合
    bodies.forEach(function (hiden, bi) {
      var names = {};
      hiden.forEach(function (s) { if (s.category === '大会') names[s.name] = 1; });
      Object.keys(names).forEach(function (name) {
        if (!seen[name]) seen[name] = {};
        seen[name][bi] = 1;
      });
    });
    var common3 = 0, common2 = 0;
    Object.keys(seen).forEach(function (name) {
      var c = Object.keys(seen[name]).length;
      if (c >= 3) common3++; else if (c === 2) common2++;
    });
    var nobleStars = 0;
    bodies.forEach(function (hiden) {
      hiden.forEach(function (s) { if (s.category === 'ノーブル') nobleStars += Number(s.stars) || 0; });
    });
    // 本体分のノラモン/ボスモン(ボスモンの重複は×N)
    var bodyCards = [], bossIndex = {};
    (ind.hiden || []).forEach(function (s) {
      if (s.category !== 'ノラモン' && s.category !== 'ボスモン') return;
      if (s.category === 'ボスモン' && bossIndex[s.name] != null) {
        bodyCards[bossIndex[s.name]].count++;
        return;
      }
      if (s.category === 'ボスモン') bossIndex[s.name] = bodyCards.length;
      bodyCards.push({ name: s.name, category: s.category, count: 1 });
    });
    return { common3: common3, common2: common2, nobleStars: nobleStars, bodyCards: bodyCards };
  }
  function allSecrets(ind) {
    return bodiesOf(ind).reduce(function (a, b) { return a.concat(b); }, []);
  }
  function defaultIndividualFilter() {
    return {
      search: '', boss: '', nora: [], noraMode: 'AND',
      cats: [], ranks: [], kinds: [], colors: [], species: [], sort: 'updatedDesc'
    };
  }
  function matchesIndividual(ind, f) {
    if (f.search) {
      var q = f.search.toLowerCase();
      var hay = [ind.name, ind.species, ind.color, ind.kind, ind.memo]
        .concat((ind.sources || []).map(function (s) { return s.name; }))
        .concat(allSecrets(ind).map(function (s) { return s.name; }))
        .join(' ').toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    var secrets = allSecrets(ind);
    if (f.boss && !secrets.some(function (s) { return s.category === 'ボスモン' && s.name === f.boss; })) return false;
    if (f.nora.length) {
      var noraNames = {};
      secrets.forEach(function (s) { if (s.category === 'ノラモン') noraNames[s.name] = 1; });
      var hit = f.noraMode === 'AND'
        ? f.nora.every(function (n) { return noraNames[n]; })
        : f.nora.some(function (n) { return noraNames[n]; });
      if (!hit) return false;
    }
    if (f.cats.length && !secrets.some(function (s) { return f.cats.indexOf(s.category) >= 0; })) return false;
    if (f.ranks.length && !secrets.some(function (s) { return f.ranks.indexOf(Number(s.stars)) >= 0; })) return false;
    if (f.kinds.length && f.kinds.indexOf(ind.kind) < 0) return false;
    if (f.colors.length && f.colors.indexOf(ind.color) < 0) return false;
    if (f.species.length && f.species.indexOf(ind.species) < 0) return false;
    return true;
  }
  function sortIndividuals(list, sortKey) {
    var arr = list.slice();
    var byName = function (a, b) { return String(a.name).localeCompare(String(b.name), 'ja'); };
    switch (sortKey) {
      case 'updatedAsc': arr.sort(function (a, b) { return (a.updatedAt || 0) - (b.updatedAt || 0) || byName(a, b); }); break;
      case 'nameAsc': arr.sort(byName); break;
      case 'powerDesc': arr.sort(function (a, b) { return (b.totalPower || 0) - (a.totalPower || 0) || byName(a, b); }); break;
      case 'powerAsc': arr.sort(function (a, b) { return (a.totalPower || 0) - (b.totalPower || 0) || byName(a, b); }); break;
      case 'common3Desc': arr.sort(function (a, b) {
        var sa = summaryOf(a), sb = summaryOf(b);
        return sb.common3 - sa.common3 || sb.common2 - sa.common2 || byName(a, b);
      }); break;
      default: arr.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0) || byName(a, b); });
    }
    return arr;
  }
  function defaultLordFilter() {
    return { search: '', abilities: [], abilityMode: 'AND', colors: [], stars: [] };
  }
  function matchesLord(lord, f) {
    if (f.search) {
      var q = f.search.toLowerCase();
      var hay = [lord.name, lord.species, lord.color, lord.lordName, lord.memo]
        .concat(lord.abilities || []).join(' ').toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    if (f.abilities.length) {
      var set = {};
      (lord.abilities || []).forEach(function (a) { set[a] = 1; });
      var hit = f.abilityMode === 'AND'
        ? f.abilities.every(function (a) { return set[a]; })
        : f.abilities.some(function (a) { return set[a]; });
      if (!hit) return false;
    }
    if (f.colors.length && f.colors.indexOf(lord.color) < 0) return false;
    if (f.stars.length && f.stars.indexOf(Number(lord.stars)) < 0) return false;
    return true;
  }
  function normalizeSecret(s) {
    s = s || {};
    var name = String(s.name || '').trim();
    var category = DATA.CATEGORIES.indexOf(s.category) >= 0 ? s.category : '大会';
    if (category === 'ノーブル' || /^高貴なる/.test(name)) { name = 'ノーブル'; category = 'ノーブル'; }
    var stars = Math.max(1, Math.min(6, parseInt(s.stars != null ? s.stars : s.rankStars, 10) || 1));
    return { name: name, category: category, stars: stars };
  }
  function normalizeIndividual(x) {
    x = x || {};
    var sources = (x.sources || []).slice(0, 2).map(function (s) {
      return {
        name: String((s && s.name) || ''),
        hiden: ((s && s.hiden) || []).map(normalizeSecret).filter(function (s2) { return s2.name; })
      };
    });
    while (sources.length < 2) sources.push({ name: '', hiden: [] });
    return {
      id: String(x.id || uid()),
      name: String(x.name || ''),
      species: String(x.species || ''),
      color: String(x.color || ''),
      kind: DATA.KINDS.indexOf(x.kind) >= 0 ? x.kind : 'レア',
      totalPower: x.totalPower == null || x.totalPower === '' ? null : Number(x.totalPower) || null,
      memo: String(x.memo || ''),
      photo: typeof x.photo === 'string' && x.photo.indexOf('data:image/') === 0 ? x.photo : null,
      hiden: (x.hiden || []).map(normalizeSecret).filter(function (s) { return s.name; }),
      sources: sources,
      createdAt: Number(x.createdAt) || Date.now(),
      updatedAt: Number(x.updatedAt) || Date.now()
    };
  }
  function normalizeLord(x) {
    x = x || {};
    return {
      id: String(x.id || uid()),
      name: String(x.name || ''),
      species: String(x.species || ''),
      color: String(x.color || ''),
      lordName: String(x.lordName || ''),
      stars: Math.max(1, Math.min(6, parseInt(x.stars, 10) || 1)),
      abilities: (x.abilities || []).map(function (a) { return String(a).trim(); }).filter(Boolean),
      memo: String(x.memo || ''),
      photo: typeof x.photo === 'string' && x.photo.indexOf('data:image/') === 0 ? x.photo : null,
      totalPower: x.totalPower == null || x.totalPower === '' ? null : Number(x.totalPower) || null,
      createdAt: Number(x.createdAt) || Date.now(),
      updatedAt: Number(x.updatedAt) || Date.now()
    };
  }
  function serializeData(state) {
    return JSON.stringify({
      app: 'lmf-secret-web', version: 1, exportedAt: new Date().toISOString(),
      individuals: state.individuals, lords: state.lords
    }, null, 1);
  }
  function parseImport(text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('JSONとして読めませんでした。'); }
    var individuals = null, lords = null;
    if (Array.isArray(data)) individuals = data;
    else if (data && typeof data === 'object') {
      individuals = data.individuals || data.records || null;
      lords = data.lords || data.lordRecords || null;
    }
    if (!Array.isArray(individuals) && !Array.isArray(lords)) {
      throw new Error('秘伝記録のJSONではないようです（individuals / lords が見つかりません）。');
    }
    return {
      individuals: (individuals || []).map(normalizeIndividual),
      lords: (lords || []).map(normalizeLord)
    };
  }
  function isFilterActive(f, defaults) {
    return JSON.stringify(f) !== JSON.stringify(defaults);
  }

  var Pure = {
    uid: uid, fmtNum: fmtNum, summaryOf: summaryOf, matchesIndividual: matchesIndividual,
    sortIndividuals: sortIndividuals, matchesLord: matchesLord,
    normalizeIndividual: normalizeIndividual, normalizeLord: normalizeLord, normalizeSecret: normalizeSecret,
    serializeData: serializeData, parseImport: parseImport,
    defaultIndividualFilter: defaultIndividualFilter, defaultLordFilter: defaultLordFilter,
    isFilterActive: isFilterActive, STORAGE_KEY: STORAGE_KEY
  };
  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = Pure;
    return;
  }

  // ---------- 状態 ----------
  var state = { individuals: [], lords: [], settings: { viewMode: 'standard' } };
  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      var data = JSON.parse(raw);
      state.individuals = (data.individuals || []).map(normalizeIndividual);
      state.lords = (data.lords || []).map(normalizeLord);
      if (data.settings && ['summary', 'standard', 'detail'].indexOf(data.settings.viewMode) >= 0) {
        state.settings.viewMode = data.settings.viewMode;
      }
    } catch (e) { /* 壊れていたら空から */ }
  }
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      updateStorageInfo();
      return true;
    } catch (e) {
      alert('保存できませんでした。ブラウザの保存容量がいっぱいの可能性があります。\n写真を減らすか、JSON書き出しでバックアップしてから不要な記録を削除してください。');
      return false;
    }
  }
  function updateStorageInfo() {
    var el = document.getElementById('storage-info');
    if (!el) return;
    var bytes = 0;
    try { bytes = (localStorage.getItem(STORAGE_KEY) || '').length * 2; } catch (e) {}
    var kb = Math.round(bytes / 1024);
    el.textContent = '個体記録 ' + state.individuals.length + '件 / ロード秘伝 ' + state.lords.length +
      '件（このブラウザ内に約' + kb.toLocaleString('ja-JP') + 'KB保存中）';
  }

  var ui = {
    tab: 'individuals',
    openIds: {}, lordOpenIds: {},
    indPending: defaultIndividualFilter(), indApplied: defaultIndividualFilter(),
    lordPending: defaultLordFilter(), lordApplied: defaultLordFilter(),
    indPanelOpen: false, lordPanelOpen: false, otherOpen: false
  };
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // ---------- DOM小物 ----------
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function starsHtml(stars) {
    var span = el('span', 'stars');
    for (var i = 0; i < 3; i++) {
      var cls = stars <= 3 ? (i < stars ? 'star-y' : 'star-g') : (i < stars - 3 ? 'star-p' : 'star-y');
      var s = el('span', cls, '★');
      span.appendChild(s);
    }
    return span;
  }
  function secretCard(sec, withStars) {
    var card = el('div', 'sec' + (withStars ? '' : ' summary-card'));
    card.setAttribute('data-cat', sec.category);
    card.appendChild(el('span', 'sec-wm', sec.category));
    var label = sec.name + (sec.count > 1 ? ' ×' + sec.count : '');
    card.appendChild(el('span', 'sec-name', label));
    if (withStars) card.appendChild(starsHtml(sec.stars));
    return card;
  }
  function secretGrid(secrets) {
    var grid = el('div', 'sec-grid');
    secrets.forEach(function (s) { grid.appendChild(secretCard(s, true)); });
    return grid;
  }
  function photoEl(record) {
    if (record.photo) {
      var img = el('img', 'photo');
      img.src = record.photo;
      img.alt = record.name;
      return img;
    }
    return el('div', 'photo photo-placeholder', record.species || '写真なし');
  }
  function nameLine(record) {
    var line = el('div', 'card-name', record.name || '（名前なし）');
    if (record.totalPower) line.appendChild(el('span', 'power', fmtNum(record.totalPower)));
    return line;
  }

  // ---------- 個体一覧 ----------
  function renderIndividuals() {
    var list = document.getElementById('list-individuals');
    list.innerHTML = '';
    var filtered = sortIndividuals(
      state.individuals.filter(function (ind) { return matchesIndividual(ind, ui.indApplied); }),
      ui.indApplied.sort);
    var countEl = document.getElementById('count-individuals');
    var filtering = isFilterActive(ui.indApplied, defaultIndividualFilter());
    countEl.hidden = !filtering;
    if (filtering) countEl.textContent = '絞り込み中: ' + filtered.length + '件 / 全' + state.individuals.length + '件';

    if (!state.individuals.length) {
      var empty = el('div', 'empty-state');
      empty.appendChild(el('p', null, 'まだ記録がありません。'));
      empty.appendChild(el('p', null, 'ゲームのスクリーンショットから読み取るか、手入力で追加してください。'));
      var b1 = el('button', 'btn primary', 'スクショから登録');
      b1.addEventListener('click', openOcrModal);
      var b2 = el('button', 'btn', '＋手入力で追加');
      b2.addEventListener('click', function () { openIndividualForm(null); });
      var b3 = el('button', 'btn', 'JSON読み込み');
      b3.addEventListener('click', function () { document.getElementById('file-import').click(); });
      empty.appendChild(b1); empty.appendChild(b2); empty.appendChild(b3);
      list.appendChild(empty);
      return;
    }
    if (!filtered.length) {
      list.appendChild(el('div', 'empty-state', '条件に合う個体がありません。'));
      return;
    }
    filtered.forEach(function (ind) { list.appendChild(individualCard(ind)); });
  }
  function individualCard(ind) {
    var mode = state.settings.viewMode;
    var open = !!ui.openIds[ind.id];
    var sum = summaryOf(ind);
    var card = el('article', 'card');

    var head = el('div', 'card-head');
    head.appendChild(photoEl(ind));
    var main = el('div', 'card-main');
    main.appendChild(nameLine(ind));
    main.appendChild(el('div', 'card-meta',
      [ind.species, ind.color, ind.kind].filter(Boolean).join('・')));
    var nums = el('div', 'summary-nums');
    nums.innerHTML = '<span>共通III <b>' + sum.common3 + '</b></span>' +
      '<span>共通II <b>' + sum.common2 + '</b></span>' +
      '<span>ノーブル <b>★' + sum.nobleStars + '</b></span>';
    main.appendChild(nums);
    head.appendChild(main);
    head.appendChild(el('span', 'chevron', open ? '▾' : '▸'));
    head.addEventListener('click', function () {
      ui.openIds[ind.id] = !open;
      renderIndividuals();
    });
    card.appendChild(head);

    var body = el('div', 'card-body');
    if (!open && mode === 'standard' && sum.bodyCards.length) {
      var grid = el('div', 'sec-grid');
      sum.bodyCards.forEach(function (s) { grid.appendChild(secretCard(s, false)); });
      body.appendChild(grid);
    }
    if (mode === 'detail' || open) {
      if (ind.hiden.length) body.appendChild(secretGrid(ind.hiden));
      else if (open) body.appendChild(el('p', 'form-note', '本人の秘伝は未登録です。'));
    }
    if (open) {
      (ind.sources || []).forEach(function (src, i) {
        if (!src.hiden.length && !src.name) return;
        body.appendChild(el('div', 'source-band',
          (i + 1) + '体目' + (src.name ? '　' + src.name : '')));
        if (src.hiden.length) body.appendChild(secretGrid(src.hiden));
      });
      if (ind.memo) body.appendChild(el('div', 'memo', ind.memo));
      var actions = el('div', 'card-actions');
      var edit = el('button', 'btn small', '編集');
      edit.addEventListener('click', function () { openIndividualForm(ind); });
      var dup = el('button', 'btn small', '複製');
      dup.addEventListener('click', function () {
        var copy = normalizeIndividual(clone(ind));
        copy.id = uid(); copy.name = ind.name + '（複製）';
        copy.createdAt = copy.updatedAt = Date.now();
        state.individuals.push(copy);
        if (saveState()) renderIndividuals();
      });
      var del = el('button', 'btn small danger', '削除');
      del.addEventListener('click', function () {
        if (!confirm('「' + ind.name + '」を削除しますか？')) return;
        state.individuals = state.individuals.filter(function (x) { return x.id !== ind.id; });
        if (saveState()) renderIndividuals();
      });
      actions.appendChild(edit); actions.appendChild(dup); actions.appendChild(del);
      body.appendChild(actions);
    }
    if (body.childNodes.length) card.appendChild(body);
    return card;
  }

  // ---------- ロード一覧 ----------
  function renderLords() {
    var list = document.getElementById('list-lords');
    list.innerHTML = '';
    var filtered = state.lords
      .filter(function (l) { return matchesLord(l, ui.lordApplied); })
      .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    var countEl = document.getElementById('count-lords');
    var filtering = isFilterActive(ui.lordApplied, defaultLordFilter());
    countEl.hidden = !filtering;
    if (filtering) countEl.textContent = '絞り込み中: ' + filtered.length + '件 / 全' + state.lords.length + '件';

    if (!state.lords.length) {
      var empty = el('div', 'empty-state');
      empty.appendChild(el('p', null, 'ロード秘伝の記録はまだありません。'));
      empty.appendChild(el('p', null, 'ロード秘伝を持つモンスターを1体ずつ記録できます。'));
      var b = el('button', 'btn primary', '＋ロード記録を追加');
      b.addEventListener('click', function () { openLordForm(null); });
      empty.appendChild(b);
      list.appendChild(empty);
      return;
    }
    if (!filtered.length) {
      list.appendChild(el('div', 'empty-state', '条件に合う記録がありません。'));
      return;
    }
    filtered.forEach(function (lord) { list.appendChild(lordCard(lord)); });
  }
  function lordCard(lord) {
    var open = !!ui.lordOpenIds[lord.id];
    var card = el('article', 'card');
    var head = el('div', 'card-head');
    head.appendChild(photoEl(lord));
    var main = el('div', 'card-main');
    main.appendChild(nameLine(lord));
    main.appendChild(el('div', 'card-meta',
      [lord.species, lord.color].filter(Boolean).join('・')));
    var nums = el('div', 'summary-nums');
    nums.innerHTML = '<span>' + escapeHtml(lord.lordName || 'ロード秘伝') + ' <b>★' + lord.stars + '</b></span>' +
      '<span>保持能力 <b>' + lord.abilities.length + '</b></span>';
    main.appendChild(nums);
    head.appendChild(main);
    head.appendChild(el('span', 'chevron', open ? '▾' : '▸'));
    head.addEventListener('click', function () {
      ui.lordOpenIds[lord.id] = !open;
      renderLords();
    });
    card.appendChild(head);

    var q = ui.lordApplied.search.toLowerCase();
    function abilityChips(abilities) {
      var wrap = el('div', 'ability-chips');
      abilities.forEach(function (a) {
        var hit = (q && a.toLowerCase().indexOf(q) >= 0) || ui.lordApplied.abilities.indexOf(a) >= 0;
        wrap.appendChild(el('span', 'ability-chip' + (hit ? ' hit' : ''), a));
      });
      return wrap;
    }
    var body = el('div', 'card-body');
    if (!open) {
      var shown = lord.abilities.slice(0, 8);
      if (shown.length) {
        var wrap = abilityChips(shown);
        if (lord.abilities.length > shown.length) {
          wrap.appendChild(el('span', 'ability-chip', '…他' + (lord.abilities.length - shown.length)));
        }
        body.appendChild(wrap);
      }
    } else {
      if (lord.abilities.length) body.appendChild(abilityChips(lord.abilities));
      else body.appendChild(el('p', 'form-note', '保持能力は未登録です。'));
      if (lord.memo) body.appendChild(el('div', 'memo', lord.memo));
      var actions = el('div', 'card-actions');
      var edit = el('button', 'btn small', '編集');
      edit.addEventListener('click', function () { openLordForm(lord); });
      var dup = el('button', 'btn small', '複製');
      dup.addEventListener('click', function () {
        var copy = normalizeLord(clone(lord));
        copy.id = uid(); copy.name = lord.name + '（複製）';
        copy.createdAt = copy.updatedAt = Date.now();
        state.lords.push(copy);
        if (saveState()) renderLords();
      });
      var del = el('button', 'btn small danger', '削除');
      del.addEventListener('click', function () {
        if (!confirm('「' + lord.name + '」を削除しますか？')) return;
        state.lords = state.lords.filter(function (x) { return x.id !== lord.id; });
        if (saveState()) renderLords();
      });
      actions.appendChild(edit); actions.appendChild(dup); actions.appendChild(del);
      body.appendChild(actions);
    }
    if (body.childNodes.length) card.appendChild(body);
    return card;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------- 絞り込みパネル ----------
  function chip(label, selected, onClick) {
    var b = el('button', 'chip' + (selected ? ' selected' : ''), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function toggleInArray(arr, value) {
    var i = arr.indexOf(value);
    if (i >= 0) arr.splice(i, 1); else arr.push(value);
  }
  function modeToggle(mode, onChange) {
    var wrap = el('span', 'mode-toggle');
    [['AND', '全部'], ['OR', 'どれか']].forEach(function (pair) {
      var b = el('button', mode === pair[0] ? 'active' : '', pair[1]);
      b.type = 'button';
      b.addEventListener('click', function () { onChange(pair[0]); });
      wrap.appendChild(b);
    });
    return wrap;
  }
  function refreshFilterChrome() {
    var indDirty = JSON.stringify(ui.indPending) !== JSON.stringify(ui.indApplied);
    document.getElementById('btn-search-individuals').classList.toggle('dirty', indDirty);
    document.querySelector('#btn-filter-individuals .dot').hidden =
      !(indDirty || isFilterActive(ui.indApplied, defaultIndividualFilter()));
    var lordDirty = JSON.stringify(ui.lordPending) !== JSON.stringify(ui.lordApplied);
    document.getElementById('btn-search-lords').classList.toggle('dirty', lordDirty);
    document.querySelector('#btn-filter-lords .dot').hidden =
      !(lordDirty || isFilterActive(ui.lordApplied, defaultLordFilter()));
  }
  function noraNamesInData() {
    var set = {};
    state.individuals.forEach(function (ind) {
      allSecrets(ind).forEach(function (s) { if (s.category === 'ノラモン') set[s.name] = 1; });
    });
    return Object.keys(set).sort(function (a, b) { return a.localeCompare(b, 'ja'); });
  }
  function renderIndividualFilterPanel() {
    var panel = document.getElementById('filter-panel-individuals');
    panel.innerHTML = '';
    var f = ui.indPending;
    function rerender() { renderIndividualFilterPanel(); refreshFilterChrome(); }

    var bossGroup = el('div', 'filter-group');
    bossGroup.appendChild(el('h3', null, 'ボスモン秘伝'));
    var bossChips = el('div', 'chips');
    bossChips.appendChild(chip('指定なし', !f.boss, function () { f.boss = ''; rerender(); }));
    DATA.BOSSMON_KNOWN.forEach(function (name) {
      bossChips.appendChild(chip(name, f.boss === name, function () {
        f.boss = f.boss === name ? '' : name; rerender();
      }));
    });
    bossGroup.appendChild(bossChips);
    panel.appendChild(bossGroup);

    var noraGroup = el('div', 'filter-group');
    var noraHead = el('h3', null, 'ノラモン秘伝');
    noraHead.appendChild(modeToggle(f.noraMode, function (m) { f.noraMode = m; rerender(); }));
    noraGroup.appendChild(noraHead);
    var noraChips = el('div', 'chips');
    var names = noraNamesInData();
    if (!names.length) noraChips.appendChild(el('span', 'form-note', '記録にノラモン秘伝がまだありません'));
    names.forEach(function (name) {
      noraChips.appendChild(chip(name, f.nora.indexOf(name) >= 0, function () {
        toggleInArray(f.nora, name); rerender();
      }));
    });
    noraGroup.appendChild(noraChips);
    panel.appendChild(noraGroup);

    var otherCount = f.cats.length + f.ranks.length + f.kinds.length + f.colors.length + f.species.length +
      (f.sort !== 'updatedDesc' ? 1 : 0);
    var toggle = el('button', 'other-toggle',
      (ui.otherOpen ? '▾ その他の絞り込み（閉じる）' : '▸ その他の絞り込み（開く）') +
      (!ui.otherOpen && otherCount ? '　選択中 ' + otherCount + '件' : ''));
    toggle.type = 'button';
    toggle.addEventListener('click', function () { ui.otherOpen = !ui.otherOpen; rerender(); });
    panel.appendChild(toggle);

    if (ui.otherOpen) {
      function chipGroup(title, values, arr, labelFn) {
        var g = el('div', 'filter-group');
        g.appendChild(el('h3', null, title));
        var chips = el('div', 'chips');
        values.forEach(function (v) {
          chips.appendChild(chip(labelFn ? labelFn(v) : v, arr.indexOf(v) >= 0, function () {
            toggleInArray(arr, v); rerender();
          }));
        });
        g.appendChild(chips);
        panel.appendChild(g);
      }
      chipGroup('秘伝カテゴリ', DATA.CATEGORIES, f.cats);
      chipGroup('秘伝ランク', [1, 2, 3, 4, 5, 6], f.ranks, function (v) { return '★' + v; });
      chipGroup('種別', DATA.KINDS, f.kinds);
      chipGroup('オーラ色', DATA.COLORS, f.colors);
      var spGroup = el('div', 'filter-group');
      spGroup.appendChild(el('h3', null, '種族'));
      DATA.SPECIES_GROUPS.forEach(function (g) {
        spGroup.appendChild(el('div', 'species-group-label', g.group));
        var chips = el('div', 'chips');
        g.species.forEach(function (sp) {
          chips.appendChild(chip(sp, f.species.indexOf(sp) >= 0, function () {
            toggleInArray(f.species, sp); rerender();
          }));
        });
        spGroup.appendChild(chips);
      });
      panel.appendChild(spGroup);
      var sortGroup = el('div', 'filter-group');
      sortGroup.appendChild(el('h3', null, '並び順'));
      var sortSel = el('select', 'sort-select');
      [['updatedDesc', '更新が新しい順'], ['updatedAsc', '更新が古い順'], ['nameAsc', '名前順'],
       ['powerDesc', '総合力が高い順'], ['powerAsc', '総合力が低い順'], ['common3Desc', '共通IIIが多い順']]
        .forEach(function (pair) {
          var opt = el('option', null, pair[1]);
          opt.value = pair[0];
          if (f.sort === pair[0]) opt.selected = true;
          sortSel.appendChild(opt);
        });
      sortSel.addEventListener('change', function () { f.sort = sortSel.value; refreshFilterChrome(); });
      sortGroup.appendChild(sortSel);
      panel.appendChild(sortGroup);
    }

    var footer = el('div', 'filter-footer');
    var reset = el('button', 'btn small', 'リセット');
    reset.disabled = !isFilterActive(f, defaultIndividualFilter());
    reset.addEventListener('click', function () {
      ui.indPending = defaultIndividualFilter();
      ui.indApplied = defaultIndividualFilter();
      document.getElementById('search-individuals').value = '';
      rerender(); renderIndividuals();
    });
    footer.appendChild(reset);
    footer.appendChild(el('span', 'form-note', '条件は「検索」ボタンで反映されます'));
    panel.appendChild(footer);
  }
  function renderLordFilterPanel() {
    var panel = document.getElementById('filter-panel-lords');
    panel.innerHTML = '';
    var f = ui.lordPending;
    function rerender() { renderLordFilterPanel(); refreshFilterChrome(); }

    var abilitySet = {};
    state.lords.forEach(function (l) { l.abilities.forEach(function (a) { abilitySet[a] = 1; }); });
    var abilities = Object.keys(abilitySet).sort(function (a, b) { return a.localeCompare(b, 'ja'); });
    var g1 = el('div', 'filter-group');
    var head = el('h3', null, '保持能力');
    head.appendChild(modeToggle(f.abilityMode, function (m) { f.abilityMode = m; rerender(); }));
    g1.appendChild(head);
    var chips1 = el('div', 'chips');
    if (!abilities.length) chips1.appendChild(el('span', 'form-note', '保持能力の記録がまだありません'));
    abilities.forEach(function (a) {
      chips1.appendChild(chip(a, f.abilities.indexOf(a) >= 0, function () {
        toggleInArray(f.abilities, a); rerender();
      }));
    });
    g1.appendChild(chips1);
    panel.appendChild(g1);

    function chipGroup(title, values, arr, labelFn) {
      var g = el('div', 'filter-group');
      g.appendChild(el('h3', null, title));
      var chips = el('div', 'chips');
      values.forEach(function (v) {
        chips.appendChild(chip(labelFn ? labelFn(v) : v, arr.indexOf(v) >= 0, function () {
          toggleInArray(arr, v); rerender();
        }));
      });
      g.appendChild(chips);
      panel.appendChild(g);
    }
    chipGroup('オーラ色', DATA.COLORS, f.colors);
    chipGroup('星数', [1, 2, 3, 4, 5, 6], f.stars, function (v) { return '★' + v; });

    var footer = el('div', 'filter-footer');
    var reset = el('button', 'btn small', 'リセット');
    reset.disabled = !isFilterActive(f, defaultLordFilter());
    reset.addEventListener('click', function () {
      ui.lordPending = defaultLordFilter();
      ui.lordApplied = defaultLordFilter();
      document.getElementById('search-lords').value = '';
      rerender(); renderLords();
    });
    footer.appendChild(reset);
    footer.appendChild(el('span', 'form-note', '条件は「検索」ボタンで反映されます'));
    panel.appendChild(footer);
  }

  // ---------- モーダル ----------
  function openModal(build) {
    var root = document.getElementById('modal-root');
    root.innerHTML = '';
    var overlay = el('div', 'modal-overlay');
    var sheet = el('div', 'modal-sheet');
    overlay.appendChild(sheet);
    root.appendChild(overlay);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closeModal();
    });
    build(sheet, closeModal);
    return sheet;
  }
  function closeModal() {
    document.getElementById('modal-root').innerHTML = '';
  }
  function formRow(labelText, input) {
    var row = el('div', 'form-row');
    row.appendChild(el('label', null, labelText));
    row.appendChild(input);
    return row;
  }
  function textInput(value, placeholder) {
    var input = el('input');
    input.type = 'text';
    input.value = value || '';
    if (placeholder) input.placeholder = placeholder;
    return input;
  }
  function speciesSelect(value) {
    var sel = el('select');
    var none = el('option', null, '種族を選んでください');
    none.value = '';
    sel.appendChild(none);
    DATA.SPECIES_GROUPS.forEach(function (g) {
      var group = document.createElement('optgroup');
      group.label = g.group;
      g.species.forEach(function (sp) {
        var opt = el('option', null, sp);
        opt.value = sp;
        if (sp === value) opt.selected = true;
        group.appendChild(opt);
      });
      sel.appendChild(group);
    });
    if (value && DATA.SPECIES.indexOf(value) < 0) {
      var opt = el('option', null, value);
      opt.value = value; opt.selected = true;
      sel.appendChild(opt);
    }
    return sel;
  }
  function chipRadio(values, value, allowEmpty) {
    var wrap = el('div', 'chips');
    var current = value || '';
    function draw() {
      wrap.innerHTML = '';
      if (allowEmpty) {
        wrap.appendChild(chip('未選択', !current, function () { current = ''; draw(); }));
      }
      values.forEach(function (v) {
        wrap.appendChild(chip(v, current === v, function () { current = v; draw(); }));
      });
    }
    draw();
    return { element: wrap, get value() { return current; } };
  }
  function photoEditor(initialPhoto, speciesForPlaceholder) {
    var photo = initialPhoto || null;
    var wrap = el('div', 'photo-edit');
    var previewHolder = el('span');
    var controls = el('div');
    var file = el('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.hidden = true;
    var pickBtn = el('button', 'btn small', photo ? '写真を変更' : '写真を設定');
    pickBtn.type = 'button';
    var removeBtn = el('button', 'btn small danger', '写真を削除');
    removeBtn.type = 'button';
    var note = el('p', 'form-note', '写真は小さく縮小してブラウザ内に保存します。枚数が増えると容量を使うので注意してください。');
    function draw() {
      previewHolder.innerHTML = '';
      previewHolder.appendChild(photoEl({ photo: photo, species: speciesForPlaceholder, name: '' }));
      pickBtn.textContent = photo ? '写真を変更' : '写真を設定';
      removeBtn.style.display = photo ? '' : 'none';
    }
    pickBtn.addEventListener('click', function () { file.click(); });
    removeBtn.addEventListener('click', function () { photo = null; draw(); });
    file.addEventListener('change', function () {
      if (!file.files[0]) return;
      downscaleImageFile(file.files[0], 320, function (dataUrl) {
        photo = dataUrl;
        draw();
      });
      file.value = '';
    });
    controls.appendChild(pickBtn);
    controls.appendChild(document.createTextNode(' '));
    controls.appendChild(removeBtn);
    controls.appendChild(note);
    controls.appendChild(file);
    wrap.appendChild(previewHolder);
    wrap.appendChild(controls);
    draw();
    return { element: wrap, get photo() { return photo; } };
  }
  function downscaleImageFile(file, maxSize, done) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      var scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      done(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = function () { URL.revokeObjectURL(url); alert('画像を読み込めませんでした。'); };
    img.src = url;
  }
  function refreshSecretNameDatalist() {
    var dl = document.getElementById('secret-names');
    dl.innerHTML = '';
    var set = {};
    DATA.DICTIONARY.forEach(function (d) { set[d.name] = 1; });
    state.individuals.forEach(function (ind) {
      allSecrets(ind).forEach(function (s) { set[s.name] = 1; });
    });
    Object.keys(set).sort().forEach(function (name) {
      var opt = document.createElement('option');
      opt.value = name;
      dl.appendChild(opt);
    });
  }

  // 秘伝エディタ(本人/伝授元1/伝授元2)。OCR確認時はflags/candidates/移動先付き
  function secretEditor(initialSections, opts) {
    opts = opts || {};
    // sections: [{title, nameEditable, name, secrets:[{name,category,stars,flags,candidates}]}]
    var sections = initialSections.map(function (s) {
      return {
        title: s.title, nameEditable: !!s.nameEditable, name: s.name || '',
        secrets: (s.secrets || []).map(function (sec) { return clone(sec); })
      };
    });
    var root = el('div');
    var nameInputs = [];
    function draw() {
      root.innerHTML = '';
      nameInputs = [];
      sections.forEach(function (sec, si) {
        root.appendChild(el('h3', null, sec.title));
        if (sec.nameEditable) {
          var nameInput = textInput(sec.name, '伝授元の名前');
          nameInput.addEventListener('input', function () { sec.name = nameInput.value; });
          nameInputs[si] = nameInput;
          root.appendChild(formRow('名前', nameInput));
        }
        var editor = el('div', 'secret-editor');
        sec.secrets.forEach(function (secret, i) {
          editor.appendChild(secretRow(sec, si, secret, i));
        });
        var add = el('button', 'btn small add-secret-btn', '＋秘伝を追加');
        add.type = 'button';
        add.addEventListener('click', function () {
          sec.secrets.push({ name: '', category: '大会', stars: 1 });
          draw();
        });
        editor.appendChild(add);
        root.appendChild(editor);
      });
    }
    function secretRow(sec, si, secret, i) {
      var flagged = secret.flags && (secret.flags.lowScore || secret.flags.tie || secret.flags.starAmbiguous);
      var row = el('div', 'secret-row' + (opts.allowMove ? ' has-move' : '') + (flagged ? ' flagged' : ''));
      var nameInput = textInput(secret.name, '秘伝名');
      nameInput.setAttribute('list', 'secret-names');
      nameInput.addEventListener('input', function () {
        secret.name = nameInput.value;
        // 辞書にある名前ならカテゴリを合わせる
        var found = DATA.DICTIONARY.filter(function (d) { return d.name === secret.name; })[0];
        if (found) { secret.category = found.category; catSel.value = found.category; }
      });
      var catSel = el('select');
      DATA.CATEGORIES.forEach(function (c) {
        var opt = el('option', null, c);
        opt.value = c;
        if (c === secret.category) opt.selected = true;
        catSel.appendChild(opt);
      });
      catSel.addEventListener('change', function () { secret.category = catSel.value; });
      var starSel = el('select');
      for (var st = 1; st <= 6; st++) {
        var opt2 = el('option', null, '★' + st);
        opt2.value = st;
        if (st === Number(secret.stars)) opt2.selected = true;
        starSel.appendChild(opt2);
      }
      starSel.addEventListener('change', function () { secret.stars = Number(starSel.value); });
      row.appendChild(nameInput);
      row.appendChild(catSel);
      row.appendChild(starSel);
      if (opts.allowMove) {
        var moveSel = el('select');
        ['本人', '伝授元1', '伝授元2'].forEach(function (label, mi) {
          var opt3 = el('option', null, label);
          opt3.value = mi;
          if (mi === si) opt3.selected = true;
          moveSel.appendChild(opt3);
        });
        moveSel.title = '所属';
        moveSel.addEventListener('change', function () {
          var to = Number(moveSel.value);
          if (to === si) return;
          sec.secrets.splice(i, 1);
          sections[to].secrets.push(secret);
          draw();
        });
        row.appendChild(moveSel);
      }
      var del = el('button', 'del-btn', '✕');
      del.type = 'button';
      del.title = 'この秘伝を削除';
      del.addEventListener('click', function () {
        sec.secrets.splice(i, 1);
        draw();
      });
      row.appendChild(del);
      if (flagged) {
        var candRow = el('div', 'candidate-row');
        var reasons = [];
        if (secret.flags.lowScore) reasons.push('読み取りが怪しい');
        if (secret.flags.tie) reasons.push('候補が同点');
        if (secret.flags.starAmbiguous) reasons.push('星数が怪しい');
        candRow.appendChild(el('span', null, '⚠ ' + reasons.join('・') + (secret.ocrRaw ? '（OCR: ' + secret.ocrRaw + '）' : '')));
        (secret.candidates || []).forEach(function (cand) {
          if (cand.name === secret.name) return;
          var b = el('button', 'candidate-btn', cand.name);
          b.type = 'button';
          b.addEventListener('click', function () {
            secret.name = cand.name;
            secret.category = cand.category;
            if (secret.flags) { secret.flags.lowScore = false; secret.flags.tie = false; }
            draw();
          });
          candRow.appendChild(b);
        });
        row.appendChild(candRow);
      }
      return row;
    }
    draw();
    return {
      element: root,
      getSections: function () {
        return sections.map(function (sec) {
          return {
            name: sec.name,
            secrets: sec.secrets
              .map(function (s) { return normalizeSecret(s); })
              .filter(function (s) { return s.name; })
          };
        });
      }
    };
  }

  // 個体フォーム(手入力・編集・OCR確認 共通)
  function openIndividualForm(existing, ocrInitial) {
    refreshSecretNameDatalist();
    var isOcr = !!ocrInitial;
    var initial = existing ? clone(existing) : (ocrInitial || {
      name: '', species: '', color: '', kind: 'レア', totalPower: null, memo: '', photo: null,
      hiden: [], sources: [{ name: '', hiden: [] }, { name: '', hiden: [] }]
    });
    openModal(function (sheet, close) {
      sheet.appendChild(el('h2', null,
        isOcr ? '読み取り結果の確認' : existing ? '個体を編集' : '個体を追加'));
      if (isOcr && ocrInitial.warnings && ocrInitial.warnings.length) {
        var warn = el('div', 'warning-box');
        ocrInitial.warnings.forEach(function (w) { warn.appendChild(el('div', null, '⚠ ' + w)); });
        sheet.appendChild(warn);
      }
      if (isOcr) {
        sheet.appendChild(el('p', 'form-note',
          '赤く光っている行は読み取りが怪しいところです。候補ボタンで直すか、直接書き換えてください。種族とオーラ色は自動判別できないので選んでください。'));
      }
      var nameInput = textInput(initial.name, '個体の名前');
      if (isOcr && ocrInitial.nameWarn) nameInput.classList.add('field-warn');
      sheet.appendChild(formRow('名前', nameInput));
      var cols = el('div', 'form-cols');
      var speciesSel = speciesSelect(initial.species);
      if (isOcr && ocrInitial.speciesHint) {
        cols.appendChild(formRow('種族（モン類: ' + ocrInitial.speciesHint + '）', speciesSel));
      } else {
        cols.appendChild(formRow('種族', speciesSel));
      }
      var powerInput = el('input');
      powerInput.type = 'number';
      powerInput.inputMode = 'numeric';
      powerInput.placeholder = '例: 45243';
      powerInput.value = initial.totalPower || '';
      if (isOcr && ocrInitial.powerWarn) powerInput.classList.add('field-warn');
      cols.appendChild(formRow('総合力', powerInput));
      sheet.appendChild(cols);
      var colorRadio = chipRadio(DATA.COLORS, initial.color, true);
      sheet.appendChild(formRow('オーラ色', colorRadio.element));
      var kindRadio = chipRadio(DATA.KINDS, initial.kind || 'レア', false);
      sheet.appendChild(formRow('種別（副血統）', kindRadio.element));
      var photoEd = photoEditor(initial.photo, initial.species);
      sheet.appendChild(formRow('個体写真（任意）', photoEd.element));
      var memoInput = el('textarea');
      memoInput.rows = 2;
      memoInput.value = initial.memo || '';
      sheet.appendChild(formRow('メモ', memoInput));

      var editor = secretEditor([
        { title: '本人の秘伝', secrets: initial.hiden },
        { title: '伝授元1体目', nameEditable: true, name: initial.sources[0].name, secrets: initial.sources[0].hiden },
        { title: '伝授元2体目', nameEditable: true, name: initial.sources[1].name, secrets: initial.sources[1].hiden }
      ], { allowMove: isOcr });
      sheet.appendChild(editor.element);

      var error = el('p', 'form-error');
      sheet.appendChild(error);
      var actions = el('div', 'modal-actions');
      var cancel = el('button', 'btn', 'キャンセル');
      cancel.addEventListener('click', close);
      var save = el('button', 'btn primary', isOcr ? 'この内容で登録' : '保存');
      save.addEventListener('click', function () {
        var name = nameInput.value.trim();
        if (!name) { error.textContent = '名前を入力してください。'; return; }
        if (!speciesSel.value) { error.textContent = '種族を選んでください。'; return; }
        if (!colorRadio.value) { error.textContent = 'オーラ色を選んでください。'; return; }
        var sections = editor.getSections();
        var record = normalizeIndividual({
          id: existing ? existing.id : uid(),
          name: name, species: speciesSel.value, color: colorRadio.value,
          kind: kindRadio.value,
          totalPower: powerInput.value === '' ? null : Number(powerInput.value),
          memo: memoInput.value, photo: photoEd.photo,
          hiden: sections[0].secrets,
          sources: [
            { name: sections[1].name.trim(), hiden: sections[1].secrets },
            { name: sections[2].name.trim(), hiden: sections[2].secrets }
          ],
          createdAt: existing ? existing.createdAt : Date.now(),
          updatedAt: Date.now()
        });
        if (existing) {
          state.individuals = state.individuals.map(function (x) { return x.id === existing.id ? record : x; });
        } else {
          state.individuals.push(record);
        }
        if (saveState()) {
          close();
          switchTab('individuals');
          renderIndividuals();
        }
      });
      actions.appendChild(cancel);
      actions.appendChild(save);
      sheet.appendChild(actions);
    });
  }

  function openLordForm(existing) {
    var initial = existing ? clone(existing) : {
      name: '', species: '', color: '', lordName: '', stars: 1, abilities: [],
      memo: '', photo: null, totalPower: null
    };
    openModal(function (sheet, close) {
      sheet.appendChild(el('h2', null, existing ? 'ロード記録を編集' : 'ロード記録を追加'));
      var nameInput = textInput(initial.name, '個体の名前');
      sheet.appendChild(formRow('名前', nameInput));
      var cols = el('div', 'form-cols');
      var speciesSel = speciesSelect(initial.species);
      cols.appendChild(formRow('種族', speciesSel));
      var powerInput = el('input');
      powerInput.type = 'number';
      powerInput.inputMode = 'numeric';
      powerInput.placeholder = '例: 45243';
      powerInput.value = initial.totalPower || '';
      cols.appendChild(formRow('総合力', powerInput));
      sheet.appendChild(cols);
      var colorRadio = chipRadio(DATA.COLORS, initial.color, true);
      sheet.appendChild(formRow('オーラ色', colorRadio.element));
      var cols2 = el('div', 'form-cols');
      var lordNameInput = textInput(initial.lordName, '例: 紅華の先導者');
      cols2.appendChild(formRow('ロード秘伝名', lordNameInput));
      var starSel = el('select');
      for (var st = 1; st <= 6; st++) {
        var opt = el('option', null, '★' + st);
        opt.value = st;
        if (st === Number(initial.stars)) opt.selected = true;
        starSel.appendChild(opt);
      }
      cols2.appendChild(formRow('星数', starSel));
      sheet.appendChild(cols2);
      var abilitiesInput = el('textarea');
      abilitiesInput.rows = 6;
      abilitiesInput.placeholder = '保持能力を1行に1つずつ入力';
      abilitiesInput.value = (initial.abilities || []).join('\n');
      sheet.appendChild(formRow('保持能力一覧', abilitiesInput));
      var photoEd = photoEditor(initial.photo, initial.species);
      sheet.appendChild(formRow('個体写真（任意）', photoEd.element));
      var memoInput = el('textarea');
      memoInput.rows = 2;
      memoInput.value = initial.memo || '';
      sheet.appendChild(formRow('メモ', memoInput));
      var error = el('p', 'form-error');
      sheet.appendChild(error);
      var actions = el('div', 'modal-actions');
      var cancel = el('button', 'btn', 'キャンセル');
      cancel.addEventListener('click', close);
      var save = el('button', 'btn primary', '保存');
      save.addEventListener('click', function () {
        var name = nameInput.value.trim();
        if (!name) { error.textContent = '名前を入力してください。'; return; }
        if (!speciesSel.value) { error.textContent = '種族を選んでください。'; return; }
        if (!colorRadio.value) { error.textContent = 'オーラ色を選んでください。'; return; }
        var record = normalizeLord({
          id: existing ? existing.id : uid(),
          name: name, species: speciesSel.value, color: colorRadio.value,
          lordName: lordNameInput.value.trim(), stars: Number(starSel.value),
          abilities: abilitiesInput.value.split('\n'),
          memo: memoInput.value, photo: photoEd.photo,
          totalPower: powerInput.value === '' ? null : Number(powerInput.value),
          createdAt: existing ? existing.createdAt : Date.now(),
          updatedAt: Date.now()
        });
        if (existing) {
          state.lords = state.lords.map(function (x) { return x.id === existing.id ? record : x; });
        } else {
          state.lords.push(record);
        }
        if (saveState()) {
          close();
          switchTab('lords');
          renderLords();
        }
      });
      actions.appendChild(cancel);
      actions.appendChild(save);
      sheet.appendChild(actions);
    });
  }

  // ---------- スクリーンショット登録 ----------
  var ocrWorker = null;
  var ocrCancelled = false;
  function loadTesseractScript() {
    if (global.Tesseract) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
      script.onload = resolve;
      script.onerror = function () {
        reject(new Error('OCRエンジンのダウンロードに失敗しました。通信環境を確認してください。'));
      };
      document.head.appendChild(script);
    });
  }
  function openOcrModal() {
    openModal(function (sheet, close) {
      sheet.appendChild(el('h2', null, 'スクリーンショットから登録'));
      var guide = el('div', 'ocr-guide');
      guide.innerHTML =
        '<p>次の<b>4枚セット</b>を選ぶと、本人＋伝授元2体分の秘伝を読み取ります（複数選択できます）。</p>' +
        '<ol>' +
        '<li>モンスター詳細（伝授タブ）— 本人の秘伝</li>' +
        '<li>秘伝一覧の最初 — 本人＋伝授元1体目</li>' +
        '<li>秘伝一覧の続き — 伝授元1体目＋2体目</li>' +
        '<li>秘伝一覧の最後 — 伝授元2体目の下まで</li>' +
        '</ol>' +
        '<p>秘伝が少ない個体は2〜3枚でも大丈夫です。重なって写っている分は自動で取り除きます。' +
        '画像は外部に送信されず、この端末の中だけで読み取ります。</p>' +
        '<p>初回だけOCRエンジンと日本語データ（数MB）をダウンロードします。2回目からは速くなります。</p>';
      sheet.appendChild(guide);
      var fileInput = el('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/*';
      fileInput.multiple = true;
      sheet.appendChild(formRow('スクリーンショット（複数選択可）', fileInput));
      var progressWrap = el('div', 'progress-wrap');
      progressWrap.hidden = true;
      var barOuter = el('div', 'progress-bar-outer');
      var barInner = el('div', 'progress-bar-inner');
      barOuter.appendChild(barInner);
      var progressText = el('p', 'progress-text');
      progressWrap.appendChild(barOuter);
      progressWrap.appendChild(progressText);
      sheet.appendChild(progressWrap);
      var error = el('p', 'form-error');
      sheet.appendChild(error);
      var actions = el('div', 'modal-actions');
      var cancel = el('button', 'btn', 'キャンセル');
      cancel.addEventListener('click', function () {
        ocrCancelled = true;
        close();
      });
      var start = el('button', 'btn primary', '読み取る');
      start.addEventListener('click', function () {
        if (!fileInput.files.length) {
          error.textContent = 'スクリーンショットを選んでください。';
          return;
        }
        error.textContent = '';
        start.disabled = true;
        fileInput.disabled = true;
        progressWrap.hidden = false;
        ocrCancelled = false;
        runOcr(Array.prototype.slice.call(fileInput.files), function (ratio, text) {
          barInner.style.width = Math.round(ratio * 100) + '%';
          progressText.textContent = text;
        }).then(function (initial) {
          if (ocrCancelled) return;
          close();
          openIndividualForm(null, initial);
        }).catch(function (e) {
          if (ocrCancelled) return;
          start.disabled = false;
          fileInput.disabled = false;
          progressWrap.hidden = true;
          error.textContent = e.message || String(e);
        });
      });
      actions.appendChild(cancel);
      actions.appendChild(start);
      sheet.appendChild(actions);
    });
  }
  function imageFileToPixels(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        // 読み取りしきい値は幅921px基準で調整しているため、幅をそろえる
        var w = 921;
        var h = Math.round(img.height * w / img.width);
        var canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        var ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        resolve(ctx.getImageData(0, 0, w, h));
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('画像を読み込めませんでした: ' + file.name));
      };
      img.src = url;
    });
  }
  function cropToCanvas(crop) {
    var canvas = document.createElement('canvas');
    canvas.width = crop.width; canvas.height = crop.height;
    canvas.getContext('2d').putImageData(
      new ImageData(crop.data, crop.width, crop.height), 0, 0);
    return canvas;
  }
  function buildDictionary() {
    var seen = {}, dict = [];
    DATA.DICTIONARY.forEach(function (d) {
      var key = d.name + '|' + d.category;
      if (!seen[key]) { seen[key] = 1; dict.push(d); }
    });
    state.individuals.forEach(function (ind) {
      allSecrets(ind).forEach(function (s) {
        var key = s.name + '|' + s.category;
        if (!seen[key]) { seen[key] = 1; dict.push({ name: s.name, category: s.category }); }
      });
    });
    return dict;
  }
  async function runOcr(files, onProgress) {
    var OCR = global.SecretOCR;
    onProgress(0.02, 'OCRエンジンを準備しています…（初回は数MBのダウンロードがあります）');
    await loadTesseractScript();
    if (!ocrWorker) {
      ocrWorker = await global.Tesseract.createWorker('jpn', 1, {
        logger: function (m) {
          if (m.status === 'loading language traineddata' || m.status === 'downloading') {
            onProgress(0.02 + m.progress * 0.1, '日本語データをダウンロードしています… ' + Math.round(m.progress * 100) + '%');
          }
        }
      });
    }
    var worker = ocrWorker;
    async function ocrCrop(crop, psm, whitelist) {
      var params = { tessedit_pageseg_mode: String(psm), preserve_interword_spaces: '0' };
      if (whitelist) params.tessedit_char_whitelist = whitelist;
      await worker.setParameters(params);
      var result = await worker.recognize(cropToCanvas(crop));
      if (whitelist) await worker.setParameters({ tessedit_char_whitelist: '' });
      return result.data.text.replace(/\s+/g, ' ').trim();
    }
    var dict = buildDictionary();
    var imageResults = [];
    var totalCards = 0, doneCards = 0;
    var prepared = [];
    for (var fi = 0; fi < files.length; fi++) {
      if (ocrCancelled) throw new Error('キャンセルされました。');
      var img = await imageFileToPixels(files[fi]);
      var det = OCR.detectCards(img);
      prepared.push({ img: img, det: det, bands: OCR.detectBands(img) });
      totalCards += det.cards.length;
    }
    for (var i = 0; i < prepared.length; i++) {
      var p = prepared[i];
      var res = {
        layout: p.det.layout, partialBottom: p.det.partialBottom,
        sections: [], headerName: '', headerPower: null, powerRaw: ''
      };
      if (p.det.layout === 'detail') {
        res.headerName = (await ocrCrop(OCR.cropRegionForOcr(p.img, 55, 406, 330, 458, 'white', 3), 7)).replace(/\s/g, '');
        var powRaw = await ocrCrop(OCR.cropRegionForOcr(p.img, 130, 808, 340, 862, 'white', 3), 7, '0123456789,');
        res.powerRaw = powRaw;
        var m = powRaw.replace(/,/g, '').match(/\d{4,6}/);
        res.headerPower = m ? parseInt(m[0], 10) : null;
      }
      var sections = [{ bandName: null, isSource: false, secrets: [] }];
      var cur = sections[0];
      var bandQueue = p.bands.slice();
      for (var ci = 0; ci < p.det.cards.length; ci++) {
        if (ocrCancelled) throw new Error('キャンセルされました。');
        var card = p.det.cards[ci];
        while (bandQueue.length && card.y0 > bandQueue[0].y1) {
          var band = bandQueue.shift();
          var s = p.img.width / 921;
          var bandName = (await ocrCrop(
            OCR.cropRegionForOcr(p.img, 188, band.y0 / s, 520, band.y1 / s, 'white', 4), 7)).replace(/\s/g, '');
          cur = { bandName: bandName, isSource: band.hasSourceLabel, secrets: [] };
          sections.push(cur);
        }
        var cat = OCR.categoryGroupOf(p.img, card);
        var stars = OCR.starsOf(p.img, card);
        var best = null;
        var stricts = [true, false];
        for (var si = 0; si < stricts.length; si++) {
          var raw = await ocrCrop(OCR.cropCardForOcr(p.img, card, cat, stricts[si]), 6);
          var sec = OCR.secretFromOcr(raw, cat, stars, dict);
          if (!best || sec.score > best.score) best = sec;
          if (best.score >= 0.99) break;
        }
        best.layout = p.det.layout;
        doneCards++;
        onProgress(0.12 + 0.85 * (totalCards ? doneCards / totalCards : 1),
          '読み取り中… ' + (i + 1) + '/' + prepared.length + '枚目（秘伝 ' + doneCards + '/' + totalCards + '）');
        if (OCR.shouldSkip(stars, best)) continue;
        cur.secrets.push(best);
      }
      res.sections = sections.filter(function (sec) { return sec.secrets.length || sec.bandName; });
      if (!res.sections.length) {
        res.sections = [];
      }
      imageResults.push(res);
    }
    var assembled = OCR.assemble(imageResults);
    if (!assembled.selfSecrets.length && !assembled.sources[0].secrets.length) {
      throw new Error('秘伝カードを読み取れませんでした。モンスター詳細（伝授タブ）か秘伝一覧のスクリーンショットを選んでください。');
    }
    var warnings = assembled.warnings.slice();
    var hasDetail = imageResults.some(function (r) { return r.layout === 'detail'; });
    var hasList = imageResults.some(function (r) { return r.layout === 'list'; });
    if (hasDetail && !hasList) {
      warnings.push('詳細画面だけでは伝授元が読み取れません。秘伝一覧のスクリーンショットも一緒に選ぶと伝授元まで登録できます。');
    }
    if (!assembled.sources[0].secrets.length || !assembled.sources[1].secrets.length) {
      warnings.push('伝授元が2体分そろっていないようです。秘伝一覧を下までスクロールして撮った分も選ぶと確実です。');
    }
    var powerRaw = '';
    imageResults.forEach(function (r) { if (r.powerRaw) powerRaw = r.powerRaw; });
    var powerWarn = !assembled.totalPower || String(assembled.totalPower).length < 5;
    if (powerWarn && powerRaw) {
      warnings.push('総合力がうまく読めませんでした（読み取り: ' + powerRaw + '）。確認画面で直してください。');
    }
    var kind = assembled.selfSecrets.some(function (sec) { return sec.category === 'ノーブル'; })
      ? 'ノーブル' : 'レア';
    var speciesHint = '';
    assembled.selfSecrets.forEach(function (sec) {
      if (sec.category === 'モン類') speciesHint = sec.name;
    });
    return {
      name: assembled.name, species: '', color: '', kind: kind,
      totalPower: assembled.totalPower, memo: '', photo: null,
      hiden: assembled.selfSecrets,
      sources: assembled.sources.map(function (src) {
        return { name: src.name, hiden: src.secrets };
      }),
      warnings: warnings, nameWarn: true, powerWarn: powerWarn, speciesHint: speciesHint
    };
  }

  // ---------- JSON書き出し/読み込み ----------
  function exportJson() {
    var blob = new Blob([serializeData(state)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var d = new Date();
    var stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    a.href = url;
    a.download = 'secret-records-' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function importJsonFile(file) {
    file.text().then(function (text) {
      var imported;
      try {
        imported = parseImport(text);
      } catch (e) {
        alert(e.message);
        return;
      }
      openModal(function (sheet, close) {
        sheet.appendChild(el('h2', null, 'JSON読み込み'));
        sheet.appendChild(el('p', 'ocr-guide',
          '個体記録 ' + imported.individuals.length + '件 / ロード秘伝 ' + imported.lords.length +
          '件が入っています。どうしますか？'));
        var actions = el('div', 'modal-actions');
        var cancel = el('button', 'btn', 'キャンセル');
        cancel.addEventListener('click', close);
        var append = el('button', 'btn', '今の記録に追加');
        append.addEventListener('click', function () {
          var existingIds = {};
          state.individuals.concat(state.lords).forEach(function (x) { existingIds[x.id] = 1; });
          imported.individuals.concat(imported.lords).forEach(function (x) {
            if (existingIds[x.id]) x.id = uid();
          });
          state.individuals = state.individuals.concat(imported.individuals);
          state.lords = state.lords.concat(imported.lords);
          if (saveState()) { close(); renderIndividuals(); renderLords(); }
        });
        var replace = el('button', 'btn primary', '置き換える');
        replace.addEventListener('click', function () {
          if (!confirm('今の記録（個体 ' + state.individuals.length + '件 / ロード ' + state.lords.length +
              '件）を消して、読み込んだ内容に置き換えますか？')) return;
          state.individuals = imported.individuals;
          state.lords = imported.lords;
          ui.openIds = {}; ui.lordOpenIds = {};
          if (saveState()) { close(); renderIndividuals(); renderLords(); }
        });
        actions.appendChild(cancel);
        actions.appendChild(append);
        actions.appendChild(replace);
        sheet.appendChild(actions);
      });
    }).catch(function () { alert('ファイルを読めませんでした。'); });
  }

  // ---------- 初期化 ----------
  function switchTab(tab) {
    ui.tab = tab;
    document.getElementById('tab-individuals').classList.toggle('active', tab === 'individuals');
    document.getElementById('tab-lords').classList.toggle('active', tab === 'lords');
    document.getElementById('view-individuals').hidden = tab !== 'individuals';
    document.getElementById('view-lords').hidden = tab !== 'lords';
  }
  function renderViewMode() {
    document.querySelectorAll('#view-mode button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mode') === state.settings.viewMode);
    });
  }
  function init() {
    loadState();
    renderViewMode();
    renderIndividuals();
    renderLords();
    updateStorageInfo();
    refreshFilterChrome();

    document.getElementById('tab-individuals').addEventListener('click', function () { switchTab('individuals'); });
    document.getElementById('tab-lords').addEventListener('click', function () { switchTab('lords'); });
    document.querySelectorAll('#view-mode button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.settings.viewMode = b.getAttribute('data-mode');
        saveState();
        renderViewMode();
        renderIndividuals();
      });
    });
    document.getElementById('btn-ocr').addEventListener('click', openOcrModal);
    document.getElementById('btn-add-individual').addEventListener('click', function () { openIndividualForm(null); });
    document.getElementById('btn-add-lord').addEventListener('click', function () { openLordForm(null); });

    var searchInd = document.getElementById('search-individuals');
    searchInd.addEventListener('input', function () {
      ui.indPending.search = searchInd.value.trim();
      refreshFilterChrome();
    });
    searchInd.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') document.getElementById('btn-search-individuals').click();
    });
    document.getElementById('btn-filter-individuals').addEventListener('click', function () {
      ui.indPanelOpen = !ui.indPanelOpen;
      ui.otherOpen = false;
      var panel = document.getElementById('filter-panel-individuals');
      panel.hidden = !ui.indPanelOpen;
      if (ui.indPanelOpen) renderIndividualFilterPanel();
    });
    document.getElementById('btn-search-individuals').addEventListener('click', function () {
      ui.indApplied = clone(ui.indPending);
      refreshFilterChrome();
      renderIndividuals();
    });

    var searchLord = document.getElementById('search-lords');
    searchLord.addEventListener('input', function () {
      ui.lordPending.search = searchLord.value.trim();
      refreshFilterChrome();
    });
    searchLord.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') document.getElementById('btn-search-lords').click();
    });
    document.getElementById('btn-filter-lords').addEventListener('click', function () {
      ui.lordPanelOpen = !ui.lordPanelOpen;
      var panel = document.getElementById('filter-panel-lords');
      panel.hidden = !ui.lordPanelOpen;
      if (ui.lordPanelOpen) renderLordFilterPanel();
    });
    document.getElementById('btn-search-lords').addEventListener('click', function () {
      ui.lordApplied = clone(ui.lordPending);
      refreshFilterChrome();
      // 検索で一致したカードは自動で開く
      if (ui.lordApplied.search || ui.lordApplied.abilities.length) {
        state.lords.forEach(function (l) {
          if (matchesLord(l, ui.lordApplied)) ui.lordOpenIds[l.id] = true;
        });
      }
      renderLords();
    });

    document.getElementById('btn-export').addEventListener('click', exportJson);
    var fileImport = document.getElementById('file-import');
    document.getElementById('btn-import').addEventListener('click', function () { fileImport.click(); });
    fileImport.addEventListener('change', function () {
      if (fileImport.files[0]) importJsonFile(fileImport.files[0]);
      fileImport.value = '';
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
