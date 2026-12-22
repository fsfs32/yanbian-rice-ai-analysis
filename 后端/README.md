# 吉林大米 · AI 数据分析服务（后端）

> 前端「吉林大米 · 产量一张图」的 AI 接入层。
> 接口：`POST /api/ask` 承载问答 / CSV 分析与流式输出，`GET /api/regions*` 提供看板只读数据（不走模型），`POST /api/diagnose` 提供拍照初筛，`GET /health` 返回运行模式。

## 接口

| 项 | 说明 |
|---|---|
| 路径 | `POST /api/ask` |
| 请求 | `{ question, history?, session_id?, csv? }`；`question` ≤500 字，`history` 最多 6 轮 |
| 响应 | 标准 `AskResponse`：`chart_config / labels / values / values2? / summary / source / followups / demo` |
| 响应方式 | `Accept: text/event-stream` 走 SSE，否则返回 JSON |
| 错误 | 统一 `{ error: { code, message } }`；422 参数不合法、502 模型不可用、504 超时、500 内部错误 |

SSE 事件序列：

```
step    → 执行轨迹（understanding / querying / computing / rendering）
delta   → 正文增量（模型边生成边下发）
result  → 完整 AskResponse（含 usage，用于成本观测）
[DONE]  → 结束
```

## 地图看板接口

| 项 | 说明 |
|---|---|
| 路径 | `GET /api/regions?year=2025` |
| 用途 | 一张图看板的只读数据，**不经过大模型**，每个数字都能追溯到统计公报 |
| 响应 | `{ year, unit, province_yield, published_total, cities[], trend[], source, note }` |
| 口径 | 已公布市州按产量降序给出 `rank` 与 `share_pct`；未公布项 `published=false, yield_wan_t=null` |
| 数据源 | `app/data/jilin_rice.csv` → `services/region_data.py`，与 `query_cities` 工具同源，有单测守着一致性 |

下钻接口：

| 项 | 说明 |
|---|---|
| 路径 | `GET /api/regions/counties?parent=220100&year=2025` |
| 用途 | 某个市州下辖县的产量，同样不走模型 |
| 响应 | `{ parent_code, parent_name, year, unit, counties[], drillable, source, note }` |
| 口径 | 只返回 CSV 里**已录入**的县；未录入返回空数组 + 说明，`drillable` 表示是否有县级边界 |
| 录入格式 | `county,220182,榆树市,榆树市,2025,42.10,,220100`（`parent_code` 填所属市州代码） |

## 其他接口

| 路径 | 说明 |
|---|---|
| `GET /api/regions/years` | 从 CSV 动态生成可选年份与默认年份 |
| `GET /api/regions/anomalies` | 确定性规则扫描全量数据，返回分级异常预警清单 |
| `POST /api/diagnose` | 图片 Base64 → 视觉模型初筛 → 白名单/置信度归一化 → 知识库防治建议 |
| `GET /health` | 返回当前文本模型名与是否处于演示模式 |

## 技术栈

| 层 | 技术 |
|---|---|
| Web 框架 | FastAPI + Uvicorn |
| 数据校验 | Pydantic v2 + pydantic-settings |
| 大模型 | httpx 直连 OpenAI 兼容协议（文本默认 DeepSeek；视觉/embedding 可单独配置） |
| RAG 检索 | BM25 稀疏检索（纯标准库，零依赖）+ 可选向量语义召回 + 13 篇知识库；未配 embedding 自动回退 |
| 工具协议 | Function Calling + 独立 MCP Server（stdio / JSON-RPC 2.0） |
| 输出方式 | JSON / SSE（`text/event-stream`） |

## 目录结构

```
后端/
├── app/
│   ├── main.py              # 装配：CORS、中间件、异常处理、路由
│   ├── schemas.py           # 数据契约（前后端唯一权威定义）
│   ├── tools.py             # Function Calling 工具注册表（5 个工具）
│   ├── api/routes/ask.py    # POST /api/ask（JSON / SSE）
│   ├── api/routes/regions.py# GET /api/regions*（看板只读数据）
│   ├── api/routes/diagnose.py# POST /api/diagnose（拍照初筛）
│   ├── data/jilin_rice.csv  # 分市州与县级产量数据（唯一来源）
│   ├── core/                # 配置、异常与错误码、日志、请求上下文
│   └── services/
│       ├── agent.py         # Agent 编排：多轮工具调用 + 校验 + 兜底
│       ├── demo.py          # 演示模式应答器（意图分流 + 知识类回答）
│       ├── demo_city.py     # 市州数据回答（match_city / cause_and_advice / answer_cities）
│       ├── demo_common.py   # 共享常量 + text_answer
│       ├── llm.py           # 模型客户端（工具调用 / 流式 / 超时 / 重试）
│       ├── diagnose.py      # 视觉初筛：白名单、阈值、知识库防治建议
│       ├── embedding.py     # OpenAI 兼容 embedding 客户端（可选）
│       ├── data_source.py   # 数据源抽象 + 内置实现（2016–2025 + 九市州）
│       ├── stream_extract.py# 从流式 JSON 中增量抠出 summary
│       ├── agent.py / fallback.py / number_check.py # 编排、降级与数字核对
│       └── rag/             # BM25 + 可选向量检索器 + 知识库
├── mcp_server.py            # MCP Server：同一批工具的 stdio 入口
├── tests/                   # 102 项测试（Agent / 工具 / RAG / Schema / 安全 / 演示 / MCP）
├── tools/                   # rag_eval.py（检索评测）、vision_eval.py（视觉评测）、stream_check.py（流式实测）
├── .env.example
└── requirements.txt
```

## 快速启动

```bash
cd 后端
python -m venv .venv
.venv\Scripts\activate                 # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
Copy-Item .env.example .env            # 填 LLM_API_KEY 即接入真实模型

uvicorn app.main:app --reload --port 8000
```

- 健康检查：<http://127.0.0.1:8000/health>（返回 `model` 与 `demo` 标记）
- 接口文档：<http://127.0.0.1:8000/docs>

## 演示模式

`.env` 里 `LLM_API_KEY` 留空时，`DemoAnswerer` 接管请求，**不调用大模型**：

| 问题类型 | 处理方式 |
|---|---|
| 产量趋势 / 极值 / 均值 / 波动 / 市州对比 / 产值口径 | 查内置数据源，按真实数值组图表与结论 |
| 病虫害 / 栽培 / 施肥 / 农时 / 政策 | BM25（配了 embedding 时混合向量）检索知识库，按原文摘录作答并标来源 |
| 寒暄 / 范围外问题 | 说明能力边界，给出可问方向 |

这样做的原因：早期版本在无密钥时统一返回一张产量趋势图，导致「问稻瘟病答产量趋势」。演示模式必须保证**回答与问题对应**，同时响应里带 `demo: true`，前端据此标注「演示模式」。

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `LLM_BASE_URL` | `https://api.deepseek.com/v1` | OpenAI 兼容端点 |
| `LLM_API_KEY` | 空 | 留空即演示模式；严禁硬编码或入库 |
| `LLM_MODEL` | `deepseek-chat` | 模型名 |
| `LLM_TEMPERATURE` | `0.2` | 采样温度 |
| `LLM_MAX_TOKENS` | `2048` | 单次回答上限 |
| `LLM_TIMEOUT_SECONDS` | `20` | 单次调用超时 |
| `LLM_MAX_RETRIES` | `2` | 失败重试次数 |
| `VISION_BASE_URL` | 千问兼容端点 | 视觉模型端点（拍照识别） |
| `VISION_API_KEY` | 空 | 留空则云端拍照识别不可用；前端会尝试端侧预筛 |
| `VISION_MODEL` | `qwen3-vl-plus` | 视觉模型名 |
| `VISION_TIMEOUT_SECONDS` | `45` | 单次识别超时 |
| `EMBEDDING_BASE_URL` | 千问兼容端点 | 向量检索端点（可选） |
| `EMBEDDING_API_KEY` | 空 | 留空则 RAG 走纯 BM25；配置后启用混合检索 |
| `EMBEDDING_MODEL` | `text-embedding-v3` | embedding 模型名 |
| `EMBEDDING_TIMEOUT_SECONDS` | `20` | embedding 调用超时 |
| `RATE_LIMIT_ENABLED` | `true` | `/api/ask` 令牌桶限流开关 |
| `RATE_LIMIT_PER_MINUTE` | `30` | 每分钟令牌数 |
| `RATE_LIMIT_BURST` | `10` | 突发容量 |
| `CORS_ORIGINS` | 本地 5173 | 放行的前端来源（线上演示改成实际域名） |

## 核心设计

1. **不裸调大模型**：真实数字只来自工具对数据源的查询，模型负责组织结论；回答中的吨位数字再做一次核对，必须能追溯到工具返回。
2. **结构化输出**：模型必须通过 `submit_answer` 提交，字段与枚举受 Pydantic 白名单约束；校验失败自动纠错重试，仍失败降级为纯文字。
3. **多轮工具调用**：允许「先查产量、再查知识库」这类组合，最多 3 轮，防止无限循环。
4. **可替换数据源**：`DataSource` 抽象基类 + 内置实现，接入真实数据库 / 统计局 API 无需改工具层。
5. **可解释轨迹**：每步下发 `AgentStep`，包含工具名与真实参数。
6. **安全**：CSV 内容按「数据区/指令区」隔离防注入；入参限长；错误不泄露堆栈。

## MCP Server

`mcp_server.py` 用纯标准库实现 MCP over stdio（每行一条 JSON-RPC 消息），暴露 `query_yield` / `query_statistics` / `query_cities` / `search_knowledge`：

```bash
# 手工验证
echo {"jsonrpc":"2.0","id":1,"method":"initialize","params":{}} | .venv\Scripts\python.exe mcp_server.py

# 在 Claude Desktop 的配置里加入
"yanbian-rice": {
  "command": "C:/path/to/后端/.venv/Scripts/python.exe",
  "args": ["C:/path/to/后端/mcp_server.py"]
}
```

## 测试与自检

```bash
pip install -r requirements-dev.txt
pytest --cov=app --cov-report=term-missing   # 102 项：Agent / 工具 / RAG / Schema / 安全 / 演示 / MCP

.venv\Scripts\python.exe tools/rag_eval.py     # 检索评测：Recall@1、Recall@3、改写对照；配 embedding 后追加混合检索对比
.venv\Scripts\python.exe tools/vision_eval.py --manifest <清单.json>  # 带标签图片集上的视觉初筛评测
.venv\Scripts\python.exe tools/stream_check.py # 流式实测（需后端已启动）
```

当前基线：`pytest` 102 passed、行覆盖率 83%；`rag_eval` 在纯 BM25 配置下 Recall@1 = 30/30、Recall@3 = 30/30；关闭查询改写后 Recall@1 下降 6.7 个百分点。

### 视觉评测清单格式

`tools/vision_eval.py` 读取 JSON 数组，每个条目指定图片路径与期望标签；`expected` 填白名单病名（如 `稻瘟病`）或 `uncertain`（应当拒识/无法判断）。加 `--dry-run` 只校验清单和路径，不调用视觉模型；去掉 `--dry-run` 会逐张调用已配置的视觉模型，产生相应额度消耗。`--out` 会写出逐图结果，并汇总按标签细分和混淆矩阵。

```json
[
  { "image": "samples/rice_blast_01.jpg", "expected": "稻瘟病" },
  { "image": "samples/not_rice_01.jpg", "expected": "uncertain" }
]
```

**当前仓库不附带图片数据集**（避免版权与体积问题）；本次已在 UCI Rice Leaf Diseases（CC BY 4.0）的 33 张抽样上完成一轮真实评测，结果与局限见 [视觉模型评测报告](../docs/视觉模型评测报告.md)。未提供清单时，文档不会写不存在的准确率数字。

## 联调示例

```bash
# 普通 JSON
curl -X POST http://127.0.0.1:8000/api/ask ^
  -H "Content-Type: application/json" ^
  -d "{\"question\":\"2016 到 2025 年产量趋势\"}"

# 流式
curl -N -X POST http://127.0.0.1:8000/api/ask ^
  -H "Content-Type: application/json" ^
  -H "Accept: text/event-stream" ^
  -d "{\"question\":\"稻瘟病怎么防治\"}"
```

（macOS / Linux 把 `^` 换成 `\` 续行即可。）
