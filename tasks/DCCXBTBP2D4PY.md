---
title: Configurable stores
priority: 50
tags: cli, store, test, scope
---

Currently all task operations happens on the file system, due to how effect work
we could easily abstract this away so one can use eg a sqlite store etc

main reason would be to create a memeroy store so we can write better tests
though

config should probably be provided via a Context.Resource so this can be mocked
also

defaultValue the fs version if possible
