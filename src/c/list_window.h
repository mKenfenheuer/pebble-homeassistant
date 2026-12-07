#pragma once
#include <pebble.h>

void list_window_push_root(void);
void list_window_phone_ready(void);
void list_window_begin(int level, int parent, const char *title, int count);
void list_window_add_section(int level, int sec, const char *title, const char *view, int flags);
void list_window_add_row(int level, int idx, int sec, const char *title, const char *sub, int flags);
void list_window_end(int level);
void list_window_update_row(int idx, const char *sub, int flags);
void list_window_error(const char *text);
void list_window_open(int level, int idx);
void list_window_focus(int level, int sec);
void list_window_open_assist(bool dictate);
