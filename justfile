alias i := install
alias b := build
alias t := test
alias f := format
alias pr := pull-request
alias c := changeset

@default:
    just --list

install:
    pnpm install

changeset *args:
    pnpm exec changeset {{ args }}

# bump versions and changelogs; publishing stays with the tag workflow
version:
    pnpm exec changeset version
    pnpm install

@approve:
    pnpm exec repo approve

build:
    pnpm exec turbo run build

pull-request: format
    pnpm exec turbo run lint build
    pnpm exec vitest --run

format-tasks:
    pnpm exec oxfmt ./tasks/**/*.{md}

format: format-tasks
    pnpm exec turbo run format

test:
    pnpm exec vitest --run

update-flake:
    nix flake update --flake .

update-deps:
    pnpm dlx taze -Ir --no-github-actions
