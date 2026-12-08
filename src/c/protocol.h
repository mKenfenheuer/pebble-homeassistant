#pragma once

// Commands from watch to phone
enum {
  CMD_GET_DASHBOARDS = 1,
  CMD_GET_DASHBOARD = 2,  // all views of a dashboard in one list
  CMD_PRIMARY = 4,
  CMD_GET_OPTIONS = 5,
  CMD_OPTION = 6,
  CMD_SET_VALUE = 7,
  CMD_GET_DETAIL = 8,
  CMD_CONFIRMED = 10,
  CMD_VIEW_CLOSED = 11,
  CMD_CODE = 12,  // value = entered digits with a leading 1
  CMD_GET_ASSIST = 13,     // list for the Assist window: dictation and saved phrases
  CMD_ASSIST_TEXT = 14,    // text = dictated question
  CMD_ASSIST_PHRASE = 15,  // idx = saved phrase
  CMD_ASSIST_LISTEN = 16,  // watch microphone stream starts: prepare the Assist pipeline
  CMD_ASSIST_CANCEL = 17,  // the user cancelled the microphone stream: discard it
};

// Commands from phone to watch
enum {
  MSG_LIST_BEGIN = 101,
  MSG_SECTION = 102,
  MSG_ROWS = 103,
  MSG_LIST_END = 104,
  MSG_TOAST = 105,
  MSG_ADJUST = 106,
  MSG_DETAIL = 107,
  MSG_ROW_UPDATE = 108,
  MSG_ERROR = 109,
  MSG_CONFIRM = 110,
  MSG_READY = 111,
  MSG_FOCUS = 113,  // select the first row of section sec
  MSG_CODE = 114,   // ask for a code (alarm panel, lock)
  MSG_MIC_STOP = 115,
  MSG_ANSWER = 116,    // Assist: sub = question (small), text = answer (large)  // Home Assistant detected the end of speech: stop the microphone
  MSG_OPEN = 112,  // open row idx of the list at level, as if selected (start dashboard/view)
};

// List levels
enum {
  LEVEL_DASHBOARDS = 0,
  LEVEL_ITEMS = 2,
  LEVEL_OPTIONS = 3,
  LEVEL_ASSIST = 4,
};

// Special row ids
enum {
  ROW_ID_ASSIST = -2,   // dashboard list: opens the Assist window
  ROW_ID_DICTATE = -1,  // Assist window: speak (microphone stream, or dictation without one)
};

// CMD_GET_DASHBOARDS value: do not open the start dashboard (quick launch into Assist)
enum {
  DASHBOARDS_NO_START = 1,
};

// Row flags
enum {
  ROW_PRIMARY = 1,
  ROW_ON = 2,
  ROW_UNAVAILABLE = 4,
};

// Section flags
enum {
  SECTION_VIEW = 1,  // first section of a view: draw the view title as a coloured divider
};

// Adjust dialog flags
enum {
  ADJUST_TIME = 1,  // value is minutes since midnight, shown as HH:MM
};
