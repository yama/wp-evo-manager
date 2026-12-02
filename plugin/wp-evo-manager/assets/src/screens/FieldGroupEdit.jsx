/**
 * フィールドグループの作成・編集（#/elements/fields/new・#/elements/fields/:key）。
 *
 * Evo 管理画面の中で編集する画面は、次の更新で作る。いまは案内だけを出し、ルートと読み込み（一覧と同じ
 * /wpem/v1/elements/fields。グループのキー・ID・保存されているままの条件・項目のキーと設定を含む）を用意しておく。
 * それまでの間は、ACF の画面へ進む小さなリンクを出す（DB に保存されたグループと、新規作成）。
 */
import { api, errorMessage } from '../lib/api';
import { href, classicHref } from '../lib/app-context';
import { Icon, ScreenHeader, Spinner } from '../components/ui';
import { locationSentence } from './ElementsFields';

const { useState, useEffect } = window.wp.element;
const { __ } = window.wp.i18n;

export default function FieldGroupEdit({ groupKey }) {
  const isNew = groupKey === 'new';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/wpem/v1/elements/fields')
      .then(setData)
      .catch((e) => setError(errorMessage(e)));
  }, []);

  const acf = data && data.acf;
  const group = acf && acf.active && !isNew ? acf.groups.find((g) => g.key === groupKey) : null;
  const title = isNew ? __('Create field group', 'wp-evo-manager') : __('Edit field group', 'wp-evo-manager');
  const back = (
    <a className="wpem-btn wpem-btn--default" href={href('elements/fields')}>
      <Icon name="arrow-left-alt2" />
      <span>{__('Back to the list', 'wp-evo-manager')}</span>
    </a>
  );

  let body;
  if (error) body = <div className="wpem-notice wpem-notice--error">{error}</div>;
  else if (!data) body = <Spinner />;
  else if (!acf.active || !acf.can_manage) body = <div className="wpem-notice wpem-notice--warning">{__('You do not have permission to manage field groups.', 'wp-evo-manager')}</div>;
  else if (!isNew && !group) body = <div className="wpem-notice wpem-notice--warning">{__('Field group not found.', 'wp-evo-manager')}</div>;
  else {
    // 新規は ACF の作成画面、既存は DB に保存されたグループだけ ACF の編集画面へ進める
    const acfUrl = isNew ? acf.create_url : group.edit_url;
    body = (
      <div className="wpem-panel wpem-fieldgroup-edit" data-group={group ? group.key : 'new'}>
        {group && (
          <>
            <h2 className="wpem-panel__title">{group.title}</h2>
            <ul className="wpem-fields__rules">
              {group.location.map((and, i) => (
                <li key={i}>{locationSentence(and)}</li>
              ))}
            </ul>
          </>
        )}
        <div className="wpem-notice">{__('The field group editor is coming in the next update.', 'wp-evo-manager')}</div>
        {group && group.source !== 'db' && <p className="wpem-muted">{__('This group is defined in code or a JSON file, so it is changed where it is defined.', 'wp-evo-manager')}</p>}
        {acfUrl && (
          <p>
            <a className="wpem-fields__acf-link" href={classicHref(acfUrl, group ? group.title : title)}>
              {__('Open in ACF’s screen', 'wp-evo-manager')}
            </a>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="wpem-screen">
      <ScreenHeader title={title} icon="forms">
        {back}
      </ScreenHeader>
      {body}
    </div>
  );
}
