import pc from "picocolors";

export const log = {
  plain: (m = "") => console.log(m),
  step: (m: string) => console.log(pc.cyan("==> ") + m),
  ok: (m: string) => console.log(pc.green("✓ ") + m),
  warn: (m: string) => console.warn(pc.yellow("! ") + m),
  err: (m: string) => console.error(pc.red("✗ ") + m),
  dim: (m: string) => console.log(pc.dim(m)),
  bold: (m: string) => console.log(pc.bold(m)),
};
