# AI Image Generator

基于 Cloudflare Workers AI 的图片生成 Worker，提供图片生成 API，并可通过 Telegram Bot 交互式生成图片。

**制作：** BigJackson  
**版本：** v1.0  
**项目地址：** <https://github.com/tud8951/ai-img-tg>

## 功能

- 调用 Cloudflare Workers AI 支持的文生图模型。
- 提供模型列表、随机提示词、密码验证和图片生成 API。
- 网页端可选择一次生成 1–8 张图片，并分别查看、下载结果。
- Telegram Bot 支持模型选择、生成数量、正向/反向提示词和高级选项。
- Telegram 生成时逐张显示进度，并将生成的图片发送回用户。
- 通过 Cloudflare KV 保存 Telegram 账号绑定和短期对话状态。

## 支持的模型

| 模型 ID | 用途 |
| --- | --- |
| `flux-1-schnell` | FLUX.1 [schnell] 文生图；Telegram 默认推荐模型 |
| `stable-diffusion-xl-base-1.0` | Stable Diffusion XL 文生图 |
| `dreamshaper-8-lcm` | DreamShaper 8 LCM 文生图 |
| `stable-diffusion-xl-lightning` | Stable Diffusion XL Lightning 文生图 |
| `stable-diffusion-v1-5-img2img` | Stable Diffusion v1.5 图生图，需要 `image_url` |
| `stable-diffusion-v1-5-inpainting` | Stable Diffusion v1.5 局部重绘，需要 `image_url` 和 `mask_url` |

Telegram Bot 只显示无需输入图片的文生图模型。

## 部署前准备

1. 准备已启用 Workers AI 的 Cloudflare 账号。
2. 创建 Telegram Bot，并从 BotFather 获取 Bot Token。
3. 创建 Cloudflare KV namespace。
4. 确认部署构建配置将 `worker.js` 导入的 `index.html` 作为文本模块处理。
5. 在 Cloudflare Worker 设置中添加以下绑定和变量：

| 名称 | 类型 | 用途 |
| --- | --- | --- |
| `AI` | Workers AI binding | 调用 Cloudflare AI 模型 |
| `TELEGRAM_KV` | KV namespace binding | 保存绑定账号及 Bot 对话状态 |
| `ACCESS_PASSWORD` | Secret | 网页登录和 Telegram 首次绑定使用的访问密码 |
| `TELEGRAM_BOT_TOKEN` | Secret | Telegram Bot Token |
| `TELEGRAM_USER_ID` | Variable | 允许使用 Bot 的 Telegram 用户 ID |
| `TELEGRAM_WEBHOOK_SECRET` | Secret | 校验 Telegram webhook 请求来源 |

`TELEGRAM_WEBHOOK_SECRET` 只能包含英文字母、数字、下划线或连字符，长度为 1–256 个字符。部署后 Worker 需要通过 HTTPS 对外访问。

当前仓库尚未包含 Wrangler 配置或依赖清单；部署前需要自行配置 Worker 入口、HTML 文本模块规则、Workers AI binding 和 KV namespace。

请将 `ACCESS_PASSWORD` 配置为 Cloudflare Secret，不要在源码或仓库中写入实际密码。网页登录和 Telegram 首次绑定共用此密码；未设置时，Worker 会拒绝登录、图片生成和 Telegram Bot webhook 请求。

## 激活 Telegram Bot

完成上述环境变量和 `AI`、`TELEGRAM_KV` 绑定并部署 Worker 后，直接在浏览器打开以下地址即可注册 webhook：

```text
https://<你的-worker-域名>/telegram
```

浏览器会显示包含 `"success": true` 的 JSON 响应。激活成功后，向 Bot 发送 `/start` 开始使用。Telegram Bot 只使用这一个路径：`GET /telegram` 注册 webhook，Telegram 随后通过 `POST /telegram` 发送更新。

成功响应会包含注册的 webhook URL。Webhook 只处理 `TELEGRAM_USER_ID` 对应用户的私聊；其他用户不会获得 Bot 服务。

## Telegram 使用流程

1. 向 Bot 发送 `/start`。
2. 首次使用时输入项目配置的访问密码；验证成功后账号会保存在 KV 中，后续无需重复输入。
3. 选择模型和生成数量（1–8 张）。
4. 输入正向提示词和反向提示词；没有反向提示词时输入 `-`。
5. 选择是否开启高级选项。FLUX 可选择生成步数，其他文生图模型还可选择正方形图片尺寸和步数。
6. Bot 逐张显示生成进度，并发送生成结果。

发送 `/about` 可查看项目介绍、制作人、版本、项目地址和英文提示词要求；发送 `/cancel` 可取消当前交互，重新发送 `/start` 可开始新的生成流程。KV 中的对话进度最多保留 24 小时；账号绑定记录不会设置过期时间。

## HTTP API

所有 API 路径都部署在 Worker 域名下。

### `GET /api/models`

返回可用模型列表，包括需要输入图片的模型。

### `GET /api/prompts`

返回内置随机提示词数组。

### `GET /api/config`

返回客户端配置，例如是否需要密码验证：

```json
{
  "require_password": true,
  "password_configured": true,
  "auth_scheme": "hmac-sha256-v1",
  "authenticated": false
}
```

### `POST /api/auth`

验证访问密码。未登录时打开网页会弹出登录窗口。首次输入成功后会设置有效期为 7 天、与当前 `ACCESS_PASSWORD` 签名绑定的 HttpOnly `auth` Cookie；后续打开网页会沿用登录状态，不会把密码保存在浏览器存储中。Cookie 过期或访问密码变更后需要重新输入密码。

```json
{
  "password": "<访问密码>"
}
```

### `POST /`

生成图片。请求头设置 `Content-Type: application/json`。每次请求都必须通过认证：使用已登录的 `auth` Cookie，或在请求 JSON 中传入 `password`。

文生图请求示例：

```json
{
  "password": "<ACCESS_PASSWORD>",
  "model": "flux-1-schnell",
  "prompt": "A small cabin beside a lake at sunrise",
  "negative_prompt": "blurry, low quality",
  "num_steps": 6,
  "num_outputs": 1
}
```

常用参数：

| 参数 | 说明 |
| --- | --- |
| `model` | 必填。模型 ID，参见上方模型表 |
| `prompt` | 必填。正向提示词 |
| `negative_prompt` | 反向提示词；部分模型可能不使用此参数 |
| `num_outputs` | 输出数量，范围为 1–8，默认 1 |
| `num_steps` | 生成步数；FLUX 会限制在 4–8 步 |
| `width`、`height` | 图片宽高；普通文生图默认 1024，图生图/局部重绘会限制并调整尺寸 |
| `seed` | 随机种子 |
| `guidance`、`strength` | 部分模型使用的生成参数 |
| `image_url` | 图生图或局部重绘的输入图片 URL |
| `mask_url` | 局部重绘所需的遮罩图片 URL |

单张图片请求返回 PNG 图片数据。`num_outputs` 大于 1 时，返回包含 Base64 Data URL 的 JSON：

```json
{
  "images": [
    "data:image/png;base64,..."
  ]
}
```

示例：

```bash
curl -X POST "https://<你的-worker-域名>/" \
  -H "Content-Type: application/json" \
  -d '{
    "password": "<ACCESS_PASSWORD>",
    "model": "flux-1-schnell",
    "prompt": "A small cabin beside a lake at sunrise",
    "num_steps": 6
  }' \
  --output image.png
```

将 `<ACCESS_PASSWORD>` 替换为部署时设置的访问密码；也可以改为发送有效的 `auth` Cookie。

## 技术说明

- 图片生成由 Cloudflare Workers AI 执行，Worker 需要配置名为 `AI` 的绑定。
- Telegram 的账号绑定和对话状态依赖 KV；Bot 不能在未配置 KV 绑定时工作。
- Telegram webhook 初始化接口要求 `Authorization: Bearer <TELEGRAM_WEBHOOK_SECRET>`；Webhook 请求使用 Telegram 的 secret-token 请求头验证。
- API 返回的模型及参数能力受 Cloudflare Workers AI 当前支持情况影响。
