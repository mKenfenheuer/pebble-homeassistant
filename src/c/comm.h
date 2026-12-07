#pragma once
#include <pebble.h>

void comm_init(void);
void comm_send(int cmd, int idx, int value);
void comm_send_text(int cmd, const char *text);
