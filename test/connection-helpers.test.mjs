import assert from "node:assert/strict";
import test from "node:test";

import * as talkApi from "../api/index.js";

test("talk API exports the connection-bound message helper", () => {
  assert.equal(typeof talkApi.createSessionMessageWithConnection, "function");
});

test("talk API exports the connection-bound pinned-message helper", () => {
  assert.equal(typeof talkApi.updateSessionPinnedMessageWithConnection, "function");
});
