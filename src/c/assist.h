#pragma once
#include <pebble.h>

void assist_dictate(void);
void assist_phrase(int idx, const char *text);
void assist_deinit(void);
