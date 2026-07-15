import assert from "node:assert/strict";
import test from "node:test";

import { routeSessionPseudoChat } from "../api/routes.js";

function routeContext({ method, pathname, moderateCoveredText }) {
  const responses = [];
  return {
    context: {
      body: { content: "safe text" },
      authorPrivateResponseHeaders: () => ({ "cache-control": "private, no-store" }),
      authorTextReader: null,
      getAuthUser: async () => ({ user: { id: 7 } }),
      idMatch: (value, expression) => Number(value.match(expression)?.[1] || 0),
      jsonResponse: (_response, statusCode, payload) => responses.push({ statusCode, payload }),
      moderateCoveredText,
      moderatedTextHeaders: () => ({}),
      moderatedTextHttpStatus: (_result, publicStatus) => publicStatus,
      request: { method },
      response: {},
      url: new URL(`https://example.test${pathname}`)
    },
    responses
  };
}

test("pseudo-chat mutations require the D45 moderation boundary", async () => {
  const { context } = routeContext({
    method: "POST",
    pathname: "/api/sessions/12/messages"
  });

  await assert.rejects(
    () => routeSessionPseudoChat(context),
    /D45 text moderation boundary must be configured/
  );
});

test("pseudo-chat message mutations use the D45 moderation result", async () => {
  const moderatedResult = { id: 42, kind: "session_message" };
  let moderationInput;
  const { context, responses } = routeContext({
    method: "POST",
    pathname: "/api/sessions/12/messages",
    moderateCoveredText: async (input) => {
      moderationInput = input;
      return moderatedResult;
    }
  });

  assert.equal(await routeSessionPseudoChat(context), true);
  assert.deepEqual(moderationInput, {
    request: context.request,
    user: { user: { id: 7 } },
    action: "create_session_message",
    subjectId: "12",
    body: context.body,
    context: { sessionId: 12 }
  });
  assert.deepEqual(responses, [{ statusCode: 201, payload: { ok: true, data: moderatedResult } }]);
});

test("pseudo-chat pinned-message mutations use the D45 moderation result", async () => {
  const moderatedResult = { id: 43, kind: "session_pinned_message" };
  let moderationInput;
  const { context, responses } = routeContext({
    method: "PATCH",
    pathname: "/api/sessions/12/chat/pin",
    moderateCoveredText: async (input) => {
      moderationInput = input;
      return moderatedResult;
    }
  });

  assert.equal(await routeSessionPseudoChat(context), true);
  assert.deepEqual(moderationInput, {
    request: context.request,
    user: { user: { id: 7 } },
    action: "update_session_pinned_message",
    subjectId: "12",
    body: context.body,
    context: { sessionId: 12 }
  });
  assert.deepEqual(responses, [{ statusCode: 200, payload: { ok: true, data: moderatedResult } }]);
});
