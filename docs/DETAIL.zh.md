在 DSH 里实现谷歌身份验证器（TOTP）：不掏手机也能拿到两步验证动态口令。

**新增能力**

- **左侧边栏面板**：列出全部账号及其当前口令，附倒计时进度条，口令到期后自动刷新。每行都有「复制验证码」按钮，一键把当前口令写入剪贴板并短暂提示已复制；口令已到期时按钮禁用。可以用 base32 密钥或 `otpauth://` 链接录入账号，也可以直接生成一份新密钥并复制配置链接；可以显示某个账号的密钥与配置链接，用于在新设备上配置；删除账号时就地二次确认。
- `authenticator` 工具：智能体可以列出全部账号及其当前口令、录入账号、生成新密钥、校验用户念出的一次性口令、删除账号。
- **只读对外接口** `/dsh-google-authenticator/v1`：供其他应用和脚本调用，`GET /accounts`、`/codes`、`/codes/<account>`、`/verify`，以 `Authorization: Bearer <token>` 鉴权。Token 通过工具的 `api-token-add` / `api-token-list` / `api-token-remove` 动作铸造、列出与吊销。完整文档见 `docs/EXTERNAL-API.zh.md`（英文 `docs/EXTERNAL-API.md`）。

**密钥存放位置**

每个账号一条凭据记录（kind 为 `grant`，scope 为 `dsh-google-authenticator`），通过凭据接口读写。密钥不会进入插件配置、工作区文件或会话日志。口令在宿主侧计算，面板通过一条向 WebServer 声明 `auth: 'required'` 的路由取回：WebServer 会应用连接的 Host/Origin 信任检查并要求有效的浏览器凭据，来源不可信或没有凭据的请求在进入处理函数之前就被拒绝，拿不到任何口令。对外接口是独立前缀，以 Bearer token 鉴权；token 只以 SHA-256 哈希形式存于凭据记录（`api-<id>`），明文仅在铸造时显示一次，吊销后下一个请求立即失效；对外接口不会返回账号密钥。「显示密钥」按钮与工具的 `secret` / `uri` 动作会按需显示密钥与配置链接（用于在新设备上配置），并在输出中明确提示。

**口令计算方式**

基于 `node:crypto` 独立实现的 RFC 4226 / RFC 6238（HMAC-SHA1/256/512、动态截断、无填充 base32）。无第三方依赖、不联网、不起子进程。校验时按配置容忍客户端时钟漂移。

**配置项**

`defaultDigits`（6）、`defaultPeriod`（30）、`driftWindow`（1）、`maxAccounts`（25）决定新账号与校验的默认行为；每个账号会保留录入时的算法、位数与周期，因此 8 位口令和 60 秒周期的服务同样可用。
