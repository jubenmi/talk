import { withDatabaseConnection, withTransaction } from "../../../apps/api/src/db/mysql.js";
import { badRequest } from "../../../apps/api/src/http/errors.js";
import {
  requireSessionOwner,
  requireSessionParticipant
} from "../../../apps/api/src/modules/core/session-access.js";
import { mergeAuthorChatView } from "../../../apps/api/src/modules/content-moderation/author-social-read.js";

const MESSAGE_TEXT_RISK_WORDS = [
  "红包",
  "返现",
  "提现",
  "现金奖励",
  "分享奖励",
  "拉人奖励",
  "拉新奖励",
  "抽奖",
  "收款码",
  "平台代收"
];

function requireValue(body, key) {
  const value = body[key];
  if (value === undefined || value === null || value === "") {
    throw badRequest(`${key} is required`);
  }
  return value;
}

function assertMessageTextSafe(label, value) {
  if (value === undefined || value === null || value === "") {
    return;
  }
  const text = String(value);
  const riskWord = MESSAGE_TEXT_RISK_WORDS.find((word) => text.includes(word));
  if (riskWord) {
    throw badRequest(`${label} contains transaction risk text: ${riskWord}`);
  }
}

function messageContent(value) {
  const content = String(requireValue({ content: value }, "content")).trim();
  if (!content) {
    throw badRequest("content is required");
  }
  if (content.length > 500) {
    throw badRequest("content must be 500 characters or fewer");
  }
  assertMessageTextSafe("content", content);
  return content;
}

function formatSessionDateTime(value) {
  if (!value) {
    return "时间待定";
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 16).replace("T", " ");
  }
  return String(value).slice(0, 16);
}

function defaultPinnedMessageForSession(session) {
  return `置顶：${session.script_name_snapshot} ${formatSessionDateTime(
    session.start_at
  )}，${session.store_name_snapshot}集合。`;
}

function pinnedMessageContent(value, session) {
  const fallback = defaultPinnedMessageForSession(session);
  const content = String(value || fallback).trim() || fallback;
  if (content.length > 300) {
    throw badRequest("pinnedMessageText must be 300 characters or fewer");
  }
  assertMessageTextSafe("pinnedMessageText", content);
  return content;
}

function messageRow(row) {
  return {
    ...row,
    id: Number(row.id),
    room_id: Number(row.room_id),
    session_id: Number(row.session_id),
    sender_user_id: Number(row.sender_user_id),
    message_type: row.message_type || "normal",
    sender_label: row.sender_label || "玩家"
  };
}

function roomRow(row) {
  return {
    ...row,
    id: Number(row.id),
    session_id: Number(row.session_id),
    pinned_message_id: row.pinned_message_id ? Number(row.pinned_message_id) : null
  };
}

async function ensureSessionChatRoom(connection, sessionId) {
  const [existingRows] = await connection.query(
    "SELECT * FROM session_chat_rooms WHERE session_id = ? LIMIT 1",
    [sessionId]
  );
  if (existingRows[0]) {
    return roomRow(existingRows[0]);
  }

  const [result] = await connection.query(
    "INSERT INTO session_chat_rooms (session_id) VALUES (?)",
    [sessionId]
  );
  return roomRow({
    id: result.insertId,
    session_id: sessionId,
    pinned_message_id: null,
    status: "active"
  });
}

async function selectMessageById(connection, messageId) {
  const [rows] = await connection.query(
    `
      SELECT
        message.*,
        room.session_id,
        CASE
          WHEN message.sender_user_id = session.organizer_user_id THEN '车头'
          ELSE COALESCE(seat.name, '玩家')
        END AS sender_label
      FROM session_messages message
      JOIN session_chat_rooms room ON room.id = message.room_id
      JOIN sessions session ON session.id = room.session_id
      LEFT JOIN (
        SELECT session_id, confirmed_user_id, MIN(name) AS name
        FROM session_seats
        WHERE status IN ('confirmed', 'locked')
        GROUP BY session_id, confirmed_user_id
      ) seat
        ON seat.session_id = room.session_id
        AND seat.confirmed_user_id = message.sender_user_id
      WHERE message.id = ?
      LIMIT 1
    `,
    [messageId]
  );
  return rows[0] ? messageRow(rows[0]) : null;
}

async function listRoomMessages(connection, roomId, options = {}) {
  const messageTypes = options.includePinned
    ? ["normal", "system", "pinned"]
    : ["normal", "system"];
  const [rows] = await connection.query(
    `
      SELECT
        message.*,
        room.session_id,
        CASE
          WHEN message.sender_user_id = session.organizer_user_id THEN '车头'
          ELSE COALESCE(seat.name, '玩家')
        END AS sender_label
      FROM session_messages message
      JOIN session_chat_rooms room ON room.id = message.room_id
      JOIN sessions session ON session.id = room.session_id
      LEFT JOIN (
        SELECT session_id, confirmed_user_id, MIN(name) AS name
        FROM session_seats
        WHERE status IN ('confirmed', 'locked')
        GROUP BY session_id, confirmed_user_id
      ) seat
        ON seat.session_id = room.session_id
        AND seat.confirmed_user_id = message.sender_user_id
      WHERE message.room_id = ?
        AND message.status = 'active'
        AND message.message_type IN (?, ?, ?)
      ORDER BY message.created_at ASC, message.id ASC
      LIMIT 100
    `,
    [roomId, messageTypes[0], messageTypes[1], messageTypes[2] || messageTypes[1]]
  );
  return rows.map(messageRow);
}

async function getRoomPinnedMessage(connection, room) {
  if (!room.pinned_message_id) {
    return null;
  }
  const message = await selectMessageById(connection, room.pinned_message_id);
  if (!message || message.status !== "active" || message.message_type !== "pinned") {
    return null;
  }
  return message;
}

async function upsertPinnedMessage(connection, session, room, content) {
  const existing = await getRoomPinnedMessage(connection, room);
  if (existing) {
    await connection.query(
      `
        UPDATE session_messages
        SET content = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      [content, existing.id]
    );
    return selectMessageById(connection, existing.id);
  }

  const [result] = await connection.query(
    `
      INSERT INTO session_messages (room_id, sender_user_id, message_type, content)
      VALUES (?, ?, 'pinned', ?)
    `,
    [room.id, session.organizer_user_id, content]
  );
  await connection.query(
    "UPDATE session_chat_rooms SET pinned_message_id = ? WHERE id = ?",
    [result.insertId, room.id]
  );
  return selectMessageById(connection, result.insertId);
}

export async function createSystemSessionMessage(
  connection,
  sessionId,
  senderUserId,
  content
) {
  const room = await ensureSessionChatRoom(connection, sessionId);
  const [result] = await connection.query(
    `
      INSERT INTO session_messages (room_id, sender_user_id, message_type, content)
      VALUES (?, ?, 'system', ?)
    `,
    [room.id, senderUserId, content]
  );
  return selectMessageById(connection, result.insertId);
}

export async function ensureDefaultPinnedMessage(
  connection,
  session,
  pinnedMessageText
) {
  if (
    session?.session_purpose === "historical_record" &&
    !String(pinnedMessageText ?? "").trim()
  ) {
    return null;
  }
  const room = await ensureSessionChatRoom(connection, session.id);
  return upsertPinnedMessage(
    connection,
    session,
    room,
    pinnedMessageContent(pinnedMessageText, session)
  );
}

export async function getSessionChat(user, sessionId, options = {}) {
  return withDatabaseConnection(async (connection) => {
    await requireSessionParticipant(connection, sessionId, user);
    const room = await ensureSessionChatRoom(connection, sessionId);
    const pinnedMessage = await getRoomPinnedMessage(connection, room);
    const messages = await listRoomMessages(connection, room.id);
    const chat = {
      room,
      pinnedMessage,
      messages
    };
    const authorTextReader = options.authorTextReader;
    if (typeof authorTextReader?.find !== "function") return chat;
    const messageProjection = await authorTextReader.find(connection, {
      userId: user.user.id,
      action: "create_session_message",
      targetSubjectId: String(sessionId)
    });
    const pinProjection = await authorTextReader.find(connection, {
      userId: user.user.id,
      action: "update_session_pinned_message",
      targetSubjectId: String(sessionId)
    });
    return mergeAuthorChatView(chat, {
      userId: user.user.id,
      messageProjection,
      pinProjection
    });
  });
}

export async function listSessionMessages(user, sessionId, options = {}) {
  return withDatabaseConnection(async (connection) => {
    await requireSessionParticipant(connection, sessionId, user);
    const room = await ensureSessionChatRoom(connection, sessionId);
    const messages = await listRoomMessages(connection, room.id);
    const authorTextReader = options.authorTextReader;
    if (typeof authorTextReader?.find !== "function") return messages;
    const messageProjection = await authorTextReader.find(connection, {
      userId: user.user.id,
      action: "create_session_message",
      targetSubjectId: String(sessionId)
    });
    return mergeAuthorChatView({ messages }, {
      userId: user.user.id,
      messageProjection
    }).messages;
  });
}

export async function createSessionMessageWithConnection(connection, user, sessionId, body) {
  const session = await requireSessionParticipant(connection, sessionId, user);
  if (session.status === "cancelled") {
    throw badRequest("Cancelled session cannot receive messages");
  }

  const [result] = await connection.query(
    `
      INSERT INTO session_messages (room_id, sender_user_id, message_type, content)
      VALUES (?, ?, 'normal', ?)
    `,
    [
      (await ensureSessionChatRoom(connection, sessionId)).id,
      user.user.id,
      messageContent(body.content)
    ]
  );
  return selectMessageById(connection, result.insertId);
}

export async function createSessionMessage(user, sessionId, body) {
  return withTransaction((connection) =>
    createSessionMessageWithConnection(connection, user, sessionId, body)
  );
}

export async function updateSessionPinnedMessageWithConnection(connection, user, sessionId, body) {
  const session = await requireSessionOwner(connection, sessionId, user);
  const pinnedMessageText =
    body.pinnedMessageText === undefined ? body.content : body.pinnedMessageText;
  const room = await ensureSessionChatRoom(connection, sessionId);
  const pinnedMessage = await upsertPinnedMessage(
    connection,
    session,
    room,
    pinnedMessageContent(pinnedMessageText, session)
  );
  return {
    room: await ensureSessionChatRoom(connection, sessionId),
    pinnedMessage
  };
}

export async function updateSessionPinnedMessage(user, sessionId, body) {
  return withTransaction((connection) =>
    updateSessionPinnedMessageWithConnection(connection, user, sessionId, body)
  );
}
