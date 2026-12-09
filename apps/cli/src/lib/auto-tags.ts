/** A path prefix to the tags a task made from under it carries. */
export class AutoTags {
  readonly rules: Record<string, ReadonlyArray<string>>;

  constructor(rules: Record<string, ReadonlyArray<string>>) {
    this.rules = rules;
  }

  get isEmpty() {
    return Object.keys(this.rules).length === 0;
  }
}
