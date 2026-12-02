<?php
/**
 * カスタムフィールドの定義の一覧（部品 → カスタムフィールド。MODX のテンプレート変数の一覧にあたる）。
 *
 *   GET /wpem/v1/elements/fields
 *
 * 編集画面の「カスタムフィールド」タブ（class-rest-fields.php）が値を扱うのに対し、こちらは定義を見せるだけ（読み取り専用）。
 *   - ACF のフィールドグループ: 題名・有効／無効・表示する条件（ロケーション）・項目・定義の場所（DB／コード／JSON）・
 *     当てはまる件数と、当てはまるコンテンツの例
 *   - 登録済みのメタ: register_post_meta() で REST に公開されたもの（コードで定義されるので、ここでは編集できない）
 * フィールドグループの作成・編集の操作を出すかどうかは、応答の can_manage（ACF の設定 capability。既定は manage_options）で決める。
 * 応答は、フィールドグループの編集画面（class-rest-field-groups.php）へ進めるよう、グループのキーと ID・保存されているままの条件（param・operator・value）・
 * 項目のキーと親・項目の設定（can_manage のときだけ）を含める。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * カスタムフィールドの定義の一覧 API。
 */
class Rest_Fields_Overview {

	const NS = 'wpem/v1';

	/** 1 つのグループで返す項目数の上限（入れ子を含む） */
	const FIELD_LIMIT = 300;

	/** 当てはまるコンテンツの例として返す件数 */
	const PREVIEW_LIMIT = 5;

	/** 例を探すときに、1 つの条件の組で調べる件数（編集できないものを除いたあとに PREVIEW_LIMIT 件へ絞る） */
	const PREVIEW_SCAN = 20;

	/** 件数に数えない状態（編集の対象にならないもの） */
	const UNCOUNTED_STATUSES = array( 'auto-draft', 'inherit', 'trash' );

	/**
	 * 値の候補を ACF に問い合わせてよい条件（候補が少なく、取得が軽いもの）。
	 * 投稿・固定ページ・分類の項目を選ぶ条件は、候補が全件になるので問い合わせず、個別に名前を引く。
	 */
	const CHEAP_VALUE_PARAMS = array(
		'post_type', 'post_status', 'post_format', 'post_template', 'page_template', 'page_type',
		'current_user', 'current_user_role', 'user_form', 'user_role',
		'taxonomy', 'attachment', 'comment', 'widget', 'nav_menu', 'nav_menu_item', 'options_page', 'block',
	);

	/**
	 * ルート登録。
	 */
	public static function register_routes() {
		register_rest_route( self::NS, '/elements/fields', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'index' ),
			'permission_callback' => function () {
				return current_user_can( 'edit_posts' );
			},
		) );
	}

	/**
	 * 一覧。
	 */
	public static function index() {
		return rest_ensure_response( array(
			'acf'  => self::acf(),
			'meta' => self::registered_meta(),
		) );
	}

	/**
	 * ACF が使えるか。
	 */
	private static function has_acf() {
		return function_exists( 'acf_get_field_groups' ) && function_exists( 'acf_get_fields' ) && function_exists( 'acf_get_setting' );
	}

	/**
	 * ACF のフィールドグループ。
	 */
	private static function acf() {
		if ( ! self::has_acf() ) {
			return array(
				'active'    => false,
				// 入っているが止まっているだけか（案内の文言を変える。無料版と PRO のフォルダー名）
				'installed' => file_exists( WP_PLUGIN_DIR . '/advanced-custom-fields/acf.php' ) || file_exists( WP_PLUGIN_DIR . '/advanced-custom-fields-pro/acf.php' ),
			);
		}
		$capability = acf_get_setting( 'capability' );
		$can_manage = current_user_can( $capability ? $capability : 'manage_options' );
		$counts     = self::post_counts();
		$groups     = array();
		foreach ( (array) acf_get_field_groups() as $group ) {
			$id     = isset( $group['ID'] ) ? (int) $group['ID'] : 0;
			$local  = isset( $group['local'] ) ? (string) $group['local'] : '';
			$active = ! isset( $group['active'] ) || $group['active'];
			// DB に保存されたグループだけが ACF の画面で編集できる。コード・JSON だけのグループは ID を持たない
			$source   = $id ? 'db' : ( 'json' === $local ? 'json' : 'code' );
			$location = isset( $group['location'] ) && is_array( $group['location'] ) ? $group['location'] : array();
			$matches  = $active ? self::matches( $location, $counts ) : array( 'usage' => 0, 'preview' => array(), 'limited' => false );
			$groups[] = array(
				'key'           => (string) $group['key'],
				'id'            => $id,
				'title'         => (string) $group['title'],
				'description'   => isset( $group['description'] ) ? (string) $group['description'] : '',
				'active'        => (bool) $active,
				'source'        => $source,
				'location'      => self::describe_location( $location ),
				'fields'        => self::describe_fields( (array) acf_get_fields( $group ), $can_manage ),
				'usage'         => $matches['usage'],
				// 件数を数えない理由: いまのユーザーが編集できないコンテンツ（他人の投稿など）がある投稿タイプに当てはまる
				'usage_limited' => $matches['limited'],
				'preview'       => $matches['preview'],
				'edit_url'      => $id && $can_manage ? admin_url( 'post.php?post=' . $id . '&action=edit' ) : '',
			);
		}
		return array(
			'active'     => true,
			'can_manage' => $can_manage,
			'create_url' => $can_manage ? admin_url( 'post-new.php?post_type=acf-field-group' ) : '',
			'list_url'   => $can_manage ? admin_url( 'edit.php?post_type=acf-field-group' ) : '',
			'groups'     => $groups,
		);
	}

	/**
	 * 表示する条件（ロケーション）を、ACF の画面と同じ名前で読めるようにする。
	 *
	 * @param array $location OR でつなぐ組の配列。組は AND でつなぐ条件の配列。
	 * @return array 同じ形で、各条件にラベル（param_label・operator_label・value_label）を足したもの。
	 */
	public static function describe_location( $location ) {
		$out = array();
		foreach ( $location as $and ) {
			$rules = array();
			foreach ( (array) $and as $rule ) {
				if ( ! is_array( $rule ) || ! isset( $rule['param'] ) ) {
					continue;
				}
				$rule    = array(
					'param'    => (string) $rule['param'],
					'operator' => isset( $rule['operator'] ) ? (string) $rule['operator'] : '==',
					'value'    => isset( $rule['value'] ) && is_scalar( $rule['value'] ) ? (string) $rule['value'] : '',
				);
				$rules[] = $rule + self::rule_labels( $rule );
			}
			if ( $rules ) {
				$out[] = $rules;
			}
		}
		return $out;
	}

	/**
	 * 条件 1 つのラベル。ACF から引けないものは、保存されている値をそのまま返す。
	 *
	 * @param array $rule param・operator・value。
	 */
	private static function rule_labels( $rule ) {
		$labels = array(
			'param_label'    => $rule['param'],
			'operator_label' => $rule['operator'],
			'value_label'    => $rule['value'],
		);
		try {
			if ( function_exists( 'acf_get_location_rule_types' ) ) {
				foreach ( (array) acf_get_location_rule_types() as $types ) {
					if ( is_array( $types ) && isset( $types[ $rule['param'] ] ) ) {
						$labels['param_label'] = (string) $types[ $rule['param'] ];
						break;
					}
				}
			}
			if ( function_exists( 'acf_get_location_rule_operators' ) ) {
				$operators = (array) acf_get_location_rule_operators( $rule );
				if ( isset( $operators[ $rule['operator'] ] ) ) {
					$labels['operator_label'] = (string) $operators[ $rule['operator'] ];
				}
			}
			$labels['value_label'] = self::rule_value_label( $rule );
		} catch ( \Throwable $e ) {
			// 他のプラグインが足した条件の取得に失敗しても、一覧は出す（保存されている値のまま）
			return $labels;
		}
		return $labels;
	}

	/**
	 * 条件の値のラベル。
	 *
	 * @param array $rule param・operator・value。
	 */
	private static function rule_value_label( $rule ) {
		$value = $rule['value'];
		if ( in_array( $rule['param'], array( 'post', 'page', 'page_parent' ), true ) && is_numeric( $value ) ) {
			$title = get_the_title( (int) $value );
			return '' !== $title ? $title : $value;
		}
		if ( in_array( $rule['param'], array( 'post_category', 'post_taxonomy' ), true ) && false !== strpos( $value, ':' ) ) {
			list( $taxonomy, $slug ) = explode( ':', $value, 2 );
			$term                    = taxonomy_exists( $taxonomy ) ? get_term_by( 'slug', $slug, $taxonomy ) : false;
			return $term ? $term->name : $value;
		}
		if ( in_array( $rule['param'], self::CHEAP_VALUE_PARAMS, true ) && function_exists( 'acf_get_location_rule_values' ) ) {
			$found = self::find_choice( acf_get_location_rule_values( $rule ), $value );
			if ( null !== $found ) {
				return $found;
			}
		}
		return $value;
	}

	/**
	 * 選択肢（グループ分けされていることがある）から、値のラベルを探す。
	 *
	 * @param mixed  $choices 値 => ラベル、またはグループ名 => 選択肢。
	 * @param string $value   探す値。
	 * @return string|null
	 */
	private static function find_choice( $choices, $value ) {
		if ( ! is_array( $choices ) ) {
			return null;
		}
		foreach ( $choices as $key => $label ) {
			if ( is_array( $label ) ) {
				$found = self::find_choice( $label, $value );
				if ( null !== $found ) {
					return $found;
				}
			} elseif ( (string) $key === $value && is_scalar( $label ) ) {
				return (string) $label;
			}
		}
		return null;
	}

	/**
	 * 項目の一覧（入れ子の項目は depth を付けて平らにする）。
	 *
	 * @param array  $fields   ACF の項目。
	 * @param bool   $settings 項目の設定（ACF に保存されているままの配列）を含めるか。フィールドグループを管理できるユーザーだけ。
	 * @param int    $depth    入れ子の深さ。
	 * @param string $parent   親の項目のキー（グループ直下は空）。
	 * @param array  $out      追記先。
	 * @param string $flex     柔軟コンテンツ（ACF PRO の flexible_content）のレイアウトの名前（レイアウトの中の項目だけ）。
	 */
	private static function describe_fields( $fields, $settings = false, $depth = 0, $parent = '', &$out = array(), $flex = '' ) {
		foreach ( $fields as $field ) {
			if ( ! is_array( $field ) || ! isset( $field['type'] ) || count( $out ) >= self::FIELD_LIMIT ) {
				continue;
			}
			$type   = (string) $field['type'];
			$label  = isset( $field['label'] ) ? (string) $field['label'] : '';
			$layout = in_array( $type, array( 'tab', 'accordion', 'message' ), true );
			// 区切りを閉じるだけの項目（終点のアコーディオン・タブ）は、見出しにしない
			if ( $layout && '' === $label ) {
				continue;
			}
			$type_label = function_exists( 'acf_get_field_type_label' ) ? (string) acf_get_field_type_label( $type ) : '';
			$out[]      = array(
				'key'        => isset( $field['key'] ) ? (string) $field['key'] : '',
				'label'      => $label,
				'name'       => $layout ? '' : ( isset( $field['name'] ) ? (string) $field['name'] : '' ),
				'type'       => $type,
				'type_label' => '' !== $type_label ? $type_label : $type,
				'layout'     => $layout,
				'required'   => ! empty( $field['required'] ),
				'depth'      => $depth,
				'parent'     => $parent,
				'flex'       => $flex,
				// 保存されているままの設定。入れ子の項目は平らにして別の行で返すので、ここからは外す
				'settings'   => $settings ? array_diff_key( $field, array( 'sub_fields' => 1, 'layouts' => 1, 'value' => 1, '_valid' => 1 ) ) : null,
			);
			$key = isset( $field['key'] ) ? (string) $field['key'] : '';
			if ( ! empty( $field['sub_fields'] ) && is_array( $field['sub_fields'] ) ) {
				self::describe_fields( $field['sub_fields'], $settings, $depth + 1, $key, $out );
			}
			// 柔軟コンテンツの項目は、レイアウトごとに項目を持つ（layouts[*].sub_fields）
			if ( ! empty( $field['layouts'] ) && is_array( $field['layouts'] ) ) {
				foreach ( $field['layouts'] as $flex_layout ) {
					if ( ! is_array( $flex_layout ) || empty( $flex_layout['sub_fields'] ) || ! is_array( $flex_layout['sub_fields'] ) ) {
						continue;
					}
					$name = isset( $flex_layout['label'] ) && '' !== (string) $flex_layout['label'] ? (string) $flex_layout['label'] : ( isset( $flex_layout['name'] ) ? (string) $flex_layout['name'] : '' );
					self::describe_fields( $flex_layout['sub_fields'], $settings, $depth + 1, $key, $out, $name );
				}
			}
		}
		return $out;
	}

	/**
	 * 編集できる投稿タイプごとの、状態別の件数（編集の対象にならない状態は除く）。
	 *
	 * @return array 投稿タイプ => ( 状態 => 件数 )。
	 */
	private static function post_counts() {
		$out = array();
		foreach ( array_keys( Mode::editable_post_types() ) as $type ) {
			$out[ $type ] = array();
			foreach ( (array) wp_count_posts( $type ) as $status => $count ) {
				if ( ! in_array( $status, self::UNCOUNTED_STATUSES, true ) ) {
					$out[ $type ][ $status ] = (int) $count;
				}
			}
		}
		return $out;
	}

	/**
	 * グループが当てはまるコンテンツの件数と、その例。
	 *
	 * 正確に求めるには全件に ACF の判定をかける必要があるので、WordPress の検索条件に置き換えられる条件に限る
	 * （ACF の判定は呼ばない。条件の意味を当プラグインが読み替えるので、置き換えられる条件を絞っている）:
	 *   - 件数（usage）: 条件が「投稿タイプ」「投稿ステータス」の ==／!= だけなら、件数の集計（wp_count_posts()）から足す。
	 *     ほかの置き換えられる条件（下記）を含み、条件の組が 1 つだけなら、検索の総数を使う。
	 *     それ以外（組が複数で重なりを数えられない・置き換えられない条件を含む）は null（画面では「—」）。
	 *   - 例（preview）: すべての組が、投稿タイプ・投稿ステータス・固定ページのテンプレート・親ページ・分類の項目の ==／!= だけなら、
	 *     組ごとに新しい順で PREVIEW_SCAN 件まで調べ、いまのユーザーが編集できるものを PREVIEW_LIMIT 件まで返す。
	 *     置き換えられない条件（ユーザー・ページの種類・個別の投稿など）を含むグループは null。
	 * 対象は、Evo 管理画面で編集できる投稿タイプの、ゴミ箱・自動下書き以外。
	 *
	 * @param array $location ロケーション。
	 * @param array $counts   post_counts() の結果。
	 * @return array usage（int|null）と preview（array|null）。
	 */
	private static function matches( $location, $counts ) {
		$queries = array();
		$simple  = true; // 投稿タイプと投稿ステータスだけか
		foreach ( $location as $and ) {
			$query = self::query_for( (array) $and, $counts );
			if ( null === $query ) {
				return array( 'usage' => null, 'preview' => null, 'limited' => false );
			}
			$simple    = $simple && ! $query['extra'];
			$queries[] = $query;
		}
		// 当てはまりうる投稿タイプが残らない組は、何にも当てはまらない
		$queries = array_values( array_filter( $queries, function ( $query ) {
			return $query['types'] && $query['statuses'];
		} ) );

		// 件数の集計と検索の総数は、ユーザーの権限によらない数なので、当てはまりうる投稿タイプのどれかで
		// いまのユーザーが編集できないもの（他人の投稿・非公開・公開済み）があれば、数えずに null にする
		$limited = false;
		foreach ( $queries as $query ) {
			foreach ( $query['types'] as $type ) {
				$limited = $limited || ! self::edits_all( $type );
			}
		}

		$usage = 0;
		if ( $limited ) {
			$usage = null;
		} elseif ( $simple ) {
			$pairs = array();
			foreach ( $queries as $query ) {
				foreach ( $query['types'] as $type ) {
					foreach ( $query['statuses'] as $status ) {
						if ( isset( $counts[ $type ][ $status ] ) ) {
							$pairs[ $type . "\n" . $status ] = $counts[ $type ][ $status ];
						}
					}
				}
			}
			$usage = array_sum( $pairs );
		} elseif ( count( $queries ) > 1 ) {
			$usage = null;
		}

		$preview = array();
		foreach ( $queries as $query ) {
			$found = new \WP_Query( $query['extra'] + array(
				'post_type'              => $query['types'],
				'post_status'            => $query['statuses'],
				'posts_per_page'         => self::PREVIEW_SCAN,
				'orderby'                => 'modified',
				'order'                  => 'DESC',
				'ignore_sticky_posts'    => true,
				'no_found_rows'          => $limited || $simple || count( $queries ) > 1,
				'update_post_meta_cache' => false,
				'update_post_term_cache' => false,
			) );
			if ( ! $limited && ! $simple && 1 === count( $queries ) ) {
				$usage = (int) $found->found_posts;
			}
			foreach ( $found->posts as $post ) {
				if ( ! isset( $preview[ $post->ID ] ) && current_user_can( 'edit_post', $post->ID ) ) {
					$preview[ $post->ID ] = array(
						'id'       => $post->ID,
						'title'    => get_the_title( $post ),
						'status'   => $post->post_status,
						'type'     => $post->post_type,
						'modified' => $post->post_modified_gmt,
					);
				}
			}
		}
		usort( $preview, function ( $a, $b ) {
			return strcmp( $b['modified'], $a['modified'] );
		} );
		return array( 'usage' => $usage, 'preview' => array_slice( $preview, 0, self::PREVIEW_LIMIT ), 'limited' => $limited );
	}

	/**
	 * いまのユーザーが、その投稿タイプのコンテンツをすべて編集できるか（他人の投稿・非公開・公開済みのものも）。
	 *
	 * @param string $type 投稿タイプ。
	 */
	private static function edits_all( $type ) {
		$obj = get_post_type_object( $type );
		if ( ! $obj ) {
			return false;
		}
		foreach ( array( 'edit_others_posts', 'edit_private_posts', 'edit_published_posts' ) as $cap ) {
			if ( isset( $obj->cap->$cap ) && ! current_user_can( $obj->cap->$cap ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * AND でつなぐ条件の組を、WordPress の検索条件に置き換える。
	 *
	 * @param array $rules  条件の配列。
	 * @param array $counts post_counts() の結果（対象の投稿タイプと状態）。
	 * @return array|null types・statuses・extra（WP_Query のそのほかの引数。無ければ空）。置き換えられない条件があれば null。
	 */
	private static function query_for( $rules, $counts ) {
		$types    = array_keys( $counts );
		$statuses = array();
		foreach ( $counts as $by_status ) {
			$statuses = array_merge( $statuses, array_map( 'strval', array_keys( $by_status ) ) );
		}
		$statuses = array_values( array_unique( $statuses ) );
		$extra    = array();
		$keep     = function ( $list, $value, $equal ) {
			return array_values( array_filter( $list, function ( $item ) use ( $value, $equal ) {
				return ( $item === $value ) === $equal;
			} ) );
		};
		foreach ( $rules as $rule ) {
			$param    = isset( $rule['param'] ) ? $rule['param'] : '';
			$operator = isset( $rule['operator'] ) ? $rule['operator'] : '';
			if ( ! in_array( $operator, array( '==', '!=' ), true ) || ! isset( $rule['value'] ) || ! is_scalar( $rule['value'] ) ) {
				return null;
			}
			$value = (string) $rule['value'];
			$equal = '==' === $operator;
			switch ( $param ) {
				case 'post_type':
					$types = $keep( $types, $value, $equal );
					break;
				case 'post_status':
					$statuses = $keep( $statuses, $value, $equal );
					break;
				case 'page_template':
					// ACF の「固定ページテンプレート」は固定ページだけに当てはまる。テンプレート未指定は default（メタが無いか空）
					$types = $keep( $types, 'page', true );
					if ( 'default' === $value ) {
						$meta = $equal
							? array( 'relation' => 'OR', array( 'key' => '_wp_page_template', 'compare' => 'NOT EXISTS' ), array( 'key' => '_wp_page_template', 'value' => array( 'default', '' ), 'compare' => 'IN' ) )
							: array( array( 'key' => '_wp_page_template', 'value' => array( 'default', '' ), 'compare' => 'NOT IN' ) );
					} else {
						$meta = $equal
							? array( array( 'key' => '_wp_page_template', 'value' => $value ) )
							: array( 'relation' => 'OR', array( 'key' => '_wp_page_template', 'compare' => 'NOT EXISTS' ), array( 'key' => '_wp_page_template', 'value' => $value, 'compare' => '!=' ) );
					}
					$extra['meta_query']   = isset( $extra['meta_query'] ) ? $extra['meta_query'] : array( 'relation' => 'AND' ); // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- 件数を絞った検索（PREVIEW_SCAN 件）
					$extra['meta_query'][] = $meta;
					break;
				case 'page_parent':
					if ( ! is_numeric( $value ) || isset( $extra['post_parent'] ) || isset( $extra['post_parent__not_in'] ) ) {
						return null;
					}
					$types = $keep( $types, 'page', true );
					if ( $equal ) {
						$extra['post_parent'] = (int) $value;
					} else {
						$extra['post_parent__not_in'] = array( (int) $value );
					}
					break;
				case 'post_taxonomy':
				case 'post_category':
					// 値は「分類:スラッグ」
					$parts = explode( ':', $value, 2 );
					if ( 2 !== count( $parts ) || ! taxonomy_exists( $parts[0] ) ) {
						return null;
					}
					$extra['tax_query']   = isset( $extra['tax_query'] ) ? $extra['tax_query'] : array( 'relation' => 'AND' ); // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- 件数を絞った検索（PREVIEW_SCAN 件）
					$extra['tax_query'][] = array( 'taxonomy' => $parts[0], 'field' => 'slug', 'terms' => $parts[1], 'operator' => $equal ? 'IN' : 'NOT IN', 'include_children' => false );
					break;
				default:
					return null;
			}
		}
		return array( 'types' => $types, 'statuses' => $statuses, 'extra' => $extra );
	}

	/**
	 * 登録済みのメタ（register_post_meta() で REST に公開されたもの）。編集できる投稿タイプと、全投稿タイプ共通の登録を返す。
	 */
	private static function registered_meta() {
		$out      = array();
		$subtypes = array( '' => null ) + Mode::editable_post_types();
		foreach ( $subtypes as $subtype => $obj ) {
			$subtype = (string) $subtype;
			$keys    = get_registered_meta_keys( 'post', $subtype );
			ksort( $keys );
			foreach ( $keys as $key => $args ) {
				$key = (string) $key;
				// 編集画面のタブと同じく、保護されたメタと本文の一部として扱うメタは出さない
				if ( empty( $args['show_in_rest'] ) || is_protected_meta( $key, 'post' ) || in_array( $key, Rest_Fields::EXCLUDED_META, true ) ) {
					continue;
				}
				$has_default = array_key_exists( 'default', $args );
				$out[]       = array(
					'key'           => $key,
					'subtype'       => $subtype,
					'subtype_label' => $obj ? $obj->labels->singular_name : '',
					'type'          => isset( $args['type'] ) ? (string) $args['type'] : 'string',
					'description'   => isset( $args['description'] ) ? (string) $args['description'] : '',
					'single'        => ! empty( $args['single'] ),
					'has_default'   => $has_default,
					'default'       => $has_default ? ( is_scalar( $args['default'] ) ? $args['default'] : wp_json_encode( $args['default'] ) ) : null,
				);
			}
		}
		return $out;
	}
}
