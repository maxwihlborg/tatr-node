---
"tatr-node": patch
---

The MCP server tells agents to refer to another task as `[[<id>]]` with its full
id, the form the language server follows to it: in its instructions, and on the
`body` of `create_task` and `update_task`.
