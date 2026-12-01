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
const DEFAULT_PROXY_VERSION = "0.2.3-alpha.2";

/** 被测的策略包，以及插件构造 Config 用的 schema 包。 */
const PROXY_PACKAGE = "@deepseek-ai/dsh-http-proxy";
const SCHEMA_PACKAGE = "@deepseek-ai/schemastery";

/** 策略包的 peer，必须与它同版本；缺了就 import 不起来。 */
const CORDIS_PACKAGE = "@deepseek-ai/cordis";

/** npm 可执行文件（Windows 上是 `.cmd`，直接 spawn 会 EINVAL，见 {@link npmInvocation}）。 */
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

/** 代理环境变量：本插件会把它们发布给子进程，npm 也会跟着走。 */
const PROXY_VARIABLES = ["http_proxy", "HTTP_PROXY", "https_proxy", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"];

const here = dirname(fileURLToPath(import.meta.url));
const force = process.argv.includes("--force");
const specified = String(process.env.DSH_TEST_RUNTIME ?? "").trim();
const runtimeDir = specified === "" ? resolve(here, "..", ".test-runtime") : resolve(specified);
const anchor = join(runtimeDir, "node_modules", "@deepseek-ai", "dsh", "package.json");

/**
 * 跑 npm 用的命令。
 *
 * Windows 上 `npm` 是 `.cmd`，`spawnSync` 直接调用会 `EINVAL`（不带 shell 时 Node 不执行
 * 批处理），而 `shell: true` 又会触发 Node 的弃用警告。npm 的生命周期脚本里
 * `npm_execpath` 指向 `npm-cli.js`，直接用它跑最干净；拿不到时才回落到 shell。
 *
 * @returns 可执行文件、前置参数与是否走 shell。
 */
function npmInvocation() {
	const cli = process.env.npm_execpath;
	if (typeof cli === "string" && /\.(?:js|cjs|mjs)$/.test(cli)) return { file: process.execPath, prefix: [cli], shell: false };
	return { file: npm, prefix: [], shell: process.platform === "win32" };
}

/**
 * 跑 npm。
 *
 * @param args - 参数列表。
 * @param env - 环境变量。
 * @returns 是否成功。
 */
function runNpm(args, env = process.env) {
	const call = npmInvocation();
	const result = spawnSync(call.file, [...call.prefix, ...args], { cwd: runtimeDir, stdio: "inherit", env, shell: call.shell });
	return result.status === 0;
}

/**
 * 去掉代理变量的环境副本。
 *
 * 本插件会把解析出的代理发布给子进程，于是 `npm` 也会走它；那条代理若是死的（或不允许
 * 访问 registry），安装就会失败。失败后拿这份环境再试一次，比让人去猜"为什么装不上"好。
 *
 * @returns 环境变量对象。
 */
function withoutProxyEnv() {
	const env = { ...process.env };
	for (const name of PROXY_VARIABLES) delete env[name];
	return env;
}

/** @returns 当前环境里是否带着代理变量。 */
function hasProxyEnv() {
	return PROXY_VARIABLES.some((name) => (process.env[name] ?? "") !== "");
}

/**
 * 读一个包的某个 manifest 字段。
 *
 * @param spec - `name@version`。
 * @param field - manifest 字段名。
 * @returns 解析后的值，读不到时为 undefined。
 */
function npmView(spec, field) {
	const call = npmInvocation();
	const args = [...call.prefix, "view", spec, field, "--json"];
	const options = { encoding: "utf8", shell: call.shell };
	let result = spawnSync(call.file, args, options);
	if (result.status !== 0 && hasProxyEnv()) result = spawnSync(call.file, args, { ...options, env: withoutProxyEnv() });
	if (result.status !== 0 || typeof result.stdout !== "string" || result.stdout.trim() === "") return undefined;
	try {
		return JSON.parse(result.stdout);
	} catch {
		return undefined;
	}
}

/**
 * 按目标版本的清单取伴随包版本。
 *
 * `schemastery` 与 `cordis` 都随 DSH 版本走；钉成 `latest` 会造出上游从未发布过的组合
 * （例如用 4.2 的 cordis 去满足只认 `~4.0.4` 的旧策略包）。先看该版本 DSH 的依赖，
 * 再退到策略包自己的 peer 范围。
 *
 * @param version - DSH 版本。
 * @returns `name@range` 列表；解析不到时为空数组。
 */
function companionsOf(version) {
	const dsh = npmView(`${"@deepseek-ai/dsh"}@${version}`, "dependencies") ?? {};
	const proxy = npmView(`${PROXY_PACKAGE}@${version}`, "peerDependencies") ?? {};
	const wanted = [
		[SCHEMA_PACKAGE, dsh[SCHEMA_PACKAGE]],
		[CORDIS_PACKAGE, dsh[CORDIS_PACKAGE] ?? proxy[CORDIS_PACKAGE]]
	];
	const specs = [];
	for (const [name, range] of wanted) {
		if (typeof range !== "string") continue;
		const trimmed = range.trim();
		if (trimmed === "" || trimmed.startsWith("workspace:")) continue;
		specs.push(`${name}@${trimmed}`);
	}
	return specs;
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

const companions = companionsOf(version);
console.log(companions.length > 0 ? `伴随包：${companions.join("、")}` : "伴随包：没能从该版本的清单解析出来，退回 latest（可能装出上游没发布过的组合）");

const specs = [`${PROXY_PACKAGE}@${version}`];
if (!companions.some((spec) => spec.startsWith(`${SCHEMA_PACKAGE}@`))) specs.push(SCHEMA_PACKAGE);
specs.push(...companions);

const installArgs = ["install", "--no-save", "--no-audit", "--no-fund", ...specs];
let installed = runNpm(installArgs);
if (!installed && hasProxyEnv()) {
	console.log("安装失败；去掉继承的代理变量再试一次（本插件会把代理发布给子进程）…");
	installed = runNpm(installArgs, withoutProxyEnv());
}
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
const cordis = join(runtimeDir, "node_modules", "@deepseek-ai", "cordis", "package.json");
console.log(`测试运行时就绪：${runtimeDir}（策略包 ${version}${fs.existsSync(cordis) ? "，含 cordis" : "，无 cordis"}）`);
