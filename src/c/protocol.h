#pragma once

// Commands from watch to phone
enum {
  CMD_GET_DASHBOARDS = 1,
  CMD_GET_VIEWS = 2,
  CMD_GET_VIEW = 3,
  CMD_PRIMARY = 4,
  CMD_GET_OPTIONS = 5,
  CMD_OPTION = 6,
  CMD_SET_VALUE = 7,
  CMD_GET_DETAIL = 8,
  CMD_CONFIRMED = 10,
  CMD_VIEW_CLOSED = 11,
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
  MSG_OPEN = 112,  // open row idx of the list at level, as if selected (start dashboard/view)
};

// List levels
enum {
  LEVEL_DASHBOARDS = 0,
  LEVEL_VIEWS = 1,
  LEVEL_ITEMS = 2,
  LEVEL_OPTIONS = 3,
};

// Row flags
enum {
  ROW_PRIMARY = 1,
  ROW_ON = 2,
  ROW_UNAVAILABLE = 4,
};
