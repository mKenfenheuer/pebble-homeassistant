#!/bin/sh
# Used as $BROWSER by `pebble emu-app-config`: fills the settings page with Playwright.
# Runs in the background, because pebble-tool waits for the browser before it serves the return URL.
DIR=$(cd "$(dirname "$0")" && pwd)
NODE_PATH=${NODE_PATH:-$(npm root -g)} nohup node "$DIR/fill_config.js" "$1" >> "${OUT:-/tmp}/browser.log" 2>&1 &
