---
title: "View except: a view minus what other views show"
priority: 50
tags: tui, cli, scope
closed: true
---

A Backlog view today has to restate every match of the views before it:

```yaml
- name: Backlog
  status: open
  filter: not (.review or .active or .scope)
```

`except` names the views whose tasks this one leaves out:

```yaml
- name: Backlog
  status: open
  except: [Active]
  sections:
    - name: Platform
      match: .dpt or .platform or .cms
    - name: Rest
```

## Semantics

- A task is left out if an excepted view would **show** it: that view's `filter`
  and `status` pass and one of its sections takes it. Exact even when that view
  has no catch all section.
- Directional, so a catch all in either view is harmless.

## Not `group`

A symmetric `group` (each view drops what the others in it match) breaks on a
catch all: Backlog's `Rest` takes every open task and would empty Active. Making
it work needs order within the group (first view wins, like sections), which
puts the precedence in the list order rather than where it applies.

## Wire

- The tui resolves names into the payload, keeping `View` self contained:
  `except: Array<{ filter, status, sections }>`.
- The cli drops any task an excepted view would show, before assigning sections.
- An unknown name, or a cycle (Active excepting Backlog excepting Active), is a
  `TuiConfigError` at startup.
- Payload change, so a contract minor (2.1): an older cli would ignore `except`.
