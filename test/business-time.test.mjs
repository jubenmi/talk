import assert from "node:assert/strict";
import test from "node:test";

import {
  defaultPinnedMessageForSession,
  formatTalkSessionDateTime
} from "../api/business-time.js";

test("formats a talk session date-time in Beijing business time", () => {
  assert.equal(
    formatTalkSessionDateTime(new Date("2026-07-28T07:00:00.000Z")),
    "2026-07-28 15:00"
  );
});

test("builds the default pinned message with Beijing business time", () => {
  assert.equal(
    defaultPinnedMessageForSession({
      script_name_snapshot: "雾都",
      store_name_snapshot: "山海店",
      start_at: new Date("2026-07-28T07:00:00.000Z")
    }),
    "置顶：雾都 2026-07-28 15:00，山海店集合。"
  );
});
