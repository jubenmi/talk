import assert from "node:assert/strict";
import test from "node:test";
import { chatComponentUrls, loadChatComponent, loadService } from "./helpers/source.mjs";

test("default session pin converts UTC Date and ISO instants to Beijing wall time", async () => {
  const { defaultPinnedMessageForSession } = await loadService(["defaultPinnedMessageForSession"]);
  for (const start_at of [new Date("2026-09-06T16:30:00Z"), "2026-09-06T16:30:00Z", "2026-09-07 00:30:00"]) {
    assert.equal(defaultPinnedMessageForSession({
      script_name_snapshot: "测试剧本", store_name_snapshot: "测试店", start_at
    }), "置顶：测试剧本 2026-09-07 00:30，测试店集合。");
  }
});

for (const url of chatComponentUrls) {
  test(`${url.pathname.includes("/apps/") ? "active" : "package"} chat time formats UTC/offset instants and Beijing wall time consistently`, async () => {
    const component = await loadChatComponent(url);
    for (const value of ["2026-09-06T16:30:00Z", "2026-09-07T00:30:00+08:00", "2026-09-07 00:30:00"]) {
      assert.equal(component.methods.timeText(value), "09-07 00:30");
    }
    assert.equal(component.methods.timeText(null), "");
  });
}

test("message window contains the newest 100 rows in chronological order with stable ID ties", async () => {
  const { listRoomMessages } = await loadService(["listRoomMessages"]);
  const stored = Array.from({ length: 125 }, (_, index) => ({
    id: index + 1,
    room_id: 7, session_id: 3, sender_user_id: 2,
    message_type: "normal", status: "active",
    created_at: `2026-09-07T00:${String(Math.floor(index / 3)).padStart(2, "0")}:00Z`
  }));
  stored.push({ ...stored[124], id: 126, message_type: "pinned" });
  stored.push({ ...stored[124], id: 127, status: "deleted" });
  stored.push({ ...stored[124], id: 128, room_id: 8 });
  const connection = {
    query: async (sql, parameters) => {
      assert.match(sql, /message\.status = 'active'/);
      const order = sql.match(/ORDER BY message\.created_at (ASC|DESC), message\.id (ASC|DESC)/);
      assert.ok(order, "database query must tie-break message timestamps by ID");
      const rows = stored.filter((row) => row.room_id === parameters[0] && row.status === "active" && parameters.slice(1).includes(row.message_type));
      rows.sort((a, b) => (a.created_at.localeCompare(b.created_at) * (order[1] === "DESC" ? -1 : 1)) || ((a.id - b.id) * (order[2] === "DESC" ? -1 : 1)));
      return [rows.slice(0, Number(sql.match(/LIMIT (\d+)/)[1]))];
    }
  };
  const messages = await listRoomMessages(connection, 7);
  assert.deepEqual(messages.map((row) => row.id), Array.from({ length: 100 }, (_, index) => index + 26));
});
