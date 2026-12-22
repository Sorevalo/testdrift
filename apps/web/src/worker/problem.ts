/** A problem with what was opened, as opposed to one inside a report; the message says what to do next. */
export class InputProblem extends Error {
  override readonly name = 'InputProblem';
}
