---
title: '"Fuzzy" match tags'
priority: 50
tags: feat, fzf, nvim
closed: true
---

As one types it would be nice to match fuzzily, perhaps new prefix, or just
always?

`%plat` would match `platform` tag and so on, Levenshtein distance?

Problem with always is that sometimes the exactness is wanted, i.e. `foo`
different from `foobar` tag, opt in exact then? Fuzzy probably the more useful
default, `.` and `:` could be used for this?
