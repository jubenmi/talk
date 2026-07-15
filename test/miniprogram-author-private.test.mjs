import assert from "node:assert/strict";
import test from "node:test";

import {
  authorPrivateMessageView,
  authorPrivatePinnedView,
  chatApi,
  isAuthorPrivateProjection,
  publicChatMessages
} from "../miniprogram/api.js";

function dto(overrides = {}) {
  return {
    draft_id: 81,
    content_ref: "text-proposal:81",
    publication_state: "author_only",
    moderation_status: "review",
    moderation_message: "仅自己可见 · 进一步审核",
    published_id: null,
    content: { is_draft: true, content: "待审消息" },
    can_edit: false,
    can_delete: true,
    can_resubmit: false,
    ...overrides
  };
}

test("D46 talk maps a safe proposal to a sender-only bubble excluded from unread input", () => {
  const projection = dto();
  assert.equal(isAuthorPrivateProjection(projection), true);
  const message = authorPrivateMessageView(projection, 7);
  assert.deepEqual(message, {
    id: null,
    draft_id: 81,
    sender_user_id: 7,
    sender_label: "我",
    message_type: "author_private",
    content: "待审消息",
    moderation_message: "仅自己可见 · 进一步审核",
    publication_state: "author_only",
    author_private: projection
  });
  assert.deepEqual(publicChatMessages([{ id: 4, content: "公开消息" }, message]), [
    { id: 4, content: "公开消息" }
  ]);
});

test("D46 talk overlays a pinned proposal without converting the draft id to a message id", () => {
  const projection = dto({
    published_id: 12,
    content: { pinnedMessageText: "待审置顶" }
  });
  assert.deepEqual(authorPrivatePinnedView({ id: 5, content: "公开旧置顶" }, projection), {
    id: 5,
    content: "待审置顶",
    author_private: projection
  });
});

test("D46 talk API sends replacement control separately and exposes exact draft cancellation", async () => {
  const calls = [];
  const api = chatApi({
    dataOf: (response) => response.data,
    request: async (input) => {
      calls.push(input);
      return { data: dto({ draft_id: 82, content_ref: "text-proposal:82" }) };
    }
  });
  await api.sendMessage(12, "重提消息", 81);
  await api.updatePinnedMessage(12, "重提置顶", 83);
  await api.cancelDraft(84);
  assert.deepEqual(calls, [
    {
      url: "/api/sessions/12/messages",
      method: "POST",
      data: { content: "重提消息", replaces_draft_id: 81 }
    },
    {
      url: "/api/sessions/12/chat/pin",
      method: "PATCH",
      data: { pinnedMessageText: "重提置顶", replaces_draft_id: 83 }
    },
    {
      url: "/api/content-moderation/author-drafts/84",
      method: "DELETE"
    }
  ]);
});
