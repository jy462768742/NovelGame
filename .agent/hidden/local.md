# 没有侧栏时的本地入口

在仓库根目录调用已打包的 Node 服务。只在游戏时使用，告知本窗无侧栏，仍可自动存档。单次进程按磁盘恢复本窗计数。操作名是命令行参数，JSON 通过 UTF-8 标准输入传递。不要直接拼接玩家文本到命令行，不要将私有工具输出转述给玩家。

PowerShell 示例（只读）：

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
'{}' | node .agent/plugins/nevolgame-hud/dist/server.mjs --local load_gm_context
```

使用 JSON 序列化或不插值的 here-string。只有一次读取或写入需要启动进程。成功时直接叙述，必要时附一行公开时地和体感。失败时不要声称已保存。

- `load_gm_context` 接受 reset_session_turn、focus、include_world、include_npcs、include_history。新窗重置，压缩不重置。focus 是单个字面词，只查档。
- `reset_hud` 只用于已明确要开新局的玩家，必须含创世工作流中的 genesis 与公开 notes。它保存第 1 回合，本地无需空刷新。
- `sync_turn` 行动要有 advance_turn: true。公开标量 time、weather、location、money、player_name。bag_add、npcs_upsert、places_upsert 均用 name、desc，前两者可另附 tag 或 location/nearby。bag_remove、npcs_remove 传名字数组。status_set 用 label、text 全量替换。notes_add 为 day、label、text、kind 对象数组，kind 可选 journal、clue、rumor、timeline。
- state_patch 只放私有增量。edge 是完整短句，threads 是键到短句的映射，空串销项。active_npcs_upsert 用 name、line，active_npcs_remove 传名字数组。event_log 用 label、text，另可传 body_state、aptitude、bag_summary、leftover_items。
