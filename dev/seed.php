<?php
/**
 * サンプルデータ投入（wp eval-file で実行）。既に投入済みなら何もしない。
 *
 * 架空の Web 制作会社「みなとウェブワークス」のサイトとして、固定ページ・お知らせ・マニュアル・製品を作る。
 * 本文はクラシックな HTML（Evo 管理画面のリッチテキスト／HTML 直接編集の両方で扱える）。
 * 見た目の部品（.dev-cards など）は開発用テーマ dev/themes/wpem-dev-theme で定義している。
 *
 * E2E テストが前提にしているため、タイトル・階層・状態・作成順（ID）は変えないこと。
 * 本文の肉付け・ページの追加・画像の取り込みは、このあとに実行する seed-content.php が行う。
 */
if ( get_option( 'wpem_dev_seeded' ) ) {
	WP_CLI::log( 'サンプルデータは投入済みです。' );
	return;
}

$make = function ( $type, $title, $parent = 0, $order = 0, $status = 'publish', $extra = array() ) {
	return wp_insert_post( wp_slash( array_merge( array(
		'post_type'    => $type,
		'post_title'   => $title,
		'post_status'  => $status,
		'post_parent'  => $parent,
		'menu_order'   => $order,
		'post_content' => '<p>' . esc_html( $title ) . ' のページです。</p>',
	), $extra ) ) );
};

$c = array();

$c['home'] = <<<'HTML'
<h2>私たちにできること</h2>
<p class="dev-lead">Web サイトは公開してからが本番です。みなとウェブワークスは、制作だけでなく「自分たちで更新し続けられる仕組み」づくりを大切にしています。</p>
<div class="dev-cards">
<div class="dev-card"><h3>Web サイト制作</h3><p>コーポレートサイトから EC サイトまで。目的の整理から設計・デザイン・実装まで一貫して担当します。</p></div>
<div class="dev-card"><h3>CMS 導入・運用設計</h3><p>WordPress を中心に、担当者が迷わず更新できる管理画面と運用ルールを整えます。</p></div>
<div class="dev-card"><h3>保守・改善</h3><p>セキュリティ更新や障害対応はもちろん、アクセス解析にもとづく継続的な改善をご提案します。</p></div>
</div>
HTML;

$c['about'] = <<<'HTML'
<p class="dev-lead">「つくって終わり」ではなく「育てていける」Web サイトを。2012 年の創業以来、中小企業や自治体・団体の Web サイトづくりをお手伝いしてきました。</p>
<h2>会社概要</h2>
<table class="dev-table">
<tbody>
<tr><th>会社名</th><td>みなとウェブワークス（架空）</td></tr>
<tr><th>設立</th><td>2012 年 4 月</td></tr>
<tr><th>代表</th><td>港 太郎</td></tr>
<tr><th>所在地</th><td>〒000-0000 東京都港区サンプル町1-2-3 サンプルビル5F</td></tr>
<tr><th>従業員数</th><td>18 名（2026 年 10 月現在）</td></tr>
<tr><th>事業内容</th><td>Web サイトの企画・制作、CMS 導入支援、保守・運用、Web 解析・改善コンサルティング</td></tr>
</tbody>
</table>
<h2>大切にしていること</h2>
<ul>
<li>専門用語を使わず、わかる言葉で説明すること</li>
<li>公開後に担当者が自分で更新できること</li>
<li>小さく始めて、数字を見ながら改善し続けること</li>
</ul>
HTML;

$c['greeting'] = <<<'HTML'
<p>Web サイトは、会社やお店の「もうひとつの窓口」です。窓口が古いままだったり、閉まっていたりしては、お客さまに想いが届きません。</p>
<p>私たちは創業以来、「担当者の方が自分たちで更新できること」を何より大切にしてきました。どれだけ美しいサイトでも、更新が止まってしまえば少しずつ色あせていきます。</p>
<p>これからも、お客さまと同じ目線で悩み、一緒に考えるパートナーでありたいと考えています。どうぞお気軽にご相談ください。</p>
<p style="text-align: right;">代表　港 太郎</p>
HTML;

$c['history'] = <<<'HTML'
<table class="dev-table">
<tbody>
<tr><th>2012 年 4 月</th><td>東京都港区にて創業。Web サイト制作を開始</td></tr>
<tr><th>2015 年 9 月</th><td>CMS 導入支援サービスを開始</td></tr>
<tr><th>2018 年 6 月</th><td>保守・運用サービス「みなと安心パック」を開始</td></tr>
<tr><th>2021 年 3 月</th><td>現オフィスへ移転</td></tr>
<tr><th>2024 年 11 月</th><td>EC サイト構築サービスを開始</td></tr>
</tbody>
</table>
HTML;

$c['access'] = <<<'HTML'
<p>〒000-0000 東京都港区サンプル町1-2-3 サンプルビル5F</p>
<ul>
<li>サンプル線「みなと駅」A2 出口から徒歩 3 分</li>
<li>サンプル線「海岸通り駅」から徒歩 8 分</li>
</ul>
<p class="dev-note">※地図は準備中です（このページは下書きです）。</p>
HTML;

$c['service'] = <<<'HTML'
<p class="dev-lead">目的の整理から制作、公開後の運用・改善まで。必要なところだけのご依頼も承ります。</p>
<div class="dev-cards">
<div class="dev-card"><h3><a href="/service/web-production/">Web制作</a></h3><p>コーポレートサイト、採用サイト、EC サイトなどの新規制作・リニューアル。</p></div>
<div class="dev-card"><h3><a href="/service/maintenance/">保守・運用</a></h3><p>更新代行、セキュリティ対策、バックアップ、アクセス解析レポート。</p></div>
</div>
<h2>ご依頼の流れ</h2>
<ol class="dev-steps">
<li><strong>ヒアリング</strong><br>目的・ご予算・スケジュールを伺います。</li>
<li><strong>ご提案・お見積もり</strong><br>サイト構成と進め方、お見積もりをご提示します。</li>
<li><strong>設計・デザイン・実装</strong><br>確認をいただきながら進めます。</li>
<li><strong>公開・運用開始</strong><br>更新方法のレクチャーを行い、公開後もサポートします。</li>
</ol>
HTML;

$c['web'] = <<<'HTML'
<p>企業や団体の顔となる Web サイトを、目的に合わせて設計・制作します。</p>
<h2>こんな方におすすめ</h2>
<ul>
<li>サイトが古くなり、スマートフォンで見づらい</li>
<li>更新を外注していて、すぐに情報を出せない</li>
<li>問い合わせや採用につながるサイトにしたい</li>
</ul>
<h2>制作実績の例</h2>
<p>コーポレートサイト、採用サイト、商品・サービスの紹介サイト、EC サイトなど。詳しくは下のページをご覧ください。</p>
HTML;

$c['corporate'] = <<<'HTML'
<p>会社の信頼を伝えるコーポレートサイトを制作します。会社案内・サービス紹介・お知らせ・採用情報など、更新が多いページを担当者が自分で編集できるように設計します。</p>
<p class="dev-note">目安の制作期間: 2〜3 か月／ページ数: 15〜40 ページ程度</p>
HTML;

$c['ec'] = <<<'HTML'
<p>WooCommerce などを使った EC サイトの構築・リニューアルを行います。商品登録や受注処理の運用設計もあわせてご提案します。</p>
<p class="dev-note">このページはレビュー待ちです（公開前の確認中）。</p>
HTML;

$c['maintenance'] = <<<'HTML'
<p>公開後の Web サイトを、安心して使い続けられるようにサポートします。</p>
<h2>「みなと安心パック」の内容</h2>
<ul>
<li>WordPress 本体・プラグインの更新と動作確認</li>
<li>毎日のバックアップと、障害時の復旧</li>
<li>月 2 時間までの更新代行</li>
<li>月次のアクセス解析レポート</li>
</ul>
HTML;

$c['internal'] = <<<'HTML'
<p>（社内向け）新しいメンバー向けの資料置き場です。このページは非公開で、ログインしたメンバーだけが閲覧できます。</p>
<ul>
<li>案件の進め方チェックリスト</li>
<li>更新レクチャー用の資料</li>
</ul>
HTML;

$c['campaign'] = <<<'HTML'
<p>年末年始限定で、サイト診断を無料で実施します。現在のサイトの課題と改善案をレポートにまとめてお渡しします。</p>
<p class="dev-note">このページは予約公開です（公開日時になると自動で公開されます）。</p>
HTML;

$c['contact'] = <<<'HTML'
<p>Web サイトの新規制作・リニューアル・運用のご相談は、下記フォームからお気軽にお問い合わせください。2 営業日以内に担当者よりご連絡します。</p>
<p>お電話でのお問い合わせ: 03-0000-0000（平日 10:00〜18:00）</p>
HTML;

$c['news'] = '';

$home    = $make( 'page', 'ホーム', 0, 0, 'publish', array( 'post_name' => 'home', 'post_content' => $c['home'] ) );
$about   = $make( 'page', '会社案内', 0, 1, 'publish', array( 'post_name' => 'about', 'post_content' => $c['about'] ) );
$make( 'page', '代表挨拶', $about, 0, 'publish', array( 'post_name' => 'greeting', 'post_content' => $c['greeting'] ) );
$make( 'page', '沿革', $about, 1, 'publish', array( 'post_name' => 'history', 'post_content' => $c['history'] ) );
$make( 'page', 'アクセス', $about, 2, 'draft', array( 'post_name' => 'access', 'post_content' => $c['access'] ) );
$service = $make( 'page', 'サービス', 0, 2, 'publish', array( 'post_name' => 'service', 'post_content' => $c['service'] ) );
$web     = $make( 'page', 'Web制作', $service, 0, 'publish', array( 'post_name' => 'web-production', 'post_content' => $c['web'] ) );
$make( 'page', 'コーポレートサイト', $web, 0, 'publish', array( 'post_name' => 'corporate-site', 'post_content' => $c['corporate'] ) );
$make( 'page', 'ECサイト', $web, 1, 'pending', array( 'post_name' => 'ec-site', 'post_content' => $c['ec'] ) );
$make( 'page', '保守・運用', $service, 1, 'publish', array( 'post_name' => 'maintenance', 'post_content' => $c['maintenance'] ) );
$make( 'page', '社内向け資料', 0, 3, 'private', array( 'post_name' => 'internal', 'post_content' => $c['internal'] ) );
$make( 'page', 'キャンペーン（予約）', 0, 4, 'future', array(
	'post_name'    => 'campaign',
	'post_content' => $c['campaign'],
	'post_date'    => wp_date( 'Y-m-d H:i:s', time() + 30 * DAY_IN_SECONDS ),
) );
$make( 'page', 'お問い合わせ', 0, 5, 'publish', array( 'post_name' => 'contact', 'post_content' => $c['contact'] ) );
$blog = $make( 'page', 'お知らせ', 0, 6, 'publish', array( 'post_name' => 'news', 'post_content' => $c['news'] ) );

update_option( 'show_on_front', 'page' );
update_option( 'page_on_front', $home );
update_option( 'page_for_posts', $blog );
update_option( 'blogname', 'みなとウェブワークス' );
update_option( 'blogdescription', '企画・制作から運用まで、Web サイトを育てるパートナー' );
update_option( 'date_format', 'Y年n月j日' );
update_option( 'time_format', 'H:i' );

// WordPress 標準のサンプル（Hello world! / Sample Page）は削除し、プライバシーポリシーは公開する。
wp_delete_post( 1, true );
wp_delete_post( 2, true );
$privacy = (int) get_option( 'wp_page_for_privacy_policy' );
if ( $privacy ) {
	wp_update_post( array(
		'ID'           => $privacy,
		'post_title'   => 'プライバシーポリシー',
		'post_name'    => 'privacy-policy',
		'post_status'  => 'publish',
		'post_content' => '<p>みなとウェブワークス（架空）は、お問い合わせフォーム等で取得した個人情報を、ご連絡・ご回答の目的にのみ利用し、法令にもとづく場合を除き第三者に提供しません。</p>',
	) );
}

// お知らせ
$cats = array();
foreach ( array( 'ニュース', 'セミナー・イベント', '制作実績' ) as $name ) {
	$t = wp_insert_term( $name, 'category' );
	if ( ! is_wp_error( $t ) ) {
		$cats[ $name ] = $t['term_id'];
	}
}
wp_update_term( (int) get_option( 'default_category' ), 'category', array( 'name' => '未分類', 'slug' => 'uncategorized' ) );

$news = array(
	array( 'ホームページをリニューアルしました', 'ニュース', array( 'お知らせ' ), '<p>いつもご覧いただきありがとうございます。このたびホームページをリニューアルしました。スマートフォンでも見やすく、サービス内容やご依頼の流れがわかりやすい構成にしています。</p>' ),
	array( '夏季休業のお知らせ', 'ニュース', array( '休業' ), '<p>誠に勝手ながら、8 月 13 日（水）〜 8 月 16 日（土）を夏季休業とさせていただきます。期間中のお問い合わせは、8 月 18 日（月）以降に順次ご連絡いたします。</p>' ),
	array( '「はじめての WordPress 運用」セミナーを開催します', 'セミナー・イベント', array( 'WordPress', 'セミナー' ), '<p>Web 担当者になったばかりの方向けに、WordPress の更新作業の基本をお伝えするセミナーを開催します。</p><ul><li>日時: 9 月 12 日（金）14:00〜16:00</li><li>会場: オンライン</li><li>参加費: 無料</li></ul>' ),
	array( '地域の観光協会サイトを制作しました', '制作実績', array( '制作実績' ), '<p>地域の観光協会さまの Web サイトを制作しました。イベント情報を協会の皆さまが自分たちで更新できるよう、更新画面と運用マニュアルもあわせてご用意しました。</p>' ),
	array( '保守サービス「みなと安心パック」の内容を拡充しました', 'ニュース', array( '保守' ), '<p>保守サービスに、月次のアクセス解析レポートを追加しました。既存のご契約者さまも追加料金なしでご利用いただけます。</p>' ),
	array( 'EC サイト構築サービスを開始しました', 'ニュース', array( 'EC' ), '<p>商品登録や受注処理まで含めた EC サイトの構築サービスを開始しました。小規模なネットショップからご相談いただけます。</p>' ),
	array( '採用サイトのリニューアル事例を公開しました', '制作実績', array( '制作実績', '採用' ), '<p>製造業のお客さまの採用サイトをリニューアルしました。社員インタビューを担当者が追加しやすい構成にしています。</p>' ),
	array( '年末年始の営業について', 'ニュース', array( '休業' ), '<p>12 月 27 日（土）〜 1 月 4 日（日）は休業とさせていただきます。</p>' ),
	array( 'Web アクセシビリティ勉強会を開催しました', 'セミナー・イベント', array( 'セミナー' ), '<p>社内外の制作者を対象に、Web アクセシビリティの勉強会を開催しました。当日の資料は後日公開予定です。</p>' ),
	array( '【下書き】秋のキャンペーン告知（作成中）', 'ニュース', array(), '<p>（作成中）</p>' ),
	array( 'お問い合わせフォームを改善しました', 'ニュース', array( 'お知らせ' ), '<p>入力項目を見直し、スマートフォンからでも入力しやすいフォームにしました。</p>' ),
	array( '医療法人さまのコーポレートサイトを制作しました', '制作実績', array( '制作実績' ), '<p>診療時間や休診のお知らせを、受付の方がすぐに更新できる仕組みを整えました。</p>' ),
	array( '【下書き】冬のセミナー案内（作成中）', 'セミナー・イベント', array( 'セミナー' ), '<p>（作成中）</p>' ),
	array( 'WordPress 7.1 への対応状況について', 'ニュース', array( 'WordPress', '保守' ), '<p>保守契約中のサイトについて、WordPress 7.1 への更新と動作確認を順次実施しています。</p>' ),
	array( 'オフィス移転 5 周年を迎えました', 'ニュース', array( 'お知らせ' ), '<p>現オフィスに移転して 5 年になりました。これからもよろしくお願いいたします。</p>' ),
);
foreach ( $news as $i => $n ) {
	$draft = 0 === strpos( $n[0], '【下書き】' );
	$id    = $make( 'post', $n[0], 0, 0, $draft ? 'draft' : 'publish', array(
		'post_content' => $n[3],
		'post_date'    => wp_date( 'Y-m-d H:i:s', time() - ( count( $news ) - $i ) * 5 * DAY_IN_SECONDS ),
	) );
	if ( isset( $cats[ $n[1] ] ) ) {
		wp_set_post_terms( $id, array( $cats[ $n[1] ] ), 'category' );
	}
	if ( $n[2] ) {
		wp_set_post_terms( $id, $n[2], 'post_tag' );
	}
}

// マニュアル（階層型 CPT）
$manual = array(
	'getting-started' => array( 'はじめに', '<p>このマニュアルでは、当社が納品した Web サイトの更新方法を説明します。左のメニューから項目を選んでください。</p>' ),
	'install'         => array( 'インストール', '<p>サーバーへの設置手順です。通常は当社で設置済みのため、作業は不要です。</p><ol class="dev-steps"><li>サーバーの管理画面にログインします。</li><li>データベースを作成します。</li><li>WordPress をアップロードし、インストールを実行します。</li></ol>' ),
	'settings'        => array( '初期設定', '<p>サイト名やタイムゾーンなど、最初に確認しておく設定です。</p>' ),
	'usage'           => array( '使い方', '<p>日々の更新作業の手順をまとめています。</p>' ),
	'basics'          => array( '基本操作', '<p>管理画面の左側のツリーからページを選び、右側で編集して「保存」を押します。ページを別の場所へ移すときは、ツリーでドラッグ＆ドロップします。</p>' ),
);
$m1 = $make( 'manual', $manual['getting-started'][0], 0, 0, 'publish', array( 'post_name' => 'getting-started', 'post_content' => $manual['getting-started'][1] ) );
$make( 'manual', $manual['install'][0], $m1, 0, 'publish', array( 'post_name' => 'install', 'post_content' => $manual['install'][1] ) );
$make( 'manual', $manual['settings'][0], $m1, 1, 'publish', array( 'post_name' => 'settings', 'post_content' => $manual['settings'][1] ) );
$m2 = $make( 'manual', $manual['usage'][0], 0, 1, 'publish', array( 'post_name' => 'usage', 'post_content' => $manual['usage'][1] ) );
$make( 'manual', $manual['basics'][0], $m2, 0, 'publish', array( 'post_name' => 'basics', 'post_content' => $manual['basics'][1] ) );

// 製品（非階層型 CPT）
$cat   = wp_insert_term( 'ハードウェア', 'item_cat' );
$items = array(
	array( 'ルーター A100', 'a100', '<p>小規模オフィス向けの有線ルーター。設定画面がわかりやすく、はじめてのネットワーク構築にも適しています。</p><ul><li>最大接続台数: 30 台</li><li>VPN 対応</li></ul>' ),
	array( 'スイッチ S200', 's200', '<p>16 ポートのギガビットスイッチ。静音設計で、執務スペースにも設置できます。</p>' ),
	array( 'アクセスポイント W300', 'w300', '<p>天井取り付け型の無線アクセスポイント。複数台での自動切り替えに対応しています。</p>' ),
);
foreach ( $items as $it ) {
	$id = $make( 'item', $it[0], 0, 0, 'publish', array( 'post_name' => $it[1], 'post_content' => $it[2], 'post_excerpt' => wp_strip_all_tags( $it[2] ) ) );
	if ( ! is_wp_error( $cat ) ) {
		wp_set_post_terms( $id, array( $cat['term_id'] ), 'item_cat' );
	}
}

update_option( 'wpem_dev_seeded', 1 );
WP_CLI::success( 'サンプルデータを投入しました。' );
