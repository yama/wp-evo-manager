<?php
/**
 * プラグイン導入後のサンプル（bin/install-plugins.sh から wp eval-file で実行）。何度実行しても安全。
 *
 * - Contact Form 7: お問い合わせページにフォームを設置
 * - WooCommerce: 「Coming soon」モードを解除し、サンプル商品を登録
 */

// Contact Form 7
if ( class_exists( 'WPCF7_ContactForm' ) ) {
	$form = get_posts( array( 'post_type' => 'wpcf7_contact_form', 'posts_per_page' => 1, 'orderby' => 'ID', 'order' => 'ASC' ) );
	if ( ! $form ) {
		$cf = WPCF7_ContactForm::get_template( array( 'title' => 'お問い合わせ' ) );
		$cf->save();
		$form_id = $cf->id();
	} else {
		$form_id = $form[0]->ID;
	}
	$contact = get_page_by_path( 'contact' );
	if ( $contact && $form_id && false === strpos( $contact->post_content, '[contact-form-7' ) ) {
		wp_update_post( wp_slash( array(
			'ID'           => $contact->ID,
			'post_content' => $contact->post_content . "\n" . sprintf( '[contact-form-7 id="%d" title="お問い合わせ"]', $form_id ),
		) ) );
		WP_CLI::log( 'お問い合わせページにフォームを設置しました。' );
	}
}

// SiteGuard: 開発環境では自動テストのため、ログインフォームの画像認証だけ無効にする（ログイン URL の変更などはそのまま）
if ( is_array( get_option( 'siteguard_config' ) ) ) {
	$sg                  = get_option( 'siteguard_config' );
	$sg['captcha_login'] = '0'; // 文字列で指定しないと無効にならない
	update_option( 'siteguard_config', $sg );
	WP_CLI::log( 'SiteGuard のログイン用画像認証を無効にしました（開発環境のみ）。ログイン URL: ' . home_url( '/' . $sg['renamelogin_path'] . ( ! empty( $sg['renamelogin_stub'] ) ? '.php' : '' ) ) );
}

// WooCommerce
if ( class_exists( 'WooCommerce' ) ) {
	update_option( 'woocommerce_coming_soon', 'no' );
	update_option( 'woocommerce_store_pages_only', 'no' );
	update_option( 'woocommerce_currency', 'JPY' );
	update_option( 'woocommerce_price_num_decimals', 0 );
	update_option( 'woocommerce_default_country', 'JP:JP13' );
	// セットアップウィザードを完了扱いにする（開発環境のため）
	update_option( 'woocommerce_onboarding_profile', array( 'completed' => true, 'skipped' => true ) );

	if ( ! get_option( 'wpem_dev_products_seeded' ) && class_exists( 'WC_Product_Simple' ) ) {
		$products = array(
			array( 'Web サイト診断レポート', 33000, 'サイトの現状を診断し、改善案をレポートにまとめてお渡しします。' ),
			array( 'WordPress 更新レクチャー（2 時間）', 22000, '担当者向けに、日々の更新作業をオンラインでレクチャーします。' ),
			array( 'みなと安心パック（月額）', 16500, 'WordPress の更新・バックアップ・月次レポートをまとめた保守サービスです。' ),
		);
		foreach ( $products as $p ) {
			$product = new WC_Product_Simple();
			$product->set_name( $p[0] );
			$product->set_regular_price( (string) $p[1] );
			$product->set_short_description( $p[2] );
			$product->set_description( '<p>' . $p[2] . '</p>' );
			$product->set_virtual( true );
			$product->set_status( 'publish' );
			$product->save();
		}
		update_option( 'wpem_dev_products_seeded', 1 );
		WP_CLI::log( 'サンプル商品を登録しました。' );
	}
}

WP_CLI::success( 'プラグイン用のサンプルを設定しました。' );
