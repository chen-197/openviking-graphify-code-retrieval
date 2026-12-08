# OpenViking × Graphify 知识图谱增强代码检索

当前发布版为 **v5.4.4**，适用于 OpenCode。SKILL 用 Graphify 缩小符号、调用关系和架构入口的查找范围，再用 OpenViking 或工作树源码核对，返回带路径和行号的证据。精确文件或行号查询可直接读取源码。回答形式由任务决定，报告为可选产物。

[下载 ZIP](dist/openviking-graphify-code-retrieval-v5.4.4.zip) · [SHA-256](dist/SHA256SUMS) · [发布说明](RELEASE-NOTES-V5.4.4.zh-CN.md) · [技术白皮书](TECHNICAL-WHITEPAPER.zh-CN.md)

## 在已配置的 OpenCode 中安装

先确保 OpenCode 和 OpenViking 可用。Python 3 用于结构分析，Git 和 ripgrep 用于源码发现与图谱新鲜度检查。Graphify 可选，模型和向量化提供商由已有配置决定。

从仓库或解压后的发布包根目录执行。下面的命令只注册轻量入口 `ov_call`。要查看某个操作的参数结构，通过此入口传入 `operation=ov_describe`。

**Linux**

```bash
OPENVIKING_TOOL_PROFILE=lazy bash ./openviking-graphify-code-retrieval/scripts/install-opencode-tools.sh
opencode debug skill
```

**Windows PowerShell**

```powershell
& .\openviking-graphify-code-retrieval\scripts\install-opencode-tools.ps1 -ToolProfile lazy
opencode debug skill
```

在输出中确认 `openviking-graphify-code-retrieval` 已注册，然后重新启动 OpenCode 以加载新工具。若使用自定义 OpenCode 配置目录，请让安装命令和 OpenCode 共用同一个 `OPENCODE_CONFIG_DIR`。

可以在目标仓库中提问，例如「定位请求进入后调用哪个处理器，给出入口、调用位置和关键实现的文件与行号」。OpenViking 缺失时会给出设置错误。Graphify 未安装、图谱缺失或过期时会回落到无图检索。目标仓库可以先没有原生源码索引，首次创建索引和向仓库写入图谱各自遵循授权约定。[SKILL 入口](openviking-graphify-code-retrieval/SKILL.md)

## v5.4.4 变更

- 架构检索在已有图谱中提取长文件的核心方法及其行号，帮助 Agent 决定下一步读哪里。
- 长委托函数可返回头尾两段源码，并明确标注中间待补读区间。单项 `ov_verify` 最多读取 220 行。
- 工作区的少量源码变更满足覆盖条件时，检索用当前磁盘内容读取变更文件，并使用未改动区间的图谱线索。
- 五仓三轮盲评中，按需加载和预加载的平均事实得分分别为 43.33 和 42.67（满分 46），无 SKILL 为 42.00。输入 Token 分别减少 49.6% 和 53.5%。全量源码锚点覆盖仍低于无 SKILL。[评测口径](TECHNICAL-WHITEPAPER.zh-CN.md)

### 可选预加载

默认按需加载。若经常做跨仓或架构分析，可以把下面的条目合并到已有的 `opencode.jsonc`。如果已经有 `instructions` 列表，追加路径即可。预加载会占用每个会话的输入上下文，明确点名 SKILL 时仍可能调用一次 `skill()`。

```jsonc
{
  "instructions": ["~/.config/opencode/skills/openviking-graphify-code-retrieval/SKILL.md"]
}
```

## 从零部署

在 Linux x86_64 运行 `bash ./deploy-linux.sh`，在 Windows x86_64 运行 `.\deploy-windows.ps1`。部署脚本使用中国大陆 Python 镜像，保留已有模型与向量化配置。从零部署后，按提示为 OpenViking 配置所选向量化提供商，再运行对应的 `verify-linux-deployment.sh` 或 `verify-windows-deployment.ps1`。完整部署脚本使用直连工具配置。已具备依赖并希望使用轻量工具的环境可直接采用上面的安装步骤。

发布包包含 Windows 和 Linux 部署脚本、版本匹配的 SKILL 与 MIT 许可证。[发布文件清单](RELEASE-MANIFEST.json)

## 验证发布文件

在本仓库根目录运行以下离线检查。Linux 可按系统环境把 `python` 换为 `python3`。

```text
python validate-release.py --skill-source openviking-graphify-code-retrieval --universal . --zip dist/openviking-graphify-code-retrieval-v5.4.4.zip
```

## 许可

本仓库采用 [MIT 许可](LICENSE)。
