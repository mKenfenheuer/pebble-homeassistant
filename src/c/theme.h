#pragma once
#include <pebble.h>

// Home Assistant blue (#03A9F4) maps to VividCerulean on the 64-colour palette.
#define THEME_TITLE_BG PBL_IF_COLOR_ELSE(GColorVividCerulean, GColorBlack)
#define THEME_TITLE_FG GColorWhite
#define THEME_HEADER_BG PBL_IF_COLOR_ELSE(GColorLightGray, GColorBlack)
#define THEME_HEADER_FG PBL_IF_COLOR_ELSE(GColorBlack, GColorWhite)
#define THEME_HIGHLIGHT_BG PBL_IF_COLOR_ELSE(GColorCobaltBlue, GColorBlack)
#define THEME_HIGHLIGHT_FG GColorWhite
#define THEME_SUB_FG PBL_IF_COLOR_ELSE(GColorDarkGray, GColorBlack)
#define THEME_ON PBL_IF_COLOR_ELSE(GColorChromeYellow, GColorBlack)
#define THEME_ACCENT PBL_IF_COLOR_ELSE(GColorVividCerulean, GColorBlack)
