// LINEモンスターファーム 秘伝記録アプリ WEB独立版
// 静的ホスティングにそのまま置ける構成。データはlocalStorage、JSON書き出し/読み込み対応。
(function (global) {
  'use strict';
  var DATA = global.SecretData;
  var STORAGE_KEY = 'lmf-secret-web-v1';
  var COMPAT_HANDOFF_KEY = 'lmfCompat.fromSecret.v1'; // 相性検索への受け渡し
  var SORT_STORAGE_KEY = 'lmf-secret-web-sort-v1'; // 並び替えの記憶（個体・ロード別々）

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
      search: '', scope: 'all', boss: '', bossCount: 0, bossPrevScope: '', nora: [], noraMode: 'AND',
      cats: [], ranks: [], kinds: [], colors: [], species: []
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
    if (f.boss) {
      if (f.bossCount) {
        // ×2/×3: 本人＋伝授元2体のうち、そのボスモン秘伝が付いている体の数で絞る
        // （3体分で数える。最大は×3。UI側で対象範囲は「すべて」に戻してある）。
        var bossBodies = bodiesOf(ind).filter(function (hiden) {
          return hiden.some(function (s) { return s.category === 'ボスモン' && s.name === f.boss; });
        }).length;
        if (bossBodies < f.bossCount) return false;
      } else if (!secrets.some(function (s) { return s.category === 'ボスモン' && s.name === f.boss; })) return false;
    }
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
  // 同点のときはMuse版と同じく新しい記録（idが大きい方）を先にする（更新順のみ）。
  // WEB版のidは文字列もあるため、数値同士は数値で、それ以外は文字列で比べる。
  function byIdDesc(a, b) {
    var na = Number(a.id), nb = Number(b.id);
    if (isFinite(na) && isFinite(nb) && String(a.id).trim() !== '' && String(b.id).trim() !== '') return nb - na;
    return String(b.id).localeCompare(String(a.id));
  }
  // ノーブル星数合計→ボーナス換算（相性検索と同じ表）。ロード星は相性に影響しないため数えない。
  var NOBLE_BONUS = [0, 8.5, 14, 20, 25.5, 31.5, 37, 43, 48.5, 54.5, 60, 66, 71.5, 77.5, 83, 89, 94.5, 100.5, 106, 108, 110, 112, 114, 116, 118, 120, 122, 124, 126, 128, 134, 140, 146, 152, 158, 164, 170];
  // 並び替えの数え方: scope='body' は本人の秘伝だけ、'all' は本人＋伝授元2体分。
  function sortMetric(record, sortKey, scope, isLord) {
    var bodies = scope === 'body' ? [record.hiden || []] : bodiesOf(record);
    var i;
    switch (sortKey) {
      case 'power': return Number(record.totalPower) || 0;
      case 'species': {
        i = DATA.SPECIES_ORDER.indexOf(record.species);
        return i < 0 ? DATA.SPECIES_ORDER.length : i;
      }
      case 'updated': return Number(record.updatedAt) || 0;
      case 'abilities': return (record.abilities || []).length;
      case 'hidenCount':
        return bodies.reduce(function (n, h) { return n + h.length; }, 0);
      case 'tournament': {
        var count = 0;
        bodies.forEach(function (h) {
          h.forEach(function (sec) { if (sec.category === '大会') count++; });
        });
        return count;
      }
      case 'stars':
      case 'lordStars':
      case 'nobleStars':
      case 'bonus': {
        // ボーナス値はノーブル星だけ（ロード星は閃き率用で相性に影響しない）。
        // 星数順は両タブともノーブル星数順・ロード星数順を選べる。
        // 従来キー 'stars' はタブの定義星（個体=ノーブル星、ロード=ロード星）のまま。
        var starCategory = (sortKey === 'lordStars' || (sortKey === 'stars' && isLord)) ? 'ロード' : 'ノーブル';
        var stars = 0;
        bodies.forEach(function (h) {
          h.forEach(function (sec) {
            if (sec.category === starCategory) stars += Number(sec.stars) || 0;
          });
        });
        // 秘伝として記録が無く星数だけ入っている記録は、その星数を使う
        // （ロード記録の星数はロード星なので、ボーナス値には使わない）
        if (!stars && record.stars != null && starCategory === (isLord ? 'ロード' : 'ノーブル') && !(sortKey === 'bonus' && isLord)) stars = Number(record.stars) || 0;
        if (sortKey !== 'bonus') return stars;
        var bonus = NOBLE_BONUS[Math.max(0, Math.min(36, stars))] || 0;
        if (scope !== 'body') {
          var sum = summaryOf(record);
          bonus += sum.common3 * 12.5 + sum.common2 * 5;
        }
        return bonus;
      }
      default: return 0;
    }
  }
  // 並び順（Muse版と同じ）: 手動順／総合力順／血統順／ボーナス値順／大会秘伝数順／
  // 更新順／秘伝数順（ロードは保持能力数順）／星数順。
  // 手動順は保存されている順。長押しドラッグで配列自体を並べ替えて保存するので、
  // JSON書き出し／読み込みでも並び順がそのまま保たれる。
  // 同点は手動順（元の並び）を保つ。更新順だけ同点は新しい記録を先にする。
  function sortRecords(list, sortKey, scope, isLord) {
    var arr = list.map(function (record, index) { return { record: record, index: index }; });
    if (!sortKey || sortKey === 'manual') return list.slice();
    arr.sort(function (a, b) {
      var diff;
      if (sortKey === 'species') {
        diff = sortMetric(a.record, sortKey, scope, isLord) - sortMetric(b.record, sortKey, scope, isLord);
      } else {
        diff = sortMetric(b.record, sortKey, scope, isLord) - sortMetric(a.record, sortKey, scope, isLord);
      }
      if (diff) return diff;
      if (sortKey === 'updated') return byIdDesc(a.record, b.record) || a.index - b.index;
      return a.index - b.index;
    });
    return arr.map(function (x) { return x.record; });
  }
  function sortIndividuals(list, sortKey, scope) {
    return sortRecords(list, sortKey, scope, false);
  }
  function sortLords(list, sortKey, scope) {
    return sortRecords(list, sortKey === 'hidenCount' ? 'abilities' : sortKey, scope, true);
  }
  // 長押しドラッグ並べ替え: idの記録をnewIndexの位置へ移した新しい配列を返す。
  // 元の配列は変えない。idが無ければ元の並びのまま。
  function moveRecord(list, id, newIndex) {
    var arr = (list || []).slice();
    var from = -1;
    for (var i = 0; i < arr.length; i++) {
      if (String(arr[i].id) === String(id)) { from = i; break; }
    }
    if (from < 0) return arr;
    var record = arr.splice(from, 1)[0];
    var to = Math.max(0, Math.min(arr.length, Math.round(newIndex) || 0));
    arr.splice(to, 0, record);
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
    return { search: '', abilities: [], abilityMode: 'AND', colors: [], stars: [] };
  }
  // 保持能力が検索語に当たるか。能力データ（ability-data.js、遅延読み込み）が
  // 読めていればMuse版と同じく名前だけでなくタグ・効果文・カード名でも当て、
  // まだ読めていなければ能力名だけで当てる（読み込み後に再描画して広げる）。
  function lordAbilityMatchesQuery(name, query) {
    var q = String(query == null ? '' : query).trim();
    if (!q) return false;
    var ABd = global.AbilityData;
    if (ABd && ABd.abilityMatchesQuery && ABd.normalizeAbilityKey) {
      return ABd.abilityMatchesQuery(name, ABd.normalizeAbilityKey(q));
    }
    return foldSearch(name).indexOf(foldSearch(q)) >= 0;
  }
  // ロード検索の入力中候補（Muse版と同じ並び・上限8件）。
  // 能力名・タグ候補（能力DB）＋DBに無い登録済み能力＋ロード秘伝名・秘伝名を
  // 混ぜ、登録済み記録が持っているもの（owned>0）を先に出す。
  // 能力データ未読み込みの間は登録済みの能力名・秘伝名だけを候補にする。
  function lordSearchSuggestions(input, lords, limit) {
    var text = String(input == null ? '' : input).trim();
    if (!text) return [];
    var ABd = global.AbilityData;
    var hasDb = !!(ABd && ABd.abilitySuggestions && ABd.normalizeAbilityKey &&
      ABd.abilityDbEntriesFor);
    var norm = hasDb ? ABd.normalizeAbilityKey : foldSearch;
    var q = norm(text);
    if (!q) return [];
    lords = lords || [];
    function ownedCount(value, isTag) {
      return lords.filter(function (lord) {
        return (lord.abilities || []).some(function (a) {
          if (isTag) {
            return hasDb && ABd.abilityDbEntriesFor(a).some(function (e) {
              return e.tags.indexOf(value) >= 0;
            });
          }
          return norm(a) === norm(value);
        });
      }).length;
    }
    // 登録済み能力名（出現順を保って重複を除く）
    var abilityNames = [], seenAbility = {};
    lords.forEach(function (lord) {
      (lord.abilities || []).forEach(function (a) {
        if (a && !seenAbility[a]) { seenAbility[a] = 1; abilityNames.push(a); }
      });
    });
    var registeredOnly = abilityNames.filter(function (a) {
      return (!hasDb || ABd.abilityDbEntriesFor(a).length === 0) &&
        norm(a).indexOf(q) >= 0;
    }).map(function (a) {
      return { value: a, label: a, detail: '', isTag: false, owned: ownedCount(a, false) };
    });
    // タグ候補が名前候補に埋もれないよう広めに取り、手持ち優先で並べ直す
    var fromDb = hasDb ? ABd.abilitySuggestions(text, 300).map(function (s) {
      return { value: s.value, label: s.label, detail: s.detail, isTag: s.isTag,
        owned: ownedCount(s.value, s.isTag) };
    }) : [];
    // 従来の候補（ロード秘伝名・秘伝名）も同じ一覧に出す。ownedは持つ記録の件数
    var hidenCounts = {}, hidenOrder = [];
    lords.forEach(function (lord) {
      var names = {};
      if (lord.lordName) names[lord.lordName] = 1;
      allSecrets(lord).forEach(function (sec) { if (sec.name) names[sec.name] = 1; });
      Object.keys(names).forEach(function (name) {
        if (!hidenCounts[name]) { hidenOrder.push(name); hidenCounts[name] = 0; }
        hidenCounts[name]++;
      });
    });
    var hidenSuggestions = hidenOrder.filter(function (name) {
      return norm(name).indexOf(q) >= 0;
    }).map(function (name) {
      return { value: name, label: name, detail: '秘伝', isTag: false,
        owned: hidenCounts[name] };
    });
    return registeredOnly.concat(fromDb, hidenSuggestions)
      .sort(function (a, b) { return (b.owned > 0 ? 1 : 0) - (a.owned > 0 ? 1 : 0); })
      .slice(0, limit || 8);
  }
  function matchesLord(lord, f) {
    if (f.search) {
      var q = foldSearch(f.search.trim());
      // 検索対象はMuse版と同じ: 名前・種族・ロード秘伝名・メモ・
      // 本人と伝授元の秘伝名・伝授元の名前。オーラ色・伝授元の種族は含めない。
      // 保持能力は名前だけでなく能力DBのタグ・効果文・カード名でも当たる
      // （例:「シールド」で[獣族]堅固の記録が出る）。能力データがまだ
      // 読めていない間は能力名だけで当て、読み込み後に再描画する。
      var haystacks = [lord.name, lord.species, lord.lordName, lord.memo]
        .concat((lord.hiden || []).map(function (sec) { return sec.name; }));
      (lord.sources || []).forEach(function (src) {
        haystacks.push(src.name);
        (src.hiden || []).forEach(function (sec) { haystacks.push(sec.name); });
      });
      var abilityHit = (lord.abilities || []).some(function (a) {
        return lordAbilityMatchesQuery(a, f.search);
      });
      if (q && !abilityHit &&
        !haystacks.some(function (s) { return foldSearch(s).indexOf(q) >= 0; })) return false;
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
    if (typeof v === 'number' && DATA.SPECIES_INDEX_ORDER[v]) return DATA.SPECIES_INDEX_ORDER[v];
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
  function normalizeAbilitySets(list) {
    return (Array.isArray(list) ? list : []).map(function (set) {
      return {
        id: String((set && set.id) || uid()),
        name: String((set && set.name) || ''),
        abilities: ((set && set.abilities) || []).map(function (a) {
          return String(a && typeof a === 'object' ? a.name || '' : a).trim();
        }).filter(Boolean)
      };
    }).filter(function (set) { return set.name && set.abilities.length; });
  }
  function serializeData(state) {
    return JSON.stringify({
      app: 'lmf-secret-web', version: 3, exportedAt: new Date().toISOString(),
      individuals: state.individuals, lords: state.lords,
      abilitySets: state.abilitySets || []
    }, null, 1);
  }
  function parseImport(text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('JSONとして読めませんでした。'); }
    var individuals = null, lords = null, abilitySets = null;
    if (Array.isArray(data)) individuals = data;
    else if (data && typeof data === 'object') {
      individuals = data.individuals || data.records || null;
      lords = data.lords || data.lordRecords || null;
      abilitySets = data.abilitySets || null;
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
      abilitySets: abilitySets === null ? null : normalizeAbilitySets(abilitySets),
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
    sortIndividuals: sortIndividuals, sortLords: sortLords, sortMetric: sortMetric, matchesLord: matchesLord,
    moveRecord: moveRecord, lordAbilityMatchesQuery: lordAbilityMatchesQuery,
    lordSearchSuggestions: lordSearchSuggestions,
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
  var state = { individuals: [], lords: [], abilitySets: [], settings: { viewMode: 'standard' } };
  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      var data = JSON.parse(raw);
      state.individuals = (data.individuals || []).map(normalizeIndividual);
      state.lords = (data.lords || []).map(normalizeLord);
      state.abilitySets = normalizeAbilitySets(data.abilitySets);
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
    openIds: {}, lordOpenIds: {}, lordViewIds: {}, lordAbilityDetailIds: {},
    lordSuggestionsOpen: false,
    indPending: defaultIndividualFilter(), indApplied: defaultIndividualFilter(),
    lordPending: defaultLordFilter(), lordApplied: defaultLordFilter(),
    indPanelOpen: false, lordPanelOpen: false, otherOpen: false
  };
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // ---------- 並び替え（ソート） ----------
  var SORT_OPTIONS_INDIVIDUALS = [
    ['manual', '手動順'], ['power', '総合力順'], ['species', '血統順'],
    ['bonus', 'ボーナス値順'], ['tournament', '大会秘伝数順'], ['updated', '更新順'],
    ['hidenCount', '秘伝数順'], ['stars', 'ノーブル星数順'], ['lordStars', 'ロード星数順']
  ];
  var SORT_OPTIONS_LORDS = [
    ['manual', '手動順'], ['power', '総合力順'], ['species', '血統順'],
    ['bonus', 'ボーナス値順'], ['tournament', '大会秘伝数順'], ['updated', '更新順'],
    ['abilities', '保持能力数順'], ['nobleStars', 'ノーブル星数順'], ['stars', 'ロード星数順']
  ];
  var sortSettings = {
    individuals: { key: 'manual', scope: 'all' },
    lords: { key: 'manual', scope: 'all' }
  };
  function loadSortSettings() {
    try {
      var data = JSON.parse(localStorage.getItem(SORT_STORAGE_KEY) || 'null');
      if (!data) return;
      [['individuals', SORT_OPTIONS_INDIVIDUALS], ['lords', SORT_OPTIONS_LORDS]].forEach(function (pair) {
        var saved = data[pair[0]] || {};
        if (pair[1].some(function (o) { return o[0] === saved.key; })) {
          sortSettings[pair[0]].key = saved.key;
        }
        if (saved.scope === 'body' || saved.scope === 'all') {
          sortSettings[pair[0]].scope = saved.scope;
        }
      });
    } catch (e) { /* 壊れていたら手動順から */ }
  }
  function saveSortSettings() {
    try { localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify(sortSettings)); } catch (e) {}
  }
  function sortLabel(tab) {
    var options = tab === 'lords' ? SORT_OPTIONS_LORDS : SORT_OPTIONS_INDIVIDUALS;
    var found = options.filter(function (o) { return o[0] === sortSettings[tab].key; })[0];
    return found ? found[1] : '手動順';
  }
  function renderSortControls() {
    [['individuals', SORT_OPTIONS_INDIVIDUALS, renderIndividuals],
     ['lords', SORT_OPTIONS_LORDS, renderLords]].forEach(function (cfg) {
      var tab = cfg[0], options = cfg[1], rerenderList = cfg[2];
      var btn = document.getElementById('sort-btn-' + tab);
      var menu = document.getElementById('sort-menu-' + tab);
      if (!btn || !menu) return;
      btn.textContent = '⇅ ' + sortLabel(tab);
      menu.innerHTML = '';
      options.forEach(function (pair) {
        var selected = sortSettings[tab].key === pair[0];
        var item = el('button', 'sort-menu-item' + (selected ? ' selected' : ''),
          (selected ? '✓ ' : '') + pair[1]);
        item.type = 'button';
        item.addEventListener('click', function () {
          sortSettings[tab].key = pair[0];
          saveSortSettings();
          menu.hidden = true;
          renderSortControls();
          rerenderList();
        });
        menu.appendChild(item);
      });
      var scopeRow = el('div', 'sort-scope-row');
      scopeRow.appendChild(el('span', 'sort-scope-label', '数え方'));
      var scopeSeg = el('span', 'segmented sort-scope-segmented');
      [['body', '本人だけ'], ['all', '伝授元込み']].forEach(function (pair) {
        var b = el('button', sortSettings[tab].scope === pair[0] ? 'active' : '', pair[1]);
        b.type = 'button';
        b.addEventListener('click', function () {
          sortSettings[tab].scope = pair[0];
          saveSortSettings();
          renderSortControls(); // メニューは開いたまま
          rerenderList();
        });
        scopeSeg.appendChild(b);
      });
      scopeRow.appendChild(scopeSeg);
      menu.appendChild(scopeRow);
    });
  }
  function closeSortMenus() {
    ['individuals', 'lords'].forEach(function (tab) {
      var menu = document.getElementById('sort-menu-' + tab);
      if (menu) menu.hidden = true;
    });
  }

  // ---------- 長押しドラッグ並べ替え（Muse版と同じ） ----------
  // 手動順で、検索・絞り込み中でないときだけ有効。約400ms長押しでドラッグ開始し、
  // 判定前に大きく動いたらスクロール扱いで取り消す。画面端では自動スクロールする。
  // 並び順は記録の配列自体を入れ替えて保存する（JSON往復でも順が保たれる）。
  var reorderDrag = null; // ドラッグ中（または長押し判定待ち）の状態
  var reorderSuppressClickUntil = 0;
  function reorderNote(tab, filtering) {
    var note = document.getElementById('reorder-note-' + tab);
    if (!note) return;
    var manual = sortSettings[tab].key === 'manual';
    var hasRecords = (tab === 'lords' ? state.lords : state.individuals).length > 1;
    if (!hasRecords || (manual && !filtering)) { note.hidden = true; return; }
    note.hidden = false;
    note.textContent = filtering
      ? '検索・絞り込み中は長押し並べ替えできません'
      : '長押し並べ替えは手動順のときだけできます';
  }
  function attachReorder(card, tab, recordId, enabled) {
    if (!enabled) return;
    card.classList.add('reorderable');
    card.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    card.addEventListener('click', function (ev) {
      if (Date.now() < reorderSuppressClickUntil) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    }, true);
    card.addEventListener('pointerdown', function (ev) {
      if (reorderDrag) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      if (ev.target.closest('button, input, select, textarea, a, label, [contenteditable]')) return;
      var pending = {
        card: card, tab: tab, id: recordId, pointerId: ev.pointerId,
        startX: ev.clientX, startY: ev.clientY, lastY: ev.clientY,
        active: false, placeholder: null, offsetY: 0, raf: 0, timer: 0
      };
      reorderDrag = pending;
      pending.timer = setTimeout(function () { activateReorder(pending); }, 400);
    });
    card.addEventListener('pointermove', function (ev) {
      var d = reorderDrag;
      if (!d || d.card !== card || ev.pointerId !== d.pointerId) return;
      d.lastY = ev.clientY;
      if (!d.active) {
        // 長押し判定前に大きく動いたらスクロール扱い
        if (Math.abs(ev.clientX - d.startX) > 10 || Math.abs(ev.clientY - d.startY) > 10) {
          cancelReorder();
        }
        return;
      }
      ev.preventDefault();
      positionReorderCard(d);
      updateReorderPlaceholder(d);
    });
    card.addEventListener('pointerup', function (ev) {
      var d = reorderDrag;
      if (!d || d.card !== card || ev.pointerId !== d.pointerId) return;
      if (d.active) finishReorder(d);
      else cancelReorder();
    });
    card.addEventListener('pointercancel', function (ev) {
      var d = reorderDrag;
      if (!d || d.card !== card || ev.pointerId !== d.pointerId) return;
      if (d.active) abortReorder(d);
      else cancelReorder();
    });
  }
  function activateReorder(d) {
    if (reorderDrag !== d) return;
    var card = d.card;
    var rect = card.getBoundingClientRect();
    var placeholder = el('div', 'reorder-placeholder');
    placeholder.style.height = rect.height + 'px';
    card.parentNode.insertBefore(placeholder, card);
    d.placeholder = placeholder;
    d.offsetY = d.lastY - rect.top;
    d.active = true;
    card.classList.add('dragging');
    card.style.width = rect.width + 'px';
    card.style.left = rect.left + 'px';
    card.style.top = rect.top + 'px';
    try { card.setPointerCapture(d.pointerId); } catch (e) {}
    if (navigator.vibrate) navigator.vibrate(10);
    closeSortMenus();
    var tick = function () {
      if (reorderDrag !== d || !d.active) return;
      // 画面端の自動スクロール
      var edge = 90, speed = 0;
      if (d.lastY < edge) speed = -Math.ceil((edge - d.lastY) / 6);
      else if (d.lastY > window.innerHeight - edge) {
        speed = Math.ceil((d.lastY - (window.innerHeight - edge)) / 6);
      }
      if (speed) {
        window.scrollBy(0, speed);
        positionReorderCard(d);
        updateReorderPlaceholder(d);
      }
      d.raf = requestAnimationFrame(tick);
    };
    d.raf = requestAnimationFrame(tick);
  }
  function positionReorderCard(d) {
    d.card.style.top = (d.lastY - d.offsetY) + 'px';
  }
  function updateReorderPlaceholder(d) {
    var list = d.card.parentNode;
    if (!list || !d.placeholder) return;
    var siblings = Array.prototype.filter.call(list.children, function (c) {
      return c !== d.card && c !== d.placeholder && c.classList.contains('card');
    });
    var before = null;
    for (var i = 0; i < siblings.length; i++) {
      var r = siblings[i].getBoundingClientRect();
      if (d.lastY < r.top + r.height / 2) { before = siblings[i]; break; }
    }
    if (before) list.insertBefore(d.placeholder, before);
    else list.appendChild(d.placeholder);
  }
  function cleanupReorder(d) {
    clearTimeout(d.timer);
    if (d.raf) cancelAnimationFrame(d.raf);
    if (d.placeholder && d.placeholder.parentNode) {
      d.placeholder.parentNode.removeChild(d.placeholder);
    }
    d.card.classList.remove('dragging');
    d.card.style.width = '';
    d.card.style.left = '';
    d.card.style.top = '';
    reorderDrag = null;
  }
  function cancelReorder() {
    if (reorderDrag && !reorderDrag.active) cleanupReorder(reorderDrag);
  }
  function abortReorder(d) {
    reorderSuppressClickUntil = Date.now() + 350;
    cleanupReorder(d);
  }
  function finishReorder(d) {
    var list = d.card.parentNode;
    var newIndex = 0;
    if (list && d.placeholder) {
      var children = Array.prototype.slice.call(list.children);
      for (var i = 0; i < children.length; i++) {
        if (children[i] === d.placeholder) break;
        if (children[i] !== d.card && children[i].classList.contains('card')) newIndex++;
      }
    }
    var tab = d.tab, id = d.id;
    reorderSuppressClickUntil = Date.now() + 350;
    cleanupReorder(d);
    if (tab === 'lords') state.lords = moveRecord(state.lords, id, newIndex);
    else state.individuals = moveRecord(state.individuals, id, newIndex);
    saveState();
    if (tab === 'lords') renderLords();
    else renderIndividuals();
  }
  // ドラッグ中は画面スクロールに取られないようにする
  document.addEventListener('touchmove', function (ev) {
    if (reorderDrag && reorderDrag.active) ev.preventDefault();
  }, { passive: false });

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
      nobleStars: sum.nobleStars
    };
    try { localStorage.setItem(COMPAT_HANDOFF_KEY, JSON.stringify(payload)); } catch (e) {}
    location.href = '../compat/?v=20261231c';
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
      sortSettings.individuals.key, sortSettings.individuals.scope);
    var countEl = document.getElementById('count-individuals');
    var filtering = isFilterActive(ui.indApplied, defaultIndividualFilter());
    countEl.hidden = !filtering;
    if (filtering) countEl.textContent = filtered.length + '体を表示中';
    reorderNote('individuals', filtering);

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
    var reorderable = sortSettings.individuals.key === 'manual' && !filtering;
    filtered.forEach(function (ind) {
      var card = individualCard(ind);
      attachReorder(card, 'individuals', ind.id, reorderable);
      list.appendChild(card);
    });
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

  // ---------- ロード検索の候補（能力名・タグ・秘伝名） ----------
  // 入力中だけ出し、一覧自体は「検索」か候補タップで絞り込む（Muse版と同じ）。
  function renderLordSuggestions() {
    var list = document.getElementById('lord-search-suggestions');
    var input = document.getElementById('search-lords');
    if (!list || !input) return;
    var suggestions = ui.lordSuggestionsOpen
      ? lordSearchSuggestions(input.value, state.lords, 8) : [];
    list.innerHTML = '';
    list.hidden = !suggestions.length;
    suggestions.forEach(function (s) {
      var li = el('li');
      var b = el('button', 'lord-suggestion');
      b.type = 'button';
      b.setAttribute('aria-label', '候補 ' + s.label + ' で検索');
      var body = el('span', 'lord-suggestion-body');
      body.appendChild(el('span', 'lord-suggestion-label', s.label));
      if (s.detail) body.appendChild(el('span', 'lord-suggestion-detail', s.detail));
      b.appendChild(body);
      if (s.owned > 0) {
        b.appendChild(el('span', 'lord-suggestion-owned', s.owned + '件'));
      }
      // 入力欄からフォーカスを外さずにタップを受け取る（Muse版と同じ）
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });
      b.addEventListener('click', function () {
        input.value = s.value;
        ui.lordPending.search = s.value;
        ui.lordSuggestionsOpen = false;
        renderLordSuggestions();
        document.getElementById('btn-search-lords').click();
      });
      li.appendChild(b);
      list.appendChild(li);
    });
  }
  // 検索で一致したロードカードを自動で開き、一致した側（秘伝／能力）に寄せる。
  // 能力データの読み込み後にも同じ判定をやり直すため切り出してある。
  function applyLordSearchOpenState() {
    if (!ui.lordApplied.search && !ui.lordApplied.abilities.length) return;
    state.lords.forEach(function (l) {
      if (!matchesLord(l, ui.lordApplied)) return;
      ui.lordOpenIds[l.id] = true;
      var q = foldSearch(ui.lordApplied.search.trim());
      var abilityMatch = ui.lordApplied.abilities.length > 0 ||
        l.abilities.some(function (a) {
          return lordAbilityMatchesQuery(a, ui.lordApplied.search);
        });
      var secretMatch = q && allSecrets(l).some(function (sec) {
        return foldSearch(sec.name).indexOf(q) >= 0;
      });
      ui.lordViewIds[l.id] = abilityMatch && !secretMatch ? 'abilities' : 'secrets';
    });
  }

  // ---------- ロード一覧 ----------
  function renderLords() {
    var list = document.getElementById('list-lords');
    list.innerHTML = '';
    document.getElementById('tab-count-lords').textContent = state.lords.length;
    var filtered = sortLords(
      state.lords.filter(function (l) { return matchesLord(l, ui.lordApplied); }),
      sortSettings.lords.key, sortSettings.lords.scope);
    var countEl = document.getElementById('count-lords');
    var filtering = isFilterActive(ui.lordApplied, defaultLordFilter());
    countEl.hidden = !filtering;
    if (filtering) countEl.textContent = filtered.length + '件を表示中';
    reorderNote('lords', filtering);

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
    var reorderable = sortSettings.lords.key === 'manual' && !filtering;
    filtered.forEach(function (lord) {
      var card = lordCard(lord);
      attachReorder(card, 'lords', lord.id, reorderable);
      list.appendChild(card);
    });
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
    card.setAttribute('data-lord-id', lord.id);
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
      // タグ・効果文・カード名で当たった能力も強調する（Muse版と同じ）
      return lordAbilityMatchesQuery(a, ui.lordApplied.search) ||
        ui.lordApplied.abilities.indexOf(a) >= 0;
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
              var chipBtn = el('button',
                'ability-chip ability-chip-' + abilityKindClass(a) + ' hit', a);
              chipBtn.type = 'button';
              chipBtn.setAttribute('aria-label', a + ' の効果を表示');
              chipBtn.addEventListener('click', function (e) {
                e.stopPropagation();
                ui.lordOpenIds[lord.id] = true;
                ui.lordViewIds[lord.id] = 'abilities';
                ui.lordAbilityDetailIds[lord.id] = a;
                ensureAbilityData();
                renderLords();
              });
              hitWrap.appendChild(chipBtn);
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
        var selectedAbility = ui.lordAbilityDetailIds[lord.id] || null;
        lord.abilities.forEach(function (a) {
          var selected = selectedAbility === a;
          var cardBtn = el('button', 'ability-card ' + abilityKindClass(a) +
            (abilityHit(a) || selected ? ' hit' : ''), a);
          cardBtn.type = 'button';
          cardBtn.setAttribute('aria-label',
            a + ' の効果を' + (selected ? '閉じる' : '表示'));
          cardBtn.setAttribute('aria-expanded', selected ? 'true' : 'false');
          cardBtn.addEventListener('click', function () {
            ui.lordAbilityDetailIds[lord.id] = selected ? null : a;
            if (!selected) ensureAbilityData();
            renderLords();
          });
          grid.appendChild(cardBtn);
        });
        panel.appendChild(grid);
        // 能力カードのタップで効果・タグ・カード名を開く（Muse版と同じ）。
        // 能力データがまだなら読み込み中と出し、読み込み後に再描画する。
        if (selectedAbility && lord.abilities.indexOf(selectedAbility) >= 0) {
          if (global.AbilityData) {
            panel.appendChild(abAbilityDetail(selectedAbility));
          } else {
            var loadingBox = el('div', 'ab-detail');
            loadingBox.appendChild(el('p', 'ab-detail-name', selectedAbility));
            loadingBox.appendChild(el('p', 'ab-detail-dim', '効果データを読み込み中…'));
            panel.appendChild(loadingBox);
          }
        }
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
    var indCount = (f.boss ? 1 : 0) + (f.boss && f.bossCount ? 1 : 0) + f.nora.length + f.cats.length + f.ranks.length +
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
        f.scope = pair[0];
        // 対象を自分で選んだら、×2/×3解除時に戻す先は忘れる。
        f.bossPrevScope = '';
        // ×2/×3は3体分で数えるので、対象を「すべて」以外にしたら解除する。
        if (f.scope !== 'all') f.bossCount = 0;
        rerender();
      }));
    });
    scopeGroup.appendChild(scopeChips);
    panel.appendChild(scopeGroup);

    var bossGroup = el('div', 'filter-group');
    var bossHead = el('h3', null, 'ボスモン秘伝（1種類だけ選べます）');
    // ×2/×3: 本人＋伝授元2体の合計でそのボスモン秘伝が2個以上／3個ある記録だけに絞る。
    // ボスモン名を選ぶと押せる。どちらか一方だけ選択でき、再押しで解除。
    // 3体分で数えるので、押したら対象範囲は「すべて」に自動で戻し、
    // 解除したら押す前の対象範囲に戻す（×2⇔×3の切り替えでは戻さない）。
    var bossCountBtns = el('span', 'boss-count-btns');
    [2, 3].forEach(function (n) {
      var b = el('button', 'boss-count-btn' + (f.bossCount === n ? ' selected' : ''), '×' + n);
      b.type = 'button';
      b.disabled = !f.boss;
      b.setAttribute('aria-pressed', f.bossCount === n ? 'true' : 'false');
      b.addEventListener('click', function () {
        if (f.bossCount === n) {
          // 解除: 押す前の対象範囲に戻す。
          f.bossCount = 0;
          if (f.bossPrevScope) f.scope = f.bossPrevScope;
          f.bossPrevScope = '';
        } else {
          // 選択（×2⇔×3切り替え含む）: 初めて押したときだけ前の対象を覚える。
          if (!f.bossCount) f.bossPrevScope = f.scope || 'all';
          f.bossCount = n;
          f.scope = 'all';
        }
        rerender();
      });
      bossCountBtns.appendChild(b);
    });
    bossHead.appendChild(bossCountBtns);
    bossGroup.appendChild(bossHead);
    var bossChips = el('div', 'chips');
    // Muse版と同じ: 持つ個体数の多い順、未登録は薄く表示して選べない。
    // 「指定なし」チップは出さず、選んだものをもう一度押すと解除する（単一選択）。
    bossOptions(state.individuals).forEach(function (b) {
      var selected = f.boss === b.name;
      bossChips.appendChild(chip(b.name, selected, function () {
        f.boss = f.boss === b.name ? '' : b.name;
        if (!f.boss) {
          // ボスモン名を消すと×2/×3も消えるので、対象範囲も押す前に戻す。
          f.bossCount = 0;
          if (f.bossPrevScope) f.scope = f.bossPrevScope;
          f.bossPrevScope = '';
        }
        rerender();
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

    var otherCount = f.cats.length + f.ranks.length + f.kinds.length + f.colors.length + f.species.length;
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
    var condCount = f.abilities.length + f.colors.length + f.stars.length;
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
          if (imported.abilitySets) {
            var setNames = {};
            (state.abilitySets || []).forEach(function (set) { setNames[set.name] = 1; });
            state.abilitySets = (state.abilitySets || []).concat(
              imported.abilitySets.filter(function (set) { return !setNames[set.name]; }));
          }
          if (saveState()) { close(); renderIndividuals(); renderLords(); renderAbilityView(); }
        });
        var replace = el('button', 'btn primary', '置き換える');
        replace.addEventListener('click', function () {
          if (!confirm('今の記録（個体 ' + state.individuals.length + '件 / ロード ' + state.lords.length +
              '件）を消して、読み込んだ内容に置き換えますか？')) return;
          state.individuals = imported.individuals;
          state.lords = imported.lords;
          if (imported.abilitySets) state.abilitySets = imported.abilitySets;
          ui.openIds = {}; ui.lordOpenIds = {}; ui.lordViewIds = {};
          if (saveState()) { close(); renderIndividuals(); renderLords(); renderAbilityView(); }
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

  // ---------- 能力検索タブ（Muse版から移植 2026-12-27） ----------
  // 流れ: ①能力を絞り込む →「能力を検索」、②能力を選ぶ、
  // ③秘伝モンスターを探す →「秘伝モンスターを検索」。
  // 条件は下書きで、検索ボタンを押すまで結果は動かない（未反映表示）。
  // 例外: モンスターの種類名を選んだとき（とクリア）は即反映。
  var AB = global.AbilityData || null;
  var abDataLoading = false;
  // 能力データ（約350KB）は能力検索タブを初めて開いたときと、
  // ロード秘伝タブで検索語を入力・検索・能力カードをタップしたときに読み込む
  function ensureAbilityData() {
    if (AB || abDataLoading) return;
    abDataLoading = true;
    var script = document.createElement('script');
    script.src = 'ability-data.js?v=20261231c';
    script.onload = function () {
      AB = global.AbilityData || null;
      abDataLoading = false;
      renderAbilityView();
      // ロード側: 候補を出し直し、タグ・効果・カード名まで広がった
      // 検索結果と開いている能力の効果表示を反映する
      renderLordSuggestions();
      if (ui.tab === 'lords') {
        applyLordSearchOpenState();
        renderLords();
      }
    };
    script.onerror = function () {
      abDataLoading = false;
      renderAbilityView();
      renderLordSuggestions();
    };
    document.head.appendChild(script);
  }
  var ab = {
    query: '', sourceFilter: new Set(), rarityFilter: new Set(),
    tagFilter: new Set(), ownedOnly: false, terrainFilter: new Set(),
    universalOnly: false, lordColorFilter: new Set(),
    showTags: false, showTerrain: false, showWeather: false,
    selected: new Map(), expandedKey: null, openPairs: new Set(),
    recordAbilityDetail: null, recordAbilityViews: new Map(), limit: 60,
    setSaveOpen: false, setNameDraft: '', setNameError: '',
    setEditMode: false, renamingSetId: null, renameDraft: '', renameError: '',
    confirmDeleteSetId: null, setNotice: '',
    targetSpecies: null, targetColor: null, targetName: '',
    targetCategoryName: '', targetSub: '', targetPickerOpen: false,
    targetQuery: '', relatedFirst: true, relatedOnly: true,
    appliedAbility: null, appliedMonster: null, monsterVisible: false,
    scrollY: 0
  };
  function abToggleSet(set, value) {
    var next = new Set(set);
    if (next.has(value)) next.delete(value); else next.add(value);
    return next;
  }
  function abSetsDiffer(a, b) {
    return a.size !== b.size || Array.from(a).some(function (v) { return !b.has(v); });
  }
  function abHasUnappliedAbility() {
    var ap = ab.appliedAbility;
    if (!ap) return false;
    return ab.query !== ap.query ||
      abSetsDiffer(ab.sourceFilter, ap.sourceFilter) ||
      abSetsDiffer(ab.rarityFilter, ap.rarityFilter) ||
      abSetsDiffer(ab.tagFilter, ap.tagFilter) ||
      ab.ownedOnly !== ap.ownedOnly ||
      abSetsDiffer(ab.terrainFilter, ap.terrainFilter) ||
      ab.universalOnly !== ap.universalOnly ||
      ab.targetSpecies !== ap.targetSpecies ||
      ab.targetColor !== ap.targetColor ||
      ab.targetName !== ap.targetName ||
      ab.targetCategoryName !== ap.targetCategoryName ||
      ab.targetSub !== ap.targetSub ||
      ab.relatedFirst !== ap.relatedFirst ||
      ab.relatedOnly !== ap.relatedOnly;
  }
  function abHasUnappliedMonster() {
    var ap = ab.appliedMonster;
    if (!ap) return false;
    return ab.selected.size !== ap.selected.size ||
      Array.from(ab.selected.keys()).some(function (k) { return !ap.selected.has(k); }) ||
      abSetsDiffer(ab.lordColorFilter, ap.lordColorFilter);
  }
  function abOwnedCounts() {
    var counts = new Map();
    state.lords.forEach(function (record) {
      var keys = new Set(record.abilities.map(function (name) {
        return AB.normalizeAbilityKey(name);
      }));
      keys.forEach(function (key) { counts.set(key, (counts.get(key) || 0) + 1); });
    });
    return counts;
  }
  function abAllRows() {
    var seen = {};
    var registeredOnly = [];
    state.lords.forEach(function (record) {
      record.abilities.forEach(function (name) {
        var key = AB.normalizeAbilityKey(name);
        if (seen[key] || AB.abilityDbEntriesFor(name).length) return;
        seen[key] = 1;
        registeredOnly.push({
          name: name, key: key, entries: [], tags: [], cards: [],
          sources: [], rarities: [], searchText: key
        });
      });
    });
    var sorted = registeredOnly.concat(AB.ABILITY_GROUPS).sort(function (a, b) {
      return AB.compareAbilityNamesAiueo(a.name, b.name);
    });
    var parentKeys = new Map(), childByParentKey = new Map(), folded = new Set();
    sorted.forEach(function (group) {
      var roman = AB.abilityRomanLevel(group.name);
      if (roman && (roman.level === 2 || roman.level === 4)) {
        parentKeys.set(roman.baseKey + ':' + roman.level, group.key);
      }
    });
    sorted.forEach(function (group) {
      var roman = AB.abilityRomanLevel(group.name);
      if (!roman || (roman.level !== 1 && roman.level !== 3)) return;
      var parentKey = parentKeys.get(roman.baseKey + ':' + (roman.level + 1));
      if (parentKey) { childByParentKey.set(parentKey, group); folded.add(group.key); }
    });
    return sorted.filter(function (g) { return !folded.has(g.key); })
      .map(function (group) {
        return { group: group, child: childByParentKey.get(group.key) || null };
      });
  }
  function abDisplayRows(allRows, ownedCounts) {
    var ap = ab.appliedAbility;
    if (!ap) return [];
    var keywords = ap.query.split(/[\s　]+/)
      .map(function (w) { return AB.normalizeAbilityKey(w); }).filter(Boolean);
    function passes(groups) {
      if (ap.ownedOnly && !groups.some(function (g) { return ownedCounts.has(g.key); })) return false;
      if (ap.sourceFilter.size && !groups.some(function (g) {
        return g.sources.some(function (s) { return ap.sourceFilter.has(s); });
      })) return false;
      if (ap.rarityFilter.size && !groups.some(function (g) {
        return g.rarities.some(function (r) { return ap.rarityFilter.has(r); });
      })) return false;
      if (ap.tagFilter.size && !Array.from(ap.tagFilter).every(function (t) {
        return groups.some(function (g) { return g.tags.indexOf(t) >= 0; });
      })) return false;
      if (ap.terrainFilter.size && !groups.some(function (g) {
        return AB.abilityTerrainKeys(g).some(function (k) { return ap.terrainFilter.has(k); });
      })) return false;
      if (ap.universalOnly && !groups.some(function (g) { return AB.isUniversalAbility(g); })) return false;
      return keywords.every(function (w) {
        return groups.some(function (g) { return g.searchText.indexOf(w) >= 0; });
      });
    }
    return allRows.filter(function (row) {
      return passes(row.child ? [row.group, row.child] : [row.group]);
    }).map(function (row) {
      return { group: row.group, child: row.child,
        autoOpen: !!row.child && !passes([row.group]) };
    });
  }
  function abTargetOf(ap) {
    if (!ap || (ap.targetSpecies === null && !ap.targetColor)) return null;
    return {
      colorLabel: ap.targetColor ? AB.colorOf(ap.targetColor).label : '',
      category: ap.targetCategoryName ||
        (ap.targetSpecies !== null ? AB.monsterCategoryOf(ap.targetSpecies) : ''),
      speciesName: ap.targetSpecies !== null ? (AB.SPECIES[ap.targetSpecies] || '') : ''
    };
  }
  function abVisibleRows(allRows, ownedCounts) {
    var display = abDisplayRows(allRows, ownedCounts);
    var target = abTargetOf(ab.appliedAbility);
    var reasonsByKey = new Map();
    if (target) {
      allRows.forEach(function (row) {
        [row.group, row.child].forEach(function (g) {
          if (!g) return;
          var reasons = AB.abilityRelatedReasons(g, target);
          if (reasons.length) reasonsByKey.set(g.key, reasons);
        });
      });
    }
    var relatedCount = target ? display.filter(function (row) {
      return reasonsByKey.has(row.group.key) ||
        (row.child && reasonsByKey.has(row.child.key));
    }).length : 0;
    var visible = display;
    if (target) {
      var scored = display.map(function (row) {
        var reasons = new Set([].concat(
          reasonsByKey.get(row.group.key) || [],
          row.child ? (reasonsByKey.get(row.child.key) || []) : []));
        var score = 0;
        if (target.speciesName && reasons.has(target.speciesName)) score += 4;
        if (target.category && reasons.has(target.category)) score += 2;
        if (target.colorLabel && reasons.has(target.colorLabel)) score += 2;
        return { row: row, score: score };
      });
      var filtered = ab.appliedAbility.relatedOnly
        ? scored.filter(function (e) { return e.score > 0; }) : scored;
      if (ab.appliedAbility.relatedFirst) {
        filtered = filtered.slice().sort(function (a, b) { return b.score - a.score; });
      }
      visible = filtered.map(function (e) { return e.row; });
    }
    return { visible: visible, reasonsByKey: reasonsByKey, relatedCount: relatedCount };
  }
  function abMatchingRecords() {
    var ap = ab.appliedMonster;
    if (!ap || ap.selected.size === 0) return [];
    return state.lords.filter(function (record) {
      if (!ap.lordColorFilter.size) return true;
      var c = AB.lordHidenColorOf(record.lordName || '');
      return !!c && ap.lordColorFilter.has(c.value);
    }).map(function (record) {
      var owned = new Set(record.abilities.map(function (name) {
        return AB.normalizeAbilityKey(name);
      }));
      var matched = [], missing = [];
      ap.selected.forEach(function (name, key) {
        if (owned.has(key)) matched.push(name); else missing.push(name);
      });
      var all = [], other = [], seen = new Set();
      record.abilities.forEach(function (name) {
        var key = AB.normalizeAbilityKey(name);
        if (seen.has(key)) return;
        seen.add(key);
        var entry = { name: name, key: key };
        all.push(entry);
        if (!ap.selected.has(key)) other.push(entry);
      });
      return { record: record, matched: matched, missing: missing,
        all: all, other: other };
    }).filter(function (e) { return e.matched.length > 0; })
      .sort(function (a, b) {
        return b.matched.length - a.matched.length ||
          (b.record.totalPower || 0) - (a.record.totalPower || 0) ||
          String(a.record.name || '').localeCompare(String(b.record.name || ''), 'ja');
      });
  }
  function abTargetMatches() {
    var raw = ab.targetQuery.trim();
    var q = AB.foldMonsterSearchText(raw);
    if (!q) return [];
    var colorQuery = AB.COLORS.filter(function (c) {
      return raw === c.label || raw === 'オーラ' + c.label || raw === c.label + 'オーラ';
    })[0];
    function readings(m) {
      return (AB.MONSTER_TYPE_READINGS[m.name] || []).map(AB.foldMonsterSearchText);
    }
    function rank(m) {
      var name = AB.foldMonsterSearchText(m.name);
      if (name === q) return 0;
      if (name.indexOf(q) === 0) return 1;
      if (name.indexOf(q) >= 0 || readings(m).some(function (r) { return r.indexOf(q) >= 0; })) return 2;
      return 3;
    }
    return AB.MONSTER_TYPES.filter(function (m) {
      return AB.foldMonsterSearchText(m.name).indexOf(q) >= 0 ||
        readings(m).some(function (r) { return r.indexOf(q) >= 0; }) ||
        AB.foldMonsterSearchText(AB.SPECIES[m.species] || '').indexOf(q) >= 0 ||
        AB.foldMonsterSearchText(m.sub).indexOf(q) >= 0 ||
        AB.foldMonsterSearchText(m.category).indexOf(q) >= 0 ||
        (colorQuery && m.color === colorQuery.value);
    }).sort(function (a, b) {
      return rank(a) - rank(b) || a.name.localeCompare(b.name, 'ja');
    });
  }
  function abApplyAbilitySearch(scroll) {
    ab.appliedAbility = {
      query: ab.query, sourceFilter: new Set(ab.sourceFilter),
      rarityFilter: new Set(ab.rarityFilter), tagFilter: new Set(ab.tagFilter),
      ownedOnly: ab.ownedOnly, terrainFilter: new Set(ab.terrainFilter),
      universalOnly: ab.universalOnly, targetSpecies: ab.targetSpecies,
      targetColor: ab.targetColor, targetName: ab.targetName,
      targetCategoryName: ab.targetCategoryName, targetSub: ab.targetSub,
      relatedFirst: ab.relatedFirst, relatedOnly: ab.relatedOnly
    };
    ab.limit = 60;
    renderAbilityView();
    if (scroll !== false) {
      var sec = document.getElementById('ab-section-2');
      if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
  function abPickTargetMonster(candidate) {
    ab.targetSpecies = candidate.species;
    ab.targetColor = candidate.color;
    ab.targetName = candidate.name;
    ab.targetCategoryName = candidate.category;
    ab.targetSub = candidate.sub;
    ab.targetPickerOpen = false;
    ab.targetQuery = '';
    // 種類名を選んだときは検索ボタンなしで即反映（他の下書きは未反映のまま）
    var prev = ab.appliedAbility;
    ab.appliedAbility = {
      query: prev ? prev.query : '',
      sourceFilter: prev ? prev.sourceFilter : new Set(),
      rarityFilter: prev ? prev.rarityFilter : new Set(),
      tagFilter: prev ? prev.tagFilter : new Set(),
      ownedOnly: prev ? prev.ownedOnly : false,
      terrainFilter: prev ? prev.terrainFilter : new Set(),
      universalOnly: prev ? prev.universalOnly : false,
      targetSpecies: candidate.species, targetColor: candidate.color,
      targetName: candidate.name, targetCategoryName: candidate.category,
      targetSub: candidate.sub,
      relatedFirst: ab.relatedFirst, relatedOnly: ab.relatedOnly
    };
    ab.limit = 60;
    renderAbilityView();
    var sec = document.getElementById('ab-section-2');
    if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function abClearTarget() {
    ab.targetSpecies = null; ab.targetColor = null; ab.targetName = '';
    ab.targetCategoryName = ''; ab.targetSub = '';
    ab.relatedOnly = true;
    if (ab.appliedAbility) {
      ab.appliedAbility = Object.assign({}, ab.appliedAbility, {
        targetSpecies: null, targetColor: null, targetName: '',
        targetCategoryName: '', targetSub: '', relatedOnly: true
      });
    }
    renderAbilityView();
  }
  function abToggleSelected(key, name) {
    if (ab.selected.has(key)) ab.selected.delete(key);
    else ab.selected.set(key, name);
    renderAbilityView();
  }
  function abAbilityDetail(name) {
    var entries = AB.abilityDbEntriesFor(name);
    var box = el('div', 'ab-detail');
    if (!entries.length) {
      box.appendChild(el('p', 'ab-detail-name', name));
      box.appendChild(el('p', 'ab-detail-dim', '能力DBに効果データがありません。'));
      return box;
    }
    var groups = new Map();
    entries.forEach(function (entry) {
      var key = entry.desc + '\u0000' + entry.tags.join('|');
      var g = groups.get(key);
      if (g) {
        if (entry.card && g.cards.indexOf(entry.card) < 0) g.cards.push(entry.card);
      } else {
        groups.set(key, { desc: entry.desc, tags: entry.tags,
          cards: entry.card ? [entry.card] : [], source: entry.source });
      }
    });
    Array.from(groups.values()).forEach(function (g, i) {
      var part = el('div', i > 0 ? 'ab-detail-part' : '');
      var head = el('p', 'ab-detail-name', name);
      if (g.cards.length) {
        head.appendChild(el('span', 'ab-detail-card',
          (g.source === 'ノラモン' ? 'ノラモン秘伝' : 'カード') + ': ' + g.cards.join('／')));
      }
      part.appendChild(head);
      if (g.desc) {
        part.appendChild(el('p', 'ab-detail-desc',
          g.desc.replace(/<br\s*\/?>/gi, '\n')));
      } else {
        part.appendChild(el('p', 'ab-detail-dim', '効果データがありません。'));
      }
      if (g.tags.length) {
        var tags = el('p', 'ab-detail-tags');
        g.tags.forEach(function (tag) { tags.appendChild(el('span', 'ab-tag', tag)); });
        part.appendChild(tags);
      }
      box.appendChild(part);
    });
    return box;
  }
  function abStepHead(num, title, desc, id) {
    var head = el('div', 'ab-step-head');
    if (id) head.id = id;
    head.appendChild(el('span', 'ab-step-num', String(num)));
    var body = el('div', 'ab-step-body');
    body.appendChild(el('h2', null, title));
    body.appendChild(el('p', null, desc));
    head.appendChild(body);
    return head;
  }
  function abFilterRow(label) {
    var row = el('div', 'ab-filter-row');
    row.appendChild(el('span', 'ab-filter-label', label));
    var chips = el('span', 'chips');
    row.appendChild(chips);
    row.chips = chips;
    return row;
  }
  function abSearchButton(label, unapplied, onClick, disabled) {
    var b = el('button', 'ab-search-btn', label);
    b.type = 'button';
    if (disabled) b.disabled = true;
    if (unapplied) b.appendChild(el('span', 'ab-unapplied', '未反映'));
    b.addEventListener('click', onClick);
    return b;
  }
  function abRenderSets(parent) {
    var sets = state.abilitySets || [];
    var section = el('section', 'ab-panel');
    var head = el('div', 'ab-panel-head');
    head.appendChild(el('p', 'ab-panel-title', 'セット'));
    if (ab.selected.size === 0 && !ab.setSaveOpen) {
      head.appendChild(el('span', 'ab-dim', '能力を選ぶと保存できます'));
    }
    var btns = el('span', 'ab-panel-btns');
    if (sets.length) {
      var editBtn = el('button', 'btn small' + (ab.setEditMode ? ' primary' : ''),
        ab.setEditMode ? '編集を終わる' : '編集');
      editBtn.type = 'button';
      editBtn.addEventListener('click', function () {
        ab.setEditMode = !ab.setEditMode;
        ab.renamingSetId = null; ab.confirmDeleteSetId = null;
        renderAbilityView();
      });
      btns.appendChild(editBtn);
    }
    var saveBtn = el('button', 'btn small', '今の選択を保存');
    saveBtn.type = 'button';
    saveBtn.disabled = ab.selected.size === 0;
    saveBtn.addEventListener('click', function () {
      ab.setSaveOpen = !ab.setSaveOpen; ab.setNameError = '';
      renderAbilityView();
    });
    btns.appendChild(saveBtn);
    head.appendChild(btns);
    section.appendChild(head);

    if (ab.setSaveOpen) {
      var form = el('form', 'ab-inline-form');
      var input = el('input', 'ab-text-input');
      input.id = 'ab-set-name';
      input.placeholder = 'セット名（例: 緑獣セット）';
      input.value = ab.setNameDraft;
      input.addEventListener('input', function () { ab.setNameDraft = input.value; });
      form.appendChild(input);
      var submit = el('button', 'btn small primary', '保存する（' + ab.selected.size + '件）');
      submit.type = 'submit';
      form.appendChild(submit);
      var cancel = el('button', 'btn small', 'キャンセル');
      cancel.type = 'button';
      cancel.addEventListener('click', function () {
        ab.setSaveOpen = false; renderAbilityView();
      });
      form.appendChild(cancel);
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var name = ab.setNameDraft.trim();
        if (!name) { ab.setNameError = 'セット名を入れてください（例: 緑獣セット）。'; renderAbilityView(); return; }
        if (ab.selected.size === 0) { ab.setNameError = '能力を1つ以上選んでから保存してください。'; renderAbilityView(); return; }
        state.abilitySets = sets.concat([{
          id: uid(), name: name, abilities: Array.from(ab.selected.values())
        }]);
        if (saveState()) {
          ab.setNotice = '「' + name + '」を保存しました。';
          ab.setSaveOpen = false; ab.setNameDraft = ''; ab.setNameError = '';
        }
        renderAbilityView();
      });
      section.appendChild(form);
      if (ab.setNameError) section.appendChild(el('p', 'ab-error', ab.setNameError));
    }

    if (sets.length && ab.setEditMode) {
      var list = el('ul', 'ab-set-edit-list');
      sets.forEach(function (set) {
        var li = el('li', 'ab-set-edit-item');
        if (ab.renamingSetId === set.id) {
          var form2 = el('form', 'ab-inline-form');
          var input2 = el('input', 'ab-text-input');
          input2.id = 'ab-rename';
          input2.value = ab.renameDraft;
          input2.addEventListener('input', function () { ab.renameDraft = input2.value; });
          form2.appendChild(input2);
          var ok = el('button', 'btn small primary', '保存'); ok.type = 'submit';
          form2.appendChild(ok);
          var ng = el('button', 'btn small', 'キャンセル'); ng.type = 'button';
          ng.addEventListener('click', function () {
            ab.renamingSetId = null; ab.renameError = ''; renderAbilityView();
          });
          form2.appendChild(ng);
          form2.addEventListener('submit', function (e) {
            e.preventDefault();
            var name = ab.renameDraft.trim();
            if (!name) { ab.renameError = 'セット名を入れてください。'; renderAbilityView(); return; }
            set.name = name;
            if (saveState()) {
              ab.setNotice = '名前を「' + name + '」に変更しました。';
              ab.renamingSetId = null; ab.renameError = '';
            }
            renderAbilityView();
          });
          li.appendChild(form2);
          if (ab.renameError) li.appendChild(el('p', 'ab-error', ab.renameError));
        } else if (ab.confirmDeleteSetId === set.id) {
          var row = el('div', 'ab-inline-form');
          row.appendChild(el('span', 'ab-set-name', '「' + set.name + '」を削除しますか？'));
          var del = el('button', 'btn small danger', '削除する'); del.type = 'button';
          del.addEventListener('click', function () {
            state.abilitySets = sets.filter(function (s) { return s.id !== set.id; });
            if (saveState()) {
              ab.setNotice = 'セットを削除しました。';
              ab.confirmDeleteSetId = null;
            }
            renderAbilityView();
          });
          row.appendChild(del);
          var cancel2 = el('button', 'btn small', 'キャンセル'); cancel2.type = 'button';
          cancel2.addEventListener('click', function () {
            ab.confirmDeleteSetId = null; renderAbilityView();
          });
          row.appendChild(cancel2);
          li.appendChild(row);
        } else {
          var row2 = el('div', 'ab-inline-form');
          var nameEl = el('span', 'ab-set-name', set.name);
          nameEl.appendChild(el('span', 'ab-dim', ' ' + set.abilities.length + '件'));
          row2.appendChild(nameEl);
          var rename = el('button', 'btn small', '名前変更'); rename.type = 'button';
          rename.addEventListener('click', function () {
            ab.renamingSetId = set.id; ab.renameDraft = set.name;
            ab.renameError = ''; ab.confirmDeleteSetId = null;
            renderAbilityView();
          });
          row2.appendChild(rename);
          var overwrite = el('button', 'btn small', '今の選択で上書き');
          overwrite.type = 'button';
          overwrite.disabled = ab.selected.size === 0;
          overwrite.addEventListener('click', function () {
            set.abilities = Array.from(ab.selected.values());
            if (saveState()) ab.setNotice = '今の選択で上書き保存しました。';
            renderAbilityView();
          });
          row2.appendChild(overwrite);
          var delBtn = el('button', 'btn small danger', '削除'); delBtn.type = 'button';
          delBtn.addEventListener('click', function () {
            ab.confirmDeleteSetId = set.id; ab.renamingSetId = null;
            renderAbilityView();
          });
          row2.appendChild(delBtn);
          li.appendChild(row2);
        }
        list.appendChild(li);
      });
      section.appendChild(list);
    } else if (sets.length) {
      var chips = el('div', 'chips ab-set-chips');
      sets.forEach(function (set) {
        var active = ab.selected.size === set.abilities.length &&
          set.abilities.every(function (name) {
            return ab.selected.has(AB.normalizeAbilityKey(name));
          });
        var b = el('button', 'chip' + (active ? ' selected' : ''), set.name);
        b.type = 'button';
        b.appendChild(el('span', 'ab-chip-count', set.abilities.length + '件'));
        b.addEventListener('click', function () {
          var next = new Map();
          set.abilities.forEach(function (name) {
            next.set(AB.normalizeAbilityKey(name), name);
          });
          ab.selected = next;
          abAllRows().forEach(function (row) {
            if (row.child && next.has(row.child.key)) ab.openPairs.add(row.group.key);
          });
          ab.setNotice = '「' + set.name + '」の能力 ' + next.size +
            ' 件を選択しました。③「秘伝モンスターを探す」で検索すると合致するロード記録が出ます。';
          renderAbilityView();
        });
        chips.appendChild(b);
      });
      section.appendChild(chips);
    }
    if (ab.setNotice) section.appendChild(el('p', 'ab-dim ab-notice', ab.setNotice));
    parent.appendChild(section);
  }
  function abRenderTarget(parent, relatedCount) {
    var hasTarget = ab.targetSpecies !== null || !!ab.targetColor;
    var targetCategory = ab.targetCategoryName ||
      (ab.targetSpecies !== null ? AB.monsterCategoryOf(ab.targetSpecies) : '');
    var targetColorLabel = ab.targetColor ? AB.colorOf(ab.targetColor).label : '';
    var targetSpeciesName = ab.targetSpecies !== null ? (AB.SPECIES[ab.targetSpecies] || '') : '';
    var summary = [ab.targetName, targetColorLabel, targetCategory,
      targetSpeciesName, ab.targetSub ? '副血統' + ab.targetSub : '']
      .filter(Boolean).join('・');
    var section = el('section', 'ab-panel');
    var head = el('div', 'ab-panel-head');
    head.appendChild(el('p', 'ab-panel-title', 'モンスターに合う能力'));
    if (hasTarget) head.appendChild(el('span', 'ab-target-chip', summary));
    else head.appendChild(el('span', 'ab-dim', '色・モン類・種族に合う能力を先に出します'));
    var btns = el('span', 'ab-panel-btns');
    if (hasTarget) {
      var clear = el('button', 'btn small', 'クリア'); clear.type = 'button';
      clear.addEventListener('click', abClearTarget);
      btns.appendChild(clear);
    }
    var pick = el('button', 'btn small' + (ab.targetPickerOpen ? ' primary' : ''),
      hasTarget ? '変更' : 'モンスターを選ぶ');
    pick.type = 'button';
    pick.addEventListener('click', function () {
      ab.targetPickerOpen = !ab.targetPickerOpen; renderAbilityView();
    });
    btns.appendChild(pick);
    head.appendChild(btns);
    section.appendChild(head);

    if (hasTarget) {
      var toggles = el('div', 'chips ab-related-toggles');
      toggles.appendChild(chip('関連を先に表示', ab.relatedFirst, function () {
        ab.relatedFirst = !ab.relatedFirst; renderAbilityView();
      }));
      toggles.appendChild(chip('関連だけ表示', ab.relatedOnly, function () {
        ab.relatedOnly = !ab.relatedOnly; renderAbilityView();
      }));
      var ap = ab.appliedAbility;
      var reflected = ap && ab.targetSpecies === ap.targetSpecies &&
        ab.targetColor === ap.targetColor &&
        ab.relatedFirst === ap.relatedFirst && ab.relatedOnly === ap.relatedOnly;
      toggles.appendChild(el('span', 'ab-dim', reflected
        ? '関連 ' + relatedCount + ' 件' +
          (ab.relatedOnly ? 'だけ表示中' : ab.relatedFirst ? 'を先に表示中' : '')
        : '「能力を検索」を押すと反映されます'));
      section.appendChild(toggles);
    }

    if (ab.targetPickerOpen) {
      var picker = el('div', 'ab-target-picker');
      var searchWrap = el('div', 'ab-search-wrap');
      var input = el('input', 'ab-text-input ab-search-input');
      input.id = 'ab-target-query';
      input.placeholder = 'モンスターの種類名で探す（例: ハムクロース）';
      input.value = ab.targetQuery;
      searchWrap.appendChild(input);
      var candidatesBox = el('div', 'ab-target-candidates');
      function drawCandidates() {
        candidatesBox.innerHTML = '';
        if (!ab.targetQuery.trim()) {
          candidatesBox.appendChild(el('p', 'ab-dim',
            '種類名を入れると候補が出ます（全' + AB.MONSTER_TYPES.length +
            '種。例: ハムクロース＝緑・獣族・ハム）'));
          return;
        }
        var matches = abTargetMatches();
        var shown = matches.slice(0, 24);
        if (!shown.length) {
          candidatesBox.appendChild(el('p', 'ab-dim',
            'その名前のモンスターが見つかりません（全' + AB.MONSTER_TYPES.length +
            '種）。下の種族・色からも選べます。'));
          return;
        }
        candidatesBox.appendChild(el('p', 'ab-dim', matches.length + ' 件' +
          (matches.length > shown.length ? '（先頭 ' + shown.length + ' 件を表示）' : '')));
        var chips = el('div', 'chips');
        shown.forEach(function (candidate) {
          var b = el('button', 'chip', candidate.name);
          b.type = 'button';
          b.appendChild(el('span', 'ab-chip-count',
            AB.colorOf(candidate.color).label + '・' + candidate.category + '・' +
            AB.SPECIES[candidate.species] + '・副血統' + candidate.sub));
          b.addEventListener('click', function () { abPickTargetMonster(candidate); });
          chips.appendChild(b);
        });
        candidatesBox.appendChild(chips);
      }
      input.addEventListener('input', function () {
        ab.targetQuery = input.value; drawCandidates();
      });
      picker.appendChild(searchWrap);
      picker.appendChild(candidatesBox);
      drawCandidates();

      var colorRow = abFilterRow('オーラ色');
      AB.COLORS.forEach(function (color) {
        colorRow.chips.appendChild(chip(color.label, ab.targetColor === color.value,
          function () {
            ab.targetColor = ab.targetColor === color.value ? null : color.value;
            ab.targetName = ''; ab.targetCategoryName = ''; ab.targetSub = '';
            renderAbilityView();
          }, { dot: color.hex }));
      });
      picker.appendChild(colorRow);

      picker.appendChild(el('p', 'ab-dim', '種族（アイコンで選択、モン類は自動で付きます）'));
      var grid = el('div', 'species-filter-grid');
      DATA.SPECIES_ORDER.forEach(function (speciesName) {
        var i = AB.SPECIES.indexOf(speciesName);
        var b = el('button', 'species-chip' + (ab.targetSpecies === i ? ' selected' : ''));
        b.type = 'button';
        var icon = speciesIcon(speciesName);
        if (icon) b.appendChild(icon);
        b.appendChild(el('span', null, speciesName));
        b.addEventListener('click', function () {
          ab.targetSpecies = ab.targetSpecies === i ? null : i;
          ab.targetName = ''; ab.targetCategoryName = ''; ab.targetSub = '';
          renderAbilityView();
        });
        grid.appendChild(b);
      });
      picker.appendChild(grid);
      section.appendChild(picker);
    }
    parent.appendChild(section);
  }
  function abRenderFilters(parent) {
    var filterCount = ab.sourceFilter.size + ab.rarityFilter.size +
      ab.tagFilter.size + ab.terrainFilter.size +
      (ab.ownedOnly ? 1 : 0) + (ab.universalOnly ? 1 : 0);
    var section = el('section', 'ab-panel');
    var head = el('div', 'ab-panel-head');
    var title = el('p', 'ab-panel-title', '絞り込み');
    if (filterCount > 0) title.appendChild(el('span', 'ab-chip-count', ' ' + filterCount));
    head.appendChild(title);
    var reset = el('button', 'btn small', 'リセット');
    reset.type = 'button';
    reset.disabled = filterCount === 0 && !ab.query;
    reset.addEventListener('click', function () {
      ab.query = ''; ab.sourceFilter = new Set(); ab.rarityFilter = new Set();
      ab.tagFilter = new Set(); ab.ownedOnly = false;
      ab.terrainFilter = new Set(); ab.universalOnly = false;
      renderAbilityView();
    });
    head.appendChild(reset);
    section.appendChild(head);

    var sourceRow = abFilterRow('入手元');
    [['イベント', 'イベ'], ['閃き', '閃き'], ['EXトレ', 'EX'],
     ['伝授', '伝授'], ['ノラモン', 'ノラモン']].forEach(function (pair) {
      sourceRow.chips.appendChild(chip(pair[1], ab.sourceFilter.has(pair[0]), function () {
        ab.sourceFilter = abToggleSet(ab.sourceFilter, pair[0]); renderAbilityView();
      }));
    });
    section.appendChild(sourceRow);

    var rarityRow = abFilterRow('レアリティ');
    rarityRow.chips.appendChild(chip('全て', ab.rarityFilter.size === 0, function () {
      ab.rarityFilter = new Set(); renderAbilityView();
    }));
    ['MR', 'SSR', 'SR', 'その他'].forEach(function (rarity) {
      rarityRow.chips.appendChild(chip(rarity, ab.rarityFilter.has(rarity), function () {
        ab.rarityFilter = abToggleSet(ab.rarityFilter, rarity); renderAbilityView();
      }));
    });
    section.appendChild(rarityRow);

    var terrainCount = AB.ABILITY_TERRAINS.filter(function (t) {
      return ab.terrainFilter.has(t.key);
    }).length;
    var weatherCount = AB.ABILITY_WEATHERS.filter(function (t) {
      return ab.terrainFilter.has(t.key);
    }).length;
    var foldRow = el('div', 'chips ab-fold-row');
    foldRow.appendChild(chip('地形' + (terrainCount ? ' ' + terrainCount : '') +
      (ab.showTerrain ? ' ⌃' : ' ⌄'), terrainCount > 0, function () {
        ab.showTerrain = !ab.showTerrain; renderAbilityView();
      }));
    foldRow.appendChild(chip('天候' + (weatherCount ? ' ' + weatherCount : '') +
      (ab.showWeather ? ' ⌃' : ' ⌄'), weatherCount > 0, function () {
        ab.showWeather = !ab.showWeather; renderAbilityView();
      }));
    section.appendChild(foldRow);
    if (ab.showTerrain) {
      var terrainRow = abFilterRow('地形');
      AB.ABILITY_TERRAINS.forEach(function (terrain) {
        terrainRow.chips.appendChild(chip(terrain.label + ' ' + terrain.count,
          ab.terrainFilter.has(terrain.key), function () {
            ab.terrainFilter = abToggleSet(ab.terrainFilter, terrain.key);
            renderAbilityView();
          }));
      });
      section.appendChild(terrainRow);
    }
    if (ab.showWeather) {
      var weatherRow = abFilterRow('天候');
      AB.ABILITY_WEATHERS.forEach(function (weather) {
        weatherRow.chips.appendChild(chip(weather.label + ' ' + weather.count,
          ab.terrainFilter.has(weather.key), function () {
            ab.terrainFilter = abToggleSet(ab.terrainFilter, weather.key);
            renderAbilityView();
          }));
      });
      section.appendChild(weatherRow);
    }

    var miscRow = el('div', 'chips ab-fold-row');
    miscRow.appendChild(chip('汎用能力 ' + AB.ABILITY_UNIVERSAL_COUNT,
      ab.universalOnly, function () {
        ab.universalOnly = !ab.universalOnly; renderAbilityView();
      }));
    miscRow.appendChild(chip('手持ちにある能力だけ', ab.ownedOnly, function () {
      ab.ownedOnly = !ab.ownedOnly; renderAbilityView();
    }));
    miscRow.appendChild(chip('タグ' + (ab.tagFilter.size ? ' ' + ab.tagFilter.size : '') +
      (ab.showTags ? ' ⌃' : ' ⌄'), ab.tagFilter.size > 0, function () {
        ab.showTags = !ab.showTags; renderAbilityView();
      }));
    section.appendChild(miscRow);
    if (ab.showTags) {
      var tagChips = el('div', 'chips');
      AB.ABILITY_TAGS.forEach(function (tag) {
        tagChips.appendChild(chip(tag.name + ' ' + tag.count,
          ab.tagFilter.has(tag.name), function () {
            ab.tagFilter = abToggleSet(ab.tagFilter, tag.name); renderAbilityView();
          }));
      });
      section.appendChild(tagChips);
    }
    parent.appendChild(section);
  }
  function abAbilityRow(group, child, ownedCounts, reasonsByKey) {
    var wrap = el('div', 'ab-ability-row-wrap');
    var row = el('div', 'ab-ability-row');
    var isSelected = ab.selected.has(group.key);
    var owned = ownedCounts.get(group.key) || 0;
    var childOpen = !!child && ab.openPairs.has(group.key);
    var reasons = Array.from(new Set([].concat(
      reasonsByKey.get(group.key) || [],
      child && !childOpen ? (reasonsByKey.get(child.key) || []) : [])));
    function sourceLabel(s) {
      return s === 'イベント' ? 'イベ' : s === 'EXトレ' ? 'EX' : s;
    }
    var detail = [
      reasons.length ? '【' + reasons.join('・') + '】' : ''
    ].concat(Array.from(new Set([
      group.cards.slice(0, 3).join('／') + (group.cards.length > 3 ? ' ほか' : '')
    ].concat(group.sources.map(sourceLabel), group.rarities, group.tags)
      .filter(Boolean)))).filter(Boolean).join('・');

    var main = el('button', 'ab-ability-main');
    main.type = 'button';
    main.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    main.appendChild(el('span', 'ab-check' + (isSelected ? ' on' : ''), '✓'));
    var text = el('span', 'ab-ability-text');
    text.appendChild(el('span', 'ab-ability-name', group.name));
    if (detail) text.appendChild(el('span', 'ab-ability-detail', detail));
    main.appendChild(text);
    if (owned > 0) main.appendChild(el('span', 'ab-owned-badge', owned + '件'));
    main.addEventListener('click', function () { abToggleSelected(group.key, group.name); });
    row.appendChild(main);

    if (child) {
      var childSelected = ab.selected.has(child.key);
      var childOwned = ownedCounts.get(child.key) || 0;
      var roman = AB.abilityRomanLevel(child.name);
      var childLabel = roman && roman.level === 3 ? 'Ⅲ' : 'Ⅰ';
      var childBtn = el('button', 'ab-child-btn' + (childSelected ? ' on' : ''),
        childLabel + (!childOpen && childOwned > 0 ? ' ' + childOwned + '件' : '') +
        (childOpen ? ' ⌃' : ' ⌄'));
      childBtn.type = 'button';
      childBtn.addEventListener('click', function () {
        if (ab.openPairs.has(group.key)) ab.openPairs.delete(group.key);
        else ab.openPairs.add(group.key);
        renderAbilityView();
      });
      row.appendChild(childBtn);
    }
    var expanded = ab.expandedKey === group.key;
    var effectBtn = el('button', 'ab-effect-btn', '効果');
    effectBtn.type = 'button';
    effectBtn.addEventListener('click', function () {
      ab.expandedKey = expanded ? null : group.key;
      renderAbilityView();
    });
    row.appendChild(effectBtn);
    wrap.appendChild(row);
    if (expanded) wrap.appendChild(abAbilityDetail(group.name));
    if (child && childOpen) {
      var childWrap = el('div', 'ab-child-wrap');
      childWrap.appendChild(abAbilityRow(child, null, ownedCounts, reasonsByKey));
      wrap.appendChild(childWrap);
    }
    return wrap;
  }
  function abJumpToLord(record) {
    ab.scrollY = window.scrollY;
    ui.lordPending = defaultLordFilter();
    ui.lordApplied = defaultLordFilter();
    ui.lordPanelOpen = false;
    var panel = document.getElementById('filter-panel-lords');
    if (panel) panel.hidden = true;
    var search = document.getElementById('search-lords');
    if (search) search.value = '';
    ui.lordOpenIds[record.id] = true;
    ui.lordViewIds[record.id] = 'secrets';
    switchTab('lords');
    renderLords();
    refreshFilterChrome();
    var card = document.querySelector('[data-lord-id="' + record.id + '"]');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function abRecordCard(entry) {
    var record = entry.record;
    var ap = ab.appliedMonster;
    var color = AB.COLORS.filter(function (c) { return c.label === record.color; })[0];
    var lordColor = AB.lordHidenColorOf(record.lordName || '');
    var heading = record.name || record.species || '（名前なし）';
    var view = ab.recordAbilityViews.get(record.id) || 'all';
    var card = el('article', 'card ab-record-card');
    if (color) card.style.setProperty('--aura', color.hex);

    var head = el('div', 'ab-record-head');
    var photoBtn = el('button', 'ab-photo-btn');
    photoBtn.type = 'button';
    photoBtn.setAttribute('aria-label', heading + ' の秘伝を見る（ロード秘伝タブで開く）');
    photoBtn.appendChild(photoEl(record));
    photoBtn.appendChild(el('span', 'ab-photo-label', '秘伝へ ›'));
    photoBtn.addEventListener('click', function () { abJumpToLord(record); });
    head.appendChild(photoBtn);
    var main = el('div', 'card-main');
    main.appendChild(nameLine(record));
    var meta = el('div', 'card-meta');
    if (record.name && record.species) meta.appendChild(el('span', 'meta-species', record.species));
    if (record.color) {
      var aura = auraChip(record.color);
      if (aura) { aura.textContent = record.color + 'オーラ'; meta.appendChild(aura); }
    }
    if (record.lordName) {
      var lordChip = el('span', 'aura-chip',
        record.lordName + (record.stars != null ? ' ★' + record.stars : ''));
      if (lordColor) {
        lordChip.style.background = lordColor.hex;
        lordChip.style.color = lordColor.onHex;
      }
      meta.appendChild(lordChip);
    }
    main.appendChild(meta);
    head.appendChild(main);
    card.appendChild(head);

    var toggle = el('div', 'lord-view-toggle ab-record-toggle');
    [['all', '全能力 ' + entry.all.length + '件'],
     ['missing', '未習得 ' + entry.missing.length + '個'],
     ['other', '他習得 ' + entry.other.length + '個']].forEach(function (pair) {
      var b = el('button', view === pair[0] ? 'active' : '', pair[1]);
      b.type = 'button';
      b.addEventListener('click', function () {
        ab.recordAbilityViews.set(record.id, pair[0]);
        ab.recordAbilityDetail = null;
        renderAbilityView();
      });
      toggle.appendChild(b);
    });
    card.appendChild(toggle);

    var body = el('div', 'ab-record-body');
    function abilityButton(ability, opts) {
      opts = opts || {};
      var style = AB.abilityCardStyle(ability.name);
      var b = el('button', 'ability-card ab-record-ability',
        (opts.check ? '✓ ' : opts.plus ? '＋ ' : '') + ability.name +
        (opts.added ? '（追加済み）' : ''));
      b.type = 'button';
      b.style.background = style.background;
      b.style.borderColor = style.border;
      b.style.color = style.text;
      if (opts.disabled) b.disabled = true;
      b.addEventListener('click', opts.onClick);
      return b;
    }
    if (view === 'all') {
      body.appendChild(el('p', 'ab-dim',
        '全能力（持っている能力すべて。✓は選んだ能力。押すと効果が出ます）'));
      if (!entry.all.length) {
        body.appendChild(el('p', 'ab-dim', '保持能力は登録されていません。'));
      } else {
        var grid = el('div', 'ability-grid');
        entry.all.forEach(function (ability) {
          var detailKey = record.id + ':' + ability.key;
          var item = el('div', 'ab-record-ability-item');
          item.appendChild(abilityButton(ability, {
            check: ap.selected.has(ability.key),
            onClick: function () {
              ab.recordAbilityDetail =
                ab.recordAbilityDetail === detailKey ? null : detailKey;
              renderAbilityView();
            }
          }));
          if (ab.recordAbilityDetail === detailKey) {
            item.appendChild(abAbilityDetail(ability.name));
          }
          grid.appendChild(item);
        });
        body.appendChild(grid);
      }
    } else if (view === 'missing') {
      body.appendChild(el('p', 'ab-dim', '未習得の能力（選んだ能力のうち持っていないもの）'));
      if (!entry.missing.length) {
        body.appendChild(el('p', 'ab-dim', '選んだ能力は全部持っています。'));
      } else {
        var grid2 = el('div', 'ability-grid');
        entry.missing.forEach(function (name) {
          var detailKey = record.id + ':missing:' + AB.normalizeAbilityKey(name);
          var item = el('div', 'ab-record-ability-item');
          item.appendChild(abilityButton({ name: name }, {
            onClick: function () {
              ab.recordAbilityDetail =
                ab.recordAbilityDetail === detailKey ? null : detailKey;
              renderAbilityView();
            }
          }));
          if (ab.recordAbilityDetail === detailKey) {
            item.appendChild(abAbilityDetail(name));
          }
          grid2.appendChild(item);
        });
        body.appendChild(grid2);
      }
    } else {
      body.appendChild(el('p', 'ab-dim',
        '他習得の能力（選択していない保持能力。押すと選択に追加されます）'));
      if (!entry.other.length) {
        body.appendChild(el('p', 'ab-dim', '選択していない保持能力はありません。'));
      } else {
        var grid3 = el('div', 'ability-grid');
        entry.other.forEach(function (ability) {
          var added = ab.selected.has(ability.key);
          grid3.appendChild(abilityButton(ability, {
            check: added, plus: !added, added: added, disabled: added,
            onClick: function () {
              ab.selected.set(ability.key, ability.name);
              renderAbilityView();
            }
          }));
        });
        body.appendChild(grid3);
        if (entry.other.some(function (a) { return ab.selected.has(a.key); })) {
          body.appendChild(el('p', 'ab-dim ab-notice',
            '追加した能力は上の選択チップに入ります。「秘伝モンスターを検索」で結果に反映されます。'));
        }
      }
    }
    card.appendChild(body);
    return card;
  }
  function renderAbilityView() {
    var root = document.getElementById('view-ability');
    if (!root) return;
    if (!AB) {
      if (root.hidden) return; // 開くまでは読み込まない
      root.innerHTML = '';
      root.appendChild(el('p', 'ab-empty', abDataLoading
        ? '能力データを読み込んでいます…'
        : '能力データを読み込めませんでした。開き直してみてください。'));
      ensureAbilityData();
      return;
    }
    var activeId = document.activeElement && document.activeElement.id;
    var ownedCounts = abOwnedCounts();
    var allRows = abAllRows();
    var result = abVisibleRows(allRows, ownedCounts);
    // 親だけでは条件を満たさない行は中身を開いて出す
    result.visible.forEach(function (row) {
      if (row.autoOpen) ab.openPairs.add(row.group.key);
    });
    var unappliedAbility = abHasUnappliedAbility();
    var unappliedMonster = abHasUnappliedMonster();

    root.innerHTML = '';
    var main = el('div', 'ab-main');
    main.appendChild(abStepHead(1, '能力を絞り込む',
      'キーワード・モンスター・タグなどで、探す能力を絞ります'));

    var form = el('form', 'ab-search-wrap');
    var queryInput = el('input', 'ab-text-input ab-search-input');
    queryInput.id = 'ab-query';
    queryInput.placeholder = '能力名・カード名・効果文（AND検索）';
    queryInput.value = ab.query;
    queryInput.setAttribute('enterkeyhint', 'search');
    queryInput.addEventListener('input', function () {
      ab.query = queryInput.value;
      var badge = document.getElementById('ab-ability-unapplied');
      if (badge) badge.hidden = !abHasUnappliedAbility();
    });
    form.appendChild(queryInput);
    if (ab.query) {
      var clearQ = el('button', 'ab-clear-btn', '×');
      clearQ.type = 'button';
      clearQ.setAttribute('aria-label', '検索をクリア');
      clearQ.addEventListener('click', function () {
        ab.query = ''; renderAbilityView();
      });
      form.appendChild(clearQ);
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault(); abApplyAbilitySearch();
    });
    main.appendChild(form);

    abRenderSets(main);
    abRenderTarget(main, result.relatedCount);
    abRenderFilters(main);

    var abilitySearchBtn = abSearchButton('能力を検索', unappliedAbility, function () {
      abApplyAbilitySearch();
    });
    var badge = abilitySearchBtn.querySelector('.ab-unapplied');
    if (badge) badge.id = 'ab-ability-unapplied';
    else {
      var hiddenBadge = el('span', 'ab-unapplied', '未反映');
      hiddenBadge.id = 'ab-ability-unapplied';
      hiddenBadge.hidden = true;
      abilitySearchBtn.appendChild(hiddenBadge);
    }
    main.appendChild(abilitySearchBtn);

    main.appendChild(abStepHead(2, '能力を選ぶ',
      '絞り込みで出た能力から、持たせたい能力を選びます', 'ab-section-2'));
    var countLine = el('p', 'ab-count-line');
    if (!ab.appliedAbility) {
      countLine.appendChild(el('span', 'ab-count-strong',
        '①で「能力を検索」を押すと一覧が出ます'));
    } else {
      countLine.appendChild(el('span', null, result.visible.length + ' 件'));
    }
    if (ab.selected.size > 0) {
      countLine.appendChild(el('span', 'ab-count-strong',
        '選択 ' + ab.selected.size + ' 件'));
    }
    if (unappliedAbility) {
      countLine.appendChild(el('span', 'ab-count-warn',
        '絞り込み条件に未反映の変更があります。①の「能力を検索」で反映されます'));
    }
    main.appendChild(countLine);

    var listSection = el('section', 'ab-list-section');
    if (!ab.appliedAbility) {
      var empty = el('p', 'ab-empty');
      empty.appendChild(document.createTextNode(
        'まだ能力を検索していません。①で条件を選んで「能力を検索」を押すと能力一覧が出ます。'));
      empty.appendChild(el('br'));
      empty.appendChild(document.createTextNode(
        '条件なしで押すと全件出ます。モンスター名を選ぶとすぐ出ます。'));
      listSection.appendChild(empty);
    } else if (!result.visible.length) {
      listSection.appendChild(el('p', 'ab-empty', '条件に合う能力がありません。'));
    } else {
      var ul = el('ul', 'ab-ability-list');
      result.visible.slice(0, ab.limit).forEach(function (row) {
        var highlighted = ab.selected.has(row.group.key) ||
          (row.child && ab.selected.has(row.child.key));
        var li = el('li', 'ab-ability-item' + (highlighted ? ' highlighted' : ''));
        li.appendChild(abAbilityRow(row.group, row.child, ownedCounts, result.reasonsByKey));
        ul.appendChild(li);
      });
      listSection.appendChild(ul);
      if (result.visible.length > ab.limit) {
        var more = el('button', 'btn ab-more-btn',
          'さらに表示（残り ' + (result.visible.length - ab.limit) + ' 件）');
        more.type = 'button';
        more.addEventListener('click', function () {
          ab.limit += 60; renderAbilityView();
        });
        listSection.appendChild(more);
      }
    }
    main.appendChild(listSection);

    main.appendChild(abStepHead(3, '秘伝モンスターを探す',
      '選んだ能力を持つロード記録を、未習得・他習得の数で比べます', 'ab-section-3'));
    var monsterSection = el('section', 'ab-monster-section');
    monsterSection.appendChild(el('p', 'ab-dim ab-selected-label',
      '選んだ能力' + (ab.selected.size ? '（' + ab.selected.size + '件）' : '')));
    if (ab.selected.size === 0) {
      monsterSection.appendChild(el('p', 'ab-dim',
        'まだ能力を選んでいません。②能力一覧で能力を選んでください。'));
    } else {
      var selectedChips = el('div', 'chips');
      ab.selected.forEach(function (name, key) {
        var b = el('button', 'chip selected', name + ' ×');
        b.type = 'button';
        b.addEventListener('click', function () { abToggleSelected(key, name); });
        selectedChips.appendChild(b);
      });
      var clearSel = el('button', 'btn small', 'クリア');
      clearSel.type = 'button';
      clearSel.addEventListener('click', function () {
        ab.selected = new Map(); renderAbilityView();
      });
      selectedChips.appendChild(clearSel);
      monsterSection.appendChild(selectedChips);
    }

    var lordColorRow = abFilterRow('ロード秘伝の色');
    lordColorRow.chips.appendChild(chip('全色', ab.lordColorFilter.size === 0, function () {
      ab.lordColorFilter = new Set(); renderAbilityView();
    }));
    AB.LORD_HIDEN_COLORS.forEach(function (color) {
      lordColorRow.chips.appendChild(chip(
        color.label + '（' + color.shortName + '）',
        ab.lordColorFilter.has(color.value), function () {
          ab.lordColorFilter = abToggleSet(ab.lordColorFilter, color.value);
          renderAbilityView();
        }, { dot: color.hex }));
    });
    monsterSection.appendChild(lordColorRow);

    monsterSection.appendChild(abSearchButton('秘伝モンスターを検索',
      unappliedMonster, function () {
        ab.appliedMonster = {
          selected: new Map(ab.selected),
          lordColorFilter: new Set(ab.lordColorFilter)
        };
        ab.recordAbilityViews = new Map();
        ab.recordAbilityDetail = null;
        renderAbilityView();
        var sec = document.getElementById('ab-section-3');
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, ab.selected.size === 0));

    if (ab.selected.size === 0) {
      monsterSection.appendChild(el('p', 'ab-empty',
        '能力を選ぶと、その能力を持つ秘伝モンスター（ロード記録）を探せます。'));
    } else if (!ab.appliedMonster || ab.appliedMonster.selected.size === 0) {
      monsterSection.appendChild(el('p', 'ab-empty',
        '「秘伝モンスターを検索」を押すと、合致するロード記録（未習得・他習得）が出ます。'));
    } else {
      var appliedColors = AB.LORD_HIDEN_COLORS.filter(function (c) {
        return ab.appliedMonster.lordColorFilter.has(c.value);
      });
      monsterSection.appendChild(el('p', 'ab-dim ab-result-note',
        '合致が多い順（検索時点の選択 ' + ab.appliedMonster.selected.size + ' 件中' +
        (appliedColors.length
          ? '・ロード秘伝 ' + appliedColors.map(function (c) {
              return c.label + '（' + c.shortName + '）';
            }).join('／') + 'のみ'
          : '') + '）' +
        (unappliedMonster ? '・条件を変えたら「秘伝モンスターを検索」で反映されます' : '')));
      var matching = abMatchingRecords();
      if (!matching.length) {
        monsterSection.appendChild(el('p', 'ab-empty',
          ab.appliedMonster.lordColorFilter.size
            ? '選んだロード秘伝の色で、選択した能力を1つでも持つロード記録はありません。'
            : '選択した能力を1つでも持つロード記録はありません。'));
      } else {
        var records = el('div', 'card-list ab-record-list');
        matching.forEach(function (entry) { records.appendChild(abRecordCard(entry)); });
        monsterSection.appendChild(records);
      }
    }
    main.appendChild(monsterSection);
    root.appendChild(main);

    if (ab.selected.size > 0 && !ab.monsterVisible) {
      var fab = el('button', 'fab ab-jump-fab',
        '秘伝モンスターを探す（' + ab.selected.size + '件）↓');
      fab.type = 'button';
      fab.addEventListener('click', function () {
        var sec = document.getElementById('ab-section-3');
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      root.appendChild(fab);
    }
    var section3 = document.getElementById('ab-section-3');
    if (section3 && 'IntersectionObserver' in window) {
      if (ab.observer) ab.observer.disconnect();
      ab.observer = new IntersectionObserver(function (entries) {
        var visible = entries[0] && entries[0].isIntersecting;
        if (visible !== ab.monsterVisible) {
          ab.monsterVisible = visible;
          var fabEl = root.querySelector('.ab-jump-fab');
          if (fabEl) fabEl.hidden = visible || ab.selected.size === 0;
        }
      }, { threshold: 0.05 });
      ab.observer.observe(section3);
    }
    if (activeId) {
      var restored = document.getElementById(activeId);
      if (restored && (activeId === 'ab-set-name' || activeId === 'ab-rename')) {
        restored.focus();
      }
    }
  }

  // ---------- 初期化 ----------
  var tabScrollY = { individuals: 0, lords: 0, ability: 0 };
  function switchTab(tab) {
    if (ui.tab && ui.tab !== tab) tabScrollY[ui.tab] = window.scrollY;
    ui.tab = tab;
    document.getElementById('tab-individuals').classList.toggle('active', tab === 'individuals');
    document.getElementById('tab-lords').classList.toggle('active', tab === 'lords');
    document.getElementById('tab-ability').classList.toggle('active', tab === 'ability');
    document.getElementById('view-individuals').hidden = tab !== 'individuals';
    document.getElementById('view-lords').hidden = tab !== 'lords';
    document.getElementById('view-ability').hidden = tab !== 'ability';
    document.getElementById('search-row-individuals').hidden = tab !== 'individuals';
    document.getElementById('search-row-lords').hidden = tab !== 'lords';
    document.getElementById('btn-ocr-individual').hidden = tab !== 'individuals';
    document.getElementById('btn-ocr-lord').hidden = tab !== 'lords';
    document.getElementById('btn-add-individual').hidden = tab !== 'individuals';
    document.getElementById('btn-add-lord').hidden = tab !== 'lords';
    // 能力検索は選択・結果を残したまま戻れるよう、スクロール位置も戻す
    if (tab === 'ability') {
      renderAbilityView();
      window.scrollTo(0, ab.scrollY || tabScrollY.ability || 0);
    } else if (tabScrollY[tab]) {
      window.scrollTo(0, tabScrollY[tab]);
    }
  }
  function renderViewMode() {
    document.querySelectorAll('.view-mode-segmented button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-mode') === state.settings.viewMode);
    });
  }
  function init() {
    loadState();
    loadSortSettings();
    renderSortControls();
    renderViewMode();
    renderIndividuals();
    renderLords();
    renderAbilityView();
    refreshSecretNameDatalist();
    updateStorageInfo();
    refreshFilterChrome();

    document.getElementById('tab-individuals').addEventListener('click', function () { switchTab('individuals'); });
    document.getElementById('tab-lords').addEventListener('click', function () { switchTab('lords'); });
    document.getElementById('tab-ability').addEventListener('click', function () { switchTab('ability'); });
    document.querySelectorAll('.view-mode-segmented button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.settings.viewMode = b.getAttribute('data-mode');
        saveState();
        renderViewMode();
        renderIndividuals();
        renderLords();
      });
    });
    ['individuals', 'lords'].forEach(function (tab) {
      var btn = document.getElementById('sort-btn-' + tab);
      var menu = document.getElementById('sort-menu-' + tab);
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var willOpen = menu.hidden;
        closeSortMenus();
        menu.hidden = !willOpen;
      });
      menu.addEventListener('click', function (ev) { ev.stopPropagation(); });
    });
    document.addEventListener('click', closeSortMenus);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeSortMenus();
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
      ui.lordSuggestionsOpen = true;
      if (searchLord.value.trim()) ensureAbilityData();
      renderLordSuggestions();
      refreshFilterChrome();
    });
    searchLord.addEventListener('focus', function () {
      ui.lordSuggestionsOpen = true;
      if (searchLord.value.trim()) ensureAbilityData();
      renderLordSuggestions();
    });
    searchLord.addEventListener('blur', function () {
      ui.lordSuggestionsOpen = false;
      renderLordSuggestions();
    });
    searchLord.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') document.getElementById('btn-search-lords').click();
      if (e.key === 'Escape') {
        ui.lordSuggestionsOpen = false;
        renderLordSuggestions();
      }
    });
    document.getElementById('btn-filter-lords').addEventListener('click', function () {
      ui.lordPanelOpen = !ui.lordPanelOpen;
      var panel = document.getElementById('filter-panel-lords');
      panel.hidden = !ui.lordPanelOpen;
      if (ui.lordPanelOpen) renderLordFilterPanel();
    });
    document.getElementById('btn-search-lords').addEventListener('click', function () {
      ui.lordApplied = clone(ui.lordPending);
      ui.lordSuggestionsOpen = false;
      renderLordSuggestions();
      // タグ・効果文・カード名でも当たるよう能力データを読み込む
      // （読み込みが終わったら結果を出し直す）
      if (ui.lordApplied.search) ensureAbilityData();
      refreshFilterChrome();
      // 検索で一致したカードは自動で開く
      applyLordSearchOpenState();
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
