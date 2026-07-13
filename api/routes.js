import {
  createSessionMessage,
  getSessionChat,
  listSessionMessages,
  updateSessionPinnedMessage
} from "./service.js";

export async function routeSessionPseudoChat(context) {
  const {
    body,
    getAuthUser,
    idMatch,
    jsonResponse,
    moderateCoveredText,
    request,
    response,
    url
  } = context;

  async function moderateTalkText(input) {
    if (typeof moderateCoveredText !== "function") {
      throw new TypeError("D45 text moderation boundary must be configured");
    }
    return moderateCoveredText(input);
  }

  const sessionChatId = idMatch(url.pathname, /^\/api\/sessions\/(\d+)\/chat$/);
  if (request.method === "GET" && sessionChatId) {
    const user = await getAuthUser(request);
    jsonResponse(response, 200, {
      ok: true,
      data: await getSessionChat(user, sessionChatId)
    });
    return true;
  }

  const sessionChatPinId = idMatch(
    url.pathname,
    /^\/api\/sessions\/(\d+)\/chat\/pin$/
  );
  if (request.method === "PATCH" && sessionChatPinId) {
    const user = await getAuthUser(request);
    const moderated = await moderateTalkText({
      request,
      user,
      action: "update_session_pinned_message",
      subjectId: String(sessionChatPinId),
      body,
      context: { sessionId: Number(sessionChatPinId) }
    });
    jsonResponse(response, 200, {
      ok: true,
      data: moderated ?? await updateSessionPinnedMessage(user, sessionChatPinId, body)
    });
    return true;
  }

  const sessionMessagesId = idMatch(
    url.pathname,
    /^\/api\/sessions\/(\d+)\/messages$/
  );
  if (request.method === "GET" && sessionMessagesId) {
    const user = await getAuthUser(request);
    jsonResponse(response, 200, {
      ok: true,
      data: await listSessionMessages(user, sessionMessagesId)
    });
    return true;
  }
  if (request.method === "POST" && sessionMessagesId) {
    const user = await getAuthUser(request);
    const moderated = await moderateTalkText({
      request,
      user,
      action: "create_session_message",
      subjectId: String(sessionMessagesId),
      body,
      context: { sessionId: Number(sessionMessagesId) }
    });
    jsonResponse(response, 201, {
      ok: true,
      data: moderated ?? await createSessionMessage(user, sessionMessagesId, body)
    });
    return true;
  }

  return false;
}
