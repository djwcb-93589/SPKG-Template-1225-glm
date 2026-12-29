# 1225 GLM 接口

默认基址为 `http://127.0.0.1:8765/api/v1`。下表路径均相对此基址。请求和响应使用 UTF-8 JSON，POST 和 PUT 需要 `Content-Type: application/json`。浏览器采用同源访问，模型凭据仅在服务器设置。

## 接口顺序

| 方法与路径 | 输入和行为 |
| --- | --- |
| `GET /health` | 返回运行模式、版本和模型 ID。不会探测模型连通性 |
| `GET /catalog` | 返回 `categories`、`fields`、`defaultFields`、`assets`、`limits` 及模型信息。初始 `assets` 为空 |
| `GET /categories/{key}` | 该类的基础信息与当前可选 POI |
| `GET /categories/{key}/sample` | 脱敏样例文件名和 `text` |
| `GET /categories/{key}/reference` | 脱敏原文行与字段定义，未生成时不提供模板和参数 |
| `GET /fields` | 读取共享 POI 库 |
| `PUT /fields` | 用 `{"fields":[{"name":"user","description":"管理员账号"}]}` 的列表**整体替换**共享库。上限 256 项，允许清空。更新前应备份原列表。已发布模板保留原字段快照 |
| `POST /selection` | 输入 `category`、`name`、可选 `desc`、非空 `fieldNames`。校验类别和已选字段 |
| `POST /samples/preview` | 输入 `category` 和样例来源。返回文件、总行数、预分组及 `canGenerate`，不请求模型 |
| `POST /generate` | 合并选择和样例输入。同步执行两阶段生成，返回 `generationId`、`formats`、`rows`、`calls`、`meta` 和 `summary` |
| `POST /validate` | 输入 `generationId`、`text` 和可选文件名 `file`。返回 `validationId`、`total`、`hit`、`percent`、`counts`、`unmapped` 和最多 5 条 `misses`。每次验证替换本次生成的上一次验证 |
| `POST /drafts` | 输入 `generationId`，可选原模板 `id`。返回资产摘要，`status=3`。编辑已发布模板时保存草稿会另建记录 |
| `POST /publish` | 输入 `generationId`、当前有效的 `validationId`，可选更新目标 `id`。需至少命中一条验证日志，且每份子模板均有可抽取的已选字段。返回 `id` 和 `status=1`。允许部分命中，发布前请人工检查 |
| `GET /templates` | 返回 `assets` |
| `GET /templates/{id}` | 获取配置、原始生成输入和 `rules`。再次编辑可使用这些配置重新生成 |
| `GET /templates/{id}/result` | 获取已保存的模板、逐行参数、证据和生成摘要 |
| `POST /templates/{id}/parse` | 只复用已发布规则。输入 `text` 和可选 `file`，返回 `rows` 和 `summary`。不调用模型，不自动学习陌生格式 |
| `DELETE /templates/{id}` | 只能删除草稿 |

已配置的类别为 `firewall_zone`、`firewall_cli`、`firewall_webui` 和 `firewall_policy`。样例支持三种来源，`source=preset` 只读取内置样例原文，生成仍会调用模型。`source=text` 需要 `text` 字符串。`source=files` 提交 `files` 数组，元素为 `{"name":"a.log","text":"文件正文"}`。文件名不含目录，文本一行一条，跳过空白行。没有设备直采接口。

## PowerShell 端到端示例

先启动服务。以下命令会实际调用模型，并在当前实例**发布一个模板**。如只想验证连通性并避免写入模板库，请使用 `node scripts/verify.mjs`。

```powershell
$base = 'http://127.0.0.1:8765/api/v1'
function Invoke-SpkgJsonPost($Path, $Payload) {
    $json = ConvertTo-Json -InputObject $Payload -Depth 12 -Compress
    Invoke-RestMethod -Uri "$base/$Path" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json))
}
$catalog = Invoke-RestMethod -Uri "$base/catalog"
$request = @{
    category = 'firewall_cli'
    name = 'CLI 登录退出'
    fieldNames = @($catalog.fields.name)
    source = 'preset'
}
$selection = Invoke-SpkgJsonPost 'selection' $request
$preview = Invoke-SpkgJsonPost 'samples/preview' $request
$result = Invoke-SpkgJsonPost 'generate' $request
$result.formats | Select-Object id,template,pattern,field_mapping,guards
$result.rows | Select-Object line,parameters,evidence
$result.meta.corrections
$log = Get-Content -LiteralPath './samples/cli_mixed.txt' -Encoding UTF8 -Raw
$check = Invoke-SpkgJsonPost 'validate' @{ generationId=$result.generationId; text=$log }
$check | Select-Object hit,total,percent,misses
if ($check.hit -gt 0) {
    $published = Invoke-SpkgJsonPost 'publish' @{generationId=$result.generationId; validationId=$check.validationId}
    $parsed = Invoke-SpkgJsonPost "templates/$($published.id)/parse" @{text=$log}
    $parsed.rows | Select-Object line,matched,parameters,evidence,issues
}
```

## 解释结果

- 模板用 `{{s1}}` 等占位符。`pattern` 为程序编译的 JavaScript 正则，`captured` 是捕获组，`field_mapping` 将 POI 映射为直接取值、枚举转换、带固定原文依据的常量或组合键。`guards` 限制标识字段的可用值。建议使用 `/parse` 复用，单独执行正则不会应用全部映射。
- `rows[].parameters` 只含选中的字段，值为字符串或 `null`。`evidence` 给出所用原文片段。语义分类可能由模型推断，需核对。`calls[].stage` 区分 `template` 和 `mapping`。`meta.stage1Ms`、`meta.stage2Ms` 为实际用时。
- 同一批中，同一标识取值、原始属性、POI 和原始码出现不同枚举解释时，至少 3 份映射且至少三分之二一致才会自动统一，详见 `meta.corrections`。无法达成一致时生成失败。此检查无法发现一致但错误的解释。
- 已知值均为数字且原样映射时，新数字原样保留。语义枚举出现新码时返回 `issues` 并标记 `matched=false`。验证与复用命中要求正则通过、映射无错误且至少一个目标值非空。请以 `matched` 判断是否接纳，失败行可能保留部分字段供排查。未知格式交由操作员重新生成。
- 生成样例每次最多 20 个文件、2 MiB、5000 个非空行。单行最多 16384 个字符。验证或复用文本不超过 12 MiB，复用每次最多 5000 行。JSON 请求体最多 16 MiB。预览每组最多返回 100 行，每份模板对齐时每个槽位最多发送前 16 个不同值。少量代表性样例更适合生成。
- 错误体为 `{"error":{"message":"说明"}}`。400 输入无效，403 跨域，404 类别、资产或会话不存在，409 验证状态冲突，413 超限，415 类型错误，422 规则无法安全发布或冲突，500 服务或存储异常，502 模型请求或响应无效，504 模型超时。生成失败不产生新模板。
