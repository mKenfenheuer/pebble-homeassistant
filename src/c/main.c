#include <pebble.h>
#include "comm.h"
#include "list_window.h"
#include "dialogs.h"

static void prv_init(void) {
  comm_init();
  list_window_push_root();
}

static void prv_deinit(void) {
  dialogs_deinit();
}

int main(void) {
  prv_init();
  app_event_loop();
  prv_deinit();
}
