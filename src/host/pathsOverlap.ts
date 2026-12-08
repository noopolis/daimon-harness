/** Whether two canonical POSIX roots are the same directory or nest. */
export function pathsOverlap(left: string, right: string): boolean {
  return left === right || left === "/" || right === "/" || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}
