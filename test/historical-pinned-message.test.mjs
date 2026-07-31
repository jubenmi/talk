import assert from "node:assert/strict";
import test from "node:test";

import { ensureDefaultPinnedMessage } from "../api/service.js";

function session(sessionPurpose) {
  return {
    id: 42,
    organizer_user_id: 7,
    session_purpose: sessionPurpose,
    script_name_snapshot: "雾中来信",
    store_name_snapshot: "不羡仙",
    start_at: "2026-07-30 19:30:00"
  };
}

function connectionDouble() {
  const calls = [];
  let pinnedContent = "";
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      const normalized = String(sql).replace(/\s+/g, " ").trim();
      if (normalized.startsWith("SELECT * FROM session_chat_rooms")) {
        return [[{
          id: 5,
          session_id: 42,
          pinned_message_id: null,
          status: "active"
        }]];
      }
      if (normalized.startsWith("INSERT INTO session_messages")) {
        pinnedContent = params[2];
        return [{ insertId: 91 }];
      }
      if (normalized.startsWith("UPDATE session_chat_rooms")) {
        return [{ affectedRows: 1 }];
      }
      if (normalized.includes("FROM session_messages message")) {
        return [[{
          id: 91,
          room_id: 5,
          session_id: 42,
          sender_user_id: 7,
          sender_label: "车头",
          message_type: "pinned",
          content: pinnedContent,
          status: "active"
        }]];
      }
      throw new Error(`Unexpected query: ${normalized}`);
    }
  };
}

test("blank historical notes do not create a room or pinned message", async () => {
  for (const pinnedMessageText of [undefined, "  "]) {
    const connection = connectionDouble();
    assert.equal(
      await ensureDefaultPinnedMessage(
        connection,
        session("historical_record"),
        pinnedMessageText
      ),
      null
    );
    assert.deepEqual(connection.calls, []);
  }
});

test("nonblank historical notes are trimmed before writing the pin", async () => {
  const connection = connectionDouble();
  const result = await ensureDefaultPinnedMessage(
    connection,
    session("historical_record"),
    "  当时换角  "
  );
  assert.equal(result.content, "当时换角");
  const insert = connection.calls.find(({ sql }) =>
    String(sql).includes("INSERT INTO session_messages")
  );
  assert.deepEqual(insert.params, [5, 7, "当时换角"]);
});

test("blank future carpool notes retain the existing default gathering pin", async () => {
  const connection = connectionDouble();
  const result = await ensureDefaultPinnedMessage(
    connection,
    session("future_carpool"),
    undefined
  );
  assert.match(result.content, /集合。/);
  assert.equal(result.content, "置顶：雾中来信 2026-07-30 19:30，不羡仙集合。");
});
