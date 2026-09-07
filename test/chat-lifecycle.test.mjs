import assert from "node:assert/strict";
import test from "node:test";
import { chatComponentUrls, deferred, loadChatComponent } from "./helpers/source.mjs";

const settle = () => new Promise(setImmediate);
const chat = (id) => ({ pinnedMessage: { content: `pin-${id}` }, messages: [{ id, content: `message-${id}` }] });
const privateDraft = (id) => ({
  id: null, draft_id: id, content: `draft-${id}`,
  author_private: {
    draft_id: id, content_ref: `text-proposal:${id}`, publication_state: "author_only",
    moderation_status: "rejected", moderation_message: "请修改后重试", published_id: null,
    content: { is_draft: true, content: `draft-${id}` },
    can_edit: true, can_delete: true, can_resubmit: true
  }
});

async function fixture(t, url, options = {}) {
  const intervals = new Map();
  const timeouts = new Map();
  const requests = [];
  let timerId = 0;
  const definition = await loadChatComponent(url, {
    setInterval: (callback) => { intervals.set(++timerId, callback); return timerId; },
    clearInterval: (id) => intervals.delete(id),
    setTimeout: (callback) => { timeouts.set(++timerId, callback); return timerId; },
    clearTimeout: (id) => timeouts.delete(id)
  });
  const vm = {
    sessionId: "1", session: { status: "recruiting" }, currentUserId: 7,
    focusChatOnLoad: options.focus || false,
    authTools: { ensureLoggedIn: options.ensureLoggedIn || (async () => ({ user: { id: 7 } })) }
  };
  Object.assign(vm, definition.data.call(vm));
  for (const [name, method] of Object.entries(definition.methods)) vm[name] = method.bind(vm);
  for (const [name, getter] of Object.entries(definition.computed)) {
    if (name !== "api") Object.defineProperty(vm, name, { get: () => getter.call(vm) });
  }
  vm.api = {
    loadChat: (id) => { requests.push(id); return options.loadChat?.(id) || Promise.resolve(chat(Number(id))); },
    sendMessage: options.sendMessage || (async () => ({ id: 9 })),
    cancelDraft: options.cancelDraft || (async () => ({}))
  };
  t.after(() => definition.beforeUnmount.call(vm));
  return {
    vm, intervals, timeouts, requests,
    mount: () => definition.mounted.call(vm),
    unmount: () => definition.beforeUnmount.call(vm),
    switchSession: (id) => { vm.sessionId = id; definition.watch.sessionId.call(vm); }
  };
}

for (const url of chatComponentUrls) {
  const name = url.pathname.includes("/apps/") ? "active" : "package";

  test(`${name}: duplicate starts and slow interval ticks share one request`, async (t) => {
    const initial = deferred();
    const poll = deferred();
    let loads = 0;
    const f = await fixture(t, url, { loadChat: () => ++loads <= 1 ? initial.promise : poll.promise });
    f.mount();
    f.vm.startMessagePolling();
    const initialLoads = loads;
    initial.resolve(chat(1));
    poll.resolve(chat(2));
    await settle();
    assert.equal(initialLoads, 1);
    assert.equal(f.intervals.size, 1);
    const response = deferred();
    f.vm.api.loadChat = () => { loads += 1; return response.promise; };
    f.vm.pollMessages();
    f.vm.pollMessages();
    response.resolve(chat(3));
    await settle();
    assert.equal(loads, 2);
  });

  test(`${name}: hiding during initial load cannot apply messages or restart polling`, async (t) => {
    const response = deferred();
    const f = await fixture(t, url, { loadChat: () => response.promise });
    f.mount();
    f.vm.draftMessage = "保留草稿";
    f.vm.stop();
    response.resolve(chat(1));
    await settle();
    assert.equal(f.intervals.size, 0);
    assert.deepEqual(f.vm.messages, []);
    assert.equal(f.vm.draftMessage, "保留草稿");
  });

  for (const outcome of ["success", "failure"]) {
    test(`${name}: old-session ${outcome} cannot overwrite a newer session`, async (t) => {
      const oldResponse = deferred();
      const f = await fixture(t, url, { loadChat: (id) => id === "1" ? oldResponse.promise : Promise.resolve(chat(2)) });
      f.mount();
      f.switchSession("2");
      await settle();
      f.vm.draftMessage = "新车局草稿";
      if (outcome === "success") oldResponse.resolve(chat(1));
      else oldResponse.reject(new Error("Old session unavailable"));
      await settle();
      assert.deepEqual(f.vm.messages, chat(2).messages);
      assert.equal(f.vm.pinnedMessage.content, "pin-2");
      assert.equal(f.vm.canChat, true);
      assert.equal(f.vm.draftMessage, "新车局草稿");
      assert.equal(f.intervals.size, 1);
    });
  }

  test(`${name}: hidden session changes and queued interval callbacks cannot restart chat`, async (t) => {
    const f = await fixture(t, url);
    f.mount();
    await settle();
    const queuedPoll = [...f.intervals.values()][0];
    f.vm.stop();
    f.switchSession("2");
    queuedPoll();
    await settle();
    assert.deepEqual(f.requests, ["1"]);
    assert.equal(f.intervals.size, 0);
  });

  test(`${name}: stop clears delayed focus; start resumes once and preserves the draft`, async (t) => {
    const f = await fixture(t, url, { focus: true });
    f.mount();
    await settle();
    f.vm.draftMessage = "未发送的消息";
    f.vm.stop();
    assert.equal(f.timeouts.size, 0);
    assert.equal(typeof f.vm.start, "function");
    await Promise.all([f.vm.start(), f.vm.start()]);
    assert.equal(f.intervals.size, 1);
    assert.equal(f.requests.length, 2);
    assert.equal(f.vm.draftMessage, "未发送的消息");
    assert.equal(f.timeouts.size, 1);
  });

  test(`${name}: a pending modal load cannot open the modal after stop`, async (t) => {
    const response = deferred();
    const f = await fixture(t, url, { loadChat: () => response.promise });
    f.mount();
    const opened = f.vm.openChatModal();
    f.vm.stop();
    response.resolve(chat(1));
    await opened;
    await settle();
    assert.equal(f.vm.chatModalOpen, false);
    assert.equal(f.intervals.size, 0);
  });

  test(`${name}: old flight cleanup cannot unlock the new session request`, async (t) => {
    const oldResponse = deferred();
    const nextResponse = deferred();
    const f = await fixture(t, url, { loadChat: (id) => id === "1" ? oldResponse.promise : nextResponse.promise });
    f.mount();
    f.switchSession("2");
    oldResponse.resolve(chat(1));
    await settle();
    f.vm.pollMessages();
    nextResponse.resolve(chat(2));
    await settle();
    assert.deepEqual(f.requests, ["1", "2"]);
    assert.deepEqual(f.vm.messages, chat(2).messages);
  });

  test(`${name}: unmounted component cannot be restarted`, async (t) => {
    const f = await fixture(t, url);
    f.mount();
    await settle();
    f.unmount();
    assert.equal(typeof f.vm.start, "function");
    await f.vm.start();
    assert.equal(f.requests.length, 1);
    assert.equal(f.intervals.size, 0);
  });

  test(`${name}: a sent message finishing in an old session cannot enter the new session`, async (t) => {
    const response = deferred();
    const f = await fixture(t, url, { sendMessage: () => response.promise });
    f.mount();
    await settle();
    f.vm.draftMessage = "旧车局消息";
    const sent = f.vm.sendMessage();
    await settle();
    f.switchSession("2");
    await settle();
    f.vm.draftMessage = "新车局草稿";
    response.resolve({ id: 10, content: "旧车局消息" });
    await sent;
    assert.deepEqual(f.vm.messages, chat(2).messages);
    assert.equal(f.vm.draftMessage, "新车局草稿");
  });

  test(`${name}: repeated send taps share one login and one message request`, async (t) => {
    const login = deferred();
    const response = deferred();
    let logins = 0;
    let sends = 0;
    const f = await fixture(t, url, {
      ensureLoggedIn: () => { logins += 1; return login.promise; },
      sendMessage: () => { sends += 1; return response.promise; }
    });
    f.mount();
    await settle();
    f.vm.draftMessage = "只发送一次";
    const first = f.vm.sendMessage();
    const duplicateDuringLogin = f.vm.sendMessage();
    const canSendDuringLogin = f.vm.canSendMessage;
    login.resolve({ user: { id: 7 } });
    await settle();
    const duplicateDuringRequest = f.vm.sendMessage();
    const canSendDuringRequest = f.vm.canSendMessage;
    response.resolve({ id: 10, content: "只发送一次" });
    await Promise.all([first, duplicateDuringLogin, duplicateDuringRequest]);
    assert.equal(logins, 1);
    assert.equal(sends, 1);
    assert.equal(canSendDuringLogin, false);
    assert.equal(canSendDuringRequest, false);
    assert.equal(f.vm.messages.filter((message) => message.id === 10).length, 1);
    assert.equal(f.vm.draftMessage, "");
  });

  test(`${name}: send snapshots the submitted text before awaiting login`, async (t) => {
    const login = deferred();
    const submitted = [];
    const f = await fixture(t, url, {
      ensureLoggedIn: () => login.promise,
      sendMessage: async (...args) => { submitted.push(args); return { id: 10 }; }
    });
    f.mount();
    await settle();
    f.vm.draftMessage = "  点击发送时的消息  ";
    const sent = f.vm.sendMessage();
    f.vm.draftMessage = "登录期间继续输入";
    login.resolve({ user: { id: 7 } });
    await sent;
    assert.deepEqual(submitted, [["1", "点击发送时的消息", null]]);
    assert.equal(f.vm.draftMessage, "登录期间继续输入");
    assert.equal(f.vm.canSendMessage, true);
  });

  test(`${name}: send success preserves text edited while its request is pending`, async (t) => {
    const response = deferred();
    const f = await fixture(t, url, { sendMessage: () => response.promise });
    f.mount();
    await settle();
    f.vm.draftMessage = "第一条消息";
    const sent = f.vm.sendMessage();
    await settle();
    f.vm.draftMessage = "下一条尚未发送";
    response.resolve({ id: 10, content: "第一条消息" });
    await sent;
    assert.equal(f.vm.draftMessage, "下一条尚未发送");
    assert.equal(f.vm.canSendMessage, true);
    assert.equal(f.vm.messages.at(-1).content, "第一条消息");
  });

  test(`${name}: replacement send only removes the submitted draft and preserves a newer editor`, async (t) => {
    const response = deferred();
    const f = await fixture(t, url, { sendMessage: () => response.promise });
    f.mount();
    await settle();
    f.vm.messages = [privateDraft(81)];
    f.vm.editRejectedMessage(privateDraft(81));
    const sent = f.vm.sendMessage();
    await settle();
    f.vm.messages.push(privateDraft(82));
    f.vm.editRejectedMessage(privateDraft(82));
    response.resolve({ id: 10, content: "draft-81" });
    await sent;
    assert.deepEqual(f.vm.messages.map((message) => message.draft_id || message.id), [82, 10]);
    assert.equal(f.vm.draftMessage, "draft-82");
    assert.equal(f.vm.replacementDraftId, 82);
  });

  for (const outcome of ["published", "rejected"]) {
    test(`${name}: edited replacement text stays usable after the submitted draft is ${outcome}`, async (t) => {
      const response = deferred();
      const f = await fixture(t, url, { sendMessage: () => response.promise });
      f.mount();
      await settle();
      f.vm.messages = [privateDraft(81)];
      f.vm.editRejectedMessage(privateDraft(81));
      const sent = f.vm.sendMessage();
      await settle();
      f.vm.draftMessage = "发送期间修改的文本";
      response.resolve(outcome === "rejected" ? privateDraft(82).author_private : { id: 10 });
      await sent;
      assert.equal(f.vm.draftMessage, "发送期间修改的文本");
      assert.equal(f.vm.replacementDraftId, outcome === "rejected" ? 82 : null);
      assert.equal(f.vm.canComposeMessage, true);
      assert.equal(f.vm.canSendMessage, true);
    });
  }

  test(`${name}: approval of a pending send clears its replacement ID before the next message`, async (t) => {
    const response = deferred();
    const submitted = [];
    const f = await fixture(t, url, {
      sendMessage: (...args) => {
        submitted.push(args);
        return submitted.length === 1 ? response.promise : Promise.resolve({ id: 11 });
      }
    });
    f.mount();
    await settle();
    f.vm.draftMessage = "审核中的第一条";
    const sent = f.vm.sendMessage();
    await settle();
    f.vm.draftMessage = "随后输入的第二条";
    const pending = {
      ...privateDraft(81).author_private,
      moderation_status: "pending", can_resubmit: false
    };
    response.resolve(pending);
    await sent;
    assert.equal(f.vm.canSendMessage, false);
    f.vm.api.loadChat = async () => ({ messages: [{ id: 10, content: "审核中的第一条" }] });
    await f.vm.pollMessages();
    const replacementAfterApproval = f.vm.replacementDraftId;
    await f.vm.sendMessage();
    assert.equal(replacementAfterApproval, null);
    assert.deepEqual(submitted, [
      ["1", "审核中的第一条", null],
      ["1", "随后输入的第二条", null]
    ]);
  });

  test(`${name}: polling an approved message preserves another private draft being edited`, async (t) => {
    const submitted = [];
    const f = await fixture(t, url, {
      sendMessage: async (...args) => { submitted.push(args); return { id: 11 }; }
    });
    f.mount();
    await settle();
    f.vm.messages = [privateDraft(81), privateDraft(82)];
    f.vm.editRejectedMessage(privateDraft(82));
    f.vm.draftMessage = "正在修改另一条草稿";
    f.vm.api.loadChat = async () => ({ messages: [{ id: 10 }, privateDraft(82)] });
    await f.vm.pollMessages();
    assert.equal(f.vm.replacementDraftId, 82);
    assert.equal(f.vm.draftMessage, "正在修改另一条草稿");
    await f.vm.sendMessage();
    assert.deepEqual(submitted, [["1", "正在修改另一条草稿", 82]]);
  });

  test(`${name}: failed send unlocks retry without discarding the edited text`, async (t) => {
    const response = deferred();
    const f = await fixture(t, url, { sendMessage: () => response.promise });
    f.mount();
    await settle();
    f.vm.draftMessage = "第一条消息";
    const sent = f.vm.sendMessage();
    await settle();
    const canSendDuringRequest = f.vm.canSendMessage;
    f.vm.draftMessage = "修改后等待重试";
    response.reject(new Error("Temporary connection failure"));
    await sent;
    assert.equal(canSendDuringRequest, false);
    assert.equal(f.vm.canSendMessage, true);
    assert.equal(f.vm.draftMessage, "修改后等待重试");
  });

  test(`${name}: old send completion cannot unlock a newer session send`, async (t) => {
    const oldResponse = deferred();
    const nextResponse = deferred();
    let sends = 0;
    const f = await fixture(t, url, {
      sendMessage: (id) => { sends += 1; return id === "1" ? oldResponse.promise : nextResponse.promise; }
    });
    f.mount();
    await settle();
    f.vm.draftMessage = "旧车局消息";
    const oldSend = f.vm.sendMessage();
    await settle();
    f.switchSession("2");
    await settle();
    f.vm.draftMessage = "新车局消息";
    const nextSend = f.vm.sendMessage();
    await settle();
    oldResponse.resolve({ id: 10 });
    await oldSend;
    const canSendAfterOldCompletion = f.vm.canSendMessage;
    const duplicate = f.vm.sendMessage();
    nextResponse.resolve({ id: 11 });
    await Promise.all([nextSend, duplicate]);
    assert.equal(canSendAfterOldCompletion, false);
    assert.equal(sends, 2);
    assert.deepEqual(f.vm.messages.map((message) => message.id), [2, 11]);
  });

  for (const transition of ["switch", "hide"]) {
    test(`${name}: login failure after ${transition} cannot overwrite the current chat state`, async (t) => {
      const response = deferred();
      let sends = 0;
      const f = await fixture(t, url, {
        ensureLoggedIn: () => response.promise,
        sendMessage: async () => { sends += 1; return { id: 10 }; }
      });
      f.mount();
      await settle();
      f.vm.draftMessage = "登录前的消息";
      const sent = f.vm.sendMessage();
      if (transition === "switch") f.switchSession("2");
      else f.vm.stop();
      await settle();
      f.vm.draftMessage = "当前保留的草稿";
      f.vm.messageStatusText = "当前编辑状态";
      response.resolve(null);
      await sent;
      assert.equal(f.vm.messageStatusText, "当前编辑状态");
      assert.equal(f.vm.draftMessage, "当前保留的草稿");
      assert.equal(sends, 0);
    });
  }

  test(`${name}: login failure in the active session still reports why the message was not sent`, async (t) => {
    const f = await fixture(t, url, { ensureLoggedIn: async () => null });
    f.mount();
    await settle();
    f.vm.draftMessage = "待发送消息";
    await f.vm.sendMessage();
    assert.equal(f.vm.messageStatusText, "登录失败，未发送。");
    assert.equal(f.vm.draftMessage, "待发送消息");
  });

  test(`${name}: a transient poll failure preserves drafts and does not discard a successful send`, async (t) => {
    const response = deferred();
    const f = await fixture(t, url, { sendMessage: () => response.promise });
    f.mount();
    await settle();
    f.vm.draftMessage = "正在发送";
    const sent = f.vm.sendMessage();
    await settle();
    f.vm.api.loadChat = async () => { throw new Error("Temporary connection failure"); };
    await f.vm.pollMessages();
    assert.equal(f.vm.draftMessage, "正在发送");
    response.resolve({ id: 10, content: "正在发送" });
    await sent;
    assert.equal(f.vm.messages.some((message) => message.id === 10), true);
    assert.equal(f.vm.draftMessage, "");
  });

  for (const outcome of ["success", "failure"]) {
    test(`${name}: old-session draft cancellation ${outcome} cannot change the new session`, async (t) => {
      const response = deferred();
      const f = await fixture(t, url, { cancelDraft: () => response.promise });
      f.mount();
      await settle();
      const cancelled = f.vm.cancelMessageDraft(privateDraft(81));
      f.switchSession("2");
      await settle();
      f.vm.messages = [privateDraft(82)];
      f.vm.replacementDraftId = 82;
      f.vm.draftMessage = "新车局编辑草稿";
      f.vm.messageStatusText = "正在编辑新消息";
      if (outcome === "success") response.resolve({});
      else response.reject(new Error("Old cancellation failed"));
      await cancelled;
      assert.equal(f.vm.messageStatusText, "正在编辑新消息");
      assert.deepEqual(f.vm.messages, [privateDraft(82)]);
      assert.equal(f.vm.replacementDraftId, 82);
      assert.equal(f.vm.draftMessage, "新车局编辑草稿");
    });
  }

  test(`${name}: cancellation completing after hide cannot clear the preserved editing draft`, async (t) => {
    const response = deferred();
    const f = await fixture(t, url, { cancelDraft: () => response.promise });
    f.mount();
    await settle();
    f.vm.messages = [privateDraft(81)];
    f.vm.replacementDraftId = 81;
    f.vm.draftMessage = "保留的编辑草稿";
    const cancelled = f.vm.cancelMessageDraft(privateDraft(81));
    f.vm.stop();
    response.resolve({});
    await cancelled;
    assert.equal(f.vm.draftMessage, "保留的编辑草稿");
    assert.equal(f.vm.replacementDraftId, 81);
    assert.deepEqual(f.vm.messages, [privateDraft(81)]);
  });

  test(`${name}: cancellation in the active session still removes its matching draft`, async (t) => {
    const f = await fixture(t, url);
    f.mount();
    await settle();
    f.vm.messages = [...chat(1).messages, privateDraft(81)];
    f.vm.replacementDraftId = 81;
    f.vm.draftMessage = "待取消";
    await f.vm.cancelMessageDraft(privateDraft(81));
    assert.deepEqual(f.vm.messages, chat(1).messages);
    assert.equal(f.vm.replacementDraftId, null);
    assert.equal(f.vm.draftMessage, "");
    assert.equal(f.vm.messageStatusText, "已取消这条待审消息。");
  });
}
