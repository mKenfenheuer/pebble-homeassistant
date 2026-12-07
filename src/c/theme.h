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
// View divider inside a dashboard list: darker than the title bar, different from the grey sections
#define THEME_VIEW_BG PBL_IF_COLOR_ELSE(GColorOxfordBlue, GColorBlack)
#define THEME_VIEW_FG GColorWhite

// The SDK has no display-size helper. Emery (Pebble Time 2, 200x228) gets larger fonts and rows.
#if defined(PBL_PLATFORM_EMERY)
#define PBL_IF_DISPLAY_LARGE_ELSE(if_true, if_false) (if_true)
#else
#define PBL_IF_DISPLAY_LARGE_ELSE(if_true, if_false) (if_false)
#endif
