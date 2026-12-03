/**
 * 部品 → カスタムフィールド（MODX のテンプレート変数の一覧にあたる）。
 *
 * カスタムフィールドの定義を一覧する（読み取り専用）。値の編集は、編集画面の「カスタムフィールド」タブで行う。
 *   - ACF のフィールドグループ: 表示する条件（文にして出す）・当てはまるコンテンツの例・項目・定義の場所
 *   - 登録済みのメタ: register_post_meta() で REST に公開されたもの（コードで定義される）
 * ACF の用語（フィールドグループ・ロケーションルール・フィールドタイプ）は、ふつうの言葉の説明を添える（Term）。
 * フィールドグループの作成・編集は #/elements/fields/new・#/elements/fields/:key（FieldGroupEdit.jsx）で行う。
 * DB に保存されたグループは「編集」「複製」、コード・JSON のグループは「定義を見る」（読み取り専用）。
 */
import { api, boot, errorMessage } from '../lib/api';
import { useApp, href, classicHref } from '../lib/app-context';
import { Button, Icon, EmptyState, StatusBadge, Notice } from '../components/ui';

const { useState } = window.wp.element;
const { __, _n, _x, sprintf } = window.wp.i18n;

/** 項目がこの数を超えるグループは、項目の一覧を畳んでおく */
const OPEN_FIELDS_MAX = 8;

/** フィールドグループの作成・編集の操作を出せるか（ACF の設定 capability を持つか。サーバーが判定する） */
export const canManageAcf = (fields) => !!(fields && fields.acf && fields.acf.active && fields.acf.can_manage);

/** タブの件数（フィールドグループ + 登録済みのメタ） */
export const fieldsCount = (fields) => (fields.acf.active ? fields.acf.groups.length : 0) + fields.meta.length;

/** 用語の説明（マウスを乗せる・フォーカスすると出る） */
function Term({ children, tip }) {
  return (
    <span className="wpem-term" title={tip} tabIndex={0}>
      {children}
    </span>
  );
}

const TIPS = {
  group: () => __('Field group: a set of input fields that are added to the edit screen together.', 'wp-evo-manager'),
  location: () => __('Called “location rules” in ACF: the conditions that decide which content gets this group, for example “pages only”.', 'wp-evo-manager'),
  type: () => __('Field type: the kind of input, such as one line of text, an image, or a date.', 'wp-evo-manager'),
};

/** 条件 1 つを、文の一部（「状態が下書き」）にする。==／!= 以外の演算子は ACF のラベルを並べる */
function conditionText(rule) {
  const v = rule.value_label;
  const eq = rule.operator === '==';
  if (!eq && rule.operator !== '!=') return `${rule.param_label} ${rule.operator_label} ${v}`;
  switch (rule.param) {
    case 'post_type':
      return eq
        ? sprintf(/* translators: %s: post type name (e.g. Page). Part of a sentence: "When <this>" */ __('the post type is %s', 'wp-evo-manager'), v)
        : sprintf(/* translators: %s: post type name (e.g. Page). Part of a sentence: "When <this>" */ __('the post type is not %s', 'wp-evo-manager'), v);
    case 'post_status':
      return eq
        ? sprintf(/* translators: %s: post status (e.g. Draft). Part of a sentence: "When <this>" */ __('the status is %s', 'wp-evo-manager'), v)
        : sprintf(/* translators: %s: post status (e.g. Draft). Part of a sentence: "When <this>" */ __('the status is not %s', 'wp-evo-manager'), v);
    case 'page_template':
    case 'post_template':
      return eq
        ? sprintf(/* translators: %s: template name. Part of a sentence: "When <this>" */ __('the template is %s', 'wp-evo-manager'), v)
        : sprintf(/* translators: %s: template name. Part of a sentence: "When <this>" */ __('the template is not %s', 'wp-evo-manager'), v);
    case 'page_parent':
      return eq
        ? sprintf(/* translators: %s: title of the parent page. Part of a sentence: "When <this>" */ __('the parent page is “%s”', 'wp-evo-manager'), v)
        : sprintf(/* translators: %s: title of the parent page. Part of a sentence: "When <this>" */ __('the parent page is not “%s”', 'wp-evo-manager'), v);
    case 'post_taxonomy':
    case 'post_category':
      return eq
        ? sprintf(/* translators: %s: term name (category, tag…). Part of a sentence: "When <this>" */ __('it has the term “%s”', 'wp-evo-manager'), v)
        : sprintf(/* translators: %s: term name (category, tag…). Part of a sentence: "When <this>" */ __('it does not have the term “%s”', 'wp-evo-manager'), v);
    default:
      return eq
        ? sprintf(/* translators: 1: name of the condition (e.g. Page Type), 2: value. Part of a sentence: "When <this>" */ __('%1$s is %2$s', 'wp-evo-manager'), rule.param_label, v)
        : sprintf(/* translators: 1: name of the condition (e.g. Page Type), 2: value. Part of a sentence: "When <this>" */ __('%1$s is not %2$s', 'wp-evo-manager'), rule.param_label, v);
  }
}

/**
 * AND でつながる条件の組を 1 つの文にする（「固定ページで、状態が下書きのとき」）。
 * 「投稿タイプが ○○」は主語にして、残りの条件を続ける。
 */
export function locationSentence(and) {
  const i = and.findIndex((r) => r.param === 'post_type' && r.operator === '==');
  const subject = i >= 0 ? and[i].value_label : '';
  const conditions = and
    .filter((r, j) => j !== i)
    .map(conditionText)
    .join(_x(', and ', 'between two conditions of a sentence', 'wp-evo-manager'));
  if (subject && !conditions) {
    /* translators: %s: post type name (e.g. Page) */
    return sprintf(__('On every “%s”', 'wp-evo-manager'), subject);
  }
  if (subject) {
    /* translators: 1: post type name (e.g. Page), 2: conditions (e.g. "the status is Draft") */
    return sprintf(__('On “%1$s”, when %2$s', 'wp-evo-manager'), subject, conditions);
  }
  /* translators: %s: conditions (e.g. "the status is Draft") */
  return sprintf(__('When %s', 'wp-evo-manager'), conditions);
}

/** 表示する条件。組どうしは「または」（フィールドグループの編集画面でも、入力中の条件を文にして見せるのに使う） */
export function Location({ location }) {
  if (!location.length) return <span className="wpem-muted">{__('No conditions are set, so it is not shown anywhere.', 'wp-evo-manager')}</span>;
  return (
    <ul className="wpem-fields__rules">
      {location.map((and, i) => (
        <li key={i}>
          {i > 0 && <span className="wpem-fields__or">{_x('or', 'between two sets of conditions', 'wp-evo-manager')}</span>}
          <span className="wpem-fields__rule">{locationSentence(and)}</span>
        </li>
      ))}
    </ul>
  );
}

function SourceBadge({ source }) {
  if (source === 'code') {
    return (
      <span className="wpem-badge" title={__('Registered with PHP code by a plugin or the theme. It cannot be edited from the admin screen.', 'wp-evo-manager')}>
        {__('Defined in code', 'wp-evo-manager')}
      </span>
    );
  }
  if (source === 'json') {
    return (
      <span className="wpem-badge wpem-badge--info" title={__('Loaded from a JSON file (acf-json) in the theme. It can be edited after syncing it in ACF.', 'wp-evo-manager')}>
        {__('Defined in JSON (sync available)', 'wp-evo-manager')}
      </span>
    );
  }
  return null;
}

/** どのコンテンツに出るか: 件数と、当てはまるコンテンツの例 */
function AppearsOn({ group }) {
  if (!group.active) return <span className="wpem-muted">{__('Inactive, so it is not shown on any content now.', 'wp-evo-manager')}</span>;
  if (group.preview === null || group.preview === undefined) {
    return <span className="wpem-muted wpem-fields__complex">{__('Decided by more complex conditions, so the matching content is not listed here.', 'wp-evo-manager')}</span>;
  }
  const { usage } = group;
  const counted = usage !== null && usage !== undefined;
  /* translators: %d: number of items */
  const count = counted ? sprintf(_n('%d item', '%d items', usage, 'wp-evo-manager'), usage) : '';
  if (counted && usage === 0) return <span className="wpem-muted wpem-fields__usage">{__('No content matches now.', 'wp-evo-manager')}</span>;
  return (
    <div className="wpem-fields__appears">
      {counted ? (
        <span className="wpem-fields__usage" title={__('Number of items that match the conditions, among the content you can edit here (trash excluded).', 'wp-evo-manager')}>
          {count}
        </span>
      ) : (
        <span
          className="wpem-fields__usage wpem-muted"
          title={
            group.usage_limited
              ? __('Not counted: some of this content belongs to other users or is otherwise not editable by you.', 'wp-evo-manager')
              : __('Not counted: there are several sets of conditions that may overlap.', 'wp-evo-manager')
          }
        >
          —
        </span>
      )}
      {group.preview.length > 0 && (
        <ul className="wpem-fields__preview">
          <li className="wpem-muted">{_x('e.g.', 'before a list of example posts', 'wp-evo-manager')}</li>
          {group.preview.map((p) => (
            <li key={p.id}>
              <a className={`wpem-title-link is-${p.status}`} href={href(`resource/${p.id}`, { tab: 'fields' })}>
                {p.title || __('(no title)', 'wp-evo-manager')}
              </a>
              {p.status !== 'publish' && (
                <>
                  {' '}
                  <StatusBadge status={p.status} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FieldRows({ fields }) {
  return (
    <table className="wpem-table wpem-fields__table">
      <thead>
        <tr>
          <th>{__('Label', 'wp-evo-manager')}</th>
          <th>{__('Name', 'wp-evo-manager')}</th>
          <th>
            <Term tip={TIPS.type()}>{__('Type', 'wp-evo-manager')}</Term>
          </th>
        </tr>
      </thead>
      <tbody>
        {fields.map((f, i) =>
          f.layout ? (
            <tr key={f.key || i} className="wpem-fields__section" data-field={f.key}>
              <th colSpan={3}>
                {f.label} <span className="wpem-muted">{f.type_label}</span>
              </th>
            </tr>
          ) : (
            <tr key={f.key || i} data-field={f.key}>
              <td style={f.depth ? { paddingLeft: 16 + f.depth * 18 } : undefined}>
                {f.flex && <span className="wpem-muted wpem-fields__flex">{f.flex} › </span>}
                {f.label || <span className="wpem-muted">{__('(no label)', 'wp-evo-manager')}</span>}
                {f.required && (
                  <span className="wpem-fields__required" title={__('Required', 'wp-evo-manager')}>
                    {' '}
                    *
                  </span>
                )}
              </td>
              <td>{f.name && <code className="wpem-elements__code">{f.name}</code>}</td>
              <td className="wpem-muted">{f.type_label}</td>
            </tr>
          )
        )}
      </tbody>
    </table>
  );
}

function Group({ group, canManage, onChanged }) {
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const count = group.fields.filter((f) => !f.layout).length;
  /* translators: %d: number of fields */
  const countText = sprintf(_n('%d field', '%d fields', count, 'wp-evo-manager'), count);
  const duplicate = async () => {
    setBusy(true);
    try {
      const copy = await api({ path: `/wpem/v1/elements/fields/${encodeURIComponent(group.key)}/duplicate`, method: 'POST' });
      /* translators: %s: title of the new field group */
      app.toast(sprintf(__('Duplicated as “%s”.', 'wp-evo-manager'), copy.title), 'success');
      if (onChanged) onChanged();
    } catch (e) {
      app.toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="wpem-fields__group" data-group={group.key}>
      <header className="wpem-fields__group-head">
        <div className="wpem-fields__group-title">
          <strong>{group.title || __('(no title)', 'wp-evo-manager')}</strong>{' '}
          {group.active ? <span className="wpem-badge wpem-badge--active">{__('Active', 'wp-evo-manager')}</span> : <span className="wpem-badge wpem-badge--inactive">{__('Inactive', 'wp-evo-manager')}</span>}
          <SourceBadge source={group.source} />
        </div>
        {/* 編集できるのは DB に保存されたグループだけ（コード・JSON だけのグループは定義元を直す） */}
        {canManage && group.source === 'db' && (
          <div className="wpem-fields__group-actions">
            <a className="wpem-btn wpem-btn--ghost" href={href(`elements/fields/${group.key}`)}>
              <Icon name="edit" />
              <span>{__('Edit', 'wp-evo-manager')}</span>
            </a>
            <Button variant="ghost" icon="admin-page" busy={busy} onClick={duplicate} title={__('Make a copy of this field group, with all its fields', 'wp-evo-manager')}>
              {__('Duplicate', 'wp-evo-manager')}
            </Button>
          </div>
        )}
        {/* コード・JSON のグループは、定義を読み取り専用で見られる */}
        {canManage && group.source !== 'db' && (
          <a className="wpem-btn wpem-btn--ghost" href={href(`elements/fields/${group.key}`)}>
            <Icon name="visibility" />
            <span>{__('View definition', 'wp-evo-manager')}</span>
          </a>
        )}
      </header>
      {group.description && <p className="wpem-muted wpem-fields__desc">{group.description}</p>}
      <dl className="wpem-fields__facts">
        <dt>
          <Term tip={TIPS.location()}>{__('Shown when', 'wp-evo-manager')}</Term>
        </dt>
        <dd className="wpem-fields__location">
          <Location location={group.location} />
        </dd>
        <dt>{__('Appears on', 'wp-evo-manager')}</dt>
        <dd>
          <AppearsOn group={group} />
        </dd>
      </dl>
      {group.fields.length === 0 ? (
        <p className="wpem-muted wpem-fields__desc">{__('This group has no fields.', 'wp-evo-manager')}</p>
      ) : (
        <details className="wpem-fields__fields" open={group.fields.length <= OPEN_FIELDS_MAX}>
          <summary>{countText}</summary>
          <FieldRows fields={group.fields} />
        </details>
      )}
    </section>
  );
}

/** ACF が無いときの案内（項目の定義は ACF かコードで行う） */
function NoAcf({ acf }) {
  const caps = boot.user.caps;
  return (
    <Notice className="wpem-fields__noacf">
      <p>{__('Field groups are defined with the Advanced Custom Fields (ACF) plugin, or in code with register_post_meta(). ACF is not active on this site.', 'wp-evo-manager')}</p>
      {acf.installed && caps.activate_plugins && (
        <a className="wpem-btn wpem-btn--default" href={href('plugins')}>
          <Icon name="admin-plugins" />
          <span>{__('Activate ACF on the Plugins screen', 'wp-evo-manager')}</span>
        </a>
      )}
      {!acf.installed && caps.install_plugins && (
        <a className="wpem-btn wpem-btn--default" href={href('plugins', { slug: 'advanced-custom-fields' })}>
          <Icon name="download" />
          <span>{__('Install ACF on the Plugins screen', 'wp-evo-manager')}</span>
        </a>
      )}
    </Notice>
  );
}

function defaultText(m) {
  if (!m.has_default) return <span className="wpem-muted">—</span>;
  if (m.default === true) return <code>true</code>;
  if (m.default === false) return <code>false</code>;
  if (m.default === '') return <span className="wpem-muted">{__('(empty)', 'wp-evo-manager')}</span>;
  return <code>{String(m.default)}</code>;
}

export default function FieldsOverview({ fields, filter, onChanged }) {
  const q = (filter || '').trim().toLowerCase();
  const has = (...texts) => !q || texts.some((t) => String(t || '').toLowerCase().includes(q));
  const groups = fields.acf.active ? fields.acf.groups.filter((g) => has(g.title, g.key, ...g.fields.map((f) => `${f.label} ${f.name}`))) : [];
  const meta = fields.meta.filter((m) => has(m.key, m.description, m.subtype_label));
  return (
    <div className="wpem-fields">
      <div className="wpem-fields__intro">
        <p>
          <strong>{__('What is a field group?', 'wp-evo-manager')}</strong>{' '}
          {__('A set of extra input fields, such as a subtitle, a price, or an image, that is added to the edit screen.', 'wp-evo-manager')}
        </p>
        <p>
          <strong>{__('Where do the fields appear?', 'wp-evo-manager')}</strong>{' '}
          {__('Each group has conditions (“pages only”, “only while a draft”, and so on). On content that matches, the fields appear on the “Custom fields” tab of the edit screen.', 'wp-evo-manager')}
        </p>
        <p>
          <strong>{__('Coming from MODX?', 'wp-evo-manager')}</strong>{' '}
          {__('A field is a template variable. A field group does what assigning template variables to a template does: it decides which content gets them.', 'wp-evo-manager')}
        </p>
      </div>

      <h2 className="wpem-fields__heading">
        <Icon name="forms" />
        <Term tip={TIPS.group()}>{__('Field groups', 'wp-evo-manager')}</Term>
        {canManageAcf(fields) && fields.acf.list_url && (
          <a className="wpem-fields__acf-link" href={classicHref(fields.acf.list_url, __('Field groups', 'wp-evo-manager'))}>
            {__('Open in ACF’s screen', 'wp-evo-manager')}
          </a>
        )}
      </h2>
      {!fields.acf.active ? (
        <NoAcf acf={fields.acf} />
      ) : groups.length === 0 ? (
        <EmptyState icon="forms">{q ? __('No field groups match.', 'wp-evo-manager') : __('There are no field groups yet.', 'wp-evo-manager')}</EmptyState>
      ) : (
        groups.map((g) => <Group key={g.key} group={g} canManage={canManageAcf(fields)} onChanged={onChanged} />)
      )}

      <h2 className="wpem-fields__heading">
        <Icon name="editor-code" /> {__('Registered meta', 'wp-evo-manager')}
      </h2>
      <p className="wpem-muted wpem-fields__desc">{__('Meta keys registered in code with register_post_meta() and exposed to the REST API. They are defined by a plugin or the theme and cannot be changed here.', 'wp-evo-manager')}</p>
      {meta.length === 0 ? (
        <EmptyState icon="editor-code">{q ? __('No registered meta matches.', 'wp-evo-manager') : __('There is no registered meta.', 'wp-evo-manager')}</EmptyState>
      ) : (
        <table className="wpem-table wpem-fields__meta">
          <thead>
            <tr>
              <th>{__('Key', 'wp-evo-manager')}</th>
              <th>{__('Post type', 'wp-evo-manager')}</th>
              <th>{__('Type', 'wp-evo-manager')}</th>
              <th>{__('Values', 'wp-evo-manager')}</th>
              <th>{__('Default', 'wp-evo-manager')}</th>
              <th>{__('Description', 'wp-evo-manager')}</th>
            </tr>
          </thead>
          <tbody>
            {meta.map((m) => (
              <tr key={`${m.subtype}:${m.key}`} data-meta={m.key}>
                <td>
                  <code className="wpem-elements__code">{m.key}</code>
                </td>
                <td>{m.subtype ? m.subtype_label || m.subtype : __('All post types', 'wp-evo-manager')}</td>
                <td className="wpem-muted">{m.type}</td>
                <td className="wpem-muted">{m.single ? _x('Single', 'meta value', 'wp-evo-manager') : _x('Multiple', 'meta value', 'wp-evo-manager')}</td>
                <td>{defaultText(m)}</td>
                <td className="wpem-muted">{m.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
