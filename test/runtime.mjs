/**
 * 准备测试运行时：从 npm 取 DSH 那一份代理策略包。
 *
 * 测试要在**真实的策略模块**上跑（`installProxyFromEnvironment` / `proxyRouteFor`），
 * 但又不能要求先装一遍 DSH —— 这些包本来就发布在 npm 上，直接取即可：
 *
 *   .test-runtime/
 *     package.json                                  ← 只为 npm install 有落点
 *     node_modules/@deepseek-ai/dsh-http-proxy/      ← 被测策略模块
 *     node_modules/@deepseek-ai/schemastery/         ← 插件构造 Config 用
 *     node_modules/@deepseek-ai/dsh/package.json     ← 仅作"安装锚点"，测试不会 import 它
 *
 * 策略包的版本与 DSH 版本一一对应（`dsh-v0.2.1-rc.3` 就带 `dsh-http-proxy@0.2.1-rc.3`），
 * 所以"测哪个 DSH"就等于"装哪个版本的策略包"。
 *
 * 用法：node test/runtime.mjs [--force]
 * 环境：
 *   DSH_PROXY_VERSION  指定策略包版本（默认见 DEFAULT_PROXY_VERSION）
 *   DSH_TEST_RUNTIME   直接指向一份已有的运行时目录（不下载、不覆盖）
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** 本地默认测的版本；CI 用 matrix 覆盖多个版本。 */
const DEFAULT_PROXY_VERSION = "0.2.1-rc.3";

/** npm 上要取的两个包。 */
const PACKAGES = ["@deepseek-ai/dsh-http-proxy", "@deepseek-ai/schemastery"];

const here = dirname(fileURLToPath(import.meta.url));
const force = process.argv.includes("--force");
const specified = String(process.env.DSH_TEST_RUNTIME ?? "").trim();
const runtimeDir = specified === "" ? resolve(here, "..", ".test-runtime") : resolve(specified);
const anchor = join(runtimeDir, "node_modules", "@deepseek-ai", "dsh", "package.json");

/**
 * 跑 npm。
 *
 * @param args - 参数列表。
 * @returns 是否成功。
 */
function runNpm(args) {
	const npm = process.platform === "win32" ? "npm.cmd" : "npm";
	const result = spawnSync(npm, args, { cwd: runtimeDir, stdio: "inherit" });
	return result.status === 0;
}

if (specified !== "") {
	// 调用方给了运行时目录：只检查，不动它。
	if (!fs.existsSync(anchor)) {
		console.error(`DSH_TEST_RUNTIME 指向的目录里没有运行时锚点：${anchor}`);
		process.exit(1);
	}
	console.log(`使用指定的测试运行时：${runtimeDir}`);
	process.exit(0);
}

if (!force && fs.existsSync(anchor)) {
	console.log(`测试运行时已就绪：${runtimeDir}`);
	process.exit(0);
}

const version = String(process.env.DSH_PROXY_VERSION ?? "").trim() || DEFAULT_PROXY_VERSION;
console.log(`正在从 npm 准备测试运行时（策略包 ${version}）…`);

fs.mkdirSync(runtimeDir, { recursive: true });
fs.writeFileSync(join(runtimeDir, "package.json"), `${JSON.stringify({ name: "test-runtime", private: true }, null, 2)}\n`);

const installed = runNpm(["install", "--no-save", "--no-audit", "--no-fund", ...PACKAGES.map((name) => `${name}@${name === "@deepseek-ai/dsh-http-proxy" ? version : "latest"}`)]);
if (!installed) {
	console.error("npm install 失败 —— 检查网络，或用 DSH_TEST_RUNTIME 指向一份已有的运行时。");
	process.exit(1);
}

// 锚点：插件在应用里按"<runtime>/node_modules/@deepseek-ai/dsh/package.json"定位运行时，
// 这里只需要这个路径存在（测试不会 import dsh 这个包）。
fs.mkdirSync(dirname(anchor), { recursive: true });
fs.writeFileSync(anchor, `${JSON.stringify({ name: "@deepseek-ai/dsh", version }, null, 2)}\n`);

const required = [join(runtimeDir, "node_modules", "@deepseek-ai", "dsh-http-proxy", "lib", "index.js"), join(runtimeDir, "node_modules", "@deepseek-ai", "schemastery", "lib", "index.mjs")];
const missing = required.filter((path) => !fs.existsSync(path));
if (missing.length > 0) {
	console.error(`运行时布局不完整，缺：\n  ${missing.join("\n  ")}`);
	process.exit(1);
}
console.log(`测试运行时就绪：${runtimeDir}（策略包 ${version}）`);
