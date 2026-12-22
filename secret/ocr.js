// LINEモンスターファーム 秘伝記録アプリ WEB独立版 - スクリーンショット読み取りコア
// 方式: カード行バンド検出(背景クリーム色との差) + カテゴリ色判定 + 星ピクセル判定
//       + Tesseract.js OCR(日本語) + 既知秘伝名辞書とのあいまい照合
// 画像は {width, height, data:Uint8ClampedArray(RGBA)} 形式で受け取るため、
// ブラウザ(Canvas ImageData)とNode(検証用)の両方で同じコードが動く。
(function (global) {
  'use strict';

  function px(img, x, y) {
    x = Math.max(0, Math.min(img.width - 1, x | 0));
    y = Math.max(0, Math.min(img.height - 1, y | 0));
    var i = (y * img.width + x) * 4;
    return [img.data[i], img.data[i + 1], img.data[i + 2]];
  }
  function isCream(c) { return c[0] > 240 && c[1] > 232 && c[2] > 190 && c[2] < 235 && c[0] - c[2] > 15; }

  // カード列の候補レイアウト(幅921基準)。詳細画面と秘伝一覧で列位置が違う
  var LAYOUTS = [
    { name: 'detail', cols: [[44, 300], [312, 568], [580, 836]], pitch: 111.5 },
    { name: 'list', cols: [[140, 360], [372, 592], [604, 824]], pitch: 91.5 }
  ];

  function starsOf(img, card) {
    var cx = (card.x0 + card.x1) / 2, w = card.x1 - card.x0, h = card.y1 - card.y0;
    var y = Math.round(card.y1 - h * 0.10);
    var out = [];
    [-0.145, 0, 0.145].forEach(function (dx) {
      var yr = 0, pk = 0, gy = 0;
      for (var yy = y - 6; yy < y + 6; yy++) for (var xx = Math.round(cx + dx * w) - 8; xx < cx + dx * w + 8; xx++) {
        var c = px(img, xx, yy), r = c[0], g = c[1], b = c[2];
        if (r > 200 && g > 150 && g < 220 && b < 110) yr++;                    // 黄
        else if (r > 235 && g > 70 && g < 160 && b > 140) pk++;                 // ピンク
        else if (Math.abs(r - g) < 18 && Math.abs(g - b) < 18 && r > 140 && r < 225) gy++; // 灰
      }
      out.push(yr > 65 && yr >= pk ? 'Y' : pk > 25 ? 'P' : gy > 10 ? '.' : '?');
    });
    var Y = out.filter(function (c) { return c === 'Y'; }).length;
    var P = out.filter(function (c) { return c === 'P'; }).length;
    var pattern = out.join('');
    // 実測対応: Y..=1, YY.=2, YYY=3, PYY=4, PPY=5, PPP=6
    var rank = P ? P + 3 : Y;
    var valid = ['Y..', 'YY.', 'YYY', 'PYY', 'PPY', 'PPP'];
    return { pattern: pattern, rank: rank, ambiguous: valid.indexOf(pattern) < 0 };
  }

  // カテゴリ色判定: カード上部帯の平均色 → HSV分類
  // 戻り値は色グループ名。同色で区別できない組(大会/EXトレ、ボスモン/ソロモン)はまとめる
  function categoryGroupOf(img, card) {
    var r = 0, g = 0, b = 0, n = 0;
    var y0 = card.y0 + Math.round((card.y1 - card.y0) * 0.08);
    var y1 = card.y0 + Math.round((card.y1 - card.y0) * 0.3);
    for (var y = y0; y < y1; y += 2) for (var x = card.x0 + 8; x < card.x1 - 8; x += 2) {
      var c = px(img, x, y);
      var mx = Math.max(c[0], c[1], c[2]), mn = Math.min(c[0], c[1], c[2]);
      if (mx - mn < 25) continue; // 無彩色(文字・白地)は除外
      r += c[0]; g += c[1]; b += c[2]; n++;
    }
    if (n < 50) return '大会/EXトレ';
    r /= n; g /= n; b /= n;
    var mx2 = Math.max(r, g, b), mn2 = Math.min(r, g, b), d = mx2 - mn2, h = 0;
    if (d > 0) {
      if (mx2 === r) h = ((g - b) / d) % 6; else if (mx2 === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    var sat = d / mx2;
    if (b > r + 25 && b > g + 10) return sat > 0.45 ? 'ノーブル' : 'ステータス';
    if (g > r + 15 && g > b + 15) return h > 130 ? '称号' : '適性';
    if (r > b + 40 && g > b + 20 && r > g + 25) return 'ボスモン/ソロモン';
    if (r > b + 25 && g > b + 25) return 'ノラモン';
    if (r > g + 15 && r > b + 15) return '技';
    if (b > r && r > g) return 'モン類';
    return '不明';
  }

  function detectCards(img) {
    var W = img.width, s = W / 921, best = null;
    LAYOUTS.forEach(function (lay) {
      var cols = lay.cols.map(function (c) { return [Math.round(c[0] * s), Math.round(c[1] * s)]; });
      var cards = [], partials = [];
      cols.forEach(function (col) {
        var a = col[0], b = col[1];
        var rowScore = new Array(img.height).fill(0);
        for (var y = 0; y < img.height; y++) {
          var n = 0, tot = 0;
          for (var x = a; x < b; x += 3) { tot++; if (!isCream(px(img, x, y))) n++; }
          rowScore[y] = n / tot;
        }
        var start = -1;
        for (var yy = 0; yy <= img.height; yy++) {
          var on = yy < img.height && rowScore[yy] > 0.5;
          if (on && start < 0) start = yy;
          if (!on && start >= 0) {
            var hgt = (yy - start) / s;
            if (hgt >= 68 && hgt <= 125) cards.push({ x0: a, x1: b, y0: start, y1: yy - 1, layout: lay.name });
            else if (hgt >= 18 && hgt < 68) partials.push({ x0: a, x1: b, y0: start, y1: yy - 1 });
            start = -1;
          }
        }
      });
      // 格子補完: 星が読めた強い行をセクションに分け、期待ピッチで欠けたセルだけ補う
      var strong = cards.filter(function (c) { var st = starsOf(img, c); return !st.pattern.includes('?') && st.rank > 0; });
      if (strong.length >= 3) {
        var pitch = lay.pitch * s;
        var heights = strong.map(function (c) { return c.y1 - c.y0; }).sort(function (a, b) { return a - b; });
        var hgt2 = heights[Math.floor(heights.length / 2)];
        var rows = Array.from(new Set(strong.map(function (c) { return c.y0; }))).sort(function (a, b) { return a - b; });
        var clusters = [], cur = [rows[0]];
        for (var i = 1; i < rows.length; i++) {
          if (rows[i] - rows[i - 1] > pitch * 1.6) { clusters.push(cur); cur = []; }
          cur.push(rows[i]);
        }
        clusters.push(cur);
        clusters.forEach(function (cl) {
          for (var y0 = cl[0]; y0 <= cl[cl.length - 1] + 2; y0 += pitch) {
            cols.forEach(function (col) {
              var a = col[0], b = col[1];
              if (cards.some(function (c) { return c.x0 === a && Math.abs(c.y0 - y0) < pitch * 0.4; })) return;
              var cell = { x0: a, x1: b, y0: Math.round(y0), y1: Math.round(y0 + hgt2), layout: lay.name, inferred: true };
              var n = 0, tot = 0;
              for (var y = cell.y0; y <= cell.y1; y += 3) for (var x = a; x < b; x += 3) { tot++; if (!isCream(px(img, x, y))) n++; }
              var st = starsOf(img, cell);
              if (n / tot > 0.45 || (!st.pattern.includes('?') && st.rank > 0)) cards.push(cell);
            });
          }
        });
      }
      cards.sort(function (p, q) { return (Math.round(p.y0 / 40) - Math.round(q.y0 / 40)) || p.x0 - q.x0; });
      var quality = cards.filter(function (c) { var st = starsOf(img, c); return !st.pattern.includes('?') && st.rank > 0; }).length;
      // 見切れ判定: 最後の完全な行より下に、途切れたカード帯があるか
      var lastY1 = cards.length ? Math.max.apply(null, cards.map(function (c) { return c.y1; })) : 0;
      var firstY0 = cards.length ? Math.min.apply(null, cards.map(function (c) { return c.y0; })) : img.height;
      // 見切れ行は最後の完全な行のすぐ下(行間ぶん)に、複数列で頭が揃って現れる
      var bottomPartials = partials.filter(function (p) {
        return p.y0 >= lastY1 - 4 * s && p.y0 - lastY1 < 45 * s && p.y0 < img.height * 0.92;
      });
      var partialBottom = bottomPartials.some(function (p) {
        return bottomPartials.filter(function (q) { return q.x0 !== p.x0 && Math.abs(q.y0 - p.y0) < 5 * s; }).length >= 1;
      });
      var partialTop = partials.some(function (p) { return p.y1 < firstY0 + 10 * s && p.y1 > img.height * 0.08; });
      if (!best || quality > best.quality) {
        best = { layout: lay.name, cards: cards, quality: quality, partialBottom: partialBottom, partialTop: partialTop };
      }
    });
    return best;
  }

  // 伝授元/本人の名前帯(濃い茶色の横帯)を検出する
  function isBandBrown(c) { return c[0] > 55 && c[0] < 130 && c[1] > 30 && c[1] < 85 && c[2] < 55 && c[0] > c[1] + 18 && c[1] > c[2] + 8; }
  function detectBands(img) {
    var W = img.width, H = img.height, s = W / 921;
    var x0 = Math.round(W * 0.24), x1 = Math.round(W * 0.88);
    var bands = [], start = -1;
    for (var y = 0; y <= H; y++) {
      var on = false;
      if (y < H) {
        var n = 0, tot = 0;
        for (var x = x0; x < x1; x += 4) { tot++; if (isBandBrown(px(img, x, y))) n++; }
        on = n / tot > 0.72;
      }
      if (on && start < 0) start = y;
      if (!on && start >= 0) {
        var h = (y - start) / s;
        if (h >= 26 && h <= 75) bands.push({ y0: start, y1: y - 1 });
        start = -1;
      }
    }
    // 帯の左上に「伝授元」ラベル(濃い文字)があるか
    bands.forEach(function (band) {
      var n = 0, tot = 0;
      var ly0 = Math.round(band.y0 - 48 * s), ly1 = Math.round(band.y0 - 6 * s);
      var lx0 = Math.round(W * 0.185), lx1 = Math.round(W * 0.30);
      for (var y = Math.max(0, ly0); y < ly1; y += 2) for (var x = lx0; x < lx1; x += 2) {
        tot++; var c = px(img, x, y);
        if (c[0] < 120 && c[1] < 95 && c[2] < 70) n++;
      }
      band.hasSourceLabel = tot > 0 && n / tot > 0.04;
    });
    return bands;
  }

  // 名前帯の左にある丸い顔アイコンの矩形(画像座標)。本人のアイコンは伝授元より大きい
  // 座標は幅921基準の実測: 本人 中心(114, 帯上端+2) 半径52 / 伝授元 中心(143, 帯上端+5) 半径35
  function bandIconRect(img, band) {
    var s = img.width / 921;
    var spec = band.hasSourceLabel
      ? { cx: 143, cyOff: 5, r: 35 }
      : { cx: 114, cyOff: 2, r: 52 };
    return {
      x0: Math.round((spec.cx - spec.r) * s),
      y0: Math.round(band.y0 + (spec.cyOff - spec.r) * s),
      x1: Math.round((spec.cx + spec.r) * s),
      y1: Math.round(band.y0 + (spec.cyOff + spec.r) * s),
      cx: Math.round(spec.cx * s),
      cy: Math.round(band.y0 + spec.cyOff * s),
      r: Math.round(spec.r * s)
    };
  }

  // スクロールバーのつまみ位置(下まで来ているか)。右端の細い列を見る
  function scrollbarInfo(img) {
    var W = img.width, H = img.height;
    var x = Math.round(W * 0.962);
    var thumbTop = -1, thumbBottom = -1;
    for (var y = Math.round(H * 0.1); y < H * 0.95; y++) {
      var c = px(img, x, y);
      var dark = c[0] > 90 && c[0] < 175 && Math.abs(c[0] - c[1]) < 35 && Math.abs(c[1] - c[2]) < 35;
      if (dark) { if (thumbTop < 0) thumbTop = y; thumbBottom = y; }
    }
    if (thumbTop < 0) return null;
    return { topRatio: thumbTop / H, bottomRatio: thumbBottom / H };
  }

  // OCR用切り出し: カード中央(透かし左上と星下部を除く)を2倍拡大・二値化
  function cropCardForOcr(img, card, catGroup, strict) {
    var w = card.x1 - card.x0, h = card.y1 - card.y0;
    var x0 = Math.round(card.x0 + w * 0.16), x1 = Math.round(card.x1 - w * 0.04);
    var y0 = Math.round(card.y0 + h * 0.22), y1 = Math.round(card.y1 - h * 0.20);
    return binarizeCrop(img, x0, y0, x1, y1, 2, function (r, g, b) {
      if (catGroup === 'ノーブル') return r > 235 && g > 235 && b > 235;
      return strict ? (r < 130 && g < 110 && b < 90) : (r < 175 && g < 150 && b < 125);
    });
  }
  // 任意矩形の切り出し。mode: 'white'=白文字, 'dark'=濃文字。座標は幅921基準
  function cropRegionForOcr(img, rx0, ry0, rx1, ry1, mode, scale) {
    var s = img.width / 921;
    return binarizeCrop(img, Math.round(rx0 * s), Math.round(ry0 * s), Math.round(rx1 * s), Math.round(ry1 * s), scale || 3,
      function (r, g, b) {
        return mode === 'white' ? (r > 220 && g > 220 && b > 200) : (r < 140 && g < 120 && b < 100);
      });
  }
  function binarizeCrop(img, x0, y0, x1, y1, scale, isInk) {
    var cw = Math.max(1, x1 - x0), ch = Math.max(1, y1 - y0);
    var out = { width: cw * scale + 40, height: ch * scale + 40, data: new Uint8ClampedArray((cw * scale + 40) * (ch * scale + 40) * 4) };
    out.data.fill(255);
    for (var y = 0; y < ch; y++) for (var x = 0; x < cw; x++) {
      var c = px(img, x0 + x, y0 + y);
      var v = isInk(c[0], c[1], c[2]) ? 0 : 255;
      for (var dy = 0; dy < scale; dy++) for (var dx = 0; dx < scale; dx++) {
        var i = ((y * scale + dy + 20) * out.width + (x * scale + dx + 20)) * 4;
        out.data[i] = out.data[i + 1] = out.data[i + 2] = v; out.data[i + 3] = 255;
      }
    }
    return out;
  }

  // ---- 辞書照合 ----
  function norm(s) {
    return String(s || '').replace(/[\s　・･]/g, '').replace(/[（(]/g, '(').replace(/[）)]/g, ')')
      .replace(/[0-9]/g, function (d) { return '０１２３４５６７８９'[d]; });
  }
  function lev(a, b) {
    var m = a.length, n = b.length;
    var d = [];
    for (var i = 0; i <= m; i++) { d.push([i]); for (var j = 1; j <= n; j++) d[i].push(0); }
    for (var j2 = 0; j2 <= n; j2++) d[0][j2] = j2;
    for (var i2 = 1; i2 <= m; i2++) for (var j3 = 1; j3 <= n; j3++) {
      d[i2][j3] = Math.min(d[i2 - 1][j3] + 1, d[i2][j3 - 1] + 1, d[i2 - 1][j3 - 1] + (a[i2 - 1] === b[j3 - 1] ? 0 : 1));
    }
    return d[m][n];
  }
  var GROUP_CATEGORIES = {
    'ステータス': ['ステータス'], '適性': ['適性'], '技': ['技'], 'ノラモン': ['ノラモン'],
    'ボスモン/ソロモン': ['ボスモン', 'ソロモン'], 'ノーブル': ['ノーブル'], '称号': ['称号'],
    'モン類': ['モン類'], '大会/EXトレ': ['大会', 'EXトレ', 'ロード']
  };
  function matchDictionary(ocrText, catGroup, dict) {
    var t = norm(ocrText);
    var allowed = GROUP_CATEGORIES[catGroup] || null;
    var scored = dict.map(function (d) {
      var dn = norm(d.name);
      var score = t.length ? 1 - lev(t, dn) / Math.max(t.length, dn.length, 1) : 0;
      if (allowed) score += allowed.indexOf(d.category) >= 0 ? 0.04 : -0.06;
      return { name: d.name, category: d.category, score: Math.max(0, Math.min(1, score)) };
    }).sort(function (a, b) { return b.score - a.score; });
    // 同名の重複を除いて上位3件
    var seen = {}, top = [];
    for (var i = 0; i < scored.length && top.length < 3; i++) {
      if (seen[scored[i].name]) continue;
      seen[scored[i].name] = 1; top.push(scored[i]);
    }
    return top;
  }

  function groupToCategory(group) {
    if (group === '大会/EXトレ') return '大会';
    if (group === 'ボスモン/ソロモン') return 'ボスモン';
    if (!group || group === '不明') return '大会';
    return group;
  }

  // OCR結果1枚分を秘伝オブジェクト化する
  function secretFromOcr(ocrText, catGroup, stars, dict) {
    var top = matchDictionary(ocrText, catGroup, dict);
    var best = top[0] || { name: '', category: groupToCategory(catGroup), score: 0 };
    var name = best.name, category = best.category;
    if (best.score < 0.2) { // 辞書に寄せすぎない: OCR原文を残し、カテゴリは色から
      name = String(ocrText || '').replace(/\s+/g, ' ').trim() || name;
      category = groupToCategory(catGroup);
    }
    var nobleHint = /高貴なる/.test(ocrText || '') || catGroup === 'ノーブル';
    if (nobleHint && (category === 'ノーブル' || best.score < 0.2)) { name = 'ノーブル'; category = 'ノーブル'; }
    if (category === 'ノーブル') name = 'ノーブル';
    var tie = top.length > 1 && top[1].score >= best.score - 0.02 && top[1].name !== best.name && best.score < 0.99;
    return {
      name: name, category: category, stars: stars.rank || 1,
      ocrRaw: String(ocrText || '').trim(), score: best.score,
      candidates: top,
      flags: {
        // ノーブルは色判定が確実なので名前スコアでは警告しない
        lowScore: category !== 'ノーブル' && best.score < 0.62,
        tie: category !== 'ノーブル' && !!tie,
        starAmbiguous: !!stars.ambiguous || !stars.rank
      }
    };
  }

  // ---- セクション組み立て(重複排除込み) ----
  function nameSim(a, b) {
    var na = norm(a), nb = norm(b);
    if (!na.length || !nb.length) return 0;
    return 1 - lev(na, nb) / Math.max(na.length, nb.length);
  }
  function pairSim(a, b) {
    return nameSim(a.name, b.name) * 0.7 + (a.category === b.category ? 0.2 : 0) + (a.stars === b.stars ? 0.1 : 0);
  }
  // 2つの秘伝リストを並びで照合する(重なり撮影の重複排除用)
  function alignLists(a, b) {
    var n = a.length, m = b.length;
    var dp = [], bt = [];
    for (var i = 0; i <= n; i++) { dp.push(new Array(m + 1).fill(0)); bt.push(new Array(m + 1).fill('')); }
    for (var i2 = 1; i2 <= n; i2++) { dp[i2][0] = dp[i2 - 1][0] - 0.3; bt[i2][0] = 'A'; }
    for (var j = 1; j <= m; j++) { dp[0][j] = dp[0][j - 1] - 0.3; bt[0][j] = 'B'; }
    for (var x = 1; x <= n; x++) for (var y = 1; y <= m; y++) {
      var match = dp[x - 1][y - 1] + pairSim(a[x - 1], b[y - 1]) - 0.25;
      var gapA = dp[x - 1][y] - 0.3, gapB = dp[x][y - 1] - 0.3;
      if (match >= gapA && match >= gapB) { dp[x][y] = match; bt[x][y] = 'M'; }
      else if (gapA >= gapB) { dp[x][y] = gapA; bt[x][y] = 'A'; }
      else { dp[x][y] = gapB; bt[x][y] = 'B'; }
    }
    var pairs = [], cx = n, cy = m;
    while (cx > 0 || cy > 0) {
      var t = bt[cx][cy];
      if (t === 'M') { pairs.push({ a: a[cx - 1], b: b[cy - 1], sim: pairSim(a[cx - 1], b[cy - 1]) }); cx--; cy--; }
      else if (t === 'A') { pairs.push({ a: a[cx - 1], b: null, sim: 0 }); cx--; }
      else { pairs.push({ a: null, b: b[cy - 1], sim: 0 }); cy--; }
    }
    return pairs.reverse();
  }
  function mergePair(a, b) {
    var nameSide = (b.score > a.score) ? b : a;
    var starSide;
    if (a.flags.starAmbiguous && !b.flags.starAmbiguous) starSide = b;
    else if (b.flags.starAmbiguous && !a.flags.starAmbiguous) starSide = a;
    else if (a.stars !== b.stars && b.layout === 'detail' && a.layout !== 'detail') starSide = b;
    else starSide = a;
    return {
      name: nameSide.name, category: nameSide.category, stars: starSide.stars,
      ocrRaw: nameSide.ocrRaw, score: nameSide.score, candidates: nameSide.candidates,
      layout: starSide.layout || nameSide.layout,
      flags: {
        lowScore: nameSide.flags.lowScore, tie: nameSide.flags.tie,
        starAmbiguous: starSide.flags.starAmbiguous ||
          (!a.flags.starAmbiguous && !b.flags.starAmbiguous && a.stars !== b.stars)
      }
    };
  }
  // 既存リスト a に新しいリスト b を、重なりを照合してつなぐ
  function mergeSecretLists(a, b) {
    var merged;
    if (!a.length) merged = b.slice();
    else if (!b.length) merged = a.slice();
    else merged = alignLists(a, b).map(function (p) {
      return p.a && p.b ? mergePair(p.a, p.b) : (p.a || p.b);
    });
    // ノーブル秘伝は1体に1枚だけ。重なり照合で二重に入ったら最初の1枚を残す
    var nobleSeen = false;
    return merged.filter(function (s) {
      if (s.category !== 'ノーブル') return true;
      if (nobleSeen) return false;
      nobleSeen = true;
      return true;
    });
  }
  // 2リストが同じセクションの重なり撮影らしいか(0〜1)
  function listSimilarity(a, b) {
    if (!a.length || !b.length) return 0;
    var good = alignLists(a, b).filter(function (p) { return p.a && p.b && p.sim >= 0.5; }).length;
    return good / Math.min(a.length, b.length);
  }
  // カードらしくない検出(タイトル帯など)を捨てる判定
  function shouldSkip(stars, sec) {
    return stars.pattern === '???' && sec.score < 0.8;
  }

  // 画像ごとの読み取り結果を 本人/伝授元1/伝授元2 に組み立てる
  // imageResults: [{layout, partialBottom, headerName, headerPower,
  //                 sections: [{bandName, isSource, secrets: [...]}]}]  (sectionsは上から順、帯なし先頭分はbandName=null)
  function assemble(imageResults) {
    var warnings = [];
    var self = { name: '', secrets: [], icon: null };
    var sources = []; // [{name, secrets}]
    var lastSection = null; // 続き画像の先頭(帯なし)が属するセクション
    var headerName = '', headerPower = null;

    imageResults.forEach(function (res, idx) {
      if (res.headerName && !headerName) headerName = res.headerName;
      if (res.headerPower && !headerPower) headerPower = res.headerPower;
      if (res.partialBottom) {
        warnings.push((idx + 1) + '枚目の下端で秘伝カードが見切れているようです。下にスクロールしてもう1枚撮ると確実です。');
      }
      res.sections.forEach(function (sec) {
        var target = null;
        if (sec.bandName == null && !sec.isSource) {
          if (res.layout === 'detail' || !lastSection) {
            target = self;
          } else {
            // 続き画像の先頭分: 秘伝の並びが最も近いセクションへ寄せる
            var candidates = [self].concat(sources);
            var bestT = lastSection, bestSim2 = 0.5;
            candidates.forEach(function (cand) {
              var sim = listSimilarity(cand.secrets, sec.secrets);
              if (sim > bestSim2) { bestSim2 = sim; bestT = cand; }
            });
            target = bestT;
          }
        } else if (!sec.isSource) {
          target = self;
          if (sec.bandName && !self.name) self.name = sec.bandName;
        } else {
          // 伝授元: 同じ画像内の別の帯とは別体。名前の近さを優先し、
          // 名前が読めないときだけ秘伝の並びの近さで寄せる
          var found = null, bestSim = 0;
          sources.forEach(function (s) {
            if (s.lastImage === idx) return;
            // 帯名のOCRは誤読しやすいので、秘伝の並びがほぼ一致するときはそちらでも同一とみなす
            // （別体の並びは大会秘伝が共通でも類似度0.5程度にとどまるため0.6超を条件にする）
            var sim = (sec.bandName && s.name) ? nameSim(s.name, sec.bandName) : 0;
            var listSim = listSimilarity(s.secrets, sec.secrets);
            if (listSim > 0.6) sim = Math.max(sim, listSim);
            if (sim > bestSim) { bestSim = sim; found = s; }
          });
          if (bestSim < 0.5) found = null;
          if (!found) {
            if (sources.length >= 2) {
              warnings.push('伝授元が3体分以上見つかりました。確認画面で整理してください。');
              found = sources[sources.length - 1];
            } else {
              found = { name: sec.bandName || '', secrets: [], icon: null };
              sources.push(found);
            }
          }
          if (sec.bandName && !found.name) found.name = sec.bandName;
          found.lastImage = idx;
          target = found;
        }
        if (sec.icon && !target.icon) target.icon = sec.icon;
        target.secrets = mergeSecretLists(target.secrets, sec.secrets);
        lastSection = target;
      });
    });

    return {
      name: headerName || self.name || '',
      totalPower: headerPower,
      selfSecrets: self.secrets,
      icon: self.icon || null,
      sources: [0, 1].map(function (i) {
        return sources[i] ? { name: sources[i].name || '', secrets: sources[i].secrets, icon: sources[i].icon || null }
                           : { name: '', secrets: [], icon: null };
      }),
      warnings: warnings.filter(function (w, i) { return warnings.indexOf(w) === i; })
    };
  }


  // ---- 閃き能力（保持能力）カード ----
  // 詳細画面「能力」タブ: 2列カード。枠色はフォイル=緑、II=黄橙、I=青。
  // カードの上下の枠線（色の濃い横線）を検出して行を復元する。
  function isAbilityBorder(c) {
    var r = c[0], g = c[1], b = c[2];
    if (g > r + 25 && g > b + 25) return 'foil';            // 緑
    if (r > 195 && g > 100 && g < 205 && b < 115 && r - g > 40) return 'ii'; // 黄橙
    if (b > r + 18 && b > g + 3 && r > 80) return 'i';      // 青
    return null;
  }
  function detectAbilityCards(img) {
    var s = img.width / 921;
    var cols = [[40, 445], [475, 880]].map(function (c) {
      return [Math.round(c[0] * s), Math.round(c[1] * s)];
    });
    // 枠線らしい横線の行を集める（詳細パネル内だけ）
    var yMin = Math.round(900 * s), yMax = Math.min(img.height, Math.round(1720 * s));
    var lines = [];
    for (var y = yMin; y < yMax; y++) {
      var counts = { foil: 0, ii: 0, i: 0 }, tot = 0;
      for (var x = Math.round(35 * s); x < 885 * s; x += 3) {
        tot++;
        var t = isAbilityBorder(px(img, x, y));
        if (t) counts[t]++;
      }
      var best = Math.max(counts.foil, counts.ii, counts.i);
      if (best > tot * 0.42) {
        var tier = counts.foil === best ? 'foil' : counts.ii === best ? 'ii' : 'i';
        lines.push({ y: y, tier: tier });
      }
    }
    if (lines.length < 4) return [];
    // 近い行を1本の線にまとめる
    var clusters = [];
    lines.forEach(function (l) {
      var last = clusters[clusters.length - 1];
      if (last && l.y - last.y1 <= 4 * s) { last.y1 = l.y; }
      else clusters.push({ y0: l.y, y1: l.y, tier: l.tier });
    });
    var pitch = 106 * s, height = 86 * s;
    // 線の位置から行の上端候補を作り、最も多く行がそろう並びを選ぶ
    var bestRows = null;
    clusters.forEach(function (cl) {
      [cl.y0, cl.y0 - height].forEach(function (top0) {
        var rows = [];
        for (var top = top0; top < yMax; top += pitch) {
          if (top < yMin - height) continue;
          var hasTop = clusters.some(function (c) { return Math.abs(c.y0 - top) < 8 * s; });
          var bottom = top + height;
          var botCluster = clusters.filter(function (c) {
            return Math.abs(c.y0 - bottom) < 10 * s;
          })[0];
          if (!hasTop && !botCluster) continue;
          // 上端がパネル外（見切れ）でも下端と文字が見えれば拾う
          if (bottom < yMin + 30 * s) continue;
          rows.push({
            y0: Math.round(top), y1: Math.round(bottom),
            tier: botCluster ? botCluster.tier : null,
            partial: !hasTop || !botCluster
          });
        }
        var score = rows.filter(function (r) { return !r.partial; }).length * 2 + rows.length;
        if (!bestRows || score > bestRows.score) bestRows = { rows: rows, score: score };
      });
    });
    if (!bestRows || bestRows.rows.length < 2) return [];
    var cards = [];
    bestRows.rows.forEach(function (row) {
      cols.forEach(function (col) {
        cards.push({
          x0: col[0], x1: col[1], y0: row.y0, y1: row.y1,
          tier: row.tier, partial: row.partial, layout: 'ability'
        });
      });
    });
    return cards;
  }
  function cropAbilityForOcr(img, card) {
    var s = img.width / 921;
    var x0 = Math.round(card.x0 + 108 * s), x1 = Math.round(card.x1 - 8 * s);
    var y0 = Math.round(card.y0 + 16 * s), y1 = Math.round(card.y1 - 14 * s);
    return binarizeCrop(img, x0, y0, x1, y1, 2, function (r, g, b) {
      return r < 150 && g < 125 && b < 100;
    });
  }
  // 能力名の辞書照合。tier（枠色）が合う候補を優遇する
  function matchAbility(ocrText, tier, dict) {
    var t = norm(ocrText).replace(/11$/, 'II').replace(/1$/, 'I');
    var scored = (dict || []).map(function (d) {
      var dn = norm(d.name);
      var score = t.length ? 1 - lev(t, dn) / Math.max(t.length, dn.length, 1) : 0;
      if (tier) score += d.tier === tier ? 0.05 : -0.05;
      return { name: d.name, tier: d.tier, score: Math.max(0, Math.min(1, score)) };
    }).sort(function (a, b) { return b.score - a.score; });
    var best = scored[0];
    if (!best || best.score < 0.45) {
      var raw = String(ocrText || '').replace(/\s+/g, '').trim();
      return { name: raw, score: best ? best.score : 0, flagged: true };
    }
    return { name: best.name, score: best.score, flagged: best.score < 0.55 };
  }
  // 重なり撮影の能力リストを並びで照合してつなぐ。
  // 同じ位置で読みが割れたら、辞書にある名前を優先する（誤読の生テキストを残さない）
  function mergeAbilities(a, b, knownNames) {
    a = (a || []).filter(Boolean);
    b = (b || []).filter(Boolean);
    if (!a.length) return b.slice();
    if (!b.length) return a.slice();
    var known = {};
    (knownNames || []).forEach(function (n) { known[norm(n)] = 1; });
    function pick(x, y) {
      if (norm(x) === norm(y)) return x;
      if (known[norm(x)] && !known[norm(y)]) return x;
      if (known[norm(y)] && !known[norm(x)]) return y;
      return x;
    }
    var pairs = alignLists(
      a.map(function (n) { return { name: n }; }),
      b.map(function (n) { return { name: n }; }));
    var out = [];
    pairs.forEach(function (pr) {
      var name = pr.a && pr.b ? pick(pr.a.name, pr.b.name) : (pr.a || pr.b).name;
      if (name && !out.some(function (x) { return norm(x) === norm(name); })) out.push(name);
    });
    return out;
  }

  global.SecretOCR = {
    LAYOUTS: LAYOUTS, px: px, isCream: isCream,
    detectCards: detectCards, detectBands: detectBands, bandIconRect: bandIconRect, scrollbarInfo: scrollbarInfo,
    categoryGroupOf: categoryGroupOf, starsOf: starsOf,
    cropCardForOcr: cropCardForOcr, cropRegionForOcr: cropRegionForOcr,
    matchDictionary: matchDictionary, secretFromOcr: secretFromOcr,
    mergeSecretLists: mergeSecretLists, detectAbilityCards: detectAbilityCards,
    cropAbilityForOcr: cropAbilityForOcr, matchAbility: matchAbility, mergeAbilities: mergeAbilities, listSimilarity: listSimilarity, shouldSkip: shouldSkip, assemble: assemble, norm: norm
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.SecretOCR;
})(typeof window !== 'undefined' ? window : globalThis);
