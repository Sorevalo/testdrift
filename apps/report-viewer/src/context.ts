// What the views share: the model, the host that provides details and files,
// and a way to move around.
import type { AttachmentView, ReportModel, TestDetails } from '@sorevalo/testdrift-core';
import type { Route } from './route.js';

/** Where the viewer runs: the generated report or the web app. */
export interface ReportHost {
  /** Errors, steps, and attachments of a test, by its index in the model. */
  details(test: number): Promise<TestDetails>;
  /** An address that shows or downloads an attachment; null when the file is not available here. */
  attachmentUrl(attachment: AttachmentView): Promise<string | null>;
  /** Why an attachment without an address cannot be opened, in one sentence. */
  readonly missingFileHint: string;
  /** True when the address bar leads somebody else to the same report. */
  readonly linkable: boolean;
}

export interface ViewerContext {
  readonly model: ReportModel;
  readonly host: ReportHost;
  readonly route: () => Route;
  /** Goes to a view; values that are left out keep their current state. */
  readonly go: (route: Partial<Route>) => void;
}
