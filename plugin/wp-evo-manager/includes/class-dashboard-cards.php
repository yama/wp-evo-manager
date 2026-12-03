<?php
/**
 * 最初から入れるホームのカードのうち、サーバーでデータを作るもの（いつものフォルダ・エラーの記録）。
 *
 * どちらも、サイトのコードと同じ wpem_register_dashboard_widget() の仕組み（Dashboard::register()）で登録し、
 * 表（table）の型でデータを返す。画面の側に専用の表示は持たない（文字はすべて画面がエスケープして出す）。
 * 説明は docs/dashboard.md。
 *
 * @package WpEvoManager
 */

namespace WpEvoManager;

defined( 'ABSPATH' ) || exit;

/**
 * 組み込みのカード（サーバーでデータを作るもの）。
 */
class Dashboard_Cards {

	/** カードのデータを持っておく秒数（どちらのカードも 10 分）。 */
	const CACHE_SECONDS = 10 * MINUTE_IN_SECONDS;

	/** いつものフォルダ: カードの ID（登録と、キャッシュを消すところで使う）。 */
	const FOLDER_WIDGET = 'usual-folders';

	/** いつものフォルダ: 数える期間（日）。操作の記録を残す日数（それより前の記録はない）。 */
	const FOLDER_DAYS = Activity_Log::KEEP_DAYS;

	/** いつものフォルダ: 出す数。 */
	const FOLDER_LIMIT = 6;

	/** いつものフォルダ: 数える操作（編集・作成。ゴミ箱・移動などは数えない）。 */
	const FOLDER_ACTIONS = array( 'created', 'updated', 'published' );

	/**
	 * いつものフォルダ: キャッシュを消す操作。数える操作のほか、親・状態が変わってフォルダの並びや件数が変わるもの
	 * （移動・ゴミ箱・復元・削除）。
	 */
	const FOLDER_FLUSH_ACTIONS = array( ...self::FOLDER_ACTIONS, 'moved', 'trashed', 'restored', 'deleted' );

	/** エラーの記録: ログの末尾から読む大きさ（バイト。2MB）。 */
	const ERROR_LOG_BYTES = 2 * MB_IN_BYTES;

	/** エラーの記録: 数える期間（日）。 */
	const ERROR_DAYS = 7;

	/** エラーの記録: 出す数。 */
	const ERROR_LIMIT = 20;

	/** エラーの記録: メッセージを出す長さの上限（文字数）。 */
	const ERROR_TEXT_MAX = 300;

	/**
	 * カードを登録する（Dashboard::register_builtin() から、wpem_dashboard_setup の前に呼ぶ）。
	 */
	public static function register() {
		Dashboard::register( self::FOLDER_WIDGET, array(
			'title'      => __( 'Your usual folders', 'wp-evo-manager' ),
			'note'       => __( 'Where you edited in the last 90 days', 'wp-evo-manager' ),
			'icon'       => 'category',
			'capability' => 'edit_posts',
			'column'     => 'main',
			'priority'   => 45,
			'cache'      => self::CACHE_SECONDS,
			'per_user'   => true,
			'callback'   => array( __CLASS__, 'usual_folders' ),
		) );
		// サーバーのエラーログはサイトをまたいだ内容を含むので、マルチサイトではネットワークの管理者だけに見せる
		Dashboard::register( 'error-log', array(
			'title'      => __( 'Error log', 'wp-evo-manager' ),
			'note'       => is_multisite() ? __( 'Network administrators only · last 7 days', 'wp-evo-manager' ) : __( 'Administrators only · last 7 days', 'wp-evo-manager' ),
			'icon'       => 'warning',
			'capability' => is_multisite() ? 'manage_network_options' : 'manage_options',
			'column'     => 'side',
			'priority'   => 65,
			'cache'      => self::CACHE_SECONDS,
			'callback'   => array( __CLASS__, 'error_log' ),
		) );
	}

	/**
	 * callback が組み込みのカード（このクラス）のものか。Dashboard が Dashboard_Plain_Text の印を受け付けるかの判断に使う
	 * （同じ ID をサイトのコードが登録し直したときは、そのカードの callback なので受け付けない）。
	 *
	 * @param mixed $callback 登録された callback。
	 */
	public static function owns( $callback ) {
		return is_array( $callback ) && isset( $callback[0] ) && __CLASS__ === $callback[0];
	}

	/* ===== いつものフォルダ ===== */

	/**
	 * 操作の記録を 1 件足したとき（Activity_Log::add() から）。いつものフォルダの中身が変わる操作（FOLDER_FLUSH_ACTIONS）なら、
	 * そのユーザーのカードのキャッシュを消す（編集してホームに戻ったときに、10 分待たずに出す）。
	 * 一括の操作で記録が続いても、消すのは 1 リクエストでユーザーごとに 1 回だけ。
	 *
	 * @param string $action      操作。
	 * @param string $object_type 対象の種類。
	 * @param int    $user_id     操作したユーザー。
	 */
	public static function on_activity( $action, $object_type, $user_id ) {
		static $flushed = array();
		$user_id = (int) $user_id;
		if ( 'post' !== $object_type || ! $user_id || isset( $flushed[ $user_id ] ) || ! in_array( $action, self::FOLDER_FLUSH_ACTIONS, true ) ) {
			return;
		}
		$flushed[ $user_id ] = true;
		Dashboard::flush_user_cache( self::FOLDER_WIDGET, $user_id );
	}

	/**
	 * いまのユーザーが直近 FOLDER_DAYS 日に編集・作成したコンテンツを、（種類, 親）ごとに数えて多い順に FOLDER_LIMIT 件。
	 * 記録を止めている・記録がないときは null（カードを出さない）。
	 *
	 * @return array|null
	 */
	public static function usual_folders() {
		if ( ! Activity_Log::is_enabled() ) {
			return null;
		}
		$rows = array();
		foreach ( self::folder_groups() as $g ) {
			$row = self::folder_row( $g['type'], $g['parent'], $g['n'] );
			if ( null === $row ) {
				continue;
			}
			$rows[] = $row;
			if ( count( $rows ) >= self::FOLDER_LIMIT ) {
				break;
			}
		}
		if ( ! $rows ) {
			return null;
		}
		return array(
			'table' => array(
				'columns' => array( __( 'Folder', 'wp-evo-manager' ), __( 'Type', 'wp-evo-manager' ), __( 'Edited items', 'wp-evo-manager' ), '', '' ),
				'rows'    => $rows,
			),
		);
	}

	/**
	 * いまのユーザーが直近 FOLDER_DAYS 日に数える操作（FOLDER_ACTIONS）をしたコンテンツの数を、（種類, 親）ごとに。
	 * 階層のない種類（投稿など）は親を持たないものとして、種類ごとにまとめる。
	 *
	 * @return array[] array( type => 投稿タイプのオブジェクト, parent => 親の ID, n => 数, last => 最後の日時 ) の、数の多い順（同じなら新しい順）。
	 */
	private static function folder_groups() {
		global $wpdb;
		$types = array_values( array_filter( get_post_types( array(), 'names' ), array( Mode::class, 'is_supported_post_type' ) ) );
		if ( ! $types ) {
			return array();
		}
		$type_ph   = implode( ',', array_fill( 0, count( $types ), '%s' ) );
		$action_ph = implode( ',', array_fill( 0, count( self::FOLDER_ACTIONS ), '%s' ) );
		// 日時の列は関数を通さずに範囲で比べる（created_at の索引が使える）
		$since = gmdate( 'Y-m-d H:i:s', time() - self::FOLDER_DAYS * DAY_IN_SECONDS );
		// 当プラグインのテーブルの読み取り（結果はカードのキャッシュ（CACHE_SECONDS）に持つ）。値はすべてプレースホルダーで渡す
		// （IN の %s は投稿タイプ・操作の数だけ並べたもの）
		// 件数で切らない: 親が消えた・ゴミ箱・編集できないものは folder_row() で除くので、先に切ると、出せるフォルダがあってもカードが出ないことがある
		// （行は自分がさわった（種類, 親）の数だけで、結果はキャッシュに持つ）
		// phpcs:disable WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- 当プラグインのテーブル（WordPress の API では扱えない）の読み取り（結果はカードのキャッシュに持つ）。IN (...) のプレースホルダーを件数に応じて組み立てている（値はすべて prepare() で渡す）
		$rows = $wpdb->get_results( $wpdb->prepare(
			"SELECT p.post_type, p.post_parent, COUNT(DISTINCT l.object_id) AS n, MAX(l.created_at) AS last_at FROM %i l INNER JOIN %i p ON p.ID = l.object_id WHERE l.user_id = %d AND l.created_at >= %s AND l.object_type = %s AND l.action IN ({$action_ph}) AND p.post_status NOT IN (%s, %s) AND p.post_type IN ({$type_ph}) GROUP BY p.post_type, p.post_parent ORDER BY n DESC, last_at DESC",
			array_merge( array( Activity_Log::table(), $wpdb->posts, get_current_user_id(), $since, 'post' ), self::FOLDER_ACTIONS, array( 'trash', 'auto-draft' ), $types )
		) );
		// phpcs:enable
		if ( ! $rows ) {
			return array();
		}

		$groups = array();
		foreach ( $rows as $row ) {
			$obj = get_post_type_object( $row->post_type );
			if ( ! $obj ) {
				continue;
			}
			$parent = $obj->hierarchical ? (int) $row->post_parent : 0;
			$key    = $row->post_type . '|' . $parent;
			if ( ! isset( $groups[ $key ] ) ) {
				$groups[ $key ] = array( 'type' => $obj, 'parent' => $parent, 'n' => 0, 'last' => $row->last_at );
			}
			$groups[ $key ]['n']   += (int) $row->n;
			$groups[ $key ]['last'] = max( $groups[ $key ]['last'], $row->last_at );
		}
		uasort( $groups, function ( $a, $b ) {
			return $a['n'] === $b['n'] ? strcmp( $b['last'], $a['last'] ) : $b['n'] - $a['n'];
		} );
		return $groups;
	}

	/**
	 * いつものフォルダの表の 1 行（名前・種類・数・「新規作成」・「一覧」）。出さないもの（親が消えた・ゴミ箱にある・編集できない）は null。
	 * 親がトップ（0）のものは、ツリーの種類の見出しと同じく、リンクに parent を付けない（一覧はその種類のすべて、新規作成はトップに作る）。
	 *
	 * @param \WP_Post_Type $obj    種類。
	 * @param int           $parent 親の ID（トップは 0）。
	 * @param int           $n      数。
	 * @return array|null
	 */
	private static function folder_row( $obj, $parent, $n ) {
		if ( $parent ) {
			$post = get_post( $parent );
			if ( ! $post || 'trash' === $post->post_status || ! current_user_can( 'edit_post', $parent ) ) {
				return null;
			}
			$title = '' === trim( $post->post_title ) ? __( '(no title)', 'wp-evo-manager' ) : $post->post_title;
			$query = '?parent=' . $parent;
		} else {
			if ( ! current_user_can( $obj->cap->edit_posts ) ) {
				return null;
			}
			// 階層のある種類は「（ルート）」（ツリーで親を選ぶときの名前）、ない種類は種類の名前
			$title = $obj->hierarchical ? __( '(Root)', 'wp-evo-manager' ) : $obj->labels->name;
			$query = '';
		}
		$list = '#/list/' . $obj->name . $query;
		return array(
			array( 'text' => $title, 'href' => $list ),
			$obj->labels->name,
			$n,
			current_user_can( $obj->cap->create_posts ) ? array( 'text' => __( 'Create new', 'wp-evo-manager' ), 'href' => '#/new/' . $obj->name . $query ) : '',
			array( 'text' => __( 'List', 'wp-evo-manager' ), 'href' => $list ),
		);
	}

	/* ===== エラーの記録 ===== */

	/**
	 * PHP のエラーログのファイル（WordPress の wp_debug_mode() と同じ決め方）。決まらなければ ''。
	 *
	 * @return string
	 */
	public static function error_log_path() {
		$path = '';
		// wp_debug_mode() と同じく、WP_DEBUG_LOG は WP_DEBUG がオンのときだけ効く（オフなら PHP の error_log を見る）
		if ( defined( 'WP_DEBUG' ) && WP_DEBUG && defined( 'WP_DEBUG_LOG' ) && WP_DEBUG_LOG ) {
			if ( in_array( strtolower( (string) WP_DEBUG_LOG ), array( 'true', '1' ), true ) ) {
				$path = WP_CONTENT_DIR . '/debug.log';
			} elseif ( is_string( WP_DEBUG_LOG ) ) {
				$path = WP_DEBUG_LOG;
			}
		}
		if ( '' === $path ) {
			$path = (string) ini_get( 'error_log' );
		}
		return $path;
	}

	/**
	 * エラーログの末尾（最大 ERROR_LOG_BYTES）から、直近 7 日の分をメッセージの形ごとに数えて多い順に。
	 * ファイルがない・読めない・該当がないときは null（カードを出さない）。
	 *
	 * @return array|null
	 */
	public static function error_log() {
		$groups = self::error_groups( self::error_log_path(), time() - self::ERROR_DAYS * DAY_IN_SECONDS );
		if ( ! $groups ) {
			return null;
		}
		$rows = array();
		foreach ( array_slice( $groups, 0, self::ERROR_LIMIT ) as $g ) {
			$rows[] = array(
				// 文面はタグを除かない（SQL の < > や URL の %xx が消えないように。画面が文字としてエスケープして出す）
				array( 'text' => new Dashboard_Plain_Text( $g['text'] ), 'state' => $g['state'] ),
				$g['count'],
				wp_date( 'Y-m-d H:i', $g['last'] ),
			);
		}
		return array(
			'table' => array(
				'columns' => array( __( 'Message', 'wp-evo-manager' ), __( 'Count', 'wp-evo-manager' ), __( 'Last seen', 'wp-evo-manager' ) ),
				'rows'    => $rows,
			),
		);
	}

	/**
	 * ログを読んで、メッセージの形ごとにまとめる。
	 *
	 * @param string $path  ログのファイル。
	 * @param int    $since これより前（UNIX 時刻）の行は数えない。
	 * @return array[] array( text, state, count, last ) の、件数の多い順（同じなら新しい順）。
	 */
	public static function error_groups( $path, $since ) {
		$text = self::read_tail( $path, self::ERROR_LOG_BYTES );
		if ( '' === $text ) {
			return array();
		}
		$groups = array();
		foreach ( preg_split( '/\r\n|\r|\n/', $text ) as $line ) {
			// 正しくない UTF-8 のバイトは U+FFFD に。そのままだと、下の /u の置き換えが null を返して行ごと消える
			$line = Dashboard_Plain_Text::to_utf8( $line );
			// 先頭に日時のある行だけ（スタックトレースの続きの行などは数えない）。形: [03-Dec-2026 01:02:03 UTC] メッセージ
			// （タイムゾーンは America/Argentina/Buenos_Aires のような長い名前のこともある）
			if ( ! preg_match( '/^\[([^\]]{10,64})\]\s*(.+)$/', $line, $m ) ) {
				continue;
			}
			$at = self::parse_time( $m[1] );
			if ( null === $at || $at < $since ) {
				continue;
			}
			$message = self::redact_paths( trim( $m[2] ) );
			if ( '' === $message ) {
				continue;
			}
			$key = md5( self::shape( $message ) );
			if ( ! isset( $groups[ $key ] ) ) {
				$groups[ $key ] = array( 'text' => '', 'state' => '', 'count' => 0, 'last' => 0 );
			}
			++$groups[ $key ]['count'];
			if ( $at >= $groups[ $key ]['last'] ) {
				// 出すのは、いちばん新しいもの
				$groups[ $key ]['last']  = $at;
				// mb_strimwidth() は mbstring がないと使えない（WordPress の互換の関数があるのは mb_substr()・mb_strlen() だけ）
				$groups[ $key ]['text']  = mb_strlen( $message ) > self::ERROR_TEXT_MAX ? mb_substr( $message, 0, self::ERROR_TEXT_MAX - 1 ) . '…' : $message;
				$groups[ $key ]['state'] = self::severity( $message );
			}
		}
		$groups = array_values( $groups );
		usort( $groups, function ( $a, $b ) {
			return $a['count'] === $b['count'] ? $b['last'] - $a['last'] : $b['count'] - $a['count'];
		} );
		return $groups;
	}

	/**
	 * ファイルの末尾を読む（大きいログでも、読むのは $bytes まで）。途中から読んだときは、最初の切れた行を捨てる。
	 * ファイルでない（syslog・/dev/stderr など）・読めないときは ''。
	 *
	 * @param string $path  ファイル。
	 * @param int    $bytes 読む大きさの上限。
	 */
	private static function read_tail( $path, $bytes ) {
		if ( '' === $path || ! @is_file( $path ) || ! @is_readable( $path ) ) { // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- open_basedir の外では警告が出る（その警告自体がログに残らないように）
			return '';
		}
		$size = (int) @filesize( $path ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- 同上
		if ( $size <= 0 ) {
			return '';
		}
		$offset = max( 0, $size - $bytes );
		// ローカルのファイルの一部だけを読む（WP_Filesystem には、位置を指定して読む方法がない）
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents, WordPress.PHP.NoSilencedErrors.Discouraged -- ファイルの末尾の一部だけを読む（WP_Filesystem には位置を指定して読む方法がない。open_basedir の警告を出さない）
		$text = @file_get_contents( $path, false, null, $offset, $bytes );
		if ( ! is_string( $text ) || '' === $text ) {
			return '';
		}
		if ( $offset > 0 ) {
			$nl   = strpos( $text, "\n" );
			$text = false === $nl ? '' : substr( $text, $nl + 1 );
		}
		return $text;
	}

	/**
	 * ログの行の先頭の日時（PHP の error_log() の形。末尾はタイムゾーン）を UNIX 時刻に。読めなければ null。
	 *
	 * @param string $v 日時。
	 * @return int|null
	 */
	private static function parse_time( $v ) {
		// 年（4 桁）のないもの（[client 1.2.3.4] など、日時でない括弧）は読まない
		if ( ! preg_match( '/\d{4}/', $v ) ) {
			return null;
		}
		try {
			$at = new \DateTimeImmutable( $v, new \DateTimeZone( 'UTC' ) );
		} catch ( \Exception $e ) {
			return null;
		}
		return $at->getTimestamp();
	}

	/**
	 * パスが始まってよい位置（正規表現の後読み）: 行頭か、直前が空白・引用符・括弧・: = , ; のどれか。
	 * 直前がパスの文字（英数字・/・. など）のところからは始めない（/backup/var/www/html/… の途中や、URL の中のパスに当てない）。
	 */
	const PATH_START = '(?<![^\s\'"`(\[{<:=,;])';

	/**
	 * パスの続きに使う文字（空白・引用符・括弧・: = , ; などで終わる）。区切り（/ と \）は含む。
	 */
	const PATH_REST = '[^\s\'"`()\[\]{}<>:,;=*?|]';

	/**
	 * パスの 1 つの部分（フォルダ・ファイルの名前）に使う文字。PATH_REST から区切りを除いたもの。
	 */
	const PATH_PART = '[^\s\/\\\\\'"`()\[\]{}<>:,;=*?|]';

	/**
	 * メッセージの中のパスを伏せる（決まりは docs/dashboard.md の「エラーの記録」に 1 か所で書く）。
	 *
	 * 1. phar:// と file:// は、スキームを外してパスとして扱う（https:// などの URL は変えない）。
	 * 2. サイトのパス（$site_dirs）で始まるものは、サイトのルートからの相対にする（区切りは / と \ のどちらでもよい。
	 *    Windows のドライブのパスは大文字・小文字を区別しない。続きの区切りは / にそろえる）。
	 * 3. 残った絶対パス（/a/b… か C:\… の形）は伏せる: 最後の部分が拡張子のあるファイルなら …/name.ext、
	 *    フォルダ（拡張子がない・末尾が区切り）なら …/ だけ。途中のフォルダの名前は空白を含んでもよい。
	 *
	 * @param string     $message   メッセージ（正しい UTF-8）。
	 * @param array|null $site_dirs サイトのパス（フォルダ => 置き換えた後の頭）。null ならこのサイトのもの（ABSPATH・WP_CONTENT_DIR と
	 *                              それぞれの realpath()。1 回だけ作る）。テストで別のサイトのパスを渡すときに使う。
	 * @return string
	 */
	public static function redact_paths( $message, $site_dirs = null ) {
		static $own = null;
		if ( null === $site_dirs ) {
			if ( null === $own ) {
				$own = self::site_dir_patterns( self::site_dirs() );
			}
			$patterns = $own;
		} else {
			$patterns = self::site_dir_patterns( $site_dirs );
		}

		// 1. phar:// と file://（file:///C:/… は C:/…）
		$s = (string) preg_replace( '~\b(?:phar|file)://(?:/(?=[A-Za-z]:))?~i', '', (string) $message );

		// 2. サイトのパス → サイトのルートからの相対
		foreach ( $patterns as $pattern => $to ) {
			$s = (string) preg_replace_callback(
				$pattern,
				function ( $m ) use ( $to ) {
					return $to . str_replace( '\\', '/', $m[1] );
				},
				$s
			);
		}

		// 3. 残った絶対パス
		$part = self::PATH_PART;
		$dir  = "{$part}+(?: {$part}+)*"; // 途中のフォルダ（区切りが続くもの）は、1 つずつの空白を含んでよい
		return (string) preg_replace_callback(
			'~' . self::PATH_START . "(?:[A-Za-z]:[\\\\/](?:{$dir}[\\\\/])*|/(?:{$dir}/)+)({$part}*(?<!\\.))~u",
			function ( $m ) {
				return preg_match( '/\.[A-Za-z0-9]+$/', $m[1] ) ? '…/' . $m[1] : '…/';
			},
			$s
		);
	}

	/**
	 * このサイトのパス（フォルダ => 置き換えた後の頭）。wp-content はサイトのルートの外にあることもあるので別に持つ。
	 * シンボリックリンクで公開しているサイトでは、ログに実際のパス（realpath()）が出ることがあるので、それも足す。
	 *
	 * @return array<string,string>
	 */
	private static function site_dirs() {
		$out = array();
		foreach ( array( WP_CONTENT_DIR => 'wp-content/', ABSPATH => '' ) as $dir => $to ) {
			foreach ( array( $dir, realpath( $dir ) ) as $d ) {
				if ( is_string( $d ) && ! isset( $out[ $d ] ) ) {
					$out[ $d ] = $to;
				}
			}
		}
		return $out;
	}

	/**
	 * サイトのパスを、置き換えの正規表現（=> 置き換えた後の頭）にする。長いもの（奥のフォルダ）から先に当てる。
	 * 区切りは / と \ のどちらにも当て、Windows のドライブのパスは大文字・小文字を区別しない。続きのパスは $m[1]。
	 *
	 * @param array<string,string> $dirs フォルダ => 置き換えた後の頭。
	 * @return array<string,string>
	 */
	private static function site_dir_patterns( $dirs ) {
		$list = array();
		foreach ( $dirs as $dir => $to ) {
			$dir = rtrim( wp_normalize_path( (string) $dir ), '/' );
			if ( '' === $dir ) {
				continue; // ルート（/）は置き換えない
			}
			$parts = array_map(
				function ( $p ) {
					return preg_quote( $p, '~' );
				},
				explode( '/', $dir )
			);
			$flags        = preg_match( '/^[A-Za-z]:/', $dir ) ? 'ui' : 'u';
			$list[ $dir ] = array( '~' . self::PATH_START . implode( '[\\\\/]', $parts ) . '[\\\\/](' . self::PATH_REST . '*)~' . $flags, (string) $to );
		}
		uksort(
			$list,
			function ( $a, $b ) {
				return strlen( $b ) - strlen( $a );
			}
		);
		$out = array();
		foreach ( $list as $item ) {
			$out[ $item[0] ] = $item[1];
		}
		return $out;
	}

	/**
	 * メッセージの形（まとめるときの鍵）: 数・16 進・長い英数字（ID やハッシュ）をならす。
	 * サイトの中のパス（ルートからの相対にしたもの）はフォルダごと残す（別のプラグインの index.php などで起きた同じ文面のエラーは、
	 * 別のものとして数える）。サイトの外のパスは redact_paths() でファイルの名前だけ（…/name.php）になっているので、名前でまとまる。
	 *
	 * @param string $message メッセージ（パスは redact_paths() 済み）。
	 */
	public static function shape( $message ) {
		$s = preg_replace( '/0x[0-9a-f]+/i', '0x#', $message );
		$s = preg_replace( '/\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/i', '#', $s );
		$s = preg_replace( '/\d+/', '0', $s );
		return strtolower( preg_replace( '/\s+/', ' ', $s ) );
	}

	/**
	 * 重さの印（致命的なものは ng、警告は warn）。
	 *
	 * @param string $message メッセージ。
	 */
	private static function severity( $message ) {
		// 「Recoverable fatal error」も Fatal error に当たる（大文字・小文字を区別しない）
		if ( preg_match( '/\b(?:Fatal error|Parse error|Uncaught)\b/i', $message ) ) {
			return 'ng';
		}
		if ( preg_match( '/\bWarning\b/i', $message ) ) {
			return 'warn';
		}
		return '';
	}
}
