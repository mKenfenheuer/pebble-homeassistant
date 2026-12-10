#include "assist.h"
#include "comm.h"
#include "dialogs.h"
#include "protocol.h"
#include "theme.h"

// Home Assistant Assist. On watches with the microphone API (emery, gabbro) the raw audio streams
// to PebbleKit JS, which feeds it to Home Assistant's speech-to-text and conversation agent. The
// answer comes back as a detail window titled "Assist". Other watches use system dictation and send
// the recognised text.

#if defined(PBL_MICROPHONE) && !defined(PBL_SDK_FROZEN)
#define ASSIST_MIC 1
#else
#define ASSIST_MIC 0
#endif

#define LISTEN_MAX_MS 15000  // stop listening at the latest after this long

static DictationSession *s_session;

static void prv_waiting(const char *question) {
  dialogs_answer(question, "Denke nach \u2026");
}

// ---------------------------------------------------------------- Dictation (fallback)

static void prv_dictation_done(DictationSession *session, DictationSessionStatus status, char *text, void *ctx) {
  if (status == DictationSessionStatusSuccess && text && text[0]) {
    prv_waiting(text);
    comm_send_text(CMD_ASSIST_TEXT, text);
    return;
  }
  switch (status) {
    case DictationSessionStatusFailureTranscriptionRejected:
    case DictationSessionStatusFailureTranscriptionRejectedWithError:
      break;  // the user cancelled
    case DictationSessionStatusFailureNoSpeechDetected:
      dialogs_toast("Nichts verstanden", 1);
      break;
    case DictationSessionStatusFailureConnectivityError:
      dialogs_toast("Keine Verbindung zum Telefon", 2);
      break;
    default:
      dialogs_toast("Diktat fehlgeschlagen", 2);
  }
}

static void prv_dictate(void) {
  if (!s_session) {
    s_session = dictation_session_create(200, prv_dictation_done, NULL);
  }
  if (!s_session) {
    dialogs_toast("Diktat nicht verfügbar", 2);
    return;
  }
  dictation_session_enable_confirmation(s_session, true);
  if (dictation_session_start(s_session) != DictationSessionStatusSuccess) {
    dialogs_toast("Diktat nicht verfügbar", 2);
  }
}

// ---------------------------------------------------------------- Microphone stream

#if ASSIST_MIC

static Window *s_listen_window;
static TextLayer *s_listen_title;
static TextLayer *s_listen_text;
static TextLayer *s_listen_hint;
static AppTimer *s_listen_timer;
static bool s_cancelled;

static void prv_listen_close(void) {
  if (s_listen_timer) {
    app_timer_cancel(s_listen_timer);
    s_listen_timer = NULL;
  }
  if (s_listen_window) {
    window_stack_remove(s_listen_window, false);
  }
}

// The user (Select), Home Assistant (end of speech) or the time limit ends the question.
// The waiting screen goes up right away, so an answer that arrives before the stream has
// fully stopped is not covered by it.
static void prv_finish(void) {
  if (mic_stream_to_phone_is_active()) {
    // Stopping from the app calls no stopped handler, so the listening window goes here; left
    // under the answer, Back would show it again with no stream behind it.
    mic_stream_to_phone_stop();
    prv_listen_close();
    if (!s_cancelled) {
      dialogs_answer("", "Verstehe \u2026");
    }
  }
}

static void prv_timeout(void *ctx) {
  s_listen_timer = NULL;
  prv_finish();
}

static void prv_select(ClickRecognizerRef ref, void *ctx) {
  prv_finish();
}

static void prv_back(ClickRecognizerRef ref, void *ctx) {
  s_cancelled = true;
  comm_send(CMD_ASSIST_CANCEL, 0, 0);
  if (mic_stream_to_phone_is_active()) {
    mic_stream_to_phone_stop();
  }
  prv_listen_close();
}

static void prv_listen_clicks(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_SELECT, prv_select);
  window_single_click_subscribe(BUTTON_ID_BACK, prv_back);
}

static TextLayer *prv_text(Layer *root, GRect frame, const char *font, GColor color, const char *text) {
  TextLayer *t = text_layer_create(frame);
  text_layer_set_font(t, fonts_get_system_font(font));
  text_layer_set_text_color(t, color);
  text_layer_set_background_color(t, GColorClear);
  text_layer_set_text_alignment(t, GTextAlignmentCenter);
  text_layer_set_text(t, text);
  layer_add_child(root, text_layer_get_layer(t));
  return t;
}

static void prv_listen_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  // The system shows its listening indicator over part of the screen; keep clear of it.
  GRect b = layer_get_unobstructed_bounds(root);
  int inset = PBL_IF_ROUND_ELSE(20, 6);
  int w = b.size.w - 2 * inset;
  int mid = b.origin.y + b.size.h / 2;
  s_listen_title = prv_text(root, GRect(inset, mid - 58, w, 30), FONT_KEY_GOTHIC_24_BOLD, THEME_ACCENT, "Assist");
  s_listen_text = prv_text(root, GRect(inset, mid - 26, w, 36),
                           PBL_IF_DISPLAY_LARGE_ELSE(FONT_KEY_GOTHIC_28_BOLD, FONT_KEY_GOTHIC_24_BOLD),
                           GColorBlack, "Sprich jetzt …");
  s_listen_hint = prv_text(root, GRect(inset, mid + 14, w, 44), FONT_KEY_GOTHIC_18, GColorDarkGray,
                           "Select: fertig\nZurück: abbrechen");
}

static void prv_listen_unload(Window *window) {
  text_layer_destroy(s_listen_title);
  text_layer_destroy(s_listen_text);
  text_layer_destroy(s_listen_hint);
  window_destroy(window);
  s_listen_window = NULL;
}

static void prv_stream_stopped(MicStreamStopReason reason, void *ctx) {
  bool cancelled = s_cancelled;
  s_cancelled = false;
  prv_listen_close();
  if (cancelled) {
    return;
  }
  switch (reason) {
    case MicStreamStopReasonStopped:
      break;  // the phone has the audio and shows the recognised question, then the answer
    case MicStreamStopReasonPhone:
      dialogs_toast("Mikrofon am Telefon nicht freigegeben", 2);
      break;
    case MicStreamStopReasonFocusLost:
    case MicStreamStopReasonInterrupted:
      comm_send(CMD_ASSIST_CANCEL, 0, 0);
      break;
    default:
      comm_send(CMD_ASSIST_CANCEL, 0, 0);
      dialogs_toast("Mikrofon-Fehler", 2);
  }
}

static bool prv_stream(void) {
  s_cancelled = false;
  MicStreamStartResult res = mic_stream_to_phone_start((MicStreamHandlers){
    .stopped = prv_stream_stopped,
  }, NULL);
  switch (res) {
    case MicStreamStartOk:
      break;
    case MicStreamStartErrUnavailable:
      return false;  // no microphone: dictation instead
    case MicStreamStartErrBusy:
      dialogs_toast("Mikrofon ist belegt", 2);
      return true;
    default:
      dialogs_toast("Mikrofon nicht verfügbar", 2);
      return true;
  }
  comm_send(CMD_ASSIST_LISTEN, 0, 0);
  s_listen_window = window_create();
  window_set_click_config_provider(s_listen_window, prv_listen_clicks);
  window_set_window_handlers(s_listen_window, (WindowHandlers){
    .load = prv_listen_load,
    .unload = prv_listen_unload,
  });
  window_stack_push(s_listen_window, true);
  s_listen_timer = app_timer_register(LISTEN_MAX_MS, prv_timeout, NULL);
  return true;
}

#endif

// ---------------------------------------------------------------- Public

void assist_listen(void) {
#if ASSIST_MIC
  if (prv_stream()) {
    return;
  }
#endif
  prv_dictate();
}

void assist_mic_stop(void) {
#if ASSIST_MIC
  prv_finish();
#endif
}

void assist_phrase(int idx, const char *text) {
  prv_waiting(text);
  comm_send(CMD_ASSIST_PHRASE, idx, 0);
}

void assist_deinit(void) {
#if ASSIST_MIC
  if (mic_stream_to_phone_is_active()) {
    mic_stream_to_phone_stop();
  }
#endif
  if (s_session) {
    dictation_session_destroy(s_session);
    s_session = NULL;
  }
}
