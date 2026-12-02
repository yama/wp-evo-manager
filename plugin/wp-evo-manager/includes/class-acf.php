<?php
/**
 * Advanced Custom Fields（ACF）を扱う処理の共通部分。
 *
 * カスタムフィールドの編集（Rest_Fields）・定義の一覧（Rest_Fields_Overview）・フィールドグループの作成と編集（Rest_Field_Groups）で使う。
 * ACF は任意のプラグインなので、関数があるかを確かめてから呼ぶ。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * ACF の共通処理。
 */
class Acf {

	/**
	 * 値を持たず、画面の区切り・説明だけの項目の種類（タブ・アコーディオン・メッセージ）。
	 */
	const LAYOUT_TYPES = array( 'tab', 'accordion', 'message' );

	/**
	 * 項目の設定のうち、入れ子の項目と値（設定ではないもの）のキー。
	 */
	const CHILD_KEYS = array( 'sub_fields', 'layouts', 'value', '_valid' );

	/**
	 * ACF が使えるか（必要な関数がすべてあるか）。
	 *
	 * 画面ごとに使う関数が違うので、呼ぶ側が必要なものを渡す。
	 *
	 * @param string[] $functions 必要な関数の名前。
	 * @return bool
	 */
	public static function available( array $functions ) {
		foreach ( $functions as $fn ) {
			if ( ! function_exists( $fn ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * いまのユーザーが ACF のフィールドグループを管理できるか（ACF 自身の画面と同じ設定 capability。既定は manage_options）。
	 *
	 * acf_get_setting() があることを、呼ぶ側で確かめておくこと。
	 *
	 * @return bool
	 */
	public static function can_manage() {
		$capability = acf_get_setting( 'capability' );
		return current_user_can( $capability ? $capability : 'manage_options' );
	}

	/**
	 * 項目の種類の表示名（ACF が名前を返さないときは種類そのもの）。
	 *
	 * @param string $type 項目の種類。
	 * @return string
	 */
	public static function type_label( $type ) {
		$label = function_exists( 'acf_get_field_type_label' ) ? (string) acf_get_field_type_label( $type ) : '';
		return '' !== $label ? $label : (string) $type;
	}

	/**
	 * 値を持たない区切りの項目（タブ・アコーディオン・メッセージ）か。
	 *
	 * @param string $type 項目の種類。
	 * @return bool
	 */
	public static function is_layout( $type ) {
		return in_array( $type, self::LAYOUT_TYPES, true );
	}

	/**
	 * 項目の設定から、入れ子の項目と値を除いたもの（保存されているままの設定として返す）。
	 *
	 * @param array    $field 項目の設定。
	 * @param string[] $extra ほかに除くキー。
	 * @return array
	 */
	public static function settings_only( array $field, array $extra = array() ) {
		return array_diff_key( $field, array_flip( array_merge( self::CHILD_KEYS, $extra ) ) );
	}
}
