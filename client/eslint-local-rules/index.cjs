/**
 * Local ESLint rules for the client. Loaded from client/eslint.config.js as a
 * plugin under the "praxis" namespace, so a rule below appears in ESLint
 * config as `"praxis/<rule-name>": "warn"`.
 *
 * doc/ERROR_HANDLING.md is the specification these rules enforce.
 */
"use strict";

module.exports = {
  rules: {
    "no-unmarked-silent-catch": require("./no-unmarked-silent-catch.cjs"),
    "no-native-dialogs": require("./no-native-dialogs.cjs"),
    "no-native-select": require("./no-native-select.cjs"),
    "no-raw-upload": require("./no-raw-upload.cjs"),
    "no-hand-rolled-switch": require("./no-hand-rolled-switch.cjs"),
    "require-upload-progress": require("./require-upload-progress.cjs"),
    "panel-below-titlebar": require("./panel-below-titlebar.cjs"),
  },
};
