/**
 * カスタムフィールドの「未保存の入力」（draft）の計算（components/CustomFields.jsx 用）。画面の状態を持たない関数だけを置く。
 *
 *   draft  … { acf: { キー: 値 }, meta: { キー: 値 }, rows: { meta_id: { key, value } }, added: [{ tmp, key, value }], deleted: [meta_id] }
 *   errors … { acf: { キー: 文言 }, meta: { キー: 文言 }, rows: { meta_id: 文言 }, added: { tmp: 文言 }, general: [文言] }
 *
 * 保存の流れ: snapshot(draft) で送信する時点の入力を写し、buildRequest() で送り、応答を mapErrors() で項目ごとのエラーに、
 * reconcile() で「応答を待つ間の入力とエラーになった項目だけを残した draft」にする。
 */

export const emptyDraft = () => ({ acf: {}, meta: {}, rows: {}, added: [], deleted: [] });
export const emptyErrors = () => ({ acf: {}, meta: {}, rows: {}, added: {}, general: [] });
export const isEmptyDraft = (d) => !Object.keys(d.acf).length && !Object.keys(d.meta).length && !Object.keys(d.rows).length && !d.added.length && !d.deleted.length;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 送信する時点の入力の写し。応答を待つ間は、これが「送信中」の内容になる
 * @returns {{ draft: object, added: object[] }} added は実際に送る追加行（名前も値も空の追加行は送らない）
 */
export function snapshot(draft) {
  return { draft, added: draft.added.filter((a) => a.key.trim() !== '' || a.value !== '') };
}

/**
 * 削除を送信して応答を待っている行か（meta_id）。応答までは「元に戻す」を止める
 * （取り消しても行はサーバーではもう消えているかもしれず、取り消したことだけが失われるため。
 * 失敗した削除は、応答のあとも「削除する」のまま残るので、そこで取り消せる）
 */
export const isDeleting = (sent, mid) => !!sent && sent.draft.deleted.includes(mid);

/**
 * 追加を送信して応答を待っている行か（tmp）。応答までは「削除」を止める（値の編集はできる。送信していない追加行は削除できる）。
 * サーバーではもう追加されているかもしれず、消すと応答の行と照合できずに、消したはずの行が保存される
 */
export const isSending = (sent, tmp) => !!sent && sent.added.some((a) => a.tmp === tmp);

/** POST /wpem/v1/fields/{id} の本文 */
export function buildRequest(sent) {
  const d = sent.draft;
  return {
    acf: d.acf,
    meta: d.meta,
    custom: {
      update: Object.entries(d.rows)
        .filter(([mid]) => !d.deleted.includes(Number(mid)))
        .map(([mid, row]) => ({ meta_id: Number(mid), key: row.key, value: row.value })),
      add: sent.added.map((a) => ({ key: a.key, value: a.value })),
      delete: d.deleted,
    },
  };
}

/**
 * 応答のエラーを、画面の項目ごとのエラーにする（追加行は送った順の番号 → tmp）
 * @returns {{ errors: object, deleteFailed: number[] }} deleteFailed は削除できなかった行（meta_id）
 */
export function mapErrors(sent, r) {
  const errors = emptyErrors();
  Object.assign(errors.acf, r.errors.acf);
  Object.assign(errors.meta, r.errors.meta);
  const deleteFailed = [];
  (r.errors.custom || []).forEach((e) => {
    if (e.op === 'add' && sent.added[e.index]) errors.added[sent.added[e.index].tmp] = e.message;
    else if (e.op === 'update' || e.op === 'delete') {
      errors.rows[e.meta_id] = e.message;
      if (e.op === 'delete') deleteFailed.push(e.meta_id);
    } else errors.general.push(e.message);
  });
  return { errors, deleteFailed };
}

/**
 * 保存の応答のあとに残す入力: 送信後に入力した項目と、エラーになった項目
 * @param cur  いまの入力
 * @param sent 送信した時点の写し（snapshot()）
 * @param r    応答
 * @param mapped mapErrors() の結果
 */
export function reconcile(cur, sent, r, { errors, deleteFailed }) {
  const was = sent.draft;
  const next = emptyDraft();
  ['acf', 'meta'].forEach((src) => {
    Object.keys(cur[src]).forEach((k) => {
      if (errors[src][k] || !(k in was[src]) || !same(cur[src][k], was[src][k])) next[src][k] = cur[src][k];
    });
  });
  Object.keys(cur.rows).forEach((mid) => {
    if (errors.rows[mid] || !(mid in was.rows) || !same(cur.rows[mid], was.rows[mid])) next.rows[mid] = cur.rows[mid];
  });
  next.deleted = cur.deleted.filter((mid) => !was.deleted.includes(mid) || deleteFailed.includes(mid));
  // 追加できた行は、サーバーが返した meta_id の行になる。送信後にさらに編集していたら、その行の更新として残す
  // （追加行のまま残すと、次の保存でもう一度追加して重複する）
  const addedId = {};
  (r.added || []).forEach((a) => {
    if (sent.added[a.index]) addedId[sent.added[a.index].tmp] = a.meta_id;
  });
  next.added = cur.added.filter((a) => {
    const s = was.added.find((x) => x.tmp === a.tmp);
    if (!s) return true;
    if (addedId[a.tmp]) {
      if (!same(a, s)) next.rows[addedId[a.tmp]] = { key: a.key, value: a.value };
      return false;
    }
    return !!errors.added[a.tmp] || !same(a, s);
  });
  return next;
}

/** 当てはまらなくなった項目の入力を、通知に出すための文字列にする（選択肢はラベルで） */
function displayValue(field, value) {
  const choices = (field && field.choices) || [];
  const one = (v) => {
    const c = choices.find((x) => x.value === v);
    return c ? c.label : String(v == null ? '' : v);
  };
  return Array.isArray(value) ? value.map(one).join(', ') : one(value);
}

const acfFields = (data) => {
  const out = {};
  ((data && data.groups) || []).forEach((g) => g.source === 'acf' && g.fields.forEach((f) => (out[f.key] = f)));
  return out;
};

/**
 * 新しい定義（data）に当てはまらなくなった ACF の項目の入力を、draft から外す
 * @param before 読み直す前の定義（外した入力のラベルと、選択肢のラベルに使う）
 * @returns {{ draft: object, gone: { key, label, value }[] }} gone は外した入力（通知に出す）
 */
export function dropOrphans(draft, data, before) {
  const now = acfFields(data);
  const old = acfFields(before);
  const acf = {};
  const gone = [];
  Object.keys(draft.acf).forEach((k) => {
    if (now[k]) acf[k] = draft.acf[k];
    else gone.push({ key: k, label: old[k] ? old[k].label : k, value: displayValue(old[k], draft.acf[k]) });
  });
  return { draft: { ...draft, acf }, gone };
}
