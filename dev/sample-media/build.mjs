// サンプルサイト用の画像（PNG）を作り直す。外部の素材は使わず、ここで描いた SVG を Chromium で画像にする。
//   node dev/sample-media/build.mjs
// できた PNG はコミットしておく（サンプルデータの投入では、できあがった PNG を読み込むだけ）。
// 文字は入れない（環境によってフォントが変わるため）。
import { chromium } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.dirname(fileURLToPath(import.meta.url));

const C = {
  ink: '#1b2b3a',
  navy: '#0d3b5e',
  blue: '#14598c',
  sky: '#4a9fd4',
  pale: '#dcebf6',
  soft: '#eef4f9',
  white: '#ffffff',
  amber: '#f2a93b',
  coral: '#e9785b',
  teal: '#2aa198',
  mint: '#cfece8',
  sand: '#f6ecd9',
  line: '#c9d6e2',
  gray: '#8fa1b1',
};

const r = (x, y, w, h, fill, rx = 0, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" ${extra}/>`;
const c = (cx, cy, rad, fill, extra = '') => `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${fill}" ${extra}/>`;
const p = (d, fill, extra = '') => `<path d="${d}" fill="${fill}" ${extra}/>`;
const l = (d, stroke, width = 6, extra = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;

// 背景: 淡い色の面に、大きな円を 2 つ重ねる
const bg = (w, h, base, a, b) => r(0, 0, w, h, base) + c(w * 0.12, h * 0.95, h * 0.55, a, 'opacity="0.55"') + c(w * 0.92, h * 0.08, h * 0.45, b, 'opacity="0.55"');

// ブラウザのウィンドウ（中身は inner に、ウィンドウの左上を原点として描く）
const browser = (x, y, w, h, inner = '') =>
  `<g transform="translate(${x} ${y})">` +
  r(8, 12, w, h, C.navy, 14, 'opacity="0.12"') +
  r(0, 0, w, h, C.white, 14) +
  p(`M0 14a14 14 0 0 1 14-14h${w - 28}a14 14 0 0 1 14 14v30H0z`, C.navy) +
  c(24, 22, 6, C.coral) + c(44, 22, 6, C.amber) + c(64, 22, 6, C.teal) +
  r(96, 12, w - 130, 20, '#ffffff', 10, 'opacity="0.18"') +
  inner + '</g>';

// 文章のかわりの線
const lines = (x, y, widths, color = C.line, gap = 22, h = 10) => widths.map((w, i) => r(x, y + i * gap, w, h, color, h / 2)).join('');

// 人（頭と肩）
const person = (cx, cy, s, body, skin = '#f3d2b8', hair = C.ink) =>
  c(cx, cy - s * 0.2, s * 0.34, skin) +
  p(`M${cx - s * 0.36} ${cy - s * 0.26}a${s * 0.36} ${s * 0.36} 0 0 1 ${s * 0.72} 0c-${s * 0.2}-${s * 0.16}-${s * 0.5}-${s * 0.16}-${s * 0.72} 0z`, hair) +
  p(`M${cx - s * 0.62} ${cy + s * 0.75}c0-${s * 0.75} ${s * 1.24}-${s * 0.75} ${s * 1.24} 0z`, body);

const W = 1200;
const H = 675;
const scenes = {};

scenes['service-web'] = () => bg(W, H, C.soft, C.pale, C.mint) +
  browser(150, 110, 700, 450,
    r(0, 44, 700, 170, C.blue) + lines(50, 90, [300, 220], '#ffffff', 34, 18) + r(50, 162, 130, 30, C.amber, 15) +
    c(560, 128, 58, C.sky) + c(610, 160, 34, C.amber) +
    [0, 1, 2].map((i) => r(50 + i * 208, 244, 184, 170, C.soft, 10) + r(66 + i * 208, 260, 152, 70, [C.pale, C.mint, C.sand][i], 6) + lines(66 + i * 208, 348, [140, 100], C.line, 20)).join('')) +
  `<g transform="translate(900 250)">` + r(6, 10, 190, 340, C.navy, 26, 'opacity="0.12"') + r(0, 0, 190, 340, C.ink, 26) + r(10, 34, 170, 272, C.white, 6) +
  r(10, 34, 170, 90, C.blue) + lines(26, 60, [90, 60], '#ffffff', 22, 12) + r(26, 144, 138, 60, C.pale, 6) + lines(26, 222, [138, 110, 124], C.line, 20) + c(95, 322, 7, C.gray) + '</g>';

scenes['service-cms'] = () => bg(W, H, C.soft, C.mint, C.pale) +
  browser(170, 100, 860, 480,
    r(0, 44, 230, 436, C.soft) + r(230, 44, 2, 436, C.line) +
    // 左: ツリー
    [[24, 150, C.blue], [48, 120, C.gray], [48, 136, C.gray], [72, 96, C.gray], [24, 130, C.blue], [48, 110, C.gray], [48, 126, C.gray], [24, 140, C.blue], [24, 100, C.blue]]
      .map(([x, w, col], i) => r(x, 76 + i * 40, 16, 16, col, 4) + r(x + 26, 79 + i * 40, w, 10, i === 2 ? C.blue : C.line, 5)).join('') +
    r(12, 148, 206, 32, C.pale, 6, 'opacity="0.7"') +
    // 右: 編集画面
    r(264, 76, 420, 26, C.pale, 6) + r(700, 70, 126, 38, C.blue, 8) +
    [0, 1, 2, 3].map((i) => r(264 + i * 96, 124, 84, 28, i === 0 ? C.white : C.soft, 6, i === 0 ? `stroke="${C.blue}" stroke-width="2"` : '')).join('') +
    r(264, 172, 562, 270, C.white, 8, `stroke="${C.line}" stroke-width="2"`) +
    r(264, 172, 562, 36, C.soft, 8) + [0, 1, 2, 3, 4, 5].map((i) => r(280 + i * 34, 181, 20, 18, C.gray, 4)).join('') +
    lines(288, 236, [300], C.ink, 0, 14) + lines(288, 270, [500, 470, 510, 380], C.line, 24) + r(288, 372, 150, 52, C.mint, 6) + r(452, 372, 150, 52, C.sand, 6));

scenes['service-maintenance'] = () => bg(W, H, C.soft, C.pale, C.sand) +
  // サーバー
  [0, 1, 2].map((i) => r(150, 190 + i * 110, 330, 90, C.white, 12, `stroke="${C.line}" stroke-width="3"`) + c(190, 235 + i * 110, 10, C.teal) + c(222, 235 + i * 110, 10, i === 1 ? C.amber : C.teal) + lines(270, 222 + i * 110, [170, 120], C.line, 22)).join('') +
  // 盾
  p('M800 120l190 60v150c0 130-90 200-190 240c-100-40-190-110-190-240V180z', C.blue) +
  p('M800 160l150 48v124c0 104-72 160-150 194z', C.navy, 'opacity="0.35"') +
  l('M720 340l56 56l110-120', C.white, 28) +
  // つなぐ線
  l('M480 235h70v100h60', C.gray, 5, 'stroke-dasharray="4 14"') + l('M480 455h70v-90h60', C.gray, 5, 'stroke-dasharray="4 14"');

scenes['service-analytics'] = () => bg(W, H, C.soft, C.sand, C.pale) +
  browser(140, 110, 760, 450,
    [0, 1, 2].map((i) => r(40 + i * 232, 74, 212, 86, C.soft, 10) + lines(58 + i * 232, 92, [80], C.gray, 0) + r(58 + i * 232, 116, [120, 90, 140][i], 24, [C.blue, C.teal, C.amber][i], 6)).join('') +
    r(40, 184, 680, 230, C.soft, 10) +
    [60, 110, 90, 150, 130, 190, 170].map((v, i) => r(80 + i * 90, 394 - v, 44, v, i === 5 ? C.amber : C.sky, 6)).join('') +
    l('M102 330l90-52l90 22l90-66l90 20l90-70l90 14', C.navy, 6) + [102, 192, 282, 372, 462, 552, 642].map((x, i) => c(x, [330, 278, 300, 234, 254, 184, 198][i], 8, C.white, `stroke="${C.navy}" stroke-width="5"`)).join('')) +
  // 虫眼鏡
  c(950, 380, 110, C.white, `stroke="${C.ink}" stroke-width="22" opacity="0.96"`) + l('M1030 462l90 96', C.ink, 34) +
  l('M895 400l40-40l34 26l44-54', C.teal, 12);

scenes['works-tourism'] = () => bg(W, H, C.soft, C.mint, C.sand) +
  browser(170, 90, 860, 500,
    `<clipPath id="t"><rect x="0" y="44" width="860" height="270"/></clipPath><g clip-path="url(#t)">` +
    r(0, 44, 860, 270, '#bfe3f2') + c(690, 120, 46, C.amber) +
    p('M0 314L210 120l150 130l110-90l190 154z', C.teal) + p('M360 314L600 150l260 164z', '#1f8a82') +
    p('M0 270c120-26 240 26 360 0s240 26 360 0s140 10 140 10v40H0z', C.sky) + '</g>' +
    r(40, 262, 250, 74, C.white, 10) + lines(60, 284, [170, 120], C.ink, 22, 11) +
    [0, 1, 2, 3].map((i) => r(40 + i * 200, 362, 180, 108, C.soft, 10) + r(52 + i * 200, 374, 156, 50, [C.mint, C.sand, C.pale, '#f8dcd3'][i], 6) + lines(52 + i * 200, 438, [130], C.line, 0)).join(''));

scenes['works-recruit'] = () => bg(W, H, C.soft, C.pale, '#f8dcd3') +
  browser(170, 90, 860, 500,
    r(0, 44, 860, 150, C.navy) + lines(50, 90, [330, 240], '#ffffff', 36, 18) + r(640, 96, 170, 48, C.amber, 24) +
    [0, 1, 2, 3].map((i) => `<g>` + r(40 + i * 200, 224, 180, 236, C.soft, 12) + c(130 + i * 200, 300, 56, [C.pale, C.mint, C.sand, '#f8dcd3'][i]) +
      `<clipPath id="r${i}"><circle cx="${130 + i * 200}" cy="300" r="56"/></clipPath><g clip-path="url(#r${i})">` + person(130 + i * 200, 310, 60, [C.blue, C.teal, C.coral, C.navy][i], '#f3d2b8', [C.ink, '#5b3a29', C.ink, '#3d3d3d'][i]) + '</g>' +
      lines(70 + i * 200, 384, [120, 90], C.line, 22) + '</g>').join(''));

scenes['works-clinic'] = () => bg(W, H, C.soft, C.mint, C.pale) +
  browser(170, 90, 860, 500,
    r(0, 44, 860, 60, C.white) + r(0, 104, 860, 2, C.line) + c(60, 74, 18, C.teal) + r(52, 70, 16, 8, C.white, 2) + r(56, 66, 8, 16, C.white, 2) + lines(92, 68, [150], C.ink, 0, 12) +
    [0, 1, 2, 3].map((i) => r(520 + i * 80, 68, 60, 10, C.line, 5)).join('') +
    r(40, 136, 380, 320, C.mint, 14) + c(230, 296, 96, C.white) + r(206, 236, 48, 120, C.teal, 8) + r(170, 272, 120, 48, C.teal, 8) +
    // 診療時間の表
    r(460, 136, 360, 320, C.white, 14, `stroke="${C.line}" stroke-width="2"`) + r(460, 136, 360, 50, C.teal, 14) + r(460, 166, 360, 20, C.teal) +
    [0, 1, 2, 3].map((row) => [0, 1, 2, 3, 4, 5].map((col) => (col === 0 ? r(478, 212 + row * 58, 70, 12, C.gray, 6) : c(590 + (col - 1) * 50, 218 + row * 58, 11, (row + col) % 5 === 0 ? C.line : C.teal))).join('')).join(''));

scenes['works-shop'] = () => bg(W, H, C.sand, '#f8dcd3', C.mint) +
  browser(170, 90, 860, 500,
    r(0, 44, 860, 60, C.white) + r(0, 104, 860, 2, C.line) + lines(40, 68, [160], C.ink, 0, 12) +
    // かご
    l('M760 62h14l12 34h40l10-24h-56', C.ink, 5) + c(790, 104, 5, C.ink) + c(820, 104, 5, C.ink) + c(832, 60, 12, C.coral) +
    [0, 1, 2, 3, 4, 5].map((i) => {
      const x = 40 + (i % 3) * 266;
      const y = 130 + Math.floor(i / 3) * 180;
      return r(x, y, 246, 160, C.soft, 12) + c(x + 70, y + 72, 44, ['#e9a6b8', '#b7d38a', '#f2d6a0', '#c9a27e', '#f4c2c2', '#a8d5c8'][i]) + c(x + 70, y + 72, 14, C.white, 'opacity="0.5"') +
        lines(x + 134, y + 44, [90, 70], C.line, 22) + r(x + 134, y + 100, 80, 26, C.amber, 13);
    }).join(''));

scenes['works-school'] = () => bg(W, H, C.soft, C.sand, C.pale) +
  browser(170, 90, 860, 500,
    r(0, 44, 860, 170, C.amber) + lines(50, 92, [300, 210], C.ink, 36, 18) +
    p('M640 186l90-80l90 80z', C.white) + r(660, 186, 140, 28, C.white) + r(718, 150, 24, 36, C.amber) +
    // 予約カレンダー
    r(40, 244, 480, 216, C.white, 12, `stroke="${C.line}" stroke-width="2"`) +
    [0, 1, 2, 3].map((row) => [0, 1, 2, 3, 4, 5, 6].map((col) => r(60 + col * 64, 262 + row * 48, 52, 36, (row * 7 + col) % 4 === 1 ? C.amber : (row * 7 + col) % 6 === 2 ? C.pale : C.soft, 6)).join('')).join('') +
    r(550, 244, 270, 216, C.soft, 12) + lines(574, 272, [200, 160, 180], C.line, 26, 12) + r(574, 384, 222, 48, C.blue, 24));

scenes['blog-writing'] = () => bg(W, H, C.sand, '#f8dcd3', C.pale) +
  r(310, 110, 480, 470, C.navy, 16, 'opacity="0.12" transform="translate(10 14)"') + r(310, 110, 480, 470, C.white, 16) + r(310, 110, 60, 470, C.blue, 16) + r(350, 110, 20, 470, C.blue) +
  [0, 1, 2, 3, 4, 5].map((i) => c(340, 160 + i * 74, 9, C.white)).join('') +
  lines(410, 170, [260], C.ink, 0, 16) + lines(410, 222, [330, 300, 320, 240], C.line, 30, 12) + lines(410, 372, [330, 280, 310], C.line, 30, 12) +
  r(410, 480, 120, 44, C.mint, 8) + r(546, 480, 120, 44, C.sand, 8) +
  // 鉛筆
  `<g transform="rotate(38 900 360)">` + r(870, 150, 60, 330, C.amber, 6) + r(870, 150, 60, 44, C.coral, 6) + r(870, 194, 60, 16, C.gray) + p('M870 480h60l-30 64z', '#f3d2b8') + p('M888 518h24l-12 26z', C.ink) + '</g>';

scenes['blog-speed'] = () => bg(W, H, C.soft, C.pale, C.mint) +
  l('M330 500a280 280 0 1 1 540 0', C.line, 56) + l('M330 500a280 280 0 0 1 130-312', C.coral, 56) + l('M460 188a280 280 0 0 1 280 0', C.amber, 56) + l('M740 188a280 280 0 0 1 130 312', C.teal, 56) +
  l('M600 440l150-170', C.ink, 20) + c(600, 440, 40, C.ink) + c(600, 440, 14, C.white) +
  r(470, 540, 260, 20, C.gray, 10) + lines(130, 150, [120, 80], C.line, 28, 14) + lines(960, 500, [110, 70], C.line, 28, 14);

scenes['blog-seminar'] = () => bg(W, H, C.soft, C.sand, C.pale) +
  r(300, 90, 600, 340, C.ink, 14) + r(316, 106, 568, 308, C.white, 6) +
  r(350, 140, 220, 20, C.ink, 10) + lines(350, 190, [230, 190, 210], C.line, 30, 12) + c(740, 250, 90, C.pale) + p('M740 250v-90a90 90 0 0 1 78 135z', C.blue) + p('M740 250l78 45a90 90 0 0 1-120 34z', C.amber) +
  r(590, 430, 20, 50, C.ink) +
  [0, 1, 2, 3, 4, 5, 6].map((i) => person(180 + i * 140, 610, 110, [C.blue, C.teal, C.coral, C.navy, C.amber, C.teal, C.blue][i], '#f3d2b8', [C.ink, '#5b3a29', C.ink, '#3d3d3d', '#5b3a29', C.ink, '#3d3d3d'][i])).join('');

scenes['blog-accessibility'] = () => bg(W, H, C.soft, C.mint, C.sand) +
  c(380, 338, 190, C.blue) + c(380, 240, 34, C.white) + l('M270 300h220', C.white, 30) + l('M380 300v100', C.white, 30) + l('M380 400l-56 90', C.white, 30) + l('M380 400l56 90', C.white, 30) +
  // 文字の大きさ・色の差
  r(640, 150, 400, 150, C.white, 14) + c(720, 225, 44, C.ink) + c(830, 225, 44, C.blue) + c(940, 225, 44, C.amber) +
  r(640, 330, 400, 200, C.white, 14) + lines(672, 366, [320], C.ink, 0, 26) + lines(672, 420, [280], C.ink, 0, 18) + lines(672, 462, [240], C.gray, 0, 12) + lines(672, 492, [200], C.line, 0, 8);

scenes['blog-news'] = () => bg(W, H, C.pale, C.soft, C.sand) +
  `<g transform="rotate(-12 560 340)">` + p('M380 290l300-130v360l-300-130z', C.blue) + r(300, 290, 100, 100, C.navy, 14) + r(680, 150, 44, 380, C.navy, 22) + p('M330 390h70l30 130h-70z', C.ink) + '</g>' +
  l('M800 230l90-50', C.amber, 18) + l('M820 340h110', C.amber, 18) + l('M800 450l90 50', C.amber, 18);

scenes['blog-security'] = () => bg(W, H, C.soft, C.pale, C.mint) +
  browser(150, 120, 620, 420, r(40, 90, 540, 60, C.soft, 10) + c(76, 120, 14, C.teal) + lines(106, 114, [300], C.line, 0, 12) + lines(40, 190, [540, 500, 520, 420], C.line, 30, 12) + r(40, 330, 160, 46, C.blue, 23)) +
  r(760, 330, 280, 220, C.amber, 24) + l('M820 330v-60a80 80 0 0 1 160 0v60', C.ink, 30) + c(900, 420, 26, C.ink) + r(890, 430, 20, 60, C.ink, 8);

scenes['office'] = () => bg(W, H, '#d9edf7', '#bfe3f2', C.sand) +
  c(960, 150, 60, C.amber) +
  // ビル
  [[120, 250, 150, C.blue], [290, 180, 130, C.navy], [440, 300, 170, C.sky], [630, 220, 120, C.blue], [770, 330, 190, C.navy]].map(([x, y, w, col]) =>
    r(x, y, w, 520 - y, col, 6) + Array.from({ length: Math.floor((500 - y) / 44) }, (_, row) => Array.from({ length: Math.floor((w - 20) / 36) }, (_, col2) => r(x + 16 + col2 * 36, y + 20 + row * 44, 20, 24, (row + col2) % 3 === 0 ? C.amber : '#ffffff', 3, 'opacity="0.75"')).join('')).join('')).join('') +
  // 海と船
  r(0, 520, W, 155, C.sky) + p('M0 520c100-20 200 20 300 0s200 20 300 0s200 20 300 0s200 20 300 0v40H0z', '#d9edf7') +
  p('M880 560h250l-40 60H920z', C.white) + r(960, 510, 80, 50, C.coral, 4) + r(1050, 530, 14, 30, C.ink);

scenes['map'] = () => r(0, 0, W, H, '#e9efe4') +
  // 街区
  [[40, 40, 300, 180], [380, 40, 260, 180], [680, 40, 480, 120], [40, 270, 220, 150], [300, 270, 340, 150], [40, 470, 420, 165], [500, 470, 300, 165], [840, 420, 320, 215]].map(([x, y, w, h], i) => r(x, y, w, h, i % 3 === 0 ? '#f7f3ea' : '#f1ede2', 8)).join('') +
  r(700, 200, 240, 180, '#cfe6c4', 12) + c(760, 260, 26, '#a9d39b') + c(850, 310, 34, '#a9d39b') +
  // 川
  p('M980 0c-40 160 80 260 40 420s40 200 20 255h120V0z', '#bfe3f2') +
  // 道路と線路
  l('M0 245h1200', C.white, 34) + l('M0 445h820', C.white, 26) + l('M360 0v675', C.white, 26) + l('M660 0v675', C.white, 34) +
  l('M0 600l1200-90', C.gray, 12) + l('M0 600l1200-90', C.white, 5, 'stroke-dasharray="26 26"') +
  r(560, 520, 120, 54, C.navy, 10) + c(590, 547, 9, C.white) + c(620, 547, 9, C.white) + c(650, 547, 9, C.white) +
  // ピン
  p('M510 150a70 70 0 0 1 140 0c0 60-70 150-70 150s-70-90-70-150z', C.coral) + c(580, 150, 28, C.white) +
  c(580, 310, 26, C.ink, 'opacity="0.15"');

const avatar = (body, hair, base) => () => r(0, 0, 600, 600, base) + c(300, 640, 330, '#ffffff', 'opacity="0.35"') + person(300, 330, 300, body, '#f3d2b8', hair);
scenes['staff-president'] = avatar(C.navy, '#3d3d3d', C.pale);
scenes['staff-director'] = avatar(C.teal, '#5b3a29', C.mint);
scenes['staff-designer'] = avatar(C.coral, C.ink, '#f8dcd3');
scenes['staff-engineer'] = avatar(C.blue, C.ink, C.sand);

// 製品（800×600）
const device = (inner, base = C.soft) => () => r(0, 0, 800, 600, base) + c(400, 560, 300, '#ffffff', 'opacity="0.5"') + inner;
const leds = (x, y, n, on = C.teal) => Array.from({ length: n }, (_, i) => c(x + i * 30, y, 8, i === 1 ? C.amber : on)).join('');
const ports = (x, y, n, w = 34) => Array.from({ length: n }, (_, i) => r(x + i * (w + 10), y, w, 28, C.ink, 4) + r(x + 8 + i * (w + 10), y + 16, w - 16, 12, C.gray, 2)).join('');
scenes['item-a100'] = device(r(390, 150, 14, 190, C.ink, 7, 'transform="rotate(-14 397 340)"') + r(520, 150, 14, 190, C.ink, 7, 'transform="rotate(14 527 340)"') + r(170, 330, 460, 120, C.white, 18, `stroke="${C.line}" stroke-width="4"`) + r(170, 420, 460, 30, C.pale, 14) + leds(220, 380, 5) + r(210, 450, 40, 16, C.gray, 4) + r(550, 450, 40, 16, C.gray, 4));
scenes['item-s200'] = device(r(90, 250, 620, 130, C.navy, 14) + ports(130, 280, 8) + ports(130, 326, 8) + leds(520, 300, 5) + r(520, 330, 150, 12, C.sky, 6) + r(120, 380, 50, 14, C.gray, 4) + r(630, 380, 50, 14, C.gray, 4), C.sand);
scenes['item-w300'] = device(c(400, 330, 150, C.white, `stroke="${C.line}" stroke-width="4"`) + c(400, 330, 110, C.soft) + c(400, 390, 10, C.teal) + l('M350 330a70 70 0 0 1 100 0', C.blue, 14) + l('M320 300a112 112 0 0 1 160 0', C.blue, 14) + l('M290 270a155 155 0 0 1 220 0', C.sky, 14), C.mint);
scenes['item-g400'] = device(r(150, 260, 500, 150, C.ink, 16) + ports(190, 350, 5) + leds(200, 300, 4) + r(480, 280, 130, 110, C.amber, 16) + l('M515 320v-22a30 30 0 0 1 60 0v22', C.ink, 10) + r(505, 320, 80, 54, C.ink, 8) + c(545, 345, 8, C.amber), C.pale);
scenes['item-c500'] = device(r(360, 130, 80, 110, C.gray, 8) + r(300, 110, 200, 30, C.ink, 8) + p('M220 240h360v40a180 180 0 0 1-360 0z', C.white, `stroke="${C.line}" stroke-width="4"`) + c(400, 300, 86, C.ink) + c(400, 300, 54, C.navy) + c(400, 300, 26, C.sky) + c(420, 282, 9, C.white) + c(520, 262, 8, C.coral), C.soft);
scenes['item-u600'] = device(r(250, 130, 300, 380, C.ink, 20) + r(280, 170, 240, 120, C.navy, 10) + r(300, 200, 60, 60, C.teal, 6) + r(366, 200, 60, 60, C.teal, 6) + r(432, 200, 60, 60, C.amber, 6) + r(498, 216, 10, 28, C.gray, 3) + leds(300, 330, 4) + c(400, 420, 40, C.navy) + l('M410 396l-26 30h30l-26 30', C.amber, 8), C.sand);
scenes['item-p250'] = device(r(140, 270, 520, 110, C.white, 14, `stroke="${C.line}" stroke-width="4"`) + ports(180, 296, 8) + leds(200, 356, 8, C.amber) + l('M400 380v70', C.ink, 10) + l('M370 450h60', C.ink, 10) + l('M386 200l-22 36h34l-22 36', C.amber, 10), C.mint);

const sizes = (name) => (name.startsWith('staff-') ? [600, 600] : name.startsWith('item-') ? [800, 600] : [W, H]);

const browserApp = await chromium.launch();
const page = await browserApp.newPage({ deviceScaleFactor: 1 });
for (const [name, draw] of Object.entries(scenes)) {
  const [w, h] = sizes(name);
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${draw()}</svg></body>`);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), clip: { x: 0, y: 0, width: w, height: h } });
  console.log(`${name}.png`);
}
await browserApp.close();
