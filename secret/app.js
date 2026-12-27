// LINEモンスターファーム 秘伝記録アプリ WEB独立版
// 静的ホスティングにそのまま置ける構成。データはlocalStorage、JSON書き出し/読み込み対応。
(function (global) {
  'use strict';
  var DATA = global.SecretData;
  var STORAGE_KEY = 'lmf-secret-web-v1';
  var COMPAT_HANDOFF_KEY = 'lmfCompat.fromSecret.v1'; // 相性検索への受け渡し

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
    var nobleStars = 0, lordStars = 0;
    bodies.forEach(function (hiden) {
      hiden.forEach(function (s) {
        if (s.category === 'ノーブル') nobleStars += Number(s.stars) || 0;
        if (s.category === 'ロード') lordStars += Number(s.stars) || 0;
      });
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
    return { common3: common3, common2: common2, nobleStars: nobleStars, lordStars: lordStars, bodyCards: bodyCards };
  }
  function allSecrets(ind) {
    return bodiesOf(ind).reduce(function (a, b) { return a.concat(b); }, []);
  }
  function defaultIndividualFilter() {
    return {
      search: '', scope: 'all', boss: '', nora: [], noraMode: 'AND',
      cats: [], ranks: [], kinds: [], colors: [], species: [], sort: 'updatedDesc'
    };
  }
  function scopedSecrets(ind, f) {
    if (f.scope === 'body') return ind.hiden || [];
    if (f.scope === 'sources') {
      return (ind.sources || []).reduce(function (a, s) { return a.concat(s.hiden || []); }, []);
    }
    return allSecrets(ind);
  }
  // Muse版と同じく、ひらがな→カタカナに寄せて部分一致しやすくする
  function foldSearch(text) {
    return String(text == null ? '' : text).toLowerCase()
      .replace(/[ぁ-ゖ]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) + 0x60); });
  }
  function matchesIndividual(ind, f) {
    var secrets = scopedSecrets(ind, f);
    if (f.search) {
      var q = foldSearch(f.search.trim());
      // 検索対象はMuse版と同じ: 種族・名前・メモ・対象範囲の秘伝名と、
      // 本人の秘伝だけのとき以外は伝授元の名前・種族。オーラ色・種別は含めない。
      var haystacks = [ind.species, ind.name, ind.memo]
        .concat(secrets.map(function (s) { return s.name; }));
      if (f.scope !== 'body') {
        (ind.sources || []).forEach(function (s) { haystacks.push(s.name, s.species); });
      }
      if (q && !haystacks.some(function (s) { return foldSearch(s).indexOf(q) >= 0; })) return false;
    }
    if (f.boss && !secrets.some(function (s) { return s.category === 'ボスモン' && s.name === f.boss; })) return false;
    if (f.nora.length) {
      var noraNames = {};
      secrets.forEach(function (s) { if (s.category === 'ノラモン') noraNames[s.name] = 1; });
      var hit = f.noraMode === 'AND'
        ? f.nora.every(function (n) { return noraNames[n]; })
        : f.nora.some(function (n) { return noraNames[n]; });
      if (!hit) return false;
    }
    // カテゴリとランクは同じ秘伝で両方に合うものがあるかで判定する（Muse版と同じ）。
    // ランクは星未記録を 'none'（ランクなし）として扱い、★1とはみなさない。
    if (f.cats.length || f.ranks.length) {
      var catRankHit = secrets.some(function (s) {
        return (!f.cats.length || f.cats.indexOf(s.category) >= 0) &&
          (!f.ranks.length || f.ranks.indexOf(s.stars == null ? 'none' : Number(s.stars)) >= 0);
      });
      if (!catRankHit) return false;
    }
    if (f.kinds.length && f.kinds.indexOf(ind.kind) < 0) return false;
    if (f.colors.length && f.colors.indexOf(ind.color) < 0) return false;
    if (f.species.length && f.species.indexOf(ind.species) < 0) return false;
    return true;
  }
  // 同点のときはMuse版と同じく新しい記録（idが大きい方）を先にする。
  // WEB版のidは文字列もあるため、数値同士は数値で、それ以外は文字列で比べる。
  function byIdDesc(a, b) {
    var na = Number(a.id), nb = Number(b.id);
    if (isFinite(na) && isFinite(nb) && String(a.id).trim() !== '' && String(b.id).trim() !== '') return nb - na;
    return String(b.id).localeCompare(String(a.id));
  }
  // 並び順はMuse版と同じ4種: 更新が新しい順／種族順／秘伝が多い順／星数が多い順
  function sortIndividuals(list, sortKey) {
    var arr = list.slice();
    var total = function (ind) {
      return (ind.hiden || []).length +
        (ind.sources || []).reduce(function (n, s) { return n + (s.hiden || []).length; }, 0);
    };
    var speciesIndex = function (ind) {
      var i = DATA.SPECIES_ORDER.indexOf(ind.species);
      return i < 0 ? DATA.SPECIES_ORDER.length : i;
    };
    switch (sortKey) {
      case 'species':
        arr.sort(function (a, b) { return speciesIndex(a) - speciesIndex(b) || byIdDesc(a, b); }); break;
      case 'hidenCount':
        arr.sort(function (a, b) { return total(b) - total(a) || byIdDesc(a, b); }); break;
      case 'stars':
        arr.sort(function (a, b) {
          return (b.stars == null ? -1 : b.stars) - (a.stars == null ? -1 : a.stars) || byIdDesc(a, b);
        }); break;
      default: // updatedDesc（更新が新しい順）
        arr.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0) || byIdDesc(a, b); });
    }
    return arr;
  }
  // ロード記録の並び順もMuse版と同じ3種: 更新が新しい順／星数が多い順／保持能力が多い順
  function sortLords(list, sortKey) {
    var arr = list.slice();
    switch (sortKey) {
      case 'starsDesc':
        arr.sort(function (a, b) {
          return (b.stars == null ? -1 : b.stars) - (a.stars == null ? -1 : a.stars) || byIdDesc(a, b);
        }); break;
      case 'abilitiesDesc':
        arr.sort(function (a, b) { return (b.abilities || []).length - (a.abilities || []).length || byIdDesc(a, b); }); break;
      default: // updatedDesc
        arr.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0) || byIdDesc(a, b); });
    }
    return arr;
  }
  // ボスモン絞り込み候補（Muse版と同じ）: 既知6種＋記録に現れた名前を、
  // 持つ個体数（本人・伝授元のどこかに付いている個体を1体と数える）の多い順に並べる。
  // 同数は既知リストの順。未登録（count 0）は薄く表示して選べなくする。
  function bossOptions(individuals) {
    var counts = {}, extra = [];
    (individuals || []).forEach(function (ind) {
      var names = {};
      allSecrets(ind).forEach(function (s) {
        if (s.category === 'ボスモン') names[s.name] = 1;
      });
      Object.keys(names).forEach(function (name) {
        if (!(name in counts)) { counts[name] = 0; if (DATA.BOSSMON_KNOWN.indexOf(name) < 0) extra.push(name); }
        counts[name]++;
      });
    });
    var names = DATA.BOSSMON_KNOWN.concat(extra);
    return names
      .map(function (name) { return { name: name, count: counts[name] || 0 }; })
      .sort(function (a, b) {
        return b.count - a.count || names.indexOf(a.name) - names.indexOf(b.name);
      });
  }
  // 絞り込みのカテゴリ候補: 候補11種＋登録済みの候補外カテゴリ（ソロモン等）。
  // 候補外は件数の多い順（同数は名前順）で末尾に加える（Muse版の登録済みカテゴリと同じ）。
  function categoryOptions(individuals) {
    var counts = {};
    (individuals || []).forEach(function (ind) {
      allSecrets(ind).forEach(function (s) {
        if (s.category && DATA.CATEGORIES.indexOf(s.category) < 0) {
          counts[s.category] = (counts[s.category] || 0) + 1;
        }
      });
    });
    var extra = Object.keys(counts).sort(function (a, b) {
      return counts[b] - counts[a] || a.localeCompare(b, 'ja');
    });
    return DATA.CATEGORIES.concat(extra);
  }
  function defaultLordFilter() {
    return { search: '', abilities: [], abilityMode: 'AND', colors: [], stars: [], sort: 'updatedDesc' };
  }
  function matchesLord(lord, f) {
    if (f.search) {
      var q = foldSearch(f.search.trim());
      // 検索対象はMuse版と同じ: 名前・種族・ロード秘伝名・メモ・保持能力・
      // 本人と伝授元の秘伝名・伝授元の名前。オーラ色・伝授元の種族は含めない。
      var haystacks = [lord.name, lord.species, lord.lordName, lord.memo]
        .concat(lord.abilities || [])
        .concat((lord.hiden || []).map(function (sec) { return sec.name; }));
      (lord.sources || []).forEach(function (src) {
        haystacks.push(src.name);
        (src.hiden || []).forEach(function (sec) { haystacks.push(sec.name); });
      });
      if (q && !haystacks.some(function (s) { return foldSearch(s).indexOf(q) >= 0; })) return false;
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
    if (f.stars.length && (lord.stars == null || f.stars.indexOf(Number(lord.stars)) < 0)) return false;
    return true;
  }
  // 星ランク: 未記録・読めない値は null（ランクなし）。★1とはみなさない。
  function normalizeRankStars(v) {
    if (v == null || v === '') return null;
    var n = parseInt(v, 10);
    if (!isFinite(n)) return null;
    return Math.max(1, Math.min(6, n));
  }
  function normalizeSecret(s) {
    s = s || {};
    var name = String(s.name || '').trim();
    // カテゴリ候補11種にない値（ソロモン等）も既存データとしてそのまま残す。
    // 勝手に「大会」へ寄せると表示・検索が壊れるため。
    var category = String(s.category || '').trim();
    if (category === 'ノーブル' || name === 'ノーブル' || /^高貴なる/.test(name)) { name = 'ノーブル'; category = 'ノーブル'; }
    var stars = normalizeRankStars(s.stars != null ? s.stars : s.rankStars);
    return { name: name, category: category, stars: stars };
  }
  var COLOR_ENUM = { red: '赤', blue: '青', yellow: '黄', green: '緑', white: '白', black: '黒' };
  var KIND_ENUM = { rare: 'レア', noble: 'ノーブル', lord: 'ロード' };
  function normalizeSpeciesValue(v) {
    if (typeof v === 'number' && DATA.SPECIES_ORDER[v]) return DATA.SPECIES_ORDER[v];
    return DATA.SPECIES_ORDER.indexOf(v) >= 0 ? v : String(v || '');
  }
  // 写真は data URL のほか、Muse版形式の photoBase64 / photo:{dataBase64,mimeType} も受ける。
  // photoKey（Muse版の参照だけ）には画像本体が無いので表示できず、null になる。
  function normalizePhoto(x) {
    if (!x) return null;
    if (typeof x.photo === 'string' && x.photo.indexOf('data:image/') === 0) return x.photo;
    var b64 = null, mime = null;
    if (typeof x.photoBase64 === 'string' && x.photoBase64) {
      b64 = x.photoBase64; mime = x.photoMimeType || x.photoContentType;
    } else if (x.photo && typeof x.photo === 'object' && typeof x.photo.dataBase64 === 'string') {
      b64 = x.photo.dataBase64; mime = x.photo.mimeType || x.photo.contentType;
    }
    if (!b64) return null;
    if (b64.indexOf('data:image/') === 0) return b64;
    if (!/^image\/(jpeg|png|webp|gif)$/.test(mime || '')) mime = 'image/jpeg';
    return 'data:' + mime + ';base64,' + b64.replace(/\s+/g, '');
  }
  function normalizeSources(x) {
    var sources = ((x && x.sources) || []).slice(0, 2).map(function (s) {
      return {
        name: String((s && s.name) || ''),
        species: s ? normalizeSpeciesValue(s.species != null ? s.species : s.speciesIndex) : '',
        photo: normalizePhoto(s),
        hiden: ((s && s.hiden) || []).map(normalizeSecret).filter(function (s2) { return s2.name; })
      };
    });
    while (sources.length < 2) sources.push({ name: '', species: '', photo: null, hiden: [] });
    return sources;
  }
  function normalizeIndividual(x) {
    x = x || {};
    var kind = DATA.KINDS.indexOf(x.kind) >= 0 ? x.kind : (KIND_ENUM[x.kind] || x.kindLabel || 'レア');
    // 星数（ノーブル／ロードの任意の数値。並び順「星数が多い順」で使う）。
    // レアはMuse版と同じく未設定（null）にする。
    var starsNum = x.stars == null || x.stars === '' ? null : parseInt(x.stars, 10);
    return {
      id: String(x.id || uid()),
      name: String(x.name || ''),
      species: normalizeSpeciesValue(x.species != null ? x.species : x.speciesIndex),
      color: COLOR_ENUM[x.color] || String(x.colorLabel || x.color || ''),
      kind: kind,
      stars: kind === 'レア' || starsNum === null || !isFinite(starsNum) ? null : Math.max(0, Math.min(999, starsNum)),
      totalPower: x.totalPower == null || x.totalPower === '' ? null : Number(String(x.totalPower).replace(/,/g, '')) || null,
      memo: String(x.memo || ''),
      photo: normalizePhoto(x),
      hiden: (x.hiden || []).map(normalizeSecret).filter(function (s) { return s.name; }),
      sources: normalizeSources(x),
      createdAt: Number(x.createdAt) || Date.now(),
      updatedAt: Number(x.updatedAt) || Date.now()
    };
  }
  function normalizeLord(x) {
    x = x || {};
    var hiden = (x.hiden || []).map(normalizeSecret).filter(function (sec) { return sec.name; });
    var lordName = String(x.lordName || x.lordHidenName || '');
    // ロード秘伝の星数も未記録は null（★1扱いしない。Muse版と同じ）
    var stars = normalizeRankStars(x.stars);
    if (!hiden.length && lordName) hiden = [{ name: lordName, category: 'ロード', stars: stars }];
    var ownLord = hiden.filter(function (sec) { return sec.category === 'ロード'; })[0];
    if (ownLord) { lordName = ownLord.name; stars = ownLord.stars; }
    return {
      id: String(x.id || uid()),
      name: String(x.name || ''),
      species: normalizeSpeciesValue(x.species != null ? x.species : x.speciesIndex),
      color: COLOR_ENUM[x.color] || String(x.colorLabel || x.color || ''),
      kind: DATA.KINDS.indexOf(x.kind) >= 0 ? x.kind : (KIND_ENUM[x.kind] || x.kindLabel || 'ロード'),
      lordName: lordName,
      stars: stars,
      abilities: (x.abilities || []).map(function (a) {
        return String(a && typeof a === 'object' ? a.name || '' : a).trim();
      }).filter(Boolean),
      hiden: hiden,
      sources: normalizeSources(x),
      memo: String(x.memo || ''),
      photo: normalizePhoto(x),
      totalPower: x.totalPower == null || x.totalPower === '' ? null : Number(String(x.totalPower).replace(/,/g, '')) || null,
      createdAt: Number(x.createdAt) || Date.now(),
      updatedAt: Number(x.updatedAt) || Date.now()
    };
  }
  function serializeData(state) {
    return JSON.stringify({
      app: 'lmf-secret-web', version: 2, exportedAt: new Date().toISOString(),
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
    var raw = (individuals || []).concat(lords || []);
    // Muse版書き出しは写真が photoKey 参照だけで画像本体が入っていない
    var photoRefOnly = raw.filter(function (x) {
      return x && x.photoKey && !normalizePhoto(x);
    }).length;
    return {
      individuals: (individuals || []).map(normalizeIndividual),
      lords: (lords || []).map(normalizeLord),
      photoRefOnly: photoRefOnly
    };
  }
  function isFilterActive(f, defaults) {
    return JSON.stringify(f) !== JSON.stringify(defaults);
  }
  // 長い秘伝名の改行（Muse版と同じ）: 表示幅の目安（全角=1、半角≒0.58）
  function hidenNameWeight(text) {
    var weight = 0;
    String(text).split('').forEach(function (ch) {
      var code = ch.charCodeAt(0);
      weight += code < 0x2000 ? (ch === ' ' ? 0.3 : 0.58) : 1;
    });
    return weight;
  }
  // 2行に分けるときは単語の切れ目で分け、2行の長さがなるべく揃う位置で切る。
  // 例: ワールドモンスターズ杯 → ワールド／モンスターズ杯
  function splitHidenName(name) {
    var chunks = [name];
    try {
      var segmenter = new Intl.Segmenter('ja', { granularity: 'word' });
      chunks = Array.from(segmenter.segment(name)).map(function (part) { return part.segment; });
    } catch (e) { chunks = [name]; }
    var attachToPrev = /^[の・ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ）」』]$/;
    var merged = [];
    chunks.forEach(function (chunk) {
      var prev = merged[merged.length - 1];
      if (prev !== undefined && (attachToPrev.test(chunk) || chunk === 'ズ')) {
        merged[merged.length - 1] = prev + chunk;
      } else {
        merged.push(chunk);
      }
    });
    if (merged.length >= 2) {
      var best = null, bestScore = Infinity;
      for (var i = 1; i < merged.length; i++) {
        var first = merged.slice(0, i).join('');
        var second = merged.slice(i).join('');
        var w1 = hidenNameWeight(first), w2 = hidenNameWeight(second);
        var score = Math.max(w1, w2) + (w1 < 2 ? 2 : 0) + (w2 < 2 ? 2 : 0);
        if (score < bestScore) { bestScore = score; best = [first, second]; }
      }
      if (best) return best;
    }
    var chars = String(name).split('');
    var cut = Math.ceil(chars.length / 2);
    while (cut < chars.length - 1 && attachToPrev.test(chars[cut] || '')) cut += 1;
    return [chars.slice(0, cut).join(''), chars.slice(cut).join('')];
  }
  // 少し長い名前は1行のまま文字を小さく、とても長い名前は切れ目で2行に分ける
  function hidenNameLines(name) {
    return hidenNameWeight(name) >= 10 ? splitHidenName(name) : [name];
  }

  var Pure = {
    uid: uid, fmtNum: fmtNum, summaryOf: summaryOf, matchesIndividual: matchesIndividual,
    sortIndividuals: sortIndividuals, sortLords: sortLords, matchesLord: matchesLord,
    bossOptions: bossOptions, categoryOptions: categoryOptions, foldSearch: foldSearch,
    normalizeIndividual: normalizeIndividual, normalizeLord: normalizeLord, normalizeSecret: normalizeSecret,
    serializeData: serializeData, parseImport: parseImport,
    defaultIndividualFilter: defaultIndividualFilter, defaultLordFilter: defaultLordFilter,
    isFilterActive: isFilterActive, hidenNameLines: hidenNameLines,
    hidenNameWeight: hidenNameWeight, STORAGE_KEY: STORAGE_KEY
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
    openIds: {}, lordOpenIds: {}, lordViewIds: {},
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
  var SPECIES_ICONS = {
    'ガリ': 'gali', 'ヒノトリ': 'hinotori', 'メタルナー': 'metalner', 'ユグドラシル': 'yggdrasil',
    'ザン': 'zan', 'モッチー': 'mocchi', 'ゲル': 'gel', 'ウンディーネ': 'undine', 'プラント': 'plant',
    'シンリュウ': 'shinryu', 'アーク': 'arc', 'ピクシー': 'pixie', 'ドラゴン': 'dragon',
    'デュラハン': 'dullahan', 'スエゾー': 'suezo', 'ネンドロ': 'nendoro', 'ナーガ': 'naga',
    'ケンタウロス': 'centaur', 'ディノ': 'dino', 'ライガー': 'liger', 'ハム': 'hamu',
    'グジラ': 'gujira', 'キュービ': 'kyubi', 'アローヘッド': 'arrowhead', 'ジョーカー': 'joker',
    'ワーム': 'worm', 'カワズモー': 'kawazumo', 'キジン': 'kijin', 'ゴースト': 'ghost',
    'ヘンガー': 'henger', 'ゴーレム': 'golem', 'ニャー': 'nyaa', 'モノリス': 'monolith',
    'イルミネ': 'illumine'
  };
  var AURA_COLORS = {
    '赤': ['#e5484d', '#fff'], '青': ['#3e7bfa', '#fff'], '黄': ['#e8b93c', '#3a2c05'],
    '緑': ['#3fae6a', '#fff'], '白': ['#e8e6df', '#44403a'], '黒': ['#2a2a33', '#f2f0e9']
  };
  function speciesIcon(species, cls) {
    var file = SPECIES_ICONS[species];
    if (!file) return null;
    var img = el('img', cls || '');
    img.src = 'icons/' + file + '.jpg';
    img.alt = species;
    img.loading = 'lazy';
    return img;
  }
  function auraChip(color) {
    if (!color) return null;
    var chip = el('span', 'aura-chip', color);
    var c = AURA_COLORS[color];
    if (c) { chip.style.background = c[0]; chip.style.color = c[1]; }
    return chip;
  }
  // 血統列「親＝祖父×祖母」。伝授元種族がデータにある場合だけ出す
  function lineageEl(ind) {
    var srcSpecies = (ind.sources || []).map(function (s) { return s.species; });
    if (!srcSpecies.some(function (s) { return !!s; })) return null;
    var parent = speciesIcon(ind.species);
    if (!parent) return null;
    var wrap = el('span', 'lineage');
    wrap.appendChild(parent);
    wrap.appendChild(el('span', 'lineage-sep', '＝'));
    srcSpecies.forEach(function (sp, i) {
      if (i > 0) wrap.appendChild(el('span', 'lineage-sep', '×'));
      var icon = speciesIcon(sp);
      wrap.appendChild(icon || el('span', 'lineage-sep', '？'));
    });
    return wrap;
  }
  function metaLine(record, showKind) {
    var line = el('div', 'card-meta');
    if (record.species) line.appendChild(el('span', 'meta-species', record.species));
    var aura = auraChip(record.color);
    if (aura) line.appendChild(aura);
    if (showKind && record.kind) line.appendChild(el('span', 'kind-chip', record.kind));
    var lineage = lineageEl(record);
    if (lineage) line.appendChild(lineage);
    return line;
  }
  function starsHtml(stars) {
    var span = el('span', 'stars');
    if (stars == null) return span; // ランクなしは星を出さない（Muse版と同じ）
    for (var i = 0; i < 3; i++) {
      var cls = stars <= 3 ? (i < stars ? 'star-y' : 'star-g') : (i < stars - 3 ? 'star-p' : 'star-y');
      var s = el('span', cls, '★');
      span.appendChild(s);
    }
    return span;
  }
  function secretCard(sec, withStars, hit) {
    var card = el('div', 'sec' + (withStars ? '' : ' summary-card') + (hit ? ' hit' : ''));
    card.setAttribute('data-cat', sec.category);
    card.appendChild(el('span', 'sec-wm', sec.category));
    var label = sec.name + (sec.count > 1 ? ' ×' + sec.count : '');
    var nameEl = el('span', 'sec-name');
    var lines = hidenNameLines(label);
    var longest = Math.max.apply(null, lines.map(hidenNameWeight));
    // カード幅（cqw）に合わせて、はみ出さない文字サイズにする（上限は通常サイズ）
    nameEl.style.fontSize = 'min(11px, calc(92cqw / ' + longest.toFixed(2) + '))';
    lines.forEach(function (line) { nameEl.appendChild(el('span', 'sec-name-line', line)); });
    card.appendChild(nameEl);
    if (withStars) card.appendChild(starsHtml(sec.stars));
    return card;
  }
  function secretGrid(secrets, hitFn) {
    var grid = el('div', 'sec-grid');
    secrets.forEach(function (s) { grid.appendChild(secretCard(s, true, hitFn && hitFn(s))); });
    return grid;
  }
  function photoEl(record) {
    if (record.photo) {
      var img = el('img', 'photo');
      img.src = record.photo;
      img.alt = record.name;
      return img;
    }
    var icon = speciesIcon(record.species);
    if (icon) {
      var holder = el('div', 'photo photo-icon');
      holder.appendChild(icon);
      return holder;
    }
    return el('div', 'photo photo-placeholder', record.species || '写真なし');
  }
  function nameLine(record) {
    var line = el('div', 'card-name');
    line.appendChild(el('span', 'name-text', record.name || '（名前なし）'));
    if (record.totalPower) line.appendChild(el('span', 'power', fmtNum(record.totalPower)));
    return line;
  }

  // 反映済み絞り込み条件に一致する秘伝セルか
  function secretHit(sec) {
    var f = ui.indApplied;
    if (f.boss && sec.category === 'ボスモン' && sec.name === f.boss) return true;
    if (f.nora.length && sec.category === 'ノラモン' && f.nora.indexOf(sec.name) >= 0) return true;
    if (f.cats.length && f.cats.indexOf(sec.category) >= 0) return true;
    if (f.ranks.length && f.ranks.indexOf(sec.stars == null ? 'none' : Number(sec.stars)) >= 0) return true;
    if (f.search && foldSearch(sec.name).indexOf(foldSearch(f.search.trim())) >= 0) return true;
    return false;
  }
  function summaryBox(sum, showCards, lordMode, inlineCompatBtn) {
    var box = el('div', 'summary-box');
    var nums = el('div', 'summary-nums' + (inlineCompatBtn ? ' has-compat' : ''));
    nums.innerHTML =
      '<span><span class="lbl">共通Ⅲ</span> <b>' + sum.common3 + '</b></span>' +
      '<span class="sep">・</span>' +
      '<span><span class="lbl">共通Ⅱ</span> <b>' + sum.common2 + '</b></span>' +
      '<span class="sep">・</span>' +
      '<span><span class="lbl">' + (lordMode ? 'ロード' : 'ノーブル') + '</span> <b>★' +
      (lordMode ? sum.lordStars : sum.nobleStars) + '</b></span>';
    // 要約表示では「相性検索へ」を数値の行の右端に入れ、行を増やさない
    if (inlineCompatBtn) nums.appendChild(inlineCompatBtn);
    box.appendChild(nums);
    if (showCards && sum.bodyCards.length) {
      var wrap = el('div', 'summary-cards');
      var grid = el('div', 'sec-grid');
      sum.bodyCards.forEach(function (s) { grid.appendChild(secretCard(s, false, lordMode ? false : secretHit(s))); });
      wrap.appendChild(grid);
      box.appendChild(wrap);
    }
    return box;
  }
  function cardActions(onEdit, onDup, onDel) {
    var actions = el('div', 'card-actions');
    var dup = el('button', 'btn small', '複製');
    dup.addEventListener('click', onDup);
    var del = el('button', 'btn small danger', '削除');
    del.addEventListener('click', onDel);
    var edit = el('button', 'btn small', '編集');
    edit.addEventListener('click', onEdit);
    actions.appendChild(dup); actions.appendChild(del); actions.appendChild(edit);
    return actions;
  }

  // 相性検索へ: 血統3つ（本人・伝授元2体）と共通/星数を渡して compat/ へ飛ぶ
  function goCompat(record, isLord) {
    var sum = summaryOf(record);
    var src = (record.sources || []).slice(0, 2);
    var payload = {
      name: record.name || '（名前なし）',
      totalPower: record.totalPower || null,
      isLord: !!isLord,
      species: [record.species || '', (src[0] && src[0].species) || '', (src[1] && src[1].species) || ''],
      common3: sum.common3, common2: sum.common2,
      nobleStars: sum.nobleStars, lordStars: sum.lordStars
    };
    try { localStorage.setItem(COMPAT_HANDOFF_KEY, JSON.stringify(payload)); } catch (e) {}
    location.href = '../compat/?v=20261227';
  }
  function compatButton(record, isLord, cls) {
    var b = el('button', 'btn small compat-link' + (cls ? ' ' + cls : ''), '相性検索へ');
    b.type = 'button';
    b.addEventListener('click', function (ev) {
      ev.stopPropagation();
      goCompat(record, isLord);
    });
    return b;
  }
  function compatRow(record, isLord) {
    var row = el('div', 'compat-link-row');
    row.appendChild(compatButton(record, isLord));
    return row;
  }

  // ---------- 個体一覧 ----------
  function renderIndividuals() {
    var list = document.getElementById('list-individuals');
    list.innerHTML = '';
    document.getElementById('tab-count-individuals').textContent = state.individuals.length;
    var filtered = sortIndividuals(
      state.individuals.filter(function (ind) { return matchesIndividual(ind, ui.indApplied); }),
      ui.indApplied.sort);
    var countEl = document.getElementById('count-individuals');
    var filtering = isFilterActive(ui.indApplied, defaultIndividualFilter());
    countEl.hidden = !filtering;
    if (filtering) countEl.textContent = filtered.length + '体を表示中';

    if (!state.individuals.length) {
      var empty = el('div', 'empty-state');
      empty.appendChild(el('p', 'empty-title', 'まだ記録がありません'));
      empty.appendChild(el('p', null, 'ゲームのスクリーンショットから読み取るか、手入力で追加してください。'));
      var b1 = el('button', 'btn primary', 'スクショから秘伝記録');
      b1.addEventListener('click', function () { openOcrModal('individual'); });
      var b2 = el('button', 'btn', '＋ 個体を追加');
      b2.addEventListener('click', function () { openIndividualForm(null); });
      var b3 = el('button', 'btn', 'JSON読み込み');
      b3.addEventListener('click', function () { document.getElementById('file-import').click(); });
      empty.appendChild(b1); empty.appendChild(b2); empty.appendChild(b3);
      list.appendChild(empty);
      return;
    }
    if (!filtered.length) {
      var none = el('div', 'empty-state');
      none.appendChild(el('p', 'empty-title', '条件に合う個体がありません'));
      list.appendChild(none);
      return;
    }
    filtered.forEach(function (ind) { list.appendChild(individualCard(ind)); });
  }
  function individualCard(ind) {
    var mode = state.settings.viewMode;
    var open = !!ui.openIds[ind.id];
    var sum = summaryOf(ind);
    var card = el('article', 'card');
    if (AURA_COLORS[ind.color]) card.style.setProperty('--aura', AURA_COLORS[ind.color][0]);

    var head = el('div', 'card-head');
    head.appendChild(photoEl(ind));
    var main = el('div', 'card-main');
    main.appendChild(nameLine(ind));
    main.appendChild(metaLine(ind, true));
    head.appendChild(main);
    head.appendChild(el('span', 'chevron', open ? '▾' : '▸'));
    var toggleOpen = function () {
      ui.openIds[ind.id] = !open;
      renderIndividuals();
    };
    head.addEventListener('click', toggleOpen);
    card.appendChild(head);
    var sumBox = summaryBox(sum, !open && mode === 'standard', false,
      (!open && mode === 'summary') ? compatButton(ind, false, 'compat-inline') : null);
    sumBox.classList.add('tappable');
    sumBox.addEventListener('click', toggleOpen);
    card.appendChild(sumBox);
    if (!open && mode === 'standard') card.appendChild(compatRow(ind, false));

    if (mode === 'detail' || open) {
      var panel = el('div', 'cream-panel');
      if (ind.hiden.length) panel.appendChild(secretGrid(ind.hiden, secretHit));
      else if (open) panel.appendChild(el('p', 'form-note', '本人の秘伝は未登録です。'));
      if (open) {
        (ind.sources || []).forEach(function (src, i) {
          if (!src.hiden.length && !src.name) return;
          var band = el('div', 'source-band');
          var icon = null;
          if (src.photo) {
            icon = el('img', 'source-icon');
            icon.src = src.photo;
            icon.alt = src.name || '';
          } else {
            icon = speciesIcon(src.species, 'source-icon');
          }
          if (icon) band.appendChild(icon); else band.classList.add('no-icon');
          band.appendChild(el('span', null, (i + 1) + '体目' + (src.name ? '　' + src.name : '')));
          panel.appendChild(band);
          if (src.hiden.length) panel.appendChild(secretGrid(src.hiden, secretHit));
        });
        if (ind.memo) panel.appendChild(el('div', 'memo', ind.memo));
        panel.appendChild(cardActions(
          function () { openIndividualForm(ind); },
          function () {
            var copy = normalizeIndividual(clone(ind));
            copy.id = uid(); copy.name = ind.name + '（複製）';
            copy.createdAt = copy.updatedAt = Date.now();
            state.individuals.push(copy);
            if (saveState()) renderIndividuals();
          },
          function () {
            if (!confirm('「' + ind.name + '」を削除しますか？')) return;
            state.individuals = state.individuals.filter(function (x) { return x.id !== ind.id; });
            if (saveState()) renderIndividuals();
          }));
      }
      var compatBottom = el('div', 'compat-link-row compat-link-bottom');
      compatBottom.appendChild(compatButton(ind, false));
      panel.appendChild(compatBottom);
      if (panel.childNodes.length) card.appendChild(panel);
    }
    return card;
  }

  // ---------- ロード一覧 ----------
  function renderLords() {
    var list = document.getElementById('list-lords');
    list.innerHTML = '';
    document.getElementById('tab-count-lords').textContent = state.lords.length;
    var filtered = sortLords(
      state.lords.filter(function (l) { return matchesLord(l, ui.lordApplied); }),
      ui.lordApplied.sort);
    var countEl = document.getElementById('count-lords');
    var filtering = isFilterActive(ui.lordApplied, defaultLordFilter());
    countEl.hidden = !filtering;
    if (filtering) countEl.textContent = filtered.length + '件を表示中';

    if (!state.lords.length) {
      var empty = el('div', 'empty-state');
      empty.appendChild(el('p', 'empty-title', 'ロード秘伝の記録はまだありません'));
      empty.appendChild(el('p', null, 'ロード秘伝を持つモンスターを1体ずつ記録できます。'));
      var b = el('button', 'btn primary', 'スクショからロード秘伝');
      b.addEventListener('click', function () { openOcrModal('lord'); });
      var b2 = el('button', 'btn', '＋ 記録を追加');
      b2.addEventListener('click', function () { openLordForm(null); });
      empty.appendChild(b); empty.appendChild(b2);
      list.appendChild(empty);
      return;
    }
    if (!filtered.length) {
      var none = el('div', 'empty-state');
      none.appendChild(el('p', 'empty-title', '条件に合う記録がありません'));
      list.appendChild(none);
      return;
    }
    filtered.forEach(function (lord) { list.appendChild(lordCard(lord)); });
  }
  function abilityKindClass(a) {
    if (/フォイル$/.test(a)) return 'foil';
    if (/I$/.test(a) && !/II$/.test(a)) return 'rank1';
    return 'rank2';
  }
  function lordCard(lord) {
    // 表示切り替えは通常タブと共通（要約/標準/詳細、最後の選択を引き継ぐ）
    var mode = state.settings.viewMode;
    var open = !!ui.lordOpenIds[lord.id];
    var expanded = open || mode === 'detail';
    var view = ui.lordViewIds[lord.id] || (allSecrets(lord).length ? 'secrets' : 'abilities');
    var sum = summaryOf(lord);
    var hasSecrets = allSecrets(lord).length > 0;
    var card = el('article', 'card');
    if (AURA_COLORS[lord.color]) card.style.setProperty('--aura', AURA_COLORS[lord.color][0]);
    var head = el('div', 'card-head');
    head.appendChild(photoEl(lord));
    var main = el('div', 'card-main');
    main.appendChild(nameLine(lord));
    main.appendChild(metaLine(lord, true));
    var lordLine = el('div', 'lord-line');
    lordLine.appendChild(el('span', 'lord-dot'));
    lordLine.appendChild(el('span', 'lord-name', lord.lordName || 'ロード秘伝'));
    if (lord.stars != null) {
      var starsText;
      if (lord.stars >= 4) {
        starsText = '★' + lord.stars;
      } else {
        starsText = '';
        for (var i = 0; i < 3; i++) starsText += i < lord.stars ? '★' : '☆';
      }
      lordLine.appendChild(el('span', 'lord-stars' + (lord.stars >= 4 ? ' pink' : ''), starsText));
    }
    main.appendChild(lordLine);
    head.appendChild(main);
    head.appendChild(el('span', 'chevron', open ? '▾' : '▸'));
    var toggleLordOpen = function () {
      ui.lordOpenIds[lord.id] = !open;
      renderLords();
    };
    head.addEventListener('click', toggleLordOpen);
    card.appendChild(head);

    var q = foldSearch(ui.lordApplied.search.trim());
    function abilityHit(a) {
      return (q && foldSearch(a).indexOf(q) >= 0) || ui.lordApplied.abilities.indexOf(a) >= 0;
    }
    function secretHitLord(sec) {
      return !!(q && foldSearch(sec.name).indexOf(q) >= 0);
    }

    if (!expanded) {
      if (hasSecrets) {
        // 要約は数値と保持能力の種類数だけ、標準はノラモン/ボスモンのカードも出す
        var sumBox = summaryBox(sum, mode === 'standard', true,
          mode === 'summary' ? compatButton(lord, true, 'compat-inline') : null);
        sumBox.classList.add('tappable');
        sumBox.addEventListener('click', toggleLordOpen);
        if (lord.abilities.length) {
          var abRow = el('div', 'summary-abilities');
          abRow.appendChild(el('span', 'summary-abilities-label',
            '保持能力 ' + lord.abilities.length + '種'));
          var hitAbilities = lord.abilities.filter(function (a) {
            return ui.lordApplied.abilities.indexOf(a) >= 0;
          });
          if (hitAbilities.length) {
            var hitWrap = el('span', 'ability-chips summary-hit-chips');
            hitAbilities.forEach(function (a) {
              hitWrap.appendChild(el('span',
                'ability-chip ability-chip-' + abilityKindClass(a) + ' hit', a));
            });
            abRow.appendChild(hitWrap);
          } else if (mode === 'standard') {
            abRow.appendChild(el('span', 'summary-abilities-hint', 'タップで秘伝・能力を開く'));
          }
          sumBox.appendChild(abRow);
        }
        card.appendChild(sumBox);
      } else if (lord.abilities.length) {
        var box = el('div', 'summary-box tappable');
        box.addEventListener('click', toggleLordOpen);
        if (mode === 'summary') {
          var abOnly = el('div', 'summary-abilities summary-abilities-only');
          abOnly.appendChild(el('span', 'summary-abilities-label',
            '保持能力 ' + lord.abilities.length + '種'));
          abOnly.appendChild(compatButton(lord, true, 'compat-inline'));
          box.appendChild(abOnly);
          card.appendChild(box);
          return card;
        }
        var wrap = el('div', 'ability-chips');
        lord.abilities.slice(0, 8).forEach(function (a) {
          wrap.appendChild(el('span', 'ability-chip' + (abilityHit(a) ? ' hit' : ''), a));
        });
        if (lord.abilities.length > 8) {
          wrap.appendChild(el('span', 'ability-chip', '…他' + (lord.abilities.length - 8)));
        }
        box.appendChild(wrap);
        card.appendChild(box);
      }
      // 要約で秘伝がある場合は要約の行の右端に入っているので、別の行は出さない
      if (!(mode === 'summary' && hasSecrets)) card.appendChild(compatRow(lord, true));
      return card;
    }

    if (hasSecrets) {
      var openSum = summaryBox(sum, false, true);
      openSum.classList.add('tappable');
      openSum.addEventListener('click', toggleLordOpen);
      card.appendChild(openSum);
    }
    var toggle = el('div', 'lord-view-toggle');
    [['secrets', '秘伝'], ['abilities', '能力 ' + lord.abilities.length + '種']].forEach(function (pair) {
      var b = el('button', view === pair[0] ? 'active' : '', pair[1]);
      b.type = 'button';
      b.addEventListener('click', function () {
        ui.lordViewIds[lord.id] = pair[0];
        renderLords();
      });
      toggle.appendChild(b);
    });
    card.appendChild(toggle);
    var panel = el('div', 'cream-panel');
    if (view === 'abilities') {
      if (lord.abilities.length) {
        var grid = el('div', 'ability-grid');
        lord.abilities.forEach(function (a) {
          grid.appendChild(el('div',
            'ability-card ' + abilityKindClass(a) + (abilityHit(a) ? ' hit' : ''), a));
        });
        panel.appendChild(grid);
      } else {
        panel.appendChild(el('p', 'form-note', '保持能力は未登録です。'));
      }
    } else {
      if (lord.hiden.length) panel.appendChild(secretGrid(lord.hiden, secretHitLord));
      else panel.appendChild(el('p', 'form-note', '本人の秘伝は未登録です。'));
      (lord.sources || []).forEach(function (src, si) {
        if (!src.hiden.length && !src.name) return;
        var band = el('div', 'source-band');
        var icon = null;
        if (src.photo) {
          icon = el('img', 'source-icon');
          icon.src = src.photo;
          icon.alt = src.name || '';
        } else {
          icon = speciesIcon(src.species, 'source-icon');
        }
        if (icon) band.appendChild(icon);
        else band.appendChild(el('span', 'source-unknown', '？'));
        band.appendChild(el('span', null, (si + 1) + '体目' + (src.name ? '　' + src.name : '')));
        panel.appendChild(band);
        if (src.hiden.length) panel.appendChild(secretGrid(src.hiden, secretHitLord));
      });
    }
    // 詳細表示では伝授元まで出すが、メモと編集・複製・削除は開いたときだけ（通常タブと同じ）
    if (open && lord.memo) panel.appendChild(el('div', 'memo', lord.memo));
    if (open) panel.appendChild(cardActions(
      function () { openLordForm(lord); },
      function () {
        var copy = normalizeLord(clone(lord));
        copy.id = uid(); copy.name = lord.name + '（複製）';
        copy.createdAt = copy.updatedAt = Date.now();
        state.lords.push(copy);
        if (saveState()) renderLords();
      },
      function () {
        if (!confirm('「' + lord.name + '」を削除しますか？')) return;
        state.lords = state.lords.filter(function (x) { return x.id !== lord.id; });
        if (saveState()) renderLords();
      }));
    var lordCompatBottom = el('div', 'compat-link-row compat-link-bottom');
    lordCompatBottom.appendChild(compatButton(lord, true));
    panel.appendChild(lordCompatBottom);
    card.appendChild(panel);
    return card;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------- 絞り込みパネル ----------
  function chip(label, selected, onClick, opts) {
    opts = opts || {};
    var b = el('button', 'chip' + (selected ? ' selected' : '') + (opts.pink ? ' pink' : '') +
      (opts.disabled ? ' disabled' : ''));
    b.type = 'button';
    if (opts.disabled) b.disabled = true;
    if (opts.dot) {
      var dot = el('span', 'chip-dot');
      dot.style.background = opts.dot;
      b.appendChild(dot);
    }
    b.appendChild(el('span', null, label));
    b.addEventListener('click', onClick);
    return b;
  }
  function colorChipOpts(color) {
    return { dot: AURA_COLORS[color] ? AURA_COLORS[color][0] : null };
  }
  function toggleInArray(arr, value) {
    var i = arr.indexOf(value);
    if (i >= 0) arr.splice(i, 1); else arr.push(value);
  }
  function modeToggle(mode, onChange) {
    var wrap = el('span', 'mode-toggle');
    [['OR', 'OR（どれか1つ）'], ['AND', 'AND（全部）']].forEach(function (pair) {
      var b = el('button', mode === pair[0] ? 'active' : '', pair[1]);
      b.type = 'button';
      b.addEventListener('click', function () { onChange(pair[0]); });
      wrap.appendChild(b);
    });
    return wrap;
  }
  // 未反映表示はMuse版と同じ文言。未反映のときはピンク太字の警告文にする。
  function pendingNote(id, pending) {
    var note = el('p', 'pending-note' + (pending ? ' is-pending' : ''),
      pending
        ? '未反映の条件があります。「検索」を押すと反映されます。'
        : '条件を選んでもすぐには絞り込まれません。「検索」を押すと反映されます。');
    note.id = id;
    return note;
  }
  function refreshPendingNote(id, pending) {
    var note = document.getElementById(id);
    if (!note) return;
    note.className = 'pending-note' + (pending ? ' is-pending' : '');
    note.textContent = pending
      ? '未反映の条件があります。「検索」を押すと反映されます。'
      : '条件を選んでもすぐには絞り込まれません。「検索」を押すと反映されます。';
  }
  function refreshFilterChrome() {
    var indDirty = JSON.stringify(ui.indPending) !== JSON.stringify(ui.indApplied);
    refreshPendingNote('pending-note-individuals', indDirty);
    document.getElementById('btn-search-individuals').classList.toggle('dirty', indDirty);
    document.querySelector('#btn-filter-individuals .dot').hidden = !indDirty;
    var f = ui.indApplied;
    var indCount = (f.boss ? 1 : 0) + f.nora.length + f.cats.length + f.ranks.length +
      f.kinds.length + f.colors.length + f.species.length;
    var indBtn = document.getElementById('btn-filter-individuals');
    indBtn.classList.toggle('applied', indCount > 0);
    var indCountEl = indBtn.querySelector('.filter-count');
    indCountEl.hidden = !indCount;
    indCountEl.textContent = indCount || '';

    var lordDirty = JSON.stringify(ui.lordPending) !== JSON.stringify(ui.lordApplied);
    refreshPendingNote('pending-note-lords', lordDirty);
    document.getElementById('btn-search-lords').classList.toggle('dirty', lordDirty);
    document.querySelector('#btn-filter-lords .dot').hidden = !lordDirty;
    var lf = ui.lordApplied;
    var lordCount = lf.abilities.length + lf.colors.length + lf.stars.length;
    var lordBtn = document.getElementById('btn-filter-lords');
    lordBtn.classList.toggle('applied', lordCount > 0);
    var lordCountEl = lordBtn.querySelector('.filter-count');
    lordCountEl.hidden = !lordCount;
    lordCountEl.textContent = lordCount || '';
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
    var head = el('div', 'filter-head');
    head.appendChild(el('div', 'filter-title', '絞り込み'));
    var headBtns = el('div', 'filter-head-btns');
    var headReset = el('button', 'btn small', 'リセット');
    headReset.type = 'button';
    headReset.addEventListener('click', function () {
      ui.indPending = defaultIndividualFilter();
      ui.indApplied = defaultIndividualFilter();
      document.getElementById('search-individuals').value = '';
      rerender(); renderIndividuals();
    });
    var headSearch = el('button', 'btn small primary', '検索');
    headSearch.type = 'button';
    headSearch.addEventListener('click', function () {
      document.getElementById('btn-search-individuals').click();
    });
    headBtns.appendChild(headReset);
    headBtns.appendChild(headSearch);
    head.appendChild(headBtns);
    panel.appendChild(head);
    panel.appendChild(pendingNote('pending-note-individuals',
      JSON.stringify(ui.indPending) !== JSON.stringify(ui.indApplied)));
    var scopeGroup = el('div', 'filter-group');
    scopeGroup.appendChild(el('h3', null, '検索・絞り込みの対象'));
    var scopeChips = el('div', 'chips');
    [['all', 'すべて'], ['body', '本人の秘伝'], ['sources', '伝授元の秘伝']].forEach(function (pair) {
      scopeChips.appendChild(chip(pair[1], (f.scope || 'all') === pair[0], function () {
        f.scope = pair[0]; rerender();
      }));
    });
    scopeGroup.appendChild(scopeChips);
    panel.appendChild(scopeGroup);

    var bossGroup = el('div', 'filter-group');
    bossGroup.appendChild(el('h3', null, 'ボスモン秘伝（1種類だけ選べます）'));
    var bossChips = el('div', 'chips');
    // Muse版と同じ: 持つ個体数の多い順、未登録は薄く表示して選べない。
    // 「指定なし」チップは出さず、選んだものをもう一度押すと解除する（単一選択）。
    bossOptions(state.individuals).forEach(function (b) {
      var selected = f.boss === b.name;
      bossChips.appendChild(chip(b.name, selected, function () {
        f.boss = f.boss === b.name ? '' : b.name; rerender();
      }, { disabled: b.count === 0 && !selected }));
    });
    bossGroup.appendChild(bossChips);
    panel.appendChild(bossGroup);

    var noraGroup = el('div', 'filter-group');
    var noraHead = el('h3', null, 'ノラモン秘伝（複数選択可・' +
      (f.noraMode === 'AND' ? '選んだ全部が付いている個体' : '選んだうちどれか1つでも付いている個体') + '）');
    noraHead.appendChild(modeToggle(f.noraMode, function (m) { f.noraMode = m; rerender(); }));
    noraGroup.appendChild(noraHead);
    var noraChips = el('div', 'chips');
    // 全26種を種類順に常時表示。未登録は薄表示・選択不可。
    // 固定リストにない新しい名前が記録に増えたら末尾に追加する。
    var inData = noraNamesInData();
    var names = DATA.NORAMON_KNOWN.slice();
    inData.forEach(function (name) { if (names.indexOf(name) < 0) names.push(name); });
    names.forEach(function (name) {
      var registered = inData.indexOf(name) >= 0;
      var selected = f.nora.indexOf(name) >= 0;
      noraChips.appendChild(chip(name, selected, function () {
        toggleInArray(f.nora, name); rerender();
      }, { disabled: !registered && !selected }));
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
      function chipGroup(title, values, arr, labelFn, optsFn) {
        var g = el('div', 'filter-group');
        g.appendChild(el('h3', null, title));
        var chips = el('div', 'chips');
        values.forEach(function (v) {
          chips.appendChild(chip(labelFn ? labelFn(v) : v, arr.indexOf(v) >= 0, function () {
            toggleInArray(arr, v); rerender();
          }, optsFn ? optsFn(v) : null));
        });
        g.appendChild(chips);
        panel.appendChild(g);
      }
      chipGroup('秘伝カテゴリ', categoryOptions(state.individuals), f.cats);
      chipGroup('秘伝ランク（星）', [1, 2, 3, 4, 5, 6, 'none'], f.ranks,
        function (v) { return v === 'none' ? 'ランクなし' : '★' + v; },
        function (v) { return { pink: v !== 'none' && v >= 4 }; });
      chipGroup('種別', DATA.KINDS, f.kinds);
      chipGroup('オーラ色', DATA.COLORS, f.colors, null, colorChipOpts);
      var spGroup = el('div', 'filter-group');
      spGroup.appendChild(el('h3', null, '種族'));
      var chips = el('div', 'species-filter-grid');
      DATA.SPECIES_ORDER.forEach(function (sp) {
          var b = el('button', 'species-chip' + (f.species.indexOf(sp) >= 0 ? ' selected' : ''));
          b.type = 'button';
          var icon = speciesIcon(sp);
          if (icon) b.appendChild(icon);
          b.appendChild(el('span', null, sp));
          b.addEventListener('click', function () { toggleInArray(f.species, sp); rerender(); });
        chips.appendChild(b);
      });
      spGroup.appendChild(chips);
      panel.appendChild(spGroup);
      var sortGroup = el('div', 'filter-group');
      sortGroup.appendChild(el('h3', null, '並び順'));
      var sortSel = el('select', 'sort-select');
      [['updatedDesc', '更新が新しい順'], ['species', '種族順'],
       ['hidenCount', '秘伝が多い順'], ['stars', '星数が多い順']]
        .forEach(function (pair) {
          var opt = el('option', null, pair[1]);
          opt.value = pair[0];
          if (f.sort === pair[0]) opt.selected = true;
          sortSel.appendChild(opt);
        });
      sortSel.addEventListener('change', function () { f.sort = sortSel.value; rerender(); });
      sortGroup.appendChild(sortSel);
      panel.appendChild(sortGroup);
    }

    var footer = el('div', 'filter-footer filter-footer-end');
    var footSearch = el('button', 'btn small primary', '検索');
    footSearch.type = 'button';
    footSearch.addEventListener('click', function () {
      document.getElementById('btn-search-individuals').click();
    });
    footer.appendChild(footSearch);
    panel.appendChild(footer);
  }
  function renderLordFilterPanel() {
    var panel = document.getElementById('filter-panel-lords');
    panel.innerHTML = '';
    var f = ui.lordPending;
    function rerender() { renderLordFilterPanel(); refreshFilterChrome(); }
    var head = el('div', 'filter-head');
    var condCount = f.abilities.length + f.colors.length + f.stars.length +
      (f.sort !== 'updatedDesc' ? 1 : 0);
    head.appendChild(el('div', 'filter-title',
      '絞り込み' + (condCount ? '（' + condCount + '件の条件）' : '')));
    var headBtns = el('div', 'filter-head-btns');
    var headReset = el('button', 'btn small', 'リセット');
    headReset.type = 'button';
    headReset.addEventListener('click', function () {
      ui.lordPending = defaultLordFilter();
      ui.lordApplied = defaultLordFilter();
      document.getElementById('search-lords').value = '';
      rerender(); renderLords();
    });
    var headSearch = el('button', 'btn small primary', '検索');
    headSearch.type = 'button';
    headSearch.addEventListener('click', function () {
      document.getElementById('btn-search-lords').click();
    });
    headBtns.appendChild(headReset);
    headBtns.appendChild(headSearch);
    head.appendChild(headBtns);
    panel.appendChild(head);
    panel.appendChild(pendingNote('pending-note-lords',
      JSON.stringify(ui.lordPending) !== JSON.stringify(ui.lordApplied)));

    var abilitySet = {};
    state.lords.forEach(function (l) { l.abilities.forEach(function (a) { abilitySet[a] = 1; }); });
    var abilities = Object.keys(abilitySet).sort(function (a, b) { return a.localeCompare(b, 'ja'); });
    var g1 = el('div', 'filter-group');
    var head = el('h3', null, '保持能力（複数選択可・' +
      (f.abilityMode === 'AND' ? '選んだ全部を持っている記録' : '選んだうちどれか1つでも持っている記録') + '）');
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

    function chipGroup(title, values, arr, labelFn, optsFn) {
      var g = el('div', 'filter-group');
      g.appendChild(el('h3', null, title));
      var chips = el('div', 'chips');
      values.forEach(function (v) {
        chips.appendChild(chip(labelFn ? labelFn(v) : v, arr.indexOf(v) >= 0, function () {
          toggleInArray(arr, v); rerender();
        }, optsFn ? optsFn(v) : null));
      });
      g.appendChild(chips);
      panel.appendChild(g);
    }
    chipGroup('オーラ色', DATA.COLORS, f.colors, null, colorChipOpts);
    chipGroup('ロード秘伝の星数', [1, 2, 3, 4, 5, 6], f.stars,
      function (v) { return '★' + v; },
      function (v) { return { pink: v >= 4 }; });

    var sortGroup = el('div', 'filter-group');
    sortGroup.appendChild(el('h3', null, '並び順'));
    var sortSel = el('select', 'sort-select');
    [['updatedDesc', '更新が新しい順'], ['starsDesc', '星数が多い順'],
     ['abilitiesDesc', '保持能力が多い順']].forEach(function (pair) {
      var opt = el('option', null, pair[1]);
      opt.value = pair[0];
      if (f.sort === pair[0]) opt.selected = true;
      sortSel.appendChild(opt);
    });
    sortSel.addEventListener('change', function () { f.sort = sortSel.value; rerender(); });
    sortGroup.appendChild(sortSel);
    panel.appendChild(sortGroup);
    // ロード側は最下部の検索ボタンなし（Muse版と同じ）
  }

  // ---------- モーダル ----------
  var modalOnClose = null;
  function openModal(build, onClose) {
    var root = document.getElementById('modal-root');
    root.innerHTML = '';
    modalOnClose = onClose || null;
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
    if (modalOnClose) { var fn = modalOnClose; modalOnClose = null; fn(); }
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
  function speciesPicker(value, onChange) {
    var wrap = el('div', 'species-picker');
    var current = value || '';
    var buttons = {};
    var grid = el('div', 'species-grid');
    DATA.SPECIES_ORDER.forEach(function (sp) {
        var b = el('button', 'species-option' + (sp === current ? ' selected' : ''));
        b.type = 'button';
        var icon = speciesIcon(sp);
        if (icon) b.appendChild(icon);
        b.appendChild(el('span', null, sp));
        b.addEventListener('click', function () {
          current = current === sp ? '' : sp;
          draw();
          if (onChange) onChange(current);
        });
      buttons[sp] = b;
      grid.appendChild(b);
    });
    wrap.appendChild(grid);
    function draw() {
      Object.keys(buttons).forEach(function (sp) {
        buttons[sp].classList.toggle('selected', sp === current);
      });
    }
    return { element: wrap, get value() { return current; } };
  }
  function colorPicker(value) {
    var wrap = el('div', 'color-grid');
    var current = value || '';
    var buttons = {};
    DATA.COLORS.forEach(function (color) {
      var b = el('button', 'color-btn' + (color === current ? ' selected' : ''), color);
      b.type = 'button';
      var c = AURA_COLORS[color];
      if (c) { b.style.background = c[0]; b.style.color = c[1]; }
      b.addEventListener('click', function () {
        current = current === color ? '' : color;
        draw();
      });
      buttons[color] = b;
      wrap.appendChild(b);
    });
    function draw() {
      Object.keys(buttons).forEach(function (color) {
        buttons[color].classList.toggle('selected', color === current);
      });
    }
    return { element: wrap, get value() { return current; } };
  }
  function kindPicker(value) {
    var wrap = el('div', 'kind-grid');
    var current = value || '';
    var buttons = {};
    DATA.KINDS.forEach(function (kind) {
      var b = el('button', 'kind-btn' + (kind === current ? ' selected' : ''), kind);
      b.type = 'button';
      b.addEventListener('click', function () { current = kind; draw(); });
      buttons[kind] = b;
      wrap.appendChild(b);
    });
    function draw() {
      Object.keys(buttons).forEach(function (kind) {
        buttons[kind].classList.toggle('selected', kind === current);
      });
    }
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
    var ldl = document.getElementById('lord-search-names');
    if (ldl) {
      ldl.innerHTML = '';
      var seen2 = {};
      function addOpt(name) {
        if (!name || seen2[name]) return;
        seen2[name] = 1;
        var o = document.createElement('option');
        o.value = name;
        ldl.appendChild(o);
      }
      state.lords.forEach(function (l) { l.abilities.forEach(addOpt); });
      state.lords.forEach(function (l) { addOpt(l.lordName); });
      state.lords.forEach(function (l) {
        allSecrets(l).forEach(function (sec) { addOpt(sec.name); });
      });
    }
  }

  // 秘伝エディタ(本人/伝授元1/伝授元2)。OCR確認時はflags/candidates/移動先付き
  function secretEditor(initialSections, opts) {
    opts = opts || {};
    // sections: [{title, nameEditable, name, secrets:[{name,category,stars,flags,candidates}]}]
    var sections = initialSections.map(function (s) {
      return {
        title: s.title, nameEditable: !!s.nameEditable, name: s.name || '',
        species: s.species || '',
        photo: s.photo || null,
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
          if (sec.photo) {
            var photoRow = el('div', 'source-photo-row');
            var photoImg = el('img', 'source-photo');
            photoImg.src = sec.photo;
            photoImg.alt = 'スクショから拾ったアイコン';
            var photoRemove = el('button', 'btn small danger', 'アイコンを外す');
            photoRemove.type = 'button';
            photoRemove.addEventListener('click', function () { sec.photo = null; draw(); });
            photoRow.appendChild(photoImg);
            photoRow.appendChild(el('span', 'form-note', 'スクショから拾ったアイコン'));
            photoRow.appendChild(photoRemove);
            root.appendChild(photoRow);
          }
          // 伝授元の種族（血統アイコン「親＝祖父×祖母」の表示用、任意）
          var details = el('details', 'source-species');
          var summary = el('summary', null,
            '種族（血統表示用・任意）: ' + (sec.species || '未選択'));
          details.appendChild(summary);
          var picker = speciesPicker(sec.species, function (sp) {
            sec.species = sp;
            summary.textContent = '種族（血統表示用・任意）: ' + (sp || '未選択');
          });
          details.appendChild(picker.element);
          root.appendChild(details);
        }
        var editor = el('div', 'secret-editor');
        sec.secrets.forEach(function (secret, i) {
          editor.appendChild(secretRow(sec, si, secret, i));
        });
        var add = el('button', 'btn small add-secret-btn', '＋秘伝を追加');
        add.type = 'button';
        add.addEventListener('click', function () {
          sec.secrets.push({ name: '', category: '', stars: null });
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
        if (found) {
          secret.category = found.category;
          // 候補11種にないカテゴリ（ソロモン等）でも選択肢を足して表示・保存できるようにする
          if (!Array.prototype.some.call(catSel.options, function (o) { return o.value === found.category; })) {
            var extraOpt = el('option', null, found.category);
            extraOpt.value = found.category;
            catSel.appendChild(extraOpt);
          }
          catSel.value = found.category;
        }
      });
      var catSel = el('select');
      var catValues = DATA.CATEGORIES.slice();
      // 既存データの候補外カテゴリ（ソロモン等）は選択肢に残して壊さない
      if (secret.category && catValues.indexOf(secret.category) < 0) catValues.push(secret.category);
      var emptyCatOpt = el('option', null, 'カテゴリ');
      emptyCatOpt.value = '';
      if (!secret.category) emptyCatOpt.selected = true;
      catSel.appendChild(emptyCatOpt);
      catValues.forEach(function (c) {
        var opt = el('option', null, c);
        opt.value = c;
        if (c === secret.category) opt.selected = true;
        catSel.appendChild(opt);
      });
      catSel.addEventListener('change', function () { secret.category = catSel.value; });
      var starSel = el('select');
      var noneOpt = el('option', null, 'ランクなし');
      noneOpt.value = '';
      if (secret.stars == null) noneOpt.selected = true;
      starSel.appendChild(noneOpt);
      for (var st = 1; st <= 6; st++) {
        var opt2 = el('option', null, '★' + st);
        opt2.value = st;
        if (st === Number(secret.stars)) opt2.selected = true;
        starSel.appendChild(opt2);
      }
      starSel.addEventListener('change', function () {
        secret.stars = starSel.value === '' ? null : Number(starSel.value);
      });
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
          var isCurrent = cand.name === secret.name;
          var b = el('button', 'candidate-btn' + (isCurrent ? ' current' : ''),
            isCurrent ? '✓ ' + cand.name + '（このまま）' : cand.name);
          b.type = 'button';
          b.addEventListener('click', function () {
            secret.name = cand.name;
            secret.category = cand.category;
            if (secret.flags) { secret.flags.lowScore = false; secret.flags.tie = false; }
            draw();
          });
          candRow.appendChild(b);
        });
        if (secret.flags.starAmbiguous) {
          var noneBtn = el('button', 'candidate-btn' + (secret.stars == null ? ' current' : ''), 'ランクなし');
          noneBtn.type = 'button';
          noneBtn.addEventListener('click', function () {
            secret.stars = null;
            secret.flags.starAmbiguous = false;
            draw();
          });
          candRow.appendChild(noneBtn);
          for (var st2 = 1; st2 <= 6; st2++) {
            (function (stVal) {
              var sb = el('button', 'candidate-btn' + (Number(secret.stars) === stVal ? ' current' : ''), '★' + stVal);
              sb.type = 'button';
              sb.addEventListener('click', function () {
                secret.stars = stVal;
                secret.flags.starAmbiguous = false;
                draw();
              });
              candRow.appendChild(sb);
            })(st2);
          }
        }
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
            species: sec.species || '',
            photo: sec.photo || null,
            secrets: sec.secrets
              .map(function (s) { return normalizeSecret(s); })
              .filter(function (s) { return s.name; })
          };
        });
      }
    };
  }

  // OCRで名前の読みが割れたときの候補ボタン
  function nameCandidateRow(candidates, nameInput) {
    var uniq = [];
    (candidates || []).forEach(function (c) {
      if (c && uniq.indexOf(c) < 0) uniq.push(c);
    });
    if (uniq.length < 2) return null;
    var row = el('div', 'candidate-row name-candidates');
    row.appendChild(el('span', null, '名前の候補:'));
    uniq.forEach(function (c) {
      var b = el('button', 'candidate-btn' + (nameInput.value === c ? ' current' : ''), c);
      b.type = 'button';
      b.addEventListener('click', function () {
        nameInput.value = c;
        nameInput.classList.remove('field-warn');
        Array.prototype.forEach.call(row.querySelectorAll('.candidate-btn'), function (x) {
          x.classList.toggle('current', x.textContent === c);
        });
      });
      row.appendChild(b);
    });
    return row;
  }
  function ocrCheckCount(initial) {
    var n = 0;
    [initial.hiden || []].concat((initial.sources || []).map(function (s) { return s.hiden || []; }))
      .forEach(function (list) {
        list.forEach(function (sec) {
          if (sec.flags && (sec.flags.lowScore || sec.flags.tie || sec.flags.starAmbiguous)) n++;
        });
      });
    (initial.abilityDetails || []).forEach(function (a) { if (a.flagged) n++; });
    return n;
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
        var checkN = ocrCheckCount(ocrInitial);
        sheet.appendChild(el('p', 'form-note',
          (checkN ? '要確認は' + checkN + '件です。赤く光っている行だけ確かめれば大丈夫です。候補ボタンで直すか、直接書き換えてください。'
                  : '読み取りは安定しています。名前・総合力・種族だけ確かめてください。') +
          '種族は自動判別できないので選んでください。'));
      }
      var nameInput = textInput(initial.name, '個体の名前');
      if (isOcr && ocrInitial.nameWarn) nameInput.classList.add('field-warn');
      sheet.appendChild(formRow('名前', nameInput));
      if (isOcr) {
        var nameCand = nameCandidateRow(ocrInitial.nameCandidates, nameInput);
        if (nameCand) sheet.appendChild(nameCand);
      }
      var powerInput = el('input');
      powerInput.type = 'number';
      powerInput.inputMode = 'numeric';
      powerInput.placeholder = '例: 45243';
      powerInput.value = initial.totalPower || '';
      if (isOcr && ocrInitial.powerWarn) powerInput.classList.add('field-warn');
      sheet.appendChild(formRow('総合力（任意）', powerInput));
      var photoEd = photoEditor(initial.photo, initial.species);
      sheet.appendChild(formRow('個体写真（任意）', photoEd.element));
      var speciesSel = speciesPicker(initial.species);
      sheet.appendChild(formRow(
        isOcr && ocrInitial.speciesHint ? '種族（モン類: ' + ocrInitial.speciesHint + '）' : '種族',
        speciesSel.element));
      var kindRadio = kindPicker(initial.kind || 'レア');
      sheet.appendChild(formRow('種別（副血統）', kindRadio.element));
      var starsInput = el('input');
      starsInput.type = 'number';
      starsInput.inputMode = 'numeric';
      starsInput.placeholder = '例: 12';
      starsInput.value = initial.stars == null ? '' : initial.stars;
      sheet.appendChild(formRow('星数（任意・ノーブル／ロード）', starsInput));
      var colorRadio = colorPicker(initial.color);
      sheet.appendChild(formRow('オーラ色', colorRadio.element));

      var editor = secretEditor([
        { title: '本人の秘伝', secrets: initial.hiden },
        { title: '伝授元1体目', nameEditable: true, name: initial.sources[0].name, species: initial.sources[0].species, photo: initial.sources[0].photo, secrets: initial.sources[0].hiden },
        { title: '伝授元2体目', nameEditable: true, name: initial.sources[1].name, species: initial.sources[1].species, photo: initial.sources[1].photo, secrets: initial.sources[1].hiden }
      ], { allowMove: isOcr });
      sheet.appendChild(editor.element);
      var memoInput = el('textarea');
      memoInput.rows = 2;
      memoInput.value = initial.memo || '';
      sheet.appendChild(formRow('メモ（任意）', memoInput));

      var error = el('p', 'form-error');
      sheet.appendChild(error);
      var actions = el('div', 'modal-actions');
      var cancel = el('button', 'btn', 'キャンセル');
      cancel.addEventListener('click', close);
      var save = el('button', 'btn primary', isOcr ? 'この内容で登録' : '保存');
      save.addEventListener('click', function () {
        var name = nameInput.value.trim();
        var missing = !name ? ['名前を入力してください。', nameInput]
          : !speciesSel.value ? ['種族を選んでください。', speciesSel.element]
          : !colorRadio.value ? ['オーラ色を選んでください。', colorRadio.element] : null;
        if (missing) {
          error.textContent = missing[0];
          missing[1].scrollIntoView({ block: 'center' });
          if (missing[1].focus) missing[1].focus({ preventScroll: true });
          return;
        }
        var sections = editor.getSections();
        var record = normalizeIndividual({
          id: existing ? existing.id : uid(),
          name: name, species: speciesSel.value, color: colorRadio.value,
          kind: kindRadio.value,
          stars: starsInput.value === '' ? null : Number(starsInput.value),
          totalPower: powerInput.value === '' ? null : Number(powerInput.value),
          memo: memoInput.value, photo: photoEd.photo,
          hiden: sections[0].secrets,
          sources: [
            { name: sections[1].name.trim(), species: sections[1].species, photo: sections[1].photo, hiden: sections[1].secrets },
            { name: sections[2].name.trim(), species: sections[2].species, photo: sections[2].photo, hiden: sections[2].secrets }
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

  function openLordForm(existing, ocrInitial) {
    refreshSecretNameDatalist();
    var isOcr = !!ocrInitial;
    var initial = existing ? clone(existing) : (ocrInitial || {
      name: '', species: '', color: '', kind: 'ロード', lordName: '', stars: null, abilities: [],
      memo: '', photo: null, totalPower: null, hiden: [],
      sources: [{ name: '', hiden: [] }, { name: '', hiden: [] }]
    });
    if (!initial.hiden) initial.hiden = [];
    if (!initial.sources || initial.sources.length < 2) {
      initial.sources = normalizeSources(initial);
    }
    openModal(function (sheet, close) {
      sheet.appendChild(el('h2', null,
        isOcr ? '読み取り結果の確認（ロード秘伝）' : existing ? 'ロード記録を編集' : 'ロード記録を追加'));
      if (isOcr && ocrInitial.warnings && ocrInitial.warnings.length) {
        var warn = el('div', 'warning-box');
        ocrInitial.warnings.forEach(function (w) { warn.appendChild(el('div', null, '⚠ ' + w)); });
        sheet.appendChild(warn);
      }
      if (isOcr) {
        var checkN2 = ocrCheckCount(ocrInitial);
        sheet.appendChild(el('p', 'form-note',
          (checkN2 ? '要確認は' + checkN2 + '件です。赤く光っている行だけ確かめれば大丈夫です。候補ボタンで直すか、直接書き換えてください。'
                   : '読み取りは安定しています。名前・総合力・種族だけ確かめてください。') +
          '種族は自動判別できないので選んでください。'));
      }
      var nameInput = textInput(initial.name, '個体の名前');
      if (isOcr && ocrInitial.nameWarn) nameInput.classList.add('field-warn');
      sheet.appendChild(formRow('名前', nameInput));
      if (isOcr) {
        var nameCand2 = nameCandidateRow(ocrInitial.nameCandidates, nameInput);
        if (nameCand2) sheet.appendChild(nameCand2);
      }
      var powerInput = el('input');
      powerInput.type = 'number';
      powerInput.inputMode = 'numeric';
      powerInput.placeholder = '例: 45243';
      powerInput.value = initial.totalPower || '';
      if (isOcr && ocrInitial.powerWarn) powerInput.classList.add('field-warn');
      sheet.appendChild(formRow('総合力（任意）', powerInput));
      var photoEd = photoEditor(initial.photo, initial.species);
      sheet.appendChild(formRow('個体写真（任意）', photoEd.element));
      var speciesSel = speciesPicker(initial.species);
      sheet.appendChild(formRow('種族', speciesSel.element));
      var kindRadio = kindPicker(initial.kind || 'ロード');
      sheet.appendChild(formRow('種別（副血統）', kindRadio.element));
      var colorRadio = colorPicker(initial.color);
      sheet.appendChild(formRow('オーラ色', colorRadio.element));
      var cols2 = el('div', 'form-cols');
      var lordNameInput = textInput(initial.lordName, '例: 紅華の先導者');
      cols2.appendChild(formRow('ロード秘伝名', lordNameInput));
      var starSel = el('select');
      var noneLordOpt = el('option', null, 'ランクなし');
      noneLordOpt.value = '';
      if (initial.stars == null) noneLordOpt.selected = true;
      starSel.appendChild(noneLordOpt);
      for (var st = 1; st <= 6; st++) {
        var opt = el('option', null, '★' + st);
        opt.value = st;
        if (st === Number(initial.stars)) opt.selected = true;
        starSel.appendChild(opt);
      }
      cols2.appendChild(formRow('星数', starSel));
      sheet.appendChild(cols2);
      // OCR確認時は保持能力を1行ずつ出し、怪しい行は候補ボタンで直せるようにする
      var abilityItems = (isOcr && ocrInitial.abilityDetails && ocrInitial.abilityDetails.length)
        ? ocrInitial.abilityDetails.map(function (a) { return clone(a); })
        : null;
      var abilitiesInput = null;
      if (abilityItems) {
        var abilityRoot = el('div', 'secret-editor');
        var drawAbilities = function () {
          abilityRoot.innerHTML = '';
          abilityItems.forEach(function (item, ai) {
            var row = el('div', 'secret-row ability-row' + (item.flagged ? ' flagged' : ''));
            var input = textInput(item.name, '保持能力名');
            input.addEventListener('input', function () { item.name = input.value; });
            row.appendChild(input);
            var del = el('button', 'del-btn', '✕');
            del.type = 'button';
            del.title = 'この能力を削除';
            del.addEventListener('click', function () { abilityItems.splice(ai, 1); drawAbilities(); });
            row.appendChild(del);
            if (item.flagged) {
              var candRow = el('div', 'candidate-row');
              candRow.appendChild(el('span', null,
                '⚠ 読み取りが怪しい' + (item.ocrRaw ? '（OCR: ' + item.ocrRaw + '）' : '')));
              (item.candidates || []).forEach(function (cand) {
                var isCurrent = cand.name === item.name;
                var b = el('button', 'candidate-btn' + (isCurrent ? ' current' : ''),
                  isCurrent ? '✓ ' + cand.name + '（このまま）' : cand.name);
                b.type = 'button';
                b.addEventListener('click', function () {
                  item.name = cand.name;
                  item.flagged = false;
                  drawAbilities();
                });
                candRow.appendChild(b);
              });
              row.appendChild(candRow);
            }
            abilityRoot.appendChild(row);
          });
          var addBtn = el('button', 'btn small add-secret-btn', '＋能力を追加');
          addBtn.type = 'button';
          addBtn.addEventListener('click', function () {
            abilityItems.push({ name: '' });
            drawAbilities();
          });
          abilityRoot.appendChild(addBtn);
        };
        drawAbilities();
        sheet.appendChild(formRow('保持能力一覧', abilityRoot));
      } else {
        abilitiesInput = el('textarea');
        abilitiesInput.rows = 6;
        abilitiesInput.placeholder = '保持能力を1行に1つずつ入力';
        abilitiesInput.value = (initial.abilities || []).join('\n');
        sheet.appendChild(formRow('保持能力一覧', abilitiesInput));
      }
      var editor = secretEditor([
        { title: '本人の秘伝', secrets: initial.hiden },
        { title: '伝授元1体目', nameEditable: true, name: initial.sources[0].name, species: initial.sources[0].species, photo: initial.sources[0].photo, secrets: initial.sources[0].hiden },
        { title: '伝授元2体目', nameEditable: true, name: initial.sources[1].name, species: initial.sources[1].species, photo: initial.sources[1].photo, secrets: initial.sources[1].hiden }
      ], { allowMove: isOcr });
      sheet.appendChild(editor.element);
      var memoInput = el('textarea');
      memoInput.rows = 2;
      memoInput.value = initial.memo || '';
      sheet.appendChild(formRow('メモ', memoInput));
      var error = el('p', 'form-error');
      sheet.appendChild(error);
      var actions = el('div', 'modal-actions');
      var cancel = el('button', 'btn', 'キャンセル');
      cancel.addEventListener('click', close);
      var save = el('button', 'btn primary', isOcr ? 'この内容で登録' : '保存');
      save.addEventListener('click', function () {
        var name = nameInput.value.trim();
        var missing = !name ? ['名前を入力してください。', nameInput]
          : !speciesSel.value ? ['種族を選んでください。', speciesSel.element]
          : !colorRadio.value ? ['オーラ色を選んでください。', colorRadio.element] : null;
        if (missing) {
          error.textContent = missing[0];
          missing[1].scrollIntoView({ block: 'center' });
          if (missing[1].focus) missing[1].focus({ preventScroll: true });
          return;
        }
        var sections = editor.getSections();
        var record = normalizeLord({
          id: existing ? existing.id : uid(),
          name: name, species: speciesSel.value, color: colorRadio.value, kind: kindRadio.value,
          lordName: lordNameInput.value.trim(), stars: starSel.value === '' ? null : Number(starSel.value),
          abilities: abilityItems ? abilityItems.map(function (a) { return a.name; }) : abilitiesInput.value.split('\n'),
          hiden: sections[0].secrets,
          sources: [
            { name: sections[1].name.trim(), species: sections[1].species, photo: sections[1].photo, hiden: sections[1].secrets },
            { name: sections[2].name.trim(), species: sections[2].species, photo: sections[2].photo, hiden: sections[2].secrets }
          ],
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
  var ocrRunning = false;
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
  function openOcrModal(mode) {
    var isLord = mode === 'lord';
    openModal(function (sheet, close) {
      sheet.appendChild(el('h2', null,
        isLord ? 'スクショからロード秘伝' : 'スクショから秘伝記録'));
      var guide = el('div', 'ocr-guide');
      guide.innerHTML = (isLord
        ? '<p>次の<b>5枚セット</b>を選ぶと、本人＋伝授元2体分の秘伝と閃き能力（保持能力）を読み取って、ロード秘伝タブに登録できます（複数選択できます）。</p>' +
          '<ol>' +
          '<li>モンスター詳細（伝授タブ）— 本人の秘伝</li>' +
          '<li>秘伝一覧の最初 — 本人＋伝授元1体目</li>' +
          '<li>秘伝一覧の続き — 伝授元1体目＋2体目</li>' +
          '<li>モンスター詳細（能力タブ）最初 — 閃き能力</li>' +
          '<li>モンスター詳細（能力タブ）続き — 閃き能力の下まで</li>' +
          '</ol>'
        : '<p>次の<b>4枚セット</b>を選ぶと、本人＋伝授元2体分の秘伝を読み取ります（複数選択できます）。</p>' +
          '<ol>' +
          '<li>モンスター詳細（伝授タブ）— 本人の秘伝</li>' +
          '<li>秘伝一覧の最初 — 本人＋伝授元1体目</li>' +
          '<li>秘伝一覧の続き — 伝授元1体目＋2体目</li>' +
          '<li>秘伝一覧の最後 — 伝授元2体目の下まで</li>' +
          '</ol>') +
        '<p>秘伝が少ない個体は2〜3枚でも大丈夫です。重なって写っている分は自動で取り除きます。' +
        '秘伝一覧の名前の横のアイコンも拾って個体写真にします。' +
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
        if (ocrRunning) {
          error.textContent = '前の読み取りが終わるまで少し待ってください。';
          return;
        }
        if (!fileInput.files.length) {
          error.textContent = 'スクリーンショットを選んでください。';
          return;
        }
        error.textContent = '';
        start.disabled = true;
        fileInput.disabled = true;
        progressWrap.hidden = false;
        ocrCancelled = false;
        ocrRunning = true;
        runOcr(Array.prototype.slice.call(fileInput.files), function (ratio, text) {
          barInner.style.width = Math.round(ratio * 100) + '%';
          progressText.textContent = text;
        }, isLord ? 'lord' : 'individual').then(function (initial) {
          ocrRunning = false;
          if (ocrCancelled) return;
          close();
          if (isLord) openLordForm(null, initial);
          else openIndividualForm(null, initial);
        }).catch(function (e) {
          ocrRunning = false;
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
    }, function () { ocrCancelled = true; });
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
  // 名前帯の左の丸い顔アイコンを円形に切り出してdata URLにする
  function bandIconDataUrl(img, band) {
    try {
      var rect = global.SecretOCR.bandIconRect(img, band);
      var size = rect.x1 - rect.x0;
      if (size < 20 || rect.y0 < 0 || rect.y1 > img.height) return null;
      var src = cropToCanvas(img);
      var out = Math.min(size * 2, 160);
      var canvas = document.createElement('canvas');
      canvas.width = out; canvas.height = out;
      var ctx = canvas.getContext('2d');
      ctx.beginPath();
      ctx.arc(out / 2, out / 2, out / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(src, rect.x0, rect.y0, size, size, 0, 0, out, out);
      return canvas.toDataURL('image/png');
    } catch (e) {
      return null;
    }
  }
  function buildDictionary() {
    var seen = {}, dict = [];
    DATA.DICTIONARY.forEach(function (d) {
      var key = d.name + '|' + d.category;
      if (!seen[key]) { seen[key] = 1; dict.push(d); }
    });
    state.individuals.concat(state.lords).forEach(function (ind) {
      allSecrets(ind).forEach(function (s) {
        var key = s.name + '|' + s.category;
        if (!seen[key]) { seen[key] = 1; dict.push({ name: s.name, category: s.category }); }
      });
    });
    return dict;
  }
  function buildAbilityDictionary() {
    var seen = {}, dict = [];
    (DATA.ABILITIES || []).forEach(function (a) {
      if (!seen[a.name]) { seen[a.name] = 1; dict.push(a); }
    });
    state.lords.forEach(function (l) {
      l.abilities.forEach(function (name) {
        if (!seen[name]) {
          seen[name] = 1;
          dict.push({ name: name, tier: abilityKindClass(name) === 'foil' ? 'foil'
            : abilityKindClass(name) === 'rank1' ? 'i' : 'ii' });
        }
      });
    });
    return dict;
  }
  async function runOcr(files, onProgress, mode) {
    var isLord = mode === 'lord';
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
    var abilityDict = buildAbilityDictionary();
    var imageResults = [];
    var abilities = [];
    var auraColors = [];
    function cleanName(text) {
      return String(text || '').replace(/\s/g, '')
        .replace(/^[^0-9A-Za-z\u3040-\u30ff\u4e00-\u9fff]+/, '')
        .replace(/[^0-9A-Za-z\u3040-\u30ff\u4e00-\u9fff]+$/, '');
    }
    var abilityImages = 0;
    var totalCards = 0, doneCards = 0;
    var prepared = [];
    for (var fi = 0; fi < files.length; fi++) {
      if (ocrCancelled) throw new Error('キャンセルされました。');
      var img = await imageFileToPixels(files[fi]);
      var abilityCards = OCR.detectAbilityCards(img);
      var isAbilityImage = abilityCards.length >= 6;
      var det = isAbilityImage
        ? { layout: 'detail', cards: [], partialBottom: false }
        : OCR.detectCards(img);
      prepared.push({
        img: img, det: det, bands: OCR.detectBands(img),
        abilityCards: isAbilityImage ? abilityCards : []
      });
      totalCards += det.cards.length + (isAbilityImage ? abilityCards.length : 0);
    }
    for (var i = 0; i < prepared.length; i++) {
      var p = prepared[i];
      var res = {
        layout: p.det.layout, partialBottom: p.det.partialBottom,
        sections: [], headerName: '', headerPower: null, powerRaw: ''
      };
      if (p.det.layout === 'detail') {
        // 白文字は反転グレースケールの方が濁点・先頭の数字が潰れない
        res.headerName = cleanName(await ocrCrop(OCR.cropRegionForOcr(p.img, 55, 406, 330, 458, 'grayinv', 3), 7));
        var aura = OCR.auraColorOf(p.img);
        if (aura) auraColors.push(aura);
        var powRaw = await ocrCrop(OCR.cropRegionForOcr(p.img, 130, 808, 340, 862, 'grayinv', 3), 7, '0123456789,');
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
          // 本人の帯は名前の開始位置が伝授元より左。切り出し開始を合わせないと先頭が欠ける
          var bandName = cleanName(await ocrCrop(
            OCR.cropRegionForOcr(p.img, band.hasSourceLabel ? 192 : 168, band.y0 / s, 520, band.y1 / s, 'grayinv', 3), 7));
          cur = {
            bandName: bandName, isSource: band.hasSourceLabel, secrets: [],
            icon: p.det.layout === 'list' ? bandIconDataUrl(p.img, band) : null
          };
          sections.push(cur);
        }
        var cat = OCR.categoryGroupOf(p.img, card);
        var stars = OCR.starsOf(p.img, card);
        if (stars.pattern === '???' && cat === '不明') continue; // タイトル帯など
        var best = null;
        var variants = ['strict', 'loose', 'gray'];
        for (var si = 0; si < variants.length; si++) {
          // 3回目は読みが怪しいときだけ(グレースケールで零距離・回避・ハムが読める)
          if (variants[si] === 'gray' && best && best.score >= 0.92 && !best.flags.tie) break;
          var raw = await ocrCrop(OCR.cropCardForOcr(p.img, card, cat, variants[si]), 6);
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
      if (p.abilityCards.length) {
        abilityImages++;
        var pageAbilities = [];
        for (var ai = 0; ai < p.abilityCards.length; ai++) {
          if (ocrCancelled) throw new Error('キャンセルされました。');
          var acard = p.abilityCards[ai];
          var araw = await ocrCrop(OCR.cropAbilityForOcr(p.img, acard), 6);
          var matched = OCR.matchAbility(araw, acard.tier, abilityDict);
          if (matched.flagged || matched.score < 0.75) {
            var araw2 = await ocrCrop(OCR.cropAbilityForOcr(p.img, acard, 'gray'), 6);
            var matched2 = OCR.matchAbility(araw2, acard.tier, abilityDict);
            if (matched2.score > matched.score) matched = matched2;
          }
          doneCards++;
          onProgress(0.12 + 0.85 * (totalCards ? doneCards / totalCards : 1),
            '読み取り中… ' + (i + 1) + '/' + prepared.length + '枚目（能力 ' + doneCards + '/' + totalCards + '）');
          if (matched.name) pageAbilities.push(matched);
        }
        abilities = OCR.mergeAbilities(abilities, pageAbilities,
          abilityDict.map(function (a) { return a.name; }));
      }
      res.sections = sections.filter(function (sec) { return sec.secrets.length || sec.bandName; });
      if (!res.sections.length) {
        res.sections = [];
      }
      imageResults.push(res);
    }
    var assembled = OCR.assemble(imageResults);
    if (!assembled.selfSecrets.length && !assembled.sources[0].secrets.length && !abilities.length) {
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
    if (isLord && !abilityImages) {
      warnings.push('閃き能力（能力タブ）のスクリーンショットが入っていないようです。保持能力は確認画面で手入力もできます。');
    }
    if (!isLord && abilityImages) {
      warnings.push('能力タブのスクリーンショットは秘伝記録では使いませんでした（ロード秘伝のスクショ登録で読み取れます）。');
    }
    var abilityFlagged = abilities.filter(function (a) { return a.flagged; }).length;
    if (abilityFlagged) {
      warnings.push('保持能力のうち' + abilityFlagged + '件は読み取りが怪しいので、確認画面で確かめてください。');
    }
    var ownLord = assembled.selfSecrets.filter(function (sec) {
      return sec.category === 'ロード';
    })[0];
    var colorVote = '';
    if (auraColors.length) {
      var colorCounts = {};
      auraColors.forEach(function (c) { colorCounts[c] = (colorCounts[c] || 0) + 1; });
      colorVote = Object.keys(colorCounts).sort(function (a, b) {
        return colorCounts[b] - colorCounts[a];
      })[0];
    }
    var nameVariants = (assembled.nameVariants || []).filter(Boolean);
    // 登録済みの個体名・伝授元名と一致する読みがあればそちらを採用する
    // (バフィ/バパフィのように読みが割れたときの決め手になる)
    var knownNames = [];
    state.individuals.concat(state.lords).forEach(function (ind) {
      if (ind.name) knownNames.push(ind.name);
      (ind.sources || []).forEach(function (src) { if (src.name) knownNames.push(src.name); });
    });
    var snappedName = nameVariants.filter(function (v) {
      return knownNames.indexOf(v) >= 0;
    })[0];
    if (snappedName) assembled.name = snappedName;
    assembled.sources.forEach(function (src) {
      var snappedSrc = (src.nameVariants || []).filter(function (v) {
        return knownNames.indexOf(v) >= 0;
      })[0];
      if (snappedSrc) src.name = snappedSrc;
    });
    var nameWarn = !assembled.name ||
      nameVariants.some(function (v) { return v !== assembled.name; });
    return {
      name: assembled.name, species: '', color: colorVote,
      kind: isLord ? 'ロード' : kind,
      lordName: ownLord ? ownLord.name : '',
      stars: ownLord ? ownLord.stars : null,
      abilities: abilities.map(function (a) { return a.name; }),
      abilityDetails: abilities,
      totalPower: assembled.totalPower, memo: '', photo: assembled.icon || null,
      hiden: assembled.selfSecrets,
      sources: assembled.sources.map(function (src) {
        return { name: src.name, photo: src.icon || null, hiden: src.secrets };
      }),
      warnings: warnings, nameWarn: nameWarn, nameCandidates: nameVariants,
      powerWarn: powerWarn, speciesHint: speciesHint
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
        if (imported.photoRefOnly) {
          sheet.appendChild(el('p', 'ocr-guide',
            '※このJSONには個体写真の画像が入っていません（' + imported.photoRefOnly +
            '件は参照だけ）。読み込むと写真の代わりに血統アイコン表示になります。' +
            '個体写真を出すには、写真入りのJSONを読み込んでください。'));
        }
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
          ui.openIds = {}; ui.lordOpenIds = {}; ui.lordViewIds = {};
          if (saveState()) { close(); renderIndividuals(); renderLords(); }
        });
        actions.appendChild(cancel);
        actions.appendChild(append);
        actions.appendChild(replace);
        sheet.appendChild(actions);
      });
    }).catch(function () { alert('ファイルを読めませんでした。'); });
  }

  function openDataModal() {
    openModal(function (sheet, close) {
      sheet.appendChild(el('h2', null, 'データ'));
      var info = el('p', 'storage-info');
      info.id = 'storage-info';
      sheet.appendChild(info);
      var actions = el('div', 'data-actions');
      var exp = el('button', 'btn', 'JSON書き出し');
      exp.addEventListener('click', exportJson);
      var imp = el('button', 'btn', 'JSON読み込み');
      imp.addEventListener('click', function () { document.getElementById('file-import').click(); });
      actions.appendChild(exp);
      actions.appendChild(imp);
      sheet.appendChild(actions);
      sheet.appendChild(el('p', 'storage-info',
        'データはこのブラウザ内に保存されます。機種変更やブラウザのデータ削除に備えて、ときどきJSON書き出しでバックアップしてください。'));
      var closeRow = el('div', 'modal-actions');
      var closeBtn = el('button', 'btn', '閉じる');
      closeBtn.addEventListener('click', close);
      closeRow.appendChild(closeBtn);
      sheet.appendChild(closeRow);
      updateStorageInfo();
    });
  }

  // ---------- 初期化 ----------
  function switchTab(tab) {
    ui.tab = tab;
    document.getElementById('tab-individuals').classList.toggle('active', tab === 'individuals');
    document.getElementById('tab-lords').classList.toggle('active', tab === 'lords');
    document.getElementById('view-individuals').hidden = tab !== 'individuals';
    document.getElementById('view-lords').hidden = tab !== 'lords';
    document.getElementById('search-row-individuals').hidden = tab !== 'individuals';
    document.getElementById('search-row-lords').hidden = tab !== 'lords';
    document.getElementById('btn-ocr-individual').hidden = tab !== 'individuals';
    document.getElementById('btn-ocr-lord').hidden = tab !== 'lords';
    document.getElementById('btn-add-individual').hidden = tab !== 'individuals';
    document.getElementById('btn-add-lord').hidden = tab !== 'lords';
  }
  function renderViewMode() {
    document.querySelectorAll('.view-mode-segmented button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mode') === state.settings.viewMode);
    });
  }
  function init() {
    loadState();
    renderViewMode();
    renderIndividuals();
    renderLords();
    refreshSecretNameDatalist();
    updateStorageInfo();
    refreshFilterChrome();

    document.getElementById('tab-individuals').addEventListener('click', function () { switchTab('individuals'); });
    document.getElementById('tab-lords').addEventListener('click', function () { switchTab('lords'); });
    document.querySelectorAll('.view-mode-segmented button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.settings.viewMode = b.getAttribute('data-mode');
        saveState();
        renderViewMode();
        renderIndividuals();
        renderLords();
      });
    });
    document.getElementById('btn-ocr-individual').addEventListener('click', function () { openOcrModal('individual'); });
    document.getElementById('btn-ocr-lord').addEventListener('click', function () { openOcrModal('lord'); });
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
          if (!matchesLord(l, ui.lordApplied)) return;
          ui.lordOpenIds[l.id] = true;
          var q = foldSearch(ui.lordApplied.search.trim());
          var abilityMatch = ui.lordApplied.abilities.length > 0 ||
            (q && l.abilities.some(function (a) { return foldSearch(a).indexOf(q) >= 0; }));
          var secretMatch = q && allSecrets(l).some(function (sec) {
            return foldSearch(sec.name).indexOf(q) >= 0;
          });
          ui.lordViewIds[l.id] = abilityMatch && !secretMatch ? 'abilities' : 'secrets';
        });
      }
      renderLords();
    });

    document.getElementById('btn-data').addEventListener('click', openDataModal);
    var fileImport = document.getElementById('file-import');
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
