---
title: Render the tui on /dev/tty, leaving stdout for the result
priority: 20
tags: tui, nvim
---

Only needed if the neovim plugin gets a `picker = "tui"` backend with fzf style
key augmentation (`<ctrl-t>` opens in a new tab and so on).

fzf draws its ui on `/dev/tty` and keeps stdout for the selection, which is how
`vim "$(fzf)"` and fzf-lua's terminal-buffer-with-redirect both work. The tui
can do the same: opentui's `CliRendererConfig` takes `stdin`/`stdout` streams,
passed through `OpenTuiHost.run(..., { renderer })`.

```ts
const fd = fs.openSync("/dev/tty", "r+");
OpenTuiHost.run(TaskList, props, {
  renderer: { stdin: new tty.ReadStream(fd), stdout: new tty.WriteStream(fd) },
});
```

- opentui wants real node tty streams (raw mode, columns), so `node:tty` is
  unavoidable there. Effect's `Terminal` is pinned to `process.stdin`/`stdout`
  and exposes no streams. `FileSystem.open` could replace `fs.openSync`, but
  destroying a tty stream closes its fd too, so the scoped close would close it
  twice.
- Unverified: whether opentui's native renderer writes to the stream it is given
  or straight to fd 1. Check by redirecting stdout to a file and seeing the
  screen still draw and the file stay empty.
- With stdout free, the result goes there as a json line, e.g.
  `{ "action": "tabedit", "ids": [...] }`, emitted by the root component through
  `run`'s `onEmit` and printed after it returns.
- Mappings in fzf style: `--bind ctrl-t:accept(tabedit)` for keys that end the
  picker with an opaque label nvim acts on, and a fixed set the tui runs itself
  over rpc (`close`, `cycle-status`, `reload`). The plugin builds the binds from
  its existing `fzf.keys`/`copy`/`close`/`cycle` config.
