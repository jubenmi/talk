import { readFile } from "node:fs/promises";
import { formatBeijingDateTime, formatBeijingShortDateTime } from "@pinche/shared";
import { defaultPinnedMessageForSession } from "../../api/business-time.js";
import * as chatBindings from "../../miniprogram/api.js";
import { isChatAccessDeniedError } from "../../../../apps/miniprogram/src/utils/p1Safety.js";

function withoutImports(source) {
  return source.replace(/^import\s[\s\S]*?;\s*$/gm, "");
}

export async function loadService(exposed, bindings = {}) {
  const source = withoutImports(await readFile(new URL("../../api/service.js", import.meta.url), "utf8"))
    .replace(/^export /gm, "");
  const context = { defaultPinnedMessageForSession, ...bindings };
  return new Function(...Object.keys(context), `${source}\nreturn { ${exposed.join(", ")} };`)(
    ...Object.values(context)
  );
}

export const chatComponentUrls = [
  new URL("../../miniprogram/ChatEntry.vue", import.meta.url),
  new URL("../../../../apps/miniprogram/src/extensions/session-pseudo-chat/ChatEntry.vue", import.meta.url)
];

export async function loadChatComponent(url, bindings = {}) {
  const source = (await readFile(url, "utf8")).match(/<script>([\s\S]*?)<\/script>/)[1];
  const context = { ...chatBindings, formatBeijingDateTime, formatBeijingShortDateTime, isChatAccessDeniedError, ...bindings };
  return new Function(...Object.keys(context), withoutImports(source).replace("export default", "return"))(
    ...Object.values(context)
  );
}

export function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
