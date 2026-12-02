<?php
/**
 * フィールドグループの作成・編集（部品 → カスタムフィールド → 作成・編集。ACF の画面を開かずに定義を編集する）。
 *
 *   GET    /wpem/v1/elements/fields/options          … 条件の値の候補・項目の種類
 *   POST   /wpem/v1/elements/fields                  … 作成
 *   GET    /wpem/v1/elements/fields/{key}            … 編集用の定義（保存されているままの設定を含む）
 *   POST   /wpem/v1/elements/fields/{key}            … 更新（グループ全体を 1 回で送る）
 *   DELETE /wpem/v1/elements/fields/{key}            … ゴミ箱へ（ACF のゴミ箱。restore で戻せる）
 *   POST   /wpem/v1/elements/fields/restore          … ゴミ箱から戻す（{ id }。ゴミ箱ではキーが変わるので、投稿の ID で指定する）
 *   POST   /wpem/v1/elements/fields/{key}/duplicate  … 複製
 *
 * 決まり:
 *   - 保存は ACF の PHP API（acf_update_field_group()・acf_update_field()・acf_delete_field() など）で行う。
 *     ACF の画面で保存したときと同じデータになる（投稿タイプ acf-field-group / acf-field）。キーも ACF と同じく uniqid() で作る
 *   - 扱うのは DB に保存されたグループだけ。コード・JSON だけのグループは読み取り専用（GET は返すが、保存・削除・複製はできない）
 *   - 権限は ACF の設定 capability（acf_get_setting( 'capability' )。既定は manage_options）
 *   - 編集できる項目の種類は、編集画面の「カスタムフィールド」タブが扱える種類（Rest_Fields::ACF_TYPES）と、見出し・説明の種類
 *     （タブ・アコーディオン・メッセージ）。それ以外の種類の項目（繰り返し・投稿オブジェクトなど）は、そのまま残す:
 *     設定は書き換えず、並び順が変わったときだけ並び順を保存する（子の項目にも触れない）。削除もできない
 *   - 編集できる項目も、当画面が扱わない設定（条件付きの表示・幅など）は、保存されているまま残す。変更のない項目は書き換えない
 *   - 検証はすべて保存の前に行う。1 つでも不正なら何も保存せず、グループ・項目ごとのエラーを返す
 *   - 値が保存されている項目の名前を変えるときは、確認（confirm_rename）を求める（値は古い名前のメタに残り、移らないため）
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * フィールドグループの作成・編集 API。
 */
class Rest_Field_Groups {

	const NS = 'wpem/v1';

	/** 編集できる条件（ロケーションルール）の種類。ほかの種類の条件は、保存されているものをそのまま残すことだけできる */
	const LOCATION_PARAMS = array( 'post_type', 'post_status', 'page_template', 'page_type', 'page_parent', 'post_taxonomy', 'current_user_role' );

	/** 編集できる条件の演算子 */
	const OPERATORS = array( '==', '!=' );

	/** 表示する位置 */
	const POSITIONS = array( 'normal', 'side', 'acf_after_title' );

	/** 1 つのグループの項目数の上限（グループ直下） */
	const FIELD_LIMIT = 200;

	/** 1 行の文字列・複数行の文字列の長さの上限 */
	const LINE_MAX = 500;
	const TEXT_MAX = 20000;

	/** 新しい項目の、日付・日時・時刻の形式の既定値（表示・返り値とも） */
	const DATE_FORMATS = array(
		'date_picker'      => 'Y-m-d',
		'date_time_picker' => 'Y-m-d H:i:s',
		'time_picker'      => 'H:i:s',
	);

	/** 条件の値の候補（1 回のリクエストの間だけ覚える） */
	private static $choices_cache = array();

	/**
	 * ルート登録。
	 */
	public static function register_routes() {
		$permission = array( __CLASS__, 'permission' );
		$key        = '(?P<key>[A-Za-z0-9_\-]+)';

		// {key} より先に登録する（先に登録したルートが優先される）
		register_rest_route( self::NS, '/elements/fields/options', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'options' ),
			'permission_callback' => $permission,
		) );
		register_rest_route( self::NS, '/elements/fields/restore', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'restore' ),
			'permission_callback' => $permission,
		) );
		register_rest_route( self::NS, '/elements/fields', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'create' ),
			'permission_callback' => $permission,
		) );
		register_rest_route( self::NS, '/elements/fields/' . $key, array(
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'get' ),
				'permission_callback' => $permission,
			),
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'update' ),
				'permission_callback' => $permission,
			),
			array(
				'methods'             => 'DELETE',
				'callback'            => array( __CLASS__, 'trash' ),
				'permission_callback' => $permission,
			),
		) );
		register_rest_route( self::NS, '/elements/fields/' . $key . '/duplicate', array(
			'methods'             => 'POST',
			'callback'            => array( __CLASS__, 'duplicate' ),
			'permission_callback' => $permission,
		) );
	}

	/**
	 * ACF が使えるか。
	 */
	private static function has_acf() {
		foreach ( array( 'acf_get_field_group', 'acf_get_fields', 'acf_get_raw_fields', 'acf_validate_field', 'acf_update_field_group', 'acf_update_field', 'acf_delete_field', 'acf_trash_field_group', 'acf_untrash_field_group', 'acf_duplicate_field_group', 'acf_get_setting', 'acf_disable_filters', 'acf_enable_filters', 'acf_get_field_type' ) as $fn ) {
			if ( ! function_exists( $fn ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * 権限: ACF の設定 capability（ACF 自身の画面と同じ）。
	 */
	public static function permission() {
		if ( ! self::has_acf() ) {
			return new \WP_Error( 'wpem_no_acf', __( 'Advanced Custom Fields (ACF) is not active.', 'wp-evo-manager' ), array( 'status' => 404 ) );
		}
		$capability = acf_get_setting( 'capability' );
		return current_user_can( $capability ? $capability : 'manage_options' );
	}

	/**
	 * この画面で編集できる項目の種類（ACF に登録されているものだけ）。
	 *
	 * @return string[]
	 */
	private static function types() {
		static $types = null;
		if ( null === $types ) {
			$types = array();
			foreach ( array_merge( Rest_Fields::ACF_TYPES, Rest_Fields::ACF_LAYOUT_TYPES ) as $type ) {
				if ( acf_get_field_type( $type ) ) {
					$types[] = $type;
				}
			}
		}
		return $types;
	}

	/**
	 * 種類が、値を持たない見出し・説明の種類か。
	 *
	 * @param string $type 項目の種類。
	 */
	private static function is_layout( $type ) {
		return in_array( $type, Rest_Fields::ACF_LAYOUT_TYPES, true );
	}

	/**
	 * 種類ごとの、この画面で編集する設定（ACF の設定名 => 値の形）。
	 *   line: 1 行の文字列 / text: 複数行の文字列 / int: 0 以上の整数か空 / number: 数値か空 / bool: 0・1
	 *   format: 日付・時刻の形式 / enum:a|b: どれか / choices: 選択肢（値 => ラベル） / default: 選択肢の中の既定値
	 *
	 * @param string $type 項目の種類。
	 * @return array
	 */
	private static function settings_spec( $type ) {
		switch ( $type ) {
			case 'text':
				return array( 'default_value' => 'line', 'placeholder' => 'line', 'maxlength' => 'int' );
			case 'textarea':
				return array( 'default_value' => 'text', 'placeholder' => 'line', 'maxlength' => 'int', 'rows' => 'int' );
			case 'number':
				return array( 'default_value' => 'number', 'placeholder' => 'line', 'min' => 'number', 'max' => 'number', 'step' => 'number' );
			case 'email':
			case 'url':
				return array( 'default_value' => 'line', 'placeholder' => 'line' );
			case 'select':
				return array( 'choices' => 'choices', 'multiple' => 'bool', 'default_value' => 'default' );
			case 'checkbox':
			case 'radio':
			case 'button_group':
				return array( 'choices' => 'choices', 'default_value' => 'default' );
			case 'true_false':
				return array( 'message' => 'line', 'default_value' => 'bool', 'ui' => 'bool' );
			case 'date_picker':
			case 'date_time_picker':
			case 'time_picker':
				return array( 'display_format' => 'format', 'return_format' => 'format' );
			case 'color_picker':
				return array( 'default_value' => 'line', 'enable_opacity' => 'bool' );
			case 'wysiwyg':
				return array( 'default_value' => 'text' );
			case 'image':
			case 'file':
				return array( 'return_format' => 'enum:array|url|id', 'library' => 'enum:all|uploadedTo', 'mime_types' => 'line' );
			case 'tab':
				return array( 'placement' => 'enum:top|left', 'endpoint' => 'bool' );
			case 'accordion':
				return array( 'open' => 'bool', 'multi_expand' => 'bool', 'endpoint' => 'bool' );
			case 'message':
				return array( 'message' => 'text' );
		}
		return array();
	}

	/**
	 * 既定値を複数持つ種類か（チェックボックス・複数選択のセレクト）。
	 *
	 * @param array $field ACF の項目（type・multiple）。
	 */
	private static function multiple_default( $field ) {
		return 'checkbox' === $field['type'] || ( 'select' === $field['type'] && ! empty( $field['multiple'] ) );
	}

	/**
	 * 選択肢（値 => ラベル）を、1 行に 1 つの「値 : ラベル」の文字列にする（値とラベルが同じなら値だけ）。
	 *
	 * @param mixed $choices ACF の choices。
	 */
	private static function encode_choices( $choices ) {
		$lines = array();
		foreach ( self::flat_choices( $choices ) as $value => $label ) {
			$lines[] = (string) $value === (string) $label ? (string) $value : $value . ' : ' . $label;
		}
		return implode( "\n", $lines );
	}

	/**
	 * 選択肢を、グループ（ACF のセレクトの optgroup。グループ名 => 選択肢）をほどいて、値 => ラベルにする。
	 *
	 * @param mixed $choices ACF の choices。
	 * @return array 値 => ラベル。
	 */
	private static function flat_choices( $choices ) {
		$out = array();
		foreach ( (array) $choices as $value => $label ) {
			if ( is_array( $label ) ) {
				foreach ( $label as $sub_value => $sub_label ) {
					if ( is_scalar( $sub_label ) ) {
						$out[ $sub_value ] = (string) $sub_label;
					}
				}
			} elseif ( is_scalar( $label ) ) {
				$out[ $value ] = (string) $label;
			}
		}
		return $out;
	}

	/**
	 * 選択肢にグループ（optgroup）があるか。当画面の「1 行に 1 つ」の形では書けないので、選択肢は変えずに残す。
	 *
	 * @param mixed $choices ACF の choices。
	 */
	private static function has_grouped_choices( $choices ) {
		foreach ( (array) $choices as $label ) {
			if ( is_array( $label ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * 項目の、この画面で編集する設定を、応答の形にそろえる（文字列・真偽値。選択肢と複数の既定値は 1 行に 1 つの文字列）。
	 *
	 * @param array $field ACF の項目（種類ごとの既定値を埋めたもの）。
	 * @return array 設定名 => 値。
	 */
	private static function export_settings( $field ) {
		$out = array();
		foreach ( self::settings_spec( (string) $field['type'] ) as $name => $kind ) {
			$value = isset( $field[ $name ] ) ? $field[ $name ] : '';
			if ( 'bool' === $kind ) {
				$out[ $name ] = ! empty( $value );
			} elseif ( 'choices' === $kind ) {
				$out[ $name ] = self::encode_choices( $value );
			} elseif ( 'default' === $kind ) {
				$out[ $name ] = is_array( $value ) ? implode( "\n", array_map( 'strval', array_filter( $value, 'is_scalar' ) ) ) : ( is_scalar( $value ) ? (string) $value : '' );
			} else {
				$out[ $name ] = is_scalar( $value ) ? (string) $value : '';
			}
		}
		return $out;
	}

	/**
	 * 項目に保存されている値の数（投稿のメタ）。ACF は値と一緒に「_名前 => 項目のキー」のメタを保存するので、それを数える。
	 *
	 * @param string $name 項目の名前。
	 * @param string $key  項目のキー。
	 */
	private static function value_count( $name, $key ) {
		global $wpdb;
		if ( '' === $name || '' === $key ) {
			return 0;
		}
		// 件数だけを引く（メタのキーと値での集計は WP_Query では全件を読むことになる）。保存のたびに変わるのでキャッシュしない
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value = %s", '_' . $name, $key ) );
	}

	/**
	 * 項目 1 つ（グループ直下）を応答の形にする。
	 *
	 * @param array $field ACF の項目。
	 * @param bool  $db    DB に保存されたグループの項目か（値の数を数える）。
	 */
	private static function describe_field( $field, $db ) {
		$field      = acf_validate_field( $field );
		$type       = (string) $field['type'];
		$key        = (string) $field['key'];
		$layout     = self::is_layout( $type );
		$name       = $layout ? '' : (string) $field['name'];
		$type_label = function_exists( 'acf_get_field_type_label' ) ? (string) acf_get_field_type_label( $type ) : '';
		$supported  = in_array( $type, self::types(), true );
		// 中の項目の数。コードの定義・種類が登録されていない項目は設定の中（sub_fields）に、DB のグループ・繰り返しなどは子の投稿として持つ
		$sub_count = 0;
		if ( ! empty( $field['sub_fields'] ) && is_array( $field['sub_fields'] ) ) {
			$sub_count = count( $field['sub_fields'] );
		} elseif ( $db && ! $supported && $field['ID'] ) {
			$sub_count = count( (array) acf_get_raw_fields( $field['ID'] ) );
		}
		return array(
			'key'          => $key,
			'id'           => (int) $field['ID'],
			'label'        => (string) $field['label'],
			'name'         => $name,
			'type'         => $type,
			'type_label'   => '' !== $type_label ? $type_label : $type,
			'supported'    => $supported,
			'layout'       => $layout,
			'instructions' => is_scalar( $field['instructions'] ) ? (string) $field['instructions'] : '',
			'required'     => ! empty( $field['required'] ),
			'settings'     => $supported ? (object) self::export_settings( $field ) : new \stdClass(),
			'value_count'  => $db && ! $layout ? self::value_count( $name, $key ) : 0,
			'sub_count'    => $sub_count,
			// 選択肢にグループがある（当画面では選択肢を変えられない。種類を変えない限り、保存されている選択肢を残す）
			'grouped_choices' => $supported && isset( $field['choices'] ) && self::has_grouped_choices( $field['choices'] ),
			// 保存されているままの設定（種類ごとの既定値を埋めたもの）。入れ子の項目は含めない
			'raw'          => array_diff_key( $field, array( 'sub_fields' => 1, 'layouts' => 1, 'value' => 1, '_valid' => 1, 'prefix' => 1, 'id' => 1, 'class' => 1, '_name' => 1 ) ),
		);
	}

	/**
	 * DB に保存されたフィールドグループの投稿（ゴミ箱のものは除く）。
	 *
	 * @param string $key グループのキー。
	 * @return \WP_Post|null
	 */
	private static function group_post( $key ) {
		$post = function_exists( 'acf_get_field_group_post' ) ? acf_get_field_group_post( $key ) : null;
		if ( ! $post instanceof \WP_Post || 'acf-field-group' !== $post->post_type || $post->post_name !== $key || 'trash' === $post->post_status ) {
			return null;
		}
		return $post;
	}

	/**
	 * ACF のフィルター（コード・JSON の定義を重ねる処理など）を止めて、DB に保存されているままのデータで処理する。
	 * ACF の画面も、保存のときに同じことをしている。
	 *
	 * @param callable $fn 処理。
	 * @return mixed 処理の戻り値。
	 */
	private static function raw( $fn ) {
		$previous = acf_disable_filters();
		try {
			return $fn();
		} finally {
			acf_enable_filters( $previous );
		}
	}

	/**
	 * グループ 1 つを、編集画面用の形にする。
	 *
	 * @param string $key グループのキー。
	 * @return array|null 無ければ null。
	 */
	private static function describe_group( $key ) {
		$post = self::group_post( $key );
		if ( $post ) {
			// DB のグループ: コード・JSON の同じキーの定義ではなく、DB に保存されているものを返す
			list( $group, $fields ) = self::raw( function () use ( $post ) {
				// 保存の直後でも、覚えている古い定義ではなく DB から読む
				acf_get_store( 'field-groups' )->remove( $post->post_name );
				return array( acf_get_field_group( $post->ID ), acf_get_raw_fields( $post->ID ) );
			} );
			$source = 'db';
		} else {
			$group  = acf_get_field_group( $key );
			$fields = $group ? acf_get_fields( $group ) : array();
			$source = $group && isset( $group['local'] ) && 'json' === $group['local'] ? 'json' : 'code';
		}
		if ( ! is_array( $group ) || (string) $group['key'] !== $key ) {
			return null;
		}
		$location = isset( $group['location'] ) && is_array( $group['location'] ) ? $group['location'] : array();
		$location = Rest_Fields_Overview::describe_location( $location );
		foreach ( $location as &$and ) {
			foreach ( $and as &$rule ) {
				// 当画面の入力欄で編集できる条件か（できない条件は、文にして出し、保存のときはそのまま残す）
				$rule['editable'] = self::rule_is_editable( $rule );
			}
			unset( $rule );
		}
		unset( $and );

		$out_fields = array();
		foreach ( (array) $fields as $field ) {
			if ( is_array( $field ) && isset( $field['key'], $field['type'] ) ) {
				$out_fields[] = self::describe_field( $field, 'db' === $source );
			}
		}
		$setting = function ( $name, $fallback ) use ( $group ) {
			return isset( $group[ $name ] ) && is_scalar( $group[ $name ] ) && '' !== (string) $group[ $name ] ? (string) $group[ $name ] : $fallback;
		};
		return array(
			'key'                   => $key,
			'id'                    => $post ? $post->ID : 0,
			'title'                 => (string) $group['title'],
			'description'           => $setting( 'description', '' ),
			'active'                => ! isset( $group['active'] ) || (bool) $group['active'],
			'source'                => $source,
			'editable'              => 'db' === $source,
			// 読み込んだあとに別の場所（ACF の画面・別のタブ）で保存されていないかを、保存のときに確かめる
			'modified'              => $post ? $post->post_modified_gmt : '',
			'location'              => $location,
			'position'              => $setting( 'position', 'normal' ),
			'menu_order'            => isset( $group['menu_order'] ) ? (int) $group['menu_order'] : 0,
			'label_placement'       => $setting( 'label_placement', 'top' ),
			'instruction_placement' => $setting( 'instruction_placement', 'label' ),
			'fields'                => $out_fields,
			// 当画面で編集できない種類の項目を編集するための、ACF の画面
			'acf_url'               => $post ? admin_url( 'post.php?post=' . $post->ID . '&action=edit' ) : '',
		);
	}

	/**
	 * 条件が、当画面の入力欄で編集できるか（種類・演算子が対応していて、値が候補にある）。
	 *
	 * @param array $rule param・operator・value。
	 */
	private static function rule_is_editable( $rule ) {
		if ( ! in_array( $rule['param'], self::LOCATION_PARAMS, true ) || ! in_array( $rule['operator'], self::OPERATORS, true ) ) {
			return false;
		}
		$choices = self::location_choices( $rule['param'] );
		return isset( $choices['values'][ (string) $rule['value'] ] );
	}

	/**
	 * 条件の種類の名前（ACF の画面と同じ）。
	 *
	 * @return array param => ラベル。
	 */
	private static function location_labels() {
		$out = array();
		try {
			foreach ( (array) acf_get_location_rule_types() as $types ) {
				foreach ( (array) $types as $param => $label ) {
					$out[ (string) $param ] = (string) $label;
				}
			}
		} catch ( \Throwable $e ) {
			return $out;
		}
		return $out;
	}

	/**
	 * 条件の値の候補（ACF の画面と同じ候補を ACF から引く）。
	 *
	 * @param string $param 条件の種類。
	 * @return array list（{ value, label, group } の配列）と values（値 => true）。
	 */
	private static function location_choices( $param ) {
		if ( isset( self::$choices_cache[ $param ] ) ) {
			return self::$choices_cache[ $param ];
		}
		$list = array();
		try {
			$values = function_exists( 'acf_get_location_rule_values' ) ? acf_get_location_rule_values( array( 'param' => $param, 'operator' => '==', 'value' => '', 'id' => 'rule_0', 'group' => 'group_0' ) ) : array();
			self::flatten_choices( $values, '', $list );
		} catch ( \Throwable $e ) {
			$list = array();
		}
		$values = array();
		foreach ( $list as $choice ) {
			$values[ $choice['value'] ] = true;
		}
		self::$choices_cache[ $param ] = array( 'list' => $list, 'values' => $values );
		return self::$choices_cache[ $param ];
	}

	/**
	 * 選択肢（グループ分けされていることがある）を平らにする。
	 *
	 * @param mixed  $choices 値 => ラベル、またはグループ名 => 選択肢。
	 * @param string $group   グループ名。
	 * @param array  $out     追記先。
	 */
	private static function flatten_choices( $choices, $group, &$out ) {
		if ( ! is_array( $choices ) ) {
			return;
		}
		foreach ( $choices as $value => $label ) {
			if ( is_array( $label ) ) {
				self::flatten_choices( $label, (string) $value, $out );
			} elseif ( is_scalar( $label ) ) {
				$out[] = array( 'value' => (string) $value, 'label' => wp_strip_all_tags( (string) $label ), 'group' => $group );
			}
		}
	}

	/**
	 * 条件の値の候補・項目の種類。
	 */
	public static function options() {
		$labels = self::location_labels();
		$params = array();
		foreach ( self::LOCATION_PARAMS as $param ) {
			$choices = self::location_choices( $param );
			if ( isset( $labels[ $param ] ) && $choices['list'] ) {
				$params[] = array( 'param' => $param, 'label' => $labels[ $param ], 'choices' => $choices['list'] );
			}
		}
		$types = array();
		foreach ( self::types() as $type ) {
			$label   = function_exists( 'acf_get_field_type_label' ) ? (string) acf_get_field_type_label( $type ) : '';
			$types[] = array( 'type' => $type, 'label' => '' !== $label ? $label : $type, 'layout' => self::is_layout( $type ) );
		}
		return rest_ensure_response( array(
			'location'     => array( 'params' => $params, 'operators' => self::OPERATORS ),
			'types'        => $types,
			'date_formats' => self::DATE_FORMATS,
		) );
	}

	/**
	 * 編集用の定義。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function get( $req ) {
		$group = self::describe_group( (string) $req['key'] );
		if ( ! $group ) {
			return self::not_found();
		}
		return rest_ensure_response( $group );
	}

	/**
	 * 見つからないときのエラー。
	 */
	private static function not_found() {
		return new \WP_Error( 'wpem_not_found', __( 'Field group not found.', 'wp-evo-manager' ), array( 'status' => 404 ) );
	}

	/**
	 * 編集できる（DB に保存された）グループの投稿。コード・JSON だけのグループや、無いグループはエラー。
	 *
	 * @param string $key グループのキー。
	 * @return \WP_Post|\WP_Error
	 */
	private static function editable_post( $key ) {
		$post = self::group_post( $key );
		if ( $post ) {
			return $post;
		}
		if ( acf_get_field_group( $key ) ) {
			return new \WP_Error( 'wpem_read_only', __( 'This field group is defined in code or a JSON file, so it cannot be changed here.', 'wp-evo-manager' ), array( 'status' => 400 ) );
		}
		return self::not_found();
	}

	/**
	 * 入力の文字列を整える（不正な UTF-8 と制御文字を除く。1 行の文字列は改行を空白にして前後の空白を除く）。
	 * HTML の扱いは ACF に任せる（ACF は、unfiltered_html を持たないユーザーの設定を保存の直前に無害化する）。
	 *
	 * @param mixed $value 値。
	 * @param bool  $multi 複数行か。
	 * @return string|null 文字列でなければ null。
	 */
	private static function text( $value, $multi = false ) {
		if ( null === $value ) {
			return '';
		}
		if ( ! is_scalar( $value ) ) {
			return null;
		}
		$value = wp_check_invalid_utf8( is_bool( $value ) ? '' : (string) $value );
		$value = str_replace( "\r\n", "\n", $value );
		if ( $multi ) {
			return preg_replace( '/[\x00-\x08\x0B\x0C\x0E-\x1F]/', '', $value );
		}
		return trim( preg_replace( '/[\x00-\x1F]+/', ' ', $value ) );
	}

	/**
	 * 選択肢の入力（1 行に 1 つの「値 : ラベル」）を、値 => ラベルにする。
	 *
	 * @param string $text 入力。
	 * @return array|string 値 => ラベル。不正ならエラーの文。
	 */
	private static function parse_choices( $text ) {
		$out = array();
		foreach ( explode( "\n", $text ) as $line ) {
			if ( '' === trim( $line ) ) {
				continue;
			}
			// ACF と同じ区切り（「 : 」。前後に空白）。区切りが無ければ、値とラベルは同じ
			$parts = explode( ' : ', $line, 2 );
			$value = trim( $parts[0] );
			$label = isset( $parts[1] ) ? trim( $parts[1] ) : $value;
			if ( '' === $value ) {
				return __( 'A choice needs a value before “ : ”.', 'wp-evo-manager' );
			}
			if ( array_key_exists( $value, $out ) ) {
				/* translators: %s: value of a choice */
				return sprintf( __( 'The choice value “%s” is used more than once.', 'wp-evo-manager' ), $value );
			}
			$out[ $value ] = '' !== $label ? $label : $value;
		}
		if ( ! $out ) {
			return __( 'Enter at least one choice.', 'wp-evo-manager' );
		}
		return $out;
	}

	/**
	 * 項目の設定（種類ごと）を検証し、ACF に渡す値にする。
	 *
	 * @param string $type   項目の種類。
	 * @param array  $input  入力（設定名 => 値）。無い設定は変更しない。
	 * @param array  $errors エラーの追記先（設定名 => 文）。
	 * @return array ACF の設定名 => 値。
	 */
	private static function sanitize_settings( $type, $input, &$errors ) {
		$out     = array();
		$spec    = self::settings_spec( $type );
		$choices = null;
		foreach ( $spec as $name => $kind ) {
			if ( ! array_key_exists( $name, $input ) ) {
				continue;
			}
			$value = $input[ $name ];
			if ( 'bool' === $kind ) {
				$out[ $name ] = ! empty( $value ) && 'false' !== $value && '0' !== $value ? 1 : 0;
				continue;
			}
			$string = self::text( $value, in_array( $kind, array( 'text', 'choices', 'default' ), true ) );
			if ( null === $string || strlen( $string ) > ( 'line' === $kind || 'format' === $kind ? self::LINE_MAX : self::TEXT_MAX ) ) {
				$errors[ $name ] = __( 'This value is not valid.', 'wp-evo-manager' );
				continue;
			}
			if ( 0 === strpos( $kind, 'enum:' ) ) {
				if ( in_array( $string, explode( '|', substr( $kind, 5 ) ), true ) ) {
					$out[ $name ] = $string;
				} else {
					$errors[ $name ] = __( 'This value is not valid.', 'wp-evo-manager' );
				}
				continue;
			}
			switch ( $kind ) {
				case 'int':
					if ( '' === $string ) {
						$out[ $name ] = '';
					} elseif ( preg_match( '/^\d{1,9}$/', $string ) ) {
						$out[ $name ] = (int) $string;
					} else {
						$errors[ $name ] = __( 'Enter a whole number of 0 or more.', 'wp-evo-manager' );
					}
					break;
				case 'number':
					if ( '' === $string ) {
						$out[ $name ] = '';
					} elseif ( is_numeric( $string ) ) {
						$out[ $name ] = $string + 0;
					} else {
						$errors[ $name ] = __( 'Enter a number.', 'wp-evo-manager' );
					}
					break;
				case 'format':
					if ( '' === $string ) {
						$errors[ $name ] = __( 'Enter a format.', 'wp-evo-manager' );
					} else {
						$out[ $name ] = $string;
					}
					break;
				case 'choices':
					$parsed = self::parse_choices( $string );
					if ( is_array( $parsed ) ) {
						$out[ $name ] = $parsed;
						$choices      = $parsed;
					} else {
						$errors[ $name ] = $parsed;
					}
					break;
				case 'default':
					// 選択肢と照らすので、あとでまとめて確かめる
					$out[ $name ] = $string;
					break;
				default:
					$out[ $name ] = $string;
			}
		}
		if ( 'number' === $type && isset( $out['min'], $out['max'] ) && '' !== $out['min'] && '' !== $out['max'] && $out['min'] > $out['max'] ) {
			$errors['max'] = __( 'The maximum must not be less than the minimum.', 'wp-evo-manager' );
		}
		if ( 'number' === $type && isset( $out['step'] ) && '' !== $out['step'] && $out['step'] <= 0 ) {
			$errors['step'] = __( 'Enter a number greater than 0.', 'wp-evo-manager' );
		}
		return $out;
	}

	/**
	 * 選択肢の既定値を、選択肢と照らして ACF に渡す形にする（複数を持つ種類は配列、ほかは文字列）。
	 *
	 * @param array $field  既定値以外を重ねたあとの項目（type・multiple・choices・default_value）。
	 * @param array $errors エラーの追記先。
	 * @return mixed 既定値。
	 */
	private static function sanitize_default_choice( $field, &$errors ) {
		$choices = isset( $field['choices'] ) && is_array( $field['choices'] ) ? self::flat_choices( $field['choices'] ) : array();
		$value   = isset( $field['default_value'] ) ? $field['default_value'] : '';
		$values  = is_array( $value ) ? $value : explode( "\n", (string) $value );
		$values  = array_values( array_unique( array_filter( array_map( 'trim', array_map( 'strval', array_filter( $values, 'is_scalar' ) ) ), 'strlen' ) ) );
		foreach ( $values as $one ) {
			if ( ! array_key_exists( $one, $choices ) ) {
				/* translators: %s: value */
				$errors['default_value'] = sprintf( __( 'The default “%s” is not one of the choices.', 'wp-evo-manager' ), $one );
				return $value;
			}
		}
		if ( self::multiple_default( $field ) ) {
			return $values;
		}
		if ( count( $values ) > 1 ) {
			$errors['default_value'] = __( 'Only one default can be set.', 'wp-evo-manager' );
			return $value;
		}
		return $values ? $values[0] : '';
	}

	/**
	 * グループの設定を検証する。
	 *
	 * @param array      $input  入力。
	 * @param array|null $stored 保存されているグループ（新規は null）。当画面で編集できない条件を残してよいかの判定に使う。
	 * @param array      $errors エラーの追記先（title・location など）。
	 * @return array ACF のグループに重ねる設定。
	 */
	private static function sanitize_group( $input, $stored, &$errors ) {
		$out   = array();
		$title = self::text( isset( $input['title'] ) ? $input['title'] : '' );
		if ( null === $title || '' === $title ) {
			$errors['title'] = __( 'Enter a title.', 'wp-evo-manager' );
		} elseif ( mb_strlen( $title ) > 200 ) {
			$errors['title'] = __( 'The title is too long.', 'wp-evo-manager' );
		} else {
			$out['title'] = $title;
		}
		$out['active'] = ! isset( $input['active'] ) || ( ! empty( $input['active'] ) && 'false' !== $input['active'] );
		if ( array_key_exists( 'description', $input ) ) {
			$description = self::text( $input['description'] );
			if ( null === $description || strlen( $description ) > self::LINE_MAX ) {
				$errors['description'] = __( 'This value is not valid.', 'wp-evo-manager' );
			} else {
				$out['description'] = $description;
			}
		}
		foreach ( array( 'position' => self::POSITIONS, 'label_placement' => array( 'top', 'left' ), 'instruction_placement' => array( 'label', 'field' ) ) as $name => $allowed ) {
			if ( ! array_key_exists( $name, $input ) ) {
				continue;
			}
			if ( is_string( $input[ $name ] ) && in_array( $input[ $name ], $allowed, true ) ) {
				$out[ $name ] = $input[ $name ];
			} else {
				$errors[ $name ] = __( 'This value is not valid.', 'wp-evo-manager' );
			}
		}
		if ( array_key_exists( 'menu_order', $input ) ) {
			if ( is_numeric( $input['menu_order'] ) && (int) $input['menu_order'] >= 0 && (int) $input['menu_order'] < 100000 && (string) (int) $input['menu_order'] === (string) $input['menu_order'] ) {
				$out['menu_order'] = (int) $input['menu_order'];
			} else {
				$errors['menu_order'] = __( 'Enter a whole number of 0 or more.', 'wp-evo-manager' );
			}
		}

		// 表示する条件。当画面で編集できる条件（種類・演算子・候補にある値）か、保存されている条件とまったく同じものだけを受け付ける
		$kept = array();
		foreach ( $stored && isset( $stored['location'] ) && is_array( $stored['location'] ) ? $stored['location'] : array() as $and ) {
			foreach ( (array) $and as $rule ) {
				if ( is_array( $rule ) && isset( $rule['param'], $rule['operator'], $rule['value'] ) && is_scalar( $rule['value'] ) ) {
					$kept[ $rule['param'] . "\n" . $rule['operator'] . "\n" . $rule['value'] ] = true;
				}
			}
		}
		$location = array();
		$rules    = 0;
		foreach ( isset( $input['location'] ) && is_array( $input['location'] ) ? $input['location'] : array() as $and ) {
			$set = array();
			foreach ( is_array( $and ) ? $and : array() as $rule ) {
				$param    = is_array( $rule ) && isset( $rule['param'] ) && is_string( $rule['param'] ) ? $rule['param'] : '';
				$operator = is_array( $rule ) && isset( $rule['operator'] ) && is_string( $rule['operator'] ) ? $rule['operator'] : '';
				$value    = is_array( $rule ) && isset( $rule['value'] ) && is_scalar( $rule['value'] ) ? (string) $rule['value'] : '';
				$same     = isset( $kept[ $param . "\n" . $operator . "\n" . $value ] );
				if ( ! $same ) {
					if ( ! in_array( $param, self::LOCATION_PARAMS, true ) ) {
						/* translators: %s: name of a condition (location rule parameter) */
						$errors['location'] = sprintf( __( 'The condition “%s” cannot be set here.', 'wp-evo-manager' ), $param );
						break 2;
					}
					if ( ! in_array( $operator, self::OPERATORS, true ) ) {
						$errors['location'] = __( 'A condition uses a comparison that cannot be set here.', 'wp-evo-manager' );
						break 2;
					}
					$choices = self::location_choices( $param );
					if ( ! isset( $choices['values'][ $value ] ) ) {
						$errors['location'] = __( 'Choose a value for every condition.', 'wp-evo-manager' );
						break 2;
					}
				}
				$set[] = array( 'param' => $param, 'operator' => $operator, 'value' => $value );
				++$rules;
			}
			if ( $set ) {
				$location[] = $set;
			}
		}
		if ( ! isset( $errors['location'] ) ) {
			if ( ! $location ) {
				$errors['location'] = __( 'Add at least one condition, so that the group is shown somewhere.', 'wp-evo-manager' );
			} elseif ( $rules > 100 ) {
				$errors['location'] = __( 'There are too many conditions.', 'wp-evo-manager' );
			} else {
				$out['location'] = $location;
			}
		}
		return $out;
	}

	/**
	 * 項目の一覧を検証し、保存の計画を作る。
	 *
	 * @param array $input   入力（fields・delete・confirm_rename）。
	 * @param array $stored  保存されている項目（グループ直下。キー => DB のままの項目）。新規は空。
	 * @param array $errors  項目ごとのエラーの追記先（項目のキーまたは ref => 設定名 => 文）。
	 * @param array $general 項目に結び付かないエラーの追記先（文の配列）。
	 * @return array plan（保存する順の配列）・delete（削除する項目のキー）・renames（確認が要る名前の変更）。
	 */
	private static function plan_fields( $input, $stored, &$errors, &$general ) {
		$types   = self::types();
		$entries = isset( $input['fields'] ) && is_array( $input['fields'] ) ? array_values( $input['fields'] ) : array();
		$delete  = array();
		foreach ( isset( $input['delete'] ) && is_array( $input['delete'] ) ? $input['delete'] : array() as $key ) {
			if ( ! is_string( $key ) || ! isset( $stored[ $key ] ) ) {
				continue; // すでに無い項目は、消えているので何もしない
			}
			if ( ! in_array( (string) $stored[ $key ]['type'], $types, true ) ) {
				/* translators: %s: field label */
				$general[] = sprintf( __( 'The field “%s” is of a type that cannot be edited here, so it cannot be deleted here. Delete it on ACF’s screen.', 'wp-evo-manager' ), (string) $stored[ $key ]['label'] );
				continue;
			}
			$delete[ $key ] = true;
		}
		if ( count( $entries ) > self::FIELD_LIMIT ) {
			$general[] = __( 'There are too many fields.', 'wp-evo-manager' );
			return array( 'plan' => array(), 'delete' => array(), 'renames' => array() );
		}

		$confirmed = isset( $input['confirm_rename'] ) && is_array( $input['confirm_rename'] ) ? array_filter( $input['confirm_rename'], 'is_string' ) : array();
		$plan      = array();
		$seen      = array();
		$names     = array(); // 名前 => 最初に使った項目の参照
		// 当画面で編集できない種類の項目は、そのまま残るので、送られてきた順によらず先に名前を押さえる
		// （編集できる項目を前へ動かしても、同じ名前を使えないように）
		foreach ( $stored as $key => $old ) {
			if ( ! isset( $delete[ $key ] ) && ! in_array( (string) $old['type'], $types, true ) && ! self::is_layout( (string) $old['type'] ) && '' !== (string) $old['name'] && ! isset( $names[ (string) $old['name'] ] ) ) {
				$names[ (string) $old['name'] ] = $key;
			}
		}
		$renames   = array();
		foreach ( $entries as $i => $entry ) {
			$entry = is_array( $entry ) ? $entry : array();
			$key   = isset( $entry['key'] ) && is_string( $entry['key'] ) ? $entry['key'] : '';
			$ref   = '' !== $key ? $key : ( isset( $entry['ref'] ) && is_scalar( $entry['ref'] ) && preg_match( '/^[A-Za-z0-9_\-]{1,40}$/', (string) $entry['ref'] ) ? (string) $entry['ref'] : 'new-' . $i );
			$old   = null;
			$err   = array();
			if ( '' !== $key ) {
				if ( ! isset( $stored[ $key ] ) ) {
					$general[] = __( 'A field no longer exists. It may have been deleted on another screen. Reload and try again.', 'wp-evo-manager' );
					continue;
				}
				if ( isset( $seen[ $key ] ) || isset( $delete[ $key ] ) ) {
					continue;
				}
				$seen[ $key ] = true;
				$old          = $stored[ $key ];
			}
			// 複製した項目（新しい項目）: 元の項目の、当画面が扱わない設定（条件付きの表示・幅・前後に付ける文字など）を引き継ぐ
			$source = null;
			if ( ! $old && isset( $entry['copy_of'] ) && is_string( $entry['copy_of'] ) && isset( $stored[ $entry['copy_of'] ] ) && in_array( (string) $stored[ $entry['copy_of'] ]['type'], $types, true ) ) {
				$source = array_diff_key( $stored[ $entry['copy_of'] ], array_flip( array( 'ID', 'key', 'parent', 'menu_order', 'label', 'name', '_name', '_valid', 'id', 'class', 'prefix', 'value' ) ) );
			}
			// 当画面で編集できない種類の項目は、設定を見ない（並び順だけを保存する）
			if ( $old && ! in_array( (string) $old['type'], $types, true ) ) {
				$plan[] = array( 'ref' => $ref, 'old' => $old, 'keep' => true ); // 名前は先に押さえてある
				continue;
			}

			$type = isset( $entry['type'] ) && is_string( $entry['type'] ) ? $entry['type'] : '';
			if ( ! in_array( $type, $types, true ) ) {
				$err['type'] = __( 'This field type cannot be used here.', 'wp-evo-manager' );
				$type        = '';
			}
			$layout   = self::is_layout( $type );
			$input_settings = isset( $entry['settings'] ) && is_array( $entry['settings'] ) ? $entry['settings'] : array();
			// グループのある選択肢は、当画面の形では書けないので、送られてきた選択肢を使わずに保存されているものを残す
			$base = $old ? $old : $source;
			if ( $base && (string) $base['type'] === $type && isset( $base['choices'] ) && self::has_grouped_choices( $base['choices'] ) ) {
				unset( $input_settings['choices'] );
			}
			$settings = self::sanitize_settings( $type, $input_settings, $err );

			$label = self::text( isset( $entry['label'] ) ? $entry['label'] : '' );
			// 区切りを閉じるだけの項目（終点のタブ・アコーディオン）と説明だけの項目は、ラベルが無くてもよい
			$label_optional = 'message' === $type || ( in_array( $type, array( 'tab', 'accordion' ), true ) && ( array_key_exists( 'endpoint', $settings ) ? $settings['endpoint'] : ( $old && ! empty( $old['endpoint'] ) ) ) );
			if ( null === $label || mb_strlen( $label ) > 200 ) {
				$err['label'] = __( 'This value is not valid.', 'wp-evo-manager' );
			} elseif ( '' === $label && ! $label_optional ) {
				$err['label'] = __( 'Enter a label.', 'wp-evo-manager' );
			}

			$name = $layout ? '' : self::text( isset( $entry['name'] ) ? $entry['name'] : '' );
			if ( ! $layout ) {
				if ( null === $name || '' === $name ) {
					$err['name'] = __( 'Enter a name.', 'wp-evo-manager' );
				} elseif ( ! preg_match( '/^[a-z0-9_]+$/', $name ) ) {
					$err['name'] = __( 'Use only lowercase letters, digits, and underscores.', 'wp-evo-manager' );
				} elseif ( strlen( $name ) > 120 ) {
					$err['name'] = __( 'The name is too long.', 'wp-evo-manager' );
				} elseif ( 0 === strpos( $name, 'field_' ) ) {
					$err['name'] = __( 'The name cannot start with “field_”.', 'wp-evo-manager' );
				}
			}

			$instructions = self::text( isset( $entry['instructions'] ) ? $entry['instructions'] : '', true );
			if ( null === $instructions || strlen( $instructions ) > self::TEXT_MAX ) {
				$err['instructions'] = __( 'This value is not valid.', 'wp-evo-manager' );
			}

			$managed = array(
				'label'        => (string) $label,
				'name'         => (string) $name,
				'type'         => $type,
				'instructions' => (string) $instructions,
				'required'     => ! $layout && ! empty( $entry['required'] ) && 'false' !== $entry['required'] ? 1 : 0,
			) + $settings;

			// 種類が同じなら保存されている設定に重ね、種類を変えたら、種類によらない設定（条件付きの表示・幅）だけを引き継ぐ
			// 複製した項目は、元の項目の設定（キー・親・名前などを除く）を同じように引き継ぐ
			if ( $base && (string) $base['type'] === $type ) {
				$field = array_merge( $base, $managed );
			} else {
				$field = $managed;
				if ( $base ) {
					$field += array_intersect_key( $base, array( 'ID' => 1, 'key' => 1, 'parent' => 1, 'conditional_logic' => 1, 'wrapper' => 1 ) );
				} elseif ( isset( self::DATE_FORMATS[ $type ] ) ) {
					$field += array( 'display_format' => self::DATE_FORMATS[ $type ], 'return_format' => self::DATE_FORMATS[ $type ] );
				}
			}
			$spec = self::settings_spec( $type );
			if ( isset( $spec['default_value'] ) && 'default' === $spec['default_value'] && ! isset( $err['choices'] ) ) {
				if ( ! isset( $field['choices'] ) || ! is_array( $field['choices'] ) || ! $field['choices'] ) {
					$err['choices'] = __( 'Enter at least one choice.', 'wp-evo-manager' );
				} else {
					$field['default_value'] = self::sanitize_default_choice( $field, $err );
				}
			}

			if ( '' !== (string) $name && ! isset( $err['name'] ) ) {
				if ( isset( $names[ $name ] ) ) {
					$err['name'] = __( 'This name is already used by another field in this group.', 'wp-evo-manager' );
				} else {
					$names[ $name ] = $ref;
				}
			}
			if ( $err ) {
				$errors[ $ref ] = $err;
			}

			// 値が保存されている項目の名前の変更は、確認を求める（値は古い名前のメタに残る）
			$old_name = $old && ! self::is_layout( (string) $old['type'] ) ? (string) $old['name'] : '';
			if ( $old && '' !== $old_name && ! $layout && ! isset( $err['name'] ) && $old_name !== $name && ! in_array( $key, $confirmed, true ) ) {
				$count = self::value_count( $old_name, $key );
				if ( $count > 0 ) {
					$renames[] = array( 'key' => $key, 'label' => (string) $label, 'old' => $old_name, 'new' => $name, 'count' => $count );
				}
			}
			$plan[] = array( 'ref' => $ref, 'old' => $old, 'keep' => false, 'field' => $field );
		}

		// 送られてこなかった項目（別の画面で足された項目など）は消さずに、後ろに残す
		foreach ( $stored as $key => $old ) {
			if ( isset( $seen[ $key ] ) || isset( $delete[ $key ] ) ) {
				continue;
			}
			$name = self::is_layout( (string) $old['type'] ) ? '' : (string) $old['name'];
			if ( '' !== $name && isset( $names[ $name ] ) && $names[ $name ] !== $key ) {
				$errors[ $names[ $name ] ]['name'] = __( 'This name is already used by another field in this group.', 'wp-evo-manager' );
			}
			$plan[] = array( 'ref' => $key, 'old' => $old, 'keep' => true );
		}
		return array( 'plan' => $plan, 'delete' => array_keys( $delete ), 'renames' => $renames );
	}

	/**
	 * 項目が、保存されているものから変わったか（当画面が扱う設定だけを比べる）。
	 *
	 * @param array $old   保存されている項目。
	 * @param array $field 保存しようとしている項目。
	 */
	private static function field_changed( $old, $field ) {
		$pick = function ( $f ) {
			$f = acf_validate_field( array_diff_key( $f, array( '_valid' => 1 ) ) );
			return array(
				(string) $f['label'],
				self::is_layout( (string) $f['type'] ) ? '' : (string) $f['name'],
				(string) $f['type'],
				is_scalar( $f['instructions'] ) ? (string) $f['instructions'] : '',
				! empty( $f['required'] ),
				self::export_settings( $f ),
			);
		};
		return $pick( $old ) !== $pick( $field );
	}

	/**
	 * まだ使われていないキーを作る（ACF と同じ uniqid()）。
	 *
	 * @param string $prefix group_ または field_。
	 * @param array  $taken  このリクエストで作ったキー（キー => true）。
	 */
	private static function new_key( $prefix, &$taken ) {
		// 同じリクエストの中で重ならないことだけを確かめる（ACF も、複製のときに usleep( 1 ) を挟んで uniqid() を呼ぶ）
		do {
			usleep( 1 );
			$key = uniqid( $prefix );
		} while ( isset( $taken[ $key ] ) );
		$taken[ $key ] = true;
		return $key;
	}

	/**
	 * 作成。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function create( $req ) {
		return self::save( null, self::params( $req ) );
	}

	/**
	 * 更新。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function update( $req ) {
		$post = self::editable_post( (string) $req['key'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		return self::save( $post, self::params( $req ) );
	}

	/**
	 * 入力（JSON の本文）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	private static function params( $req ) {
		$params = $req->get_json_params();
		return is_array( $params ) ? $params : array();
	}

	/**
	 * 作成・更新の本体。
	 *
	 * @param \WP_Post|null $post  更新するグループの投稿（新規は null）。
	 * @param array         $input 入力。
	 */
	private static function save( $post, $input ) {
		return self::raw( function () use ( $post, $input ) {
			$stored_group  = null;
			$stored_fields = array();
			if ( $post ) {
				// 読み込んだあとに別の場所で保存されていたら、上書きしない
				if ( isset( $input['modified'] ) && is_string( $input['modified'] ) && '' !== $input['modified'] && $input['modified'] !== $post->post_modified_gmt ) {
					return new \WP_Error( 'wpem_conflict', __( 'This field group was changed on another screen after you opened it. Reload it and make your changes again.', 'wp-evo-manager' ), array( 'status' => 409 ) );
				}
				acf_get_store( 'field-groups' )->remove( $post->post_name );
				$stored_group = acf_get_field_group( $post->ID );
				if ( ! is_array( $stored_group ) ) {
					return self::not_found();
				}
				foreach ( (array) acf_get_raw_fields( $post->ID ) as $field ) {
					if ( is_array( $field ) && ! empty( $field['key'] ) && ! empty( $field['ID'] ) && isset( $field['type'] ) ) {
						$stored_fields[ (string) $field['key'] ] = $field + array( 'label' => '', 'name' => '' );
					}
				}
			}

			$errors       = array();
			$field_errors = array();
			$general      = array();
			$group        = self::sanitize_group( $input, $stored_group, $errors );
			$planned      = self::plan_fields( $input, $stored_fields, $field_errors, $general );
			if ( $errors || $field_errors || $general ) {
				$first = $general ? $general[0] : __( 'Some values are not valid. Check the marked fields.', 'wp-evo-manager' );
				return new \WP_Error( 'wpem_invalid_field_group', $first, array(
					'status' => 400,
					'errors' => array(
						'group'   => (object) $errors,
						'fields'  => (object) $field_errors,
						'general' => $general,
					),
				) );
			}
			if ( $planned['renames'] ) {
				return new \WP_Error( 'wpem_confirm_rename', __( 'Renaming a field that already has saved values needs confirmation.', 'wp-evo-manager' ), array( 'status' => 409, 'fields' => $planned['renames'] ) );
			}

			// ここから保存（検証はすべて済んでいる）
			$taken = array();
			if ( $post ) {
				$id  = $post->ID;
				$key = $post->post_name;
			} else {
				$key = self::new_key( 'group_', $taken );
				// 項目の親にするグループの ID が先に要るので、仮の投稿を作る（ACF がグループを複製するときと同じ手順）
				$id = wp_insert_post( array( 'post_title' => $key, 'post_type' => 'acf-field-group' ), true );
				if ( is_wp_error( $id ) || ! $id ) {
					return new \WP_Error( 'wpem_save_failed', __( 'Could not save the field group.', 'wp-evo-manager' ), array( 'status' => 500 ) );
				}
			}

			foreach ( $planned['delete'] as $field_key ) {
				acf_delete_field( $stored_fields[ $field_key ]['ID'] );
			}
			foreach ( $planned['plan'] as $order => $item ) {
				$old = $item['old'];
				if ( $item['keep'] || ( $old && ! self::field_changed( $old, $item['field'] ) ) ) {
					// 設定は書き換えない。並び順が変わったときだけ、並び順を保存する
					if ( (int) $old['menu_order'] !== $order ) {
						acf_update_field( wp_slash( array_merge( $old, array( 'menu_order' => $order ) ) ), array( 'menu_order' ) );
					}
					continue;
				}
				$field               = $item['field'];
				$field['menu_order'] = $order;
				$field['parent']     = $id;
				if ( ! $old ) {
					$field['ID']  = 0;
					$field['key'] = self::new_key( 'field_', $taken );
				}
				// ACF は、送信されたデータとして受け取って wp_unslash() するので、スラッシュを付けて渡す
				acf_update_field( wp_slash( $field ) );
			}

			$save = array_merge( $stored_group ? $stored_group : array(), $group, array( 'ID' => $id, 'key' => $key ) );
			unset( $save['fields'], $save['_valid'], $save['local'] );
			acf_update_field_group( wp_slash( $save ) );
			clean_post_cache( $id );

			$out = self::describe_group( $key );
			if ( ! $out ) {
				return new \WP_Error( 'wpem_save_failed', __( 'Could not save the field group.', 'wp-evo-manager' ), array( 'status' => 500 ) );
			}
			$out['created'] = ! $post;
			return rest_ensure_response( $out );
		} );
	}

	/**
	 * ゴミ箱へ（ACF のゴミ箱。項目も一緒に移る）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function trash( $req ) {
		$post = self::editable_post( (string) $req['key'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		// ACF のゴミ箱・複製の処理は、ACF のフィルターを止めたままにするので、終わったら戻す
		$done = self::raw( function () use ( $post ) {
			return acf_trash_field_group( $post->ID );
		} );
		if ( ! $done ) {
			return new \WP_Error( 'wpem_save_failed', __( 'Could not move the field group to the trash.', 'wp-evo-manager' ), array( 'status' => 500 ) );
		}
		return rest_ensure_response( array( 'trashed' => true, 'id' => $post->ID, 'key' => $post->post_name, 'title' => $post->post_title ) );
	}

	/**
	 * ゴミ箱から戻す。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function restore( $req ) {
		$post = get_post( (int) $req['id'] );
		if ( ! $post || 'acf-field-group' !== $post->post_type || 'trash' !== $post->post_status ) {
			return self::not_found();
		}
		$done = self::raw( function () use ( $post ) {
			return acf_untrash_field_group( $post->ID );
		} );
		if ( ! $done ) {
			return new \WP_Error( 'wpem_save_failed', __( 'Could not restore the field group.', 'wp-evo-manager' ), array( 'status' => 500 ) );
		}
		return rest_ensure_response( array( 'restored' => true, 'key' => (string) get_post_field( 'post_name', $post->ID ) ) );
	}

	/**
	 * 複製（ACF の複製と同じ。項目も新しいキーで複製される）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function duplicate( $req ) {
		$post = self::editable_post( (string) $req['key'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$copy = self::raw( function () use ( $post ) {
			return acf_duplicate_field_group( $post->ID );
		} );
		if ( ! is_array( $copy ) || empty( $copy['key'] ) ) {
			return new \WP_Error( 'wpem_save_failed', __( 'Could not duplicate the field group.', 'wp-evo-manager' ), array( 'status' => 500 ) );
		}
		return rest_ensure_response( array( 'key' => (string) $copy['key'], 'title' => (string) $copy['title'] ) );
	}
}
