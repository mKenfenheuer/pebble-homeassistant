#include "dialogs.h"
#include "protocol.h"
#include "comm.h"
#include "theme.h"

// ---------------------------------------------------------------- Toast

static Layer *s_toast;
static AppTimer *s_toast_timer;
static char s_toast_text[64];

static void prv_toast_update(Layer *layer, GContext *g) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(g, GColorBlack);
  graphics_fill_rect(g, b, 8, GCornersAll);
  graphics_context_set_text_color(g, GColorWhite);
  graphics_draw_text(g, s_toast_text, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                     GRect(6, 2, b.size.w - 12, b.size.h - 4), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentCenter, NULL);
}

static void prv_toast_hide(void *data) {
  s_toast_timer = NULL;
  if (s_toast) {
    layer_remove_from_parent(s_toast);
    layer_destroy(s_toast);
    s_toast = NULL;
  }
}

void dialogs_toast_cancel(void) {
  if (s_toast_timer) {
    app_timer_cancel(s_toast_timer);
  }
  prv_toast_hide(NULL);
}

void dialogs_toast(const char *text, int vibrate) {
  Window *top = window_stack_get_top_window();
  if (!top) {
    return;
  }
  if (s_toast_timer) {
    app_timer_cancel(s_toast_timer);
  }
  prv_toast_hide(NULL);
  strncpy(s_toast_text, text, sizeof(s_toast_text) - 1);
  Layer *root = window_get_root_layer(top);
  GRect b = layer_get_bounds(root);
  int w = b.size.w - PBL_IF_ROUND_ELSE(60, 20);
  int h = 48;
  s_toast = layer_create(GRect((b.size.w - w) / 2, b.size.h - h - PBL_IF_ROUND_ELSE(30, 10), w, h));
  layer_set_update_proc(s_toast, prv_toast_update);
  layer_add_child(root, s_toast);
  if (vibrate == 1) {
    vibes_short_pulse();
  } else if (vibrate == 2) {
    vibes_double_pulse();
  }
  s_toast_timer = app_timer_register(2500, prv_toast_hide, NULL);
}

// ---------------------------------------------------------------- Detail

static Window *s_detail_window;
static ScrollLayer *s_detail_scroll;
static TextLayer *s_detail_title;
static TextLayer *s_detail_text;
static char s_detail_title_buf[32];
static char s_detail_text_buf[512];

static void prv_detail_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect b = layer_get_bounds(root);
  int inset = PBL_IF_ROUND_ELSE(24, 6);
  s_detail_scroll = scroll_layer_create(b);
  scroll_layer_set_click_config_onto_window(s_detail_scroll, window);
  // No paging on round: a page jump leaves a mostly empty screen when the text is only a bit too long.

  s_detail_title = text_layer_create(GRect(inset, PBL_IF_ROUND_ELSE(24, 2), b.size.w - 2 * inset, 30));
  text_layer_set_font(s_detail_title, fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD));
  text_layer_set_text(s_detail_title, s_detail_title_buf);
  text_layer_set_text_alignment(s_detail_title, PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft));
  text_layer_set_text_color(s_detail_title, THEME_ACCENT);

  s_detail_text = text_layer_create(GRect(inset, PBL_IF_ROUND_ELSE(54, 32), b.size.w - 2 * inset, 2000));
  text_layer_set_font(s_detail_text, fonts_get_system_font(FONT_KEY_GOTHIC_18));
  text_layer_set_text(s_detail_text, s_detail_text_buf);
  text_layer_set_text_alignment(s_detail_text, PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft));
  GSize size = text_layer_get_content_size(s_detail_text);
  text_layer_set_size(s_detail_text, GSize(b.size.w - 2 * inset, size.h + 8));
  scroll_layer_set_content_size(s_detail_scroll, GSize(b.size.w, PBL_IF_ROUND_ELSE(54, 32) + size.h + PBL_IF_ROUND_ELSE(40, 16)));

  scroll_layer_add_child(s_detail_scroll, text_layer_get_layer(s_detail_title));
  scroll_layer_add_child(s_detail_scroll, text_layer_get_layer(s_detail_text));
  layer_add_child(root, scroll_layer_get_layer(s_detail_scroll));
}

static void prv_detail_unload(Window *window) {
  dialogs_toast_cancel();
  text_layer_destroy(s_detail_title);
  text_layer_destroy(s_detail_text);
  scroll_layer_destroy(s_detail_scroll);
  window_destroy(window);
  s_detail_window = NULL;
}

void dialogs_detail(const char *title, const char *text) {
  if (s_detail_window) {
    window_stack_remove(s_detail_window, false);
  }
  strncpy(s_detail_title_buf, title, sizeof(s_detail_title_buf) - 1);
  strncpy(s_detail_text_buf, text, sizeof(s_detail_text_buf) - 1);
  s_detail_window = window_create();
  window_set_window_handlers(s_detail_window, (WindowHandlers){
    .load = prv_detail_load,
    .unload = prv_detail_unload,
  });
  window_stack_push(s_detail_window, true);
}

// ---------------------------------------------------------------- Assist answer
// The answer in a large font, the question small above it. When both do not fit on one screen,
// the question is left out so the answer gets all the room.

static Window *s_answer_window;
static ScrollLayer *s_answer_scroll;
static TextLayer *s_answer_question;
static TextLayer *s_answer_text;
static char s_answer_question_buf[160];
static char s_answer_text_buf[512];

// Emery and gabbro (Round 2) have room for the largest answer font.
#if defined(PBL_PLATFORM_EMERY) || defined(PBL_PLATFORM_GABBRO)
#define ANSWER_FONT_LARGE FONT_KEY_GOTHIC_28_BOLD
#define ANSWER_FONT_SMALL FONT_KEY_GOTHIC_24_BOLD
#define QUESTION_FONT FONT_KEY_GOTHIC_18
#else
#define ANSWER_FONT_LARGE FONT_KEY_GOTHIC_24_BOLD
#define ANSWER_FONT_SMALL FONT_KEY_GOTHIC_18_BOLD
#define QUESTION_FONT FONT_KEY_GOTHIC_14
#endif

static int prv_text_height(const char *text, const char *font, int w) {
  return graphics_text_layout_get_content_size(text, fonts_get_system_font(font), GRect(0, 0, w, 4000),
                                               GTextOverflowModeWordWrap, GTextAlignmentLeft).h;
}

static void prv_answer_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect b = layer_get_bounds(root);
  int inset = PBL_IF_ROUND_ELSE(22, 6);
  int top = PBL_IF_ROUND_ELSE(26, 4);
  int bottom = PBL_IF_ROUND_ELSE(36, 10);
  int w = b.size.w - 2 * inset;
  GTextAlignment align = PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft);

  // Very long answers get a somewhat smaller font so they stay readable without endless scrolling.
  const char *font = ANSWER_FONT_LARGE;
  int answer_h = prv_text_height(s_answer_text_buf, font, w);
  if (answer_h > 3 * b.size.h) {
    font = ANSWER_FONT_SMALL;
    answer_h = prv_text_height(s_answer_text_buf, font, w);
  }
  int question_h = s_answer_question_buf[0] ? prv_text_height(s_answer_question_buf, QUESTION_FONT, w) + 4 : 0;
  if (question_h && top + question_h + answer_h + bottom > b.size.h) {
    question_h = 0;  // no room: the answer matters more
  }

  s_answer_scroll = scroll_layer_create(b);
  scroll_layer_set_click_config_onto_window(s_answer_scroll, window);

  s_answer_question = text_layer_create(GRect(inset, top, w, question_h));
  text_layer_set_font(s_answer_question, fonts_get_system_font(QUESTION_FONT));
  text_layer_set_text_color(s_answer_question, THEME_SUB_FG);
  text_layer_set_text_alignment(s_answer_question, align);
  text_layer_set_text(s_answer_question, question_h ? s_answer_question_buf : "");
  layer_set_hidden(text_layer_get_layer(s_answer_question), question_h == 0);

  int y = top + question_h;
  if (question_h == 0 && answer_h + top + bottom < b.size.h) {
    y = (b.size.h - answer_h) / 2 - 4;  // a short answer alone sits in the middle
  }
  s_answer_text = text_layer_create(GRect(inset, y, w, answer_h + 8));
  text_layer_set_font(s_answer_text, fonts_get_system_font(font));
  text_layer_set_text_alignment(s_answer_text, align);
  text_layer_set_text(s_answer_text, s_answer_text_buf);
  scroll_layer_set_content_size(s_answer_scroll, GSize(b.size.w, y + answer_h + bottom));

  scroll_layer_add_child(s_answer_scroll, text_layer_get_layer(s_answer_question));
  scroll_layer_add_child(s_answer_scroll, text_layer_get_layer(s_answer_text));
  layer_add_child(root, scroll_layer_get_layer(s_answer_scroll));
#if defined(PBL_ROUND)
  // Let the lines follow the round screen edge instead of being cut off; with paging the gaps the
  // text flow leaves between pages line up with the scroll steps.
  scroll_layer_set_paging(s_answer_scroll, true);
  text_layer_enable_screen_text_flow_and_paging(s_answer_text, 4);
  // The flow makes the text taller: measure again.
  text_layer_set_size(s_answer_text, GSize(w, 4000));
  GSize flowed = text_layer_get_content_size(s_answer_text);
  text_layer_set_size(s_answer_text, GSize(w, flowed.h + 8));
  scroll_layer_set_content_size(s_answer_scroll, GSize(b.size.w, y + flowed.h + bottom));
#endif
}

static void prv_answer_unload(Window *window) {
  text_layer_destroy(s_answer_question);
  text_layer_destroy(s_answer_text);
  scroll_layer_destroy(s_answer_scroll);
  window_destroy(window);
  s_answer_window = NULL;
}

void dialogs_answer(const char *question, const char *answer) {
  bool animated = true;
  if (s_answer_window) {
    window_stack_remove(s_answer_window, false);
    animated = false;  // replacing "Denke nach …" by the answer
  }
  strncpy(s_answer_question_buf, question ? question : "", sizeof(s_answer_question_buf) - 1);
  strncpy(s_answer_text_buf, answer ? answer : "", sizeof(s_answer_text_buf) - 1);
  s_answer_window = window_create();
  window_set_window_handlers(s_answer_window, (WindowHandlers){
    .load = prv_answer_load,
    .unload = prv_answer_unload,
  });
  window_stack_push(s_answer_window, animated);
}

// ---------------------------------------------------------------- Action bar helpers

static GBitmap *s_icon_check;
static GBitmap *s_icon_cross;
static GBitmap *s_icon_plus;
static GBitmap *s_icon_minus;

static void prv_load_icons(void) {
  if (!s_icon_check) {
    s_icon_check = gbitmap_create_with_resource(RESOURCE_ID_IMAGE_ACTION_CHECK);
    s_icon_cross = gbitmap_create_with_resource(RESOURCE_ID_IMAGE_ACTION_CROSS);
    s_icon_plus = gbitmap_create_with_resource(RESOURCE_ID_IMAGE_ACTION_PLUS);
    s_icon_minus = gbitmap_create_with_resource(RESOURCE_ID_IMAGE_ACTION_MINUS);
  }
}

void dialogs_deinit(void) {
  if (s_icon_check) {
    gbitmap_destroy(s_icon_check);
    gbitmap_destroy(s_icon_cross);
    gbitmap_destroy(s_icon_plus);
    gbitmap_destroy(s_icon_minus);
  }
}

// ---------------------------------------------------------------- Confirm

static Window *s_confirm_window;
static ActionBarLayer *s_confirm_bar;
static TextLayer *s_confirm_text;
static char s_confirm_buf[160];
static int s_confirm_idx;
static int s_confirm_value;

static void prv_confirm_yes(ClickRecognizerRef ref, void *ctx) {
  int idx = s_confirm_idx;
  int value = s_confirm_value;
  window_stack_remove(s_confirm_window, true);
  comm_send(CMD_CONFIRMED, idx, value);
}

static void prv_confirm_no(ClickRecognizerRef ref, void *ctx) {
  window_stack_remove(s_confirm_window, true);
}

static void prv_confirm_click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_UP, prv_confirm_yes);
  window_single_click_subscribe(BUTTON_ID_DOWN, prv_confirm_no);
}

static void prv_confirm_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect b = layer_get_bounds(root);
  prv_load_icons();
  s_confirm_bar = action_bar_layer_create();
  action_bar_layer_set_icon(s_confirm_bar, BUTTON_ID_UP, s_icon_check);
  action_bar_layer_set_icon(s_confirm_bar, BUTTON_ID_DOWN, s_icon_cross);
  action_bar_layer_set_background_color(s_confirm_bar, THEME_ACCENT);
  action_bar_layer_set_click_config_provider(s_confirm_bar, prv_confirm_click_config);

  int left = PBL_IF_ROUND_ELSE(26, 6);
  int right = ACTION_BAR_WIDTH + PBL_IF_ROUND_ELSE(10, 4);
  int w = b.size.w - left - right;
  // Measure in a tall frame: the content size is clamped to the frame height otherwise.
  s_confirm_text = text_layer_create(GRect(left, 0, w, 2000));
  text_layer_set_text(s_confirm_text, s_confirm_buf);
  text_layer_set_overflow_mode(s_confirm_text, GTextOverflowModeWordWrap);
  text_layer_set_text_alignment(s_confirm_text, PBL_IF_ROUND_ELSE(GTextAlignmentRight, GTextAlignmentLeft));
  // Pick the largest font that fits the screen, so long confirmation texts stay readable in full.
  static const char *const fonts[] = { FONT_KEY_GOTHIC_24_BOLD, FONT_KEY_GOTHIC_18_BOLD, FONT_KEY_GOTHIC_14_BOLD };
  int avail = b.size.h - PBL_IF_ROUND_ELSE(40, 8);
  int h = 0;
  for (unsigned i = 0; i < ARRAY_LENGTH(fonts); i++) {
    text_layer_set_font(s_confirm_text, fonts_get_system_font(fonts[i]));
    h = text_layer_get_content_size(s_confirm_text).h + 8;
    if (h <= avail) {
      break;
    }
  }
  if (h > b.size.h) {
    h = b.size.h;
  }
  layer_set_frame(text_layer_get_layer(s_confirm_text), GRect(left, (b.size.h - h) / 2 - 4, w, h));
  layer_add_child(root, text_layer_get_layer(s_confirm_text));
  action_bar_layer_add_to_window(s_confirm_bar, window);
}

static void prv_confirm_unload(Window *window) {
  dialogs_toast_cancel();
  text_layer_destroy(s_confirm_text);
  action_bar_layer_destroy(s_confirm_bar);
  window_destroy(window);
  s_confirm_window = NULL;
}

void dialogs_confirm(int idx, int value, const char *text) {
  if (s_confirm_window) {
    return;
  }
  s_confirm_idx = idx;
  s_confirm_value = value;
  strncpy(s_confirm_buf, text, sizeof(s_confirm_buf) - 1);
  s_confirm_window = window_create();
  window_set_window_handlers(s_confirm_window, (WindowHandlers){
    .load = prv_confirm_load,
    .unload = prv_confirm_unload,
  });
  window_stack_push(s_confirm_window, true);
}

// ---------------------------------------------------------------- Adjust

static Window *s_adjust_window;
static ActionBarLayer *s_adjust_bar;
static Layer *s_adjust_layer;
static char s_adjust_title[32];
static char s_adjust_unit[12];
static int s_adjust_idx;
static int s_adjust_value;
static int s_adjust_min;
static int s_adjust_max;
static int s_adjust_step;
static int s_adjust_flags;

// Values travel as tenths, e.g. 215 = 21.5 °C
static void prv_format_value(char *buf, size_t len, int v) {
  if (s_adjust_flags & ADJUST_TIME) {
    int minutes = v / 10;
    snprintf(buf, len, "%02d:%02d", minutes / 60, minutes % 60);
    return;
  }
  int whole = v / 10;
  int frac = v % 10;
  if (frac < 0) {
    frac = -frac;
  }
  if (s_adjust_step % 10 == 0) {
    snprintf(buf, len, "%d", whole);
  } else if (v < 0 && whole == 0) {
    snprintf(buf, len, "-0,%d", frac);
  } else {
    snprintf(buf, len, "%d,%d", whole, frac);
  }
}

static void prv_adjust_update(Layer *layer, GContext *g) {
  GRect b = layer_get_bounds(layer);
  char value[16];
  prv_format_value(value, sizeof(value), s_adjust_value);
  graphics_context_set_text_color(g, GColorBlack);
  graphics_draw_text(g, s_adjust_title, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                     GRect(4, b.size.h / 2 - 58, b.size.w - 8, 22), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentCenter, NULL);
  graphics_context_set_text_color(g, THEME_ACCENT);
  graphics_draw_text(g, value, fonts_get_system_font((s_adjust_flags & ADJUST_TIME) ? FONT_KEY_BITHAM_34_MEDIUM_NUMBERS : FONT_KEY_BITHAM_42_BOLD),
                     GRect(0, b.size.h / 2 - 34, b.size.w, 50), GTextOverflowModeFill,
                     GTextAlignmentCenter, NULL);
  graphics_context_set_text_color(g, GColorBlack);
  graphics_draw_text(g, s_adjust_unit, fonts_get_system_font(FONT_KEY_GOTHIC_24),
                     GRect(0, b.size.h / 2 + 14, b.size.w, 30), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentCenter, NULL);
}

static void prv_adjust_change(int dir) {
  int v = s_adjust_value + dir * s_adjust_step;
  if (v < s_adjust_min) {
    v = s_adjust_min;
  }
  if (v > s_adjust_max) {
    v = s_adjust_max;
  }
  s_adjust_value = v;
  layer_mark_dirty(s_adjust_layer);
}

static void prv_adjust_up(ClickRecognizerRef ref, void *ctx) { prv_adjust_change(1); }
static void prv_adjust_down(ClickRecognizerRef ref, void *ctx) { prv_adjust_change(-1); }

static void prv_adjust_select(ClickRecognizerRef ref, void *ctx) {
  int idx = s_adjust_idx;
  int value = s_adjust_value;
  window_stack_remove(s_adjust_window, true);
  comm_send(CMD_SET_VALUE, idx, value);
}

static void prv_adjust_click_config(void *ctx) {
  window_single_repeating_click_subscribe(BUTTON_ID_UP, 150, prv_adjust_up);
  window_single_repeating_click_subscribe(BUTTON_ID_DOWN, 150, prv_adjust_down);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_adjust_select);
}

static void prv_adjust_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect b = layer_get_bounds(root);
  prv_load_icons();
  s_adjust_bar = action_bar_layer_create();
  action_bar_layer_set_icon(s_adjust_bar, BUTTON_ID_UP, s_icon_plus);
  action_bar_layer_set_icon(s_adjust_bar, BUTTON_ID_SELECT, s_icon_check);
  action_bar_layer_set_icon(s_adjust_bar, BUTTON_ID_DOWN, s_icon_minus);
  action_bar_layer_set_background_color(s_adjust_bar, THEME_ACCENT);
  action_bar_layer_set_click_config_provider(s_adjust_bar, prv_adjust_click_config);
  int right = ACTION_BAR_WIDTH;
  s_adjust_layer = layer_create(GRect(PBL_IF_ROUND_ELSE(16, 0), 0, b.size.w - right - PBL_IF_ROUND_ELSE(16, 0), b.size.h));
  layer_set_update_proc(s_adjust_layer, prv_adjust_update);
  layer_add_child(root, s_adjust_layer);
  action_bar_layer_add_to_window(s_adjust_bar, window);
}

static void prv_adjust_unload(Window *window) {
  dialogs_toast_cancel();
  layer_destroy(s_adjust_layer);
  action_bar_layer_destroy(s_adjust_bar);
  window_destroy(window);
  s_adjust_window = NULL;
}

void dialogs_adjust(int idx, const char *title, const char *unit, int value, int vmin, int vmax, int vstep, int flags) {
  if (s_adjust_window) {
    return;
  }
  s_adjust_flags = flags;
  s_adjust_idx = idx;
  s_adjust_value = value;
  s_adjust_min = vmin;
  s_adjust_max = vmax;
  s_adjust_step = vstep > 0 ? vstep : 1;
  strncpy(s_adjust_title, title, sizeof(s_adjust_title) - 1);
  strncpy(s_adjust_unit, unit, sizeof(s_adjust_unit) - 1);
  s_adjust_window = window_create();
  window_set_window_handlers(s_adjust_window, (WindowHandlers){
    .load = prv_adjust_load,
    .unload = prv_adjust_unload,
  });
  window_stack_push(s_adjust_window, true);
}

// ---------------------------------------------------------------- Code

// PIN entry: Up/Down change the digit, Select adds it, a long Select sends the code,
// Back deletes the last digit and leaves when nothing is entered.
#define CODE_MAX 8

static Window *s_code_window;
static ActionBarLayer *s_code_bar;
static Layer *s_code_layer;
static char s_code_title[32];
static char s_code_digits[CODE_MAX + 1];
static int s_code_len;
static int s_code_digit;
static int s_code_idx;

static void prv_code_update(Layer *layer, GContext *g) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_text_color(g, GColorBlack);
  graphics_draw_text(g, s_code_title, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                     GRect(4, b.size.h / 2 - 70, b.size.w - 8, 40), GTextOverflowModeWordWrap,
                     GTextAlignmentCenter, NULL);
  char stars[CODE_MAX * 2 + 1] = "";
  for (int i = 0; i < s_code_len; i++) {
    strcat(stars, "* ");
  }
  graphics_draw_text(g, s_code_len ? stars : "Code eingeben", fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD),
                     GRect(0, b.size.h / 2 - 34, b.size.w, 30), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentCenter, NULL);
  char digit[2] = { (char)('0' + s_code_digit), '\0' };
  graphics_context_set_text_color(g, THEME_ACCENT);
  graphics_draw_text(g, digit, fonts_get_system_font(FONT_KEY_BITHAM_42_BOLD),
                     GRect(0, b.size.h / 2 - 6, b.size.w, 50), GTextOverflowModeFill, GTextAlignmentCenter, NULL);
  graphics_context_set_text_color(g, THEME_SUB_FG);
  graphics_draw_text(g, "Lang drücken: senden", fonts_get_system_font(FONT_KEY_GOTHIC_14),
                     GRect(0, b.size.h / 2 + 46, b.size.w, 20), GTextOverflowModeTrailingEllipsis,
                     GTextAlignmentCenter, NULL);
}

static void prv_code_change(int dir) {
  s_code_digit = (s_code_digit + dir + 10) % 10;
  layer_mark_dirty(s_code_layer);
}

static void prv_code_up(ClickRecognizerRef ref, void *ctx) { prv_code_change(1); }
static void prv_code_down(ClickRecognizerRef ref, void *ctx) { prv_code_change(-1); }

static void prv_code_add(ClickRecognizerRef ref, void *ctx) {
  if (s_code_len < CODE_MAX) {
    s_code_digits[s_code_len++] = (char)('0' + s_code_digit);
    s_code_digits[s_code_len] = '\0';
    s_code_digit = 0;
    layer_mark_dirty(s_code_layer);
  }
}

static void prv_code_send(ClickRecognizerRef ref, void *ctx) {
  if (s_code_len == 0) {
    prv_code_add(ref, ctx);
  }
  // Leading 1 keeps leading zeros: "0042" travels as 10042.
  int32_t value = 1;
  for (int i = 0; i < s_code_len; i++) {
    value = value * 10 + (s_code_digits[i] - '0');
  }
  int idx = s_code_idx;
  window_stack_remove(s_code_window, true);
  comm_send(CMD_CODE, idx, value);
}

static void prv_code_back(ClickRecognizerRef ref, void *ctx) {
  if (s_code_len == 0) {
    window_stack_remove(s_code_window, true);
    return;
  }
  s_code_digits[--s_code_len] = '\0';
  layer_mark_dirty(s_code_layer);
}

static void prv_code_click_config(void *ctx) {
  window_single_repeating_click_subscribe(BUTTON_ID_UP, 150, prv_code_up);
  window_single_repeating_click_subscribe(BUTTON_ID_DOWN, 150, prv_code_down);
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_code_add);
  window_long_click_subscribe(BUTTON_ID_SELECT, 500, prv_code_send, NULL);
  window_single_click_subscribe(BUTTON_ID_BACK, prv_code_back);
}

static void prv_code_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect b = layer_get_bounds(root);
  prv_load_icons();
  s_code_bar = action_bar_layer_create();
  action_bar_layer_set_icon(s_code_bar, BUTTON_ID_UP, s_icon_plus);
  action_bar_layer_set_icon(s_code_bar, BUTTON_ID_SELECT, s_icon_check);
  action_bar_layer_set_icon(s_code_bar, BUTTON_ID_DOWN, s_icon_minus);
  action_bar_layer_set_background_color(s_code_bar, THEME_ACCENT);
  action_bar_layer_set_click_config_provider(s_code_bar, prv_code_click_config);
  int right = ACTION_BAR_WIDTH;
  s_code_layer = layer_create(GRect(PBL_IF_ROUND_ELSE(16, 0), 0, b.size.w - right - PBL_IF_ROUND_ELSE(16, 0), b.size.h));
  layer_set_update_proc(s_code_layer, prv_code_update);
  layer_add_child(root, s_code_layer);
  action_bar_layer_add_to_window(s_code_bar, window);
}

static void prv_code_unload(Window *window) {
  dialogs_toast_cancel();
  layer_destroy(s_code_layer);
  action_bar_layer_destroy(s_code_bar);
  window_destroy(window);
  s_code_window = NULL;
}

void dialogs_code(int idx, const char *title) {
  if (s_code_window) {
    return;
  }
  s_code_idx = idx;
  s_code_len = 0;
  s_code_digit = 0;
  s_code_digits[0] = '\0';
  strncpy(s_code_title, title, sizeof(s_code_title) - 1);
  s_code_title[sizeof(s_code_title) - 1] = '\0';
  s_code_window = window_create();
  window_set_window_handlers(s_code_window, (WindowHandlers){
    .load = prv_code_load,
    .unload = prv_code_unload,
  });
  window_stack_push(s_code_window, true);
}
