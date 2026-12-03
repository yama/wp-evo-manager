<?php
/**
 * Plugin Name: WP Evo Manager - 開発用ホームの部品
 * Description: 開発環境専用。ホームに部品（カード）とお知らせのバナーのサンプルを足します（docs/dashboard.md）。E2E の確かめ用の部品は、クッキー wpem_e2e_dashboard があるときだけ足します。
 */

add_action( 'wpem_dashboard_setup', function () {
	// サンプル: 決まった値を返す（見た目の比較の基準画像が変わらないように、日々変わる値は使わない）
	wpem_register_dashboard_widget( 'wpem-dev-sample', array(
		'title'      => 'サンプルのカード',
		'note'       => '編集者以上・この 30 日',
		'icon'       => 'chart-area',
		'capability' => 'edit_others_posts',
		'column'     => 'side',
		'cache'      => 60,
		'callback'   => function () {
			return array(
				'blocks' => array(
					array(
						'kpis' => array(
							array( 'label' => '問い合わせ', 'value' => 128, 'unit' => '件', 'state' => 'ok' ),
							array( 'label' => '未対応', 'value' => 3, 'unit' => '件', 'state' => 'warn' ),
							array( 'label' => 'フォームのエラー', 'value' => 1, 'unit' => '件', 'state' => 'ng' ),
						),
					),
					array(
						'title' => 'よく見られているページ',
						'bars'  => array(
							array( 'label' => 'トップページ', 'value' => 1520 ),
							array( 'label' => '会社概要', 'value' => 640 ),
							array( 'label' => 'お問い合わせ', 'value' => 410 ),
						),
					),
				),
			);
		},
	) );

	// 以下は E2E（tests/e2e/dashboard.spec.mjs・dashboard-settings.spec.mjs）の確かめ用。テストのブラウザーがクッキーを付けたときだけ登録する
	if ( ! empty( $_COOKIE['wpem_e2e_dashboard_late'] ) ) {
		// 設定で並びを保存したあとに登録された部品（priority の位置に入る）
		wpem_register_dashboard_widget( 'wpem-e2e-late', array(
			'title'    => 'E2E: あとから登録した部品',
			'priority' => 25,
			'callback' => function () {
				return array( 'list' => array( array( 'title' => 'あとから' ) ) );
			},
		) );
	}
	if ( ! empty( $_COOKIE['wpem_e2e_dashboard_numeric'] ) ) {
		// 数字だけの ID（PHP の配列のキーでは整数になる）でも、隠す・並べ替えられること
		wpem_register_dashboard_widget( '2025', array(
			'title'    => 'E2E: 数字だけの ID',
			'callback' => function () {
				return array( 'list' => array( array( 'title' => '数字の ID' ) ) );
			},
		) );
	}
	if ( empty( $_COOKIE['wpem_e2e_dashboard'] ) ) {
		return;
	}
	wpem_register_dashboard_widget( 'wpem-e2e-null', array(
		'title'    => 'E2E: 空の部品',
		'callback' => function () {
			return null;
		},
	) );
	wpem_register_dashboard_widget( 'wpem-e2e-cache', array(
		'title'    => 'E2E: キャッシュ',
		'cache'    => 300,
		'callback' => function () {
			// 呼ばれるたびに 1 増える（キャッシュが使われると、値が変わらない）
			$n = (int) get_option( 'wpem_e2e_dashboard_calls', 0 ) + 1;
			update_option( 'wpem_e2e_dashboard_calls', $n, false );
			return array( 'kpis' => array( array( 'label' => '呼び出し', 'value' => $n ) ) );
		},
	) );
	wpem_register_dashboard_widget( 'wpem-e2e-cache-user', array(
		'title'    => 'E2E: ユーザーごとのキャッシュ',
		'cache'    => 300,
		'per_user' => true,
		'callback' => function () {
			$n = (int) get_option( 'wpem_e2e_dashboard_calls', 0 ) + 1;
			update_option( 'wpem_e2e_dashboard_calls', $n, false );
			return array( 'kpis' => array( array( 'label' => '呼び出し', 'value' => $n ) ) );
		},
	) );
	wpem_register_dashboard_widget( 'wpem-e2e-fail', array(
		'title'    => 'E2E: 失敗する部品',
		'callback' => function () {
			throw new RuntimeException( 'E2E の失敗' );
		},
	) );
	wpem_register_dashboard_widget( 'wpem-e2e-types', array(
		'title'    => 'E2E: 型の一覧',
		'note'     => '右の注記',
		'column'   => 'wide',
		'callback' => function () {
			return array(
				'table' => array(
					'columns' => array( '名前', '件数' ),
					'rows'    => array(
						array( array( 'text' => 'ホームへ', 'href' => '#/' ), 12 ),
						array( '<b>タグは消す</b>', 3 ),
					),
				),
				'list'  => array(
					array( 'title' => '一覧の項目', 'href' => 'javascript:alert(1)', 'meta' => '補足', 'badge' => '注意', 'state' => 'warn' ),
				),
				'html'  => '<p class="wpem-e2e-html">HTML の<strong>断片</strong><script>window.wpemE2eXss = 1;</script></p>',
			);
		},
	) );
	wpem_register_dashboard_widget( 'wpem-e2e-admin', array(
		'title'      => 'E2E: 関数で権限を決める部品',
		'capability' => function () {
			return current_user_can( 'manage_options' );
		},
		'callback'   => function () {
			return array( 'list' => array( array( 'title' => '管理者だけ' ) ) );
		},
	) );
} );

// お知らせのバナーのサンプル
add_filter( 'wpem_dashboard_notices', function ( $notices ) {
	$notices[] = array(
		'level' => 'info',
		'title' => 'サンプルのお知らせ',
		'text'  => '開発環境のバナーです（dev/mu-plugins/wpem-dev-dashboard.php）。',
	);
	if ( ! empty( $_COOKIE['wpem_e2e_dashboard'] ) ) {
		$notices[] = array(
			'level' => 'urgent',
			'title' => 'E2E: 至急',
			'text'  => 'リンクの付いたバナー',
			'href'  => '#/log',
		);
	}
	return $notices;
} );
