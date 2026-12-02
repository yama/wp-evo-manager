/**
 * フィールドグループの編集画面（screens/FieldGroupEdit.jsx）の、画面に依らない部分。
 *   - 応答（/wpem/v1/elements/fields/{key}）と、入力中の値（フォーム）・送信する値の行き来
 *   - 項目の種類ごとの設定の一覧（入力欄の種類・名前・説明）と、新しい項目の既定値
 *   - ラベルから名前（半角の英小文字・数字・アンダースコア）を作る
 * どの設定を編集できるかは、サーバー（Rest_Field_Groups::settings_spec()）と合わせてある。
 */
const { __ } = window.wp.i18n;

let serial = 0;
/** 画面の中だけで使う、新しい項目・条件の識別子 */
export const nextId = (prefix) => `${prefix}-${Date.now().toString(36)}-${++serial}`;

/** ラベルから名前を作る（英数字以外はアンダースコアにする。日本語だけのラベルからは作れないので空になる） */
export function slugify(label) {
  return String(label || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

/** 名前に使える文字か */
export const validName = (name) => /^[a-z0-9_]+$/.test(name || '');

/** 日付・日時・時刻の形式の候補（PHP の date() の書式）と、その表示例 */
const FORMAT_PRESETS = {
  date_picker: [
    ['Y-m-d', '2026-12-02'],
    ['Y/m/d', '2026/12/02'],
    ['Y年n月j日', '2026年12月2日'],
    ['d/m/Y', '02/12/2026'],
    ['m/d/Y', '12/02/2026'],
    ['F j, Y', 'December 2, 2026'],
    ['Ymd', '20261202'],
  ],
  date_time_picker: [
    ['Y-m-d H:i:s', '2026-12-02 14:30:00'],
    ['Y/m/d H:i', '2026/12/02 14:30'],
    ['Y年n月j日 H:i', '2026年12月2日 14:30'],
    ['d/m/Y g:i a', '02/12/2026 2:30 pm'],
    ['m/d/Y g:i a', '12/02/2026 2:30 pm'],
    ['F j, Y g:i a', 'December 2, 2026 2:30 pm'],
  ],
  time_picker: [
    ['H:i:s', '14:30:00'],
    ['H:i', '14:30'],
    ['g:i a', '2:30 pm'],
  ],
};

/** 形式の選択肢（いまの値が候補に無ければ、その値も選択肢に足す） */
function formatOptions(type, current) {
  const presets = FORMAT_PRESETS[type] || [];
  const options = presets.map(([value, example]) => ({ value, label: `${example}  (${value})` }));
  if (current && !presets.some(([value]) => value === current)) options.push({ value: current, label: current });
  return options;
}

/**
 * 種類ごとの設定の一覧。control: text / number / textarea / check / select。
 * @param {string} type 項目の種類
 * @param {object} settings いまの設定（選択肢に、いまの値を足すために使う）
 */
export function settingDefs(type, settings = {}) {
  const defaultValue = { name: 'default_value', control: 'text', label: __('Default value', 'wp-evo-manager'), help: __('Used while nothing has been entered yet.', 'wp-evo-manager') };
  const placeholder = { name: 'placeholder', control: 'text', label: __('Placeholder', 'wp-evo-manager'), help: __('Grey hint text shown inside the input while it is empty.', 'wp-evo-manager') };
  const maxlength = { name: 'maxlength', control: 'number', min: 0, label: __('Character limit', 'wp-evo-manager'), help: __('Leave blank for no limit.', 'wp-evo-manager') };
  const choices = {
    name: 'choices',
    control: 'textarea',
    rows: 5,
    label: __('Choices', 'wp-evo-manager'),
    help: __('One per line. To save a value that differs from what is shown, write “value : label”, for example “red : Red”.', 'wp-evo-manager'),
  };
  const defaultChoice = { name: 'default_value', control: 'text', label: __('Default value', 'wp-evo-manager'), help: __('Enter the value of one of the choices. Leave blank for none.', 'wp-evo-manager') };
  const defaultChoices = { name: 'default_value', control: 'textarea', rows: 2, label: __('Default values', 'wp-evo-manager'), help: __('Enter the values of the choices that start selected, one per line. Leave blank for none.', 'wp-evo-manager') };
  const returnHelp = __('What the theme receives from get_field().', 'wp-evo-manager');
  switch (type) {
    case 'text':
      return [defaultValue, placeholder, maxlength];
    case 'textarea':
      return [
        { ...defaultValue, control: 'textarea', rows: 3 },
        placeholder,
        maxlength,
        { name: 'rows', control: 'number', min: 1, label: __('Rows', 'wp-evo-manager'), help: __('Height of the input, in lines. Leave blank for the standard height.', 'wp-evo-manager') },
      ];
    case 'number':
      return [
        { ...defaultValue, control: 'number' },
        placeholder,
        { name: 'min', control: 'number', label: __('Minimum', 'wp-evo-manager') },
        { name: 'max', control: 'number', label: __('Maximum', 'wp-evo-manager') },
        { name: 'step', control: 'number', label: __('Step', 'wp-evo-manager'), help: __('How much the value goes up or down at a time, such as 1 or 0.1. Leave blank for 1.', 'wp-evo-manager') },
      ];
    case 'email':
    case 'url':
      return [defaultValue, placeholder];
    case 'select':
      return [choices, { name: 'multiple', control: 'check', label: __('Allow choosing more than one', 'wp-evo-manager') }, settings.multiple ? defaultChoices : defaultChoice];
    case 'checkbox':
      return [choices, defaultChoices];
    case 'radio':
    case 'button_group':
      return [choices, defaultChoice];
    case 'true_false':
      return [
        { name: 'message', control: 'text', label: __('Text beside the checkbox', 'wp-evo-manager'), help: __('For example “Show on the top page”.', 'wp-evo-manager') },
        { name: 'default_value', control: 'check', label: __('Checked by default', 'wp-evo-manager') },
        { name: 'ui', control: 'check', label: __('Show as an on/off switch (on WordPress’s standard edit screen)', 'wp-evo-manager') },
      ];
    case 'date_picker':
    case 'date_time_picker':
    case 'time_picker':
      return [
        {
          name: 'display_format',
          control: 'select',
          options: formatOptions(type, settings.display_format),
          label: __('Display format', 'wp-evo-manager'),
          help: __('How the value looks on WordPress’s standard edit screen. In this admin screen, the browser’s own date and time input is used.', 'wp-evo-manager'),
        },
        { name: 'return_format', control: 'select', options: formatOptions(type, settings.return_format), label: __('Return format', 'wp-evo-manager'), help: returnHelp },
      ];
    case 'color_picker':
      return [
        { ...defaultValue, help: __('A color code such as #1d6fa5.', 'wp-evo-manager') },
        { name: 'enable_opacity', control: 'check', label: __('Allow transparent colors', 'wp-evo-manager') },
      ];
    case 'wysiwyg':
      return [{ ...defaultValue, control: 'textarea', rows: 3 }];
    case 'image':
    case 'file':
      return [
        {
          name: 'return_format',
          control: 'select',
          options: [
            { value: 'array', label: __('Details of the file (array)', 'wp-evo-manager') },
            { value: 'url', label: __('URL of the file', 'wp-evo-manager') },
            { value: 'id', label: __('ID of the file', 'wp-evo-manager') },
          ],
          label: __('Return format', 'wp-evo-manager'),
          help: returnHelp,
        },
        {
          name: 'library',
          control: 'select',
          options: [
            { value: 'all', label: __('All files in the media library', 'wp-evo-manager') },
            { value: 'uploadedTo', label: __('Only files uploaded to that content', 'wp-evo-manager') },
          ],
          label: __('Files to choose from', 'wp-evo-manager'),
        },
        { name: 'mime_types', control: 'text', label: __('Allowed file types', 'wp-evo-manager'), help: __('Extensions separated by commas, such as “jpg, png”. Leave blank to allow every type.', 'wp-evo-manager') },
      ];
    case 'tab':
      return [
        {
          name: 'placement',
          control: 'select',
          options: [
            { value: 'top', label: __('Above the fields', 'wp-evo-manager') },
            { value: 'left', label: __('To the left of the fields', 'wp-evo-manager') },
          ],
          label: __('Where the tabs go', 'wp-evo-manager'),
          help: __('Used on WordPress’s standard edit screen. In this admin screen, a tab becomes a heading.', 'wp-evo-manager'),
        },
        { name: 'endpoint', control: 'check', label: __('Start a new row of tabs here', 'wp-evo-manager') },
      ];
    case 'accordion':
      return [
        { name: 'open', control: 'check', label: __('Open when the edit screen is opened', 'wp-evo-manager') },
        { name: 'multi_expand', control: 'check', label: __('Let other sections stay open while this one is open', 'wp-evo-manager') },
        { name: 'endpoint', control: 'check', label: __('Only end the previous section here (no heading of its own)', 'wp-evo-manager') },
      ];
    case 'message':
      return [{ name: 'message', control: 'textarea', rows: 4, label: __('Text', 'wp-evo-manager'), help: __('Shown on the edit screen as an explanation. It does not save any value.', 'wp-evo-manager') }];
    default:
      return [];
  }
}

/** 新しい項目の、種類ごとの設定の既定値 */
export function defaultSettings(type, dateFormats = {}) {
  const format = dateFormats[type] || '';
  switch (type) {
    case 'text':
      return { default_value: '', placeholder: '', maxlength: '' };
    case 'textarea':
      return { default_value: '', placeholder: '', maxlength: '', rows: '' };
    case 'number':
      return { default_value: '', placeholder: '', min: '', max: '', step: '' };
    case 'email':
    case 'url':
      return { default_value: '', placeholder: '' };
    case 'select':
      return { choices: '', multiple: false, default_value: '' };
    case 'checkbox':
    case 'radio':
    case 'button_group':
      return { choices: '', default_value: '' };
    case 'true_false':
      return { message: '', default_value: false, ui: false };
    case 'date_picker':
    case 'date_time_picker':
    case 'time_picker':
      return { display_format: format, return_format: format };
    case 'color_picker':
      return { default_value: '', enable_opacity: false };
    case 'wysiwyg':
      return { default_value: '' };
    case 'image':
    case 'file':
      return { return_format: 'array', library: 'all', mime_types: '' };
    case 'tab':
      return { placement: 'top', endpoint: false };
    case 'accordion':
      return { open: false, multi_expand: false, endpoint: false };
    case 'message':
      return { message: '' };
    default:
      return {};
  }
}

/** 種類を変えたときの設定: 新しい種類の既定値に、そのまま使える設定（選択肢・入力欄の中の説明・ファイルの種類など）だけを引き継ぐ */
export function settingsForType(type, previous, dateFormats) {
  const next = defaultSettings(type, dateFormats);
  Object.keys(next).forEach((k) => {
    if (k !== 'default_value' && k !== 'display_format' && k !== 'return_format' && previous && typeof previous[k] === typeof next[k]) next[k] = previous[k];
  });
  return next;
}

/** 新しい項目 */
export function newField(type, dateFormats) {
  return {
    uid: nextId('new'),
    key: '',
    supported: true,
    label: '',
    name: '',
    autoName: true,
    type,
    typeLabel: '',
    instructions: '',
    required: false,
    settings: defaultSettings(type, dateFormats),
    originalName: '',
    valueCount: 0,
    subCount: 0,
  };
}

/** 応答の条件 → フォームの条件（当画面で編集できない条件は fixed にして、文にするためのラベルを持っておく） */
function toRule(rule) {
  return {
    id: nextId('rule'),
    param: rule.param,
    operator: rule.operator,
    value: rule.value,
    fixed: !rule.editable,
    labels: { param_label: rule.param_label, operator_label: rule.operator_label, value_label: rule.value_label },
  };
}

/** 新しい条件（その種類の最初の候補を値にする） */
export function newRule(options, param) {
  const params = options.location.params;
  const p = params.find((x) => x.param === param) || params[0];
  return { id: nextId('rule'), param: p ? p.param : '', operator: '==', value: p && p.choices[0] ? p.choices[0].value : '', fixed: false, labels: null };
}

/** 新規作成のフォーム */
export function emptyForm(options) {
  return {
    title: '',
    active: true,
    description: '',
    position: 'normal',
    menu_order: '0',
    label_placement: 'top',
    instruction_placement: 'label',
    location: [[newRule(options, 'post_type')]],
    fields: [],
    deleted: [],
  };
}

/** 応答 → フォーム */
export function toForm(group) {
  return {
    title: group.title,
    active: group.active,
    description: group.description,
    position: group.position,
    menu_order: String(group.menu_order),
    label_placement: group.label_placement,
    instruction_placement: group.instruction_placement,
    location: group.location.map((and) => and.map(toRule)),
    fields: group.fields.map((f) => ({
      uid: f.key,
      key: f.key,
      supported: f.supported,
      label: f.label,
      name: f.name,
      autoName: false,
      type: f.type,
      typeLabel: f.type_label,
      instructions: f.instructions,
      required: f.required,
      settings: { ...f.settings },
      originalName: f.layout ? '' : f.name,
      valueCount: f.value_count,
      subCount: f.sub_count,
      // 選択肢にグループ（optgroup）がある。種類を変えない限り、選択肢は保存されているままにする（当画面では書けない）
      groupedChoices: !!f.grouped_choices,
      originalType: f.type,
    })),
    deleted: [],
  };
}

/** フォーム → 送信する値。当画面で編集できない種類の項目は、キーだけを送る（並び順だけが保存される） */
export function toPayload(form, modified, confirmRename) {
  return {
    title: form.title,
    active: form.active,
    description: form.description,
    position: form.position,
    menu_order: /^\d+$/.test(String(form.menu_order).trim()) ? parseInt(form.menu_order, 10) : form.menu_order,
    label_placement: form.label_placement,
    instruction_placement: form.instruction_placement,
    modified: modified || '',
    location: form.location.map((and) => and.map(({ param, operator, value }) => ({ param, operator, value }))).filter((and) => and.length),
    fields: form.fields.map((f) =>
      f.supported
        ? { key: f.key, ref: f.uid, label: f.label, name: f.name, type: f.type, instructions: f.instructions, required: f.required, settings: f.settings, ...(!f.key && f.copyOf ? { copy_of: f.copyOf } : {}) }
        : { key: f.key }
    ),
    delete: form.deleted,
    confirm_rename: confirmRename || [],
  };
}

/** 条件に、文にするためのラベルを付ける（一覧の locationSentence() に渡す形） */
export function labeledRule(rule, options) {
  if (rule.fixed && rule.labels) return { ...rule, ...rule.labels };
  const p = options.location.params.find((x) => x.param === rule.param);
  const c = p && p.choices.find((x) => x.value === rule.value);
  return { ...rule, param_label: p ? p.label : rule.param, operator_label: rule.operator, value_label: c ? c.label.replace(/^[-\s]+/, '') : rule.value };
}

/** 複製した項目の名前（同じグループの中で重ならないようにする） */
export function copyName(name, fields) {
  if (!name) return '';
  const used = new Set(fields.map((f) => f.name));
  let candidate = `${name}_copy`;
  for (let i = 2; used.has(candidate); i++) candidate = `${name}_copy${i}`;
  return candidate;
}
