import { formatBeijingDateTime } from "@pinche/shared";

export function formatTalkSessionDateTime(value) {
  return formatBeijingDateTime(value, "时间待定");
}

export function defaultPinnedMessageForSession(session) {
  return `置顶：${session.script_name_snapshot} ${formatTalkSessionDateTime(
    session.start_at
  )}，${session.store_name_snapshot}集合。`;
}
