import {
  createSessionMessage,
  getSessionChat,
  listSessionMessages,
  updateSessionPinnedMessage
} from "./service.js";

export async function routeSessionPseudoChat(context) {
  const {
    body,
    authorPrivateResponseHeaders,
    authorTextReader,
    getAuthUser,
    idMatch,
    jsonResponse,
    moderateCoveredText,
    moderatedTextHeaders,
    moderatedTextHttpStatus,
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
    const chat = await getSessionChat(user, sessionChatId, { authorTextReader });
    jsonResponse(response, 200, {
      ok: true,
      data: chat
    }, authorPrivateResponseHeaders(chat));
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
    jsonResponse(response, moderatedTextHttpStatus(moderated, 200), {
      ok: true,
      data: moderated ?? await updateSessionPinnedMessage(user, sessionChatPinId, body)
    }, moderatedTextHeaders(moderated));
    return true;
  }

  const sessionMessagesId = idMatch(
    url.pathname,
    /^\/api\/sessions\/(\d+)\/messages$/
  );
  if (request.method === "GET" && sessionMessagesId) {
    const user = await getAuthUser(request);
    const messages = await listSessionMessages(user, sessionMessagesId, { authorTextReader });
    jsonResponse(response, 200, {
      ok: true,
      data: messages
    }, authorPrivateResponseHeaders(messages));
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
    jsonResponse(response, moderatedTextHttpStatus(moderated, 201), {
      ok: true,
      data: moderated ?? await createSessionMessage(user, sessionMessagesId, body)
    }, moderatedTextHeaders(moderated));
    return true;
  }

  return false;
}
