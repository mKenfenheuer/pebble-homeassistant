#include "assist.h"
#include "comm.h"
#include "dialogs.h"
#include "protocol.h"

// Home Assistant Assist: the watch dictates (or picks a saved phrase), the phone asks the
// conversation agent and answers with a detail window titled "Assist".

static DictationSession *s_session;
static char s_wait[240];

static void prv_waiting(const char *question) {
  snprintf(s_wait, sizeof(s_wait), "\u201e%s\u201c\n\nDenke nach \u2026", question);
  dialogs_detail("Assist", s_wait);
}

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

void assist_dictate(void) {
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

void assist_phrase(int idx, const char *text) {
  prv_waiting(text);
  comm_send(CMD_ASSIST_PHRASE, idx, 0);
}

void assist_deinit(void) {
  if (s_session) {
    dictation_session_destroy(s_session);
    s_session = NULL;
  }
}
