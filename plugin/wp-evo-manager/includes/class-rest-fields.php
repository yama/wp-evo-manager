<?php
/**
 * カスタムフィールド用 REST API（/wpem/v1/fields/{id}）。MODX のテンプレート変数にあたる。
 *
 * 編集画面の「カスタムフィールド」タブ向けに、その投稿で編集できる項目を 3 つの出どころからまとめて返し、保存する。
 *   - ACF（Advanced Custom Fields）のフィールドグループ（ACF が有効なときだけ）
 *   - 登録済みのメタ（register_post_meta() で REST に公開された、単一・スカラーのもの）
 *   - カスタムフィールド（標準の編集画面の「カスタムフィールド」欄と同じ、キーと値の行）
 *
 * 安全のための決まり:
 *   - 書けるのは、同じ投稿の GET が返した項目だけ（任意のメタキーへの書き込みはできない）
 *   - 投稿の編集権限（edit_post）に加え、登録済みのメタとカスタムフィールドはキーごとに edit_post_meta / add_post_meta /
 *     delete_post_meta を確かめる（ACF の項目は ACF 自身と同じく edit_post で判断する。describe() のコメントを参照）
 *   - 保護されたメタ（アンダースコア始まりなど。is_protected_meta()）は読み書きしない
 *   - 扱うのは Evo 管理画面で編集できる投稿タイプだけ（リビジョン・添付ファイルなどの ID は受け付けない。
 *     リビジョンの ID へのメタの書き込みは、WordPress が親の投稿のメタに書き換えるため）
 *   - 配列・オブジェクトをシリアライズした行は、標準の「カスタムフィールド」欄と同じく出さない（変更も削除もできない）
 *   - 値は種類ごとに検証・無害化する。1 つの値が不正でも全体は止めず、項目ごとのエラーとして返す
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * カスタムフィールド API。
 */
class Rest_Fields {

	const NS = 'wpem/v1';

	/**
	 * この画面で編集できる ACF のフィールドタイプ。
	 */
	const ACF_TYPES = array( 'text', 'textarea', 'number', 'email', 'url', 'select', 'checkbox', 'radio', 'button_group', 'true_false', 'date_picker', 'date_time_picker', 'time_picker', 'color_picker', 'wysiwyg', 'image', 'file' );

	/**
	 * 値を持たない ACF のフィールドタイプ（見出し・説明として表示するだけで、保存しない）。
	 */
	const ACF_LAYOUT_TYPES = array( 'tab', 'accordion', 'message' );

	/**
	 * 選択肢（choices）を持つ ACF のフィールドタイプ。
	 */
	const CHOICE_TYPES = array( 'select', 'checkbox', 'radio', 'button_group' );

	/**
	 * 値が添付ファイルの ID の ACF のフィールドタイプ。
	 */
	const MEDIA_TYPES = array( 'image', 'file' );

	/**
	 * sanitize_meta() の戻り値: 値を保存せず、メタを消す（数値を空にしたとき）。保存する値はスカラーか null なので、配列は値と重ならない。
	 */
	const DELETE_META = array( 'wpem_delete_meta' => true );

	/**
	 * 登録済みのメタのうち、この画面に出さないキー（ブロックエディタが内部で使うもの）。
	 */
	const EXCLUDED_META = array( 'footnotes' );

	/**
	 * ルート登録。
	 */
	public static function register_routes() {
		$permission = function ( $req ) {
			$id   = (int) $req['id'];
			$post = get_post( $id );
			// リビジョン（自動保存を含む）・添付ファイルなど、Evo 管理画面で編集しない投稿タイプは扱わない。
			// update_post_meta() などはリビジョンの ID を親の投稿の ID に読み替えるので、通すと親のメタを書き換えてしまう
			if ( ! $post || ! Mode::is_supported_post_type( $post->post_type ) ) {
				return new \WP_Error( 'wpem_not_found', __( 'Content not found.', 'wp-evo-manager' ), array( 'status' => 404 ) );
			}
			return current_user_can( 'edit_post', $id );
		};

		register_rest_route( self::NS, '/fields/(?P<id>\d+)', array(
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'get' ),
				'permission_callback' => $permission,
			),
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'save' ),
				'permission_callback' => $permission,
			),
		) );
	}

	/**
	 * ACF が使えるか。
	 */
	private static function has_acf() {
		return function_exists( 'acf_get_field_groups' ) && function_exists( 'acf_get_fields' ) && function_exists( 'get_field' ) && function_exists( 'update_field' );
	}

	/**
	 * その投稿タイプに、カスタムフィールドのタブで扱う項目がありそうか（起動データ用。新規作成の画面でタブを出すかどうか）。
	 *
	 * @param string $type 投稿タイプ。
	 */
	public static function type_has_fields( $type ) {
		if ( post_type_supports( $type, 'custom-fields' ) || self::registered_meta( $type ) ) {
			return true;
		}
		return self::has_acf() && (bool) acf_get_field_groups( array( 'post_type' => $type ) );
	}

	/**
	 * 編集できる登録済みのメタ（REST に公開・単一・スカラー・保護されていないもの）。
	 *
	 * @param string $type 投稿タイプ。
	 * @return array キー => register_meta() の引数。
	 */
	private static function registered_meta( $type ) {
		$out = array();
		// array_merge() は数字だけのキーを振り直すため、array_replace() で重ねる（投稿タイプごとの登録を優先）
		$all = array_replace( get_registered_meta_keys( 'post', '' ), get_registered_meta_keys( 'post', $type ) );
		foreach ( $all as $key => $args ) {
			$key = (string) $key;
			if ( empty( $args['show_in_rest'] ) || empty( $args['single'] ) || ! in_array( $args['type'], array( 'string', 'number', 'integer', 'boolean' ), true ) ) {
				continue;
			}
			if ( is_protected_meta( $key, 'post' ) || in_array( $key, self::EXCLUDED_META, true ) ) {
				continue;
			}
			$out[ $key ] = $args;
		}
		ksort( $out );
		return $out;
	}

	/**
	 * 登録済みのメタの、REST のスキーマ（コアの WP_REST_Meta_Fields と同じ組み立て。show_in_rest.schema の enum・範囲・書式などを含む）。
	 *
	 * @param array $args register_meta() の引数。
	 */
	private static function meta_schema( $args ) {
		$schema = array( 'type' => $args['type'] );
		if ( is_array( $args['show_in_rest'] ) && isset( $args['show_in_rest']['schema'] ) && is_array( $args['show_in_rest']['schema'] ) ) {
			$schema = array_merge( $schema, $args['show_in_rest']['schema'] );
		}
		return $schema;
	}

	/**
	 * ACF の選択肢（値 => ラベル。グループ分けは平らにする）を、順序を保った配列にする。
	 *
	 * @param mixed $choices ACF の choices。
	 * @return array[] { value, label } の配列。
	 */
	private static function acf_choices( $choices ) {
		$out = array();
		foreach ( (array) $choices as $value => $label ) {
			if ( is_array( $label ) ) {
				$out = array_merge( $out, self::acf_choices( $label ) );
			} else {
				$out[] = array( 'value' => (string) $value, 'label' => (string) $label );
			}
		}
		return $out;
	}

	/**
	 * 添付ファイルの表示用の情報（画像・ファイルの項目）。
	 *
	 * @param int $id 添付ファイルの ID。
	 */
	private static function media_info( $id ) {
		$id = (int) $id;
		if ( ! $id || 'attachment' !== get_post_type( $id ) ) {
			return null;
		}
		$thumb = wp_attachment_is_image( $id ) ? wp_get_attachment_image_url( $id, 'medium' ) : '';
		$url   = wp_get_attachment_url( $id );
		return array(
			'id'       => $id,
			'title'    => get_the_title( $id ),
			'filename' => $url ? wp_basename( $url ) : '',
			'url'      => $url ? $url : '',
			'thumb'    => $thumb ? $thumb : '',
		);
	}

	/**
	 * 複数の値を持つ ACF のフィールドか（チェックボックスと、複数選択のセレクト）。
	 *
	 * @param array $field ACF のフィールド。
	 */
	private static function acf_is_multiple( $field ) {
		return 'checkbox' === $field['type'] || ( 'select' === $field['type'] && ! empty( $field['multiple'] ) );
	}

	/**
	 * ACF の値（未整形）を画面用にそろえる。
	 *
	 * @param array $field ACF のフィールド。
	 * @param mixed $value get_field( key, id, false ) の値。
	 */
	private static function acf_output_value( $field, $value ) {
		if ( self::acf_is_multiple( $field ) ) {
			$list = array();
			foreach ( (array) $value as $v ) {
				if ( is_scalar( $v ) && '' !== (string) $v ) {
					$list[] = (string) $v;
				}
			}
			return $list;
		}
		if ( is_array( $value ) ) {
			$value = reset( $value );
		}
		if ( ! is_scalar( $value ) ) {
			$value = '';
		}
		switch ( $field['type'] ) {
			case 'true_false':
				return $value ? 1 : 0;
			case 'image':
			case 'file':
				return (int) $value;
			default:
				return (string) $value;
		}
	}

	/**
	 * その投稿で扱える項目を調べる。
	 *
	 * @param \WP_Post $post 投稿。
	 * @return array {
	 *     response: 画面へ返す内容, acf: 編集できる ACF のフィールド（キー => フィールド）,
	 *     meta: 登録済みのメタ（キー => 引数）, rows: カスタムフィールドの行（meta_id => 行）, owned: 行に出さないキーの判定用
	 * }
	 */
	private static function describe( $post ) {
		$id     = $post->ID;
		$groups = array();
		$acf    = array();
		// ACF が持つメタのキー（カスタムフィールドの行には出さない）。prefix は繰り返しなどの子の値（名前_0_子 の形）
		$owned = array( 'names' => array(), 'prefixes' => array() );

		if ( self::has_acf() ) {
			foreach ( (array) acf_get_field_groups( array( 'post_id' => $id ) ) as $group ) {
				$fields = array();
				foreach ( (array) acf_get_fields( $group ) as $field ) {
					if ( empty( $field['key'] ) || empty( $field['type'] ) ) {
						continue;
					}
					$type = $field['type'];
					// 値を持たない項目: タブ・アコーディオンは見出し、メッセージは説明文として返す
					if ( in_array( $type, self::ACF_LAYOUT_TYPES, true ) ) {
						if ( 'message' === $type ) {
							$fields[] = array(
								'key'     => $field['key'],
								'layout'  => 'message',
								'label'   => (string) $field['label'],
								'message' => trim( wp_strip_all_tags( (string) ( isset( $field['message'] ) ? $field['message'] : '' ) ) ),
							);
						} elseif ( 'accordion' === $type && ! empty( $field['endpoint'] ) ) {
							// 終点のアコーディオンは、前の区切りを閉じるだけ
							$fields[] = array( 'key' => $field['key'], 'layout' => 'section_end' );
						} else {
							$fields[] = array( 'key' => $field['key'], 'layout' => 'section', 'label' => (string) $field['label'] );
						}
						continue;
					}
					if ( '' === (string) $field['name'] ) {
						continue;
					}
					$name                    = (string) $field['name'];
					$owned['names'][ $name ] = true;
					$supported               = in_array( $type, self::ACF_TYPES, true );
					if ( ! $supported ) {
						$owned['prefixes'][] = $name . '_';
					}
					// ACF は自分のメタを「保護されたメタ」にする（is_protected_meta のフィルター。標準のカスタムフィールド欄に出さないため）ので、
					// edit_post_meta は常に通らない。ACF 自身の保存と同じく、投稿の編集権限（ルートの edit_post）で判断する
					$editable = $supported;
					$item     = array(
						'key'          => $field['key'],
						'name'         => $name,
						'label'        => '' !== (string) $field['label'] ? (string) $field['label'] : $name,
						'type'         => $type,
						'instructions' => trim( wp_strip_all_tags( (string) ( isset( $field['instructions'] ) ? $field['instructions'] : '' ) ) ),
						'required'     => ! empty( $field['required'] ),
						'editable'     => $editable,
					);
					if ( $supported ) {
						$value            = get_field( $field['key'], $id, false );
						$item['value']    = self::acf_output_value( $field, $value );
						$item['multiple'] = self::acf_is_multiple( $field );
						if ( in_array( $type, self::CHOICE_TYPES, true ) ) {
							$item['choices']    = self::acf_choices( isset( $field['choices'] ) ? $field['choices'] : array() );
							$item['allow_null'] = ! empty( $field['allow_null'] );
						}
						if ( 'number' === $type ) {
							foreach ( array( 'min', 'max', 'step' ) as $k ) {
								if ( isset( $field[ $k ] ) && '' !== $field[ $k ] ) {
									$item[ $k ] = $field[ $k ];
								}
							}
						}
						if ( 'true_false' === $type && ! empty( $field['message'] ) ) {
							$item['message'] = wp_strip_all_tags( (string) $field['message'] );
						}
						if ( in_array( $type, array( 'text', 'textarea' ), true ) && ! empty( $field['maxlength'] ) ) {
							$item['maxlength'] = (int) $field['maxlength'];
						}
						if ( in_array( $type, self::MEDIA_TYPES, true ) ) {
							$item['media'] = self::media_info( $item['value'] );
						}
						if ( $editable ) {
							$acf[ $field['key'] ] = $field;
						}
					}
					$fields[] = $item;
				}
				if ( $fields ) {
					$groups[] = array(
						'source' => 'acf',
						'key'    => (string) $group['key'],
						'title'  => (string) $group['title'],
						'fields' => $fields,
					);
				}
			}
		}

		// 登録済みのメタ
		$meta   = array();
		$fields = array();
		foreach ( self::registered_meta( $post->post_type ) as $key => $args ) {
			if ( isset( $owned['names'][ $key ] ) ) {
				continue;
			}
			$editable = current_user_can( 'edit_post_meta', $id, $key );
			$default  = array_key_exists( 'default', $args ) ? $args['default'] : '';
			$value    = metadata_exists( 'post', $id, $key ) ? get_post_meta( $id, $key, true ) : $default;
			if ( 'boolean' === $args['type'] ) {
				$value = rest_sanitize_boolean( $value );
			} elseif ( ! is_scalar( $value ) ) {
				$value    = '';
				$editable = false;
			} else {
				$value = (string) $value;
			}
			$fields[] = array(
				'key'          => $key,
				'name'         => $key,
				'label'        => $key,
				'type'         => $args['type'],
				'instructions' => isset( $args['description'] ) ? (string) $args['description'] : '',
				'required'     => false,
				'editable'     => $editable,
				'value'        => $value,
			);
			// 文字列で、選べる値が決まっているもの（スキーマの enum）は選択肢として返す
			$schema = self::meta_schema( $args );
			if ( 'string' === $args['type'] && ! empty( $schema['enum'] ) && is_array( $schema['enum'] ) ) {
				$enum = array();
				foreach ( $schema['enum'] as $choice ) {
					if ( is_scalar( $choice ) ) {
						$enum[] = array( 'value' => (string) $choice, 'label' => (string) $choice );
					}
				}
				$fields[ count( $fields ) - 1 ]['choices'] = $enum;
			}
			if ( $editable ) {
				$meta[ $key ] = $args;
			}
			$owned['names'][ $key ] = true;
		}
		if ( $fields ) {
			$groups[] = array( 'source' => 'meta', 'key' => 'meta', 'title' => '', 'fields' => $fields );
		}

		// カスタムフィールド（キーと値の行）
		$supported = post_type_supports( $post->post_type, 'custom-fields' );
		$rows      = array();
		$out_rows  = array();
		if ( $supported ) {
			if ( ! function_exists( 'has_meta' ) ) {
				require_once ABSPATH . 'wp-admin/includes/post.php';
			}
			foreach ( (array) has_meta( $id ) as $row ) {
				$key = (string) $row['meta_key'];
				if ( ! self::is_custom_key( $key, $owned ) ) {
					continue;
				}
				$value = $row['meta_value'];
				if ( is_serialized( $value ) ) {
					// 標準の画面（_list_meta_row()）と同じ: 文字列をシリアライズしたものは元の文字列として扱い、
					// 配列・オブジェクトをシリアライズしたものは行に出さない（この API から変更も削除もできない）
					if ( ! is_serialized_string( $value ) ) {
						continue;
					}
					$value = maybe_unserialize( $value );
				}
				$editable = current_user_can( 'edit_post_meta', $id, $key );
				$mid      = (int) $row['meta_id'];
				$item     = array(
					'meta_id'  => $mid,
					'key'      => $key,
					'value'    => (string) $value,
					'editable' => $editable,
				);
				$rows[ $mid ] = $item;
				$out_rows[]   = $item;
			}
		}

		return array(
			'response' => array(
				'post'   => $id,
				'acf'    => self::has_acf(),
				'groups' => $groups,
				'custom' => array(
					'supported' => $supported,
					'rows'      => $out_rows,
				),
			),
			'acf'      => $acf,
			'meta'     => $meta,
			'rows'     => $rows,
			'owned'    => $owned,
		);
	}

	/**
	 * カスタムフィールドの行として扱えるキーか（保護されたメタ・ACF のメタ・登録済みのメタ・ブロックエディタが内部で使うメタは扱わない）。
	 * 行の一覧・追加・名前の変更で共通。
	 *
	 * @param string $key   メタキー。
	 * @param array  $owned describe() の owned。
	 */
	private static function is_custom_key( $key, $owned ) {
		if ( '' === $key || is_protected_meta( $key, 'post' ) || isset( $owned['names'][ $key ] ) || in_array( $key, self::EXCLUDED_META, true ) ) {
			return false;
		}
		foreach ( $owned['prefixes'] as $prefix ) {
			if ( 0 === strpos( $key, $prefix ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * 項目の一覧。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function get( $req ) {
		$info = self::describe( get_post( (int) $req['id'] ) );
		return rest_ensure_response( $info['response'] );
	}

	/**
	 * 複数の場所で使う、項目ごとのエラーの文言。
	 *
	 * @param string $code 文言の名前。
	 */
	private static function message( $code ) {
		switch ( $code ) {
			case 'forbidden':
				return __( 'This field cannot be edited on this screen.', 'wp-evo-manager' );
			case 'bad_type':
				return __( 'The value has an invalid format.', 'wp-evo-manager' );
			case 'not_choice':
				return __( 'The value is not one of the available choices.', 'wp-evo-manager' );
			case 'number':
				return __( 'Enter a number.', 'wp-evo-manager' );
			case 'not_saved':
				return __( 'Could not save this field.', 'wp-evo-manager' );
			case 'not_found':
				return __( 'This custom field was not found. It may have been deleted.', 'wp-evo-manager' );
			case 'bad_key':
				return __( 'This name cannot be used for a custom field.', 'wp-evo-manager' );
			case 'no_key':
				return __( 'Enter a name for the custom field.', 'wp-evo-manager' );
		}
		return '';
	}

	/**
	 * 検証のエラー。
	 *
	 * @param string $message メッセージ。
	 */
	private static function invalid( $message ) {
		return new \WP_Error( 'wpem_invalid_value', $message );
	}

	/**
	 * 書き込みができたか。update_post_meta() などは「値が変わっていない」ときにも false を返すので、
	 * false のときは $verify で読み直し、求めた状態になっていれば成功として扱う（変わっていないのは失敗ではない）。
	 *
	 * @param mixed    $result 書き込みの戻り値。
	 * @param callable $verify 求めた状態になっているかを返す関数（$result が false のときだけ呼ぶ）。
	 */
	private static function wrote( $result, callable $verify ) {
		return $result || $verify();
	}

	/**
	 * HTML を含みうる文字列の無害化（unfiltered_html の権限がなければ、投稿の本文と同じ規則で取り除く）。
	 *
	 * @param string $value 値。
	 */
	private static function filter_html( $value ) {
		return current_user_can( 'unfiltered_html' ) ? $value : wp_kses_post( $value );
	}

	/**
	 * ACF の値を種類ごとに検証・無害化する。
	 *
	 * @param array $field ACF のフィールド。
	 * @param mixed $value 送られた値。
	 * @return mixed|\WP_Error 保存する値。
	 */
	private static function sanitize_acf( $field, $value ) {
		$type     = $field['type'];
		$multiple = self::acf_is_multiple( $field );
		$bad_type = self::invalid( self::message( 'bad_type' ) );

		if ( $multiple ) {
			if ( null === $value || '' === $value ) {
				$value = array();
			}
			if ( ! is_array( $value ) ) {
				return $bad_type;
			}
		} elseif ( null === $value ) {
			$value = '';
		} elseif ( is_bool( $value ) ) {
			$value = $value ? '1' : '0';
		} elseif ( ! is_scalar( $value ) ) {
			return $bad_type;
		} else {
			$value = (string) $value;
		}

		$choices = array();
		if ( in_array( $type, self::CHOICE_TYPES, true ) ) {
			$choices = wp_list_pluck( self::acf_choices( isset( $field['choices'] ) ? $field['choices'] : array() ), 'value' );
		}
		$not_choice = self::invalid( self::message( 'not_choice' ) );

		switch ( $type ) {
			case 'text':
				$value = sanitize_text_field( $value );
				break;
			case 'textarea':
				$value = sanitize_textarea_field( $value );
				break;
			case 'wysiwyg':
				$value = self::filter_html( $value );
				break;
			case 'number':
				$value = trim( $value );
				if ( '' !== $value ) {
					if ( ! is_numeric( $value ) ) {
						return self::invalid( self::message( 'number' ) );
					}
					if ( isset( $field['min'] ) && '' !== $field['min'] && is_numeric( $field['min'] ) && (float) $value < (float) $field['min'] ) {
						/* translators: %s: minimum value */
						return self::invalid( sprintf( __( 'The value must be %s or more.', 'wp-evo-manager' ), $field['min'] ) );
					}
					if ( isset( $field['max'] ) && '' !== $field['max'] && is_numeric( $field['max'] ) && (float) $value > (float) $field['max'] ) {
						/* translators: %s: maximum value */
						return self::invalid( sprintf( __( 'The value must be %s or less.', 'wp-evo-manager' ), $field['max'] ) );
					}
				}
				break;
			case 'email':
				$value = trim( $value );
				if ( '' !== $value ) {
					$value = sanitize_email( $value );
					if ( ! is_email( $value ) ) {
						return self::invalid( __( 'Enter a valid email address.', 'wp-evo-manager' ) );
					}
				}
				break;
			case 'url':
				$value = trim( $value );
				if ( '' !== $value ) {
					$value = esc_url_raw( $value );
					if ( '' === $value ) {
						return self::invalid( __( 'Enter a valid URL.', 'wp-evo-manager' ) );
					}
				}
				break;
			case 'select':
			case 'checkbox':
				if ( $multiple ) {
					$list = array();
					foreach ( $value as $v ) {
						if ( ! is_scalar( $v ) || ! in_array( (string) $v, $choices, true ) ) {
							return $not_choice;
						}
						$list[] = (string) $v;
					}
					$value = array_values( array_unique( $list ) );
					break;
				}
				// 単一の選択はラジオと同じ
			case 'radio':
			case 'button_group':
				if ( '' !== $value && ! in_array( $value, $choices, true ) ) {
					return $not_choice;
				}
				break;
			case 'true_false':
				$value = rest_sanitize_boolean( $value ) ? 1 : 0;
				break;
			case 'date_picker':
				if ( '' !== $value ) {
					if ( ! preg_match( '/^(\d{4})-?(\d{2})-?(\d{2})$/', $value, $m ) || ! checkdate( (int) $m[2], (int) $m[3], (int) $m[1] ) ) {
						return self::invalid( __( 'Enter a valid date.', 'wp-evo-manager' ) );
					}
					$value = $m[1] . $m[2] . $m[3]; // ACF の保存形式（Ymd）
				}
				break;
			case 'date_time_picker':
				if ( '' !== $value ) {
					if ( ! preg_match( '/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/', $value, $m ) || ! checkdate( (int) $m[2], (int) $m[3], (int) $m[1] ) || $m[4] > 23 || $m[5] > 59 || ( isset( $m[6] ) && $m[6] > 59 ) ) {
						return self::invalid( __( 'Enter a valid date and time.', 'wp-evo-manager' ) );
					}
					$value = sprintf( '%s-%s-%s %s:%s:%s', $m[1], $m[2], $m[3], $m[4], $m[5], isset( $m[6] ) ? $m[6] : '00' ); // ACF の保存形式
				}
				break;
			case 'time_picker':
				if ( '' !== $value ) {
					if ( ! preg_match( '/^(\d{2}):(\d{2})(?::(\d{2}))?$/', $value, $m ) || $m[1] > 23 || $m[2] > 59 || ( isset( $m[3] ) && $m[3] > 59 ) ) {
						return self::invalid( __( 'Enter a valid time.', 'wp-evo-manager' ) );
					}
					$value = sprintf( '%s:%s:%s', $m[1], $m[2], isset( $m[3] ) ? $m[3] : '00' );
				}
				break;
			case 'color_picker':
				$value = trim( $value );
				if ( '' !== $value ) {
					$rgba = '/^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)$/';
					if ( ! sanitize_hex_color( $value ) && ! ( ! empty( $field['enable_opacity'] ) && preg_match( $rgba, $value ) ) ) {
						return self::invalid( __( 'Enter a color code such as #1d6fa5.', 'wp-evo-manager' ) );
					}
				}
				break;
			case 'image':
			case 'file':
				if ( '' !== $value && ! preg_match( '/^\d+$/', $value ) ) {
					return $bad_type;
				}
				$value = (int) $value;
				if ( $value ) {
					if ( 'attachment' !== get_post_type( $value ) ) {
						return self::invalid( __( 'The selected file was not found in the media library.', 'wp-evo-manager' ) );
					}
					if ( 'image' === $type && ! wp_attachment_is_image( $value ) ) {
						return self::invalid( __( 'Select an image.', 'wp-evo-manager' ) );
					}
					// フィールドの設定（ファイルの種類・サイズ・画像の幅と高さ）は、ACF 自身の検証で確かめる
					// （ACF の REST API の検証 validate_rest_value() と同じ呼び方。メッセージは ACF のもの）
					if ( function_exists( 'acf_validate_attachment' ) ) {
						$attachment = wp_prepare_attachment_for_js( $value );
						$problems   = $attachment ? acf_validate_attachment( $attachment, $field, 'prepare' ) : array();
						if ( $problems ) {
							return self::invalid( implode( ' ', array_map( 'strval', (array) $problems ) ) );
						}
					}
				}
				break;
			default:
				return self::invalid( self::message( 'forbidden' ) );
		}

		$empty = is_array( $value ) ? ! $value : ( in_array( $type, self::MEDIA_TYPES, true ) ? ! $value : '' === $value );
		if ( $empty && ! empty( $field['required'] ) && 'true_false' !== $type ) {
			return self::invalid( __( 'This field is required.', 'wp-evo-manager' ) );
		}
		if ( is_string( $value ) && in_array( $type, array( 'text', 'textarea' ), true ) && ! empty( $field['maxlength'] ) && mb_strlen( $value ) > (int) $field['maxlength'] ) {
			/* translators: %d: maximum number of characters */
			return self::invalid( sprintf( __( 'Enter %d characters or fewer.', 'wp-evo-manager' ), (int) $field['maxlength'] ) );
		}
		return $value;
	}

	/**
	 * 登録済みのメタの保存後の値が、保存しようとした値と同じか（update_post_meta() の false が「変更なし」かどうかの判断用）。
	 *
	 * @param string $type   メタの型（string・number・integer・boolean）。
	 * @param mixed  $stored 保存されている値。
	 * @param mixed  $wanted 保存しようとした値。
	 */
	private static function meta_equals( $type, $stored, $wanted ) {
		if ( ! is_scalar( $stored ) ) {
			return false;
		}
		if ( 'boolean' === $type ) {
			return rest_sanitize_boolean( $stored ) === rest_sanitize_boolean( $wanted );
		}
		if ( 'string' === $type ) {
			return (string) $stored === (string) $wanted;
		}
		if ( 'integer' === $type ) {
			// 整数は float を通さずに比べる（大きな整数は float にすると、違う値が同じになる）。桁の文字列を、符号と先頭の 0 だけ揃えて比べる
			$digits = function ( $v ) {
				$v = trim( (string) $v );
				if ( ! preg_match( '/^([+-]?)0*(\d+)$/', $v, $m ) ) {
					return null;
				}
				return ( '-' === $m[1] && '0' !== $m[2] ? '-' : '' ) . $m[2];
			};
			$a = $digits( $stored );
			return null !== $a && $a === $digits( $wanted );
		}
		// 小数を含む数値は表記の違い（1.50 と 1.5）を同じとみなす
		return is_numeric( $stored ) && is_numeric( $wanted ) && (float) $stored === (float) $wanted;
	}

	/**
	 * カスタムフィールドの行のキーを整える。
	 *
	 * @param mixed $key 送られたキー。
	 */
	private static function clean_key( $key ) {
		return is_scalar( $key ) ? trim( sanitize_text_field( (string) $key ) ) : '';
	}

	/**
	 * 登録済みのメタの値を、型と登録時のスキーマで検証・無害化する。
	 *
	 * @param string $key   メタキー（スキーマの検証のメッセージに使う）。
	 * @param array  $args  register_meta() の引数。
	 * @param mixed  $value 送られた値。
	 * @return mixed|\WP_Error 保存する値。数値を空にしたときは self::DELETE_META（メタを消して既定値に戻す）。
	 */
	private static function sanitize_meta( $key, $args, $value ) {
		$type = $args['type'];
		if ( ( is_bool( $value ) && 'boolean' !== $type ) || ( null !== $value && ! is_scalar( $value ) ) ) {
			return self::invalid( self::message( 'bad_type' ) );
		}
		if ( 'boolean' === $type ) {
			$clean = rest_sanitize_boolean( $value );
		} elseif ( 'string' === $type ) {
			$clean = self::filter_html( (string) $value );
		} else {
			$clean = trim( (string) $value );
			if ( '' === $clean ) {
				return self::DELETE_META;
			}
			if ( ! is_numeric( $clean ) || ( 'integer' === $type && (string) (int) $clean !== $clean ) ) {
				return self::invalid( 'integer' === $type ? __( 'Enter a whole number.', 'wp-evo-manager' ) : self::message( 'number' ) );
			}
			$clean = 'integer' === $type ? (int) $clean : (float) $clean;
		}
		// 登録時の REST のスキーマ（enum・範囲・書式など）で確かめる。コアの REST API（meta）と同じ規則
		$schema = self::meta_schema( $args );
		$valid  = rest_validate_value_from_schema( $clean, $schema, $key );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		$clean = rest_sanitize_value_from_schema( $clean, $schema, $key );
		if ( ! is_wp_error( $clean ) && null !== $clean && ! is_scalar( $clean ) ) {
			return self::invalid( self::message( 'bad_type' ) );
		}
		return $clean;
	}

	/**
	 * ACF の項目を保存する。
	 *
	 * @param int   $id     投稿 ID。
	 * @param array $info   describe() の結果。
	 * @param mixed $values 送られた値（フィールドのキー => 値）。
	 * @return array [ エラー（キー => メッセージ）, 保存した数 ]
	 */
	private static function save_acf( $id, $info, $values ) {
		$errors = array();
		$saved  = 0;
		foreach ( is_array( $values ) ? $values : array() as $key => $value ) {
			$key = (string) $key;
			if ( ! isset( $info['acf'][ $key ] ) ) {
				$errors[ $key ] = self::message( 'forbidden' );
				continue;
			}
			$field = $info['acf'][ $key ];
			$clean = self::sanitize_acf( $field, $value );
			if ( is_wp_error( $clean ) ) {
				$errors[ $key ] = $clean->get_error_message();
				continue;
			}
			// 画像・ファイル: ACF は、どこにも添付されていないファイルをこの投稿に添付する（post_parent を書き換える）。
			// そのファイルを編集できないユーザーの操作では書き換えさせない（項目の値としては選べる。ACF の標準の画面と同じ）
			$keep_parent = in_array( $field['type'], self::MEDIA_TYPES, true ) && $clean && ! current_user_can( 'edit_post', $clean );
			if ( $keep_parent ) {
				add_filter( 'acf/connect_attachment_to_post', '__return_false', 99 );
			}
			// ACF は update_metadata() へそのまま渡す（そこでスラッシュが外される）ため、付けてから渡す
			$result = update_field( $key, wp_slash( $clean ), $id );
			if ( $keep_parent ) {
				remove_filter( 'acf/connect_attachment_to_post', '__return_false', 99 );
			}
			$stored = static function () use ( $field, $key, $id, $clean ) {
				return self::acf_output_value( $field, get_field( $key, $id, false ) ) === self::acf_output_value( $field, $clean );
			};
			if ( ! self::wrote( $result, $stored ) ) {
				$errors[ $key ] = self::message( 'not_saved' );
				continue;
			}
			++$saved;
		}
		return array( $errors, $saved );
	}

	/**
	 * 登録済みのメタを保存する。
	 *
	 * @param int   $id     投稿 ID。
	 * @param array $info   describe() の結果。
	 * @param mixed $values 送られた値（メタキー => 値）。
	 * @return array [ エラー（キー => メッセージ）, 保存した数 ]
	 */
	private static function save_meta( $id, $info, $values ) {
		$errors = array();
		$saved  = 0;
		foreach ( is_array( $values ) ? $values : array() as $key => $value ) {
			$key = (string) $key;
			if ( ! isset( $info['meta'][ $key ] ) ) {
				$errors[ $key ] = self::message( 'forbidden' );
				continue;
			}
			$type  = $info['meta'][ $key ]['type'];
			$clean = self::sanitize_meta( $key, $info['meta'][ $key ], $value );
			if ( is_wp_error( $clean ) ) {
				$errors[ $key ] = $clean->get_error_message();
				continue;
			}
			if ( self::DELETE_META === $clean ) {
				if ( ! current_user_can( 'delete_post_meta', $id, $key ) ) {
					$errors[ $key ] = self::message( 'forbidden' );
					continue;
				}
				// 値がもともと無いときも false が返るので、消したあとに残っているかで判断する
				$stored = static function () use ( $id, $key ) {
					return ! metadata_exists( 'post', $id, $key );
				};
				$result = delete_post_meta( $id, wp_slash( $key ) );
			} else {
				$stored = static function () use ( $id, $key, $type, $clean ) {
					return self::meta_equals( $type, get_post_meta( $id, $key, true ), $clean );
				};
				$result = update_post_meta( $id, wp_slash( $key ), is_string( $clean ) ? wp_slash( $clean ) : $clean );
			}
			if ( ! self::wrote( $result, $stored ) ) {
				$errors[ $key ] = self::message( 'not_saved' );
				continue;
			}
			++$saved;
		}
		return array( $errors, $saved );
	}

	/**
	 * 行が、この投稿の、この画面で扱える行かを確かめて返す（describe() が返した行だけ。ほかの投稿の meta_id は通らない）。
	 *
	 * @param int   $id   投稿 ID。
	 * @param array $info describe() の結果。
	 * @param int   $mid  meta_id。
	 * @return object|null メタの行。
	 */
	private static function own_row( $id, $info, $mid ) {
		if ( ! isset( $info['rows'][ $mid ] ) ) {
			return null;
		}
		$row = get_metadata_by_mid( 'post', $mid );
		return ( $row && (int) $row->post_id === $id && $row->meta_key === $info['rows'][ $mid ]['key'] ) ? $row : null;
	}

	/**
	 * カスタムフィールドの行を 1 つ削除する。
	 *
	 * @param int    $id  投稿 ID。
	 * @param int    $mid meta_id。
	 * @param object $row own_row() が返した行。
	 * @return string エラーのメッセージ（できたら空）。
	 */
	private static function delete_row( $id, $mid, $row ) {
		if ( ! current_user_can( 'delete_post_meta', $id, $row->meta_key ) ) {
			return self::message( 'forbidden' );
		}
		$gone = static function () use ( $mid ) {
			return ! get_metadata_by_mid( 'post', $mid );
		};
		if ( ! self::wrote( delete_metadata_by_mid( 'post', $mid ), $gone ) ) {
			return __( 'Could not delete the custom field.', 'wp-evo-manager' );
		}
		return '';
	}

	/**
	 * カスタムフィールドの行を 1 つ更新する（名前・値）。
	 *
	 * @param int   $id   投稿 ID。
	 * @param array $info describe() の結果。
	 * @param int   $mid  meta_id。
	 * @param mixed $item 送られた行（meta_id・key・value）。
	 * @return string エラーのメッセージ（できたら空）。
	 */
	private static function update_row( $id, $info, $mid, $item ) {
		$row = self::own_row( $id, $info, $mid );
		if ( ! $row ) {
			return self::message( 'not_found' );
		}
		if ( ! $info['rows'][ $mid ]['editable'] ) {
			return self::message( 'forbidden' );
		}
		$key = array_key_exists( 'key', $item ) ? self::clean_key( $item['key'] ) : $row->meta_key;
		// 値を省いたとき（名前だけの変更）は、いまの行の値を使う（get_metadata_by_mid() はシリアライズした文字列を元に戻して返す）
		$has_value = array_key_exists( 'value', $item );
		$value     = $has_value ? $item['value'] : $row->meta_value;
		if ( ! is_scalar( $value ) && null !== $value ) {
			return self::message( 'bad_type' );
		}
		if ( '' === $key ) {
			return self::message( 'no_key' );
		}
		if ( $key !== $row->meta_key && ! self::is_custom_key( $key, $info['owned'] ) ) {
			return self::message( 'bad_key' );
		}
		if ( ! current_user_can( 'edit_post_meta', $id, $row->meta_key ) || ! current_user_can( 'edit_post_meta', $id, $key ) ) {
			return self::message( 'forbidden' );
		}
		// HTML の無害化は、送られた値にだけ行う（名前だけの変更で、保存済みの値を書き換えない）。
		// update_metadata_by_mid() はスラッシュを外さないので、そのまま渡す
		$value = $has_value ? self::filter_html( (string) $value ) : (string) $value;
		// 行が求めた名前と値になっていなければ失敗
		$stored = static function () use ( $mid, $key, $value ) {
			$now = get_metadata_by_mid( 'post', $mid );
			return $now && $now->meta_key === $key && is_scalar( $now->meta_value ) && (string) $now->meta_value === $value;
		};
		if ( ! self::wrote( update_metadata_by_mid( 'post', $mid, $value, $key ), $stored ) ) {
			return __( 'Could not update the custom field.', 'wp-evo-manager' );
		}
		return '';
	}

	/**
	 * カスタムフィールドの行を 1 つ追加する。
	 *
	 * @param int   $id   投稿 ID。
	 * @param array $info describe() の結果。
	 * @param mixed $item 送られた行（key・value）。
	 * @return int|string 追加した行の meta_id。できなければエラーのメッセージ。
	 */
	private static function add_row( $id, $info, $item ) {
		$key   = is_array( $item ) && isset( $item['key'] ) ? self::clean_key( $item['key'] ) : '';
		$value = is_array( $item ) && isset( $item['value'] ) ? $item['value'] : '';
		if ( ! is_scalar( $value ) ) {
			return self::message( 'bad_type' );
		}
		if ( '' === $key ) {
			return self::message( 'no_key' );
		}
		if ( strlen( $key ) > 255 || ! self::is_custom_key( $key, $info['owned'] ) ) {
			return self::message( 'bad_key' );
		}
		if ( ! current_user_can( 'add_post_meta', $id, $key ) ) {
			return self::message( 'forbidden' );
		}
		$mid = add_post_meta( $id, wp_slash( $key ), wp_slash( self::filter_html( (string) $value ) ) );
		return $mid ? (int) $mid : __( 'Could not add the custom field.', 'wp-evo-manager' );
	}

	/**
	 * カスタムフィールドの行を保存する（削除 → 更新 → 追加の順）。
	 *
	 * @param int   $id     投稿 ID。
	 * @param array $info   describe() の結果。
	 * @param mixed $custom 送られた内容（delete: meta_id の配列, update: 行の配列, add: 行の配列）。
	 * @return array [ エラー（{ op, message, meta_id または index } の配列）, 保存した数, 追加した行（{ index, meta_id } の配列） ]
	 */
	private static function save_rows( $id, $info, $custom ) {
		$errors = array();
		$saved  = 0;
		$added  = array();
		$custom = is_array( $custom ) ? $custom : array();
		if ( $custom && ! $info['response']['custom']['supported'] ) {
			$errors[] = array( 'op' => 'custom', 'message' => __( 'This post type does not support custom fields.', 'wp-evo-manager' ) );
			$custom   = array();
		}
		$list = static function ( $op ) use ( $custom ) {
			return isset( $custom[ $op ] ) && is_array( $custom[ $op ] ) ? $custom[ $op ] : array();
		};

		foreach ( $list( 'delete' ) as $mid ) {
			$mid = is_scalar( $mid ) ? (int) $mid : 0;
			$row = self::own_row( $id, $info, $mid );
			// 行そのものがもう無いなら、削除済みとして成功にする（削除の応答が届かなかったあとの、同じ削除の再試行。
			// エラーにすると、画面は削除待ちを残して保存のたびに失敗し続ける）。
			// 行が残っている場合（ほかの投稿の行・この画面で扱わない行）は、これまでどおり拒否する
			if ( ! $row && $mid > 0 && ! get_metadata_by_mid( 'post', $mid ) ) {
				continue;
			}
			$error = $row ? self::delete_row( $id, $mid, $row ) : self::message( 'not_found' );
			if ( '' !== $error ) {
				$errors[] = array( 'op' => 'delete', 'message' => $error, 'meta_id' => $mid );
				continue;
			}
			++$saved;
		}

		foreach ( $list( 'update' ) as $item ) {
			$mid   = is_array( $item ) && isset( $item['meta_id'] ) && is_scalar( $item['meta_id'] ) ? (int) $item['meta_id'] : 0;
			$error = self::update_row( $id, $info, $mid, $item );
			if ( '' !== $error ) {
				$errors[] = array( 'op' => 'update', 'message' => $error, 'meta_id' => $mid );
				continue;
			}
			++$saved;
		}

		foreach ( array_values( $list( 'add' ) ) as $index => $item ) {
			$mid = self::add_row( $id, $info, $item );
			if ( ! is_int( $mid ) ) {
				$errors[] = array( 'op' => 'add', 'message' => $mid, 'index' => $index );
				continue;
			}
			// 追加した行の meta_id（画面側で、保存中にさらに編集された追加行を、この行の更新として扱うため）
			$added[] = array( 'index' => $index, 'meta_id' => $mid );
			++$saved;
		}
		return array( $errors, $saved, $added );
	}

	/**
	 * 保存。項目ごとに検証し、不正な値はその項目のエラーとして返す（ほかの項目は保存する）。
	 *
	 * @param \WP_REST_Request $req リクエスト。
	 */
	public static function save( $req ) {
		$post = get_post( (int) $req['id'] );
		$id   = $post->ID;
		$info = self::describe( $post );

		list( $acf_errors, $acf_saved )          = self::save_acf( $id, $info, $req['acf'] );
		list( $meta_errors, $meta_saved )        = self::save_meta( $id, $info, $req['meta'] );
		list( $row_errors, $rows_saved, $added ) = self::save_rows( $id, $info, $req['custom'] );

		// 保存後の値を読み直して返す
		$fresh             = self::describe( get_post( $id ) );
		$out               = $fresh['response'];
		$out['saved']      = $acf_saved + $meta_saved + $rows_saved;
		$out['added']      = $added;
		$out['errors']     = array(
			'acf'    => (object) $acf_errors,
			'meta'   => (object) $meta_errors,
			'custom' => $row_errors,
		);
		$out['has_errors'] = (bool) ( $acf_errors || $meta_errors || $row_errors );
		return rest_ensure_response( $out );
	}
}
