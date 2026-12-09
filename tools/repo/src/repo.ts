#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect, pipe } from "effect";
import { Command } from "effect/cli";

import { approve } from "./commands/index.ts";

const cli = pipe(
  Command.make("repo"), //
  Command.withDescription("Chores for working on this repo"),
  Command.withSubcommands([approve]),
);

const program = Command.run(cli, { version: "local" });

NodeRuntime.runMain(Effect.provide(program, NodeServices.layer));
