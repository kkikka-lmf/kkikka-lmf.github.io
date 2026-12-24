'use strict';
/* LINEモンスターファーム 相性検索 WEB独立版
   計算ロジックは純粋関数として切り出し、Nodeでも単体確認できるようにしている。 */
const D = (typeof LMF_DATA !== 'undefined') ? LMF_DATA : require('./data.js');
const SP = D.species;
const SP_IDX = Object.fromEntries(SP.map((s, i) => [s, i]));
const ZAN = SP_IDX['ザン'];
const ALL_SPECIES = SP.map((_, i) => i);
const ALL_COLORS = D.colors.map((_, i) => i);
const ALL_TYPES = D.types.map((_, i) => i);
// 種族の表示順はMuse版（ゲーム内主血統一覧）と同じ順。データindexとは別に表示・同値の並びだけこの順にする。
const DISPLAY_ORDER = ['ピクシー','ドラゴン','ケンタウロス','ヘンガー','ゴーレム','ディノ','アローヘッド','ライガー','ハム','ガリ','グジラ','ニャー','ヒノトリ','スエゾー','モッチー','ジョーカー','ネンドロ','ゲル','ウンディーネ','プラント','モノリス','ワーム','ナーガ','カワズモー','キュービ','シンリュウ','デュラハン','ユグドラシル','キジン','メタルナー','ゴースト','イルミネ','アーク','ザン'].map(x => SP_IDX[x]);
const ORDER_POS = Object.fromEntries(DISPLAY_ORDER.map((sp, i) => [sp, i]));
const byDisplayOrder = (a, b) => ORDER_POS[a] - ORDER_POS[b];

function compat(a, b) { return D.compat[a][b]; } // a=若い世代(子/親), b=古い世代(親/祖父母)。父母相性は compat(父,母)
function fmt(n) { return (Math.round(n * 10) / 10).toString().replace(/\.0$/, ''); }
function bonusValue(b) {
  return b.s3 * 12.5 + b.s2 * 5 + (D.nobleBonus[Math.max(0, Math.min(36, b.noble))] || 0);
}
function rankSymbol(v, half) {
  const t = half ? [330, 307, 245, 187, 127.5] : [660, 614, 490, 374, 255];
  if (v >= t[0]) return '王冠';
  if (v >= t[1]) return '☆';
  if (v >= t[2]) return '◎';
  if (v >= t[3]) return '○';
  if (v >= t[4]) return '△';
  return '×';
}
function gpContribution(child, parent, gp) {
  return Math.min(compat(parent, gp), compat(child, gp));
}
function sideScore(child, parent, g1, g2) {
  return compat(child, parent) + gpContribution(child, parent, g1) + gpContribution(child, parent, g2);
}
function totalScore(child, f, ff, fm, m, mf, mm, bonus) {
  return 224 + sideScore(child, f, ff, fm) + sideScore(child, m, mf, mm) + compat(f, m) + bonus;
}

/* 枠条件: {colors:[色index...], types:[種別index...], fixed:種族index or -1}
   entries: [{sp,color,type}] 手持ち/実装全種。null は全血統（制限なし）。
   固定と色・種別条件は積集合。固定種族が条件外になった場合（一括絞り込み等）は
   その固定だけ無効化して条件の候補を使う（Muse版 effectiveSlotConditions と同じ）。 */
function poolSpecies(slot, entries) {
  // 秘伝記録から入れた固定枠（force）は、手持ち・実装全種に無くてもその種族で固定する
  if (slot.force && slot.fixed >= 0) return [slot.fixed];
  if (!entries) return slot.fixed >= 0 ? [slot.fixed] : ALL_SPECIES.slice();
  const set = new Set();
  let fixedOk = false;
  for (const e of entries) {
    if (slot.colors.includes(e.color) && slot.types.includes(e.type)) {
      set.add(e.sp);
      if (e.sp === slot.fixed) fixedOk = true;
    }
  }
  if (slot.fixed >= 0 && fixedOk) return [slot.fixed];
  return [...set].sort((a, b) => a - b);
}

/* 相性検索: 祖父母枠は互いに独立なので、親ごとに各枠の最良祖父母を選べば最適。
   父母ペア（順序なし）が同じ構成は最高の1組だけ残し、上位limit組を返す。 */
function searchCombinations(child, pools, bonus, limit) {
  limit = limit || 10;
  function units(pPool, g1Pool, g2Pool) {
    const out = [];
    for (const p of pPool) {
      let best1 = null, best2 = null;
      for (const g of g1Pool) {
        const c = gpContribution(child, p, g);
        if (!best1 || c > best1.c) best1 = { g, c };
      }
      for (const g of g2Pool) {
        const c = gpContribution(child, p, g);
        if (!best2 || c > best2.c) best2 = { g, c };
      }
      if (!best1 || !best2) continue;
      out.push({ p, g1: best1.g, g2: best2.g, c1: best1.c, c2: best2.c,
                 parentCompat: compat(child, p),
                 score: compat(child, p) + best1.c + best2.c });
    }
    return out;
  }
  const fUnits = units(pools[0], pools[1], pools[2]);
  const mUnits = units(pools[3], pools[4], pools[5]);
  const bestByPair = new Map();
  for (const fu of fUnits) {
    for (const mu of mUnits) {
      const pc = compat(fu.p, mu.p);
      const total = 224 + fu.score + mu.score + pc + bonus;
      const key = Math.min(fu.p, mu.p) + '-' + Math.max(fu.p, mu.p);
      const prev = bestByPair.get(key);
      if (!prev || total > prev.total) {
        bestByPair.set(key, { f: fu, m: mu, parentsCompat: pc, total });
      }
    }
  }
  return [...bestByPair.values()]
    .sort((a, b) => b.total - a.total || a.f.p - b.f.p || a.m.p - b.m.p)
    .slice(0, limit);
}

/* 相性順位（Muse版 RankingTab と同じ計算）。
   dir='child'（育てる種族から見る）: 育成=基準、既知の1体=選んだ種族。
   dir='parent'（親にする種族から見る）: 育成=選んだ種族、既知の1体=基準。
   view='base': 基準との相性。'gp'（親→祖父母）: 祖父母候補の加算値
   min(親との相性, 育成との相性)。'parent'（祖父母→親）: 既知の1体を祖父母とし、
   親候補の合計 = 育成との相性 + min(親候補と祖父母の相性, 育成と祖父母の相性)。
   同値は同順位（競技順位方式）。並びは値→タイブレーク（gpは親+育成との相性合計、
   parentは上限で切る前の親候補と祖父母の相性、baseは値そのもの）→表示順。
   低い順ではタイブレークも逆向き。 */
function rankingRows(base, dir, selected, view, pool, order) {
  const child = dir === 'child' ? base : selected;
  const known = dir === 'child' ? selected : base;
  const rows = pool.map(sp => {
    if (view === 'base') {
      const value = dir === 'child' ? compat(base, sp) : compat(sp, base);
      return { sp, value, tie: value };
    }
    if (view === 'gp') {
      const childValue = compat(child, sp);
      const parentValue = compat(known, sp);
      return { sp, value: Math.min(parentValue, childValue), tie: childValue + parentValue };
    }
    const gpParentValue = compat(sp, known);
    const gpAddition = Math.min(gpParentValue, compat(child, known));
    return { sp, value: compat(child, sp) + gpAddition, tie: gpParentValue };
  });
  const d = order === 'desc' ? 1 : -1;
  rows.sort((a, b) => d * (b.value - a.value) || d * (b.tie - a.tie) || byDisplayOrder(a.sp, b.sp));
  let prevValue = null, prevRank = 0;
  rows.forEach((row, i) => {
    row.rank = row.value === prevValue ? prevRank : i + 1;
    prevValue = row.value;
    prevRank = row.rank;
  });
  return rows;
}

function judgedChildren(selected, zanExclude) {
  const nonZan = selected.filter(c => c !== ZAN);
  return (zanExclude && nonZan.length) ? nonZan : selected.slice();
}
function metricsOf(values) {
  let min = Infinity, sum = 0;
  for (const v of values) { if (v < min) min = v; sum += v; }
  return { min, avg: values.length ? sum / values.length : 0 };
}
function sortByJudge(list, judge) {
  const primary = judge === 'avg' ? 'avg' : 'min';
  const secondary = judge === 'avg' ? 'min' : 'avg';
  return list.sort((a, b) => b[primary] - a[primary] || b[secondary] - a[secondary]);
}

/* 汎用検索・片親3枠（完全列挙）。表示値 = 112 + 片側3枠 + ボーナス */
function generalSingle(judged, pools, bonus, judge, limit) {
  const out = [];
  for (const p of pools[0]) for (const g1 of pools[1]) for (const g2 of pools[2]) {
    const values = judged.map(c => 112 + sideScore(c, p, g1, g2) + bonus);
    const mt = metricsOf(values);
    out.push({ p, g1, g2, min: mt.min, avg: mt.avg });
  }
  return sortByJudge(out, judge).slice(0, limit || 20);
}

/* 汎用検索・両親6枠。片側の組み合わせを親ごとに上位へ絞ってから両側を組み合わせる
   （候補が少ないときは絞らず完全列挙になる）。父母固定が無ければ父母相性は高い向き。 */
function generalBoth(judged, poolsF, poolsM, bonus, judge, parentsFixed, limit) {
  function sideUnits(pools) {
    const byParent = new Map();
    for (const p of pools[0]) for (const g1 of pools[1]) for (const g2 of pools[2]) {
      const vec = judged.map(c => sideScore(c, p, g1, g2));
      const mt = metricsOf(vec);
      const unit = { p, g1, g2, vec, min: mt.min, avg: mt.avg };
      if (!byParent.has(p)) byParent.set(p, []);
      byParent.get(p).push(unit);
    }
    const keepPerParent = 24;
    const units = [];
    for (const list of byParent.values()) {
      sortByJudge(list, judge);
      units.push(...list.slice(0, list.length <= keepPerParent * 4 ? list.length : keepPerParent));
    }
    return units;
  }
  const fUnits = sideUnits(poolsF);
  const mUnits = sideUnits(poolsM);
  const bestByPair = new Map();
  const primary = judge === 'avg' ? 'avg' : 'min';
  const keep = limit || 20;
  let threshold = -Infinity; // 現在のkeep位の値。これ未満は上位に入らないので打ち切る
  let pairCount = 0;
  for (const fu of fUnits) {
    for (const mu of mUnits) {
      let pc, swapped = false;
      if (parentsFixed) {
        pc = compat(fu.p, mu.p);
      } else if (compat(mu.p, fu.p) > compat(fu.p, mu.p)) {
        pc = compat(mu.p, fu.p); swapped = true;
      } else {
        pc = compat(fu.p, mu.p);
      }
      const base = 224 + pc + bonus;
      let min = Infinity, sum = 0, pruned = false;
      if (primary === 'avg') {
        const avg = base + fu.avg + mu.avg;
        if (avg < threshold) continue;
        for (let i = 0; i < judged.length; i++) {
          const v = base + fu.vec[i] + mu.vec[i];
          if (v < min) min = v;
        }
        sum = avg * judged.length;
      } else {
        for (let i = 0; i < judged.length; i++) {
          const v = base + fu.vec[i] + mu.vec[i];
          if (v < min) {
            min = v;
            if (min < threshold) { pruned = true; break; }
          }
          sum += v;
        }
        if (pruned) continue;
      }
      const key = Math.min(fu.p, mu.p) + '-' + Math.max(fu.p, mu.p);
      const cand = { f: swapped ? mu : fu, m: swapped ? fu : mu,
                     parentsCompat: pc, min, avg: sum / judged.length };
      const prev = bestByPair.get(key);
      if (!prev || cand[primary] > prev[primary]) bestByPair.set(key, cand);
      if (++pairCount % 8192 === 0 && bestByPair.size >= keep) {
        const vals = [...bestByPair.values()].map(c => c[primary]).sort((a, b) => b - a);
        threshold = vals[keep - 1];
      }
    }
  }
  return sortByJudge([...bestByPair.values()], judge).slice(0, keep);
}

/* ロード側: ノーブル側3体固定、ロード側3枠を完全列挙。
   全体値 = 224 + 両側 + 父母相性(高い向き) + 汎用ボーナス + ロード側ボーナス */
function lordSearch(nobleSide, judged, pools, bonusTotal, judge, limit) {
  // ノーブル側は固定なので、子血統ごとの片側分は一度だけ計算する
  const nobleVec = judged.map(c => sideScore(c, nobleSide.p, nobleSide.g1, nobleSide.g2));
  const out = [];
  for (const p of pools[0]) for (const g1 of pools[1]) for (const g2 of pools[2]) {
    const pcF = compat(nobleSide.p, p), pcM = compat(p, nobleSide.p);
    const pc = Math.max(pcF, pcM);
    const values = judged.map((c, i) => 224 + nobleVec[i]
      + sideScore(c, p, g1, g2) + pc + bonusTotal);
    const mt = metricsOf(values);
    out.push({ p, g1, g2, parentsCompat: pc, nobleIsFather: pcF >= pcM,
               min: mt.min, avg: mt.avg,
               reach: values.filter(v => v >= 660).length });
  }
  return sortByJudge(out, judge || 'min').slice(0, limit || 20);
}

/* 色・種別選択の共通ルール:
   全選択中に1つタップ→それだけ選択 / 全選択でないとき→追加・解除トグル
   「全○」タップ→全選択⇔全解除 */
function applyFilterTap(current, value, allValues) {
  if (value === -1) return current.length === allValues.length ? [] : allValues.slice();
  if (current.length === allValues.length) return [value];
  return current.includes(value) ? current.filter(v => v !== value) : [...current, value].sort((a, b) => a - b);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { D, SP, SP_IDX, ZAN, compat, fmt, bonusValue, rankSymbol,
    gpContribution, sideScore, totalScore, poolSpecies, searchCombinations,
    judgedChildren, generalSingle, generalBoth, lordSearch, applyFilterTap, rankingRows, DISPLAY_ORDER };
}

/* ================= UI ================= */
if (typeof document !== 'undefined') {
const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const COLOR_HEX = ['#e5484d', '#3e8ef7', '#f5c518', '#30a46c', '#f4f4f5', '#26262b'];
const ICON_FILE = { 'ガリ':'gali','ヒノトリ':'hinotori','メタルナー':'metalner','ユグドラシル':'yggdrasil','ザン':'zan','モッチー':'mocchi','ゲル':'gel','ウンディーネ':'undine','プラント':'plant','シンリュウ':'shinryu','アーク':'arc','ピクシー':'pixie','ドラゴン':'dragon','デュラハン':'dullahan','スエゾー':'suezo','ネンドロ':'nendoro','ナーガ':'naga','ケンタウロス':'centaur','ディノ':'dino','ライガー':'liger','ハム':'hamu','グジラ':'gujira','キュービ':'kyubi','アローヘッド':'arrowhead','ジョーカー':'joker','ワーム':'worm','カワズモー':'kawazumo','キジン':'kijin','ゴースト':'ghost','ヘンガー':'henger','ゴーレム':'golem','ニャー':'nyaa','モノリス':'monolith','イルミネ':'illumine' };
const IMPL_ENTRIES = D.implemented.map(([sp, color, type]) => ({ sp, color, type }));
const LS_HAND = 'lmfCompat.hand.v1';
const LS_SETTINGS = 'lmfCompat.settings.v1';
const LS_FROM_SECRET = 'lmfCompat.fromSecret.v1'; // 秘伝記録から相性検索への受け渡し
const LS_SECRET = 'lmf-secret-web-v1'; // 秘伝記録側の保存キー（同一オリジン）

function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function spName(i) { return esc(SP[i]) + (i === ZAN ? '<span class="est">推定（下限値）</span>' : ''); }
function iconHTML(i, size) {
  return `<img class="sp-icon icon-${size}" src="icons/${ICON_FILE[SP[i]]}.jpg" alt="${esc(SP[i])}" loading="lazy">`;
}
function spWithIcon(i, size, cls) {
  return `<span class="species-inline${cls ? ' ' + cls : ''}">${iconHTML(i, size)}<span class="sp-name">${spName(i)}</span></span>`;
}
function rankBadgeHTML(i, withSuffix, colored) {
  const rank = i + 1;
  const cls = colored === false ? ''
    : rank === 1 ? ' rank-1' : rank === 2 ? ' rank-2' : rank === 3 ? ' rank-3' : '';
  return `<span class="rank-badge${cls}">${rank}${withSuffix ? '位' : ''}</span>`;
}
/* 空状態（Muse版と同じ文言・ボタン）。buttons: [{action,label}] */
function emptyStateHTML(title, body, buttons) {
  return `<div class="empty"><p class="empty-title">${title}</p>`
    + (body ? `<p class="empty-body">${body}</p>` : '')
    + (buttons || []).map(b =>
      `<button type="button" class="btn primary empty-btn" data-action="${b.action}">${b.label}</button>`).join('')
    + '</div>';
}
function trioHTML(unit, labels) {
  const cells = [[labels[0], unit.p, true], [labels[1], unit.g1, false], [labels[2], unit.g2, false]];
  return '<div class="trio">' + cells.map(([label, sp, isParent]) =>
    `<div class="trio-cell${isParent ? ' is-parent' : ''}"><span class="trio-label">${label}</span>${iconHTML(sp, 40)}<span class="trio-name">${spName(sp)}</span></div>`
  ).join('') + '</div>';
}
function spOption(i) { return SP[i] + (i === ZAN ? '（推定（下限値））' : ''); }
function dot(colorIdx) { return `<span class="dot" style="background:${COLOR_HEX[colorIdx]}"></span>`; }

function makeSlot() { return { colors: ALL_COLORS.slice(), types: ALL_TYPES.slice(), fixed: -1, force: false }; }
function makeSlots(n) { return Array.from({ length: n }, makeSlot); }

const state = {
  tab: 'search',
  scroll: {},
  hand: [],               // [{sp,color,type}] index
  handColor: 0,
  sharedBonus: { s3: 0, s2: 0, noble: 0 },  // 相性検索・タイラント・汎用検索で共有
  lordBonus: { s3: 0, s2: 0, noble: 0 },    // ロード側だけ別
  search: { child: SP_IDX['ピクシー'], mode: 'hand', slots: makeSlots(6), secretNote: '' },
  ranking: { base: SP_IDX['ピクシー'], dir: 'child', target: 'all', order: 'desc',
             colors: ALL_COLORS.slice(), types: ALL_TYPES.slice(), selected: -1, subMode: 'gp' },
  tyrant: { ver: 'both', side: 'f', species: [-1, -1, -1, -1, -1, -1] },
  general: { children: new Set(), ver: 'single', judge: 'min',
             slotsA: makeSlots(3), slotsB: makeSlots(3), lordFixed: null, lastResults: [],
             cacheKey: '', cacheResults: [], lordCacheKey: '', lordCacheResults: [],
             scrollBeforeLord: 0 },
  zanExclude: true,
};
const SEARCH_LABELS = ['父', '父祖父', '父祖母', '母', '母祖父', '母祖母'];
const SIDE_LABELS_SINGLE = ['親', '祖父', '祖母'];
const SIDE_LABELS_F = ['父', '父祖父', '父祖母'];
const SIDE_LABELS_M = ['母', '母祖父', '母祖母'];

/* ---- 保存 ---- */
function saveHand() {
  try { localStorage.setItem(LS_HAND, JSON.stringify(state.hand)); } catch (e) { /* 保存不可環境では無視 */ }
}
function loadHand() {
  try {
    const raw = localStorage.getItem(LS_HAND);
    if (!raw) return;
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) {
      state.hand = arr.filter(e => e && SP[e.sp] && D.colors[e.color] && D.types[e.type])
        .map(e => ({ sp: e.sp, color: e.color, type: e.type }));
    }
  } catch (e) { /* 壊れた保存データは空で開始 */ }
}
function saveSettings() {
  try { localStorage.setItem(LS_SETTINGS, JSON.stringify({ searchMode: state.search.mode })); } catch (e) {}
}
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}');
    if (['all', 'hand', 'impl'].includes(s.searchMode)) state.search.mode = s.searchMode;
  } catch (e) {}
}
function handHas(sp, color, type) {
  return state.hand.some(e => e.sp === sp && e.color === color && e.type === type);
}

/* ---- 共通部品 ---- */
function filterRowHTML(scope, kind, selected) {
  const isColor = kind === 'color';
  const values = isColor ? ALL_COLORS : ALL_TYPES;
  const names = isColor ? D.colors : D.types;
  const label = isColor ? 'オーラ色' : '種別';
  const allLabel = isColor ? '全色' : '全種別';
  let html = `<div class="filter-group"><div class="chip-label">${label}</div><div class="chip-row">`;
  html += `<button type="button" class="chip chip-all${selected.length === values.length ? ' is-on' : ''}" data-action="filter" data-scope="${scope}" data-kind="${kind}" data-value="-1">${allLabel}</button>`;
  for (const v of values) {
    html += `<button type="button" class="chip chip-filter${selected.includes(v) ? ' is-on' : ''}" data-action="filter" data-scope="${scope}" data-kind="${kind}" data-value="${v}">${isColor ? dot(v) : ''}${names[v]}</button>`;
  }
  return html + '</div></div>';
}
function slotConditionLabel(slot, showFilters) {
  if (!showFilters) return '';
  const bits = [];
  if (slot.colors.length < ALL_COLORS.length) {
    bits.push(slot.colors.length ? slot.colors.map(c => D.colors[c]).join('・') : '色なし');
  }
  if (slot.types.length < ALL_TYPES.length) {
    bits.push(slot.types.length ? slot.types.map(t => D.types[t]).join('・') : '種別なし');
  }
  return bits.join('／');
}
/* 枠カードは全体がタップ対象。タップで下シートが開き、種別・色・種族固定を選べる（Muse版と同じ）。 */
function slotHTML(scope, slot, label, showFilters) {
  const condLabel = slotConditionLabel(slot, showFilters);
  const hasCondition = slot.fixed >= 0 || !!condLabel;
  const fromLabel = scope.startsWith('search-') && state.search.mode === 'impl'
    ? '実装から選ぶ' : '手持ちから選ぶ';
  let body;
  if (slot.fixed >= 0) {
    body = `<div class="slot-visual">${iconHTML(slot.fixed, 36)}</div>
      <div class="slot-main"><span class="slot-fixed-name">${spName(slot.fixed)}</span>
      ${condLabel ? `<span class="slot-cond">${esc(condLabel)}</span>` : '<span class="slot-hint">タップして選ぶ</span>'}</div>`;
  } else if (condLabel) {
    body = `<div class="slot-visual"><span class="slot-plus" aria-hidden="true">＋</span></div>
      <div class="slot-main"><span class="slot-cond-main">${esc(condLabel)}</span>
      <span class="slot-hint">${fromLabel}</span></div>`;
  } else {
    body = `<div class="slot-visual"><span class="slot-plus" aria-hidden="true">＋</span><span class="slot-none">指定なし</span></div>
      <div class="slot-main"><span class="slot-hint">タップして選ぶ</span></div>`;
  }
  return `<div class="slot-card${hasCondition ? ' has-condition' : ' is-unspecified'}${slot.fixed >= 0 ? ' is-fixed' : ''}"
    data-action="open-slot" data-scope="${scope}" data-label="${esc(label)}" role="button" tabindex="0"
    aria-label="${label}の枠をタップして条件・種族固定を選ぶ">
    <div class="slot-title-row"><span class="slot-name">${label}</span>
    ${hasCondition ? `<button type="button" class="slot-clear" data-action="clear-slot" data-scope="${scope}" aria-label="${label}の条件・固定を解除">×</button>` : ''}
    </div>
    <div class="slot-head">${body}</div>
  </div>`;
}
function slotsGridHTML(leftHTML, rightHTML, leftTitle, rightTitle) {
  return `<div class="slots-grid">
    <div class="slots-col"><div class="side-title">${leftTitle}</div>${leftHTML}</div>
    <div class="slots-col"><div class="side-title">${rightTitle}</div>${rightHTML}</div>
  </div>`;
}
function commonSelection(slots, kind) {
  const key = kind === 'color' ? 'colors' : 'types';
  const first = slots[0][key].join(',');
  return slots.every(s => s[key].join(',') === first) ? slots[0][key] : null;
}
function conditionSummary(types, colors) {
  const bits = [];
  if (types && types.length < ALL_TYPES.length) {
    bits.push(types.length ? types.map(t => D.types[t]).join('・') : '種別なし');
  }
  if (colors && colors.length < ALL_COLORS.length) {
    bits.push(colors.length ? colors.map(c => D.colors[c]).join('・') : '色なし');
  }
  return bits.join('／');
}
/* 一括絞り込みも常時展開せず、タップで下シートから選ぶ（枠カードと同じ）。
   シートで選んだ時点で全枠へ即適用し、そのあと枠ごとに個別変更できる。
   もう一度一括を変えると、その種別／色は全枠上書きされる（種族固定は残る）。 */
function bulkHTML(scope, slots) {
  const types = commonSelection(slots, 'type');
  const colors = commonSelection(slots, 'color');
  const differs = !types || !colors;
  const summary = differs ? '枠ごとに異なります' : (conditionSummary(types, colors) || '全色・全種別');
  return `<button type="button" class="bulk-card${differs || summary !== '全色・全種別' ? ' has-condition' : ''}"
    data-action="open-bulk" data-scope="${scope}"
    aria-label="一括絞り込みをタップして全枠まとめて設定">
    <span class="bulk-main"><span class="bulk-title">一括絞り込み</span>
    <span class="bulk-summary">${esc(summary)}</span></span>
    <span class="slot-hint">タップして全枠にまとめて設定 ▾</span>
  </button>`;
}
function slotsNote(slots, showFilters) {
  const fixed = slots.filter(s => s.fixed >= 0).length;
  const parts = [];
  if (fixed) parts.push(`固定${fixed}枠`);
  if (showFilters) {
    const types = commonSelection(slots, 'type');
    const colors = commonSelection(slots, 'color');
    if (!types || !colors) parts.push('枠ごとに条件あり');
    else if (types.length < 3 || colors.length < 6) {
      const bits = [];
      if (types.length < 3) bits.push(types.length ? types.map(t => D.types[t]).join('・') : '種別なし');
      if (colors.length < 6) bits.push(colors.length ? colors.map(c => D.colors[c]).join('・') : '色なし');
      parts.push(bits.join('／'));
    }
  }
  return parts.length ? parts.join('／') : '';
}
function bonusHTML(scope, b) {
  const rows = [
    ['s3', '共通秘伝III（1個+12.5）', 20, b.s3 * 12.5],
    ['s2', '共通秘伝II（1個+5）', 20, b.s2 * 5],
    ['noble', 'ノーブル星数合計', 36, D.nobleBonus[b.noble] || 0],
  ];
  let html = '';
  for (const [key, name, max, plus] of rows) {
    html += `<div class="bonus-row"><span class="bonus-name">${name}</span>
      <span class="stepper">
        <button type="button" data-action="bonus" data-scope="${scope}" data-key="${key}" data-delta="-1" aria-label="減らす">−</button>
        <span class="val">${b[key]}</span>
        <button type="button" data-action="bonus" data-scope="${scope}" data-key="${key}" data-delta="1" aria-label="増やす">＋</button>
      </span>${plus ? `<span class="bonus-plus">+${fmt(plus)}</span>` : ''}</div>`;
  }
  const total = bonusValue(b);
  html += `<div class="hint">ボーナス合計 ${total ? '+' + fmt(total) : 'なし'}</div>`;
  return html;
}
function renderBonus() {
  for (const el of $$('[data-bonus-ui]')) el.innerHTML = bonusHTML('shared', state.sharedBonus);
  const total = bonusValue(state.sharedBonus);
  for (const el of $$('[data-bonus-note]')) el.textContent = total ? `ボーナス+${fmt(total)}` : '';
  $('#lord-bonus-ui').innerHTML = bonusHTML('lord', state.lordBonus);
  const lt = bonusValue(state.lordBonus);
  $('#lord-bonus-note').textContent = lt ? `ボーナス+${fmt(lt)}` : '';
  $('#lord-bonus-hint').textContent = `汎用検索のボーナス +${fmt(total)} と合わせて全体値に加算します。`;
}
function zanHTML() {
  return `<div class="segmented seg-ring zan-seg">
    <button type="button" class="${state.zanExclude ? 'is-active' : ''}" data-action="zan" data-value="exclude">判定から外す</button>
    <button type="button" class="${!state.zanExclude ? 'is-active' : ''}" data-action="zan" data-value="include">判定に入れる</button>
    </div><p class="hint">外している間もザンの相性値は表示しますが、最低値・平均・順位・王冠到達数・不足分はザン以外で判定します。ザンだけ選んだ場合はザンの値で判定します。</p>`;
}
function renderZan() {
  for (const el of $$('[data-zan-ui]')) el.innerHTML = zanHTML();
  for (const el of $$('[data-zan-note]')) el.textContent = state.zanExclude ? '判定から外す' : '判定に入れる';
}
function symbolHTML(v, half) {
  const s = rankSymbol(v, half);
  return `<span class="symbol${s === '王冠' ? ' crown' : ''}">${s === '王冠' ? '♛ 王冠' : s}</span>`;
}
function familySideHTML(labels, unit, child) {
  const title = labels[0] === '父' ? '父親側' : labels[0] === '母' ? '母親側' : '';
  const val = fn => child >= 0 ? `<span class="val">${fn()}</span>` : '';
  return `<div class="side">
    ${title ? `<div class="side-title">${title}</div>` : ''}
    <div class="parent-panel"><span class="who">${labels[0]}</span>${iconHTML(unit.p, 36)}<span class="sp parent-name">${spName(unit.p)}</span>${val(() => fmt(compat(child, unit.p)))}</div>
    <div class="gp-list">
      <div class="gp-row"><span class="who">${labels[1]}</span>${iconHTML(unit.g1, 28)}<span class="sp gp-name">${spName(unit.g1)}</span>${val(() => '+' + fmt(gpContribution(child, unit.p, unit.g1)))}</div>
      <div class="gp-row"><span class="who">${labels[2]}</span>${iconHTML(unit.g2, 28)}<span class="sp gp-name">${spName(unit.g2)}</span>${val(() => '+' + fmt(gpContribution(child, unit.p, unit.g2)))}</div>
    </div>
  </div>`;
}
function setSegmented(id, attr, value) {
  for (const btn of $$(`#${id} button`)) btn.classList.toggle('is-active', btn.dataset[attr] === value);
}


/* ---- 秘伝記録との連動 ----
   秘伝記録の個体（本人＋伝授元2体）の血統3つを父側3枠に固定し、
   共通Ⅲ・共通Ⅱ・ノーブル合計（ロード記録はロード合計も星数に合算）を
   ボーナス欄へ自動入力する。反対側3枠は条件をリセットして自由に絞り込める。 */
function secretSummaryOf(rec) {
  const bodies = [rec.hiden || [], ...((rec.sources || []).slice(0, 2).map(s => (s && s.hiden) || []))];
  while (bodies.length < 3) bodies.push([]);
  const seen = {};
  bodies.slice(0, 3).forEach((hiden, bi) => {
    const names = {};
    for (const s of hiden) if (s && s.category === '大会' && s.name) names[s.name] = 1;
    for (const name of Object.keys(names)) (seen[name] = seen[name] || {})[bi] = 1;
  });
  let common3 = 0, common2 = 0;
  for (const name of Object.keys(seen)) {
    const c = Object.keys(seen[name]).length;
    if (c >= 3) common3++; else if (c === 2) common2++;
  }
  let nobleStars = 0, lordStars = 0;
  for (const hiden of bodies) for (const s of hiden) {
    if (!s) continue;
    if (s.category === 'ノーブル') nobleStars += Number(s.stars) || 0;
    if (s.category === 'ロード') lordStars += Number(s.stars) || 0;
  }
  return { common3, common2, nobleStars, lordStars };
}
function secretPayloadOf(rec, isLord) {
  const sum = secretSummaryOf(rec);
  const src = (rec.sources || []).slice(0, 2);
  return {
    name: String(rec.name || '（名前なし）'),
    totalPower: rec.totalPower || null,
    isLord: !!isLord,
    species: [rec.species || '', (src[0] && src[0].species) || '', (src[1] && src[1].species) || ''],
    common3: sum.common3, common2: sum.common2,
    nobleStars: sum.nobleStars, lordStars: sum.lordStars,
  };
}
function loadSecretRecords() {
  try {
    const data = JSON.parse(localStorage.getItem(LS_SECRET) || '{}');
    const out = [];
    for (const rec of (data.individuals || [])) if (rec) out.push(secretPayloadOf(rec, false));
    for (const rec of (data.lords || [])) if (rec) out.push(secretPayloadOf(rec, true));
    return out;
  } catch (e) { return []; }
}
function applySecretPayload(p) {
  if (!p || !Array.isArray(p.species)) return false;
  const slots = state.search.slots;
  for (let i = 0; i < 3; i++) {
    const idx = SP_IDX[p.species[i]];
    slots[i] = makeSlot();
    if (idx != null) { slots[i].fixed = idx; slots[i].force = true; }
  }
  for (let i = 3; i < 6; i++) slots[i] = makeSlot();
  state.sharedBonus = {
    s3: Math.max(0, Math.min(20, Number(p.common3) || 0)),
    s2: Math.max(0, Math.min(20, Number(p.common2) || 0)),
    noble: Math.max(0, Math.min(36, (Number(p.nobleStars) || 0) + (Number(p.lordStars) || 0))),
  };
  const bits = [`共通Ⅲ${state.sharedBonus.s3}`, `共通Ⅱ${state.sharedBonus.s2}`,
    `ノーブル★${Number(p.nobleStars) || 0}`];
  if (p.lordStars) bits.push(`ロード★${Number(p.lordStars) || 0}`);
  const missing = [1, 2].filter(i => SP_IDX[p.species[i]] == null)
    .map(i => SEARCH_LABELS[i] + 'は種族未記録のため空欄');
  state.search.secretNote = `${p.name}${p.totalPower ? ' ' + Number(p.totalPower).toLocaleString('ja-JP') : ''}から: ${bits.join('・')}`
    + (missing.length ? `（${missing.join('、')}）` : '');
  const fold = $('#search-slots-fold');
  if (fold) fold.open = true;
  return true;
}
function consumeSecretHandoff() {
  try {
    const raw = localStorage.getItem(LS_FROM_SECRET);
    if (!raw) return;
    localStorage.removeItem(LS_FROM_SECRET);
    applySecretPayload(JSON.parse(raw));
  } catch (e) { /* 壊れた受け渡しは無視 */ }
}

/* ---- 相性検索 ---- */
function entriesForMode(mode) {
  return mode === 'hand' ? state.hand : mode === 'impl' ? IMPL_ENTRIES : null;
}
function renderSearch() {
  const s = state.search;
  $('#search-child-name').innerHTML = spName(s.child);
  const childIcon = $('#search-child-icon');
  childIcon.src = `icons/${ICON_FILE[SP[s.child]]}.jpg`;
  childIcon.alt = SP[s.child];
  setSegmented('search-mode', 'mode', s.mode);
  const showFilters = s.mode !== 'all';
  $('#search-bulk').innerHTML = showFilters ? bulkHTML('search-bulk', s.slots) : '';
  $('#search-slots').innerHTML = slotsGridHTML(
    [0, 1, 2].map(i => slotHTML('search-slot-' + i, s.slots[i], SEARCH_LABELS[i], showFilters)).join(''),
    [3, 4, 5].map(i => slotHTML('search-slot-' + i, s.slots[i], SEARCH_LABELS[i], showFilters)).join(''),
    '父親側', '母親側');
  $('#search-slots-note').textContent = slotsNote(s.slots, showFilters);
  const secretNoteEl = $('#search-secret-note');
  if (secretNoteEl) {
    secretNoteEl.hidden = !s.secretNote;
    secretNoteEl.textContent = s.secretNote;
  }

  const bonus = bonusValue(state.sharedBonus);
  const pools = s.slots.map(slot => poolSpecies(slot, entriesForMode(s.mode)));
  const results = pools.every(p => p.length)
    ? searchCombinations(s.child, pools, bonus, 10) : [];

  // 比較表示（Muse版と同じ）: 「手持ちベスト／全血統ベスト／差」で、差は
  // 表示モード側（全血統モードでは手持ち）−全血統なので0以下になる。
  // 表示中モードの条件だけで計算し、全血統ベストには種族固定だけ引き継ぐ。
  // 全血統モードの手持ちベストは表示中の種族固定だけを引き継ぎ、隠れた
  // 枠の色・種別条件は無視する（全色・全種別で計算）。
  const allPools = s.slots.map(slot => slot.fixed >= 0 ? [slot.fixed] : ALL_SPECIES.slice());
  const allBest = searchCombinations(s.child, allPools, bonus, 1)[0];
  const handPools = s.slots.map(slot => poolSpecies(
    { colors: ALL_COLORS, types: ALL_TYPES, fixed: slot.fixed }, state.hand));
  const handBest = handPools.every(p => p.length)
    ? searchCombinations(s.child, handPools, bonus, 1)[0] : null;
  const primaryLabel = s.mode === 'impl' ? '実装全種ベスト' : '手持ちベスト';
  const primaryBest = s.mode === 'all' ? handBest : (results[0] || null);
  $('#search-compare').innerHTML = (primaryBest && allBest) ? [
    [primaryLabel, primaryBest.total],
    ['全血統ベスト', allBest.total],
    ['差', Math.round((primaryBest.total - allBest.total) * 10) / 10],
  ].map(([k, v]) =>
    `<div class="cmp"><div class="k">${k}</div><div class="v">${fmt(v)}</div></div>`).join('') : '';

  const modeLabel = s.mode === 'hand' ? '手持ち' : s.mode === 'impl' ? '実装全種' : '全血統';
  const heading = `<h2 class="result-heading">${iconHTML(s.child, 32)}<span>「${esc(SP[s.child])}」の${modeLabel}検索結果（上位${results.length}組）</span>`
    + (s.child === ZAN ? '<span class="est">推定（下限値）</span>' : '')
    + (bonus ? `<span class="heading-note">ボーナス+${fmt(bonus)}込み</span>` : '') + '</h2>';

  if (!results.length) {
    const noKind = s.mode !== 'all' ? s.slots.findIndex(slot => slot.types.length === 0) : -1;
    const noColor = s.mode !== 'all' ? s.slots.findIndex(slot => slot.colors.length === 0) : -1;
    let empty;
    if (s.mode === 'hand' && !state.hand.length) {
      empty = emptyStateHTML('手持ちがまだ登録されていません。',
        'オーラ色ごとに持っている種族とレア／ノーブル／ロードを登録すると、その中から検索できます。',
        [{ action: 'go-hand', label: '手持ちを登録する' }]);
    } else if (noKind >= 0) {
      empty = emptyStateHTML(`${SEARCH_LABELS[noKind]}枠の種別を1つ以上選んでください。`,
        'その枠をタップして「全種別」を押すか、レア／ノーブル／ロードを選んでください。');
    } else if (noColor >= 0) {
      empty = emptyStateHTML(`${SEARCH_LABELS[noColor]}枠のオーラ色を1つ以上選んでください。`,
        'その枠をタップして「全色」を押すか、色を選んでください。');
    } else if (s.mode === 'impl') {
      empty = emptyStateHTML('枠ごとの条件に合う実装モンスターが不足していて、構成が作れません。',
        '未実装の組み合わせ（例: 青ノーブル）は候補に入りません。条件のある枠をタップして色・種別を広げるか、下のボタンで全枠を全色・全種別に戻してください。',
        [{ action: 'search-reset-slots', label: '全枠を全色・全種別に戻す' }]);
    } else {
      empty = emptyStateHTML('枠ごとの条件に合う手持ちが不足していて、構成が作れません。',
        '条件のある枠をタップして色・種別を広げるか、下のボタンで全枠を全色・全種別に戻してください。',
        [{ action: 'search-reset-slots', label: '全枠を全色・全種別に戻す' }]);
    }
    $('#search-results').innerHTML = heading + empty;
    return;
  }
  $('#search-results').innerHTML = heading + results.map((r, i) => `
    <div class="card">
      <div class="card-top">${rankBadgeHTML(i, true)}
        <span class="score">${fmt(r.total)}</span>${symbolHTML(r.total, false)}</div>
      <div class="family">
        ${familySideHTML(SIDE_LABELS_F, r.f, s.child)}
        ${familySideHTML(SIDE_LABELS_M, r.m, s.child)}
      </div>
      <p class="breakdown">内訳: 基礎224 + 子×父${fmt(compat(s.child, r.f.p))} + 子×母${fmt(compat(s.child, r.m.p))} + 父×母${fmt(r.parentsCompat)} + 祖父母${fmt(r.f.c1 + r.f.c2 + r.m.c1 + r.m.c2)}${bonus ? ` + ボーナス${fmt(bonus)}` : ''}</p>
    </div>`).join('')
    + `<p class="result-note">父母の種族ペアが同じ構成は最も高い1組だけを表示しています。同じ${s.mode === 'impl' ? '実装モンスター' : '手持ち'}は複数の枠で重複して使えます。</p>`;
}

/* ---- 相性順位 ---- */
function rankingPool() {
  const r = state.ranking;
  if (r.target === 'all') return ALL_SPECIES.slice();
  return poolSpecies({ colors: r.colors, types: r.types, fixed: -1 }, state.hand);
}
function rankingEmptyHTML() {
  const r = state.ranking;
  if (!state.hand.length) {
    return emptyStateHTML('手持ちがまだ登録されていません。',
      'オーラ色ごとに持っている種族とレア／ノーブル／ロードを登録すると、選んだ色の手持ちでランキングできます。',
      [{ action: 'go-hand', label: '手持ちを登録する' }]);
  }
  if (r.colors.length === 0) return emptyStateHTML('オーラ色を1つ以上選んでください。');
  if (r.types.length === 0) return emptyStateHTML('種別を1つ以上選んでください。');
  return emptyStateHTML('条件に合う手持ちがありません。',
    '色や種別を追加するか、「全色」「全種別」を押してください。',
    [{ action: 'ranking-reset-filter', label: '全色・全種別で表示する' }]);
}
function renderRanking() {
  const r = state.ranking;
  if (r.subMode !== 'gp' && r.subMode !== 'parent') r.subMode = 'gp';
  // 基準種族は相性検索の育てたい種族と共通（state.search.child と常に同じ）。
  r.base = state.search.child;
  setSegmented('ranking-direction', 'dir', r.dir);
  setSegmented('ranking-target', 'target', r.target);
  setSegmented('ranking-order', 'order', r.order);
  const pool = rankingPool();
  const split = r.selected >= 0;

  // 条件部（Muse版と同じ構成）: 対象 → 種別 → オーラ色 → 基準種族グリッド
  // → 見る方向 → 相性値の読み方 → 並び順
  if (r.target === 'hand') {
    const handCount = state.hand.filter(e =>
      r.colors.includes(e.color) && r.types.includes(e.type)).length;
    $('#ranking-filter').innerHTML =
      `<div class="ranking-filter-block"><div class="field-label">種別（複数選択可）</div>`
      + filterRowHTML('ranking', 'type', r.types).replace('<div class="chip-label">種別</div>', '')
      + `</div><div class="ranking-filter-block"><div class="ranking-filter-head">`
      + `<span class="field-label">オーラ色（複数選択可）</span>`
      + `<span class="ranking-count">対象 ${pool.length}種族・手持ち${handCount}件</span></div>`
      + filterRowHTML('ranking', 'color', r.colors).replace('<div class="chip-label">オーラ色</div>', '')
      + '</div>';
  } else {
    $('#ranking-filter').innerHTML = '';
  }
  const roleSuffix = split
    ? (r.dir === 'child' ? '（育成モンスター）' : r.subMode === 'gp' ? '（親）' : '（祖父母）')
    : '';
  $('#ranking-base-label').textContent = `基準にする種族${roleSuffix}`;
  $('#ranking-base-current').innerHTML =
    `${iconHTML(r.base, 28)}<span class="sp-name">${esc(SP[r.base])}</span>`
    + (r.base === ZAN ? '<span class="est">推定（下限値）</span>' : '');
  $('#ranking-base-grid').innerHTML = DISPLAY_ORDER.map(i => `
    <button type="button" class="species-cell${i === r.base ? ' is-on' : ''}"
      data-action="ranking-base" data-sp="${i}" aria-pressed="${i === r.base}"
      aria-label="基準種族 ${esc(SP[i])}${i === ZAN ? '（推定・下限値）' : ''}">
      ${iconHTML(i, 32)}<span class="cell-name">${esc(SP[i])}</span>${i === ZAN ? '<span class="est">推定（下限値）</span>' : ''}
    </button>`).join('');
  for (const el of $$('[data-dir-note]')) {
    el.textContent = el.dataset.dirNote === 'child'
      ? (r.target === 'all' ? '相性の良い親・祖父母' : '手持ちの中で相性の良い親・祖父母')
      : (r.target === 'all' ? '相性の良い育成種族' : '手持ちの中で相性の良い育成種族');
  }
  const scopeText = r.target === 'all' ? '全34種族' : '選んだ色×種別の手持ち種族';
  $('#ranking-reading').innerHTML =
    `<p>${r.dir === 'child'
      ? `「${esc(SP[r.base])}」を育てるとき、${scopeText}の中で相性が良い順です。値は相性（子＝${esc(SP[r.base])}、親種族）で、相性表の向きに沿っています。`
      : `「${esc(SP[r.base])}」を親・祖父母にするとき、${scopeText}の中で相性が良い順です。値は相性（育成種族、親＝${esc(SP[r.base])}）で、相性表の向きに沿っています。`}</p>
    <ul>
      <li>親枠（父・母）では、この値がそのまま1枠分ずつ合計に加算されます。</li>
      <li>祖父母枠では加算は「親との相性」と「子との相性」の小さい方になるため、この値は上限（キャップ）です。親との相性が低いと、その分までしか入りません。</li>
      <li>父×母同士の相性、基礎値224、共通秘伝・ノーブル星数のボーナスはこの値に含まれず、相性検索の合計で別に加算されます。</li>
      <li>ランキングの種族をタップすると、その種族が親として選択状態になり、このランキングの右にその祖父母候補のランキングが追加表示されます（「親にする種族から見る」ではタップした種族が育成モンスターになります）。上の切り替えで「祖父母→親」にすると、選んだ種族を祖父母として親候補のランキングに切り替わります（「親にする種族から見る」では基準種族が祖父母になります）。</li>
    </ul>`;
  $('#ranking-count').textContent = `対象${pool.length}種族`;
  $('#ranking-columns').classList.toggle('is-split', split);

  const rows = rankingRows(r.base, r.dir, r.selected, 'base', pool, r.order);
  const scopeLabel = r.target === 'all' ? `全${pool.length}種族` : `手持ち${pool.length}種族`;
  const candLabel = r.dir === 'child' ? '親・祖父母候補' : '育成候補';
  let headHTML;
  if (split) {
    headHTML = `<div class="rank-col-head"><div class="rank-col-title">相性順位</div>
       <div class="rank-col-sub">「${esc(SP[r.base])}」と相性がいい順（${candLabel}）・${scopeLabel}</div></div>`;
  } else {
    const filterText = r.target === 'all'
      ? '相性データのある全34種族が対象です。'
      : `${r.colors.length === ALL_COLORS.length ? '全色' : r.colors.map(c => D.colors[c]).join('・') || '色未選択'}×${r.types.length === ALL_TYPES.length ? '全種別' : r.types.map(t => D.types[t]).join('・') || '種別未選択'}の手持ちが対象です。`;
    const tapText = r.dir === 'child'
      ? '種族をタップすると、その種族が親として選択状態になり、このランキングの右にその祖父母候補ランキングが表示されます。上の切り替えで「祖父母→親」にすると、その種族を祖父母にした親候補ランキングになります。'
      : `種族をタップすると、その種族が育成モンスターとして選択状態になり、このランキングの右に親「${esc(SP[r.base])}」の祖父母候補ランキングが表示されます。上の切り替えで「祖父母→親」にすると、基準種族を祖父母にした親候補ランキングになります。`;
    headHTML = `<h2 class="result-heading">${iconHTML(r.base, 32)}<span>「${esc(SP[r.base])}」と相性がいい${r.target === 'all' ? '全種族' : '手持ち'}（${candLabel}）</span>`
      + (r.base === ZAN ? '<span class="est">推定（下限値）</span>' : '') + '</h2>'
      + `<p class="result-note ranking-desc">${filterText}${tapText}</p>`;
  }
  if (!pool.length) {
    $('#ranking-results').innerHTML = headHTML + rankingEmptyHTML();
    renderRankingSub(pool);
    return;
  }
  $('#ranking-results').innerHTML = headHTML + '<div class="rank-list">' + rows.map(row => {
    const badge = row.sp === ZAN ? '推定（下限値）'
      : split && row.sp === r.selected ? '選択中'
      : row.sp === r.base ? '同種族' : '';
    const nameHTML = split
      ? `<span class="sp">${esc(SP[row.sp])}</span><span class="rank-badge-line">${badge ? `<span class="rank-mini-badge">${badge}</span>` : ''}</span>`
      : `<span class="sp">${spName(row.sp)}${badge && row.sp !== ZAN ? `<span class="rank-mini-badge">${badge}</span>` : ''}</span>`;
    return `
    <button type="button" class="rank-row${row.sp === r.selected ? ' is-selected' : ''}" data-action="rank-select" data-sp="${row.sp}">
      ${rankBadgeHTML(row.rank - 1, false, r.order === 'desc')}${iconHTML(row.sp, 44)}
      <span class="rank-main">${nameHTML}</span>
      <span class="rank-value"><span class="v">${fmt(row.value)}</span><span class="unit">相性値</span></span>
    </button>`;
  }).join('') + '</div>';
  renderRankingSub(pool);
}
function renderRankingSub(pool) {
  const r = state.ranking;
  const head = $('#ranking-sub-head');
  const el = $('#ranking-sub');
  if (r.selected < 0) {
    head.innerHTML = '';
    el.innerHTML = '';
    return;
  }
  const sel = r.selected, base = r.base;
  const rows = rankingRows(base, r.dir, sel, r.subMode, pool, r.order);
  const titles = { gp: '祖父母ランキング', parent: '親候補ランキング' };
  const subUnit = r.subMode === 'gp' ? '加算値' : '合計';
  const scopeLabel = r.target === 'all' ? `全${pool.length}種族` : `手持ち${pool.length}種族`;
  const orderLabel = r.order === 'desc' ? '高い順' : '低い順';
  const childSp = r.dir === 'child' ? base : sel;
  const otherLabel = r.subMode === 'gp' ? '親' : '祖父母';
  const otherSp = r.dir === 'child' ? sel : base;
  const explain = r.subMode === 'gp'
    ? `加算値（親との相性と育成との相性の小さい方）が${orderLabel}です。祖父・祖母とも同じ基準です。左の種族をタップすると選択が替わります。`
    : `合計（育成との相性＋祖父母の加算分）が${orderLabel}です。左の種族をタップすると選択が替わります。`;
  head.innerHTML = `<div class="sub-section rank-panel">
    <div class="rank-panel-top"><span class="rank-panel-badge">${titles[r.subMode]}</span>
      <button type="button" class="btn small rank-close" data-action="rank-close">閉じる</button></div>
    <div class="rank-panel-combo"><span>育成:</span>${spWithIcon(childSp, 36)}<span>× ${otherLabel}:</span>${spWithIcon(otherSp, 36)}</div>
    <p class="hint">${explain}</p>
    <div class="segmented seg-gold" id="ranking-submode">
      <button type="button" data-action="rank-submode" data-mode="gp" class="${r.subMode === 'gp' ? 'is-active' : ''}">親→祖父母</button>
      <button type="button" data-action="rank-submode" data-mode="parent" class="${r.subMode === 'parent' ? 'is-active' : ''}">祖父母→親</button>
    </div>
  </div>`;
  el.innerHTML = `<div class="rank-col-head"><div class="rank-col-title">${titles[r.subMode]}</div>
      <div class="rank-col-sub">${subUnit}が${orderLabel}・${scopeLabel}</div></div>`
    + (!pool.length ? rankingEmptyHTML()
      : `<div class="rank-list">${rows.map(row => {
      const badge = row.sp === ZAN ? '推定（下限値）'
        : row.sp === otherSp ? `${otherLabel}と同じ`
        : row.sp === childSp ? '育成と同じ' : '';
      return `
      <div class="rank-row">${rankBadgeHTML(row.rank - 1, false, r.order === 'desc')}${iconHTML(row.sp, 44)}
        <span class="rank-main"><span class="sp">${esc(SP[row.sp])}</span><span class="rank-badge-line">${badge ? `<span class="rank-mini-badge">${badge}</span>` : ''}</span></span>
        <span class="rank-value"><span class="v">${fmt(row.value)}</span><span class="unit">${subUnit}</span></span>
      </div>`;
    }).join('')}</div>`);
}

/* ---- タイラント ---- */
function tyrantRequiredIdxs() {
  const t = state.tyrant;
  if (t.ver === 'both') return [0, 1, 2, 3, 4, 5];
  const base = t.side === 'f' ? 0 : 3;
  return [base, base + 1, base + 2];
}
function tyrantSelectHTML(idx, label) {
  const val = state.tyrant.species[idx];
  const body = val >= 0
    ? `<div class="slot-visual">${iconHTML(val, 36)}</div>
    <div class="slot-main"><span class="slot-fixed-name">${spName(val)}</span>
    <span class="slot-hint">タップして選ぶ</span></div>`
    : `<div class="slot-visual"><span class="slot-plus" aria-hidden="true">＋</span><span class="slot-none">指定なし</span></div>
    <div class="slot-main"><span class="slot-hint">タップして選ぶ</span></div>`;
  return `<div class="slot-card${val >= 0 ? ' has-condition is-fixed' : ' is-unspecified'}" data-action="open-tyrant" data-idx="${idx}"
    data-label="${esc(label)}" role="button" tabindex="0" aria-label="${label}の枠をタップして種族を選ぶ">
    <div class="slot-title-row"><span class="slot-name">${label}</span></div>
    <div class="slot-head">${body}</div>
  </div>`;
}
function renderTyrant() {
  const t = state.tyrant;
  setSegmented('tyrant-ver', 'ver', t.ver);
  $('#tyrant-side').hidden = t.ver !== 'single';
  $('#tyrant-side-label').hidden = t.ver !== 'single';
  setSegmented('tyrant-side', 'side', t.side);
  if (t.ver === 'both') {
    $('#tyrant-slots').innerHTML = slotsGridHTML(
      [0, 1, 2].map(i => tyrantSelectHTML(i, SIDE_LABELS_F[i])).join(''),
      [3, 4, 5].map(i => tyrantSelectHTML(i, SIDE_LABELS_M[i - 3])).join(''),
      '父親側', '母親側');
  } else {
    const base = t.side === 'f' ? 0 : 3;
    const labels = t.side === 'f' ? SIDE_LABELS_F : SIDE_LABELS_M;
    $('#tyrant-slots').innerHTML = [0, 1, 2].map(i => tyrantSelectHTML(base + i, labels[i])).join('');
  }
  const required = tyrantRequiredIdxs();
  const selectedCount = required.filter(i => t.species[i] >= 0).length;
  $('#tyrant-count').textContent = ` ${selectedCount}／${required.length}選択済み`;
  $('#tyrant-reset').disabled = selectedCount === 0;
  const bonus0 = bonusValue(state.sharedBonus);
  const tyrantHeading = `<h2 class="result-heading"><span>${t.ver === 'both' ? '育成血統ランキング' : '子血統ランキング'}（全34血統）</span>`
    + (t.ver === 'single' ? '<span class="heading-note">固定値112＋指定3体との相性合計</span>' : '')
    + (bonus0 ? `<span class="heading-note">ボーナス+${fmt(bonus0)}込み</span>` : '') + '</h2>';
  if (selectedCount < required.length) {
    const missing = required.filter(i => t.species[i] < 0);
    const allLabels = [...SIDE_LABELS_F, ...SIDE_LABELS_M];
    $('#tyrant-results').innerHTML = tyrantHeading + emptyStateHTML(
      t.ver === 'both' ? '全枠を選択してください。' : '指定する3体を選択してください。',
      `あと${missing.length}枠（${missing.map(i => allLabels[i]).join('・')}）が未選択です。`
      + (t.ver === 'both'
        ? '6枠そろうと、相性値の高い順に子血統ランキングが表示されます。'
        : '3体そろうと、固定値112＋その3体との相性合計が高い順に子血統ランキングが表示されます。'));
    return;
  }
  const bonus = bonusValue(state.sharedBonus);
  const [f, ff, fm, m, mf, mm] = t.species;
  const rows = ALL_SPECIES.map(child => {
    if (t.ver === 'both') {
      const total = totalScore(child, f, ff, fm, m, mf, mm, bonus);
      const fatherSide = sideScore(child, f, ff, fm);
      const motherSide = sideScore(child, m, mf, mm);
      return { sp: child, value: total,
               detail: `父側${fmt(fatherSide)} + 母側${fmt(motherSide)} + 父×母${fmt(compat(f, m))} + 基礎224${bonus ? ` + ボーナス${fmt(bonus)}` : ''}` };
    }
    const base = t.side === 'f' ? 0 : 3;
    const [p, g1, g2] = [t.species[base], t.species[base + 1], t.species[base + 2]];
    const value = 112 + sideScore(child, p, g1, g2) + bonus;
    const labels = t.side === 'f' ? SIDE_LABELS_F : SIDE_LABELS_M;
    return { sp: child, value,
             detail: `子×${labels[0]}${fmt(compat(child, p))} + ${labels[1]}${fmt(gpContribution(child, p, g1))} + ${labels[2]}${fmt(gpContribution(child, p, g2))} + 固定値112${bonus ? ` + ボーナス${fmt(bonus)}` : ''}` };
  }).sort((a, b) => b.value - a.value || byDisplayOrder(a.sp, b.sp));
  $('#tyrant-results').innerHTML = tyrantHeading +
    '<div class="rank-list">' + rows.map((row, i) => `
      <div class="rank-row">${rankBadgeHTML(i, true)}${iconHTML(row.sp, 44)}
        <span class="rank-main"><span class="sp">${spName(row.sp)}</span><span class="detail">${row.detail}</span></span>
        <span class="rank-value"><span class="v">${fmt(row.value)}</span>${symbolHTML(row.value, t.ver === 'single')}</span></div>`).join('') + '</div>'
    + `<p class="result-note">${t.ver === 'both'
      ? '相性値は相性検索と同じ計算式です（基礎224＋子×父＋子×母＋父×母＋祖父母4枠の加算分＋ボーナス）。祖父母の加算分は「親との相性」と「子との相性」の小さい方です。'
      : '合計は「固定値112（基礎224の半分）＋子×指定した親＋祖父枠の加算分＋祖母枠の加算分＋ボーナス」です。祖父母の加算分は「指定した親との相性」と「子との相性」の小さい方です。ランク表示は父母相性を0とし、反対側も同じ値・同じボーナスと仮定した目安で、全体基準を2で割った値です（片側330〜♛王冠／307〜☆／245〜◎／187〜○／127.5〜△）。父母相性が付く分、実際の全体はその分高くなります。'}</p>`;
}

/* ---- 汎用検索 ---- */
function renderGeneralPicker() {
  const g = state.general;
  const selected = [...g.children];
  let html = `<div class="child-head"><div class="child-head-title">気に入っている子血統を選ぶ（複数選択）<span class="summary-note">${selected.length}血統選択中</span></div>
    <div class="child-head-btns">
      <button type="button" class="btn small${selected.length === 34 ? ' is-on-btn' : ''}" data-action="child-all">全選択</button>
      <button type="button" class="btn small" data-action="child-clear">選択を解除</button>
    </div></div>
    <div class="class-label">モン類でまとめて選択</div><div class="class-grid">`;
  for (const cls of D.classes) {
    const idxs = cls.species.map(s => SP_IDX[s]);
    const count = idxs.filter(i => g.children.has(i)).length;
    html += `<button type="button" class="class-btn${count === idxs.length ? ' is-on' : count ? ' is-partial' : ''}" data-action="child-class" data-class="${esc(cls.name)}"><span class="class-name">${esc(cls.name)}</span><span class="class-count">${count}/${idxs.length}種</span></button>`;
  }
  html += '</div><div class="child-grid">';
  for (const i of DISPLAY_ORDER) {
    html += `<button type="button" class="species-cell${g.children.has(i) ? ' is-on' : ''}" data-action="child-toggle" data-sp="${i}">${iconHTML(i, 32)}<span class="cell-name">${spName(i)}</span></button>`;
  }
  html += '</div>';
  $('#general-child-picker').innerHTML = html;
}
function valueChipsHTML(children, valueOf, reachAt, half, judged) {
  const judgeSet = judged && judged.length ? judged : children;
  const minValue = Math.min(...judgeSet.map(c => valueOf(c)));
  return '<div class="value-chips">' + children.map(c => {
    const v = valueOf(c);
    const isMin = judgeSet.includes(c) && v === minValue;
    return `<span class="value-chip${v >= reachAt ? ' reach' : ''}${isMin ? ' is-min' : ''}">${iconHTML(c, 24)}<span class="chip-sp">${spName(c)}</span><b>${fmt(v)}</b><span class="chip-rank">${rankSymbol(v, half)}</span>${isMin && children.length > 1 ? '<span class="min-label">最低</span>' : ''}</span>`;
  }).join('') + '</div>';
}
function renderGeneral() {
  const g = state.general;
  renderGeneralPicker();
  setSegmented('general-ver', 'ver', g.ver);
  setSegmented('general-judge', 'judge', g.judge);
  renderZan();
  const activeSlots = g.ver === 'single' ? g.slotsA : [...g.slotsA, ...g.slotsB];
  $('#general-bulk').innerHTML = bulkHTML('general-bulk', activeSlots);
  let slotsHtml = '';
  if (g.ver === 'single') {
    slotsHtml = `<div class="trio-slots"><div class="trio-parent">${slotHTML('general-a-0', g.slotsA[0], SIDE_LABELS_SINGLE[0], true)}</div>
      <div class="trio-gps">${slotHTML('general-a-1', g.slotsA[1], SIDE_LABELS_SINGLE[1], true)}${slotHTML('general-a-2', g.slotsA[2], SIDE_LABELS_SINGLE[2], true)}</div></div>`;
  } else {
    slotsHtml = slotsGridHTML(
      g.slotsA.map((slot, i) => slotHTML('general-a-' + i, slot, SIDE_LABELS_F[i], true)).join(''),
      g.slotsB.map((slot, i) => slotHTML('general-b-' + i, slot, SIDE_LABELS_M[i], true)).join(''),
      '父親側', '母親側');
  }
  $('#general-slots').innerHTML = slotsHtml;
  $('#general-slots-note').textContent = slotsNote(activeSlots, true);

  const selected = [...g.children].sort(byDisplayOrder);
  const bonus = bonusValue(state.sharedBonus);
  const poolsA = g.slotsA.map(slot => poolSpecies(slot, state.hand));
  const poolsB = g.slotsB.map(slot => poolSpecies(slot, state.hand));
  const needPools = g.ver === 'single' ? poolsA : [...poolsA, ...poolsB];
  const slotLabels = g.ver === 'single' ? SIDE_LABELS_SINGLE : SEARCH_LABELS;
  const headingFor = n => `<h2 class="result-heading"><span>組み合わせランキング（上位${n}組）</span>`
    + `<span class="heading-note">${g.ver === 'single' ? '片親3枠' : '両親6枠'}・${g.judge === 'min' ? '最低値優先' : '平均優先'}</span>`
    + (bonus ? `<span class="heading-note">ボーナス+${fmt(bonus)}込み</span>` : '') + '</h2>';
  // 空状態の優先順位・文言・ボタンはMuse版と同じ
  const noKind = activeSlots.findIndex(slot => slot.types.length === 0);
  const noColor = activeSlots.findIndex(slot => slot.colors.length === 0);
  const noCand = needPools.findIndex(pool => !pool.length);
  let empty = null;
  if (!state.hand.length) {
    empty = emptyStateHTML('手持ちがまだ登録されていません。',
      'オーラ色ごとに持っている種族とレア／ノーブル／ロードを登録すると、その中から組み合わせを探せます。',
      [{ action: 'go-hand', label: '手持ちを登録する' }]);
  } else if (!selected.length) {
    empty = emptyStateHTML('子血統を1つ以上選んでください。',
      '気に入っている血統を複数選ぶと、その全部に広く相性が取れる組み合わせを手持ちから探します。');
  } else if (noKind >= 0) {
    empty = emptyStateHTML(`${slotLabels[noKind]}枠の種別を1つ以上選んでください。`,
      'その枠をタップして「全種別」を押すか、レア／ノーブル／ロードを選んでください。');
  } else if (noColor >= 0) {
    empty = emptyStateHTML(`${slotLabels[noColor]}枠のオーラ色を1つ以上選んでください。`,
      'その枠をタップして「全色」を押すか、色を選んでください。');
  } else if (noCand >= 0) {
    empty = emptyStateHTML(`${slotLabels[noCand]}枠の条件に合う手持ちがありません。`,
      '条件のある枠をタップして色・種別を広げるか、下のボタンで全色・全種別に戻してください。',
      [{ action: 'general-reset-slots', label: '全色・全種別に戻す' }]);
  }
  if (empty) {
    $('#general-results').innerHTML = headingFor(0) + empty;
    g.lastResults = [];
    return;
  }
  const judged = judgedChildren(selected, state.zanExclude);
  // カード上部: 主指標は判定に合わせて最低値／平均を入れ替える（Muse版と同じ）。
  // 片親3枠では主・副ともランク記号付き、両親6枠では記号なし。
  const cardTop = (r, i, half) => {
    const primaryLabel = g.judge === 'min' ? '最低値' : '平均';
    const primary = (g.judge === 'min' ? r.min : r.avg) + bonus;
    const secondaryLabel = g.judge === 'min' ? '平均' : '最低値';
    const secondary = (g.judge === 'min' ? r.avg : r.min) + bonus;
    return `<div class="card-top">${rankBadgeHTML(i, true)}
      <span class="score-label">${primaryLabel}</span><span class="score">${fmt(primary)}</span>${half ? symbolHTML(primary, true) : ''}
      <span class="card-sub">${secondaryLabel} ${fmt(secondary)}${half ? ' ' + symbolHTML(secondary, true) : ''}</span></div>`;
  };
  const note = `<p class="result-note">同じ種族構成の組み合わせ（${g.ver === 'single' ? '祖父母2枠を入れ替えただけの構成' : '父母を入れ替えただけの構成も含む'}）は1組だけを表示しています。同じ手持ちは複数の枠で重複して使えます。`
    + (bonus
      ? `最低値・平均・子血統ごとの値にはボーナス+${fmt(bonus)}が含まれています。`
      : '共通秘伝・ノーブル星数を入力すると、最低値・平均・子血統ごとの値にボーナスが加算されます。')
    + (g.ver === 'single'
      ? '表示値には固定値112（基礎224の半分）が含まれています。ランク表示は父母相性を0とし、反対側も同じ値・同じボーナスと仮定した目安で、全体基準を2で割った値です（片側330〜♛王冠／307〜☆／245〜◎／187〜○／127.5〜△）。父母相性が付く分、実際の全体はその分高くなります。カードをタップすると、その組み合わせを片側（ノーブル側）として反対側（ロード側）の組み合わせを探せます。'
      : '')
    + '</p>';
  if (g.ver === 'single') {
    // ボーナスは全候補に同額乗るだけなので、検索結果はボーナスなしでキャッシュし表示時に足す
    const cacheKey = JSON.stringify(['single', judged, poolsA, g.judge]);
    if (g.cacheKey !== cacheKey) {
      g.cacheKey = cacheKey;
      g.cacheResults = generalSingle(judged, poolsA, 0, g.judge, 20);
    }
    const results = g.cacheResults;
    g.lastResults = results;
    $('#general-results').innerHTML = headingFor(results.length) +
      results.map((r, i) => `
      <div class="card tappable" data-action="general-card" data-index="${i}" role="button" tabindex="0">
        ${cardTop(r, i, true)}
        ${trioHTML(r, SIDE_LABELS_SINGLE)}
        ${valueChipsHTML(selected, c => 112 + sideScore(c, r.p, r.g1, r.g2) + bonus, 330, true, judged)}
        <span class="card-tap-footer">タップで反対側（ロード側）の組み合わせを探す →</span>
      </div>`).join('') + note;
  } else {
    const parentsFixed = g.slotsA[0].fixed >= 0 || g.slotsB[0].fixed >= 0;
    const cacheKey = JSON.stringify(['both', judged, poolsA, poolsB, g.judge, parentsFixed]);
    if (g.cacheKey !== cacheKey) {
      g.cacheKey = cacheKey;
      g.cacheResults = generalBoth(judged, poolsA, poolsB, 0, g.judge, parentsFixed, 20);
    }
    const results = g.cacheResults;
    g.lastResults = [];
    $('#general-results').innerHTML = headingFor(results.length) +
      results.map((r, i) => `
      <div class="card">
        ${cardTop(r, i, false)}
        <div class="family">
          ${familySideHTML(SIDE_LABELS_F, r.f, -1)}
          ${familySideHTML(SIDE_LABELS_M, r.m, -1)}
        </div>
        ${valueChipsHTML(selected, c => 224 + sideScore(c, r.f.p, r.f.g1, r.f.g2)
          + sideScore(c, r.m.p, r.m.g1, r.m.g2) + r.parentsCompat + bonus, 660, false, judged)}
      </div>`).join('') + note;
  }
}

/* ---- ロード側 ---- */
function renderLord() {
  const g = state.general;
  const fixed = g.lordFixed;
  if (!fixed) return;
  renderZan();
  renderBonus();
  const selected = fixed.children;
  const judged = judgedChildren(selected, state.zanExclude);
  $('#lord-fixed').innerHTML =
    '<div class="note-title">ノーブル側（固定）</div>' + trioHTML(fixed, SIDE_LABELS_SINGLE) +
    `<div class="lord-children"><span class="card-sub">子血統：</span>${selected.map(c => spWithIcon(c, 24)).join('')}</div>`;
  $('#lord-bulk').innerHTML = bulkHTML('lord-bulk', state.lordSlots);
  $('#lord-slots').innerHTML = `<div class="trio-slots"><div class="trio-parent">${slotHTML('lord-slot-0', state.lordSlots[0], SIDE_LABELS_SINGLE[0], true)}</div>
    <div class="trio-gps">${slotHTML('lord-slot-1', state.lordSlots[1], SIDE_LABELS_SINGLE[1], true)}${slotHTML('lord-slot-2', state.lordSlots[2], SIDE_LABELS_SINGLE[2], true)}</div></div>`;
  $('#lord-slots-note').textContent = slotsNote(state.lordSlots, true);

  const pools = state.lordSlots.map(slot => poolSpecies(slot, state.hand));
  if (!pools.every(p => p.length)) {
    const noKind = state.lordSlots.findIndex(slot => slot.types.length === 0);
    const noColor = state.lordSlots.findIndex(slot => slot.colors.length === 0);
    const noCand = pools.findIndex(pool => !pool.length);
    $('#lord-results').innerHTML =
      noKind >= 0
        ? emptyStateHTML(`${SIDE_LABELS_SINGLE[noKind]}枠の種別を1つ以上選んでください。`,
            'その枠をタップして「全種別」を押すか、レア／ノーブル／ロードを選んでください。')
      : noColor >= 0
        ? emptyStateHTML(`${SIDE_LABELS_SINGLE[noColor]}枠のオーラ色を1つ以上選んでください。`,
            'その枠をタップして「全色」を押すか、色を選んでください。')
      : emptyStateHTML(
            noCand >= 0
              ? `${SIDE_LABELS_SINGLE[noCand]}枠の条件に合う手持ちがありません。`
              : '枠ごとの条件に合う手持ちが不足していて、組み合わせが作れません。',
            '条件のある枠をタップして色・種別を広げるか、下のボタンで全色・全種別に戻してください。',
            [{ action: 'lord-reset-slots', label: '全色・全種別に戻す' }]);
    return;
  }
  const bonusTotal = bonusValue(state.sharedBonus) + bonusValue(state.lordBonus);
  // 汎用検索と同じく、検索結果はボーナスなしでキャッシュし表示時に足す
  const lordCacheKey = JSON.stringify([fixed.p, fixed.g1, fixed.g2, judged, pools]);
  if (g.lordCacheKey !== lordCacheKey) {
    g.lordCacheKey = lordCacheKey;
    g.lordCacheResults = lordSearch(fixed, judged, pools, 0, 'min', 20);
  }
  const results = g.lordCacheResults;
  $('#lord-results').innerHTML = results.map((r, i) => {
    const min = r.min + bonusTotal;
    const reach = judged.filter(c => 224 + sideScore(c, fixed.p, fixed.g1, fixed.g2)
      + sideScore(c, r.p, r.g1, r.g2) + r.parentsCompat + bonusTotal >= 660).length;
    const shortage = 660 - min;
    const shortageText = shortage <= 0
      ? '全血統で王冠到達'
      : `あと${fmt(shortage)}で全血統王冠（追加の共通III×${Math.ceil(shortage / 12.5)}個分）`;
    return `
    <div class="card">
      <div class="card-top">${rankBadgeHTML(i, true)}
        <span class="score-label">最低値</span><span class="score">${fmt(min)}</span>${symbolHTML(min, false)}
        <span class="card-sub">平均 ${fmt(r.avg + bonusTotal)}／王冠到達 ${reach}/${judged.length}血統</span></div>
      <div class="card-sub">${shortageText}／父母相性 ${fmt(r.parentsCompat)}（ノーブル側=${r.nobleIsFather ? '父' : '母'}）</div>
      ${trioHTML(r, SIDE_LABELS_SINGLE)}
      ${valueChipsHTML(selected, c => 224 + sideScore(c, fixed.p, fixed.g1, fixed.g2)
        + sideScore(c, r.p, r.g1, r.g2) + r.parentsCompat + bonusTotal, 660, false, judged)}
    </div>`;
  }).join('');
}
state.lordSlots = makeSlots(3);

/* ---- 手持ち登録 ---- */
function updateHandTabCount() {
  $('#hand-tab-count').textContent = `${state.hand.length}件`;
}
function renderHand() {
  updateHandTabCount();
  $('#hand-count').textContent = `${state.hand.length}件（有無のみ・個数なし）`;
  $('#hand-colors').innerHTML = D.colors.map((name, c) => {
    const count = state.hand.filter(e => e.color === c).length;
    return `<button type="button" class="hand-color${state.handColor === c ? ' is-on' : ''}" data-action="hand-color" data-color="${c}"><span class="hand-color-top">${dot(c)}${name}</span><span class="hand-color-count">${count}件</span></button>`;
  }).join('');
  let html = '<div class="hand-list">';
  for (const sp of DISPLAY_ORDER) {
    html += `<div class="hand-species">${iconHTML(sp, 36)}<span class="sp">${spName(sp)}</span><span class="hand-types">`;
    for (const t of ALL_TYPES) {
      const on = handHas(sp, state.handColor, t);
      html += `<button type="button" class="hand-type${on ? ' is-on' : ''}" data-action="hand-toggle" data-sp="${sp}" data-type="${t}">${on ? '✓ ' : ''}${D.types[t]}</button>`;
    }
    html += '</span></div>';
  }
  html += '</div>';
  $('#hand-grid').innerHTML = html;
}
function handExportData() {
  return {
    app: 'lmf-compat-web',
    version: 1,
    exportedAt: new Date().toISOString(),
    hand: state.hand
      .slice()
      .sort((a, b) => a.color - b.color || byDisplayOrder(a.sp, b.sp) || a.type - b.type)
      .map(e => ({ species: SP[e.sp], color: D.colors[e.color], type: D.types[e.type] })),
  };
}
function parseHandImport(obj) {
  const arr = Array.isArray(obj) ? obj : obj && obj.hand;
  if (!Array.isArray(arr)) throw new Error('hand配列がありません');
  const out = [];
  const seen = new Set();
  for (const e of arr) {
    const sp = typeof e.species === 'number' ? e.species : SP_IDX[e.species];
    const color = typeof e.color === 'number' ? e.color : D.colors.indexOf(e.color);
    const type = typeof e.type === 'number' ? e.type : D.types.indexOf(e.type);
    if (!SP[sp] || !D.colors[color] || !D.types[type]) {
      throw new Error(`読み取れない項目があります: ${JSON.stringify(e)}`);
    }
    const key = `${sp}-${color}-${type}`;
    if (!seen.has(key)) { seen.add(key); out.push({ sp, color, type }); }
  }
  return out;
}

/* ---- イベント ---- */
function slotsForScope(scope) {
  if (scope === 'search-bulk') return state.search.slots;
  if (scope.startsWith('search-slot-')) return [state.search.slots[+scope.slice(12)]];
  if (scope === 'general-bulk') {
    return state.general.ver === 'single' ? state.general.slotsA
      : [...state.general.slotsA, ...state.general.slotsB];
  }
  if (scope.startsWith('general-a-')) return [state.general.slotsA[+scope.slice(10)]];
  if (scope.startsWith('general-b-')) return [state.general.slotsB[+scope.slice(10)]];
  if (scope === 'lord-bulk') return state.lordSlots;
  if (scope.startsWith('lord-slot-')) return [state.lordSlots[+scope.slice(10)]];
  return [];
}
/* ---- 種族アイコンピッカー／枠シート ---- */
let pickerCallback = null;
let slotSheet = null; // {scope, label} 枠シート表示中のみ
let tyrantSheet = null; // {idx, label}
let filterSheet = null; // {scope} 一括絞り込み／相性順位の絞り込みシート表示中のみ（scope='ranking'は順位用）
let secretSheet = null; // 秘伝記録から選ぶシート表示中は候補payload配列
function speciesGridHTML(current, enabledSet, disabledNote) {
  return DISPLAY_ORDER.map(i => {
    const disabled = enabledSet && !enabledSet.has(i);
    const note = disabled ? `<span class="cell-note">${disabledNote}</span>`
      : i === current ? '<span class="cell-note is-current">現在の固定</span>' : '';
    return `<button type="button" class="species-cell${i === current ? ' is-on' : ''}" data-action="pick-species" data-sp="${i}" ${disabled ? 'disabled' : ''} aria-label="${esc(SP[i])}${disabled ? '（' + disabledNote + '）' : ''}">${iconHTML(i, 40)}<span class="cell-name">${spName(i)}</span>${note}</button>`;
  }).join('');
}
function showPicker() {
  $('#picker-grid').hidden = false;
  $('#species-picker').hidden = false;
  document.body.classList.add('picker-open');
}
function openSpeciesPicker(title, current, allowNone, callback) {
  pickerCallback = callback;
  slotSheet = null;
  tyrantSheet = null;
  filterSheet = null;
  secretSheet = null;
  $('#picker-title').textContent = title;
  $('#picker-filters').innerHTML = '';
  $('#picker-reset').hidden = true;
  $('#picker-none').hidden = !allowNone;
  $('#picker-none').classList.toggle('is-on', current < 0);
  $('#picker-grid').innerHTML = speciesGridHTML(current, null, '');
  showPicker();
}
/* 枠シート: 種別→オーラ色→種族で固定。色・種別は即適用でシートは開いたまま、
   種族タップで即固定して閉じる（Muse版 SlotPickerSheet と同じ）。 */
function slotSheetEntries(scope) {
  if (scope.startsWith('search-')) return entriesForMode(state.search.mode);
  return state.hand;
}
function renderSlotSheet() {
  const { scope, label } = slotSheet;
  const slot = slotsForScope(scope)[0];
  const entries = slotSheetEntries(scope);
  const isImpl = scope.startsWith('search-') && state.search.mode === 'impl';
  $('#picker-title').textContent = `${label}の条件・固定`;
  $('#picker-none').hidden = true;
  const reset = $('#picker-reset');
  reset.hidden = false;
  reset.textContent = entries ? '指定なし・全色／全種別に戻す' : '指定なしに戻す';
  if (!entries) {
    $('#picker-filters').innerHTML = '<div class="chip-label">種族を選ぶ</div>';
    $('#picker-grid').innerHTML = speciesGridHTML(slot.fixed, null, '');
    return;
  }
  const matched = entries.filter(e => slot.colors.includes(e.color) && slot.types.includes(e.type));
  const matchedSpecies = new Set(matched.map(e => e.sp));
  const countText = isImpl
    ? `条件に合う実装の組み合わせ ${matched.length}通り・${matchedSpecies.size}種族`
    : `条件に合う手持ち ${matched.length}件・${matchedSpecies.size}種族`;
  $('#picker-filters').innerHTML =
    `<div class="sheet-filter-head"><span class="chip-label">その枠の種別（複数選択可）</span><span class="sheet-count">${countText}</span></div>`
    + filterRowHTML('sheet', 'type', slot.types).replace('<div class="chip-label">種別</div>', '')
    + '<div class="chip-label sheet-color-label">その枠のオーラ色（複数選択可）</div>'
    + filterRowHTML('sheet', 'color', slot.colors).replace('<div class="chip-label">オーラ色</div>', '')
    + '<div class="chip-label sheet-color-label">種族で固定</div>';
  $('#picker-grid').innerHTML = speciesGridHTML(slot.fixed, matchedSpecies,
    isImpl ? '条件に合う実装なし' : '条件に合う手持ちなし');
}
function openSlotSheet(scope, label) {
  pickerCallback = null;
  tyrantSheet = null;
  filterSheet = null;
  secretSheet = null;
  slotSheet = { scope, label };
  renderSlotSheet();
  showPicker();
  $('.picker-sheet').scrollTop = 0;
}
function openTyrantSheet(idx, label) {
  pickerCallback = null;
  slotSheet = null;
  filterSheet = null;
  secretSheet = null;
  tyrantSheet = { idx, label };
  $('#picker-title').textContent = `${label}の種族を選ぶ`;
  $('#picker-filters').innerHTML = '<div class="chip-label">種族を選ぶ</div>';
  $('#picker-none').hidden = true;
  $('#picker-reset').hidden = true;
  $('#picker-grid').innerHTML = speciesGridHTML(state.tyrant.species[idx], null, '');
  showPicker();
  $('.picker-sheet').scrollTop = 0;
}
/* 一括絞り込み／相性順位の絞り込みシート: 種別→オーラ色。選んだ時点で即適用し
   シートは開いたまま。一括は全枠へ適用され、そのあと枠ごとに個別変更でき、
   もう一度一括を変えるとその種別／色は全枠上書きされる（種族固定は残る）。 */
function renderFilterSheet() {
  const scope = filterSheet.scope;
  const isRanking = scope === 'ranking';
  let types, colors, note;
  if (isRanking) {
    types = state.ranking.types;
    colors = state.ranking.colors;
    note = '選んだ時点でランキングに反映されます';
  } else {
    const slots = slotsForScope(scope);
    types = commonSelection(slots, 'type');
    colors = commonSelection(slots, 'color');
    note = (!types || !colors)
      ? '枠ごとに異なります。選ぶと全枠にまとめて適用されます'
      : '選んだ時点で全枠に適用されます。そのあと枠ごとに個別変更できます';
  }
  $('#picker-title').textContent = isRanking ? '手持ちの絞り込み' : '一括絞り込み（全枠まとめて）';
  $('#picker-none').hidden = true;
  const reset = $('#picker-reset');
  reset.hidden = false;
  reset.textContent = '全色／全種別に戻す';
  $('#picker-filters').innerHTML =
    `<p class="hint sheet-note">${note}</p>`
    + '<div class="chip-label">種別（複数選択可）</div>'
    + filterRowHTML(scope, 'type', types || []).replace('<div class="chip-label">種別</div>', '')
    + '<div class="chip-label sheet-color-label">オーラ色（複数選択可）</div>'
    + filterRowHTML(scope, 'color', colors || []).replace('<div class="chip-label">オーラ色</div>', '');
  $('#picker-grid').innerHTML = '';
  $('#picker-grid').hidden = true;
}
function openFilterSheet(scope) {
  pickerCallback = null;
  slotSheet = null;
  tyrantSheet = null;
  secretSheet = null;
  filterSheet = { scope };
  renderFilterSheet();
  showPicker();
  $('#picker-grid').hidden = true;
  $('.picker-sheet').scrollTop = 0;
}

/* 秘伝記録から選ぶシート: 個体（ロード記録含む）一覧。選ぶと片側3枠＋ボーナスが入る。 */
function openSecretSheet() {
  pickerCallback = null;
  slotSheet = null;
  tyrantSheet = null;
  filterSheet = null;
  secretSheet = loadSecretRecords();
  $('#picker-title').textContent = '秘伝記録から選ぶ';
  $('#picker-none').hidden = true;
  $('#picker-reset').hidden = true;
  if (!secretSheet.length) {
    $('#picker-filters').innerHTML = '<p class="hint sheet-note">秘伝記録にまだ個体がありません。先に秘伝記録で登録してください。</p>'
      + '<a class="btn small secret-go-link" href="../secret/">秘伝記録を開く</a>';
  } else {
    $('#picker-filters').innerHTML = '<p class="hint sheet-note">選ぶと、その個体の血統3つ（本人・伝授元2体）が父側3枠に固定され、共通秘伝と星数がボーナスに入ります。</p>'
      + '<div class="secret-pick-list">' + secretSheet.map((p, i) => {
        const sp = p.species.map(name => SP_IDX[name] != null ? spWithIcon(SP_IDX[name], 24) : '<span class="sp-name">？</span>').join('<span class="secret-pick-x">×</span>');
        const stars = `共通Ⅲ${p.common3}・共通Ⅱ${p.common2}・ノーブル★${p.nobleStars}` + (p.lordStars ? `・ロード★${p.lordStars}` : '');
        return `<button type="button" class="secret-pick-row" data-action="pick-secret" data-index="${i}">
          <span class="secret-pick-main"><span class="secret-pick-name">${esc(p.name)}${p.totalPower ? `<span class="secret-pick-power">${Number(p.totalPower).toLocaleString('ja-JP')}</span>` : ''}${p.isLord ? '<span class="est">ロード</span>' : ''}</span>
          <span class="secret-pick-sp">${sp}</span></span>
          <span class="secret-pick-sub">${stars}</span></button>`;
      }).join('') + '</div>';
  }
  $('#picker-grid').innerHTML = '';
  $('#picker-grid').hidden = true;
  showPicker();
  $('#picker-grid').hidden = true;
  $('.picker-sheet').scrollTop = 0;
}
function closeSpeciesPicker() {
  $('#species-picker').hidden = true;
  document.body.classList.remove('picker-open');
  pickerCallback = null;
  slotSheet = null;
  tyrantSheet = null;
  filterSheet = null;
  secretSheet = null;
}
function renderActive() {
  renderBonus();
  if (state.tab === 'search') renderSearch();
  else if (state.tab === 'ranking') renderRanking();
  else if (state.tab === 'tyrant') renderTyrant();
  else if (state.tab === 'general') {
    if (state.general.lordFixed && !$('#lord-main').hidden) renderLord();
    else renderGeneral();
  } else if (state.tab === 'hand') renderHand();
}
function switchTab(tab) {
  state.scroll[state.tab] = window.scrollY;
  state.tab = tab;
  for (const btn of $$('#tabs .tab')) btn.classList.toggle('is-active', btn.dataset.tab === tab);
  for (const panel of $$('.panel')) panel.classList.toggle('is-active', panel.id === 'panel-' + tab);
  renderActive();
  window.scrollTo(0, state.scroll[tab] || 0);
}

document.addEventListener('click', ev => {
  const tabBtn = ev.target.closest('#tabs .tab');
  if (tabBtn) { switchTab(tabBtn.dataset.tab); return; }

  const seg = ev.target.closest('.segmented button');
  if (seg && !seg.dataset.action) {
    const id = seg.parentElement.id;
    if (id === 'search-mode') { state.search.mode = seg.dataset.mode; saveSettings(); renderSearch(); }
    else if (id === 'ranking-direction') { state.ranking.dir = seg.dataset.dir; renderRanking(); }
    else if (id === 'ranking-target') { state.ranking.target = seg.dataset.target; renderRanking(); }
    else if (id === 'ranking-order') { state.ranking.order = seg.dataset.order; renderRanking(); }
    else if (id === 'tyrant-ver') { state.tyrant.ver = seg.dataset.ver; renderTyrant(); }
    else if (id === 'tyrant-side') { state.tyrant.side = seg.dataset.side; renderTyrant(); }
    else if (id === 'general-ver') { state.general.ver = seg.dataset.ver; renderGeneral(); }
    else if (id === 'general-judge') { state.general.judge = seg.dataset.judge; renderGeneral(); }
    return;
  }

  const el = ev.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;

  if (action === 'pick-search-child') {
    openSpeciesPicker('育てたい種族を選ぶ', state.search.child, false, sp => {
      // 育てたい種族（相性検索）と基準種族（相性順位）は共通
      state.search.child = sp; state.ranking.base = sp; renderSearch();
    });
  } else if (action === 'ranking-base') {
    state.search.child = +el.dataset.sp;
    state.ranking.base = +el.dataset.sp;
    renderRanking();
  } else if (action === 'go-hand') {
    switchTab('hand');
  } else if (action === 'search-reset-slots') {
    clearSlotConditions(state.search.slots);
    renderSearch();
  } else if (action === 'general-reset-slots') {
    const slots = state.general.ver === 'single' ? state.general.slotsA
      : [...state.general.slotsA, ...state.general.slotsB];
    clearSlotConditions(slots);
    renderGeneral();
  } else if (action === 'lord-reset-slots') {
    clearSlotConditions(state.lordSlots);
    renderLord();
  } else if (action === 'ranking-reset-filter') {
    state.ranking.colors = ALL_COLORS.slice();
    state.ranking.types = ALL_TYPES.slice();
    renderRanking();
  } else if (action === 'open-secret') {
    openSecretSheet();
  } else if (action === 'pick-secret') {
    const p = secretSheet && secretSheet[+el.dataset.index];
    closeSpeciesPicker();
    if (p && applySecretPayload(p)) {
      renderActive();
      window.scrollTo(0, 0);
    }
  } else if (action === 'open-slot') {
    openSlotSheet(el.dataset.scope, el.dataset.label);
  } else if (action === 'open-bulk') {
    openFilterSheet(el.dataset.scope);
  } else if (action === 'open-tyrant') {
    openTyrantSheet(+el.dataset.idx, el.dataset.label);
  } else if (action === 'pick-species') {
    const sp = +el.dataset.sp;
    if (slotSheet) {
      const pickedSlot = slotsForScope(slotSheet.scope)[0];
      pickedSlot.fixed = sp;
      pickedSlot.force = false; // 手で選び直したら通常の固定に戻す
      closeSpeciesPicker();
      renderActive();
    } else if (tyrantSheet) {
      state.tyrant.species[tyrantSheet.idx] = sp;
      closeSpeciesPicker();
      renderTyrant();
    } else {
      const cb = pickerCallback;
      closeSpeciesPicker();
      if (cb) cb(sp);
    }
  } else if (action === 'pick-none') {
    const cb = pickerCallback;
    closeSpeciesPicker();
    if (cb) cb(-1);
  } else if (action === 'pick-reset') {
    if (filterSheet) {
      if (filterSheet.scope === 'ranking') {
        state.ranking.colors = ALL_COLORS.slice();
        state.ranking.types = ALL_TYPES.slice();
      } else {
        for (const slot of slotsForScope(filterSheet.scope)) {
          slot.colors = ALL_COLORS.slice();
          slot.types = ALL_TYPES.slice(); // 種族固定は残る
        }
      }
      renderActive();
      renderFilterSheet();
    } else if (slotSheet) {
      const slot = slotsForScope(slotSheet.scope)[0];
      slot.fixed = -1;
      slot.force = false;
      slot.colors = ALL_COLORS.slice();
      slot.types = ALL_TYPES.slice();
      closeSpeciesPicker();
      renderActive();
    }
  } else if (action === 'pick-close') {
    closeSpeciesPicker();
  } else if (action === 'filter') {
    const scope = el.dataset.scope, kind = el.dataset.kind, value = +el.dataset.value;
    const allValues = kind === 'color' ? ALL_COLORS : ALL_TYPES;
    const key = kind === 'color' ? 'colors' : 'types';
    if (scope === 'sheet' && slotSheet) {
      const slot = slotsForScope(slotSheet.scope)[0];
      slot[key] = applyFilterTap(slot[key], value, allValues);
      const sheetEl = $('.picker-sheet');
      const scroll = sheetEl.scrollTop;
      renderActive();
      renderSlotSheet();
      sheetEl.scrollTop = scroll;
    } else if (scope === 'ranking') {
      state.ranking[key] = applyFilterTap(state.ranking[key], value, allValues);
      renderRanking();
      if (filterSheet) renderFilterSheet();
    } else if (scope.endsWith('-bulk')) {
      const slots = slotsForScope(scope);
      const common = commonSelection(slots, kind);
      const next = applyFilterTap(common || [], value, allValues);
      for (const slot of slots) slot[key] = next.slice(); // 種族固定は残る
      renderActive();
      if (filterSheet) renderFilterSheet();
    } else {
      const slot = slotsForScope(scope)[0];
      slot[key] = applyFilterTap(slot[key], value, allValues);
      renderActive();
    }
  } else if (action === 'clear-slot') {
    const slot = slotsForScope(el.dataset.scope)[0];
    slot.fixed = -1;
    slot.force = false;
    slot.colors = ALL_COLORS.slice();
    slot.types = ALL_TYPES.slice();
    renderActive();
  } else if (action === 'bonus') {
    const b = el.dataset.scope === 'lord' ? state.lordBonus : state.sharedBonus;
    const max = el.dataset.key === 'noble' ? 36 : 20;
    b[el.dataset.key] = Math.max(0, Math.min(max, b[el.dataset.key] + (+el.dataset.delta)));
    renderActive();
  } else if (action === 'zan') {
    state.zanExclude = el.dataset.value === 'exclude';
    renderActive();
  } else if (action === 'rank-select') {
    const sp = +el.dataset.sp;
    if (state.ranking.selected === sp) {
      const sub = document.getElementById('ranking-sub');
      if (sub) sub.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      state.ranking.selected = sp;
      renderRanking();
      const head = document.getElementById('ranking-sub-head');
      if (head) head.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } else if (action === 'rank-submode') {
    state.ranking.subMode = el.dataset.mode;
    renderRanking();
  } else if (action === 'rank-close') {
    state.ranking.selected = -1;
    renderRanking();
    const res = document.getElementById('ranking-results');
    if (res) res.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (action === 'child-all') {
    const g = state.general;
    g.children = g.children.size === 34 ? new Set() : new Set(ALL_SPECIES);
    renderGeneral();
  } else if (action === 'child-clear') {
    state.general.children = new Set();
    renderGeneral();
  } else if (action === 'child-class') {
    const g = state.general;
    const cls = D.classes.find(c => c.name === el.dataset.class);
    const idxs = cls.species.map(s => SP_IDX[s]);
    if (g.children.size === 34) {
      g.children = new Set(idxs);
    } else if (idxs.every(i => g.children.has(i))) {
      for (const i of idxs) g.children.delete(i);
    } else {
      for (const i of idxs) g.children.add(i);
    }
    renderGeneral();
  } else if (action === 'child-toggle') {
    const g = state.general;
    const sp = +el.dataset.sp;
    if (g.children.size === 34) g.children = new Set([sp]);
    else if (g.children.has(sp)) g.children.delete(sp);
    else g.children.add(sp);
    renderGeneral();
  } else if (action === 'general-card') {
    const r = state.general.lastResults[+el.dataset.index];
    if (!r) return;
    state.general.lordFixed = {
      p: r.p, g1: r.g1, g2: r.g2,
      children: [...state.general.children].sort(byDisplayOrder),
    };
    state.general.scrollBeforeLord = window.scrollY;
    $('#general-main').hidden = true;
    $('#lord-main').hidden = false;
    renderLord();
    window.scrollTo(0, 0);
  } else if (action === 'hand-color') {
    state.handColor = +el.dataset.color;
    renderHand();
  } else if (action === 'hand-toggle') {
    const sp = +el.dataset.sp, type = +el.dataset.type, color = state.handColor;
    if (handHas(sp, color, type)) {
      state.hand = state.hand.filter(e => !(e.sp === sp && e.color === color && e.type === type));
    } else {
      state.hand.push({ sp, color, type });
    }
    saveHand();
    renderHand();
  }
});

$('#species-picker').addEventListener('click', ev => {
  if (ev.target.id === 'species-picker') closeSpeciesPicker();
});
document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && !$('#species-picker').hidden) closeSpeciesPicker();
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.dataset
      && ['general-card', 'open-slot', 'open-tyrant'].includes(ev.target.dataset.action)) {
    ev.preventDefault();
    ev.target.click();
  }
});

document.addEventListener('change', ev => {
  const el = ev.target;
  if (el.id === 'hand-import') {
    const file = el.files && el.files[0];
    if (!file) return;
    file.text().then(text => {
      const entries = parseHandImport(JSON.parse(text));
      if (state.hand.length && !confirm(`現在の手持ち${state.hand.length}件を、読み込む${entries.length}件で置き換えますか？`)) return;
      state.hand = entries;
      saveHand();
      renderHand();
      $('#hand-io-note').textContent = `${entries.length}件を読み込みました。`;
    }).catch(err => {
      $('#hand-io-note').textContent = '読み込みに失敗しました: ' + err.message;
    }).finally(() => { el.value = ''; });
  }
});

function clearSlotConditions(slots) {
  for (const slot of slots) {
    slot.fixed = -1;
    slot.force = false;
    slot.colors = ALL_COLORS.slice();
    slot.types = ALL_TYPES.slice();
  }
}
$('#search-clear-fixed').addEventListener('click', () => {
  clearSlotConditions(state.search.slots);
  renderSearch();
});
$('#search-swap-parents').addEventListener('click', () => {
  const s = state.search.slots;
  state.search.slots = [s[3], s[4], s[5], s[0], s[1], s[2]];
  renderSearch();
});
$('#general-clear-fixed').addEventListener('click', () => {
  clearSlotConditions([...state.general.slotsA, ...state.general.slotsB]);
  renderGeneral();
});
$('#lord-clear-fixed').addEventListener('click', () => {
  clearSlotConditions(state.lordSlots);
  renderLord();
});
/* リセットは表示中verの必須枠だけを未選択に戻す（Muse版と同じ）。
   片親verでは反対側の選択を残し、版・指定する側・共通ボーナスも保持する。 */
$('#tyrant-reset').addEventListener('click', () => {
  for (const i of tyrantRequiredIdxs()) state.tyrant.species[i] = -1;
  renderTyrant();
});
const lordBack = () => {
  $('#lord-main').hidden = true;
  $('#general-main').hidden = false;
  renderGeneral();
  window.scrollTo(0, state.general.scrollBeforeLord || 0);
};
$('#lord-back').addEventListener('click', lordBack);
$('#lord-back-bottom').addEventListener('click', lordBack);
$('#hand-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(handExportData(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'lmf-hand.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  $('#hand-io-note').textContent = `${state.hand.length}件を書き出しました。`;
});
$('#hand-clear').addEventListener('click', () => {
  if (!state.hand.length) return;
  if (!confirm(`手持ち${state.hand.length}件をすべて削除しますか？`)) return;
  state.hand = [];
  saveHand();
  renderHand();
  $('#hand-io-note').textContent = '手持ちを全削除しました。';
});

/* ---- 初期化 ---- */
loadHand();
loadSettings();
consumeSecretHandoff();
updateHandTabCount();
renderBonus();
renderZan();
renderSearch();
}
