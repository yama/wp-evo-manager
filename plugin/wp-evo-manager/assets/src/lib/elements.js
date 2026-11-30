/**
 * エレメント（ショートコード・パターン・フォーム）の取得。画面をまたいで使うので一度だけ読み込む。
 */
import { api } from './api';

let cache = null;

export function loadElements(force = false) {
  if (!cache || force) {
    cache = api('/wpem/v1/elements').catch((e) => {
      cache = null;
      throw e;
    });
  }
  return cache;
}

/** 提供元ごとにまとめる（WordPress 本体 → プラグイン → 必須プラグイン → テーマ）。 */
export function groupByProvider(shortcodes) {
  const groups = [];
  const index = {};
  shortcodes.forEach((s) => {
    const key = `${s.provider.type}:${s.provider.slug}`;
    if (!index[key]) {
      index[key] = { key, provider: s.provider, items: [] };
      groups.push(index[key]);
    }
    index[key].items.push(s);
  });
  return groups;
}

export async function copyText(text) {
  try {
    await window.navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    // クリップボード API が使えない環境（http など）向け
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** この件数を超えるときだけ絞り込み欄を出す（数件なら一覧を見たほうが早い） */
export const FILTER_THRESHOLD = 8;
