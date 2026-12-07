#include <pebble.h>
#include "comm.h"
#include "list_window.h"
#include "dialogs.h"
#include "assist.h"

// The SDK emulator has no quick launch setting: build with QUICK_TEST 1 to test that path.
#ifndef QUICK_TEST
#define QUICK_TEST 0
#endif

static void prv_init(void) {
  comm_init();
  list_window_push_root();
  // Quick launch (long press Up/Down in the watch settings) goes straight to Assist dictation.
  if (QUICK_TEST || launch_reason() == APP_LAUNCH_QUICK_LAUNCH) {
    list_window_open_assist(true);
  }
}

static void prv_deinit(void) {
  assist_deinit();
  dialogs_deinit();
}

int main(void) {
  prv_init();
  app_event_loop();
  prv_deinit();
}
