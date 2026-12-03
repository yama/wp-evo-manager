=== WP Evo Manager ===
Contributors: wp-evo-manager
Tags: admin, page tree, cms, modx, admin ui
Requires at least: 7.0
Tested up to: 7.1
Requires PHP: 8.3
Stable tag: 0.2.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/old-licenses/gpl-2.0.html

A tree-based admin screen inspired by MODX Evolution: a content tree on the left and the edit pane on the right.

== Description ==

WP Evo Manager adds an alternative admin screen that brings the workflow of MODX Evolution (Japanese edition) to WordPress. It uses only WordPress APIs, permissions and data, and does not modify WordPress core.

* A content tree on the left and the edit or list pane on the right
* Pages are shown as a real tree. Posts and custom post types are placed in the tree as well
* Drag and drop to reorder or change the parent, and a context menu to create, edit, duplicate or delete
* Select several items in the tree (Ctrl/Cmd+click, Shift+click, or a selection mode for touch screens) to publish, unpublish, trash or move them at once, each with undo
* Keyboard operation: arrow keys, Enter, Space, Shift+F10 and Delete in the tree, and shortcuts to jump to the search box (/), the tree (Alt+T), the main pane (Alt+M) or new content (Alt+N). Press ? for the list
* Switch the content editor between rich text (TinyMCE) and plain HTML (CodeMirror)
* Edit lock: while someone is editing a piece of content, others see who it is and can take over or just view it. It works together with the standard editor and the block editor, and the tree and lists mark content that is being edited
* Edit custom fields on the edit screen: Advanced Custom Fields fields (common field types), registered post meta and the classic custom fields
* An overview of field definitions (ACF field groups with their location rules in plain sentences, and registered post meta)
* A field group editor for ACF: create, edit, duplicate, and trash field groups without opening ACF's own screens. It saves through ACF's API, so the data is the same as ACF's; field types it cannot edit (such as repeaters) are kept untouched
* Schedule an unpublish date for published content: at that time it automatically returns to draft, becomes private or moves to the trash
* The rich text editor uses the theme's editor styles; you can add stylesheets from your own site and define style formats (classes) for the toolbar
* Revisions, media, users, taxonomies, plugins, themes and settings in the same interface
* Reusable HTML snippets as shortcodes, with attributes (no PHP code is executed)
* Menus and lists built from the tree: the `[wpem_menu]` shortcode outputs a nested menu that follows the page tree (with per-page "Show in menus" and "Menu title" settings), and `[wpem_list]` lists child pages or posts with sorting, taxonomy filters, pagination and item templates
* Quick edit from the front end without leaving the page
* An activity log: who created, edited, published, trashed, restored, deleted or moved content and when, with filters, a per-item history and a "recently edited by you" list
* Take the site offline for maintenance: visitors get an HTTP 503 response with a message or a page of your choice, while editors keep seeing the site
* Link pages (like MODX weblinks): a page in the tree that redirects to an external URL or another page, so menus point to the target
* A home screen with cards that your site's code can extend: register cards (key figures, bar lists, tables, item lists or HTML) and banners from a mu-plugin, theme or plugin, each with its own capability and cache, loaded in parallel
* Switch back to the standard WordPress admin at any time

The user interface is in English and comes with a Japanese translation. This is a beta release (before 1.0): settings and behavior may still change between versions.

== Frequently Asked Questions ==

= How do I get back to the standard admin if something goes wrong? =

1. Open /wp-admin/?wpem=classic to switch the current user back to the standard admin.
2. Add `define( 'WPEM_DISABLE', true );` to wp-config.php to disable the plugin for all users.
3. If you cannot reach the admin at all, rename or delete the folder wp-content/plugins/wp-evo-manager. The plugin does not change your content or other plugins' settings, so only its display settings are lost (the activity log table stays in the database until you delete the plugin from the Plugins screen).

If the Evo admin screen fails to start, a link back to the standard admin is shown automatically.

= What does "Site status: Offline" do? =

Visitors who are not logged in (and logged-in users who cannot edit posts) get an HTTP 503 response with a `Retry-After` header and either a short message or a page you choose, shown with your theme. Feeds, sitemaps and the REST API return 503 as well. The admin screens, the login screen, admin-ajax, WP-Cron, XML-RPC and robots.txt are not blocked. If you use a page cache, clear it when you change the status. Adding `define( 'WPEM_DISABLE', true );` to wp-config.php also brings the site back online.

= What is a link page? =

A page with "This page is a link" turned on redirects visitors to the URL or page you choose (302 by default, 301 if you prefer), and its permalink becomes the target, so page menus and page lists link to the target directly. The page content is kept in the database and is shown again when you turn the link off. The link settings are stored as post meta and are kept on uninstall; without the plugin the page is shown as a normal page.

= What happens to my shortcodes if I remove the plugin? =

Shortcodes created on the Parts (部品) screen are expanded by this plugin. If the plugin is deactivated or removed, the text `[name]` is shown as is in your content. Their definitions are kept on uninstall, so reinstalling the plugin restores them.

= What does the activity log store, and how do I turn it off? =

See the Privacy section below. To stop recording, open Settings > Evo Manager and uncheck "Record activity".

== Privacy ==

This plugin does not send any data to external services.

The activity log is stored in your own database, in the table `{prefix}wpem_log`. For each action (content created, updated, published, unpublished, scheduled, made private, trashed, restored, deleted or moved, and successful logins of users who can use the admin screen) it stores the date and time, the ID of the user who performed it, the type and ID of the item, the title of the item at that time, and small details such as the previous and new status or parent.

* IP addresses and user agents are not stored.
* Entries are removed after 90 days, and only the latest 5,000 entries are kept.
* Recording can be turned off under Settings > Evo Manager ("Record activity"). Existing entries are then removed as they expire.
* Entries about content are shown only to users who performed the action or who can edit that content. Login entries and entries about deleted content are shown only to users who can list users (administrators).
* Deleting the plugin from the Plugins screen removes the table, the plugin's options and its scheduled cleanup event.

== Credits ==

The tree, state colors, button bar and context menu follow the design of MODX Evolution Japanese edition (GPL v2). See CREDITS.md in the source repository for details.

== Changelog ==

= 0.2.0 =
The first release after the proof of concept. It is still a beta (before 1.0).

* Requires WordPress 7.0 or later and PHP 8.3 or later.
* New: edit lock (protects content that another user is editing, also against the standard editor and the block editor). The tree and lists mark content being edited, and an edit screen left idle releases its lock.
* New: the home screen can be extended from your site's code (cards and banners), and Settings lets you show, hide and reorder the cards and edit announcements. New built-in cards: "Your usual folders" and "Error log" (administrators only).
* New in the tree: an "Auto expand/collapse" switch, a button that expands the tree to the item open on the right, "Empty trash" for each content type, and "View on site" in the menu of a content type heading.
* Faster tree search: title matches come first, with counts, and long results continue in the list screen.
* Optional ordering with gaps between values, so moving an item rewrites only that item (off by default).
* Fixed: selecting a parent and its child and moving them to the trash now trashes all of them.
* Fixed: accessibility issues found with axe-core (names and roles for screen readers, contrast).
* Fixed: the REST API returns 404 for a post ID that does not exist, in every route that takes a post ID.
* Checked with 10,000 pages and 10,000 posts, and on multisite.
* Internal: the tree, the edit screen, the settings and the styles were reorganized without changing behavior, and PHP coding standards checks were added.

= 0.1.0 =
* Proof of concept.
