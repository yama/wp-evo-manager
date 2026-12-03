/**
 * 右ペインのルーティング。
 *
 *   #/                     ホーム（ダッシュボード）
 *   #/resource/:id         コンテンツの編集
 *   #/new/:type?parent=ID  コンテンツの新規作成
 *   #/list/:type?parent=ID 一覧（parent 指定で子ページの一覧）
 *   #/media                メディア
 *   #/users  #/user/:id|new
 *   #/terms/:taxonomy
 *   #/plugins  #/themes
 *   #/settings/:section
 *   #/welcome              はじめに・困ったとき
 *   #/elements/:tab        部品（ショートコード・パターン・フォーム・カスタムフィールド）
 *   #/log?object=ID        操作の記録（object 指定で 1 つのコンテンツの履歴）
 *   #/classic?url=...      標準画面を iframe で表示
 */
import { useApp } from '../lib/app-context';
import { EmptyState } from '../components/ui';
import Dashboard from './Dashboard';
import ResourceEdit from './ResourceEdit';
import ResourceList from './ResourceList';
import Classic from './Classic';
import Media from './Media';
import Users from './Users';
import UserEdit from './UserEdit';
import Terms from './Terms';
import Plugins from './Plugins';
import Themes from './Themes';
import Settings from './Settings';
import Welcome from './Welcome';
import Elements from './Elements';
import FieldGroupEdit from './FieldGroupEdit';
import Log from './Log';

const { useEffect } = window.wp.element;
const { __ } = window.wp.i18n;

export default function Router({ route }) {
  const app = useApp();
  const { name, parts, query } = route;

  // 編集画面以外ではツリーの選択を解除（標準画面の iframe は、開いている投稿に合わせて Classic.jsx が決める）
  useEffect(() => {
    if (name !== 'resource' && name !== 'classic') app.setCurrent(null);
    app.setDirty(false);
    const main = document.getElementById('wpem-main');
    if (main) main.scrollTop = 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 画面（route.raw）が変わったときだけ動かす。name は route.raw から決まる。app は状態が変わるたびに新しくなり、足すと未保存の印を消してしまう
  }, [route.raw]);

  switch (name) {
    case 'home':
      return <Dashboard focus={query.focus} />;
    case 'resource':
      return <ResourceEdit key={`r${parts[0]}-${query.tab || ''}-${route.seq || ''}`} id={parseInt(parts[0], 10)} tab={query.tab} />;
    case 'new':
      return <ResourceEdit key={`n${parts[0]}${query.parent || ''}${query.link || ''}${route.seq || ""}`} type={parts[0]} parent={parseInt(query.parent || '0', 10)} link={query.link === '1'} />;
    case 'list':
      return <ResourceList key={`${parts[0]}${query.parent || ''}-${route.seq || ''}`} type={parts[0]} parent={query.parent ? parseInt(query.parent, 10) : undefined} query={query} />;
    case 'media':
      return <Media query={query} />;
    case 'users':
      return <Users query={query} />;
    case 'user':
      return <UserEdit key={parts[0]} id={parts[0] === 'new' ? 0 : parseInt(parts[0], 10)} />;
    case 'terms':
      return <Terms key={parts[0]} taxonomy={parts[0]} />;
    case 'plugins':
      return <Plugins query={query} />;
    case 'themes':
      return <Themes />;
    case 'settings':
      return <Settings key={parts[0] || 'general'} section={parts[0] || 'general'} />;
    case 'welcome':
      return <Welcome />;
    case 'elements':
      // #/elements/fields/new・#/elements/fields/:key は、フィールドグループの作成・編集
      if (parts[0] === 'fields' && parts[1]) return <FieldGroupEdit key={parts[1]} groupKey={parts[1]} />;
      return <Elements key={parts[0] || 'shortcodes'} tab={parts[0] || 'shortcodes'} />;
    case 'log':
      return <Log query={query} />;
    case 'classic':
      return <Classic key={query.url} url={query.url} title={query.title} />;
    default:
      return <EmptyState icon="warning">{__('Screen not found.', 'wp-evo-manager')}</EmptyState>;
  }
}
