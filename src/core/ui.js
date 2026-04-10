import chalk from "chalk";
import boxen from "boxen";
import ora from "ora";
import Table from "cli-table3";
import gradient from "gradient-string";

// Color theme
const theme = {
  primary: chalk.cyan,
  secondary: chalk.blue,
  success: chalk.green,
  error: chalk.red,
  warning: chalk.yellow,
  info: chalk.blue,
  muted: chalk.gray,
  highlight: chalk.magenta,
  dim: chalk.dim
};

// Symbols
const symbols = {
  success: chalk.green("✓"),
  error: chalk.red("✗"),
  warning: chalk.yellow("⚠"),
  info: chalk.blue("ℹ"),
  arrow: chalk.cyan("→"),
  bullet: chalk.dim("•"),
  task: chalk.cyan("◆"),
  file: chalk.blue("📄"),
  tool: chalk.magenta("🔧"),
  agent: chalk.cyan("🤖"),
  memory: chalk.magenta("💭"),
  editor: chalk.yellow("📝")
};

// Brand gradient
export function brandText(text) {
  return gradient.pastel.multiline(text);
}

export function logo() {
  return brandText(`
╔═══════════════════════════════════════╗
║                                       ║
║            C O D E - M E              ║
║                                       ║
║    Local AI Coding Assistant CLI      ║
║                 by Ash                ║
║                                       ║
╚═══════════════════════════════════════╝
  `);
}

// Message formatters
export function success(message) {
  return `${symbols.success} ${theme.success(message)}`;
}

export function error(message) {
  return `${symbols.error} ${theme.error(message)}`;
}

export function warning(message) {
  return `${symbols.warning} ${theme.warning(message)}`;
}

export function info(message) {
  return `${symbols.info} ${theme.info(message)}`;
}

export function muted(message) {
  return theme.muted(message);
}

export function highlight(message) {
  return theme.highlight(message);
}

export function section(title) {
  return `\n${chalk.bold.cyan(title)}\n${chalk.dim("─".repeat(title.length))}`;
}

// Box formatters
export function box(content, options = {}) {
  return boxen(content, {
    padding: 1,
    margin: 0,
    borderStyle: "round",
    borderColor: "cyan",
    ...options
  });
}

export function errorBox(message) {
  return boxen(message, {
    padding: 1,
    margin: 0,
    borderStyle: "round",
    borderColor: "red",
    title: "Error",
    titleAlignment: "center"
  });
}

export function successBox(message) {
  return boxen(message, {
    padding: 1,
    margin: 0,
    borderStyle: "round",
    borderColor: "green",
    title: "Success",
    titleAlignment: "center"
  });
}

export function infoBox(message) {
  return boxen(message, {
    padding: 1,
    margin: 0,
    borderStyle: "round",
    borderColor: "blue",
    title: "Info",
    titleAlignment: "center"
  });
}

// Spinner
export function spinner(text) {
  return ora({
    text: theme.info(text),
    color: "cyan",
    spinner: "dots"
  });
}

// Table formatter
export function table(headers, rows) {
  const tbl = new Table({
    head: headers.map((h) => theme.primary.bold(h)),
    style: {
      head: [],
      border: ["dim"]
    },
    chars: {
      top: "─",
      "top-mid": "┬",
      "top-left": "┌",
      "top-right": "┐",
      bottom: "─",
      "bottom-mid": "┴",
      "bottom-left": "└",
      "bottom-right": "┘",
      left: "│",
      "left-mid": "├",
      mid: "─",
      "mid-mid": "┼",
      right: "│",
      "right-mid": "┤",
      middle: "│"
    }
  });

  rows.forEach((row) => tbl.push(row));
  return tbl.toString();
}

// Simple list formatter
export function list(items, options = {}) {
  const bullet = options.bullet || symbols.bullet;
  const color = options.color || theme.muted;

  return items
    .map((item) => `  ${bullet} ${color(item)}`)
    .join("\n");
}

// Key-value formatter
export function keyValue(key, value, options = {}) {
  const keyColor = options.keyColor || theme.primary;
  const valueColor = options.valueColor || theme.muted;
  const separator = options.separator || ":";

  return `${keyColor(key)}${theme.dim(separator)} ${valueColor(value)}`;
}

// REPL prompt formatter
export function replPrompt(label = "") {
  if (label) {
    return `${theme.primary.bold("codeme")} ${theme.muted(`[${label}]`)} ${theme.primary(">")} `;
  }
  return `${theme.primary.bold("codeme")} ${theme.primary(">")} `;
}

// Editor context formatter
export function editorLabel(label) {
  return `${symbols.editor} ${theme.warning(label)}`;
}

// Tool/command formatters
export function toolName(name) {
  return `${symbols.tool} ${theme.highlight(name)}`;
}

export function fileName(name) {
  return `${symbols.file} ${theme.info(name)}`;
}

// Status formatters
export function pending(message) {
  return `${chalk.yellow("○")} ${theme.muted(message)}`;
}

export function inProgress(message) {
  return `${chalk.cyan("◐")} ${theme.info(message)}`;
}

export function completed(message) {
  return `${symbols.success} ${theme.dim(message)}`;
}

// Header formatter
export function header(text) {
  return chalk.bold.cyan.underline(text);
}

// Divider
export function divider(char = "─", width = 60) {
  return theme.dim(char.repeat(width));
}

// Code block formatter
export function code(text) {
  return chalk.bgBlack.white(` ${text} `);
}

// Task formatter
export function taskStatus(task) {
  let statusSymbol;
  let statusText;

  if (task.status === "completed") {
    statusSymbol = symbols.success;
    statusText = theme.success("completed");
  } else if (task.status === "in_progress") {
    statusSymbol = chalk.cyan("◐");
    statusText = theme.info("in progress");
  } else if (task.status === "failed") {
    statusSymbol = symbols.error;
    statusText = theme.error("failed");
  } else {
    statusSymbol = chalk.yellow("○");
    statusText = theme.muted("pending");
  }

  return `${statusSymbol} ${statusText}`;
}

// Format help text with colors
export function helpCommand(cmd, description) {
  return `  ${theme.primary.bold(cmd.padEnd(30))} ${theme.muted(description)}`;
}

// Format config/doctor output
export function configItem(label, value) {
  return `  ${theme.primary(label.padEnd(25))} ${theme.info(value)}`;
}

// Approval formatter
export function approval(text) {
  return `  ${symbols.success} ${theme.success(text)}`;
}

// Export all for convenience
export { theme, symbols, chalk };
