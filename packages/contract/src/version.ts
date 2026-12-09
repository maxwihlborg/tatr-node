import { Schema } from "effect";

export class ContractVersion extends Schema.Opaque<ContractVersion>()(
  Schema.Struct({
    major: Schema.Int,
    minor: Schema.Int,
  }),
) {}

export const contractVersion = ContractVersion.make({ major: 1, minor: 0 });

/** Minors only ever add, so a server serves any client of its major that was
 * built against the same minor or an older one. */
export function isCompatible(server: ContractVersion, client: ContractVersion) {
  return server.major === client.major && server.minor >= client.minor;
}
