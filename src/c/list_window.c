#include "list_window.h"
#include "protocol.h"
#include "comm.h"
#include "theme.h"
#include "dialogs.h"
#include "assist.h"

// A dashboard list holds all its views; the other lists stay small to save RAM on basalt.
#define MAX_ROWS_ITEMS 150
#define MAX_ROWS_OTHER 40
#define MAX_SECTIONS 40
#define TITLE_LEN 32
#define SUB_LEN 36
#define SECTION_LEN 28
#define HEADER_H 26
#define VIEW_H 24

typedef struct {
  char title[TITLE_LEN];
  char sub[SUB_LEN];
  int16_t idx;
  uint8_t sec;
  uint8_t flags;
} Row;

typedef struct {
  Window *window;
  Layer *header;
  MenuLayer *menu;
  TextLayer *status;
  int level;
  int parent;
  bool complete;
  char title[TITLE_LEN];
  char status_text[64];
  Row *rows;
  uint8_t row_cap;
  uint8_t row_count;
  char sections[MAX_SECTIONS][SECTION_LEN];
  // View title of a section that starts a view, else empty
  char views[MAX_SECTIONS][SECTION_LEN];
  uint8_t section_count;
} ListWin;

#define MAX_DEPTH 4
static ListWin *s_stack[MAX_DEPTH];
static int s_depth;
static bool s_phone_ready;
static bool s_animate = true;  // false while the phone opens the start dashboard
static bool s_quick_assist;    // launched by quick launch: Assist instead of the start dashboard

static ListWin *prv_find(int level) {
  for (int i = s_depth - 1; i >= 0; i--) {
    if (s_stack[i]->level == level) {
      return s_stack[i];
    }
  }
  return NULL;
}

static ListWin *prv_top(void) {
  return s_depth > 0 ? s_stack[s_depth - 1] : NULL;
}

static void prv_refresh_status(ListWin *lw) {
  bool show = lw->row_count == 0;
  if (show) {
    if (lw->status_text[0] == '\0') {
      strncpy(lw->status_text, lw->complete ? "Keine Einträge" : "Lade …", sizeof(lw->status_text));
    }
    text_layer_set_text(lw->status, lw->status_text);
  }
  layer_set_hidden(text_layer_get_layer(lw->status), !show);
  layer_set_hidden(menu_layer_get_layer(lw->menu), show);
}

// Section helpers. Rows arrive ordered by section.
static int prv_num_sections(ListWin *lw) {
  return lw->section_count > 0 ? lw->section_count : 1;
}

static int prv_rows_in_section(ListWin *lw, int sec) {
  if (lw->section_count == 0) {
    return lw->row_count;
  }
  int n = 0;
  for (int i = 0; i < lw->row_count; i++) {
    if (lw->rows[i].sec == sec) {
      n++;
    }
  }
  return n;
}

static Row *prv_row_at(ListWin *lw, int sec, int row) {
  if (lw->section_count == 0) {
    return row < lw->row_count ? &lw->rows[row] : NULL;
  }
  int n = 0;
  for (int i = 0; i < lw->row_count; i++) {
    if (lw->rows[i].sec == sec) {
      if (n == row) {
        return &lw->rows[i];
      }
      n++;
    }
  }
  return NULL;
}

// MenuLayer callbacks
static uint16_t prv_get_num_sections(MenuLayer *menu, void *ctx) {
  return prv_num_sections((ListWin *)ctx);
}

static uint16_t prv_get_num_rows(MenuLayer *menu, uint16_t sec, void *ctx) {
  return prv_rows_in_section((ListWin *)ctx, sec);
}

// A section header is a view divider (accent colour, view title), a section title (grey), or both.
static int16_t prv_get_header_height(MenuLayer *menu, uint16_t sec, void *ctx) {
  ListWin *lw = ctx;
  if (lw->section_count == 0 || sec >= lw->section_count) {
    return 0;
  }
  int h = 0;
  if (lw->views[sec][0] != '\0') {
    h += VIEW_H;
  }
  if (lw->sections[sec][0] != '\0') {
    h += HEADER_H;
  }
  return h;
}

static void prv_draw_header(GContext *g, const Layer *cell, uint16_t sec, void *ctx) {
  ListWin *lw = ctx;
  if (lw->section_count == 0 || sec >= lw->section_count) {
    return;
  }
  GRect b = layer_get_bounds(cell);
  int y = 0;
  int x = PBL_IF_ROUND_ELSE(0, 6);
  int w = b.size.w - PBL_IF_ROUND_ELSE(0, 12);
  GTextAlignment align = PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft);
  if (lw->views[sec][0] != '\0') {
    graphics_context_set_fill_color(g, THEME_VIEW_BG);
    graphics_fill_rect(g, GRect(0, 0, b.size.w, VIEW_H), 0, GCornerNone);
    graphics_context_set_text_color(g, THEME_VIEW_FG);
    graphics_draw_text(g, lw->views[sec], fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                       GRect(x, 0, w, VIEW_H), GTextOverflowModeTrailingEllipsis, align, NULL);
    y = VIEW_H;
  }
  if (lw->sections[sec][0] != '\0') {
    graphics_context_set_fill_color(g, THEME_HEADER_BG);
    graphics_fill_rect(g, GRect(0, y, b.size.w, HEADER_H), 0, GCornerNone);
    graphics_context_set_text_color(g, THEME_HEADER_FG);
    graphics_draw_text(g, lw->sections[sec], fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                       GRect(x, y + 2, w, HEADER_H - 2), GTextOverflowModeTrailingEllipsis, align, NULL);
  }
}

static int16_t prv_get_cell_height(MenuLayer *menu, MenuIndex *index, void *ctx) {
  ListWin *lw = ctx;
  Row *r = prv_row_at(lw, index->section, index->row);
  bool has_sub = r && r->sub[0] != '\0';
#if defined(PBL_ROUND)
  return menu_layer_is_index_selected(menu, index) ? (has_sub ? 64 : 48) : 40;
#else
  return has_sub ? PBL_IF_DISPLAY_LARGE_ELSE(56, 48) : PBL_IF_DISPLAY_LARGE_ELSE(40, 36);
#endif
}

static void prv_draw_row(GContext *g, const Layer *cell, MenuIndex *index, void *ctx) {
  ListWin *lw = ctx;
  Row *r = prv_row_at(lw, index->section, index->row);
  if (!r) {
    return;
  }
  bool selected = menu_cell_layer_is_highlighted(cell);
  const char *sub = r->sub[0] ? r->sub : NULL;

#if defined(PBL_ROUND)
  menu_cell_basic_draw(g, cell, r->title, selected ? sub : NULL, NULL);
#else
  GRect b = layer_get_bounds(cell);
  int dot_w = (r->flags & ROW_ON) ? 14 : 0;
  GRect area = GRect(0, 0, b.size.w - dot_w, b.size.h);
  graphics_context_set_text_color(g, selected ? THEME_HIGHLIGHT_FG : GColorBlack);
  GFont title_font = fonts_get_system_font(PBL_IF_DISPLAY_LARGE_ELSE(FONT_KEY_GOTHIC_24_BOLD, FONT_KEY_GOTHIC_18_BOLD));
  GFont sub_font = fonts_get_system_font(PBL_IF_DISPLAY_LARGE_ELSE(FONT_KEY_GOTHIC_18, FONT_KEY_GOTHIC_14));
  int title_h = PBL_IF_DISPLAY_LARGE_ELSE(28, 22);
  int top = sub ? 0 : (b.size.h - title_h) / 2 - 2;
  graphics_draw_text(g, r->title, title_font, GRect(6, top, area.size.w - 10, title_h),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  if (sub) {
    if (!selected) {
      graphics_context_set_text_color(g, (r->flags & ROW_UNAVAILABLE) ? GColorDarkGray : THEME_SUB_FG);
    }
    graphics_draw_text(g, sub, sub_font, GRect(6, title_h - 2, area.size.w - 10, b.size.h - title_h),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  }
  if (r->flags & ROW_ON) {
    graphics_context_set_fill_color(g, selected ? THEME_HIGHLIGHT_FG : THEME_ON);
    graphics_fill_circle(g, GPoint(b.size.w - 12, b.size.h / 2), 5);
  }
#endif
}

static void prv_push(int level, int parent, const char *title, bool animated);

static void prv_select(MenuLayer *menu, MenuIndex *index, void *ctx) {
  ListWin *lw = ctx;
  Row *r = prv_row_at(lw, index->section, index->row);
  if (!r) {
    return;
  }
  switch (lw->level) {
    case LEVEL_DASHBOARDS:
      if (r->idx == ROW_ID_ASSIST) {
        list_window_open_assist(false);
        break;
      }
      prv_push(LEVEL_ITEMS, r->idx, r->title, s_animate);
      comm_send(CMD_GET_DASHBOARD, r->idx, 0);
      break;
    case LEVEL_ASSIST:
      if (r->idx == ROW_ID_DICTATE) {
        assist_dictate();
      } else {
        assist_phrase(r->idx, r->title);
      }
      break;
    case LEVEL_ITEMS:
      if (r->flags & ROW_PRIMARY) {
        strncpy(r->sub, "…", SUB_LEN);
        menu_layer_reload_data(lw->menu);
        comm_send(CMD_PRIMARY, r->idx, 0);
      } else {
        comm_send(CMD_GET_DETAIL, r->idx, 0);
      }
      break;
    case LEVEL_OPTIONS: {
      int item = lw->parent;
      window_stack_remove(lw->window, true);
      comm_send(CMD_OPTION, item, r->idx);
      break;
    }
  }
}

static void prv_long_select(MenuLayer *menu, MenuIndex *index, void *ctx) {
  ListWin *lw = ctx;
  Row *r = prv_row_at(lw, index->section, index->row);
  if (!r || lw->level != LEVEL_ITEMS) {
    return;
  }
  prv_push(LEVEL_OPTIONS, r->idx, r->title, true);
  comm_send(CMD_GET_OPTIONS, r->idx, 0);
}

static void prv_header_update(Layer *layer, GContext *g) {
  ListWin *lw = *(ListWin **)layer_get_data(layer);
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(g, THEME_TITLE_BG);
  graphics_fill_rect(g, b, 0, GCornerNone);
  graphics_context_set_text_color(g, THEME_TITLE_FG);
  graphics_draw_text(g, lw->title, fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                     GRect(PBL_IF_ROUND_ELSE(30, 6), PBL_IF_ROUND_ELSE(6, 0), b.size.w - PBL_IF_ROUND_ELSE(60, 12), 22),
                     GTextOverflowModeTrailingEllipsis,
                     PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft), NULL);
}

static void prv_window_load(Window *window) {
  ListWin *lw = window_get_user_data(window);
  Layer *root = window_get_root_layer(window);
  GRect b = layer_get_bounds(root);
  int header_h = PBL_IF_ROUND_ELSE(32, 22);

  lw->header = layer_create_with_data(GRect(0, 0, b.size.w, header_h), sizeof(ListWin *));
  *(ListWin **)layer_get_data(lw->header) = lw;
  layer_set_update_proc(lw->header, prv_header_update);

  GRect menu_frame = GRect(0, header_h, b.size.w, b.size.h - header_h);
  lw->menu = menu_layer_create(menu_frame);
  menu_layer_set_callbacks(lw->menu, lw, (MenuLayerCallbacks){
    .get_num_sections = prv_get_num_sections,
    .get_num_rows = prv_get_num_rows,
    .get_header_height = prv_get_header_height,
    .draw_header = prv_draw_header,
    .get_cell_height = prv_get_cell_height,
    .draw_row = prv_draw_row,
    .select_click = prv_select,
    .select_long_click = prv_long_select,
  });
  menu_layer_set_highlight_colors(lw->menu, THEME_HIGHLIGHT_BG, THEME_HIGHLIGHT_FG);
  menu_layer_set_click_config_onto_window(lw->menu, window);
  layer_add_child(root, menu_layer_get_layer(lw->menu));
  layer_add_child(root, lw->header);

  GRect status_frame = GRect(PBL_IF_ROUND_ELSE(24, 8), b.size.h / 2 - 30, b.size.w - PBL_IF_ROUND_ELSE(48, 16), 70);
  lw->status = text_layer_create(status_frame);
  text_layer_set_font(lw->status, fonts_get_system_font(FONT_KEY_GOTHIC_18));
  text_layer_set_text_alignment(lw->status, GTextAlignmentCenter);
  text_layer_set_background_color(lw->status, GColorClear);
  text_layer_set_overflow_mode(lw->status, GTextOverflowModeWordWrap);
  layer_add_child(root, text_layer_get_layer(lw->status));
  prv_refresh_status(lw);
}

static void prv_window_unload(Window *window) {
  ListWin *lw = window_get_user_data(window);
  dialogs_toast_cancel();
  if (lw->level == LEVEL_ITEMS) {
    comm_send(CMD_VIEW_CLOSED, lw->parent, 0);
  }
  menu_layer_destroy(lw->menu);
  text_layer_destroy(lw->status);
  layer_destroy(lw->header);
  // Remove from stack (normally the top)
  for (int i = 0; i < s_depth; i++) {
    if (s_stack[i] == lw) {
      for (int j = i + 1; j < s_depth; j++) {
        s_stack[j - 1] = s_stack[j];
      }
      s_depth--;
      break;
    }
  }
  window_destroy(window);
  free(lw->rows);
  free(lw);
}

static void prv_push(int level, int parent, const char *title, bool animated) {
  if (s_depth >= MAX_DEPTH) {
    return;
  }
  ListWin *lw = calloc(1, sizeof(ListWin));
  int cap = level == LEVEL_ITEMS ? MAX_ROWS_ITEMS : MAX_ROWS_OTHER;
  Row *rows = lw ? calloc(cap, sizeof(Row)) : NULL;
  if (!lw || !rows) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "out of memory");
    free(lw);
    return;
  }
  lw->rows = rows;
  lw->row_cap = cap;
  lw->level = level;
  lw->parent = parent;
  strncpy(lw->title, title, TITLE_LEN - 1);
  lw->window = window_create();
  window_set_user_data(lw->window, lw);
  window_set_window_handlers(lw->window, (WindowHandlers){
    .load = prv_window_load,
    .unload = prv_window_unload,
  });
  s_stack[s_depth++] = lw;
  window_stack_push(lw->window, animated);
}

void list_window_push_root(void) {
  prv_push(LEVEL_DASHBOARDS, -1, "Home Assistant", true);
  ListWin *lw = prv_top();
  strncpy(lw->status_text, "Verbinde mit Telefon …", sizeof(lw->status_text));
  prv_refresh_status(lw);
}

void list_window_phone_ready(void) {
  s_phone_ready = true;
  ListWin *root = prv_find(LEVEL_DASHBOARDS);
  if (root) {
    root->status_text[0] = '\0';
    root->complete = false;
    prv_refresh_status(root);
  }
  comm_send(CMD_GET_DASHBOARDS, 0, s_quick_assist ? DASHBOARDS_NO_START : 0);
  // A request sent before the phone app was running may have been lost (quick launch).
  ListWin *assist = prv_find(LEVEL_ASSIST);
  if (assist && assist->row_count == 0) {
    comm_send(CMD_GET_ASSIST, 0, 0);
  }
  s_quick_assist = false;
}

void list_window_begin(int level, int parent, const char *title, int count) {
  ListWin *lw = prv_find(level);
  if (!lw || (level != LEVEL_DASHBOARDS && lw->parent != parent)) {
    return;
  }
  lw->row_count = 0;
  lw->section_count = 0;
  lw->complete = false;
  lw->status_text[0] = '\0';
  if (title[0]) {
    strncpy(lw->title, title, TITLE_LEN - 1);
    layer_mark_dirty(lw->header);
  }
}

void list_window_add_section(int level, int sec, const char *title, const char *view, int flags) {
  ListWin *lw = prv_find(level);
  if (!lw || sec >= MAX_SECTIONS) {
    return;
  }
  strncpy(lw->sections[sec], title, SECTION_LEN - 1);
  lw->sections[sec][SECTION_LEN - 1] = '\0';
  strncpy(lw->views[sec], (flags & SECTION_VIEW) ? view : "", SECTION_LEN - 1);
  lw->views[sec][SECTION_LEN - 1] = '\0';
  if (sec + 1 > lw->section_count) {
    lw->section_count = sec + 1;
  }
}

void list_window_add_row(int level, int idx, int sec, const char *title, const char *sub, int flags) {
  ListWin *lw = prv_find(level);
  if (!lw || lw->row_count >= lw->row_cap) {
    return;
  }
  Row *r = &lw->rows[lw->row_count++];
  strncpy(r->title, title, TITLE_LEN - 1);
  r->title[TITLE_LEN - 1] = '\0';
  strncpy(r->sub, sub, SUB_LEN - 1);
  r->sub[SUB_LEN - 1] = '\0';
  r->idx = idx;
  r->sec = sec;
  r->flags = flags;
  // Show the first rows right away while the rest is still arriving
  if (lw->row_count == 1 || lw->row_count % 8 == 0) {
    menu_layer_reload_data(lw->menu);
    prv_refresh_status(lw);
  }
}

void list_window_end(int level) {
  ListWin *lw = prv_find(level);
  if (!lw) {
    return;
  }
  lw->complete = true;
  menu_layer_reload_data(lw->menu);
  prv_refresh_status(lw);
}

void list_window_update_row(int idx, const char *sub, int flags) {
  ListWin *lw = prv_find(LEVEL_ITEMS);
  if (!lw) {
    return;
  }
  for (int i = 0; i < lw->row_count; i++) {
    if (lw->rows[i].idx == idx) {
      strncpy(lw->rows[i].sub, sub, SUB_LEN - 1);
      lw->rows[i].sub[SUB_LEN - 1] = '\0';
      lw->rows[i].flags = flags;
      layer_mark_dirty(menu_layer_get_layer(lw->menu));
      return;
    }
  }
}

void list_window_error(const char *text) {
  ListWin *lw = prv_top();
  if (!lw) {
    return;
  }
  lw->row_count = 0;
  lw->section_count = 0;
  lw->complete = true;
  strncpy(lw->status_text, text, sizeof(lw->status_text) - 1);
  menu_layer_reload_data(lw->menu);
  prv_refresh_status(lw);
}

void list_window_open(int level, int idx) {
  ListWin *lw = prv_find(level);
  if (!lw) {
    return;
  }
  // Close whatever is open above that list, then select the row like a click would.
  Window *top;
  while ((top = window_stack_get_top_window()) && top != lw->window) {
    window_stack_remove(top, false);
  }
  int sections = prv_num_sections(lw);
  for (int sec = 0; sec < sections; sec++) {
    int rows = prv_rows_in_section(lw, sec);
    for (int row = 0; row < rows; row++) {
      Row *r = prv_row_at(lw, sec, row);
      if (r && r->idx == idx) {
        MenuIndex index = MenuIndex(sec, row);
        menu_layer_set_selected_index(lw->menu, index, MenuRowAlignCenter, false);
        s_animate = false;
        prv_select(lw->menu, &index, lw);
        s_animate = true;
        return;
      }
    }
  }
}

// Scrolls to the first row of a section, e.g. the configured start view of a dashboard.
void list_window_focus(int level, int sec) {
  ListWin *lw = prv_find(level);
  if (!lw || sec >= prv_num_sections(lw) || prv_rows_in_section(lw, sec) == 0) {
    return;
  }
  menu_layer_set_selected_index(lw->menu, MenuIndex(sec, 0), MenuRowAlignCenter, false);
}

// Assist window: "Sprechen" plus the phrases saved in the settings. With dictate set (quick launch),
// dictation starts right away.
void list_window_open_assist(bool dictate) {
  if (dictate) {
    s_quick_assist = true;
  }
  prv_push(LEVEL_ASSIST, -1, "Assist", !dictate);
  comm_send(CMD_GET_ASSIST, 0, 0);
  if (dictate) {
    assist_dictate();
  }
}
