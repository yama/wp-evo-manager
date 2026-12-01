<?php
/**
 * Plugin Name: WP Evo Manager - 開発用 ACF フィールドグループ
 * Description: 開発環境専用。ACF（Advanced Custom Fields）が有効なとき、固定ページと投稿にサンプルのフィールドグループをコードで登録します（DB には保存しません）。
 *
 * 編集画面の「カスタムフィールド」タブの確認用。固定ページのグループは、当プラグインが編集できる種類を 1 つずつ、
 * 見出しになる種類（タブ・アコーディオン）と説明だけの種類（メッセージ）、編集できない種類（投稿オブジェクト）を含む。
 * ACF は ./bin/install-plugins.sh で導入する。キー（field_wpemdev_○○）は tests/e2e/fields.spec.mjs が使う。
 */

add_action( 'acf/init', function () {
	if ( ! function_exists( 'acf_add_local_field_group' ) ) {
		return;
	}

	$choices = array( 'red' => '赤', 'green' => '緑', 'blue' => '青' );
	$field   = function ( $type, $label, $extra = array() ) {
		return array_merge( array(
			'key'   => 'field_wpemdev_' . $type,
			'name'  => 'wpemdev_' . $type,
			'label' => $label,
			'type'  => $type,
		), $extra );
	};

	acf_add_local_field_group( array(
		'key'      => 'group_wpemdev_page',
		'title'    => 'サンプル項目（固定ページ）',
		'location' => array( array( array( 'param' => 'post_type', 'operator' => '==', 'value' => 'page' ) ) ),
		'fields'   => array(
			$field( 'message', 'この項目について', array( 'message' => "開発用のサンプル項目です。\nACF の各フィールドタイプを 1 つずつ並べています。" ) ),
			$field( 'text', 'テキスト', array( 'instructions' => '1 行のテキスト（30 文字まで）', 'maxlength' => 30 ) ),
			$field( 'textarea', 'テキストエリア', array( 'rows' => 3 ) ),
			$field( 'number', '数値', array( 'min' => 0, 'max' => 100, 'instructions' => '0〜100' ) ),
			$field( 'email', 'メール' ),
			$field( 'url', 'URL' ),
			$field( 'tab', '選択', array( 'key' => 'field_wpemdev_tab_choice' ) ),
			$field( 'select', 'セレクト', array( 'choices' => $choices, 'allow_null' => 1 ) ),
			$field( 'select', 'セレクト（複数）', array( 'key' => 'field_wpemdev_select_multi', 'name' => 'wpemdev_select_multi', 'choices' => $choices, 'multiple' => 1 ) ),
			$field( 'checkbox', 'チェックボックス', array( 'choices' => $choices ) ),
			$field( 'radio', 'ラジオ', array( 'choices' => $choices, 'allow_null' => 1 ) ),
			$field( 'button_group', 'ボタングループ', array( 'choices' => $choices, 'allow_null' => 1 ) ),
			$field( 'true_false', '真偽', array( 'message' => '有効にする' ) ),
			$field( 'tab', '日時と色', array( 'key' => 'field_wpemdev_tab_date' ) ),
			$field( 'date_picker', '日付' ),
			$field( 'date_time_picker', '日時' ),
			$field( 'time_picker', '時刻' ),
			$field( 'color_picker', '色' ),
			$field( 'accordion', '本文とファイル' ),
			$field( 'wysiwyg', 'リッチテキスト' ),
			$field( 'image', '画像' ),
			$field( 'file', 'ファイル' ),
			// ファイルの種類を絞った項目（ACF の設定どおりに検証するかの確認用）
			$field( 'file', 'ファイル（PDF のみ）', array( 'key' => 'field_wpemdev_file_pdf', 'name' => 'wpemdev_file_pdf', 'mime_types' => 'pdf' ) ),
			$field( 'accordion', '', array( 'key' => 'field_wpemdev_accordion_end', 'endpoint' => 1 ) ),
			$field( 'text', '必須のテキスト', array( 'key' => 'field_wpemdev_required', 'name' => 'wpemdev_required', 'required' => 1, 'default_value' => '既定値' ) ),
			$field( 'post_object', '関連ページ（未対応の種類）', array( 'post_type' => array( 'page' ) ) ),
		),
	) );

	// 下書きの固定ページだけに当てはまるグループ（本体の保存で当てはまるグループが変わったときに、タブが追従するかの確認用）
	acf_add_local_field_group( array(
		'key'      => 'group_wpemdev_draft',
		'title'    => '下書きのときの項目',
		'location' => array(
			array(
				array( 'param' => 'post_type', 'operator' => '==', 'value' => 'page' ),
				array( 'param' => 'post_status', 'operator' => '==', 'value' => 'draft' ),
			),
		),
		'fields'   => array(
			array( 'key' => 'field_wpemdev_draft_note', 'name' => 'wpemdev_draft_note', 'label' => '下書きのメモ', 'type' => 'text' ),
		),
	) );

	acf_add_local_field_group( array(
		'key'      => 'group_wpemdev_post',
		'title'    => 'サンプル項目（投稿）',
		'location' => array( array( array( 'param' => 'post_type', 'operator' => '==', 'value' => 'post' ) ) ),
		'fields'   => array(
			array( 'key' => 'field_wpemdev_post_subtitle', 'name' => 'wpemdev_subtitle', 'label' => 'サブタイトル', 'type' => 'text' ),
			array( 'key' => 'field_wpemdev_post_featured', 'name' => 'wpemdev_featured', 'label' => '注目記事', 'type' => 'true_false', 'message' => 'トップページで強調する' ),
			array( 'key' => 'field_wpemdev_post_image', 'name' => 'wpemdev_image', 'label' => '画像', 'type' => 'image' ),
		),
	) );
} );
