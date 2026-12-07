#pragma once
#include <pebble.h>

void comm_init(void);
void comm_send(int cmd, int idx, int value);
