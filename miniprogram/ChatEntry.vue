<template>
  <view>
    <button v-if="showChatEntry" class="chat-float-button" @click="openChatModal">
      <text class="chat-float-icon">聊</text>
      <text class="chat-float-text">车友</text>
      <text v-if="unreadCount > 0" class="chat-unread-badge">{{ unreadBadgeText }}</text>
    </button>

    <view v-if="chatModalOpen" class="chat-modal-mask" @click="closeChatModal">
      <view class="chat-modal" @click.stop>
        <view class="chat-modal-head">
          <view>
            <view class="chat-modal-title">车内聊天</view>
            <view class="chat-modal-subtitle">上车玩家可见，每 3 秒刷新。</view>
          </view>
          <button class="chat-modal-close" @click="closeChatModal">关闭</button>
        </view>

        <scroll-view scroll-y class="chat-modal-body">
          <view v-if="pinnedMessage" class="pinned-message">
            <view class="pinned-label">置顶</view>
            <view class="pinned-text">{{ pinnedMessage.content }}</view>
            <view v-if="pinnedMessage.author_private" class="draft-status">
              {{ pinnedMessage.author_private.moderation_message }}
            </view>
          </view>

          <view v-if="messageStatusText" class="notice">{{ messageStatusText }}</view>

          <view class="message-list">
            <view v-if="messages.length === 0 && canChat" class="empty">
              还没有留言，先发一句确认信息。
            </view>
            <view
              v-for="message in messages"
              :key="message.id || `draft-${message.draft_id}`"
              class="message-item"
              :class="{ mine: isMine(message) }"
            >
              <view class="message-meta">
                <text>{{ message.sender_label || "玩家" }}</text>
                <text>{{ timeText(message.created_at) }}</text>
              </view>
              <view class="message-content">{{ message.content }}</view>
              <view v-if="isAuthorPrivate(message)" class="draft-status">
                {{ message.moderation_message }}
              </view>
              <view v-if="isAuthorPrivate(message)" class="draft-actions">
                <button
                  v-if="message.author_private.can_resubmit"
                  class="draft-button"
                  @click="editRejectedMessage(message)"
                >编辑重发</button>
                <button class="draft-button" @click="cancelMessageDraft(message)">取消</button>
              </view>
            </view>
          </view>
        </scroll-view>

        <view class="message-compose">
          <input
            v-model="draftMessage"
            class="message-input"
            placeholder="输入留言"
            placeholder-class="placeholder"
            confirm-type="send"
            :disabled="!canComposeMessage"
            @confirm="sendMessage"
          />
          <button
            class="button compact"
            :class="{ disabled: !canSendMessage }"
            :disabled="!canSendMessage"
            @click="sendMessage"
          >
            {{ replacementDraftId ? "重新提交" : "发送" }}
          </button>
        </view>
      </view>
    </view>
  </view>
</template>

<script>
import { formatBeijingShortDateTime } from "@pinche/shared";
import {
  authorPrivateMessageView,
  chatApi,
  isAuthorPrivateProjection,
  publicChatMessages
} from "./api.js";

export default {
  props: {
    sessionId: { type: [String, Number], default: "" },
    session: { type: Object, default: () => ({}) },
    currentUserId: { type: [String, Number], default: "" },
    focusChatOnLoad: { type: Boolean, default: false },
    authTools: { type: Object, required: true }
  },
  data() {
    return {
      pinnedMessage: null,
      messages: [],
      draftMessage: "",
      replacementDraftId: null,
      sendingMessage: false,
      messageStatusText: "",
      canChat: false,
      chatModalOpen: false,
      unreadCount: 0,
      lastSeenMessageId: "",
      localUserId: this.currentUserId || "",
      focusOpened: false,
      messageTimer: null,
      focusTimer: null,
      pollingActive: false,
      chatDisposed: false,
      chatGeneration: 0,
      chatLoadFlight: null,
      pollingStartFlight: null
    };
  },
  computed: {
    api() {
      return chatApi(this.authTools);
    },
    canSendMessage() {
      return (
        !this.sendingMessage &&
        this.canComposeMessage &&
        Boolean(this.draftMessage.trim())
      );
    },
    activeMessageDraft() {
      return [...this.messages].reverse().find((message) => this.isAuthorPrivate(message)) || null;
    },
    canComposeMessage() {
      if (!this.canChat || this.session.status === "cancelled") return false;
      if (!this.activeMessageDraft) return true;
      return Boolean(
        this.replacementDraftId &&
        Number(this.activeMessageDraft.draft_id) === Number(this.replacementDraftId) &&
        this.activeMessageDraft.author_private.can_resubmit
      );
    },
    showChatEntry() {
      return Boolean(this.sessionId && this.canChat && !this.chatModalOpen);
    },
    unreadBadgeText() {
      return this.unreadCount > 99 ? "99+" : String(this.unreadCount);
    }
  },
  watch: {
    currentUserId(value) {
      this.localUserId = value || "";
    },
    sessionId() {
      this.resetChatState();
      this.startMessagePolling();
      this.openFocusedChatOnce();
    },
    focusChatOnLoad() {
      this.openFocusedChatOnce();
    }
  },
  mounted() {
    this.start();
  },
  beforeUnmount() {
    this.chatDisposed = true;
    this.stop();
  },
  methods: {
    start() {
      if (this.chatDisposed) return Promise.resolve(false);
      this.pollingActive = true;
      const started = this.startMessagePolling();
      this.openFocusedChatOnce();
      return started;
    },
    stop() {
      this.pollingActive = false;
      this.invalidateChatRequests();
      this.stopMessagePolling();
      this.clearFocusTimer();
    },
    clearFocusTimer() {
      if (this.focusTimer !== null) clearTimeout(this.focusTimer);
      this.focusTimer = null;
    },
    isCurrentChat(generation, sessionId) {
      return this.pollingActive && !this.chatDisposed &&
        generation === this.chatGeneration && String(sessionId) === String(this.sessionId);
    },
    invalidateChatRequests() {
      this.chatGeneration += 1;
      this.chatLoadFlight = null;
      this.pollingStartFlight = null;
      this.sendingMessage = false;
    },
    resetChatState() {
      this.invalidateChatRequests();
      this.stopMessagePolling();
      this.clearFocusTimer();
      this.pinnedMessage = null;
      this.messages = [];
      this.draftMessage = "";
      this.replacementDraftId = null;
      this.messageStatusText = "";
      this.canChat = false;
      this.chatModalOpen = false;
      this.unreadCount = 0;
      this.lastSeenMessageId = "";
      this.focusOpened = false;
    },
    openFocusedChatOnce() {
      if (!this.pollingActive || this.chatDisposed || !this.focusChatOnLoad ||
          this.focusOpened || this.focusTimer !== null || !this.sessionId) {
        return;
      }
      const generation = this.chatGeneration;
      const sessionId = this.sessionId;
      this.focusTimer = setTimeout(() => {
        this.focusTimer = null;
        if (!this.isCurrentChat(generation, sessionId)) return;
        this.focusOpened = true;
        this.openChatModal();
      }, 300);
    },
    async startMessagePolling() {
      if (!this.pollingActive || this.chatDisposed || !this.sessionId || this.sessionId === "d1-demo") {
        return false;
      }
      if (this.messageTimer) return true;
      if (this.pollingStartFlight) return this.pollingStartFlight;
      const generation = this.chatGeneration;
      const sessionId = this.sessionId;
      const flight = this.loadChat().then((loaded) => {
        if (!loaded || !this.isCurrentChat(generation, sessionId)) return false;
        if (!this.messageTimer) this.messageTimer = setInterval(this.pollMessages, 3000);
        return true;
      });
      this.pollingStartFlight = flight;
      try {
        return await flight;
      } finally {
        if (this.pollingStartFlight === flight) this.pollingStartFlight = null;
      }
    },
    stopMessagePolling() {
      if (this.messageTimer) {
        clearInterval(this.messageTimer);
        this.messageTimer = null;
      }
    },
    pollMessages() {
      return this.loadChat({ silent: true });
    },
    async loadChat(options = {}) {
      if (!this.pollingActive || this.chatDisposed || !this.sessionId || this.sessionId === "d1-demo") {
        return false;
      }
      if (this.chatLoadFlight) return this.chatLoadFlight;
      const generation = this.chatGeneration;
      const sessionId = this.sessionId;
      const flight = (async () => {
        try {
          const chat = await this.api.loadChat(sessionId);
          if (!this.isCurrentChat(generation, sessionId)) return false;
          const nextMessages = chat.messages || [];
          this.pinnedMessage = chat.pinnedMessage || null;
          this.updateUnreadCount(nextMessages);
          this.messages = nextMessages;
          if (this.replacementDraftId && !nextMessages.some((message) => (
            this.isAuthorPrivate(message) &&
            Number(message.draft_id) === Number(this.replacementDraftId)
          ))) {
            this.replacementDraftId = null;
          }
          this.canChat = true;
          this.messageStatusText = "";
          return true;
        } catch (error) {
          if (!this.isCurrentChat(generation, sessionId)) return false;
          this.canChat = false;
          this.chatModalOpen = false;
          this.unreadCount = 0;
          this.lastSeenMessageId = "";
          this.stopMessagePolling();
          if (!options.silent) {
            this.messageStatusText = this.messageErrorText(error);
          }
          return false;
        }
      })();
      this.chatLoadFlight = flight;
      try {
        return await flight;
      } finally {
        if (this.chatLoadFlight === flight) this.chatLoadFlight = null;
      }
    },
    async openChatModal() {
      const generation = this.chatGeneration;
      const sessionId = this.sessionId;
      if (!this.isCurrentChat(generation, sessionId)) return;
      const loaded = this.canChat || (await this.loadChat());
      if (!this.isCurrentChat(generation, sessionId) || (!loaded && !this.canChat)) {
        return;
      }
      this.chatModalOpen = true;
      this.markChatRead();
      this.startMessagePolling();
    },
    closeChatModal() {
      this.chatModalOpen = false;
    },
    updateUnreadCount(nextMessages = []) {
      const publicMessages = publicChatMessages(nextMessages);
      const latestId = this.latestMessageId(publicMessages);
      if (!latestId) {
        this.unreadCount = 0;
        this.lastSeenMessageId = "";
        return;
      }
      if (this.chatModalOpen) {
        this.markChatRead(publicMessages);
        return;
      }
      if (!this.lastSeenMessageId) {
        this.lastSeenMessageId = latestId;
        this.unreadCount = 0;
        return;
      }
      const lastSeenIndex = publicMessages.findIndex((message) => {
        return String(message.id) === String(this.lastSeenMessageId);
      });
      this.unreadCount =
        lastSeenIndex === -1
          ? publicMessages.length
          : Math.max(0, publicMessages.length - lastSeenIndex - 1);
    },
    markChatRead(messages = this.messages) {
      this.lastSeenMessageId = this.latestMessageId(publicChatMessages(messages));
      this.unreadCount = 0;
    },
    latestMessageId(messages = []) {
      const latest = messages[messages.length - 1];
      return latest?.id ? String(latest.id) : "";
    },
    messageErrorText(error) {
      if (error?.statusCode === 401) {
        return "登录并上车后可查看车内聊天。";
      }
      if (error?.statusCode === 403) {
        return "只有车头和已上车玩家可以查看与发送聊天。";
      }
      return "聊天加载失败，请稍后重试。";
    },
    async sendMessage() {
      const generation = this.chatGeneration;
      const sessionId = this.sessionId;
      if (!this.isCurrentChat(generation, sessionId) || !this.canSendMessage) {
        return;
      }
      const draftMessage = this.draftMessage;
      const replacementDraftId = this.replacementDraftId;
      this.sendingMessage = true;
      try {
        const loggedIn = await this.ensureLogin();
        if (!loggedIn || !this.isCurrentChat(generation, sessionId)) return;
        const result = await this.api.sendMessage(
          sessionId,
          draftMessage.trim(),
          replacementDraftId
        );
        if (!this.isCurrentChat(generation, sessionId)) return;
        const message = authorPrivateMessageView(result, this.localUserId || this.currentUserId) || result;
        if (message) {
          this.messages = [
            ...this.messages.filter((entry) => (
              !replacementDraftId ||
              Number(entry.draft_id) !== Number(replacementDraftId)
            )),
            message
          ];
          if (this.chatModalOpen) {
            this.markChatRead(this.messages);
          }
        }
        if (Number(this.replacementDraftId) === Number(replacementDraftId)) {
          const unchanged = this.draftMessage === draftMessage;
          if (unchanged) this.draftMessage = "";
          this.replacementDraftId = !unchanged && this.isAuthorPrivate(message) ? message.draft_id : null;
        }
        this.canChat = true;
        this.messageStatusText = message?.moderation_message || "";
        this.startMessagePolling();
      } catch (error) {
        if (!this.isCurrentChat(generation, sessionId)) return;
        this.messageStatusText = this.messageErrorText(error);
      } finally {
        if (this.isCurrentChat(generation, sessionId)) this.sendingMessage = false;
      }
    },
    async ensureLogin() {
      const generation = this.chatGeneration;
      const sessionId = this.sessionId;
      if (!this.isCurrentChat(generation, sessionId)) return false;
      const auth = await this.authTools.ensureLoggedIn({
        content: "登录后继续使用车内留言。",
        failTitle: "登录失败"
      });
      if (!this.isCurrentChat(generation, sessionId)) return false;
      if (auth?.user) {
        this.localUserId = auth.user.id;
        return true;
      }
      this.messageStatusText = "登录失败，未发送。";
      return false;
    },
    isMine(message) {
      const userId = this.localUserId || this.currentUserId;
      return userId && Number(message.sender_user_id) === Number(userId);
    },
    isAuthorPrivate(message) {
      return isAuthorPrivateProjection(message?.author_private);
    },
    editRejectedMessage(message) {
      if (!this.isAuthorPrivate(message) || !message.author_private.can_resubmit) return;
      this.draftMessage = message.content || "";
      this.replacementDraftId = message.draft_id;
      this.messageStatusText = "修改后重新提交审核，提交前仍仅自己可见。";
    },
    async cancelMessageDraft(message) {
      const generation = this.chatGeneration;
      const sessionId = this.sessionId;
      if (!this.isCurrentChat(generation, sessionId) || !this.isAuthorPrivate(message)) return;
      try {
        await this.api.cancelDraft(message.draft_id);
        if (!this.isCurrentChat(generation, sessionId)) return;
        this.messages = this.messages.filter((entry) => (
          Number(entry.draft_id) !== Number(message.draft_id)
        ));
        if (Number(this.replacementDraftId) === Number(message.draft_id)) {
          this.replacementDraftId = null;
          this.draftMessage = "";
        }
        this.messageStatusText = "已取消这条待审消息。";
      } catch (error) {
        if (!this.isCurrentChat(generation, sessionId)) return;
        this.messageStatusText = this.messageErrorText(error);
      }
    },
    timeText(value) {
      return formatBeijingShortDateTime(value, "");
    }
  }
};
</script>

<style scoped>
.notice,
.empty {
  margin-top: 14rpx;
  padding: 16rpx;
  border-radius: 8rpx;
  background: #eef7f4;
  color: #1f7a68;
  font-size: 24rpx;
  line-height: 1.5;
}

.draft-status {
  margin-top: 8rpx;
  color: #9a6700;
  font-size: 22rpx;
}

.draft-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10rpx;
  margin-top: 10rpx;
}

.draft-button {
  min-width: 104rpx;
  height: 48rpx;
  margin: 0;
  padding: 0 14rpx;
  border: 1rpx solid rgba(31, 111, 91, 0.34);
  border-radius: 10rpx;
  background: #eef7f4;
  color: #1f6f5b;
  font-size: 22rpx;
  line-height: 48rpx;
}

.empty {
  background: #f8fafc;
  color: #64748b;
}

.chat-float-button {
  position: fixed;
  right: 24rpx;
  bottom: 220rpx;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  width: 104rpx;
  height: 104rpx;
  min-width: 104rpx;
  padding: 0;
  border-radius: 52rpx;
  background: #1f6f5b;
  color: #ffffff;
  box-shadow: 0 18rpx 42rpx rgba(31, 111, 91, 0.34);
  line-height: 1;
}

.chat-float-icon {
  font-size: 34rpx;
  font-weight: 700;
}

.chat-float-text {
  margin-top: 6rpx;
  font-size: 20rpx;
  font-weight: 600;
}

.chat-unread-badge {
  position: absolute;
  top: -8rpx;
  right: -8rpx;
  min-width: 34rpx;
  height: 34rpx;
  padding: 0 8rpx;
  box-sizing: border-box;
  border: 4rpx solid #fffefb;
  border-radius: 999rpx;
  background: #e5484d;
  color: #ffffff;
  font-size: 20rpx;
  font-weight: 700;
  line-height: 26rpx;
  text-align: center;
}

.chat-modal-mask {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 30;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0 24rpx 24rpx;
  box-sizing: border-box;
  background: rgba(15, 31, 27, 0.42);
}

.chat-modal {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 78vh;
  overflow: hidden;
  border-radius: 18rpx;
  background: #fffefb;
  box-shadow: 0 28rpx 84rpx rgba(18, 56, 47, 0.24);
}

.chat-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24rpx;
  padding: 26rpx 26rpx 22rpx;
  border-bottom: 1rpx solid #ece5d7;
}

.chat-modal-title {
  color: #12382f;
  font-size: 32rpx;
  font-weight: 700;
}

.chat-modal-subtitle {
  margin-top: 6rpx;
  color: #7a857d;
  font-size: 22rpx;
  line-height: 1.4;
}

.chat-modal-close {
  flex: 0 0 92rpx;
  width: 92rpx;
  height: 56rpx;
  padding: 0;
  border-radius: 28rpx;
  border: 1rpx solid rgba(31, 111, 91, 0.34);
  background: #eef7f4;
  color: #1f6f5b;
  font-size: 24rpx;
  line-height: 56rpx;
}

.chat-modal-body {
  flex: 1;
  height: 720rpx;
  max-height: 56vh;
  min-height: 360rpx;
  padding: 24rpx;
  box-sizing: border-box;
}

.pinned-message {
  margin-bottom: 18rpx;
  padding: 20rpx;
  border-left: 6rpx solid #b89458;
  border-radius: 8rpx;
  background: #fbf6e9;
}

.pinned-label {
  color: #8d6f2f;
  font-size: 22rpx;
  font-weight: 600;
}

.pinned-text {
  margin-top: 8rpx;
  color: #203d35;
  font-size: 26rpx;
  line-height: 1.5;
}

.message-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
  margin-top: 18rpx;
}

.message-item {
  align-self: flex-start;
  max-width: 86%;
  padding: 18rpx 20rpx;
  border-radius: 8rpx;
  background: #f4f1ea;
}

.message-item.mine {
  align-self: flex-end;
  background: #e8f3ed;
}

.message-meta {
  display: flex;
  justify-content: space-between;
  gap: 24rpx;
  color: #7a857d;
  font-size: 22rpx;
}

.message-content {
  margin-top: 8rpx;
  color: #183d34;
  font-size: 27rpx;
  line-height: 1.5;
}

.message-compose {
  display: flex;
  gap: 14rpx;
  align-items: center;
  margin-top: 22rpx;
  padding: 14rpx;
  border-radius: 14rpx;
  background: #f2f0ea;
}

.message-input {
  flex: 1;
  min-width: 0;
  height: 64rpx;
  color: #183d34;
  font-size: 26rpx;
}

.placeholder {
  color: #9ba39c;
}

.chat-modal .message-compose {
  margin-top: 0;
  border-top: 1rpx solid #ece5d7;
  border-radius: 0;
}
</style>
