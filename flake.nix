{
  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixpkgs-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    { self
    , nixpkgs
    , flake-utils
    , ...
    }:
    flake-utils.lib.eachDefaultSystem (system:
    let
      pkgs = nixpkgs.legacyPackages.${system};
      lib = pkgs.lib;

      # tatr runs on its own node, whatever the shell it is used from has.
      node = pkgs.nodejs_26;
      version = (lib.importJSON ./apps/cli/package.json).version;

      # devEngines asks for a pnpm newer than nixpkgs has and would download it,
      # which the sandbox cannot; the lockfile reads the same either way.
      src = pkgs.runCommand "tatr-src" { nativeBuildInputs = [ pkgs.jq ]; } ''
        cp -r ${./.} $out
        chmod -R u+w $out
        jq 'del(.devEngines) | .packageManager = "pnpm@${pkgs.pnpm.version}"' ${./.}/package.json > $out/package.json
      '';

      # Built once; each package takes its part out of it.
      workspace = pkgs.stdenv.mkDerivation (finalAttrs: {
        pname = "tatr-workspace";
        inherit version src;

        nativeBuildInputs = [ node pkgs.pnpm pkgs.pnpmConfigHook ];

        pnpmDeps = pkgs.fetchPnpmDeps {
          inherit (finalAttrs) pname version src;
          fetcherVersion = 4;
          hash = "sha256-XxULV44apOWOxsN8aJ4tYhHqAp8jNCthFQmwRtFQA7Y=";
        };

        buildPhase = ''
          runHook preBuild
          pnpm exec turbo run build --filter=tatr-node --filter=@tatr-node/tui

          # The tui loads OpenTUI's native library from node_modules, so it
          # ships with its production dependencies alone.
          pnpm --filter @tatr-node/tui deploy --prod --offline tui-out
          runHook postBuild
        '';

        installPhase = ''
          runHook preInstall
          mkdir -p $out
          cp -r apps/cli/dist $out/cli
          cp -r tui-out $out/tui
          runHook postInstall
        '';
      });
    in
    {
      packages = rec {
        default = tatr;

        tatr = pkgs.runCommand "tatr-${version}" { nativeBuildInputs = [ pkgs.makeWrapper ]; } ''
          makeWrapper ${node}/bin/node $out/bin/tatr \
            --add-flags ${workspace}/cli/index.js
        '';

        # The tui runs `tatr rpc`, so it is pinned to the cli built with it.
        tatr-tui = pkgs.runCommand "tatr-tui-${version}" { nativeBuildInputs = [ pkgs.makeWrapper ]; } ''
          makeWrapper ${node}/bin/node $out/bin/tatr-tui \
            --add-flags "--experimental-ffi --no-warnings=ExperimentalWarning ${workspace}/tui/dist/index.js" \
            --set TATR_BIN ${tatr}/bin/tatr
        '';
      };

      devShells = {
        default = pkgs.mkShell {
          buildInputs = with pkgs; [
            nodejs_26
            just
            pnpm
            # The cli from source. Absolute paths, since `tatr rpc` starts in
            # whichever repo the tui is pointed at.
            (writeShellScriptBin "tatr-dev" ''
              exec node --import="$TATR_ROOT/apps/cli/dev.mjs" "$TATR_ROOT/apps/cli/src/index.ts" "$@"
            '')
            # The tui from source, talking to the cli from source.
            (writeShellScriptBin "tt" ''
              TATR_BIN=tatr-dev exec pnpm --dir "$TATR_ROOT" --filter @tatr-node/tui dev "$@"
            '')
          ];
          shellHook = ''
            export TATR_ROOT="$PWD"
          '';
        };
      };
    });
}
