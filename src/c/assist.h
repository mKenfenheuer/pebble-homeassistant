#pragma once
#include <pebble.h>

// Starts a spoken question: the watch microphone streams raw audio to the phone, which runs Home
// Assistant's Assist pipeline (speech-to-text, then the conversation agent). Watches without the
// microphone API (basalt) fall back to system dictation.
void assist_listen(void);
void assist_mic_stop(void);
void assist_phrase(int idx, const char *text);
void assist_deinit(void);
