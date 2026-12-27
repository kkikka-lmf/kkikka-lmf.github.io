// LINEモンスターファーム 秘伝記録アプリ WEB独立版 - 定数・辞書
(function (global) {
  'use strict';
  var SPECIES_GROUPS = [
    { group: '創造', species: ['ガリ', 'ヒノトリ', 'メタルナー', 'ユグドラシル', 'ザン'] },
    { group: '幻霊', species: ['モッチー', 'ゲル', 'ウンディーネ', 'プラント', 'シンリュウ', 'アーク'] },
    { group: '魔族', species: ['ピクシー', 'ドラゴン', 'デュラハン', 'スエゾー', 'ネンドロ', 'ナーガ'] },
    { group: '獣族', species: ['ケンタウロス', 'ディノ', 'ライガー', 'ハム', 'グジラ', 'キュービ'] },
    { group: '怪物', species: ['アローヘッド', 'ジョーカー', 'ワーム', 'カワズモー', 'キジン', 'ゴースト'] },
    { group: '無機', species: ['ヘンガー', 'ゴーレム', 'ニャー', 'モノリス', 'イルミネ'] }
  ];
  // 種族の表示順はMuse版（ゲーム内主血統一覧）と同じ順
  var SPECIES_ORDER = ['ピクシー', 'ドラゴン', 'ケンタウロス', 'ヘンガー', 'ゴーレム', 'ディノ', 'デュラハン', 'アローヘッド', 'ライガー', 'ハム', 'ガリ', 'グジラ', 'ニャー', 'ヒノトリ', 'スエゾー', 'モッチー', 'ジョーカー', 'ネンドロ', 'ゲル', 'ウンディーネ', 'プラント', 'モノリス', 'ワーム', 'ナーガ', 'カワズモー', 'キュービ', 'メタルナー', 'ユグドラシル', 'シンリュウ', 'キジン', 'ゴースト', 'イルミネ', 'アーク', 'ザン'];
  // Muse版JSONの種族index（数値）に対応する順。表示順とは別に固定し、読み込み時の対応ずれを防ぐ
  var SPECIES_INDEX_ORDER = ['ピクシー', 'ドラゴン', 'ケンタウロス', 'ヘンガー', 'ゴーレム', 'ディノ', 'アローヘッド', 'ライガー', 'ハム', 'ガリ', 'グジラ', 'ニャー', 'ヒノトリ', 'スエゾー', 'モッチー', 'ジョーカー', 'ネンドロ', 'ゲル', 'ウンディーネ', 'プラント', 'モノリス', 'ワーム', 'ナーガ', 'カワズモー', 'キュービ', 'シンリュウ', 'デュラハン', 'ユグドラシル', 'キジン', 'メタルナー', 'ゴースト', 'イルミネ', 'アーク', 'ザン'];
  var COLORS = ['赤', '青', '黄', '緑', '白', '黒'];
  var KINDS = ['レア', 'ノーブル', 'ロード'];
  // 絞り込み・入力のカテゴリ候補はMuse版と同じ11種。
  // ソロモン等、候補にないカテゴリが既存データにあれば表示・検索ではそのまま扱う
  // （絞り込みには登録済みカテゴリとして末尾に加わる。辞書のソロモン秘伝も残す）。
  var CATEGORIES = ['ステータス', '適性', '技', '大会', 'ノラモン', 'ボスモン', 'モン類', 'EXトレ', 'ノーブル', 'ロード', '称号'];
  var BOSSMON_KNOWN = ['ハクタク・妖', 'イブリース', 'ヒノトリ', 'キジン', 'ムー', 'イルミネ'];
  // ノラモン全26種。並びは旧シナリオ純血→混血→レア→シロゾー→新シナリオ純血→混血→レア→シロモッチー
  // （各グループ内は零→近→中→遠）。絞り込みに常時表示し、未登録は薄表示・選択不可。
  var NORAMON_KNOWN = [
    'ニャー', 'ハム', 'ディノ', 'プラント',
    'サンドゴーレム', 'ムネンド', 'カムイ', 'スピナー',
    'マグマハート', 'グジラキング', 'フェニックス', 'スナイプ',
    'シロゾー',
    'カワズモー', 'ワーム', 'ガリ', 'ゲル',
    'ラブカ', 'ハスタ', 'ステルナー', 'パッチニャーコ',
    'ニャルラトホテプ', 'タクティクス', 'セイリュウ', 'ベルフェゴール',
    'シロモッチー'
  ];
  // 既知の秘伝名辞書（スクショ読み取りの照合用）。登録済みデータの秘伝名も実行時に加わる。
  var DICTIONARY = [
 {
  "name": "M-1グランプリ",
  "category": "大会"
 },
 {
  "name": "かしこさ",
  "category": "ステータス"
 },
 {
  "name": "それぞれの育成論 友人",
  "category": "称号"
 },
 {
  "name": "それぞれの育成論 師匠",
  "category": "称号"
 },
 {
  "name": "ちから",
  "category": "ステータス"
 },
 {
  "name": "イブリース",
  "category": "ボスモン"
 },
 {
  "name": "ウィナーズ杯",
  "category": "大会"
 },
 {
  "name": "カムイ",
  "category": "ノラモン"
 },
 {
  "name": "ガブリエル記念",
  "category": "大会"
 },
 {
  "name": "キジン",
  "category": "ボスモン"
 },
 {
  "name": "グジラキング",
  "category": "ノラモン"
 },
 {
  "name": "グレイテスト4",
  "category": "大会"
 },
 {
  "name": "ゲル",
  "category": "ノラモン"
 },
 {
  "name": "サンドゴーレム",
  "category": "ノラモン"
 },
 {
  "name": "シロゾー",
  "category": "ノラモン"
 },
 {
  "name": "スナイプ",
  "category": "ノラモン"
 },
 {
  "name": "スピナー",
  "category": "ノラモン"
 },
 {
  "name": "ソロモンの鍵（師走）",
  "category": "ソロモン"
 },
 {
  "name": "ソロモンの鍵（水無月）",
  "category": "ソロモン"
 },
 {
  "name": "ソロモンの鍵（葉月）",
  "category": "ソロモン"
 },
 {
  "name": "ディノ",
  "category": "ノラモン"
 },
 {
  "name": "トーブルの護り手モングラ",
  "category": "称号"
 },
 {
  "name": "ニャー",
  "category": "ノラモン"
 },
 {
  "name": "ノーブル",
  "category": "ノーブル"
 },
 {
  "name": "ハクタク・妖",
  "category": "ボスモン"
 },
 {
  "name": "ハム",
  "category": "ノラモン"
 },
 {
  "name": "パッチニャーコ",
  "category": "ノラモン"
 },
 {
  "name": "ヒノトリ",
  "category": "ボスモン"
 },
 {
  "name": "フェニックス",
  "category": "ノラモン"
 },
 {
  "name": "プラント",
  "category": "ノラモン"
 },
 {
  "name": "ベルフェゴール",
  "category": "ノラモン"
 },
 {
  "name": "マグマハート",
  "category": "ノラモン"
 },
 {
  "name": "ムネンド",
  "category": "ノラモン"
 },
 {
  "name": "ムー",
  "category": "ボスモン"
 },
 {
  "name": "モンスターダービー",
  "category": "大会"
 },
 {
  "name": "ライフ",
  "category": "ステータス"
 },
 {
  "name": "ワールドモンスターズ杯",
  "category": "大会"
 },
 {
  "name": "丈夫さ",
  "category": "ステータス"
 },
 {
  "name": "中距離技",
  "category": "技"
 },
 {
  "name": "中距離技（白）",
  "category": "技"
 },
 {
  "name": "中距離技（赤）",
  "category": "技"
 },
 {
  "name": "中距離技（黄）",
  "category": "技"
 },
 {
  "name": "中距離技（黒）",
  "category": "技"
 },
 {
  "name": "中距離適性",
  "category": "適性"
 },
 {
  "name": "交錯する運命・天",
  "category": "称号"
 },
 {
  "name": "交錯する運命・翼",
  "category": "称号"
 },
 {
  "name": "六英雄杯・冥",
  "category": "大会"
 },
 {
  "name": "六英雄杯・煌",
  "category": "大会"
 },
 {
  "name": "六英雄杯・琥",
  "category": "大会"
 },
 {
  "name": "六英雄杯・翠",
  "category": "大会"
 },
 {
  "name": "命中",
  "category": "ステータス"
 },
 {
  "name": "四大大会完全制覇",
  "category": "大会"
 },
 {
  "name": "回避",
  "category": "ステータス"
 },
 {
  "name": "天星翼",
  "category": "EXトレ"
 },
 {
  "name": "幻霊",
  "category": "モン類"
 },
 {
  "name": "桔梗賞制覇",
  "category": "大会"
 },
 {
  "name": "森林適性",
  "category": "適性"
 },
 {
  "name": "獣族",
  "category": "モン類"
 },
 {
  "name": "紅華の先導者",
  "category": "ロード"
 },
 {
  "name": "皓白の先導者",
  "category": "ロード"
 },
 {
  "name": "育成論",
  "category": "EXトレ"
 },
 {
  "name": "護り手",
  "category": "EXトレ"
 },
 {
  "name": "近距離技（白）",
  "category": "技"
 },
 {
  "name": "近距離技（赤）",
  "category": "技"
 },
 {
  "name": "近距離技（青）",
  "category": "技"
 },
 {
  "name": "近距離技（黄）",
  "category": "技"
 },
 {
  "name": "近距離技（黒）",
  "category": "技"
 },
 {
  "name": "近距離適性",
  "category": "適性"
 },
 {
  "name": "遠距離技",
  "category": "技"
 },
 {
  "name": "遠距離技（白）",
  "category": "技"
 },
 {
  "name": "遠距離技（緑）",
  "category": "技"
 },
 {
  "name": "遠距離技（赤）",
  "category": "技"
 },
 {
  "name": "遠距離技（青）",
  "category": "技"
 },
 {
  "name": "遠距離技（黄）",
  "category": "技"
 },
 {
  "name": "遠距離技（黒）",
  "category": "技"
 },
 {
  "name": "遠距離適性",
  "category": "適性"
 },
 {
  "name": "雪山適性",
  "category": "適性"
 },
 {
  "name": "零距離技（赤）",
  "category": "技"
 },
 {
  "name": "零距離技（青）",
  "category": "技"
 },
 {
  "name": "零距離技（黒）",
  "category": "技"
 },
 {
  "name": "零距離適性",
  "category": "適性"
 },
 {
  "name": "魔族",
  "category": "モン類"
 },
 {
  "name": "高貴なる魔族",
  "category": "ノーブル"
 },
 {
  "name": "高貴なる無機",
  "category": "ノーブル"
 },
 {
  "name": "高貴なる獣族",
  "category": "ノーブル"
 },
 {
  "name": "高貴なる幻霊",
  "category": "ノーブル"
 },
 {
  "name": "高貴なる怪物",
  "category": "ノーブル"
 },
 {
  "name": "高貴なる創造",
  "category": "ノーブル"
 },
 {
  "name": "創造",
  "category": "モン類"
 },
 {
  "name": "怪物",
  "category": "モン類"
 },
 {
  "name": "無機",
  "category": "モン類"
 },
 {
  "name": "零距離技（白）",
  "category": "技"
 },
 {
  "name": "零距離技（黄）",
  "category": "技"
 },
 {
  "name": "零距離技（緑）",
  "category": "技"
 },
 {
  "name": "近距離技（緑）",
  "category": "技"
 },
 {
  "name": "中距離技（青）",
  "category": "技"
 },
 {
  "name": "中距離技（緑）",
  "category": "技"
 },
 {
  "name": "ニャルラトホテプ",
  "category": "ノラモン"
 },
 {
  "name": "ラブカ",
  "category": "ノラモン"
 },
 {
  "name": "カワズモー",
  "category": "ノラモン"
 },
 {
  "name": "タクティクス",
  "category": "ノラモン"
 },
 {
  "name": "ハスタ",
  "category": "ノラモン"
 },
 {
  "name": "ワーム",
  "category": "ノラモン"
 },
 {
  "name": "セイリュウ",
  "category": "ノラモン"
 },
 {
  "name": "ステルナー",
  "category": "ノラモン"
 },
 {
  "name": "ガリ",
  "category": "ノラモン"
 },
 {
  "name": "シロモッチー",
  "category": "ノラモン"
 }
];
  // 既知の閃き能力（保持能力）辞書。tier: foil=緑枠, ii=黄枠, i=青枠
  var ABILITIES = [
    { name: 'ストレイエイムフォイル', tier: 'foil' },
    { name: 'ストレイアクセルフォイル', tier: 'foil' },
    { name: 'ストレイブレイスフォイル', tier: 'foil' },
    { name: 'ストレイアームドフォイル', tier: 'foil' },
    { name: '花嫁の祝福II', tier: 'ii' },
    { name: '古代トチカの教えII', tier: 'ii' },
    { name: 'データ操作II', tier: 'ii' },
    { name: '名医の教え・序', tier: 'ii' },
    { name: 'ライラックの花II', tier: 'ii' },
    { name: 'ワルキューレハントII', tier: 'ii' },
    { name: 'ワルキューレアペンドII', tier: 'ii' },
    { name: 'レッドアディションII', tier: 'ii' },
    { name: '九つの目I', tier: 'i' },
    { name: 'スペースアディションI', tier: 'i' }
  ];
  global.SecretData = {
    SPECIES_GROUPS: SPECIES_GROUPS,
    SPECIES_ORDER: SPECIES_ORDER,
    SPECIES_INDEX_ORDER: SPECIES_INDEX_ORDER,
    SPECIES: SPECIES_ORDER.slice(),
    COLORS: COLORS, KINDS: KINDS, CATEGORIES: CATEGORIES,
    BOSSMON_KNOWN: BOSSMON_KNOWN, NORAMON_KNOWN: NORAMON_KNOWN,
    DICTIONARY: DICTIONARY, ABILITIES: ABILITIES
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.SecretData;
})(typeof window !== 'undefined' ? window : globalThis);
