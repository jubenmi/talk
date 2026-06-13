import {
  createSessionMessage,
  getSessionChat,
  listSessionMessages,
  updateSessionPinnedMessage
} from "./service.js";

export async function routeSessionPseudoChat(context) {
  const { body, getAuthUser, idMatch, jsonResponse, request, response, url } = context;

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
    jsonResponse(response, 200, {
      ok: true,
      data: await updateSessionPinnedMessage(user, sessionChatPinId, body)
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
    jsonResponse(response, 201, {
      ok: true,
      data: await createSessionMessage(user, sessionMessagesId, body)
    });
    return true;
  }

  return false;
}
