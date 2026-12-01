<?php
/**
 * サンプルサイトの肉付け（wp eval-file で実行。何度実行しても安全）。seed.php のあとに実行する。
 *
 * seed.php が作る最小限のページ（E2E テストが前提にしているタイトル・階層・状態）はそのままに、
 *   - 既存のページの本文を、実際の会社サイトらしい内容に差し替える
 *   - ページを足す（スタッフ紹介、サービス 2 つ、制作実績、採用情報、よくあるご質問 など）
 *   - 画像（dev/sample-media/*.png）をメディアライブラリに取り込み、アイキャッチ画像にする
 *   - お知らせ・マニュアル・製品を足す
 * 取り込む画像は dev/sample-media/build.mjs で描いたもの（外部からは何も取得しない）。
 *
 * 何度実行しても増えない: ページ・投稿はスラッグ、画像は取り込み元のファイル名（メタ _wpem_dev_sample）で探し、
 * あるものは作らない。投入済み（オプション wpem_dev_content_seeded）ならすぐ終わる。
 * 本文を入れ直したいときは ./bin/wp option delete wpem_dev_content_seeded のあとに実行する
 * （既存のページの本文・並び順・アイキャッチ画像を、このファイルの内容に戻す。画面から足したページには触れない）。
 *
 * E2E テストとの約束（変えるときはテストも確かめること）:
 *   - 既存のページのタイトル・スラッグ・状態は変えない（アクセスは下書き、EC サイトはレビュー待ちのまま）
 *   - 「沿革」という語は、沿革のページ以外の本文・タイトルに書かない（ツリーの検索のテストが 1 件だけ見つかることを確かめる）
 *   - 足すページ・投稿・マニュアルのタイトルに「固定ページ」「ブログ」「マニュアル」「製品」を入れない
 *     （テストがツリーの見出しをこれらの文字で探す）
 *   - 製品はツリーに新しい順で 10 件まで出る。足す製品は古い日付にして、既存の 3 件が先頭に残るようにする
 */
$wpem_version = 1;
if ( (int) get_option( 'wpem_dev_content_seeded' ) >= $wpem_version ) {
	WP_CLI::log( 'サンプルサイトの内容は投入済みです。' );
	return;
}
if ( ! get_option( 'wpem_dev_seeded' ) ) {
	WP_CLI::warning( '先に seed.php を実行してください。' );
	return;
}

require_once ABSPATH . 'wp-admin/includes/file.php';
require_once ABSPATH . 'wp-admin/includes/media.php';
require_once ABSPATH . 'wp-admin/includes/image.php';

// 本文の HTML をそのまま保存する（WP-CLI はログインしていないので、そのままだと一部のタグ・属性が落ちる）
kses_remove_filters();

$wpem_admin  = get_user_by( 'login', 'admin' );
$wpem_editor = get_user_by( 'login', 'editor' );
$wpem_admin  = $wpem_admin ? (int) $wpem_admin->ID : 0;
$wpem_editor = $wpem_editor ? (int) $wpem_editor->ID : $wpem_admin;

// ------------------------------------------------------------------
// 画像
// ------------------------------------------------------------------
$wpem_media_dir  = is_dir( __DIR__ . '/sample-media' ) ? __DIR__ . '/sample-media' : '/dev-scripts/sample-media';
$wpem_media_info = array(
	// ファイル名 => array( タイトル, 代替テキスト )
	'service-web'         => array( 'Web制作のイメージ', 'パソコンとスマートフォンに表示された Web サイトのイラスト' ),
	'service-cms'         => array( 'CMS の管理画面のイメージ', 'ページの一覧と編集欄が並んだ管理画面のイラスト' ),
	'service-maintenance' => array( '保守・運用のイメージ', 'サーバーと、チェックマークの付いた盾のイラスト' ),
	'service-analytics'   => array( 'アクセス解析のイメージ', 'グラフの並んだ画面と虫眼鏡のイラスト' ),
	'works-tourism'       => array( '観光情報サイトの画面', '山と海の写真を大きく使った観光情報サイトのイラスト' ),
	'works-recruit'       => array( '採用サイトの画面', '社員の紹介が並んだ採用サイトのイラスト' ),
	'works-clinic'        => array( 'クリニックのサイトの画面', '診療時間の表があるクリニックのサイトのイラスト' ),
	'works-shop'          => array( 'オンラインショップの画面', '和菓子の商品が並んだオンラインショップのイラスト' ),
	'works-school'        => array( '学習塾のサイトの画面', '予約カレンダーのある学習塾のサイトのイラスト' ),
	'blog-writing'        => array( 'ノートと鉛筆', 'ノートと鉛筆のイラスト' ),
	'blog-speed'          => array( '速度計', '速度計のイラスト' ),
	'blog-seminar'        => array( 'セミナーの様子', 'スクリーンを見る参加者のイラスト' ),
	'blog-accessibility'  => array( 'アクセシビリティのイメージ', '人のマークと、大きさや色の違う文字のイラスト' ),
	'blog-news'           => array( 'お知らせのイメージ', 'メガホンのイラスト' ),
	'blog-security'       => array( 'セキュリティのイメージ', 'Web サイトの画面と南京錠のイラスト' ),
	'office'              => array( 'オフィス周辺のイメージ', '港とビルのイラスト' ),
	'map'                 => array( 'アクセスマップ（サンプル）', '最寄り駅からオフィスまでの地図のイラスト' ),
	'staff-president'     => array( '代表 港 太郎', '代表の似顔絵' ),
	'staff-director'      => array( 'ディレクター', 'ディレクターの似顔絵' ),
	'staff-designer'      => array( 'デザイナー', 'デザイナーの似顔絵' ),
	'staff-engineer'      => array( 'エンジニア', 'エンジニアの似顔絵' ),
	'item-a100'           => array( 'ルーター A100', 'アンテナが 2 本ある白いルーター' ),
	'item-s200'           => array( 'スイッチ S200', '16 ポートのスイッチ' ),
	'item-w300'           => array( 'アクセスポイント W300', '円形の無線アクセスポイント' ),
	'item-g400'           => array( 'VPN ゲートウェイ G400', '鍵のマークが付いた黒い機器' ),
	'item-c500'           => array( 'ネットワークカメラ C500', '天井に取り付けるドーム型のカメラ' ),
	'item-u600'           => array( '無停電電源装置 U600', '電池の残量が表示された黒い箱型の機器' ),
	'item-p250'           => array( 'PoE ハブ P250', '8 ポートの白いハブ' ),
);
$wpem_media_ids  = array();
$wpem_new_media  = 0;

/** 画像をメディアライブラリに取り込み、添付ファイルの ID を返す（取り込み済みならその ID） */
$wpem_media = function ( $name ) use ( &$wpem_media_ids, &$wpem_new_media, $wpem_media_info, $wpem_media_dir, $wpem_admin ) {
	if ( isset( $wpem_media_ids[ $name ] ) ) {
		return $wpem_media_ids[ $name ];
	}
	$found = get_posts( array(
		'post_type'   => 'attachment',
		'post_status' => 'inherit',
		'meta_key'    => '_wpem_dev_sample',
		'meta_value'  => $name,
		'numberposts' => 1,
		'fields'      => 'ids',
	) );
	if ( $found ) {
		$wpem_media_ids[ $name ] = (int) $found[0];
		return $wpem_media_ids[ $name ];
	}
	$wpem_media_ids[ $name ] = 0;
	$source                  = $wpem_media_dir . '/' . $name . '.png';
	if ( ! isset( $wpem_media_info[ $name ] ) || ! is_readable( $source ) ) {
		WP_CLI::warning( "画像がありません: {$name}.png" );
		return 0;
	}
	// 取り込みは渡したファイルを移動するので、コピーを渡す
	$tmp = wp_tempnam( $name . '.png' );
	copy( $source, $tmp );
	$id = media_handle_sideload(
		array( 'name' => 'sample-' . $name . '.png', 'tmp_name' => $tmp ),
		0,
		null,
		array( 'post_title' => $wpem_media_info[ $name ][0], 'post_author' => $wpem_admin )
	);
	if ( is_wp_error( $id ) ) {
		if ( file_exists( $tmp ) ) {
			unlink( $tmp );
		}
		WP_CLI::warning( "画像を取り込めませんでした: {$name}.png（" . $id->get_error_message() . '）' );
		return 0;
	}
	update_post_meta( $id, '_wp_attachment_image_alt', $wpem_media_info[ $name ][1] );
	update_post_meta( $id, '_wpem_dev_sample', $name );
	++$wpem_new_media;
	$wpem_media_ids[ $name ] = (int) $id;
	return $wpem_media_ids[ $name ];
};

/** 本文の {{img:ファイル名}} を <img> に、{{cat:カテゴリー名}} をカテゴリーの一覧の URL に置き換える（URL はドメインを含めない） */
$wpem_render = function ( $html ) use ( $wpem_media ) {
	$html = preg_replace_callback( '/\{\{cat:([^}]+)\}\}/u', function ( $m ) {
		$term = get_term_by( 'name', $m[1], 'category' );
		return $term ? esc_url( wp_make_link_relative( get_category_link( $term ) ) ) : '/news/';
	}, $html );
	return preg_replace_callback( '/\{\{img:([a-z0-9-]+)\}\}/', function ( $m ) use ( $wpem_media ) {
		$id  = $wpem_media( $m[1] );
		$src = $id ? wp_get_attachment_image_src( $id, 'large' ) : false;
		if ( ! $src ) {
			return '';
		}
		return sprintf(
			'<img class="wp-image-%d" src="%s" alt="%s" width="%d" height="%d" loading="lazy">',
			$id,
			esc_url( wp_make_link_relative( $src[0] ) ),
			esc_attr( (string) get_post_meta( $id, '_wp_attachment_image_alt', true ) ),
			$src[1],
			$src[2]
		);
	}, $html );
};

// ------------------------------------------------------------------
// ページ・投稿を「なければ作る、あれば本文などを入れ直す」
// ------------------------------------------------------------------

/** スラッグのパスで探す。スラッグがまだ無い（下書き・レビュー待ちの）ものは、親とタイトルで探す */
$wpem_find = function ( $type, $path, $title = '' ) {
	$post = get_page_by_path( $path, OBJECT, $type );
	if ( $post || '' === $title ) {
		return $post;
	}
	$parent = false === strpos( $path, '/' ) ? null : get_page_by_path( dirname( $path ), OBJECT, $type );
	$found  = get_posts( array(
		'post_type'   => $type,
		'post_status' => array( 'publish', 'draft', 'pending', 'private', 'future' ),
		'post_parent' => $parent ? $parent->ID : 0,
		'title'       => $title,
		'numberposts' => 1,
	) );
	return $found ? $found[0] : null;
};

/** ほかのサンプル投入が本文の末尾に足したもの（同期パターンの参照・Contact Form 7 のフォーム）は残す */
$wpem_keep = function ( $old ) {
	$out = '';
	if ( preg_match_all( '/\[contact-form-7[^\]]*\]|<!-- wp:block \{"ref":\d+\} \/-->/', $old, $m ) ) {
		$out = "\n" . implode( "\n", $m[0] );
	}
	return $out;
};

$wpem_created = 0;
$wpem_updated = 0;
$wpem_serial  = 0;

/**
 * $args: content・excerpt・order（並び順）・image（アイキャッチ画像）・status・date・author・terms（タクソノミー => 名前の配列）・meta
 * 既にあるものは、content・excerpt・order・image だけを入れ直す（タイトル・状態・日付・分類は変えない）
 */
$wpem_put = function ( $type, $path, $title, $args = array() ) use ( $wpem_find, $wpem_keep, $wpem_render, $wpem_media, $wpem_admin, &$wpem_created, &$wpem_updated, &$wpem_serial ) {
	$parent = 0;
	if ( false !== strpos( $path, '/' ) ) {
		$parent_post = $wpem_find( $type, dirname( $path ) );
		if ( ! $parent_post ) {
			WP_CLI::warning( "親が見つかりません: {$path}" );
			return 0;
		}
		$parent = (int) $parent_post->ID;
	}
	$content  = isset( $args['content'] ) ? trim( $wpem_render( $args['content'] ) ) : null;
	$existing = $wpem_find( $type, $path, $title );
	if ( $existing ) {
		$id   = (int) $existing->ID;
		$data = array( 'ID' => $id );
		if ( null !== $content ) {
			$data['post_content'] = $content . $wpem_keep( $existing->post_content );
		}
		if ( isset( $args['excerpt'] ) ) {
			$data['post_excerpt'] = $args['excerpt'];
		}
		if ( isset( $args['order'] ) ) {
			$data['menu_order'] = (int) $args['order'];
		}
		if ( count( $data ) > 1 ) {
			wp_update_post( wp_slash( $data ) );
		}
		++$wpem_updated;
	} else {
		// 一覧の日付順が毎回同じになるよう、決まった日付にする（指定がなければ 2026-10-05 から 1 時間ずつ）
		$date = isset( $args['date'] ) ? $args['date'] : gmdate( 'Y-m-d H:i:s', strtotime( '2026-10-05 10:00:00' ) + HOUR_IN_SECONDS * $wpem_serial++ );
		$id   = wp_insert_post( wp_slash( array(
			'post_type'    => $type,
			'post_title'   => $title,
			'post_name'    => basename( $path ),
			'post_parent'  => $parent,
			'post_status'  => isset( $args['status'] ) ? $args['status'] : 'publish',
			'post_content' => (string) $content,
			'post_excerpt' => isset( $args['excerpt'] ) ? $args['excerpt'] : '',
			'menu_order'   => isset( $args['order'] ) ? (int) $args['order'] : 0,
			'post_author'  => isset( $args['author'] ) ? (int) $args['author'] : $wpem_admin,
			'post_date'    => $date,
		) ) );
		if ( ! $id || is_wp_error( $id ) ) {
			WP_CLI::warning( "作成できませんでした: {$path}" );
			return 0;
		}
		++$wpem_created;
		if ( ! empty( $args['terms'] ) ) {
			foreach ( $args['terms'] as $taxonomy => $names ) {
				$term_ids = array();
				foreach ( (array) $names as $name ) {
					$term = term_exists( $name, $taxonomy );
					if ( ! $term ) {
						$term = wp_insert_term( $name, $taxonomy );
					}
					if ( ! is_wp_error( $term ) ) {
						$term_ids[] = (int) $term['term_id'];
					}
				}
				wp_set_post_terms( $id, $term_ids, $taxonomy );
			}
		}
	}
	if ( ! empty( $args['meta'] ) ) {
		foreach ( $args['meta'] as $key => $value ) {
			if ( ! metadata_exists( 'post', $id, $key ) ) {
				add_post_meta( $id, $key, $value );
			}
		}
	}
	if ( ! empty( $args['image'] ) ) {
		$image = $wpem_media( $args['image'] );
		if ( $image ) {
			set_post_thumbnail( $id, $image );
		}
	}
	return $id;
};

// ------------------------------------------------------------------
// 固定ページ
// ------------------------------------------------------------------
$p = array();

$p['home'] = <<<'HTML'
<h2>私たちにできること</h2>
<p class="dev-lead">Web サイトは公開してからが本番です。みなとウェブワークスは、制作だけでなく「自分たちで更新し続けられる仕組み」づくりを大切にしています。</p>
[wpem_dev_child_pages of="service"]
<h2>選ばれる 3 つの理由</h2>
<div class="dev-features">
<div class="dev-feature"><h3>更新しやすさから設計します</h3><p>公開後に誰が・何を・どのくらいの頻度で更新するのかを最初に伺い、担当者が迷わない管理画面と入力欄を用意します。</p></div>
<div class="dev-feature"><h3>専門用語を使わずに話します</h3><p>打ち合わせや資料では、できるだけふだんの言葉で説明します。わからないことをその場で聞ける関係を大切にしています。</p></div>
<div class="dev-feature"><h3>公開後も伴走します</h3><p>保守・更新の代行から、アクセス解析にもとづく改善のご提案まで。小さな相談にも同じ担当者がお応えします。</p></div>
</div>
<div class="dev-stats">
<div class="dev-stat"><strong>14<small>年</small></strong><span>Web 制作ひとすじ</span></div>
<div class="dev-stat"><strong>320<small>サイト</small></strong><span>これまでの制作数</span></div>
<div class="dev-stat"><strong>94<small>%</small></strong><span>保守契約の継続率</span></div>
<div class="dev-stat"><strong>2<small>営業日</small></strong><span>お問い合わせへの回答</span></div>
</div>
<h2>制作実績</h2>
<p class="dev-lead">業種も規模もさまざまなお客さまの Web サイトづくりをお手伝いしています。</p>
[wpem_dev_child_pages of="works" limit="3"]
<p><a class="dev-more" href="/works/">制作実績をもっと見る</a></p>
HTML;

$p['about'] = <<<'HTML'
<p class="dev-lead">「つくって終わり」ではなく「育てていける」Web サイトを。2012 年の創業以来、中小企業や自治体・団体の Web サイトづくりをお手伝いしてきました。</p>
<figure>{{img:office}}<figcaption>オフィスは港のすぐそば。打ち合わせスペースからは船が見えます（イメージ）</figcaption></figure>
<h2>会社概要</h2>
<table class="dev-table">
<tbody>
<tr><th>会社名</th><td>みなとウェブワークス（架空）</td></tr>
<tr><th>設立</th><td>2012 年 4 月</td></tr>
<tr><th>代表</th><td>港 太郎</td></tr>
<tr><th>所在地</th><td>〒000-0000 東京都港区サンプル町1-2-3 サンプルビル5F</td></tr>
<tr><th>従業員数</th><td>18 名（2026 年 10 月現在）</td></tr>
<tr><th>事業内容</th><td>Web サイトの企画・制作、CMS 導入支援、保守・運用、Web 解析・改善コンサルティング</td></tr>
<tr><th>主な取引先</th><td>製造業、医療法人、観光協会、学校法人、小売業 ほか</td></tr>
</tbody>
</table>
<h2>大切にしていること</h2>
<ul>
<li>専門用語を使わず、わかる言葉で説明すること</li>
<li>公開後に担当者が自分で更新できること</li>
<li>小さく始めて、数字を見ながら改善し続けること</li>
</ul>
<h2>もっと知る</h2>
[wpem_dev_child_pages]
HTML;

$p['greeting'] = <<<'HTML'
<div class="dev-media">
<figure>{{img:staff-president}}</figure>
<div>
<p class="dev-lead">Web サイトは、会社やお店の「もうひとつの窓口」です。</p>
<p>窓口が古いままだったり、閉まっていたりしては、お客さまに想いが届きません。それなのに「更新のしかたがわからない」「直すたびに費用がかかる」という理由で、何年も手を入れられていないサイトを数多く見てきました。</p>
</div>
</div>
<h2>自分たちで更新できることを、何よりも</h2>
<p>私たちは創業以来、「担当者の方が自分たちで更新できること」を何より大切にしてきました。どれだけ美しいサイトでも、更新が止まってしまえば少しずつ色あせていきます。反対に、小さなお知らせをこつこつ積み重ねているサイトは、時間とともに信頼を育てていきます。</p>
<p>そのために、制作の最初の打ち合わせでは、デザインの好みよりも先に「公開後、誰がどのように更新するか」を伺います。</p>
<h2>同じ目線で考えるパートナーとして</h2>
<p>これからも、お客さまと同じ目線で悩み、一緒に考えるパートナーでありたいと考えています。どうぞお気軽にご相談ください。</p>
<p class="dev-sign">みなとウェブワークス　代表　港 太郎</p>
HTML;

$p['history'] = <<<'HTML'
<p class="dev-lead">2012 年の創業から現在までの歩みです。</p>
<table class="dev-table">
<tbody>
<tr><th>2012 年 4 月</th><td>東京都港区にて創業。Web サイト制作を開始</td></tr>
<tr><th>2013 年 10 月</th><td>制作実績が 30 サイトを超える。スタッフ 5 名体制に</td></tr>
<tr><th>2015 年 9 月</th><td>CMS 導入支援サービスを開始</td></tr>
<tr><th>2017 年 2 月</th><td>Web 担当者向けの「更新講座」を初開催</td></tr>
<tr><th>2018 年 6 月</th><td>保守・運用サービス「みなと安心パック」を開始</td></tr>
<tr><th>2020 年 5 月</th><td>打ち合わせ・レクチャーのオンライン対応を開始</td></tr>
<tr><th>2021 年 3 月</th><td>現オフィスへ移転</td></tr>
<tr><th>2023 年 4 月</th><td>アクセス解析・改善サービスを開始</td></tr>
<tr><th>2024 年 11 月</th><td>EC サイト構築サービスを開始</td></tr>
<tr><th>2026 年 4 月</th><td>制作実績が 300 サイトを超える</td></tr>
</tbody>
</table>
HTML;

$p['access'] = <<<'HTML'
<p>〒000-0000 東京都港区サンプル町1-2-3 サンプルビル5F</p>
<figure>{{img:map}}<figcaption>地図（サンプル画像です。実際の地図サービスの埋め込みに差し替えます）</figcaption></figure>
<h2>電車でお越しの場合</h2>
<ul>
<li>サンプル線「みなと駅」A2 出口から徒歩 3 分</li>
<li>サンプル線「海岸通り駅」から徒歩 8 分</li>
</ul>
<h2>営業時間</h2>
<table class="dev-table">
<tbody>
<tr><th>営業時間</th><td>平日 10:00〜18:00</td></tr>
<tr><th>休業日</th><td>土曜・日曜・祝日、年末年始、夏季休業</td></tr>
</tbody>
</table>
<p class="dev-note">※ご来社の際は、事前にお電話またはお問い合わせフォームからご連絡ください。（このページは下書きです）</p>
HTML;

$p['staff'] = <<<'HTML'
<p class="dev-lead">ディレクター・デザイナー・エンジニアがひとつのチームになって、企画から運用までを担当します。</p>
<div class="dev-people">
<div class="dev-person">{{img:staff-president}}<h3>港 太郎</h3><p class="dev-person__role">代表 / プロデューサー</p><p>印刷会社の Web 部門を経て創業。最初の打ち合わせには、いまも必ず同席します。趣味は釣り。</p></div>
<div class="dev-person">{{img:staff-director}}<h3>汐見 あかり</h3><p class="dev-person__role">Web ディレクター</p><p>お客さまの窓口として、進行と情報の整理を担当。「わからないことを聞きやすい人」が目標です。</p></div>
<div class="dev-person">{{img:staff-designer}}<h3>浜田 みなみ</h3><p class="dev-person__role">デザイナー</p><p>見た目の美しさと、更新しても崩れにくいことの両立を考えてデザインしています。</p></div>
<div class="dev-person">{{img:staff-engineer}}<h3>岸本 航</h3><p class="dev-person__role">フロントエンドエンジニア</p><p>表示の速さとアクセシビリティが得意分野。管理画面の使いやすさにもこだわります。</p></div>
</div>
<h2>チームの体制</h2>
<table class="dev-table dev-table--grid">
<thead><tr><th>職種</th><th>人数</th><th>主な担当</th></tr></thead>
<tbody>
<tr><td>ディレクター</td><td>5 名</td><td>ヒアリング、サイト設計、進行管理、公開後の窓口</td></tr>
<tr><td>デザイナー</td><td>4 名</td><td>画面デザイン、ロゴ・図版の制作</td></tr>
<tr><td>エンジニア</td><td>6 名</td><td>実装、CMS の構築、保守・運用</td></tr>
<tr><td>アナリスト・事務</td><td>3 名</td><td>アクセス解析、レポート、契約・請求</td></tr>
</tbody>
</table>
<p>一緒に働く仲間も募集しています。くわしくは<a href="/recruit/">採用情報</a>をご覧ください。</p>
HTML;

$p['service'] = <<<'HTML'
<p class="dev-lead">目的の整理から制作、公開後の運用・改善まで。必要なところだけのご依頼も承ります。</p>
[wpem_dev_child_pages]
<h2>ご依頼の流れ</h2>
<ol class="dev-steps">
<li><strong>ヒアリング</strong><br>目的・ご予算・スケジュールを伺います。オンラインでも対応します。</li>
<li><strong>ご提案・お見積もり</strong><br>サイト構成と進め方、お見積もりをご提示します。ここまでは無料です。</li>
<li><strong>設計・デザイン・実装</strong><br>画面の案を確認いただきながら進めます。途中の変更にも柔軟に対応します。</li>
<li><strong>公開・運用開始</strong><br>更新方法のレクチャーを行い、公開後もサポートします。</li>
</ol>
<h2>料金の目安</h2>
<table class="dev-table dev-table--grid dev-table--price">
<thead><tr><th>内容</th><th>期間の目安</th><th>料金の目安（税込）</th></tr></thead>
<tbody>
<tr><td>コーポレートサイト（15〜40 ページ）</td><td>2〜3 か月</td><td>110 万円〜</td></tr>
<tr><td>採用サイト（10〜20 ページ）</td><td>2 か月</td><td>88 万円〜</td></tr>
<tr><td>CMS 導入・運用設計</td><td>1〜2 か月</td><td>55 万円〜</td></tr>
<tr><td>保守・運用「みなと安心パック」</td><td>月額</td><td>16,500 円〜</td></tr>
<tr><td>アクセス解析・改善レポート</td><td>月額</td><td>33,000 円〜</td></tr>
</tbody>
</table>
[note title="料金について"]内容やページ数によって変わります。ご予算に合わせた進め方もご提案しますので、まずはご相談ください。[/note]
[cta_button label="サービスについて相談する"]
HTML;

$p['web'] = <<<'HTML'
<p class="dev-lead">企業や団体の顔となる Web サイトを、目的に合わせて設計・制作します。</p>
<h2>こんな方におすすめ</h2>
<ul>
<li>サイトが古くなり、スマートフォンで見づらい</li>
<li>更新を外注していて、すぐに情報を出せない</li>
<li>問い合わせや採用につながるサイトにしたい</li>
</ul>
<h2>制作の進め方</h2>
<h3>1. 目的と読み手の整理</h3>
<p>「誰に・何を伝えて・どうしてほしいのか」を一緒に整理します。ここが決まると、必要なページとその順番が自然に決まります。</p>
<h3>2. サイト設計とデザイン</h3>
<p>ページの構成を図にまとめ、主要な画面のデザイン案を作成します。スマートフォンでの見え方も同時に確認いただけます。</p>
<h3>3. 実装と更新のレクチャー</h3>
<p>CMS に組み込み、担当者の方が実際の画面で更新を試せる状態でお渡しします。操作の手順書もご用意します。</p>
<h2>対応できるサイト</h2>
[wpem_dev_child_pages]
[note]公開後の更新・保守は<a href="/service/maintenance/">保守・運用</a>のページをご覧ください。[/note]
[cta_button label="Web制作について相談する"]
HTML;

$p['corporate'] = <<<'HTML'
<p class="dev-lead">会社の信頼を伝えるコーポレートサイトを制作します。</p>
<p>会社案内・サービス紹介・お知らせ・採用情報など、更新が多いページを担当者が自分で編集できるように設計します。</p>
<h2>標準的な構成</h2>
<ul>
<li>トップページ</li>
<li>会社案内（代表挨拶、会社概要、アクセス）</li>
<li>サービス・事業紹介</li>
<li>お知らせ（カテゴリー分け、一覧のページ送り）</li>
<li>採用情報、お問い合わせフォーム</li>
</ul>
<table class="dev-table">
<tbody>
<tr><th>制作期間の目安</th><td>2〜3 か月</td></tr>
<tr><th>ページ数の目安</th><td>15〜40 ページ程度</td></tr>
<tr><th>料金の目安</th><td>110 万円〜（税込）</td></tr>
</tbody>
</table>
HTML;

$p['ec'] = <<<'HTML'
<p class="dev-lead">WooCommerce などを使った EC サイトの構築・リニューアルを行います。</p>
<p>商品登録や受注処理の運用設計もあわせてご提案します。はじめてネットショップを開く方には、商品写真の撮り方や発送の流れづくりからお手伝いします。</p>
<h2>対応できること</h2>
<ul>
<li>商品・カテゴリーの設計、商品登録の代行</li>
<li>クレジットカード・コンビニ払いなどの決済の導入</li>
<li>送料・配送日時の指定、のし・ギフト包装の設定</li>
<li>受注から発送までの手順書の作成</li>
</ul>
<p class="dev-note">このページはレビュー待ちです（公開前の確認中）。</p>
HTML;

$p['recruit-site'] = <<<'HTML'
<p class="dev-lead">「どんな人が、どんなふうに働いているか」が伝わる採用サイトを制作します。</p>
<p>募集要項や社員インタビューを、人事のご担当者が自分で追加・更新できるようにします。募集が終わった職種を一時的に下書きに戻す、といった運用もかんたんです。</p>
<h2>標準的な構成</h2>
<ul>
<li>代表メッセージ、会社の特徴</li>
<li>仕事紹介、社員インタビュー</li>
<li>働く環境・制度</li>
<li>募集要項、エントリーフォーム</li>
</ul>
<table class="dev-table">
<tbody>
<tr><th>制作期間の目安</th><td>2 か月</td></tr>
<tr><th>ページ数の目安</th><td>10〜20 ページ程度</td></tr>
<tr><th>料金の目安</th><td>88 万円〜（税込）</td></tr>
</tbody>
</table>
HTML;

$p['cms'] = <<<'HTML'
<p class="dev-lead">WordPress を中心に、担当者が迷わず更新できる管理画面と運用ルールを整えます。</p>
<h2>こんなお悩みに</h2>
<ul>
<li>更新のたびに制作会社へ依頼していて、時間も費用もかかる</li>
<li>管理画面の項目が多すぎて、どこを触ればよいかわからない</li>
<li>担当者が替わるたびに、更新のしかたがわからなくなる</li>
</ul>
<h2>導入の内容</h2>
<h3>更新する人に合わせた管理画面</h3>
<p>ページの構成がひと目でわかるツリー表示や、必要な入力欄だけを並べた編集画面など、担当者の方が迷わない画面を用意します。</p>
<h3>入力欄の設計</h3>
<p>「営業時間」「料金」「担当者名」のように決まった項目は、専用の入力欄にします。本文の中を探して書き換える必要がなくなり、表示の崩れも防げます。</p>
<h3>運用ルールと手順書</h3>
<p>誰が書き、誰が確認して公開するのか。下書き・レビュー待ち・予約公開の使い分けを、体制に合わせて決めます。画面の写真入りの手順書もお渡しします。</p>
<h2>導入の流れ</h2>
<ol class="dev-steps">
<li><strong>現状の確認</strong><br>いまの更新の流れと、困っていることを伺います。</li>
<li><strong>設計</strong><br>ページの種類ごとに、入力欄と権限を決めます。</li>
<li><strong>構築・データ移行</strong><br>既存のページやお知らせを新しい仕組みに移します。</li>
<li><strong>レクチャー</strong><br>実際の画面を使って、更新の練習をしていただきます。</li>
</ol>
[cta_button label="CMS の導入について相談する"]
HTML;

$p['maintenance'] = <<<'HTML'
<p class="dev-lead">公開後の Web サイトを、安心して使い続けられるようにサポートします。</p>
<h2>「みなと安心パック」の内容</h2>
<ul>
<li>WordPress 本体・プラグインの更新と動作確認</li>
<li>毎日のバックアップと、障害時の復旧</li>
<li>月 2 時間までの更新代行</li>
<li>月次のアクセス解析レポート</li>
</ul>
<h2>プラン</h2>
<table class="dev-table dev-table--grid dev-table--price">
<thead><tr><th>プラン</th><th>内容</th><th>月額（税込）</th></tr></thead>
<tbody>
<tr><td>ライト</td><td>更新と動作確認、毎日のバックアップ</td><td>16,500 円</td></tr>
<tr><td>スタンダード</td><td>ライトの内容 ＋ 月 2 時間の更新代行、月次レポート</td><td>33,000 円</td></tr>
<tr><td>プレミアム</td><td>スタンダードの内容 ＋ 月 5 時間の更新代行、改善のご提案</td><td>66,000 円</td></tr>
</tbody>
</table>
<h2>トラブルが起きたときは</h2>
<p>表示の不具合や、誤って消してしまったページの復旧など、困ったときは専用の窓口へご連絡ください。平日 10:00〜18:00 は、原則として 2 時間以内に一次回答します。</p>
[note title="他社で制作したサイトも承ります"]事前にサイトの状態を確認させていただきます。状態によっては、お引き受け前に更新や修正が必要になる場合があります。[/note]
[cta_button label="保守・運用について相談する"]
HTML;

$p['analytics'] = <<<'HTML'
<p class="dev-lead">アクセス解析の数字を「次に何をするか」に変えるお手伝いをします。</p>
<h2>こんなお悩みに</h2>
<ul>
<li>解析ツールは入れているが、ほとんど見ていない</li>
<li>数字は見ているが、何を直せばよいのかわからない</li>
<li>問い合わせや資料請求を増やしたい</li>
</ul>
<h2>サービスの内容</h2>
<h3>月次レポート</h3>
<p>見るべき数字を 1 枚にまとめ、先月との違いと、その理由として考えられることを文章で添えてお届けします。</p>
<h3>改善のご提案と実施</h3>
<p>「お問い合わせボタンの位置を変える」「よく読まれているページから関連ページへ案内する」など、すぐに試せる改善から順にご提案します。実施もおまかせいただけます。</p>
<h3>定例ミーティング</h3>
<p>月に 1 回、30 分ほどのオンラインミーティングで、数字と改善の結果を一緒に確認します。</p>
<h2>改善の例</h2>
<table class="dev-table dev-table--grid">
<thead><tr><th>行ったこと</th><th>結果</th></tr></thead>
<tbody>
<tr><td>お問い合わせフォームの入力項目を 12 から 6 に減らした</td><td>送信完了率が 1.6 倍に</td></tr>
<tr><td>サービス紹介のページに料金の目安を掲載した</td><td>お問い合わせの内容が具体的になり、商談までの期間が短く</td></tr>
<tr><td>スマートフォンでの表の見せ方を見直した</td><td>該当ページの離脱率が 18 ポイント改善</td></tr>
</tbody>
</table>
[cta_button label="アクセス解析について相談する"]
HTML;

$p['works'] = <<<'HTML'
<p class="dev-lead">これまでにお手伝いした Web サイトの一部をご紹介します。</p>
[wpem_dev_child_pages]
<p>最新の事例は、お知らせの<a href="{{cat:制作実績}}">制作実績</a>カテゴリーでもご紹介しています。</p>
[note title="掲載内容について"]このサイトは動作確認用の架空のサイトです。掲載している事例・お客さまの名前は実在しません。[/note]
HTML;

/** 制作実績の 1 件分の本文 */
$wpem_case = function ( $d ) {
	$list = function ( $items ) {
		return '<ul>' . "\n" . implode( "\n", array_map( function ( $item ) {
			return '<li>' . $item . '</li>';
		}, $items ) ) . "\n" . '</ul>';
	};
	return '<p class="dev-lead">' . $d['lead'] . '</p>' . "\n"
		. '<table class="dev-table">' . "\n" . '<tbody>' . "\n"
		. '<tr><th>お客さま</th><td>' . $d['client'] . '</td></tr>' . "\n"
		. '<tr><th>業種</th><td>' . $d['industry'] . '</td></tr>' . "\n"
		. '<tr><th>担当した範囲</th><td>' . $d['scope'] . '</td></tr>' . "\n"
		. '<tr><th>制作期間</th><td>' . $d['period'] . '</td></tr>' . "\n"
		. '</tbody>' . "\n" . '</table>' . "\n"
		. '<h2>ご相談の内容</h2>' . "\n" . '<p>' . $d['issue'] . '</p>' . "\n"
		. '<h2>取り組んだこと</h2>' . "\n" . $list( $d['actions'] ) . "\n"
		. '<h2>公開後の変化</h2>' . "\n" . $list( $d['results'] ) . "\n"
		. '<blockquote><p>' . $d['voice'] . '</p><cite>' . $d['cite'] . '</cite></blockquote>' . "\n"
		. '[cta_button label="同じようなサイトを相談する"]';
};

$wpem_cases = array(
	'tourism' => array(
		'title'    => 'みなと観光協会さま',
		'image'    => 'works-tourism',
		'excerpt'  => '観光情報サイトのリニューアル。イベント情報を協会の皆さまが自分たちで更新できる仕組みに。',
		'lead'     => '地域の観光情報サイトをリニューアルしました。季節のイベントや見どころを、協会の皆さまが自分たちで発信できるようになりました。',
		'client'   => 'みなと観光協会さま',
		'industry' => '観光協会',
		'scope'    => 'サイト設計、デザイン、CMS 構築、写真の整理、更新レクチャー',
		'period'   => '約 3 か月',
		'issue'    => 'イベントの告知を外部に依頼していたため、掲載までに 1 週間ほどかかっていました。「開催が決まったその日に載せたい」というのが、いちばんのご要望でした。',
		'actions'  => array( 'イベント情報に、開催日・場所・料金の専用の入力欄を用意', '開催日を過ぎたイベントは、自動で「終了」の表示に切り替え', 'スマートフォンで地図と行き方をすぐに確認できるページ構成に', '窓口の方 3 名に、実際の画面での更新レクチャーを実施' ),
		'results'  => array( 'イベント情報の掲載が、決定から当日中にできるように', '更新の回数がリニューアル前の約 4 倍に', 'スマートフォンからの閲覧が全体の 7 割を超える' ),
		'voice'    => '写真を選んで文章を書くだけで、きれいなページになるのがうれしいです。若い職員も進んで更新してくれるようになりました。',
		'cite'     => '事務局ご担当者さま',
	),
	'factory-recruit' => array(
		'title'    => '港北精機さま（採用サイト）',
		'image'    => 'works-recruit',
		'excerpt'  => '製造業の採用サイトをリニューアル。社員インタビューを人事のご担当者が追加しやすい構成に。',
		'lead'     => '精密部品メーカーの採用サイトをリニューアルしました。現場で働く社員の声を、人事のご担当者が自分で増やしていけるサイトです。',
		'client'   => '港北精機株式会社さま',
		'industry' => '製造業（精密部品）',
		'scope'    => '企画、取材・撮影の進行、デザイン、CMS 構築',
		'period'   => '約 2 か月',
		'issue'    => '求人サイトだけでは会社の雰囲気が伝わらず、応募があっても面接で「思っていた仕事と違う」となることが続いていました。',
		'actions'  => array( '職種ごとの「1 日の流れ」を、写真つきで紹介', '社員インタビューを、ひな形に沿って入力するだけで追加できるように', '募集が終わった職種は、下書きに戻すだけで一覧から外れる仕組みに', '見学会の申し込みフォームを設置' ),
		'results'  => array( '採用サイト経由の応募が前年の 2.3 倍に', '面接後の辞退が減り、選考にかかる時間が短く', '社員インタビューが、公開から半年で 4 本から 11 本に' ),
		'voice'    => '「インタビューを読んで応募しました」と言ってもらえることが増えました。更新が簡単なので、新入社員が入るたびに記事を足しています。',
		'cite'     => '総務部 採用ご担当者さま',
	),
	'clinic' => array(
		'title'    => 'はまかぜクリニックさま',
		'image'    => 'works-clinic',
		'excerpt'  => '医療法人のコーポレートサイト。診療時間や休診のお知らせを、受付の方がすぐに更新できる仕組みに。',
		'lead'     => '内科・小児科クリニックの Web サイトを制作しました。休診や予防接種のお知らせを、受付の方がその場で更新できます。',
		'client'   => '医療法人 はまかぜクリニックさま',
		'industry' => '医療（内科・小児科）',
		'scope'    => 'サイト設計、デザイン、CMS 構築、保守・運用',
		'period'   => '約 2 か月半',
		'issue'    => '臨時の休診を Web サイトに載せられず、来院された患者さまにご迷惑をおかけすることがありました。電話での問い合わせも多く、受付の負担になっていました。',
		'actions'  => array( '診療時間の表を、曜日ごとの入力欄から自動で作る仕組みに', '「重要なお知らせ」をトップページのいちばん上に表示', '文字の大きさと色のコントラストを、高齢の方にも読みやすい基準で設計', '予防接種・健診の案内を、季節ごとに予約公開できるように' ),
		'results'  => array( '休診のお知らせを、決まってから 5 分で掲載できるように', '診療時間についての電話の問い合わせが約 4 割減少', '保守契約で、更新と毎日のバックアップを継続中' ),
		'voice'    => 'パソコンが得意ではない私でも、迷わずに更新できています。患者さまから「サイトを見て来ました」と言われることが増えました。',
		'cite'     => '受付ご担当者さま',
	),
	'wagashi-shop' => array(
		'title'    => '和菓子処 しおさいさま',
		'image'    => 'works-shop',
		'excerpt'  => '老舗和菓子店のオンラインショップ。季節の商品の入れ替えと、のし・包装の指定に対応。',
		'lead'     => '創業 70 年の和菓子店のオンラインショップを構築しました。季節ごとの商品の入れ替えを、お店の方だけで行えます。',
		'client'   => '和菓子処 しおさいさま',
		'industry' => '小売（和菓子の製造・販売）',
		'scope'    => 'ショップの設計、デザイン、商品登録、受注から発送までの手順づくり',
		'period'   => '約 3 か月',
		'issue'    => '電話と FAX で受けていた地方発送の注文を、Web からも受けられるようにしたい。ただし、のしや包装の細かな指定には、これまでどおり丁寧に応えたい、というご相談でした。',
		'actions'  => array( 'のしの種類・表書き・名入れを、注文の途中で選べるように', '季節の商品は、販売の開始日と終了日を予約しておける仕組みに', '注文の一覧から、発送伝票と納品書をまとめて印刷', '商品写真の撮り方を、スマートフォンでできる範囲でレクチャー' ),
		'results'  => array( '地方発送の注文のうち、Web 経由が半年で 6 割に', '電話での注文対応の時間が、1 日あたり約 1 時間短く', 'お中元・お歳暮の時期の売上が前年比 135% に' ),
		'voice'    => '季節の菓子を載せ替えるのが、毎月の楽しみになりました。遠方のお客さまからの注文が増えたのが何よりうれしいです。',
		'cite'     => '店主さま',
	),
	'school' => array(
		'title'    => 'まなび学習塾さま',
		'image'    => 'works-school',
		'excerpt'  => '学習塾のサイトに、体験授業の予約機能を追加。教室ごとの空き状況をカレンダーで確認できます。',
		'lead'     => '3 つの教室を運営する学習塾のサイトに、体験授業の予約機能を追加しました。',
		'client'   => 'まなび学習塾さま',
		'industry' => '教育（学習塾）',
		'scope'    => '予約機能の設計・実装、既存サイトの改修、アクセス解析',
		'period'   => '約 1 か月半',
		'issue'    => '体験授業の申し込みを電話で受けていたため、授業中は電話に出られず、折り返しの連絡にも時間がかかっていました。',
		'actions'  => array( '教室ごとの空き状況を、カレンダーで表示', '申し込みが入ると、教室の担当者にメールで通知', '保護者の方がスマートフォンから 1 分で申し込めるよう、入力項目を最小限に', '公開後 3 か月間、予約までの流れをアクセス解析で確認' ),
		'results'  => array( '体験授業の申し込みが、前年の同じ時期の 1.8 倍に', '申し込みの 6 割が、教室の受付時間外（夜間・休日）に', '折り返しの電話がほぼ不要に' ),
		'voice'    => '授業に集中できるようになりました。夜のうちに予約が入っているのを朝に確認するのが日課です。',
		'cite'     => '塾長さま',
	),
);

$p['recruit'] = <<<'HTML'
<p class="dev-lead">お客さまの Web サイトを一緒に育てていく仲間を募集しています。</p>
<h2>代表からのメッセージ</h2>
<p>私たちの仕事は、サイトを納品して終わりではありません。公開後も同じお客さまと長くお付き合いし、小さな改善を積み重ねていきます。派手さはありませんが、「あなたに頼んでよかった」と直接言っていただける仕事です。</p>
<h2>求める人物像</h2>
<ul>
<li>相手の立場で考え、わかる言葉で説明しようとする人</li>
<li>わからないことを、わからないと言える人</li>
<li>小さな改善を続けることを楽しめる人</li>
</ul>
<h2>採用情報のページ</h2>
[wpem_dev_child_pages]
<h2>選考の流れ</h2>
<ol class="dev-steps">
<li><strong>エントリー</strong><br>お問い合わせフォームから、希望の職種を添えてご連絡ください。</li>
<li><strong>書類選考</strong><br>履歴書・職務経歴書と、あればこれまでの制作物を拝見します。</li>
<li><strong>面接（2 回）</strong><br>1 回目はオンライン、2 回目はオフィスで行います。</li>
<li><strong>内定</strong><br>入社の時期はご相談に応じます。</li>
</ol>
[cta_button label="エントリー・お問い合わせ"]
HTML;

$p['environment'] = <<<'HTML'
<p class="dev-lead">長く、落ち着いて働ける環境づくりを進めています。</p>
<h2>働き方</h2>
<table class="dev-table">
<tbody>
<tr><th>勤務時間</th><td>フレックスタイム制（コアタイム 11:00〜15:00、標準 8 時間）</td></tr>
<tr><th>リモートワーク</th><td>週 3 日まで。打ち合わせのある日は出社、という人が多いです</td></tr>
<tr><th>休日・休暇</th><td>完全週休 2 日（土日）、祝日、夏季・年末年始、有給休暇、慶弔休暇</td></tr>
<tr><th>残業</th><td>月平均 12 時間（2025 年度の実績）</td></tr>
</tbody>
</table>
<h2>制度・福利厚生</h2>
<ul>
<li>書籍・セミナーの費用補助（年 10 万円まで）</li>
<li>資格取得の支援、社内勉強会（月 1 回）</li>
<li>育児・介護のための短時間勤務</li>
<li>通勤手当、各種社会保険、退職金制度</li>
</ul>
<h2>数字で見る職場</h2>
<div class="dev-stats">
<div class="dev-stat"><strong>18<small>名</small></strong><span>スタッフ</span></div>
<div class="dev-stat"><strong>36<small>歳</small></strong><span>平均年齢</span></div>
<div class="dev-stat"><strong>7.2<small>年</small></strong><span>平均勤続年数</span></div>
<div class="dev-stat"><strong>82<small>%</small></strong><span>有給休暇の取得率</span></div>
</div>
HTML;

$p['jobs'] = <<<'HTML'
<p class="dev-lead">現在募集している職種です。職種名をクリックすると、募集要項をご覧いただけます。</p>
[wpem_dev_child_pages]
[note title="募集していない職種について"]ここにない職種でも、ご経験によってはご相談できる場合があります。お問い合わせフォームからご連絡ください。[/note]
HTML;

/** 募集要項の本文 */
$wpem_job = function ( $d ) {
	$rows = '';
	foreach ( $d['rows'] as $label => $value ) {
		$rows .= '<tr><th>' . $label . '</th><td>' . $value . '</td></tr>' . "\n";
	}
	return '<p class="dev-lead">' . $d['lead'] . '</p>' . "\n"
		. '<h2>仕事の内容</h2>' . "\n" . '<p>' . $d['work'] . '</p>' . "\n"
		. '<ul>' . "\n" . implode( "\n", array_map( function ( $item ) {
			return '<li>' . $item . '</li>';
		}, $d['tasks'] ) ) . "\n" . '</ul>' . "\n"
		. '<h2>募集要項</h2>' . "\n" . '<table class="dev-table">' . "\n" . '<tbody>' . "\n" . $rows . '</tbody>' . "\n" . '</table>' . "\n"
		. ( isset( $d['note'] ) ? '<p class="dev-note">' . $d['note'] . '</p>' . "\n" : '' )
		. '[cta_button label="この職種にエントリーする"]';
};

$wpem_common_rows = array(
	'勤務地'   => '東京都港区サンプル町1-2-3 サンプルビル5F（リモートワーク週 3 日まで）',
	'勤務時間' => 'フレックスタイム制（コアタイム 11:00〜15:00）',
	'休日・休暇' => '完全週休 2 日（土日）、祝日、夏季・年末年始、有給休暇',
	'待遇'     => '昇給年 1 回、賞与年 2 回、通勤手当、各種社会保険、書籍・セミナー費用の補助',
);
$wpem_jobs        = array(
	'director' => array(
		'title'   => 'Webディレクター',
		'excerpt' => 'お客さまの窓口として、ヒアリングからサイト設計、進行管理までを担当します。',
		'lead'    => 'お客さまの窓口として、ヒアリングから公開後のサポートまでを担当します。',
		'work'    => '1 人あたり 3〜5 件の案件を担当します。デザイナー・エンジニアとチームを組み、お客さまの「やりたいこと」を形にしていく仕事です。',
		'tasks'   => array( 'ヒアリング、ご提案、お見積もりの作成', 'サイト構成・画面の設計', 'スケジュールと品質の管理', '公開後の更新レクチャー、改善のご提案' ),
		'rows'    => array_merge( array(
			'雇用形態' => '正社員（試用期間 3 か月）',
			'応募資格' => 'Web サイト制作のディレクション経験 2 年以上。お客さまと直接やり取りした経験のある方',
			'歓迎する経験' => 'CMS を使ったサイトの設計、アクセス解析、文章の編集',
			'給与'     => '月給 30 万円〜45 万円（経験・能力を考慮して決定）',
		), $wpem_common_rows ),
	),
	'frontend-engineer' => array(
		'title'   => 'フロントエンドエンジニア',
		'excerpt' => 'HTML・CSS・JavaScript での実装と、WordPress のテーマ開発を担当します。',
		'lead'    => 'デザインを、速く・使いやすく・更新しても崩れにくいかたちで実装します。',
		'work'    => 'HTML・CSS・JavaScript での実装と、WordPress のテーマ開発が中心です。管理画面の入力欄の設計など、更新する人の使いやすさを考える場面も多くあります。',
		'tasks'   => array( 'デザインにもとづく画面の実装', 'WordPress のテーマ・ブロックの開発', '表示速度とアクセシビリティの改善', '保守案件の更新・不具合の調査' ),
		'rows'    => array_merge( array(
			'雇用形態' => '正社員（試用期間 3 か月）',
			'応募資格' => 'HTML・CSS・JavaScript での実装経験 2 年以上',
			'歓迎する経験' => 'WordPress のテーマ開発、PHP、アクセシビリティに配慮した実装、Git を使ったチーム開発',
			'給与'     => '月給 32 万円〜50 万円（経験・能力を考慮して決定）',
		), $wpem_common_rows ),
	),
	'designer' => array(
		'title'   => 'Webデザイナー',
		'status'  => 'draft',
		'excerpt' => '画面デザインと、ロゴ・図版の制作を担当します。',
		'lead'    => '読みやすさと更新のしやすさを両立するデザインを担当します。',
		'work'    => 'ディレクターと一緒にお客さまの話を伺い、サイト全体のトーンから 1 つ 1 つの部品までをデザインします。',
		'tasks'   => array( 'Web サイトの画面デザイン', 'ロゴ・アイコン・図版の制作', '写真の選定と撮影の立ち会い', 'デザインのルールづくり' ),
		'rows'    => array_merge( array(
			'雇用形態' => '正社員（試用期間 3 か月）',
			'応募資格' => 'Web サイトのデザイン経験 2 年以上。ポートフォリオをご提出いただける方',
			'歓迎する経験' => 'HTML・CSS の基礎知識、イラスト・写真撮影',
			'給与'     => '月給 28 万円〜42 万円（経験・能力を考慮して決定）',
		), $wpem_common_rows ),
		'note'    => 'このページは下書きです（募集の開始に合わせて公開します）。',
	),
);

$p['faq'] = <<<'HTML'
<p class="dev-lead">お客さまからよくいただくご質問をまとめました。</p>
<h2>ご依頼について</h2>
<dl class="dev-faq">
<dt>相談や見積もりに費用はかかりますか？</dt>
<dd>かかりません。ご提案とお見積もりまでは無料です。内容にご納得いただいてからのご契約となります。</dd>
<dt>東京以外からでも依頼できますか？</dt>
<dd>はい。打ち合わせ・レクチャーともにオンラインで対応しています。これまでに 20 以上の都道府県のお客さまとお取引があります。</dd>
<dt>予算が決まっていないのですが、相談できますか？</dt>
<dd>もちろんです。目的を伺ったうえで、いくつかの進め方と費用の目安をご提案します。</dd>
</dl>
<h2>制作について</h2>
<dl class="dev-faq">
<dt>公開までにどのくらいかかりますか？</dt>
<dd>15〜40 ページほどのコーポレートサイトで、2〜3 か月が目安です。公開したい日が決まっている場合は、最初にお知らせください。</dd>
<dt>文章や写真は、こちらで用意する必要がありますか？</dt>
<dd>お持ちのものを活かしつつ、足りない部分は取材・撮影・文章の作成を承ります（別途お見積もり）。</dd>
<dt>いまのサイトの内容は引き継げますか？</dt>
<dd>はい。お知らせなどの記事は、新しいサイトへ移行します。件数が多い場合も、まとめて移す方法をご提案します。</dd>
</dl>
<h2>公開後について</h2>
<dl class="dev-faq">
<dt>自分たちで更新できますか？</dt>
<dd>はい。更新が多いページは、担当者の方が管理画面から編集できるように制作します。公開時にレクチャーを行い、手順書もお渡しします。</dd>
<dt>保守契約は必須ですか？</dt>
<dd>必須ではありませんが、WordPress 本体やプラグインの更新を安全に続けるために、ご契約をおすすめしています。くわしくは<a href="/service/maintenance/">保守・運用</a>をご覧ください。</dd>
<dt>他社で制作したサイトの保守もお願いできますか？</dt>
<dd>承ります。事前にサイトの状態を確認させていただきます。</dd>
</dl>
[cta_button label="そのほかのご質問はこちら"]
HTML;

$p['contact'] = <<<'HTML'
<p class="dev-lead">Web サイトの新規制作・リニューアル・運用のご相談は、お気軽にお問い合わせください。2 営業日以内に担当者よりご連絡します。</p>
<table class="dev-table">
<tbody>
<tr><th>お電話</th><td>03-0000-0000（平日 10:00〜18:00）</td></tr>
<tr><th>メール</th><td>info@example.com</td></tr>
<tr><th>フォーム</th><td>このページの下のフォームからお送りください</td></tr>
</tbody>
</table>
[note title="お問い合わせの前に"]よくいただくご質問は<a href="/faq/">よくあるご質問</a>にまとめています。あわせてご覧ください。[/note]
HTML;

$p['privacy'] = <<<'HTML'
<p>みなとウェブワークス（架空。以下「当社」）は、お客さまの個人情報を適切に取り扱うため、次の方針を定めます。</p>
<h2>1. 個人情報の取得</h2>
<p>当社は、お問い合わせフォーム・お電話・メールなどを通じて、お名前・会社名・メールアドレス・電話番号などの個人情報を、適正な方法で取得します。</p>
<h2>2. 利用の目的</h2>
<ul>
<li>お問い合わせへの回答、ご依頼いただいた業務の遂行</li>
<li>お見積もり・ご契約・ご請求に関するご連絡</li>
<li>セミナー・サービスのご案内（ご希望の方のみ）</li>
</ul>
<h2>3. 第三者への提供</h2>
<p>法令にもとづく場合を除き、ご本人の同意なく個人情報を第三者に提供しません。</p>
<h2>4. 安全管理</h2>
<p>個人情報への不正なアクセス、紛失、改ざん、漏えいを防ぐため、必要かつ適切な安全管理の措置を講じます。</p>
<h2>5. アクセス解析について</h2>
<p>当サイトでは、利用状況を把握するためにアクセス解析ツールを使用しています。収集する情報に、個人を特定するものは含まれません。</p>
<h2>6. 開示・訂正・削除</h2>
<p>ご本人から個人情報の開示・訂正・削除のご請求があった場合は、ご本人であることを確認のうえ、すみやかに対応します。</p>
<h2>7. お問い合わせ窓口</h2>
<p>みなとウェブワークス　個人情報お問い合わせ窓口<br>TEL 03-0000-0000（平日 10:00〜18:00）／ メール: privacy@example.com</p>
<p class="dev-sign">制定日 2018 年 4 月 1 日　最終改定日 2026 年 4 月 1 日</p>
HTML;

$p['internal'] = <<<'HTML'
<p>（社内向け）新しいメンバー向けの資料置き場です。このページは非公開で、ログインしたメンバーだけが閲覧できます。</p>
<h2>はじめに読むもの</h2>
<ul>
<li>案件の進め方チェックリスト</li>
<li>更新レクチャー用の資料</li>
<li>お見積もりの作り方</li>
</ul>
<h2>毎月の締め</h2>
<table class="dev-table">
<tbody>
<tr><th>毎月 25 日</th><td>作業時間の記録を確認する</td></tr>
<tr><th>月末</th><td>保守レポートを送付する</td></tr>
<tr><th>翌月 5 日</th><td>請求書を発行する</td></tr>
</tbody>
</table>
HTML;

$p['campaign'] = <<<'HTML'
<p class="dev-lead">年末年始限定で、サイト診断を無料で実施します。</p>
<p>現在のサイトの課題と改善案をレポートにまとめてお渡しします。「リニューアルするほどではないけれど、気になるところがある」という方におすすめです。</p>
<h2>診断の内容</h2>
<ul>
<li>スマートフォンでの見やすさ</li>
<li>表示の速さ</li>
<li>お問い合わせまでの道のりのわかりやすさ</li>
<li>WordPress 本体・プラグインの更新の状況</li>
</ul>
<table class="dev-table">
<tbody>
<tr><th>受付期間</th><td>12 月 15 日〜 1 月 31 日</td></tr>
<tr><th>対象</th><td>先着 10 社さま</td></tr>
<tr><th>費用</th><td>無料（通常 33,000 円）</td></tr>
</tbody>
</table>
[cta_button label="無料診断を申し込む"]
<p class="dev-note">このページは予約公開です（公開日時になると自動で公開されます）。</p>
HTML;

// 画像を先に取り込む（ページより前の ID にまとめる）
foreach ( array_keys( $wpem_media_info ) as $wpem_name ) {
	$wpem_media( $wpem_name );
}

// ルート直下の並び順: ホーム → 会社案内 → サービス → 制作実績 → 採用情報 → よくあるご質問 → お問い合わせ → お知らせ → …
$wpem_put( 'page', 'home', 'ホーム', array( 'content' => $p['home'], 'order' => 0 ) );
$wpem_put( 'page', 'about', '会社案内', array( 'content' => $p['about'], 'order' => 1, 'excerpt' => '会社概要と、私たちが大切にしていること。' ) );
$wpem_put( 'page', 'about/greeting', '代表挨拶', array( 'content' => $p['greeting'], 'order' => 0, 'excerpt' => '代表 港 太郎からのごあいさつです。' ) );
$wpem_put( 'page', 'about/history', '沿革', array( 'content' => $p['history'], 'order' => 1, 'excerpt' => '2012 年の創業から現在までの歩み。' ) );
$wpem_put( 'page', 'about/access', 'アクセス', array( 'content' => $p['access'], 'order' => 2, 'excerpt' => '所在地と最寄り駅からの行き方。' ) );
$wpem_put( 'page', 'about/staff', 'スタッフ紹介', array( 'content' => $p['staff'], 'order' => 3, 'excerpt' => 'ディレクター・デザイナー・エンジニアのチームをご紹介します。' ) );

$wpem_put( 'page', 'service', 'サービス', array( 'content' => $p['service'], 'order' => 2 ) );
$wpem_put( 'page', 'service/web-production', 'Web制作', array( 'content' => $p['web'], 'order' => 0, 'image' => 'service-web', 'excerpt' => 'コーポレートサイト、採用サイト、EC サイトなどの新規制作・リニューアル。' ) );
$wpem_put( 'page', 'service/web-production/corporate-site', 'コーポレートサイト', array( 'content' => $p['corporate'], 'order' => 0, 'excerpt' => '会社の信頼を伝えるサイト。更新が多いページは担当者が自分で編集できます。' ) );
$wpem_put( 'page', 'service/web-production/ec-site', 'ECサイト', array( 'content' => $p['ec'], 'order' => 1, 'excerpt' => '商品登録や受注処理の運用設計まで含めた、ネットショップの構築。' ) );
$wpem_put( 'page', 'service/web-production/recruit-site', '採用サイト', array( 'content' => $p['recruit-site'], 'order' => 2, 'excerpt' => '働く人と仕事が伝わるサイト。募集要項やインタビューを自分で更新できます。' ) );
$wpem_put( 'page', 'service/cms', 'CMS導入・運用設計', array( 'content' => $p['cms'], 'order' => 1, 'image' => 'service-cms', 'excerpt' => '担当者が迷わず更新できる管理画面と、運用ルールを整えます。' ) );
$wpem_put( 'page', 'service/maintenance', '保守・運用', array( 'content' => $p['maintenance'], 'order' => 2, 'image' => 'service-maintenance', 'excerpt' => '更新代行、セキュリティ対策、バックアップ、月次レポート。' ) );
$wpem_put( 'page', 'service/analytics', 'アクセス解析・改善', array( 'content' => $p['analytics'], 'order' => 3, 'image' => 'service-analytics', 'excerpt' => '数字を「次に何をするか」に変える、月次レポートと改善のご提案。' ) );

$wpem_put( 'page', 'works', '制作実績', array( 'content' => $p['works'], 'order' => 3 ) );
$wpem_order = 0;
foreach ( $wpem_cases as $wpem_slug => $wpem_d ) {
	$wpem_put( 'page', 'works/' . $wpem_slug, $wpem_d['title'], array( 'content' => $wpem_case( $wpem_d ), 'order' => $wpem_order++, 'image' => $wpem_d['image'], 'excerpt' => $wpem_d['excerpt'] ) );
}

$wpem_put( 'page', 'recruit', '採用情報', array( 'content' => $p['recruit'], 'order' => 4 ) );
$wpem_put( 'page', 'recruit/environment', '働く環境', array( 'content' => $p['environment'], 'order' => 0, 'excerpt' => '働き方、制度・福利厚生、数字で見る職場。' ) );
$wpem_put( 'page', 'recruit/jobs', '募集職種', array( 'content' => $p['jobs'], 'order' => 1, 'excerpt' => '現在募集している職種と募集要項。' ) );
$wpem_order = 0;
foreach ( $wpem_jobs as $wpem_slug => $wpem_d ) {
	$wpem_put( 'page', 'recruit/jobs/' . $wpem_slug, $wpem_d['title'], array( 'content' => $wpem_job( $wpem_d ), 'order' => $wpem_order++, 'excerpt' => $wpem_d['excerpt'], 'status' => isset( $wpem_d['status'] ) ? $wpem_d['status'] : 'publish' ) );
}

$wpem_put( 'page', 'faq', 'よくあるご質問', array( 'content' => $p['faq'], 'order' => 5 ) );
$wpem_put( 'page', 'contact', 'お問い合わせ', array( 'content' => $p['contact'], 'order' => 6 ) );
$wpem_put( 'page', 'news', 'お知らせ', array( 'order' => 7 ) );
$wpem_put( 'page', 'privacy-policy', 'プライバシーポリシー', array( 'content' => $p['privacy'], 'order' => 8 ) );
$wpem_put( 'page', 'internal', '社内向け資料', array( 'content' => $p['internal'], 'order' => 9 ) );
$wpem_put( 'page', 'campaign', 'キャンペーン（予約）', array( 'content' => $p['campaign'], 'order' => 10 ) );

// ------------------------------------------------------------------
// お知らせ（スタッフによる読みもの・開催レポート・制作実績）
// ------------------------------------------------------------------
$wpem_posts = array(
	// スラッグ, タイトル, カテゴリー, タグ, 画像, 何日前, 時刻, 本文
	array( 'site-renewal-checklist', 'リニューアルの前に確認したい 7 つのこと', 'ブログ', array( 'WordPress', 'リニューアル' ), 'blog-writing', 3, '10:30', <<<'HTML'
<p>「そろそろサイトを新しくしたい」と思ったとき、デザインの前に確認しておきたいことがあります。打ち合わせでよく伺う内容を 7 つにまとめました。</p>
<h2>目的と読み手</h2>
<ol>
<li><strong>いちばんの目的は何か。</strong>問い合わせを増やしたいのか、採用につなげたいのか。1 つに絞ると判断がぶれません。</li>
<li><strong>誰に読んでほしいか。</strong>いまのお客さまに「なぜうちを選んだのか」を聞いてみるのが近道です。</li>
<li><strong>いまのサイトで、よく読まれているページはどれか。</strong>アクセス解析で確認できます。</li>
</ol>
<h2>公開後の運用</h2>
<ol start="4">
<li><strong>誰が更新するか。</strong>担当者と、その人が休みのときの代わりの人を決めておきます。</li>
<li><strong>何を、どのくらいの頻度で更新するか。</strong>月に 1 回のお知らせでも、続けることに意味があります。</li>
<li><strong>公開の前に誰が確認するか。</strong>下書き → 確認 → 公開の流れを決めます。</li>
<li><strong>写真や文章の元になる資料はどこにあるか。</strong>会社案内のパンフレットは良い出発点です。</li>
</ol>
[note title="ひとこと"]7 つすべてが決まっていなくても大丈夫です。打ち合わせで一緒に整理していきましょう。[/note]
[cta_button label="リニューアルについて相談する"]
HTML
	),
	array( 'image-optimization-basics', '画像を軽くして、表示を速くする基本', 'ブログ', array( '表示速度', '画像' ), 'blog-speed', 8, '14:00', <<<'HTML'
<p>ページの表示が遅い原因でいちばん多いのが、大きすぎる画像です。難しい設定をしなくても、アップロードの前のひと手間で大きく変わります。</p>
<h2>まずは「大きさ」を合わせる</h2>
<p>スマートフォンで撮った写真は、横幅が 4,000 ピクセルほどあります。Web サイトで使うなら、横幅 1,600 ピクセルもあれば十分です。</p>
<table class="dev-table dev-table--grid">
<thead><tr><th>使う場所</th><th>横幅の目安</th><th>容量の目安</th></tr></thead>
<tbody>
<tr><td>ページいっぱいの大きな写真</td><td>1,600 px</td><td>300 KB 以下</td></tr>
<tr><td>本文の中の写真</td><td>1,200 px</td><td>200 KB 以下</td></tr>
<tr><td>一覧の小さな画像</td><td>600 px</td><td>80 KB 以下</td></tr>
</tbody>
</table>
<h2>形式を選ぶ</h2>
<ul>
<li>写真は JPEG か WebP</li>
<li>ロゴや図など、色の数が少ないものは PNG か SVG</li>
</ul>
<h2>代替テキストも忘れずに</h2>
<p>画像を追加するときは、「代替テキスト」の欄に、その画像が何を伝えているのかを短く書きます。画像が表示されないときや、読み上げで利用している方に内容が伝わります。</p>
HTML
	),
	array( 'accessibility-first-step', 'アクセシビリティ対応、最初の一歩', 'ブログ', array( 'アクセシビリティ' ), 'blog-accessibility', 13, '11:00', <<<'HTML'
<p>「アクセシビリティ」と聞くと難しそうですが、ふだんの更新の中でできることがたくさんあります。担当者の方にまずお伝えしている 4 つを紹介します。</p>
<h2>更新のときにできること</h2>
<h3>見出しを順番に使う</h3>
<p>文字を大きくしたいから、という理由で見出しを選ばないようにします。大見出しの下に中見出し、その下に小見出し、と順番に使うと、読み上げで利用している方も内容をたどりやすくなります。</p>
<h3>リンクの文字で行き先がわかるようにする</h3>
<p>「こちら」ではなく、「料金の目安を見る」のように書きます。</p>
<h3>画像に代替テキストを入れる</h3>
<p>飾りの画像は空のままで構いません。内容を伝える画像には、短い説明を入れます。</p>
<h3>色だけで伝えない</h3>
<p>「赤い字の項目は必須です」ではなく、「必須」と文字でも書きます。</p>
<blockquote><p>特別な人のための対応ではなく、誰にとっても読みやすくするための工夫です。</p></blockquote>
<p>くわしく知りたい方は、次回の<a href="{{cat:セミナー・イベント}}">勉強会</a>にもぜひご参加ください。</p>
HTML
	),
	array( 'seminar-report-autumn', '秋の「更新講座」を開催しました（開催レポート）', 'セミナー・イベント', array( 'セミナー', 'WordPress' ), 'blog-seminar', 18, '16:30', <<<'HTML'
<p>Web 担当者になったばかりの方に向けた「更新講座」を開催しました。今回は 14 社・19 名の方にご参加いただきました。</p>
<h2>当日の内容</h2>
<ol class="dev-steps">
<li><strong>お知らせを 1 本書いてみる</strong><br>下書きから公開までを、実際の画面で体験しました。</li>
<li><strong>画像を入れる</strong><br>大きさをそろえるコツと、代替テキストの書き方。</li>
<li><strong>間違えたときの戻し方</strong><br>変更の履歴から、前の状態に戻す方法。</li>
</ol>
<h2>参加された方の声</h2>
<blockquote><p>「壊してしまいそうで怖い」と思っていましたが、戻し方を知って安心しました。</p><cite>製造業 総務ご担当者さま</cite></blockquote>
<blockquote><p>ほかの会社の担当者の方と、困りごとを話せたのがよかったです。</p><cite>社会福祉法人 広報ご担当者さま</cite></blockquote>
<h2>次回の予定</h2>
<p>次回は 2 月にオンラインで開催する予定です。日程が決まりましたら、このお知らせでご案内します。</p>
HTML
	),
	array( 'works-wagashi-ec', '和菓子店さまのオンラインショップを公開しました', '制作実績', array( '制作実績', 'EC' ), 'works-shop', 24, '10:00', <<<'HTML'
<p>創業 70 年の和菓子店「和菓子処 しおさい」さまのオンラインショップを公開しました。</p>
<h2>こだわったところ</h2>
<ul>
<li>のしの種類・表書き・名入れを、注文の途中で選べるようにしました</li>
<li>季節の商品は、販売の開始日と終了日を予約しておけます</li>
<li>商品写真は、お店の方がスマートフォンで撮影したものを使っています</li>
</ul>
<p>くわしい内容は、<a href="/works/wagashi-shop/">制作実績のページ</a>でご紹介しています。</p>
HTML
	),
	array( 'security-update-policy', 'WordPress の更新、どこまでやるべき？', 'ブログ', array( '保守', 'WordPress', 'セキュリティ' ), 'blog-security', 31, '13:30', <<<'HTML'
<p>管理画面に出てくる「更新があります」の表示。そのままにしていませんか。更新の種類と、当社が保守でおこなっている手順をご紹介します。</p>
<h2>更新には 3 つの種類があります</h2>
<table class="dev-table dev-table--grid">
<thead><tr><th>種類</th><th>内容</th><th>おすすめの対応</th></tr></thead>
<tbody>
<tr><td>本体の小さな更新</td><td>不具合やセキュリティの修正</td><td>自動で更新する</td></tr>
<tr><td>本体の大きな更新</td><td>新しい機能の追加</td><td>確認用の環境で試してから</td></tr>
<tr><td>プラグイン・テーマの更新</td><td>修正と機能の追加</td><td>月に 1 回、まとめて確認</td></tr>
</tbody>
</table>
<h2>更新の前に、必ずバックアップを</h2>
<p>更新のあとに表示が崩れたときでも、バックアップがあれば元に戻せます。ファイルとデータベースの両方を残しておくことが大切です。</p>
<h2>使っていないプラグインは削除する</h2>
<p>停止しているだけのプラグインも、更新されないまま残っていると弱点になります。使わないものは削除しましょう。</p>
[note]更新と確認をまかせたい方は、<a href="/service/maintenance/">保守・運用</a>のページをご覧ください。[/note]
HTML
	),
	array( 'analytics-report-reading', 'アクセス解析レポートの読み方、3 つのコツ', 'ブログ', array( 'アクセス解析' ), 'service-analytics', 38, '15:00', <<<'HTML'
<p>毎月届くアクセス解析のレポート。数字が並んでいて、どこを見ればよいのかわからない、という声をよく伺います。</p>
<h2>1. 先月との「違い」だけを見る</h2>
<p>数字そのものの大きさよりも、先月から増えたのか減ったのかに注目します。大きく動いたところに、理由があります。</p>
<h2>2. 見るページを 3 つに絞る</h2>
<ul>
<li>トップページ</li>
<li>いちばん読んでほしいページ（サービスの紹介など）</li>
<li>お問い合わせのページ</li>
</ul>
<h2>3. 「次に試すこと」を 1 つ決める</h2>
<p>レポートを読んで終わりにせず、来月までに試すことを 1 つだけ決めます。小さな改善を毎月続けることが、いちばんの近道です。</p>
[cta_button label="レポートについて相談する"]
HTML
	),
	array( 'works-school-reserve', '学習塾さまのサイトに体験授業の予約機能を追加しました', '制作実績', array( '制作実績' ), 'works-school', 45, '11:30', <<<'HTML'
<p>3 つの教室を運営する「まなび学習塾」さまのサイトに、体験授業の予約機能を追加しました。</p>
<p>教室ごとの空き状況をカレンダーで確認でき、スマートフォンから 1 分ほどで申し込めます。公開後は、申し込みの 6 割が教室の受付時間外に入るようになりました。</p>
<p>くわしい内容は、<a href="/works/school/">制作実績のページ</a>でご紹介しています。</p>
HTML
	),
	array( 'new-member-2026', '新しいメンバーを紹介します', 'ニュース', array( 'お知らせ', '採用' ), 'blog-news', 52, '09:30', <<<'HTML'
<p>この秋、ディレクターとエンジニアの 2 名が新しく仲間に加わりました。</p>
<h2>ひとことずつ</h2>
<blockquote><p>前職では社内の Web 担当でした。「頼む側」の気持ちがわかるディレクターを目指します。</p><cite>ディレクター</cite></blockquote>
<blockquote><p>表示の速さにこだわるのが好きです。保守のお客さまのサイトも、少しずつ速くしていきます。</p><cite>エンジニア</cite></blockquote>
<p>引き続き、一緒に働く仲間を募集しています。<a href="/recruit/">採用情報</a>もぜひご覧ください。</p>
HTML
	),
	array( 'online-consultation', 'オンライン無料相談会のご案内', 'セミナー・イベント', array( 'セミナー', 'お知らせ' ), 'blog-news', 60, '10:00', <<<'HTML'
<p>Web サイトについてのお悩みを、30 分間じっくり伺うオンライン相談会を毎月開催しています。</p>
<table class="dev-table">
<tbody>
<tr><th>日時</th><td>毎月第 2・第 4 木曜日　13:00〜17:00（1 社 30 分）</td></tr>
<tr><th>方法</th><td>オンライン（ビデオ会議）</td></tr>
<tr><th>費用</th><td>無料</td></tr>
<tr><th>お申し込み</th><td>お問い合わせフォームから、希望の日時を添えてご連絡ください</td></tr>
</tbody>
</table>
<h2>こんなご相談をいただいています</h2>
<ul>
<li>リニューアルの費用の目安を知りたい</li>
<li>いまのサイトを自分たちで更新できるようにしたい</li>
<li>制作会社が廃業してしまい、保守を引き継いでほしい</li>
</ul>
[cta_button label="相談会に申し込む"]
HTML
	),
	array( 'cms-operation-rules', '更新が止まらないサイトにする、運用ルールの作り方', 'ブログ', array( 'WordPress', '運用' ), 'service-cms', 67, '14:30', <<<'HTML'
<p>公開から半年ほどで更新が止まってしまうサイトには、共通点があります。「誰が・いつ・何を」が決まっていないことです。</p>
<h2>決めておきたい 3 つのこと</h2>
<h3>担当者と、代わりの人</h3>
<p>担当者が 1 人だけだと、その人が忙しい時期に止まります。2 人以上で、交代しながら続けるのがおすすめです。</p>
<h3>更新する日</h3>
<p>「毎月第 1 月曜日にお知らせを 1 本」のように、日を決めてしまいます。書くことがない月は、季節のあいさつでも構いません。</p>
<h3>公開までの流れ</h3>
<ol class="dev-steps">
<li><strong>書く</strong><br>担当者が下書きを作ります。</li>
<li><strong>確認する</strong><br>別の人が読んで、まちがいがないかを確かめます。</li>
<li><strong>公開する</strong><br>すぐに公開するか、日時を決めて予約します。</li>
</ol>
<h2>ルールは 1 枚にまとめる</h2>
<p>長い手引きは読まれません。A4 用紙 1 枚に収まる分量にして、管理画面の近くに置いておきましょう。</p>
HTML
	),
	array( 'writing-for-web', '読まれるお知らせの書き方', 'ブログ', array( '文章', '運用' ), 'blog-writing', 74, '10:30', <<<'HTML'
<p>せっかく書いたお知らせ、最後まで読んでもらえているでしょうか。少しの工夫で読みやすさは大きく変わります。</p>
<h2>タイトルで内容がわかるようにする</h2>
<table class="dev-table dev-table--grid">
<thead><tr><th>わかりにくい例</th><th>わかりやすい例</th></tr></thead>
<tbody>
<tr><td>お知らせ</td><td>年末年始の営業日のお知らせ</td></tr>
<tr><td>セミナーについて</td><td>「更新講座」を 2 月 12 日に開催します</td></tr>
</tbody>
</table>
<h2>大事なことを最初に書く</h2>
<p>日時・場所・料金など、読み手がいちばん知りたいことを最初の段落に書きます。経緯や背景は、そのあとで構いません。</p>
<h2>1 つの段落は短く</h2>
<p>スマートフォンでは、3〜4 行でひと区切りにすると読みやすくなります。項目が並ぶときは、箇条書きを使います。</p>
HTML
	),
);
$wpem_cats = array( 'ブログ' => 'スタッフが、Web サイトの運用に役立つ話題をお届けします。' );
foreach ( $wpem_posts as $wpem_i => $wpem_n ) {
	$wpem_time = strtotime( wp_date( 'Y-m-d', time() - $wpem_n[5] * DAY_IN_SECONDS ) . ' ' . $wpem_n[6] . ':00' );
	$wpem_put( 'post', $wpem_n[0], $wpem_n[1], array(
		'content' => $wpem_n[7],
		'image'   => $wpem_n[4],
		'date'    => gmdate( 'Y-m-d H:i:s', $wpem_time ),
		'author'  => 0 === $wpem_i % 3 ? $wpem_editor : $wpem_admin,
		'terms'   => array( 'category' => array( $wpem_n[2] ), 'post_tag' => $wpem_n[3] ),
	) );
}
foreach ( $wpem_cats as $wpem_name => $wpem_description ) {
	$wpem_term = get_term_by( 'name', $wpem_name, 'category' );
	if ( $wpem_term && '' === $wpem_term->description ) {
		wp_update_term( $wpem_term->term_id, 'category', array( 'description' => $wpem_description ) );
	}
}

// seed.php が作ったお知らせにも、アイキャッチ画像を付ける（まだ無いものだけ）
$wpem_thumbs = array(
	'地域の観光協会サイトを制作しました'                       => 'works-tourism',
	'採用サイトのリニューアル事例を公開しました'               => 'works-recruit',
	'医療法人さまのコーポレートサイトを制作しました'           => 'works-clinic',
	'「はじめての WordPress 運用」セミナーを開催します'        => 'blog-seminar',
	'Web アクセシビリティ勉強会を開催しました'                 => 'blog-accessibility',
	'ホームページをリニューアルしました'                       => 'service-web',
	'保守サービス「みなと安心パック」の内容を拡充しました'     => 'service-maintenance',
);
foreach ( $wpem_thumbs as $wpem_title => $wpem_name ) {
	$wpem_found = get_posts( array( 'post_type' => 'post', 'post_status' => 'any', 'title' => $wpem_title, 'numberposts' => 1, 'orderby' => 'ID', 'order' => 'ASC' ) );
	if ( $wpem_found && ! has_post_thumbnail( $wpem_found[0] ) && $wpem_media( $wpem_name ) ) {
		set_post_thumbnail( $wpem_found[0], $wpem_media( $wpem_name ) );
	}
}

// ------------------------------------------------------------------
// マニュアル（階層型 CPT）
// ------------------------------------------------------------------
$wpem_put( 'manual', 'getting-started/login', 'ログインとログアウト', array( 'order' => 2, 'date' => '2026-09-01 10:00:00', 'content' => <<<'HTML'
<p>更新の作業は、管理画面にログインしてから行います。</p>
<h2>ログインする</h2>
<ol class="dev-steps">
<li><strong>ログイン画面を開く</strong><br>納品時にお伝えした管理画面の URL を、ブラウザーで開きます。</li>
<li><strong>ユーザー名とパスワードを入力する</strong><br>大文字と小文字は区別されます。</li>
<li><strong>「ログイン」を押す</strong><br>管理画面が表示されれば完了です。</li>
</ol>
<h2>ログアウトする</h2>
<p>画面の右上にある自分の名前を押し、「ログアウト」を選びます。共用のパソコンを使ったときは、必ずログアウトしてください。</p>
<p class="dev-note">パスワードを忘れたときは、ログイン画面の「パスワードをお忘れですか？」から再設定できます。</p>
HTML
) );
$wpem_put( 'manual', 'usage/edit-page', 'ページを編集する', array( 'order' => 1, 'date' => '2026-09-01 11:00:00', 'content' => <<<'HTML'
<p>会社案内やサービス紹介など、すでにあるページの内容を書き換える手順です。</p>
<ol class="dev-steps">
<li><strong>ページを選ぶ</strong><br>画面の左側のツリーから、編集したいページを押します。子ページは、親ページの左の三角を押すと表示されます。</li>
<li><strong>内容を書き換える</strong><br>画面の右側に、タイトルと本文が表示されます。本文は、ワープロのように文字を入力できます。</li>
<li><strong>保存する</strong><br>「更新」を押します。キーボードの Ctrl + S でも保存できます。</li>
<li><strong>表示を確かめる</strong><br>「表示」を押すと、公開されているページが開きます。</li>
</ol>
<h2>すぐには公開したくないとき</h2>
<p>新しく作ったページは「下書き保存」を押すと、公開されずに保存されます。確認が終わってから「公開」を押してください。</p>
HTML
) );
$wpem_put( 'manual', 'usage/add-image', '画像を追加する', array( 'order' => 2, 'date' => '2026-09-01 12:00:00', 'content' => <<<'HTML'
<p>本文に写真や図を入れる手順です。</p>
<ol class="dev-steps">
<li><strong>入れたい場所を選ぶ</strong><br>本文の中で、画像を入れたい位置をクリックします。</li>
<li><strong>「メディアを追加」を押す</strong><br>パソコンの中の画像を選ぶか、すでにアップロードした画像の中から選びます。</li>
<li><strong>代替テキストを入力する</strong><br>画像の内容を短い文で書きます。</li>
<li><strong>「投稿に挿入」を押す</strong><br>本文に画像が入ります。</li>
</ol>
<h2>画像の大きさの目安</h2>
<table class="dev-table dev-table--grid">
<thead><tr><th>使う場所</th><th>横幅の目安</th></tr></thead>
<tbody>
<tr><td>本文の中の写真</td><td>1,200 px</td></tr>
<tr><td>一覧に出る小さな画像</td><td>600 px</td></tr>
</tbody>
</table>
HTML
) );
$wpem_put( 'manual', 'usage/post-news', 'お知らせを投稿する', array( 'order' => 3, 'date' => '2026-09-01 13:00:00', 'content' => <<<'HTML'
<p>新しいお知らせを書いて公開する手順です。</p>
<ol class="dev-steps">
<li><strong>新規作成を押す</strong><br>ツリーで「お知らせ」の見出しを選んでから、上の「＋」を押します。</li>
<li><strong>タイトルと本文を書く</strong><br>タイトルは、内容がひと目でわかるように書きます。</li>
<li><strong>カテゴリーを選ぶ</strong><br>「分類」のタブで、あてはまるカテゴリーにチェックを入れます。</li>
<li><strong>公開する</strong><br>「公開」を押します。日時を決めて公開したいときは、「公開設定」のタブで日時を指定します。</li>
</ol>
<p class="dev-note">公開したあとでも、内容の修正や、下書きに戻すことができます。</p>
HTML
) );
$wpem_put( 'manual', 'troubleshooting', '困ったときは', array( 'order' => 2, 'date' => '2026-09-01 14:00:00', 'content' => <<<'HTML'
<p>うまくいかないときに確認することをまとめています。解決しない場合は、サポート窓口（TEL 03-0000-0000、平日 10:00〜18:00）までご連絡ください。</p>
<p>ご連絡の際は、次の 3 つをお知らせいただくとスムーズです。</p>
<ul>
<li>どのページで起きているか</li>
<li>何をしたときに起きたか</li>
<li>画面に表示されているメッセージ</li>
</ul>
HTML
) );
$wpem_put( 'manual', 'troubleshooting/cannot-login', 'ログインできないとき', array( 'order' => 0, 'date' => '2026-09-01 15:00:00', 'content' => <<<'HTML'
<h2>確認すること</h2>
<ul>
<li>キーボードの Caps Lock がオンになっていないか</li>
<li>ユーザー名の前後に空白が入っていないか</li>
<li>ログイン画面の URL が正しいか</li>
</ul>
<h2>パスワードを再設定する</h2>
<p>ログイン画面の「パスワードをお忘れですか？」を押し、登録しているメールアドレスを入力します。届いたメールの案内に沿って、新しいパスワードを設定してください。</p>
HTML
) );
$wpem_put( 'manual', 'troubleshooting/restore-revision', '前の状態に戻したいとき', array( 'order' => 1, 'date' => '2026-09-01 16:00:00', 'content' => <<<'HTML'
<p>まちがえて保存してしまったときは、変更の履歴から前の状態に戻せます。</p>
<ol class="dev-steps">
<li><strong>ページを開く</strong><br>戻したいページを、編集画面で開きます。</li>
<li><strong>「リビジョン」のタブを押す</strong><br>これまでに保存した履歴が、新しい順に並びます。</li>
<li><strong>戻したい履歴を選ぶ</strong><br>「比較」で内容の違いを確かめ、「復元」を押します。</li>
</ol>
<p class="dev-note">ゴミ箱に入れたページは、ツリーの上のゴミ箱のボタンを押すと表示され、元に戻せます。</p>
HTML
) );

// ------------------------------------------------------------------
// 製品（非階層型 CPT）
// ------------------------------------------------------------------
/** 製品の本文 */
$wpem_item = function ( $lead, $points, $spec ) {
	$rows = '';
	foreach ( $spec as $label => $value ) {
		$rows .= '<tr><th>' . $label . '</th><td>' . $value . '</td></tr>' . "\n";
	}
	return '<p class="dev-lead">' . $lead . '</p>' . "\n"
		. '<h2>特長</h2>' . "\n" . '<ul>' . "\n" . implode( "\n", array_map( function ( $point ) {
			return '<li>' . $point . '</li>';
		}, $points ) ) . "\n" . '</ul>' . "\n"
		. '<h2>仕様</h2>' . "\n" . '<table class="dev-table">' . "\n" . '<tbody>' . "\n" . $rows . '</tbody>' . "\n" . '</table>';
};
$wpem_items = array(
	// スラッグ, タイトル, カテゴリー, 価格, 型番, 抜粋, 本文（null なら既存の本文のまま）
	array( 'a100', 'ルーター A100', null, '32,780 円', 'MW-A100', null, $wpem_item(
		'小規模オフィス向けの有線ルーター。設定画面がわかりやすく、はじめてのネットワーク構築にも適しています。',
		array( '最大 30 台まで接続できます', '拠点間をつなぐ VPN に対応', '設定画面は日本語。手順に沿って進めるだけで設定できます' ),
		array( '最大接続台数' => '30 台', 'LAN ポート' => '4（ギガビット対応）', 'VPN' => '対応（同時 5 接続まで）', '大きさ' => '幅 220 × 奥行 140 × 高さ 36 mm', '保証' => '3 年' )
	) ),
	array( 's200', 'スイッチ S200', null, '21,780 円', 'MW-S200', null, $wpem_item(
		'16 ポートのギガビットスイッチ。静音設計で、執務スペースにも設置できます。',
		array( 'ファンのない静音設計', '使っていないポートの電力を自動で抑えます', '机の下や壁にも取り付けられます' ),
		array( 'ポート数' => '16（ギガビット対応）', '消費電力' => '最大 12 W', '大きさ' => '幅 280 × 奥行 180 × 高さ 44 mm', '保証' => '5 年' )
	) ),
	array( 'w300', 'アクセスポイント W300', null, '27,280 円', 'MW-W300', null, $wpem_item(
		'天井取り付け型の無線アクセスポイント。複数台での自動切り替えに対応しています。',
		array( '移動しても、近くのアクセスポイントへ自動で切り替わります', 'LAN ケーブルから電源を取れます（PoE）', '来客用のネットワークを分けて用意できます' ),
		array( '無線の規格' => 'Wi-Fi 6', '同時接続の目安' => '50 台', '電源' => 'PoE または AC アダプター', '大きさ' => '直径 180 × 高さ 40 mm', '保証' => '3 年' )
	) ),
	array( 'g400', 'VPN ゲートウェイ G400', 'セキュリティ機器', '54,780 円', 'MW-G400', '在宅勤務や拠点間の通信を、安全につなぐための機器です。', $wpem_item(
		'在宅勤務のパソコンや支店を、社内のネットワークに安全につなぎます。',
		array( '同時に 30 台まで接続できます', '接続の記録を 1 年分保存', '不審な通信を検知して、管理者にメールで知らせます' ),
		array( 'VPN の同時接続' => '30', 'LAN ポート' => '5（ギガビット対応）', '大きさ' => '幅 240 × 奥行 160 × 高さ 44 mm', '保証' => '3 年' )
	) ),
	array( 'c500', 'ネットワークカメラ C500', 'セキュリティ機器', '19,800 円', 'MW-C500', '受付や倉庫の見守りに使える、天井取り付け型のカメラです。', $wpem_item(
		'受付や倉庫の様子を、パソコンやスマートフォンから確認できます。',
		array( '暗い場所でも撮影できます', '動きを検知したときだけ録画', 'LAN ケーブルから電源を取れます（PoE）' ),
		array( '解像度' => 'フル HD', '画角' => '水平 110 度', '録画の保存先' => 'microSD カード、または社内のサーバー', '保証' => '2 年' )
	) ),
	array( 'u600', '無停電電源装置 U600', '電源・周辺機器', '43,780 円', 'MW-U600', '停電のときに、ネットワーク機器を安全に止めるための電源装置です。', $wpem_item(
		'停電や瞬間的な電圧の低下から、ルーターやサーバーを守ります。',
		array( '停電しても、約 10 分間は電気を送り続けます', '電池の残量を前面の画面に表示', '電池は自分で交換できます' ),
		array( '出力' => '600 VA / 360 W', 'コンセント' => '4 口', '電池の交換の目安' => '4〜5 年', '大きさ' => '幅 130 × 奥行 340 × 高さ 190 mm', '保証' => '3 年（電池は 1 年）' )
	) ),
	array( 'p250', 'PoE ハブ P250', '電源・周辺機器', '16,280 円', 'MW-P250', 'LAN ケーブルで電源も送れる、8 ポートのハブです。', $wpem_item(
		'アクセスポイントやカメラに、LAN ケーブル 1 本でデータと電源を送ります。',
		array( '8 ポートすべてが PoE に対応', 'コンセントのない場所にも機器を設置できます', '静音設計' ),
		array( 'ポート数' => '8（ギガビット、PoE 対応）', '給電できる電力' => '合計 65 W', '大きさ' => '幅 210 × 奥行 110 × 高さ 30 mm', '保証' => '5 年' )
	) ),
);
foreach ( $wpem_items as $wpem_i => $wpem_it ) {
	$wpem_args = array(
		'content' => $wpem_it[6],
		'image'   => 'item-' . $wpem_it[0],
		'meta'    => array( 'price' => $wpem_it[3], 'model_number' => $wpem_it[4] ),
		// 足す製品は古い日付にする（ツリーに新しい順で出る既存の 3 件を先頭に残す）
		'date'    => sprintf( '2026-06-%02d 10:00:00', 10 + $wpem_i ),
	);
	if ( null !== $wpem_it[5] ) {
		$wpem_args['excerpt'] = $wpem_it[5];
	}
	if ( null !== $wpem_it[2] ) {
		$wpem_args['terms'] = array( 'item_cat' => array( $wpem_it[2] ) );
	}
	$wpem_put( 'item', $wpem_it[0], $wpem_it[1], $wpem_args );
}

kses_init_filters();
update_option( 'wpem_dev_content_seeded', $wpem_version );
WP_CLI::success( "サンプルサイトの内容を投入しました（作成 {$wpem_created} 件、入れ直し {$wpem_updated} 件、画像 {$wpem_new_media} 件）。" );
