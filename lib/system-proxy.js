/**
 * 读取"运行 dsh 那台机器"的系统代理设置。
 *
 * 三个平台各有各的来源，读不到就是读不到 —— 这里从不假装支持：
 *
 * - Windows：注册表 `Internet Settings`（`ProxyEnable` / `ProxyServer` / `ProxyOverride`）
 * - macOS：`scutil --proxy`（`HTTPEnable` / `HTTPSProxy` / `ExceptionsList` …）
 * - Linux：GNOME 的 `gsettings org.gnome.system.proxy`（KDE 与纯环境变量的部署读不到）
 *
 * 用外部命令而不是原生模块：没有编译产物、没有额外依赖，失败时也只是返回
 * `supported: false` 加一个代码 —— 插件永远不该因为探测不到系统代理就起不来。
 *
 * @module dsh-proxy-control/system-proxy
 */

import { execFile } from "node:child_process";
import { parseRegQueryOutput, readRegDword } from "./logic.js";

/** WinINET 的代理设置键。 */
const SETTINGS_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

/** 默认超时：读注册表 / 系统设置都是本地操作，5 秒已经非常宽裕。 */
const DEFAULT_TIMEOUT_MS = 5000;

/** 读不到系统设置时的原因代码。 */
export const NO_SOURCE = "system.noSource";

/**
 * 默认的执行器：跑一次外部命令并把标准输出交回。
 *
 * @param file - 可执行文件。
 * @param args - 参数。
 * @param timeoutMs - 超时毫秒数。
 * @returns 标准输出。
 */
function runner(file, args, timeoutMs) {
	return new Promise((resolve, reject) => {
		execFile(file, args, { timeout: timeoutMs, windowsHide: true, encoding: "utf8" }, (error, stdout) => {
			if (error) reject(error);
			else resolve(stdout);
		});
	});
}

/**
 * 探测 Windows 的系统代理（WinINET）。
 *
 * @param options - 可注入的执行器与超时。
 * @returns 探测结果；`supported: false` 表示这里没有可读的系统代理。
 */
export async function readWindowsSystemProxy(options = {}) {
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const run = options.run ?? (async (args) => runner("reg.exe", args, timeoutMs));
	let output;
	try {
		output = await run(["query", SETTINGS_KEY]);
	} catch (error) {
		return { supported: true, error: error instanceof Error ? error.message : String(error) };
	}
	const values = parseRegQueryOutput(output);
	return {
		supported: true,
		enable: readRegDword(values.ProxyEnable) === 1,
		server: values.ProxyServer?.value ?? "",
		bypass: values.ProxyOverride?.value ?? "",
		autoConfigUrl: values.AutoConfigURL?.value ?? ""
	};
}

/**
 * 解析 `scutil --proxy` 的输出。
 *
 * 形如：
 *
 * ```
 * <dictionary> {
 *   ExceptionsList : <array> {
 *     0 : *.local
 *   }
 *   HTTPEnable : 1
 *   HTTPPort : 7890
 *   HTTPProxy : 127.0.0.1
 *   HTTPSEnable : 1
 *   HTTPSProxy : 127.0.0.1
 *   HTTPSPort : 7890
 * }
 * ```
 *
 * @param output - 命令输出。
 * @returns 与 Windows 探测同形的结果。
 */
export function parseScutilProxy(output) {
	const values = {};
	const exceptions = [];
	let inExceptions = false;
	for (const line of String(output ?? "").split(/\r?\n/u)) {
		const entry = /^\s{4,}(\d+)\s*:\s*(.*?)\s*$/u.exec(line);
		if (inExceptions && entry !== null) {
			if (entry[2] !== "") exceptions.push(entry[2]);
			continue;
		}
		if (/ExceptionsList\s*:\s*<array>/u.test(line)) {
			inExceptions = true;
			continue;
		}
		if (inExceptions && line.includes("}")) inExceptions = false;
		const pair = /^\s*([A-Za-z][A-Za-z0-9]*)\s*:\s*(.+?)\s*$/u.exec(line);
		if (pair !== null) values[pair[1]] = pair[2];
	}
	const part = (scheme) => {
		const enable = values[`${scheme.toUpperCase()}Enable`];
		const host = values[`${scheme.toUpperCase()}Proxy`];
		const port = values[`${scheme.toUpperCase()}Port`];
		if (enable === undefined || enable === "0" || host === undefined || host === "") return "";
		return `${scheme}=${host}${port === undefined || port === "" ? "" : `:${port}`}`;
	};
	const parts = [part("http"), part("https")].filter((value) => value !== "");
	return {
		supported: true,
		enable: parts.length > 0,
		server: parts.join(";"),
		bypass: exceptions.join(" "),
		autoConfigUrl: values.ProxyAutoConfigEnable === "1" ? (values.ProxyAutoConfigURLString ?? "") : ""
	};
}

/**
 * 探测 macOS 的系统代理。
 *
 * @param options - 可注入的执行器与超时。
 * @returns 探测结果。
 */
export async function readMacSystemProxy(options = {}) {
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const run = options.run ?? (async (args) => runner("scutil", args, timeoutMs));
	try {
		return parseScutilProxy(await run(["--proxy"]));
	} catch (error) {
		return { supported: true, error: error instanceof Error ? error.message : String(error) };
	}
}

/**
 * 去掉 `gsettings` 输出里的引号。
 *
 * @param value - 原始输出。
 * @returns 去掉首尾单引号与空白后的字符串。
 */
function unquote(value) {
	return String(value ?? "")
		.trim()
		.replace(/^'(.*)'$/u, "$1")
		.trim();
}

/**
 * 解析 GNOME 的代理设置（来自若干条 `gsettings get` 的输出）。
 *
 * @param outputs - 各键的原始输出，键名见 Linux 读取器。
 * @returns 与 Windows 探测同形的结果。
 */
export function parseGsettingsProxy(outputs) {
	const mode = unquote(outputs.mode);
	const port = (value) => {
		const text = unquote(value);
		return text === "" || text === "0" ? "" : text;
	};
	const part = (scheme) => {
		const host = unquote(outputs[`${scheme}Host`]);
		const number = port(outputs[`${scheme}Port`]);
		if (host === "") return "";
		return `${scheme}=${host}${number === "" ? "" : `:${number}`}`;
	};
	const parts = [part("http"), part("https")].filter((value) => value !== "");
	const pacUrl = unquote(outputs.pacUrl);
	return {
		supported: true,
		// `auto` 与 `manual` 都算"配了系统代理"；`none` 才是直连。
		enable: mode === "manual" ? parts.length > 0 : mode === "auto" && pacUrl !== "",
		server: parts.join(";"),
		bypass: unquote(outputs.ignoreHosts).replace(/\n/gu, " "),
		autoConfigUrl: mode === "auto" ? pacUrl : ""
	};
}

/**
 * 探测 Linux（GNOME）的系统代理。
 *
 * 只认 GNOME 的 `gsettings`：KDE 的 `kdeglobals`、纯环境变量的部署都读不到，
 * 这时如实返回"读不到"，而不是猜。
 *
 * @param options - 可注入的执行器与超时。
 * @returns 探测结果。
 */
export async function readLinuxSystemProxy(options = {}) {
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const run = options.run ?? (async (args) => runner("gsettings", args, timeoutMs));
	const queries = {
		mode: ["org.gnome.system.proxy", "mode"],
		httpHost: ["org.gnome.system.proxy.http", "host"],
		httpPort: ["org.gnome.system.proxy.http", "port"],
		httpsHost: ["org.gnome.system.proxy.https", "host"],
		httpsPort: ["org.gnome.system.proxy.https", "port"],
		pacUrl: ["org.gnome.system.proxy", "autoconfig-url"],
		ignoreHosts: ["org.gnome.system.proxy", "ignore-hosts"]
	};
	const outputs = {};
	for (const [name, args] of Object.entries(queries)) {
		try {
			outputs[name] = await run(["get", ...args]);
		} catch (error) {
			return { supported: false, code: NO_SOURCE, error: error instanceof Error ? error.message : String(error) };
		}
	}
	return parseGsettingsProxy(outputs);
}

/**
 * 按平台探测系统代理。
 *
 * @param options - `platform` 可注入（测试用），其余同各平台读取器。
 * @returns 探测结果；`supported: false` 时带一个 `code`。
 */
export async function readSystemProxy(options = {}) {
	const platform = options.platform ?? process.platform;
	if (platform === "win32") return readWindowsSystemProxy(options);
	if (platform === "darwin") return readMacSystemProxy(options);
	if (platform === "linux") return readLinuxSystemProxy(options);
	return { supported: false, code: NO_SOURCE };
}
