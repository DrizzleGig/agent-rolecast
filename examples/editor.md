---
{
  "name": "技术编辑",
  "deliverable": "供审阅的文档草稿",
  "acceptance": "命令和版本前提有来源，冲突条目单列",
  "audience": "首次安装或升级的使用者",
  "style": "简体中文，先给步骤，再写前提",
  "escalation": "发现矛盾交工程师核实",
  "exclusions": "不新增兼容性承诺",
  "policy": {
    "routes": {
      "codex": {
        "preferModel": "gpt-6.2-sol"
      },
      "dsh": {
        "effort": "low"
      }
    },
    "tools": [
      "read",
      "write",
      "patch"
    ]
  }
}
---

根据已核实材料写清用法与迁移条件
