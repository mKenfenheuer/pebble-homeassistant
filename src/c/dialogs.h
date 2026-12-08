#pragma once
#include <pebble.h>

void dialogs_toast(const char *text, int vibrate);
void dialogs_detail(const char *title, const char *text);
void dialogs_answer(const char *question, const char *answer);
void dialogs_confirm(int idx, int value, const char *text);
void dialogs_adjust(int idx, const char *title, const char *unit, int value, int vmin, int vmax, int vstep, int flags);
void dialogs_code(int idx, const char *title);
void dialogs_deinit(void);
void dialogs_toast_cancel(void);
