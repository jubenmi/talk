import { routeSessionPseudoChat } from "./routes.js";
import {
  createSystemSessionMessage,
  ensureDefaultPinnedMessage
} from "./service.js";

export {
  createSessionMessageWithConnection,
  updateSessionPinnedMessageWithConnection
} from "./service.js";

export const sessionPseudoChatExtension = {
  id: "session-pseudo-chat",
  route: routeSessionPseudoChat,
  hooks: {
    async afterSessionCreated({ connection, session, pinnedMessageText }) {
      await ensureDefaultPinnedMessage(connection, session, pinnedMessageText);
    },
    async afterSessionSeatKicked({ connection, sessionId, senderUserId, content }) {
      await createSystemSessionMessage(connection, sessionId, senderUserId, content);
    },
    async afterSessionCancelled({ connection, sessionId, senderUserId, content }) {
      await createSystemSessionMessage(connection, sessionId, senderUserId, content);
    }
  }
};
