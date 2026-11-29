# Proposal

## Why

目前匯入只支援單題，無法讓一個題組的多個小題共同參與搶答及回寫。教師需要保留題組結構並以整組評定勝組。

## What Changes

- 以四欄格式匯入題組，子題使用 `1-1`、`1-2` 等標示，同一分頁可混合單題及題組。
- 各組須一次完整提交同一題組的所有非空小題答案，整組共用收件順序與勝組。
- 教師以題組為單位預覽、逐格同意衝突、確認公布及回寫所有子題的答案和勝組。
- 保留既有單題、歷史資料、角色權限及可靠重試行為。

## Capabilities

### New Capabilities

- `question-groups`: 題組結構、整組搶答與整組回寫。

### Modified Capabilities

- `guided-notes-import`: 支援題組格式與混合題目。

## Impact

影響 Sheets 匯入與回寫、SQLite 遷移、提交 API、前後端型別、學生與教師畫面、測試及範例資料。提案待使用者審查核准後才可實作。

## 審查與核准

使用者於對話中明確要求「openspec-apply-change questiongroup」，並要求依本版 proposal、design、spec 與 tasks 完成，作為本版範圍的實作核准。
