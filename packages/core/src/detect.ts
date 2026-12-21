// Input format detection and the format-independent report parser.
import { HTML_REPORT_ID, HTML_REPORT_MARKER, parsePlaywrightHtmlReport, unsupportedHtmlReport } from './html-report.js';
import { parsePlaywrightReport, type ParseReportOptions, type PlaywrightRun, type ReportFormat } from './report.js';

const BYTE_ORDER_MARK = 0xfeff;
const LESS_THAN = 0x3c;

function isAsciiWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

/**
 * Tells a Playwright JSON report from a Playwright HTML report by the first
 * significant character (after one byte order mark and ASCII whitespace):
 * anything that does not start with `<` is JSON, without scanning the rest,
 * so a JSON report whose titles mention the HTML marker stays JSON. A
 * `<`-document with the exact data-block marker is HTML; one that names the
 * block only in another form is an unsupported HTML report version.
 * Everything else is left to the JSON parser and its syntax error.
 * @throws {ParseError} kind `container` for an unsupported HTML report version
 */
export function detectReportFormat(text: string): ReportFormat {
  let index = text.charCodeAt(0) === BYTE_ORDER_MARK ? 1 : 0;
  while (index < text.length && isAsciiWhitespace(text.charCodeAt(index))) index++;
  if (text.charCodeAt(index) !== LESS_THAN) return 'json';
  if (text.includes(HTML_REPORT_MARKER)) return 'html';
  if (text.includes(HTML_REPORT_ID)) throw unsupportedHtmlReport();
  return 'json';
}

/**
 * Parses a Playwright JSON or HTML report, detected from its content with
 * {@link detectReportFormat}. Every problem is a {@link ParseError}.
 */
export function parseReport(text: string, options: ParseReportOptions = {}): PlaywrightRun {
  return detectReportFormat(text) === 'html' ? parsePlaywrightHtmlReport(text, options) : parsePlaywrightReport(text, options);
}
