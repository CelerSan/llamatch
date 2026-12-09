/** Code inside a <script> element: "</script" (or "<!--") written as <… cannot end it. */
export function scriptSafe(code: string): string {
  return code.replace(/<(\/script|!--)/gi, "\\u003c$1");
}
