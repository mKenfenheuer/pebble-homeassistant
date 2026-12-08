#include "comm.h"
#include "assist.h"
#include "protocol.h"
#include "list_window.h"
#include "dialogs.h"

#define QUEUE_LEN 4

#define TEXT_LEN 200

typedef struct { int cmd; int idx; int value; char text[TEXT_LEN]; } Pending;
static Pending s_queue[QUEUE_LEN];
static int s_queue_count;
static bool s_sending;

static void prv_flush(void);

static void prv_retry(void *data) { prv_flush(); }

static void prv_flush(void) {
  if (s_sending || s_queue_count == 0) {
    return;
  }
  DictionaryIterator *iter;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK) {
    app_timer_register(200, prv_retry, NULL);
    return;
  }
  Pending p = s_queue[0];
  dict_write_int32(iter, MESSAGE_KEY_cmd, p.cmd);
  dict_write_int32(iter, MESSAGE_KEY_idx, p.idx);
  dict_write_int32(iter, MESSAGE_KEY_value, p.value);
  if (p.text[0]) {
    dict_write_cstring(iter, MESSAGE_KEY_text, p.text);
  }
  if (app_message_outbox_send() == APP_MSG_OK) {
    s_sending = true;
  } else {
    app_timer_register(200, prv_retry, NULL);
  }
}

void comm_send(int cmd, int idx, int value) {
  if (s_queue_count >= QUEUE_LEN) {
    APP_LOG(APP_LOG_LEVEL_WARNING, "send queue full, dropping cmd %d", cmd);
    return;
  }
  Pending *p = &s_queue[s_queue_count++];
  p->cmd = cmd;
  p->idx = idx;
  p->value = value;
  p->text[0] = '\0';
  prv_flush();
}

void comm_send_text(int cmd, const char *text) {
  if (s_queue_count >= QUEUE_LEN) {
    APP_LOG(APP_LOG_LEVEL_WARNING, "send queue full, dropping cmd %d", cmd);
    return;
  }
  Pending *p = &s_queue[s_queue_count++];
  p->cmd = cmd;
  p->idx = 0;
  p->value = 0;
  strncpy(p->text, text, TEXT_LEN - 1);
  p->text[TEXT_LEN - 1] = '\0';
  prv_flush();
}

static void prv_pop_queue(void) {
  for (int i = 1; i < s_queue_count; i++) {
    s_queue[i - 1] = s_queue[i];
  }
  if (s_queue_count > 0) {
    s_queue_count--;
  }
}

static void prv_outbox_sent(DictionaryIterator *iter, void *context) {
  s_sending = false;
  prv_pop_queue();
  prv_flush();
}

static void prv_outbox_failed(DictionaryIterator *iter, AppMessageResult reason, void *context) {
  APP_LOG(APP_LOG_LEVEL_WARNING, "outbox failed: %d", (int)reason);
  s_sending = false;
  app_timer_register(500, prv_retry, NULL);
}

static int32_t prv_int(DictionaryIterator *iter, uint32_t key, int32_t fallback) {
  Tuple *t = dict_find(iter, key);
  return t ? t->value->int32 : fallback;
}

static const char *prv_str(DictionaryIterator *iter, uint32_t key) {
  Tuple *t = dict_find(iter, key);
  return (t && t->type == TUPLE_CSTRING) ? t->value->cstring : "";
}

static void prv_inbox_received(DictionaryIterator *iter, void *context) {
  int cmd = prv_int(iter, MESSAGE_KEY_cmd, 0);
  int idx = prv_int(iter, MESSAGE_KEY_idx, -1);
  switch (cmd) {
    case MSG_READY:
      list_window_phone_ready();
      break;
    case MSG_OPEN:
      list_window_open(prv_int(iter, MESSAGE_KEY_level, 0), idx);
      break;
    case MSG_FOCUS:
      list_window_focus(prv_int(iter, MESSAGE_KEY_level, 0), prv_int(iter, MESSAGE_KEY_sec, 0));
      break;
    case MSG_CODE:
      dialogs_code(idx, prv_str(iter, MESSAGE_KEY_title));
      break;
    case MSG_LIST_BEGIN:
      list_window_begin(prv_int(iter, MESSAGE_KEY_level, 0), idx,
                        prv_str(iter, MESSAGE_KEY_title),
                        prv_int(iter, MESSAGE_KEY_count, 0));
      break;
    case MSG_SECTION:
      list_window_add_section(prv_int(iter, MESSAGE_KEY_level, 0),
                              prv_int(iter, MESSAGE_KEY_sec, 0),
                              prv_str(iter, MESSAGE_KEY_title),
                              prv_str(iter, MESSAGE_KEY_sub),
                              prv_int(iter, MESSAGE_KEY_flags, 0));
      break;
    case MSG_ROWS: {
      int level = prv_int(iter, MESSAGE_KEY_level, 0);
      int n = prv_int(iter, MESSAGE_KEY_rcount, 0);
      for (int i = 0; i < n && i < 8; i++) {
        list_window_add_row(level, prv_int(iter, MESSAGE_KEY_ridx + i, -1),
                            prv_int(iter, MESSAGE_KEY_rsec + i, 0),
                            prv_str(iter, MESSAGE_KEY_rtitle + i),
                            prv_str(iter, MESSAGE_KEY_rsub + i),
                            prv_int(iter, MESSAGE_KEY_rflags + i, 0));
      }
      break;
    }
    case MSG_LIST_END:
      list_window_end(prv_int(iter, MESSAGE_KEY_level, 0));
      break;
    case MSG_ROW_UPDATE:
      list_window_update_row(idx, prv_str(iter, MESSAGE_KEY_sub),
                             prv_int(iter, MESSAGE_KEY_flags, 0));
      break;
    case MSG_TOAST:
      dialogs_toast(prv_str(iter, MESSAGE_KEY_text), prv_int(iter, MESSAGE_KEY_flags, 0));
      break;
    case MSG_ERROR:
      list_window_error(prv_str(iter, MESSAGE_KEY_text));
      break;
    case MSG_MIC_STOP:
      assist_mic_stop();
      break;
    case MSG_ANSWER:
      dialogs_answer(prv_str(iter, MESSAGE_KEY_sub), prv_str(iter, MESSAGE_KEY_text));
      break;
    case MSG_DETAIL:
      dialogs_detail(prv_str(iter, MESSAGE_KEY_title), prv_str(iter, MESSAGE_KEY_text));
      break;
    case MSG_CONFIRM:
      dialogs_confirm(idx, prv_int(iter, MESSAGE_KEY_value, -1), prv_str(iter, MESSAGE_KEY_text));
      break;
    case MSG_ADJUST:
      dialogs_adjust(idx, prv_str(iter, MESSAGE_KEY_title), prv_str(iter, MESSAGE_KEY_sub),
                     prv_int(iter, MESSAGE_KEY_value, 0), prv_int(iter, MESSAGE_KEY_vmin, 0),
                     prv_int(iter, MESSAGE_KEY_vmax, 100), prv_int(iter, MESSAGE_KEY_vstep, 1),
                     prv_int(iter, MESSAGE_KEY_flags, 0));
      break;
    default:
      APP_LOG(APP_LOG_LEVEL_WARNING, "unknown cmd %d", cmd);
  }
}

void comm_init(void) {
  app_message_register_inbox_received(prv_inbox_received);
  app_message_register_outbox_sent(prv_outbox_sent);
  app_message_register_outbox_failed(prv_outbox_failed);
  app_message_open(2048, 512);
}
