"use strict";
/**
 * The pictures' browser in a process of its own, on the machine's real clock, for a shoot.js that runs on the
 * practice copy's (`openBrowser` there says why). Prints the address to connect to, and stays until the
 * process that started it is gone.
 *
 *   node scripts/guide/browser-server.js '{"args":[]}'
 */
const { playwright, chromiumPath } = require("../video/browser");

async function main() {
  const server = await playwright().chromium.launchServer({ executablePath: chromiumPath(), ...JSON.parse(process.argv[2] || "{}") });
  process.stdout.write(`${server.wsEndpoint()}\n`);
  const stop = () => server.close().then(() => process.exit(0), () => process.exit(1));
  process.stdin.resume();
  process.stdin.on("end", stop);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
